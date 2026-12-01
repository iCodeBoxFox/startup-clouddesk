/* CloudDesk 客户诉求抽取回归：node tests/parse-requirement-budget.test.js
 * 和 fb-8f9b46c5f597 同根因的另一处：/parse-requirement 给推理型模型（deepseek-flash）的
 * max_tokens 只有 1200。长需求会让模型思考 4000+ token，额度吃光后 finish_reason=length、
 * content 是空串，页面静默回退本地规则，只留下「模型没有返回内容」。
 * 这里用假模型接口起一个真 bridge 进程，验证：
 *   1) /parse-requirement 发出 >= 20000 的预算，长需求能抽出结构化诉求；
 *   2) 模型只思考不输出时，错误带 finish_reason / reasoning_tokens / max_tokens；
 *   3) 输出被截断时明确说被截断。
 */
'use strict';
const assert = require('assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const serverFile = path.join(root, 'bridge', 'server.mjs');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}
function envelope(over) {
  return JSON.stringify({
    id: 'chatcmpl-test',
    model: 'deepseek-flash',
    choices: [{ index: 0, finish_reason: over.finish_reason || 'stop', message: { role: 'assistant', content: over.content } }],
    usage: {
      prompt_tokens: 900,
      completion_tokens: over.completion_tokens || 1200,
      total_tokens: 2100,
      completion_tokens_details: { reasoning_tokens: over.reasoning_tokens || 0 }
    }
  });
}
function goodRequirement() {
  return {
    type: 'cvm',
    customer: '杭州云启科技有限公司',
    region: '北京',
    family: '标准型SA9',
    specCode: 'SA9',
    cpuMem: '2核8GB',
    qty: 5,
    term: 'year',
    budgetYuan: 80000,
    delivery: true,
    notes: '下周三前交付；另需 2TB COS 标准存储',
    error: null
  };
}
function post(port, data) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/parse-requirement', method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let body = null;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { body = Buffer.concat(chunks).toString('utf8'); }
        resolve({ status: res.statusCode, body });
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify(data || {}));
  });
}
function waitHealth(port) {
  const deadline = Date.now() + 15000;
  return new Promise((resolve, reject) => {
    (function tick() {
      fetch('http://127.0.0.1:' + port + '/health')
        .then((r) => r.json())
        .then((d) => (d && d.ok ? resolve(d) : retry()))
        .catch(retry);
      function retry() {
        if (Date.now() > deadline) reject(new Error('bridge 未在 15s 内就绪'));
        else setTimeout(tick, 200);
      }
    })();
  });
}

(async function () {
  console.log('\nCloudDesk 客户诉求抽取预算/错误信息回归\n');

  const mockPort = await freePort();
  const bridgePort = await freePort();
  let scenario = 'big-budget-ok';
  const seen = [];
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { body = {}; }
      seen.push({ max_tokens: body.max_tokens, model: body.model, messages: body.messages });
      let payload;
      if (scenario === 'big-budget-ok') {
        payload = body.max_tokens >= 20000
          ? envelope({ content: JSON.stringify(goodRequirement()), finish_reason: 'stop', completion_tokens: 4984, reasoning_tokens: 4847 })
          : envelope({ content: '', finish_reason: 'length', completion_tokens: body.max_tokens || 1200, reasoning_tokens: body.max_tokens || 1200 });
      } else if (scenario === 'always-empty') {
        payload = envelope({ content: '', finish_reason: 'length', completion_tokens: 1200, reasoning_tokens: 1200 });
      } else {
        payload = envelope({ content: '{"type":"cvm","customer":"杭州云启', finish_reason: 'length' });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(payload);
    });
  });
  await new Promise((r) => mock.listen(mockPort, '127.0.0.1', r));

  const child = spawn(process.execPath, [serverFile], {
    cwd: root,
    env: Object.assign({}, process.env, {
      PORT: String(bridgePort),
      LLM_BASE_URL: 'http://127.0.0.1:' + mockPort + '/v1',
      LLM_API_KEY: 'test-key',
      LLM_MODEL: 'deepseek-flash',
      DAILY_GENERATE_MAX: '50'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (c) => { logs += c.toString(); });
  child.stderr.on('data', (c) => { logs += c.toString(); });

  try {
    await waitHealth(bridgePort);

    scenario = 'big-budget-ok';
    const ok = await post(bridgePort, { text: '客户是杭州一家做电商的代理商，要采购 5 台标准型 SA9 2核8GB 云服务器，包年，预算八万左右，希望下周三前交付。' });
    test('/parse-requirement 留足预算后能抽出结构化诉求', () => {
      assert.strictEqual(ok.status, 200, 'HTTP ' + ok.status + ' ' + JSON.stringify(ok.body).slice(0, 200));
      assert.strictEqual(ok.body.ok, true, 'ok 字段');
      const r = ok.body.result || {};
      assert.strictEqual(r.type, 'cvm');
      assert.strictEqual(r.customer, '杭州云启科技有限公司');
      assert.strictEqual(r.qty, 5);
      assert.strictEqual(r.term, 'year');
      assert.strictEqual(r.budgetYuan, 80000);
      assert.strictEqual(r.delivery, true);
    });
    test('请求体里的 max_tokens 与默认 32000 一致，不再用 1200', () => {
      assert.ok(seen.length >= 1, '假模型没收到请求');
      assert.strictEqual(seen[0].max_tokens, 32000, '实际 max_tokens=' + seen[0].max_tokens);
      assert.strictEqual(seen[0].model, 'deepseek-flash');
    });

    scenario = 'always-empty';
    const empty = await post(bridgePort, { text: '客户要 5 台云服务器，包年' });
    test('模型只思考不输出时，错误带 finish_reason / reasoning_tokens / max_tokens', () => {
      assert.strictEqual(empty.status, 502, 'HTTP ' + empty.status);
      const msg = empty.body && empty.body.message || '';
      assert.ok(/finish_reason=length/.test(msg), '缺 finish_reason：' + msg);
      assert.ok(/reasoning_tokens=1200/.test(msg), '缺 reasoning_tokens：' + msg);
      assert.ok(/max_tokens=32000/.test(msg), '缺 max_tokens：' + msg);
    });

    scenario = 'truncated-json';
    const cut = await post(bridgePort, { text: '客户要 5 台云服务器，包年' });
    test('输出被截断时明确说明截断', () => {
      assert.strictEqual(cut.status, 502, 'HTTP ' + cut.status);
      const msg = cut.body && cut.body.message || '';
      assert.ok(/截断/.test(msg), '缺截断提示：' + msg);
    });

    console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败');
    if (failures.length) {
      console.log('bridge 日志：\n' + logs.split('\n').slice(-15).join('\n'));
      process.exitCode = 1;
    }
  } catch (e) {
    console.error('回归测试启动失败：', e.message);
    if (logs) console.error(logs.split('\n').slice(-20).join('\n'));
    process.exitCode = 1;
  } finally {
    child.kill('SIGKILL');
    mock.close();
  }
})();
