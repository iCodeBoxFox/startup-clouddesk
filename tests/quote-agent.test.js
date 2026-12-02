/* CloudDesk AI 报价（需求拆解 → 知识库定价）单测：node tests/quote-agent.test.js
 * 覆盖 bridge/quote-core.mjs：净利率口径与 engine.js 一致、逐行定价只认知识库、
 * 目标/底线净利率反推、模型输出校验。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

globalThis.CloudDeskEngine = require('../engine.js');
const E = globalThis.CloudDeskEngine;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

const root = path.join(__dirname, '..');

(async function () {
  const core = await import(pathToFileURL(path.join(root, 'bridge', 'quote-core.mjs')).href);
  const kb = core.loadKb([root]);
  const catalog = core.buildCatalog(kb);

  console.log('\nCloudDesk AI 报价单测\n');

  test('知识库能加载 CVM 价目和物料目录', () => {
    assert.ok(kb.cvm && kb.cvm.regions.length > 0, '缺 CVM 价目');
    assert.ok(catalog.some((c) => c.key === 'cvm'), '目录缺 cvm');
    assert.ok(catalog.length >= 10, '物料目录只有 ' + catalog.length + ' 项');
  });

  test('返点模型：官网价 × (1−R+r) 是本单报价，毛利 = 官网价 × r', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'ECS工作节点', spec: '4 vCPU、8 GiB', quantity: 3, unit: '台' }],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1);
    const l = priced.lines[0], official = l.officialAmount;
    assert.ok(official > 0);
    assert.ok(Math.abs(l.costAmount - official * 0.65) < 0.02, 'cost=' + l.costAmount);
    assert.ok(Math.abs(l.ourAmount - official * 0.85) < 0.02, 'our=' + l.ourAmount);
    assert.ok(Math.abs(l.profitAmount - official * 0.2) < 0.02, 'profit=' + l.profitAmount);
    assert.ok(Math.abs(l.marginOnDeal - l.profitAmount / l.ourAmount) < 1e-9);
    assert.strictEqual(l.profitPoints, 0.2);
    assert.ok(/^https:\/\//.test(l.sourceUrl), '每行都要带官方来源 URL：' + l.sourceUrl);
    assert.ok(l.capturedAt, '缺快照日期');
  });

  test('官网价 1 万、返点 35%、赚 20 点 → 报价 8500、毛利 2000', () => {
    const totals = { officialAmount: 10000, costAmount: 6500, ourAmount: 8500, profitAmount: 2000 };
    const plan = core.planPricing(totals, { rebate: 0.35, targetPoints: 0.2, minPoints: 0.1 });
    assert.strictEqual(Math.round(plan.customerDiscount * 100), 15);
    assert.strictEqual(Math.round(plan.marginOnDeal * 1000) / 10, 23.5);
    assert.strictEqual(Math.round(plan.floorPrice), 7500);
    assert.deepStrictEqual(plan.tiers.map((t) => t.key), ['standard', 'recommended', 'floor']);
    assert.strictEqual(plan.tiers[0].dealAmount, 10000);
    assert.strictEqual(plan.tiers[1].dealAmount, 8500);
    assert.strictEqual(Math.round(plan.tiers[2].dealAmount), 7500);
  });

  test('目标赚点高于可拿返点时告警', () => {
    const plan = core.planPricing({ officialAmount: 10000, costAmount: 6500, ourAmount: 10700, profitAmount: 4200 },
      { rebate: 0.35, targetPoints: 0.42, minPoints: 0.1 });
    assert.ok(plan.warnings.some((w) => w.indexOf('高于可拿返点') >= 0), plan.warnings.join('；'));
  });

  test('按容量计价的物料：单位对不上拒绝定价，对得上按容量×月数算', () => {
    const bad = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '工作节点系统盘', spec: '每台一块 80 GiB，共 3 块', quantity: 3, unit: '块' }],
      mapping: [{ itemId: 'L1', key: 'cbs-ssd', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(bad.lines.length, 0, '「3 块」不能直接乘硬盘单价');
    assert.ok(/容量|GiB/.test(bad.unpriced[0].reason), bad.unpriced[0].reason);

    const good = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '工作节点系统盘', spec: '3 块 × 80 GiB', quantity: 240, unit: 'GiB', note: '3 块 × 80 GiB' }],
      mapping: [{ itemId: 'L1', key: 'cbs-ssd', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(good.lines.length, 1);
    assert.strictEqual(good.lines[0].qty, 240);
    assert.strictEqual(good.lines[0].officialAmount, 240 * 1 * 12);
    assert.strictEqual(good.lines[0].ourAmount, Math.round(240 * 12 * 0.85 * 100) / 100);
  });

  test('每日用量换算成每月用量（GB/日 → GB/月）', () => {
    const c = core.capacityQty({ quantity: 2, unit: 'GB/日' }, { unit: 'GB/月' });
    assert.ok(c.ok);
    assert.strictEqual(c.qty, 60);
    assert.ok(c.converted);
  });

  test('同一资源买了多次会合并成一行：两台 CVM 规格相同 → 一台聚合行', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: 'ECS 工作节点', spec: '4 vCPU、8 GiB', quantity: 2, unit: '台' },
        { itemId: 'L2', name: '其他节点', spec: '4 vCPU、8 GiB', quantity: 1, unit: '台' }
      ],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }, { itemId: 'L2', key: 'cvm', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1, '应合并成 1 行');
    assert.strictEqual(priced.lines[0].qty, 3);
    assert.strictEqual(priced.lines[0].parts.length, 2);
    assert.ok(priced.lines[0].name.indexOf('ECS 工作节点') >= 0 && priced.lines[0].name.indexOf('其他节点') >= 0, priced.lines[0].name);
  });

  test('两块云硬盘（240 + 20 GiB）合并成 260 GiB 一行', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: '系统盘', spec: '80 GiB × 3', quantity: 240, unit: 'GiB' },
        { itemId: 'L2', name: '数据盘', spec: '20 GiB', quantity: 20, unit: 'GiB' }
      ],
      mapping: [{ itemId: 'L1', key: 'cbs-ssd', reason: '' }, { itemId: 'L2', key: 'cbs-ssd', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1);
    assert.strictEqual(priced.lines[0].qty, 260);
    assert.strictEqual(priced.lines[0].officialAmount, 260 * 12);
  });

  test('逐行扣减明细：官网价 − 渠道返点 + 我方加点 = 本单报价，毛利 = 加点', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'ECS 工作节点', spec: '4 vCPU、8 GiB', quantity: 3, unit: '台' }],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    const l = priced.lines[0];
    assert.ok(Math.abs(l.rebateAmount - l.officialAmount * 0.35) < 0.02, 'rebate=' + l.rebateAmount);
    assert.ok(Math.abs(l.markupAmount - l.officialAmount * 0.2) < 0.02, 'markup=' + l.markupAmount);
    assert.ok(Math.abs(l.officialAmount - l.rebateAmount + l.markupAmount - l.ourAmount) < 0.02, '官网−返点+加点≠本单');
    assert.ok(Math.abs(l.profitAmount - l.markupAmount) < 0.02, '毛利应等于加点');
    assert.ok(l.customerDiscountAmount > 0);
    assert.ok(l.unitBasis && l.unitBasis.indexOf('元') === 0, 'unitBasis=' + l.unitBasis);
  });

  test('每行带来源页面与页面位置，不是只给一个首页', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: 'ECS 工作节点', spec: '4 vCPU、8 GiB', quantity: 3, unit: '台' },
        { itemId: 'L2', name: '对象存储', spec: '100 GB/月', quantity: 100, unit: 'GB/月' }
      ],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }, { itemId: 'L2', key: 'cos', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    const cvm = priced.lines[0];
    assert.ok(/^https:\/\/buy\.cloud\.tencent\.com\/price\/cvm/.test(cvm.sourceUrl), cvm.sourceUrl);
    assert.ok(cvm.sourceLocator.indexOf('北京') >= 0 && cvm.sourceLocator.indexOf('包年') >= 0, cvm.sourceLocator);
    assert.ok(cvm.sourceTitle.indexOf('CVM') >= 0, cvm.sourceTitle);
  });

  test('中间件按规格表计价：MySQL 每节点 2核8G + 50GB → 4核8G(816/月) + 存储 + 8.3折', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '托管 MySQL', spec: '主备高可用，每节点 2 核 8 GB，业务可用 SSD 存储 50 GB', quantity: 1, unit: '套' }],
      mapping: [{ itemId: 'L1', key: 'cdb-mysql', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1, JSON.stringify(priced.unpriced));
    const l = priced.lines[0];
    const expect = (816 + 50 * 0.72) * 12 * 0.83;
    assert.ok(Math.abs(l.officialAmount - expect) < 0.05, 'official=' + l.officialAmount + ' expect=' + expect);
    assert.ok(/4核8GB/.test(l.skuSpec), l.skuSpec);
  });

  test('中间件按规格表计价：PostgreSQL 2核4G + 50GB → 444/月 ×12', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '托管 PostgreSQL', spec: '主备，每节点 2 核 4 GB，SSD 存储 50 GB', quantity: 1, unit: '套' }],
      mapping: [{ itemId: 'L1', key: 'cdb-postgres', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1);
    assert.ok(Math.abs(priced.lines[0].officialAmount - 444 * 12) < 0.05, 'official=' + priced.lines[0].officialAmount);
  });

  test('Redis 按内存线性计价：2GB 主从 = 152/月 ×12', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '托管 Redis 缓存', spec: '一主一备，业务可用缓存容量 2 GB', quantity: 1, unit: '套' }],
      mapping: [{ itemId: 'L1', key: 'redis', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1);
    assert.strictEqual(priced.lines[0].officialAmount, 1824);
  });

  test('时间换算：2 GB/日 的日志按 60 GB/月 计价（不是 2 GB/月）', () => {
    const priced = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '集中日志服务', spec: '原始写入 2 GB/日，保留 30 天', quantity: 2, unit: 'GB/日' }],
      mapping: [{ itemId: 'L1', key: 'cls', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    assert.strictEqual(priced.lines.length, 1, JSON.stringify(priced.unpriced));
    assert.ok(Math.abs(priced.lines[0].officialAmount - 408.6) < 0.1, 'annual=' + priced.lines[0].officialAmount);
  });

  test('时间换算：每年用量 ÷12，每月用量不变', () => {
    const cap = core.capacityQty({ quantity: 1200, unit: 'GB/年' }, { unit: 'GB/月' });
    assert.strictEqual(cap.qty, 100);
    const cap2 = core.capacityQty({ quantity: 50, unit: 'GB/月' }, { unit: 'GB/月' });
    assert.strictEqual(cap2.qty, 50);
  });

  test('知识库缺价 / 缺数量 / 未映射 一律进待核价，不编价格', () => {
    /* 注意：cos 在知识库里是有价的（0.118 元/GB/月），不能拿它当「缺价」样本；
       这里用一个知识库确实没有的 key，保留「缺价不编价格」的测试意图。 */
    const req = {
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: '归档存储', spec: '100 GB/月', quantity: 100, unit: 'GB/月' },
        { itemId: 'L2', name: 'MQTT Broker', spec: '自建', quantity: 1, unit: '个' },
        { itemId: 'L3', name: '对象存储（无数量）', spec: '100 GB', quantity: null, unit: 'GB' }
      ],
      mapping: [{ itemId: 'L1', key: 'cos-archive', reason: '知识库没有归档存储' }, { itemId: 'L2', key: null, reason: '知识库没有 MQTT' }, { itemId: 'L3', key: 'cos', reason: '' }]
    };
    const priced = core.priceRequirement(req, kb, {});
    assert.strictEqual(priced.lines.length, 0, '不该有任何已核价行');
    assert.strictEqual(priced.unpriced.length, 3);
    priced.unpriced.forEach((u) => {
      assert.ok(u.reason && u.reason.length > 0, '待核价必须写原因：' + JSON.stringify(u));
      assert.ok(u.listAmount === undefined, '待核价不能带金额');
    });
  });

  test('模型输出校验：非法 key 置空、缺映射补齐、数量类型收敛', () => {
    const raw = {
      customer: '某某公司', region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'CDN', spec: '', quantity: '50', unit: 'GB' }, { itemId: 'L2', name: 'X', spec: '', quantity: null, unit: '' }],
      mapping: [{ itemId: 'L1', key: 'not-exist', reason: 'r' }]
    };
    const d = core.normalizeDecomposition(raw, catalog);
    assert.strictEqual(d.items.length, 2);
    assert.strictEqual(d.items[0].quantity, 50);
    assert.strictEqual(d.items[1].quantity, null);
    assert.strictEqual(d.mapping[0].key, null, '不在 catalog 的 key 必须置空');
    assert.ok(d.mapping.some((m) => m.itemId === 'L2'), '缺映射要补齐');
  });

  test('模型返回 error 时抛出对应错误码', () => {
    assert.throws(() => core.normalizeDecomposition({ error: 'NO_ITEMS' }, catalog), (e) => e.code === 'NO_ITEMS');
  });

  test('spec 里没写核数时 CVM 行进待核价而不是猜一个机型', () => {
    const req = { region: '北京', term: 'year', items: [{ itemId: 'L1', name: '工作节点', spec: 'Linux 常规实例', quantity: 3, unit: '台' }], mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }] };
    const priced = core.priceRequirement(req, kb, {});
    assert.strictEqual(priced.lines.length, 0);
    assert.ok(/核数|机型/.test(priced.unpriced[0].reason), priced.unpriced[0].reason);
  });

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => { console.error('测试脚本异常：', err); process.exit(1); });
