/* CloudDesk 报价赚点/底线与算价覆盖回归：node tests/quote-margin.test.js
 * 重点：
 * 1) targetPoints=0.15、minPoints=0.10 时必须用 0.15 算每行加点，不能落回 0.20 默认；
 * 2) planPricing 的底线价必须按 minPoints=0.10 反推；
 * 3) officialPrices（算价 API 返回）优先于知识库，逐行 priceSource='api'|'kb'，
 *    API 原价/折扣/来源不被知识库覆盖。
 */
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

const root = path.join(__dirname, '..');
const round2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

function cvmRequirement(extra) {
  return Object.assign({
    region: '北京',
    term: 'year',
    items: [{ itemId: 'L1', name: 'ECS 工作节点', spec: '4 vCPU、8 GiB', quantity: 1, unit: '台' }],
    mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
  }, extra || {});
}

(async function () {
  const core = await import(pathToFileURL(path.join(root, 'bridge', 'quote-core.mjs')).href);
  const kb = core.loadKb([root]);
  const opts = { rebate: 0.35, targetPoints: 0.15, minPoints: 0.10 };

  console.log('\nCloudDesk 报价赚点/底线与算价覆盖回归\n');

  test('targetPoints=0.15：每行 profitPoints/加点按 0.15，不落回 0.20 默认', () => {
    const r = core.priceRequirement(cvmRequirement(), kb, opts);
    assert.strictEqual(r.lines.length, 1, JSON.stringify(r.unpriced));
    const l = r.lines[0];
    const official = l.officialAmount;
    assert.ok(official > 0, '官网价应大于 0');
    assert.strictEqual(l.profitPoints, 0.15, 'profitPoints=' + l.profitPoints);
    assert.notStrictEqual(l.profitPoints, 0.2, '不能落回 0.20 默认');
    assert.strictEqual(l.markupAmount, round2(official * 0.15), 'markup=' + l.markupAmount);
    assert.strictEqual(l.profitAmount, round2(official * 0.15), 'profit=' + l.profitAmount);
    assert.strictEqual(l.ourAmount, round2(official * 0.8), 'our=' + l.ourAmount);
    assert.strictEqual(l.costAmount, round2(official * 0.65), 'cost=' + l.costAmount);
    assert.strictEqual(l.unitBasis.indexOf('元'), 0, 'unitBasis=' + l.unitBasis);
  });

  test('minPoints=0.10：planPricing 底线价按 0.10 反推，目标价按 0.15', () => {
    const r = core.priceRequirement(cvmRequirement(), kb, opts);
    const plan = core.planPricing(r.totals, opts);
    const official = r.totals.officialAmount;
    assert.strictEqual(plan.targetPoints, 0.15, 'targetPoints=' + plan.targetPoints);
    assert.strictEqual(plan.minPoints, 0.10, 'minPoints=' + plan.minPoints);
    assert.strictEqual(plan.targetPrice, round2(official * (1 - 0.35 + 0.15)), 'targetPrice=' + plan.targetPrice);
    assert.strictEqual(plan.floorPrice, round2(official * (1 - 0.35 + 0.10)), 'floorPrice=' + plan.floorPrice);
    assert.notStrictEqual(plan.floorPrice, round2(official * (1 - 0.35 + 0.20)), '底线不能按 0.20 默认');
    const floor = plan.tiers.filter((t) => t.key === 'floor')[0];
    assert.strictEqual(floor.dealAmount, plan.floorPrice);
    assert.ok(Math.abs(floor.netMargin - (plan.floorPrice - r.totals.costAmount) / plan.floorPrice) < 1e-9);
  });

  test('不传 targetPoints 时才用 0.20 默认（证明上面的 0.15 是真实生效）', () => {
    const r = core.priceRequirement(cvmRequirement(), kb, { rebate: 0.35 });
    assert.strictEqual(r.lines[0].profitPoints, 0.2);
  });

  test('officialPrices 优先：官网价/原价/折扣/来源全部用 API 值，行标 priceSource=api', () => {
    const apiPrices = {
      L1: {
        officialAmount: 10000,
        listAmount: 12500,
        sourceUrl: 'https://price-api.example.com/price/L1',
        sourceTitle: '腾讯云算价 API 结果',
        capturedAt: '2026-12-02'
      }
    };
    const r = core.priceRequirement(cvmRequirement(), kb, Object.assign({ officialPrices: apiPrices }, opts));
    const l = r.lines[0];
    assert.strictEqual(l.priceSource, 'api');
    assert.strictEqual(l.officialAmount, 10000);
    assert.strictEqual(l.officialUnit, 10000);
    assert.strictEqual(l.listAmount, 12500);
    assert.strictEqual(l.listUnit, 12500);
    assert.strictEqual(l.officialDiscount, 0.8);
    assert.strictEqual(l.sourceUrl, 'https://price-api.example.com/price/L1');
    assert.strictEqual(l.sourceTitle, '腾讯云算价 API 结果');
    assert.strictEqual(l.capturedAt, '2026-12-02');
    assert.strictEqual(l.profitPoints, 0.15);
    assert.strictEqual(r.totals.officialAmount, 10000);
    assert.strictEqual(r.totals.listAmount, 12500);
  });

  test('API 没给原价时不拿知识库原价猜折扣：原价=官方价、折扣 0', () => {
    const apiPrices = { L1: { officialAmount: 10000 } };
    const r = core.priceRequirement(cvmRequirement(), kb, Object.assign({ officialPrices: apiPrices }, opts));
    const l = r.lines[0];
    assert.strictEqual(l.priceSource, 'api');
    assert.strictEqual(l.officialAmount, 10000);
    assert.strictEqual(l.listAmount, 10000, 'listAmount=' + l.listAmount);
    assert.strictEqual(l.officialDiscount, 0);
  });

  test('未传 officialPrices 时回退知识库，行标 priceSource=kb', () => {
    const r = core.priceRequirement(cvmRequirement(), kb, opts);
    assert.strictEqual(r.lines.length, 1);
    assert.strictEqual(r.lines[0].priceSource, 'kb');
    assert.ok(r.lines[0].officialAmount > 0);
  });

  test('知识库匹配不到但 API 有价时，仍按 API 价成行（API 优先，KB 只兜底）', () => {
    const req = {
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: '工作节点', spec: 'Linux 常规实例', quantity: 2, unit: '台' }],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
    };
    const apiPrices = { L1: { officialAmount: 5000, sourceUrl: 'https://price-api.example.com/L1', capturedAt: '2026-12-02' } };
    const r = core.priceRequirement(req, kb, Object.assign({ officialPrices: apiPrices }, opts));
    assert.strictEqual(r.lines.length, 1, JSON.stringify(r.unpriced));
    assert.strictEqual(r.unpriced.length, 0);
    const l = r.lines[0];
    assert.strictEqual(l.priceSource, 'api');
    assert.strictEqual(l.officialAmount, 5000);
    assert.strictEqual(l.officialUnit, 2500);
    assert.strictEqual(l.qty, 2);
    assert.strictEqual(l.profitPoints, 0.15);
    assert.strictEqual(l.sourceUrl, 'https://price-api.example.com/L1');
  });

  test('同一资源一行来自 API、一行回退 KB 时不合并，避免价格来源混淆', () => {
    const req = {
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: 'CVM', spec: '4 vCPU、8 GiB', quantity: 1, unit: '台' },
        { itemId: 'L2', name: 'CVM', spec: '4 vCPU、8 GiB', quantity: 1, unit: '台' }
      ],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }, { itemId: 'L2', key: 'cvm', reason: '' }]
    };
    const r = core.priceRequirement(req, kb, Object.assign({ officialPrices: { L1: { officialAmount: 10000 } } }, opts));
    assert.strictEqual(r.lines.length, 2, '不同价格来源不应合并');
    assert.deepStrictEqual(r.lines.map((l) => l.priceSource).sort(), ['api', 'kb']);
  });

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => { console.error('测试脚本异常：', err); process.exit(1); });
