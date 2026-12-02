/* CloudDesk 客户版报价单单测：node tests/quote-doc.test.js
 * 覆盖两处线上发现的报价单问题：
 * 1) 「推荐方案：推荐档 NaN」—— 金额拼接多了一个一元加号；
 * 2) 按标价成交（折扣 100%）时，标准档与推荐档同价，客户版出现两行同价、服务更少的方案。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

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

/* 从源码里切出一个函数/动作的完整函数体，用于“客户版不得出现内部字段”的守卫测试 */
function sourceSlice(src, startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, '源码里找不到：' + startMarker);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, '源码里找不到结束标记：' + endMarker);
  return src.slice(start, end);
}

Store.loadDemo();
// 与线上默认规则一致（报价引擎默认参数）
Object.assign(Store.state.settings, {
  vatRate: 0.06, rebateRate: 0.05, prepayRatio: 0.3, paymentDays: 60,
  capitalRate: 0.08, targetMargin: 0.15, minMargin: 0.12, validityDays: 15
});

const base = {
  customerName: '北京某某科技有限公司',
  product: '腾讯云 CVM SA9.LARGE8 · 4核8GB · 北京 · 包年 · 3 台',
  seats: 3, listAmount: 6046, unitCost: 5139, deliveryCost: 0, source: 'manual'
};
const quoteAt = (discount) => Store.createQuote(Object.assign({}, base, { discount }));

console.log('\nCloudDesk 客户版报价单单测\n');

test('按标价成交（100%）时不再出现两行同价：只留标准档 + 底线档', () => {
  const q = quoteAt(1);
  const tiers = E.docTiers(q);
  assert.deepStrictEqual(tiers.map((t) => t.key), ['standard', 'floor'], 'keys=' + tiers.map((t) => t.key));
  const std = tiers[0], floor = tiers[1];
  assert.strictEqual(std.dealAmount, 6046);
  assert.strictEqual(Math.round(floor.dealAmount), 5792, '底线价=' + floor.dealAmount);
  assert.ok(std.dealAmount !== floor.dealAmount, '两档金额不该相同');
  assert.ok(std.primary, '推荐标记应落在标准档');
  assert.ok(!floor.primary, '底线档不该被标成推荐');
});

test('推荐方案金额是数字，不是 NaN', () => {
  const q = quoteAt(1);
  const tiers = E.docTiers(q);
  const primary = tiers.filter((t) => t.primary)[0];
  assert.ok(primary, '缺少推荐档');
  assert.ok(Number.isFinite(Number(primary.dealAmount)), '推荐金额不是数字：' + primary.dealAmount);
  assert.ok(!/NaN/.test(JSON.stringify(tiers)), '档位里出现 NaN');
});

test('给了折扣（96%）时仍是三档，推荐档就是本次成交价', () => {
  const q = quoteAt(0.96);
  const tiers = E.docTiers(q);
  assert.deepStrictEqual(tiers.map((t) => t.key), ['standard', 'recommended', 'floor']);
  const rec = tiers.filter((t) => t.primary)[0];
  assert.strictEqual(rec.key, 'recommended');
  assert.strictEqual(rec.dealAmount, q.dealAmount);
  assert.ok(rec.dealAmount < tiers[0].dealAmount, '推荐档应低于标准档');
  assert.ok(rec.dealAmount > tiers[2].dealAmount, '推荐档应高于底线档');
});

test('低于底线进 G1 审批时，推荐档不会被改写成成交价', () => {
  const q = quoteAt(0.9);
  assert.strictEqual(q.status, 'pending', 'status=' + q.status);
  const tiers = E.docTiers(q);
  const rec = tiers.filter((t) => t.primary)[0];
  assert.strictEqual(rec.key, 'recommended');
  assert.notStrictEqual(rec.dealAmount, q.dealAmount, '低于底线的单不该把推荐档对齐成成交价');
  assert.ok(rec.dealAmount > q.dealAmount, '推荐档应高于成交价');
});

test('只有标准档和底线档时（AI 报价推荐价被标价封顶），推荐标记在标准档', () => {
  const q = quoteAt(1);
  q.tiers = [
    { key: 'standard', name: '标准价', discount: 1, dealAmount: 25394, netMargin: 0.185, netProfit: 4400, belowFloor: false, requiresG1: false },
    { key: 'floor', name: '底线价', discount: 0.9, dealAmount: 22961, netMargin: 0.1, netProfit: 2360, belowFloor: false, requiresG1: true }
  ];
  const tiers = E.docTiers(q);
  assert.deepStrictEqual(tiers.map((t) => t.key), ['standard', 'floor']);
  assert.ok(tiers[0].primary, '推荐标记应在标准档');
  assert.ok(!tiers[1].primary, '底线档不该被标成推荐');
});

test('报价单没存档位时按参数重算，仍然可用', () => {
  const q = quoteAt(1);
  q.tiers = [];
  const tiers = E.docTiers(q);
  assert.strictEqual(tiers.length, 3, '应从参数重算出三档');
  assert.ok(tiers.filter((t) => t.primary).length === 1, '应恰好有一个推荐档');
});

test('docTiers 不改动报价单里已存的档位（快照不被篡改）', () => {
  const q = quoteAt(1);
  const before = JSON.stringify(q.tiers);
  E.docTiers(q);
  assert.strictEqual(JSON.stringify(q.tiers), before);
});

test('AI 多行报价：本单报价高于底线自动锁单，逐行带官网价/本单报价/来源', () => {
  const lines = [{
    itemId: 'L1', name: 'ECS 工作节点', qty: 3, unit: '台',
    officialAmount: 10000, costAmount: 6500, ourAmount: 8500, profitAmount: 2000,
    profitPoints: 0.2, marginOnDeal: 0.2353, sourceUrl: 'https://buy.cloud.tencent.com/price/cvm/overview', capturedAt: '2026-12-01'
  }];
  const pricing = {
    rebate: 0.35, targetPoints: 0.2, minPoints: 0.1, floorPrice: 7500,
    tiers: [
      { key: 'standard', name: '官网价', discount: 1, dealAmount: 10000, netMargin: 0.35 },
      { key: 'recommended', name: '本单报价', discount: 0.85, dealAmount: 8500, netMargin: 0.2353 },
      { key: 'floor', name: '底线价', discount: 0.75, dealAmount: 7500, netMargin: 0.1333, requiresG1: true }
    ]
  };
  const q = Store.createAIQuote({ customerName: '测试客户', product: '云资源采购 · 北京 · 包年', lines, unpriced: [], pricing });
  assert.strictEqual(q.status, 'locked', 'status=' + q.status);
  assert.strictEqual(q.listAmount, 10000);
  assert.strictEqual(q.dealAmount, 8500);
  assert.strictEqual(q.lines[0].ourAmount, 8500);
  assert.ok(q.lines[0].sourceUrl.indexOf('tencent.com') > 0);
  assert.strictEqual(q.tiers.length, 3);
});

test('AI 多行报价：本单报价低于底线进 G1', () => {
  const lines = [{ itemId: 'L1', name: 'CVM', officialAmount: 10000, costAmount: 6500, ourAmount: 7000, profitAmount: 500, profitPoints: 0.05, sourceUrl: 'https://buy.cloud.tencent.com/price/cvm/overview' }];
  const pricing = { rebate: 0.35, targetPoints: 0.05, minPoints: 0.1, floorPrice: 7500, tiers: [] };
  const q = Store.createAIQuote({ customerName: '测试客户', product: '云资源采购', lines, unpriced: [], pricing });
  assert.strictEqual(q.status, 'pending', 'status=' + q.status);
  assert.ok(/低于底线/.test(q.gate.reasons[0]), q.gate.reasons.join('；'));
});

test('源码守卫：客户版只按官网价合计，不再用内部档位；金额拼接不多加号', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const body = sourceSlice(src, 'function quoteDocHTML(q)', '\n  function openQuoteModal');
  assert.ok(body.indexOf('E.docTiers(q)') < 0, '客户版不应再渲染内部档位');
  assert.ok(body.indexOf('officialTotal') >= 0, '客户版缺官网价合计');
  assert.ok(!/'\s*\+\s*\+\s*fmtMoney/.test(src), '金额前多了个一元加号，会把金额拼成 NaN');
});

test('源码守卫：客户版 quoteDocHTML 永远不出现内部字段/内部字样', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const body = sourceSlice(src, 'function quoteDocHTML(q)', '\n  function openQuoteModal');
  const forbidden = [
    'rebateAmount', 'markupAmount', 'profitAmount', 'profitPoints', 'costAmount', 'netProfit',
    '渠道返点', '我方加点', '毛利', '净收入', '成本', 'showInternal',
    '本单报价', 'ourAmount', 'dealAmount', 'docTiers', '客户折扣', '返点', '赚点'
  ];
  forbidden.forEach((token) => {
    assert.ok(body.indexOf(token) < 0, '客户版报价单函数体出现了内部字段/字样：' + token);
  });
});

test('源码守卫：客户版写清官网价来源，区分算价 API 与知识库快照', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const body = sourceSlice(src, 'function quoteDocHTML(q)', '\n  function openQuoteModal');
  assert.ok(body.indexOf('priceSourceLabel') >= 0, '客户版未按来源标注官网价');
  assert.ok(body.indexOf('官方算价 API') >= 0, '客户版缺少官方算价 API 来源文案');
  assert.ok(body.indexOf('知识库快照（非实时官网价）') >= 0, '客户版缺少知识库快照来源文案');
  assert.ok(body.indexOf('官网价来源：') >= 0, '客户版缺少官网价来源说明');
});

test('源码守卫：客户版报价单只保留官网价/官网价合计/有效期/付款', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const body = sourceSlice(src, 'function quoteDocHTML(q)', '\n  function openQuoteModal');
  ['官网价', '官网价合计', '合计', '有效期', '付款'].forEach((token) => {
    assert.ok(body.indexOf(token) >= 0, '客户版报价单缺少对客必要信息：' + token);
  });
  assert.ok(body.indexOf('本单报价') < 0, '客户版不应出现我方报价');
});

test('源码守卫：AI 报价表单不再提供“报价单带赚点与来源（内部版）”开关', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(src.indexOf('aiInternal') < 0, '不应再有 aiInternal 复选框');
  assert.ok(src.indexOf('报价单带赚点与来源') < 0, '不应再出现内部版报价单开关文案');
  assert.ok(src.indexOf('showInternal') < 0, 'app.js 不应再用 showInternal 影响客户端输出');
});

test('源码守卫：app-views 的 12 章续费报告明确是内部报告，不冒充客户版报价单', () => {
  const views = fs.readFileSync(path.join(__dirname, '..', 'app-views.js'), 'utf8');
  assert.ok(views.indexOf('本报告仅供内部续费决策，不构成对客户的正式报价') >= 0, '12 章报告缺少“仅供内部”声明');
  assert.ok(views.indexOf('报告里的成本、返佣和净收入只用于内部决策') >= 0, '12 章报告缺少内部使用提示');
  assert.ok(views.indexOf('quoteDocHTML') < 0, '客户版报价单函数不应出现在 app-views 里，避免出现第二套客户打印模板');
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
