/* CloudDesk 报价引擎单测：node tests/engine.test.js */
'use strict';
const assert = require('assert');
const E = require('../engine.js');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const base = { listAmount: 100000, unitCost: 68000, discount: 0.88, vatRate: 0.06, rebateRate: 0.05, prepayRatio: 0.3, paymentDays: 60, capitalRate: 0.08, deliveryCost: 2000, targetMargin: 0.15, minMargin: 0.12 };

console.log('\nCloudDesk 报价引擎单测\n');

test('成交价 = 标价 × 折扣', () => {
  const r = E.calcQuote(base);
  assert.ok(near(r.dealAmount, 88000), 'dealAmount=' + r.dealAmount);
});

test('净收入拆解口径正确', () => {
  const r = E.calcQuote(base);
  const revenue = 88000 / 1.06;
  const cost = 68000 / 1.06;
  const rebate = 68000 * 0.05;
  const capital = 88000 * 0.7 * 0.08 * 60 / 365;
  assert.ok(near(r.revenueExTax, revenue), 'revenueExTax');
  assert.ok(near(r.costExTax, cost), 'costExTax');
  assert.ok(near(r.rebate, rebate), 'rebate');
  assert.ok(near(r.capitalCost, capital), 'capitalCost');
  assert.ok(near(r.netProfit, revenue - cost + rebate - capital - 2000), 'netProfit');
  assert.ok(near(r.netMargin, (revenue - cost + rebate - capital - 2000) / revenue), 'netMargin');
});

test('按底价成交，净利率正好等于目标净利率', () => {
  const r = E.calcQuote(base);
  const atFloor = E.calcQuote(Object.assign({}, base, { discount: r.floorDiscount }));
  assert.ok(near(atFloor.dealAmount, r.floorAmount, 0.01), 'deal=' + atFloor.dealAmount + ' floor=' + r.floorAmount);
  assert.ok(near(atFloor.netMargin, 0.15, 1e-9), 'margin=' + atFloor.netMargin);
});

test('成交价低于底价会被识别出来', () => {
  const r = E.calcQuote(base);
  const low = E.calcQuote(Object.assign({}, base, { discount: r.floorDiscount - 0.01 }));
  assert.strictEqual(low.belowFloor, true);
  assert.ok(low.gapToFloor < 0);
  assert.ok(E.gateReasons(low, { minMargin: 0.12 }).some(s => s.indexOf('低于最低成交价') >= 0), JSON.stringify(E.gateReasons(low, { minMargin: 0.12 })));
});

test('提高预付比例会降低底价（少占用资金）', () => {
  const a = E.calcQuote(Object.assign({}, base, { prepayRatio: 0.1 }));
  const b = E.calcQuote(Object.assign({}, base, { prepayRatio: 0.7 }));
  assert.ok(b.floorAmount < a.floorAmount, a.floorAmount + ' -> ' + b.floorAmount);
});

test('拉长账期会抬高底价（资金成本更高）', () => {
  const a = E.calcQuote(Object.assign({}, base, { paymentDays: 30 }));
  const b = E.calcQuote(Object.assign({}, base, { paymentDays: 120 }));
  assert.ok(b.floorAmount > a.floorAmount, a.floorAmount + ' -> ' + b.floorAmount);
});

test('目标净利率过高时底价无解并给出原因', () => {
  const r = E.calcQuote(Object.assign({}, base, { targetMargin: 0.9, paymentDays: 365, prepayRatio: 0, capitalRate: 0.5 }));
  assert.strictEqual(r.floorAmount, null);
  assert.ok(r.floorError.length > 0);
  assert.strictEqual(r.feasible, false);
});

test('成本高于标价时底价不可行', () => {
  const r = E.calcQuote(Object.assign({}, base, { unitCost: 150000 }));
  assert.strictEqual(r.feasible, false);
  assert.ok(r.floorAmount > r.listAmount);
});

test('三档报价：标准 ≥ 推荐 ≥ 底线，且底线净利率等于目标', () => {
  const tiers = E.computeTiers(base);
  assert.strictEqual(tiers.length, 3);
  assert.ok(tiers[0].dealAmount >= tiers[1].dealAmount);
  assert.ok(tiers[1].dealAmount >= tiers[2].dealAmount);
  assert.ok(near(tiers[2].netMargin, 0.15, 1e-9), 'floor margin=' + tiers[2].netMargin);
  assert.strictEqual(tiers[2].belowFloor, false);
});

test('G1 门禁识别净利率低于公司红线', () => {
  const r = E.calcQuote(Object.assign({}, base, { discount: 0.75 }));
  const reasons = E.gateReasons(r, { minMargin: 0.12 });
  assert.ok(reasons.some(s => s.indexOf('净利率') === 0), JSON.stringify(reasons));
});

test('零标价不崩溃', () => {
  const r = E.calcQuote({ listAmount: 0, unitCost: 0 });
  assert.strictEqual(r.dealAmount, 0);
  assert.strictEqual(r.floorAmount, null);
  assert.ok(r.floorError.length > 0);
});

test('续费分桶：7 / 30 / 60 / 90 / 已过期', () => {
  const today = '2026-11-30';
  assert.strictEqual(E.renewalInfo('2026-12-07', today).bucket, 'd7');
  assert.strictEqual(E.renewalInfo('2026-12-20', today).bucket, 'd30');
  assert.strictEqual(E.renewalInfo('2027-01-20', today).bucket, 'd60');
  assert.strictEqual(E.renewalInfo('2027-02-20', today).bucket, 'd90');
  assert.strictEqual(E.renewalInfo('2026-11-20', today).bucket, 'expired');
  assert.strictEqual(E.renewalInfo('2026-11-20', today).daysLeft, -10);
});

test('报价单失效状态按有效期计算', () => {
  assert.strictEqual(E.quoteStatus({ status: 'locked', validUntil: '2026-11-01' }, '2026-11-30'), 'expired');
  assert.strictEqual(E.quoteStatus({ status: 'locked', validUntil: '2026-12-31' }, '2026-11-30'), 'locked');
  assert.strictEqual(E.quoteStatus({ status: 'pending' }, '2026-11-30'), 'pending');
});

test('快照哈希稳定且对参数敏感', () => {
  const a = E.shortHash(JSON.stringify({ x: 1, y: 2 }));
  const b = E.shortHash(JSON.stringify({ x: 1, y: 2 }));
  const c = E.shortHash(JSON.stringify({ x: 1, y: 3 }));
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
