/* CloudDesk 每日内容计划单测：node tests/content-plan.test.js
 * 覆盖反馈 fb-c3329d842b35：每天发什么主题、发到哪个平台，以及生成与发布状态回写。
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
require('../topics-pool.js');
require('../seed.js');
require('../store.js');
const E = globalThis.CloudDeskEngine;
const Store = globalThis.CloudDeskStore;

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

Store.load();

console.log('\nCloudDesk 每日内容计划单测\n');

test('计划从今天起连续 7 天，每天一条', () => {
  const rows = Store.ensureContentPlan(7);
  assert.strictEqual(rows.length, 7, 'rows=' + rows.length);
  assert.strictEqual(rows[0].date, E.todayISO());
  assert.strictEqual(E.daysBetween(rows[0].date, rows[6].date), 6);
  rows.forEach((r, i) => assert.strictEqual(r.date, E.addDays(E.todayISO(), i)));
});

test('每天的主题与三个支点可生成内容', () => {
  const rows = Store.ensureContentPlan(7);
  rows.forEach((r) => {
    assert.ok(r.topic && r.topic.length >= 6, 'topic=' + r.topic);
    assert.ok(Array.isArray(r.points) && r.points.length === 3, 'points=' + (r.points || []).length);
    assert.ok(['bilibili', 'douyin', 'xhs', 'channels'].includes(r.platform), 'platform=' + r.platform);
  });
});

test('平台按日期轮换，7 天内四个平台都排到', () => {
  const plats = Store.ensureContentPlan(7).map((r) => r.platform);
  ['bilibili', 'douyin', 'xhs', 'channels'].forEach((p) => assert.ok(plats.includes(p), p + ' 未排到：' + plats.join(',')));
});

test('重复打开计划不重复追加', () => {
  const a = Store.ensureContentPlan(7);
  const ids = a.map((r) => r.id);
  const b = Store.ensureContentPlan(7);
  assert.deepStrictEqual(b.map((r) => r.id), ids);
  assert.strictEqual(new Set(b.map((r) => r.date)).size, 7);
});

test('换一个：主题变化且清掉已生成状态', () => {
  const first = Store.ensureContentPlan(7)[0];
  const before = first.topic;
  Store.markPlanGenerated(first.id, { id: 'pack_test' });
  const changed = Store.shufflePlanTopic(first.id);
  assert.notStrictEqual(changed.topic, before);
  assert.strictEqual(changed.generatedAt, '');
  assert.strictEqual(Store.planStatus(Store.planRow(first.id)), 'planned');
});

test('生成后状态为已生成', () => {
  const row = Store.ensureContentPlan(7)[0];
  Store.markPlanGenerated(row.id, { id: 'pack_test_2' });
  assert.strictEqual(Store.planStatus(Store.planRow(row.id)), 'generated');
});

test('发布台账回写计划状态为已发布', () => {
  const row = Store.ensureContentPlan(7)[0];
  const res = Store.publishContent({
    platform: row.platform, topic: row.topic, title: '单测计划发布',
    dedupeKey: E.todayISO() + '|' + row.platform + '|' + row.topic.toLowerCase()
  });
  assert.strictEqual(res.ok, true, res.reason);
  assert.strictEqual(Store.planStatus(Store.planRow(row.id)), 'published');
});

test('过期计划被清掉，重新补齐未来 7 天', () => {
  const st = Store.state;
  const past = E.addDays(E.todayISO(), -1);
  st.content.plan = [{ id: 'pl_' + past, date: past, platform: 'bilibili', topic: '昨天的主题', points: ['a', 'b', 'c'] }];
  const rows = Store.ensureContentPlan(7);
  assert.strictEqual(rows[0].date, E.todayISO());
  assert.strictEqual(rows.filter((r) => r.date === past).length, 0);
  assert.strictEqual(rows.length, 7);
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
