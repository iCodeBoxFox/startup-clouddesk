/* CloudDesk 正式数据清理单测：node tests/clean-data.test.js
 * 验证正式初始状态没有演示客户/报价，且旧演示数据会被清掉、真实数据保留。
 */
'use strict';
const assert = require('assert');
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
const Store = globalThis.CloudDeskStore;
const Seed = globalThis.CloudDeskSeed;
const Demo = globalThis.CloudDeskDemo;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

console.log('\nCloudDesk 正式数据清理单测\n');

test('正式 empty 种子没有客户、报价、线索、内容与审计', () => {
  const s = Seed.empty();
  assert.deepStrictEqual(s.customers, []);
  assert.deepStrictEqual(s.quotes, []);
  assert.deepStrictEqual(s.leads, []);
  assert.deepStrictEqual(s.audit, []);
  assert.deepStrictEqual(s.content.ledger, []);
  assert.strictEqual(s.settings.company, '云渠道商');
  assert.strictEqual(s.settings.approver, '');
});

test('首次加载用 empty，不再写入演示数据', () => {
  mem.clear();
  const s = Store.load();
  assert.strictEqual(s.customers.length, 0);
  assert.strictEqual(s.quotes.length, 0);
  assert.strictEqual(s.leads.length, 0);
  assert.strictEqual(s.audit.length, 0);
  assert.strictEqual(s.content.ledger.length, 0);
});

test('旧演示数据在加载时被清除', () => {
  mem.clear();
  mem.set(Store.KEY, JSON.stringify(Demo.build()));
  const s = Store.load();
  assert.strictEqual(s.customers.length, 0, 'customers=' + s.customers.length);
  assert.strictEqual(s.quotes.length, 0, 'quotes=' + s.quotes.length);
  assert.strictEqual(s.leads.length, 0, 'leads=' + s.leads.length);
  assert.strictEqual(s.audit.length, 0, 'audit=' + s.audit.length);
  assert.strictEqual(s.content.ledger.length, 0, 'ledger=' + s.content.ledger.length);
  assert.strictEqual(s.settings.company, '云渠道商');
});

test('真实客户与报价在清理后保留', () => {
  mem.clear();
  mem.set(Store.KEY, JSON.stringify(Demo.build()));
  const s = Store.load();
  const c = Store.addCustomer({ name: '真实测试客户有限公司', product: '腾讯云 CVM', annualFee: 120000, cost: 90000, expiry: '2027-01-01' });
  const q = Store.createQuote({ customerName: c.name, product: '腾讯云 CVM 包年', seats: 1, listAmount: 120000, unitCost: 90000, discount: 0.95, deliveryCost: 0 });
  Store.save();
  const loaded = Store.load();
  assert.ok(loaded.customers.some((x) => x.id === c.id), '真实客户应保留');
  assert.ok(loaded.quotes.some((x) => x.id === q.id), '真实报价应保留');
  assert.strictEqual(loaded.customers.filter((x) => x.id === 'c1').length, 0, '演示客户应删除');
  assert.ok(loaded.audit.some((a) => a.ref === c.id), '真实动作留痕应保留');
});

test('知识库价格数据不受清理影响', () => {
  require('../kb-cvm-prices.js');
  const kb = globalThis.CloudDeskKbCvm;
  assert.ok(kb && kb.regions.length >= 19, 'regions=' + (kb && kb.regions.length));
  assert.ok(kb.regions.reduce((a, r) => a + r.rows.length, 0) >= 3700);
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
