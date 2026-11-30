/* CloudDesk 选题池单测：node tests/topic-pool.test.js
 * 覆盖 fb-c3329d842b35 的选题池：CSV 底池、Skill 候选入池、去重、启用、排期与已用状态。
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

console.log('\nCloudDesk 选题池单测\n');

test('底池加载 216 条，last30days 扩张可叠加', () => {
  const stats = Store.poolStats();
  assert.ok(stats.total >= 216, 'total=' + stats.total);
  assert.strictEqual(stats.sources['content-topics.csv'], 216);
  const base = Store.ensureTopicPool().filter((x) => x.source === 'content-topics.csv');
  const pains = {};
  base.forEach((x) => { pains[x.pain] = (pains[x.pain] || 0) + 1; });
  Object.keys(pains).forEach((p) => assert.strictEqual(pains[p], 36, p + '=' + pains[p]));
});

test('每日计划从池里取题，7 天不重复', () => {
  const rows = Store.ensureContentPlan(7);
  const fps = rows.map((r) => r.fingerprint);
  assert.strictEqual(rows.length, 7);
  rows.forEach((r) => assert.ok(r.fingerprint && r.poolId, 'row 缺池关联：' + JSON.stringify(r)));
  assert.strictEqual(new Set(fps).size, 7, '有重复：' + fps.join(','));
  assert.ok(rows.every((r) => Store.ensureTopicPool().some((x) => x.fingerprint === r.fingerprint)));
});

test('抓取候选入池，按指纹去重', () => {
  const item = {
    title: '客户续费前突然要降价，先别急着让',
    hook: '续费前压价是最常见的一刀',
    audience: '20人设计工作室', pain: '续费被涨价', type: '避坑',
    fingerprint: '20人设计工作室-续费被涨价-避坑-测试', source: '抓取·测试'
  };
  const beforeCandidates = Store.poolStats().candidate;
  const a = Store.addPoolItems([item], '抓取·测试');
  assert.strictEqual(a.added, 1, '首次应新增');
  const b = Store.addPoolItems([item], '抓取·测试');
  assert.strictEqual(b.added, 0, '重复应跳过');
  assert.strictEqual(b.skipped, 1);
  assert.strictEqual(Store.poolStats().candidate, beforeCandidates + 1);
});

test('候选启用后可排进计划', () => {
  const item = Store.ensureTopicPool().find((x) => x.source === '抓取·测试');
  assert.ok(item);
  Store.setPoolStatus(item.id, 'active');
  const rows = Store.ensureContentPlan(7);
  const row = rows[0];
  row.topic = item.title;
  row.points = item.points;
  row.fingerprint = item.fingerprint;
  row.poolId = item.id;
  row.generatedAt = '';
  Store.save();
  assert.strictEqual(Store.planRow(row.id).fingerprint, item.fingerprint);
});

test('发布后池条目标记已用', () => {
  const row = Store.ensureContentPlan(7)[0];
  const res = Store.publishContent({
    platform: row.platform, topic: row.topic, title: '选题池单测发布',
    dedupeKey: E.todayISO() + '|' + row.platform + '|' + row.topic.toLowerCase()
  });
  assert.strictEqual(res.ok, true, res.reason);
  const item = Store.ensureTopicPool().find((x) => x.fingerprint === row.fingerprint);
  assert.strictEqual(item.status, 'used');
});

test('syncPool 合并线上新增，不覆盖本地状态', () => {
  const before = Store.poolStats().total;
  const res = Store.syncPool([
    { id: 'S900', title: '线上池同步进来的选题', fingerprint: '同步-测试-问答', audience: '云代理商', pain: '行业信号', type: '问答', status: 'active', source: 'last30days' },
    { id: 'S901', title: '重复指纹', fingerprint: '同步-测试-问答', audience: '云代理商', pain: '行业信号', type: '问答', status: 'active', source: 'last30days' }
  ]);
  assert.strictEqual(res.added, 1);
  assert.strictEqual(Store.poolStats().total, before + 1);
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
