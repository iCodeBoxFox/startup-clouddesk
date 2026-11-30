/* CloudDesk 续费报价单测：node tests/renewal.test.js
 * 覆盖反馈 fb-1419358c9503：续费可以不按固定上浮选项，人工输入任意成交价（含让利）。
 */
'use strict';
const assert = require('assert');

// store.js 依赖浏览器 localStorage / 全局种子数据，这里做最小桩
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); }
};
globalThis.CloudDeskEngine = require('../engine.js');
require('../seed.js');
require('../demo.js');
require('../store.js');
const E = globalThis.CloudDeskEngine;
const Store = globalThis.CloudDeskStore;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

Store.loadDemo();
const c1 = Store.customer('c1');
const c2 = Store.customer('c2');
const c3 = Store.customer('c3');

console.log('\nCloudDesk 续费报价单测\n');

test('默认建议价仍按上一年年费上浮 5%（向后兼容）', () => {
  const q = Store.generateRenewalQuote('c1', 0.05);
  const expected = Math.round(c1.annualFee * 1.05 / 100) * 100;
  assert.ok(near(q.dealAmount, expected), 'deal=' + q.dealAmount + ' expected=' + expected);
  assert.strictEqual(q.source, 'renewal');
});

test('人工输入的成交价原样落到报价单', () => {
  const q = Store.generateRenewalQuote('c1', null, null, 150000);
  assert.ok(near(q.dealAmount, 150000), 'deal=' + q.dealAmount);
  assert.ok(q.discount < 1, 'discount=' + q.discount);
  assert.ok(q.note.indexOf('150,000') >= 0, q.note);
});

test('老客户让利：输入低于上一年年费的价格，折扣小于 1', () => {
  const q = Store.generateRenewalQuote('c2', null, null, 100000);
  assert.ok(near(q.dealAmount, 100000), 'deal=' + q.dealAmount);
  assert.ok(near(q.dealAmount / c2.annualFee, 100000 / c2.annualFee), 'ratio');
  assert.ok(q.dealAmount < c2.annualFee, '应低于上一年年费');
  assert.ok(q.note.indexOf('较上一年年费 -') >= 0, q.note);
});

test('低于底价的人工价进入 G1 审批', () => {
  const q = Store.generateRenewalQuote('c1', null, null, 150000);
  assert.strictEqual(q.status, 'pending', 'status=' + q.status);
  assert.strictEqual(q.gate.required, true);
  assert.ok(q.result.floorAmount != null && q.dealAmount < q.result.floorAmount);
});

test('人工价与标价一致时折扣为 1', () => {
  const list = Math.round(c3.annualFee * 1.15 / 100) * 100;
  const q = Store.generateRenewalQuote('c3', null, null, list);
  assert.ok(near(q.dealAmount, list), 'deal=' + q.dealAmount + ' list=' + list);
  assert.ok(near(q.discount, 1, 1e-9), 'discount=' + q.discount);
});

test('非法成交价回落到默认上浮，不产生 0 元报价', () => {
  const q = Store.generateRenewalQuote('c3', null, null, 0);
  assert.ok(q.dealAmount > 0, 'deal=' + q.dealAmount);
  assert.ok(near(q.dealAmount, Math.round(c3.annualFee * 1.05 / 100) * 100));
});

test('让利价仍按引擎口径计算净收入与净利率', () => {
  const q = Store.generateRenewalQuote('c3', null, null, 80000);
  const s = Store.state.settings;
  const recomputed = E.calcQuote({
    listAmount: q.listAmount, unitCost: q.unitCost, discount: q.discount,
    vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
    paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 1200,
    targetMargin: s.targetMargin, minMargin: s.minMargin
  });
  assert.ok(near(q.dealAmount, recomputed.dealAmount), 'deal');
  assert.ok(near(q.result.netProfit, recomputed.netProfit), 'netProfit');
  assert.ok(near(q.result.netMargin, recomputed.netMargin), 'netMargin');
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
