/* CloudDesk AI 报价自动落库 + 逐项拆解回归：node tests/quote-ai-autosave.test.js
 * 反馈 fb-d15f5cb60bed：AI 生成完报价单后没有主动保存到报价台账，每项报价也没有
 * 「官网折扣 / 原价 / 折后价 / 我们报价」的拆解。
 * 这里校验三件事：定价层能算出原价与官网折扣；Store 落库并支持重新解析原位替换；
 * app.js 的 AI 成功回调会自动保存、结果表与报价单都展示四列拆解。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); }
};
globalThis.CloudDeskEngine = require('../engine.js');
require('../seed.js');
require('../store.js');
const Store = globalThis.CloudDeskStore;
Store.load();

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
function bodyOf(startMarker) {
  const i = src.indexOf(startMarker);
  assert.ok(i >= 0, 'app.js 里找不到：' + startMarker);
  const open = i + startMarker.length - 1;
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(open + 1, j); }
  }
  throw new Error('花括号不配对：' + startMarker);
}

const aiLine = (extra) => Object.assign({
  itemId: 'L1', name: '云服务器', spec: '标准型SA9 2核4GB', qty: 3, unit: '台',
  officialAmount: 3022.86, costAmount: 1964.86, ourAmount: 2569.43, profitAmount: 604.57,
  profitPoints: 0.2, marginOnDeal: 0.2353, sourceUrl: 'https://buy.cloud.tencent.com/price/cvm/overview',
  listUnit: 1574.4, listAmount: 4723.2, officialDiscount: 0.64
}, extra || {});

const pricing = { rebate: 0.35, targetPoints: 0.2, minPoints: 0.1, floorPrice: 2100, tiers: [] };

(async function () {
  const core = await import(pathToFileURL(path.join(root, 'bridge', 'quote-core.mjs')).href);
  const kb = core.loadKb([root]);

  console.log('\nCloudDesk AI 报价自动保存 + 逐项拆解回归\n');

  test('定价层：CVM 行算出原价（标准月价×12）与官网折扣 6.4 折', () => {
    const r = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'CVM', spec: '标准型SA9 2核4GB', quantity: 3, unit: '台' }],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    const l = r.lines[0];
    assert.ok(l.listAmount > l.officialAmount, '原价应高于折后官网价：' + l.listAmount + ' / ' + l.officialAmount);
    assert.strictEqual(l.listUnit, 1574.4, '原价单价=' + l.listUnit);
    assert.strictEqual(l.listAmount, 4723.2, '原价合计=' + l.listAmount);
    assert.strictEqual(l.officialDiscount, 0.64, '官网折扣=' + l.officialDiscount);
    assert.strictEqual(r.totals.listAmount, 4723.2);
    assert.ok(Math.abs(r.totals.officialDiscount - 0.64) < 1e-6, '合计折扣=' + r.totals.officialDiscount);
  });

  test('定价层：知识库只存折后价的物料不编造折扣（原价=折后价，折扣=0）', () => {
    const r = core.priceRequirement({
      region: '北京', term: 'year',
      items: [{ itemId: 'L1', name: 'TKE', quantity: 1, unit: '个' }],
      mapping: [{ itemId: 'L1', key: 'tke-cluster', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    const l = r.lines[0];
    assert.strictEqual(l.listAmount, l.officialAmount);
    assert.strictEqual(l.officialDiscount, 0);
  });

  test('同一资源合并后原价与折扣跟着数量重算', () => {
    const r = core.priceRequirement({
      region: '北京', term: 'year',
      items: [
        { itemId: 'L1', name: 'CVM', spec: '标准型SA9 2核4GB', quantity: 2, unit: '台' },
        { itemId: 'L2', name: 'CVM', spec: '标准型SA9 2核4GB', quantity: 1, unit: '台' }
      ],
      mapping: [{ itemId: 'L1', key: 'cvm', reason: '' }, { itemId: 'L2', key: 'cvm', reason: '' }]
    }, kb, { rebate: 0.35, targetPoints: 0.2 });
    const l = r.lines[0];
    assert.strictEqual(l.qty, 3);
    assert.strictEqual(l.listAmount, 4723.2);
    assert.strictEqual(l.officialDiscount, 0.64);
  });

  test('Store 落库：逐行保留原价/官网折扣，报价单带原价合计', () => {
    const q = Store.createAIQuote({ customerName: '测试客户', product: '云资源采购', lines: [aiLine()], unpriced: [], pricing });
    const l = q.lines[0];
    assert.strictEqual(l.listAmount, 4723.2, 'line.listAmount=' + l.listAmount);
    assert.strictEqual(l.listUnit, 1574.4);
    assert.strictEqual(l.officialDiscount, 0.64);
    assert.strictEqual(q.officialListAmount, 4723.2, 'quote.officialListAmount=' + q.officialListAmount);
    assert.ok(Math.abs(q.officialDiscount - 0.64) < 1e-6);
    assert.strictEqual(q.listAmount, 3022.86, 'q.listAmount 仍是官网折后价口径');
  });

  test('重新解析：未审批的 AI 单原位替换，单号不变、台账不重复', () => {
    const q1 = Store.createAIQuote({ customerName: '测试客户', product: '第一版', lines: [aiLine()], unpriced: [], pricing });
    const q2 = Store.createAIQuote({
      customerName: '测试客户', product: '第二版', lines: [aiLine({ ourAmount: 2400, profitAmount: 435, listAmount: 4723.2 })],
      unpriced: [], pricing, replaceId: q1.id
    });
    assert.strictEqual(q2.id, q1.id, '应原位替换同一张单');
    assert.strictEqual(q2.no, q1.no, '单号应保留 ' + q1.no + ' → ' + q2.no);
    assert.strictEqual(Store.state.quotes.filter((x) => x.id === q1.id).length, 1, '台账里出现了重复单');
    assert.strictEqual(Store.quote(q1.id).product, '第二版');
  });

  test('人工审批过的 AI 单不被重新解析覆盖（另开一张新单）', () => {
    const q1 = Store.createAIQuote({ customerName: '测试客户', product: '已审批版', lines: [aiLine()], unpriced: [], pricing });
    Store.approveQuote(q1.id, '张智敏', '客户已确认');
    const q2 = Store.createAIQuote({ customerName: '测试客户', product: '重算版', lines: [aiLine()], unpriced: [], pricing, replaceId: q1.id });
    assert.notStrictEqual(q2.id, q1.id, '已人工审批的单不能被覆盖');
    assert.strictEqual(Store.quote(q1.id).product, '已审批版');
  });

  test('app.js：AI 报价成功后会调用 aiSaveQuote 自动落库', () => {
    const runBody = bodyOf("CD.actions['ai-run'] = function (el) {");
    assert.ok(/aiSaveQuote\s*\(\s*st\s*,\s*res\s*\)/.test(runBody), 'ai-run 成功回调没有 aiSaveQuote，结果不会进报价台账');
    assert.ok(/已自动保存到报价台账/.test(runBody), '没有把保存结果告诉用户');
    const saveBody = bodyOf('function aiSaveQuote(st, r) {');
    assert.ok(/replaceId\s*=\s*st\.savedQuoteId/.test(saveBody), '重新解析没有带 replaceId，会堆重复单');
  });

  test('app.js：结果表有 我们报价；客户版只出官网价，不再有 本单报价/我们报价', () => {
    const resultBody = bodyOf('function aiResultHTML(st) {');
    ['原价（年）', '官网折扣', '折后官网价（年）', '我们报价（年）'].forEach((h) => {
      assert.ok(resultBody.indexOf(h) >= 0, '报价结果表缺列：' + h);
    });
    const docBody = bodyOf('function quoteDocHTML(q) {');
    ['原价（年）', '官网折扣', '折后官网价（年）', '官网价合计'].forEach((h) => {
      assert.ok(docBody.indexOf(h) >= 0, '客户版缺列：' + h);
    });
    ['本单报价', '我们报价'].forEach((h) => {
      assert.ok(docBody.indexOf(h) < 0, '客户版不应出现我方报价：' + h);
    });
  });

  test('app.js：已保存时按钮改为查看，客户改名会同步到报价单', () => {
    const applyBody = bodyOf("CD.actions['ai-apply'] = function () {");
    assert.ok(/openQuoteModal\(saved\.id, false\)/.test(applyBody), '已保存时应直接打开那张单');
    assert.ok(/修改报价单客户名称/.test(src), '客户名补填后没有同步到已保存的报价单');
  });

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})();
