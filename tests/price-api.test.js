/* CloudDesk 腾讯云算价 API 适配器单测：node tests/price-api.test.js
 * 用本地 mock HTTP 服务覆盖：成功、缺行、HTTP 失败、未配置。
 * 不访问真实腾讯云接口，不写真实密钥。
 */
'use strict';
const assert = require('assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

const root = path.join(__dirname, '..');
const ENV_KEYS = ['TENCENT_PRICE_API_URL', 'TENCENT_PRICE_API_KEY', 'TENCENTCLOUD_API_KEY', 'TENCENT_PRICE_TIMEOUT_MS'];

function startMock(handler) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('mock handler error: ' + err.message);
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve({ srv, url: 'http://127.0.0.1:' + srv.address().port + '/price' });
    });
  });
}

function stopMock(mock) {
  return new Promise((resolve) => mock.srv.close(resolve));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => resolve(body));
  });
}

function configure(url, key, timeoutMs) {
  process.env.TENCENT_PRICE_API_URL = url;
  process.env.TENCENT_PRICE_API_KEY = key;
  if (timeoutMs != null) process.env.TENCENT_PRICE_TIMEOUT_MS = String(timeoutMs);
}

function requirement(extra) {
  return Object.assign({
    region: '北京',
    term: 'year',
    items: [
      { itemId: 'L1', name: 'CVM', spec: '4 核 8 GiB', quantity: 2, unit: '台' },
      { itemId: 'L2', name: '对象存储', spec: '100 GB/月', quantity: 100, unit: 'GB/月' }
    ],
    mapping: [
      { itemId: 'L1', key: 'cvm', reason: '' },
      { itemId: 'L2', key: 'cos', reason: '' }
    ]
  }, extra || {});
}

(async function () {
  const api = await import(pathToFileURL(path.join(root, 'bridge', 'price-api.mjs')).href);

  console.log('\nCloudDesk 腾讯云算价 API 适配器单测\n');

  await test('成功：POST itemId，按 itemId 返回 officialAmount/listAmount/来源', async () => {
    let captured = {};
    const mock = await startMock(async (req, res) => {
      captured = {
        method: req.method,
        auth: req.headers.authorization,
        apiKey: req.headers['x-api-key'],
        contentType: req.headers['content-type'],
        body: JSON.parse(await readBody(req))
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        code: 0,
        data: {
          items: [{
            item_id: 'L1',
            official_amount: '3,000.00',
            originalAmount: 4000,
            url: 'https://buy.cloud.tencent.com/price/cvm/overview',
            title: '腾讯云 CVM 价格总览',
            captured_at: '2026-12-02'
          }]
        }
      }));
    });
    configure(mock.url, 'test-key', 5000);
    const r = await api.quoteOfficial(requirement());
    await stopMock(mock);

    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.configured, true);
    assert.strictEqual(captured.method, 'POST');
    assert.strictEqual(captured.auth, 'Bearer test-key');
    assert.strictEqual(captured.apiKey, 'test-key');
    assert.ok(/application\/json/.test(captured.contentType));
    assert.strictEqual(captured.body.currency, 'CNY');
    assert.strictEqual(captured.body.items.length, 2);
    assert.strictEqual(captured.body.items[0].itemId, 'L1');
    assert.strictEqual(captured.body.items[0].region, '北京');
    assert.strictEqual(captured.body.items[0].term, 'year');

    const p = r.items.L1;
    assert.ok(p, '缺 L1 官方价');
    assert.strictEqual(p.officialAmount, 3000);
    assert.strictEqual(p.listAmount, 4000);
    assert.strictEqual(p.sourceUrl, 'https://buy.cloud.tencent.com/price/cvm/overview');
    assert.strictEqual(p.sourceTitle, '腾讯云 CVM 价格总览');
    assert.strictEqual(p.capturedAt, '2026-12-02');
    assert.ok(!JSON.stringify(api.priceApiInfo()).includes('test-key'), '/health 信息不能带 key');
  });

  await test('缺行：只返回部分 itemId 时保留已返回价格，并列出缺价行', async () => {
    const mock = await startMock(async (req, res) => {
      await readBody(req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ prices: [{ itemId: 'L1', price: 3000 }] }));
    });
    configure(mock.url, 'test-key', 5000);
    const req = requirement();
    const r = await api.quoteOfficial(req);
    const missing = api.missingPriceItems(req, r.items);
    await stopMock(mock);

    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.ok(r.items.L1);
    assert.strictEqual(r.items.L1.officialAmount, 3000);
    assert.ok(!r.items.L2, 'L2 不应被猜出价格');
    assert.deepStrictEqual(missing.map((m) => m.itemId), ['L2']);
    assert.strictEqual(missing[0].key, 'cos');
    assert.ok(/未返回/.test(missing[0].reason), missing[0].reason);
    assert.deepStrictEqual(api.requiredPriceItems(req).map((x) => x.itemId), ['L1', 'L2']);
  });

  await test('HTTP 失败：非 2xx 返回 ok=false 和状态码，不伪造价格', async () => {
    const mock = await startMock(async (req, res) => {
      await readBody(req);
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('upstream unavailable');
    });
    configure(mock.url, 'test-key', 5000);
    const r = await api.quoteOfficial(requirement());
    await stopMock(mock);

    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.configured, true);
    assert.strictEqual(r.status, 503);
    assert.deepStrictEqual(r.items, {});
    assert.ok(/HTTP 503/.test(r.reason), r.reason);
    assert.ok(/upstream unavailable/.test(r.reason), r.reason);
  });

  await test('未配置：返回 configured=false，不发起请求，/health 状态不泄露 key', async () => {
    ENV_KEYS.forEach((k) => { delete process.env[k]; });
    const info = api.priceApiInfo();
    assert.strictEqual(api.priceApiConfigured(), false);
    assert.strictEqual(info.configured, false);
    assert.strictEqual(info.keySet, false);
    assert.ok(/未配置/.test(info.reason), info.reason);
    const r = await api.quoteOfficial(requirement());
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.configured, false);
    assert.deepStrictEqual(r.items, {});
    assert.ok(/未配置/.test(r.reason), r.reason);
  });

  await test('兼容 result/data 包装与 keyed-object items', async () => {
    const mock = await startMock(async (req, res) => {
      await readBody(req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        result: {
          data: {
            items: { L1: { amount: 1234.56, source_url: 'https://example.com/price', source_title: '官方价' } }
          }
        }
      }));
    });
    configure(mock.url, 'test-key', 5000);
    const r = await api.quoteOfficial(requirement());
    await stopMock(mock);

    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.items.L1.officialAmount, 1234.56);
    assert.strictEqual(r.items.L1.listAmount, null);
    assert.strictEqual(r.items.L1.sourceUrl, 'https://example.com/price');
    assert.strictEqual(r.items.L1.sourceTitle, '官方价');
  });

  ENV_KEYS.forEach((k) => { delete process.env[k]; });
  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => { console.error('测试脚本异常：', err); process.exit(1); });
