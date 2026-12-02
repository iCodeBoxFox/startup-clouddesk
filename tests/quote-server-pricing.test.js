/* CloudDesk /quote 算价主链路端到端单测：node tests/quote-server-pricing.test.js
 * 启动真实 bridge/server.mjs，但把 LLM 和腾讯云算价 API 都指向本地 mock。
 * 覆盖：/health 配置状态、INVALID_MARGIN_RANGE、API 成功、API 缺行、API 失败、未配置回退 KB。
 * 不访问真实腾讯云/平台接口，不写真实密钥。
 */
'use strict';
const assert = require('assert');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const serverFile = path.join(root, 'bridge', 'server.mjs');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => resolve(body));
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const REQUIREMENT = {
  customer: '测试客户',
  region: '北京',
  term: 'year',
  currency: 'CNY',
  items: [
    { itemId: 'L1', name: 'ECS 工作节点', spec: '4 vCPU、8 GiB', quantity: 1, unit: '台', term: 'year', note: '', billing: 'prepay' },
    { itemId: 'L2', name: '对象存储', spec: '100 GB/月', quantity: 100, unit: 'GB/月', term: 'year', note: '', billing: 'prepay' }
  ],
  mapping: [
    { itemId: 'L1', key: 'cvm', reason: '官方资源：CVM 标准型SA9 4核8G' },
    { itemId: 'L2', key: 'cos', reason: '官方资源：COS 标准存储' }
  ],
  questions: [],
  assumptions: []
};

const PRICE_OK = {
  items: [
    { itemId: 'L1', officialAmount: 10000, listAmount: 12500, sourceUrl: 'https://price-api.example.com/L1', sourceTitle: '算价 API L1', capturedAt: '2026-12-02' },
    { itemId: 'L2', officialAmount: 1200, listAmount: 1500, sourceUrl: 'https://price-api.example.com/L2', sourceTitle: '算价 API L2', capturedAt: '2026-12-02' }
  ]
};

async function startMock() {
  const state = { priceMode: 'ok', priceCalls: 0, llmCalls: 0 };
  const srv = http.createServer(async (req, res) => {
    if (req.url === '/v1/chat/completions') {
      await readBody(req);
      state.llmCalls++;
      sendJson(res, 200, {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(REQUIREMENT) } }],
        usage: { total_tokens: 10 }
      });
      return;
    }
    if (req.url === '/price') {
      await readBody(req);
      state.priceCalls++;
      if (state.priceMode === 'fail') {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('mock price upstream error');
        return;
      }
      if (state.priceMode === 'partial') {
        sendJson(res, 200, { items: [PRICE_OK.items[0]] });
        return;
      }
      sendJson(res, 200, PRICE_OK);
      return;
    }
    sendJson(res, 404, { error: 'not found' });
  });
  await new Promise((resolve, reject) => {
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', resolve);
  });
  return { srv, state, base: 'http://127.0.0.1:' + srv.address().port };
}

function stopMock(mock) {
  return new Promise((resolve) => mock.srv.close(resolve));
}

async function startBridge(port, mockBase, withPriceApi) {
  const env = Object.assign({}, process.env, {
    PORT: String(port),
    LLM_BASE_URL: mockBase + '/v1',
    LLM_API_KEY: 'test-llm-key',
    LLM_MODEL: 'mock-model',
    BRIDGE_TOKEN: '',
    TENCENT_PRICE_API_URL: withPriceApi ? mockBase + '/price' : '',
    TENCENT_PRICE_API_KEY: withPriceApi ? 'test-price-key' : '',
    TENCENT_PRICE_TIMEOUT_MS: '5000'
  });
  const proc = spawn(process.execPath, [serverFile], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', (c) => { out += c; });
  proc.stderr.on('data', (c) => { out += c; });
  const base = 'http://127.0.0.1:' + port;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (proc.exitCode != null) throw new Error('bridge 提前退出：' + out.slice(0, 1000));
    try {
      const r = await fetch(base + '/health');
      if (r.ok) return { proc, base, output: () => out };
    } catch { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill('SIGKILL');
  throw new Error('bridge 启动超时：' + out.slice(0, 1000));
}

function stopBridge(bridge) {
  return new Promise((resolve) => {
    if (bridge.proc.exitCode != null) { resolve(); return; }
    const timer = setTimeout(() => bridge.proc.kill('SIGKILL'), 2000);
    bridge.proc.once('exit', () => { clearTimeout(timer); resolve(); });
    bridge.proc.kill('SIGTERM');
  });
}

async function postQuote(base, body) {
  const res = await fetch(base + '/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  let data = {};
  try { data = await res.json(); } catch { /* 保留空对象 */ }
  return { status: res.status, data };
}

(async function () {
  console.log('\nCloudDesk /quote 算价主链路端到端单测\n');

  const mock = await startMock();
  const port = await freePort();
  const bridge = await startBridge(port, mock.base, true);
  const noApiPort = await freePort();
  let noApiBridge = null;

  try {
    await test('/health 显示算价 API 已配置，且不泄露 key', async () => {
      const r = await fetch(bridge.base + '/health');
      const h = await r.json();
      assert.strictEqual(h.priceApi.configured, true);
      assert.ok(h.priceApi.host.indexOf('127.0.0.1') >= 0, JSON.stringify(h.priceApi));
      assert.strictEqual(h.priceApi.keySet, true);
      assert.strictEqual(h.quote.pricingSource, 'api');
      assert.ok(!JSON.stringify(h).includes('test-price-key'), '/health 不能带 key');
      assert.ok(!JSON.stringify(h).includes('/price'), '/health 不能带完整 URL');
    });

    await test('minPoints > targetPoints → 422 INVALID_MARGIN_RANGE，不调 LLM/算价 API', async () => {
      const beforeLlm = mock.state.llmCalls;
      const beforePrice = mock.state.priceCalls;
      const r = await postQuote(bridge.base, { text: '一台 4 核 8G 云服务器', targetPoints: 0.1, minPoints: 0.15 });
      assert.strictEqual(r.status, 422, JSON.stringify(r.data));
      assert.strictEqual(r.data.code, 'INVALID_MARGIN_RANGE');
      assert.strictEqual(r.data.details.minPoints, 0.15);
      assert.strictEqual(r.data.details.targetPoints, 0.1);
      assert.strictEqual(mock.state.llmCalls, beforeLlm, '非法区间不应调用 LLM');
      assert.strictEqual(mock.state.priceCalls, beforePrice, '非法区间不应调用算价 API');
    });

    await test('算价 API 成功：逐行 priceSource=api，profitPoints=0.15，floor 按 0.10', async () => {
      mock.state.priceMode = 'ok';
      const r = await postQuote(bridge.base, { text: '两台资源', rebate: 0.35, targetPoints: 0.15, minPoints: 0.10 });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.pricingSource, 'api');
      assert.strictEqual(r.data.lines.length, 2);
      r.data.lines.forEach((l) => assert.strictEqual(l.priceSource, 'api'));
      const l1 = r.data.lines.filter((l) => l.itemId === 'L1')[0];
      const l2 = r.data.lines.filter((l) => l.itemId === 'L2')[0];
      assert.strictEqual(l1.officialAmount, 10000);
      assert.strictEqual(l1.listAmount, 12500);
      assert.strictEqual(l1.officialDiscount, 0.8);
      assert.strictEqual(l1.sourceUrl, 'https://price-api.example.com/L1');
      assert.strictEqual(l1.profitPoints, 0.15);
      assert.strictEqual(l2.officialAmount, 1200);
      assert.strictEqual(r.data.pricing.targetPoints, 0.15);
      assert.strictEqual(r.data.pricing.minPoints, 0.10);
      assert.strictEqual(r.data.pricing.floorPrice, 8400);
      assert.strictEqual(r.data.pricing.targetPrice, 8960);
      assert.ok(!r.data.warnings.some((w) => w.indexOf('未配置') >= 0), r.data.warnings.join('；'));
    });

    await test('算价 API 缺行 → 502 PRICE_API_INCOMPLETE，missing 列出缺哪几行', async () => {
      mock.state.priceMode = 'partial';
      const r = await postQuote(bridge.base, { text: '两台资源', targetPoints: 0.15, minPoints: 0.10 });
      assert.strictEqual(r.status, 502, JSON.stringify(r.data));
      assert.strictEqual(r.data.code, 'PRICE_API_INCOMPLETE');
      assert.strictEqual(r.data.pricingSource, 'api');
      assert.deepStrictEqual(r.data.missing.map((m) => m.itemId), ['L2']);
      assert.strictEqual(r.data.missing[0].key, 'cos');
      assert.ok(/L2/.test(r.data.message), r.data.message);
    });

    await test('算价 API HTTP 失败 → 502 PRICE_API_FAILED，不回退知识库冒充官网价', async () => {
      mock.state.priceMode = 'fail';
      const r = await postQuote(bridge.base, { text: '两台资源', targetPoints: 0.15, minPoints: 0.10 });
      assert.strictEqual(r.status, 502, JSON.stringify(r.data));
      assert.strictEqual(r.data.code, 'PRICE_API_FAILED');
      assert.strictEqual(r.data.pricingSource, 'api');
      assert.ok(/HTTP 500/.test(r.data.message), r.data.message);
      assert.strictEqual(r.data.lines, undefined, '失败时不能返回已计价行');
    });

    noApiBridge = await startBridge(noApiPort, mock.base, false);

    await test('未配置算价 API：回退 KB 且带 pricingSource=kb 和 warning，不声称官网价', async () => {
      const h = await (await fetch(noApiBridge.base + '/health')).json();
      assert.strictEqual(h.priceApi.configured, false);
      assert.strictEqual(h.quote.pricingSource, 'kb-fallback');
      assert.ok(/未配置/.test(h.priceApi.reason), h.priceApi.reason);

      const r = await postQuote(noApiBridge.base, { text: '两台资源', rebate: 0.35, targetPoints: 0.15, minPoints: 0.10 });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      assert.strictEqual(r.data.pricingSource, 'kb');
      assert.ok(r.data.warnings.some((w) => w.indexOf('未配置') >= 0 && w.indexOf('不是实时官网价') >= 0), r.data.warnings.join('；'));
      assert.ok(r.data.pricing.warnings.some((w) => w.indexOf('不是实时官网价') >= 0), r.data.pricing.warnings.join('；'));
      assert.strictEqual(r.data.pricing.pricingSource, 'kb');
      assert.strictEqual(r.data.kb.pricingSource, 'kb');
      r.data.lines.forEach((l) => assert.strictEqual(l.priceSource, 'kb'));
      assert.ok(r.data.lines.length >= 1);
    });
  } finally {
    if (noApiBridge) await stopBridge(noApiBridge);
    await stopBridge(bridge);
    await stopMock(mock);
  }

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => { console.error('测试脚本异常：', err); process.exit(1); });
