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

  test('净利率口径与 engine.js 一致（同一组参数）', () => {
    const pricing = { vatRate: 0.06, rebateRate: 0.05, prepayRatio: 0.3, paymentDays: 60, capitalRate: 0.08, deliveryCost: 0 };
    [[6046, 5139], [120000, 96000], [50000, 47000]].forEach(([list, cost]) => {
      const r = E.calcQuote(Object.assign({ listAmount: list, unitCost: cost, discount: 1 }, pricing));
      const mine = core.marginAt(list, cost, pricing);
      assert.ok(Math.abs(mine - r.netMargin) < 1e-9, 'list=' + list + ' cost=' + cost + ' ' + mine + ' vs ' + r.netMargin);
    });
  });

  test('按目标净利率反推的成交价与 engine 底价一致', () => {
    const pricing = { vatRate: 0.06, rebateRate: 0.05, prepayRatio: 0.3, paymentDays: 60, capitalRate: 0.08, deliveryCost: 0 };
    [0.1, 0.15, 0.3].forEach((m) => {
      const r = E.calcQuote(Object.assign({ listAmount: 100000, unitCost: 85000, discount: 1, targetMargin: m }, pricing));
      const mine = core.priceAtMargin(85000, m, pricing);
      assert.ok(Math.abs(mine - r.floorAmount) < 1e-6, 'margin=' + m + ' ' + mine + ' vs ' + r.floorAmount);
    });
  });

  test('CVM 行按北京 4核8GB 包年定价，成本按进货折扣', () => {
    const req = {
      customer: '', region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'ECS工作节点', spec: '每台 4 vCPU、8 GiB 内存', quantity: 3, unit: '台' }],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
    };
    const priced = core.priceRequirement(req, kb, { purchaseRatio: 0.85 });
    assert.strictEqual(priced.lines.length, 1, '应有 1 行已核价');
    assert.strictEqual(priced.unpriced.length, 0);
    const l = priced.lines[0];
    assert.ok(l.skuSpec.indexOf('北京') >= 0, 'skuSpec=' + l.skuSpec);
    assert.strictEqual(l.listUnit > 0, true);
    assert.strictEqual(l.qty, 3);
    assert.ok(Math.abs(l.listAmount - l.listUnit * 3) < 0.01);
    assert.ok(Math.abs(l.costAmount - l.listAmount * 0.85) < 0.01);
    assert.ok(Math.abs(priced.totals.listAmount - l.listAmount) < 0.01);
  });

  test('按容量计价的物料：单位对不上拒绝定价，对得上按容量×月数算', () => {
    const bad = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '工作节点系统盘', spec: '每台一块 80 GiB，共 3 块', quantity: 3, unit: '块' }],
      mapping: [{ itemId: 'L1', key: 'cbs-ssd', reason: '' }]
    }, kb, {});
    assert.strictEqual(bad.lines.length, 0, '「3 块」不能直接乘硬盘单价');
    assert.ok(/容量|GiB/.test(bad.unpriced[0].reason), bad.unpriced[0].reason);

    const good = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '工作节点系统盘', spec: '3 块 × 80 GiB', quantity: 240, unit: 'GiB', note: '3 块 × 80 GiB' }],
      mapping: [{ itemId: 'L1', key: 'cbs-ssd', reason: '' }]
    }, kb, {});
    assert.strictEqual(good.lines.length, 1);
    assert.strictEqual(good.lines[0].qty, 240);
    assert.strictEqual(good.lines[0].listAmount, 240 * 1 * 12);
  });

  test('每日用量换算成每月用量（GB/日 → GB/月）', () => {
    const c = core.capacityQty({ quantity: 2, unit: 'GB/日' }, { unit: 'GB/月' });
    assert.ok(c.ok);
    assert.strictEqual(c.qty, 60);
    assert.ok(c.converted);
  });

  test('知识库缺价 / 缺数量 / 未映射 一律进待核价，不编价格', () => {
    const req = {
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: '云数据库 Redis', spec: '2 GB 主从', quantity: 1, unit: '套' },
        { itemId: 'L2', name: 'MQTT Broker', spec: '自建', quantity: 1, unit: '个' },
        { itemId: 'L3', name: '对象存储', spec: '100 GB', quantity: null, unit: 'GB' }
      ],
      mapping: [{ itemId: 'L1', key: 'redis', reason: '' }, { itemId: 'L2', key: null, reason: '知识库没有 MQTT' }, { itemId: 'L3', key: 'cos', reason: '' }]
    };
    const priced = core.priceRequirement(req, kb, {});
    assert.strictEqual(priced.lines.length, 0, '不该有任何已核价行');
    assert.strictEqual(priced.unpriced.length, 3);
    priced.unpriced.forEach((u) => {
      assert.ok(u.reason && u.reason.length > 0, '待核价必须写原因：' + JSON.stringify(u));
      assert.ok(u.listAmount === undefined, '待核价不能带金额');
    });
  });

  test('目标净利率高于官方价能做到的上限时如实告警，推荐价封顶在标价', () => {
    const plan = core.planPricing({ listAmount: 6046, costAmount: 5139 }, { targetMargin: 0.3, minMargin: 0.1 });
    assert.ok(plan.marginAtList < 0.3, '标价净利率应低于 30%：' + plan.marginAtList);
    assert.ok(plan.targetPrice > 6046, '30% 对应成交价应高于标价：' + plan.targetPrice);
    assert.ok(Math.abs(plan.recommendation - 6046) < 0.01, '推荐价应封顶在标价');
    assert.ok(plan.warnings.length >= 1, '应给出做不到 30% 的告警');
    assert.strictEqual(plan.tiers[0].key, 'standard');
    assert.ok(plan.tiers.every((t) => Number.isFinite(t.dealAmount)), '档位金额不能是 NaN');
    const floor = plan.tiers.filter((t) => t.key === 'floor')[0];
    assert.ok(floor && floor.netMargin <= 0.100001 && floor.netMargin >= 0.099, '底线档净利率应约 10%：' + (floor && floor.netMargin));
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
