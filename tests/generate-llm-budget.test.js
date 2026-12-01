/* CloudDesk 内容包生成回归：node tests/generate-llm-budget.test.js
 * 反馈 fb-8f9b46c5f597：修复内容生成时报「AI 生成失败，已回退模板：模型输出无法 JSON.parse：」。
 * 根因：/generate 给推理型模型（deepseek-flash）的 max_tokens 只有 3200，思考 token 把额度
 *       吃光后 finish_reason=length、content 是空串，错误信息只剩一个没有内容的冒号。
 * 这里用假模型接口起一个真 bridge 进程，验证：
 *   1) /generate 发出 >= 20000 的预算，拿到合法内容包；
 *   2) 模型仍然只思考不输出时，错误里带 finish_reason / reasoning_tokens / max_tokens；
 *   3) 输出被截断时明确说被截断，不再伪装成「JSON.parse」。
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
    choices: [{
      index: 0,
      finish_reason: over.finish_reason || 'stop',
      message: { role: 'assistant', content: over.content }
    }],
    usage: {
      prompt_tokens: 1201,
      completion_tokens: over.completion_tokens || 3200,
      total_tokens: 4401,
      completion_tokens_details: { reasoning_tokens: over.reasoning_tokens || 0 }
    }
  });
}
function goodPack() {
  const ks = ['选题', '人群', '钩子', '支点', '案例', '反差', '清单', '改写', '标签', '检查'];
  return {
    hook: '续费一涨价，先把官网折扣价、返点赚点、续费对比表算清楚再谈',
    points: ['先算官网折扣价', '再算返点与赚点', '给续费对比表'],
    master: ks.map((k, i) => ({ k, v: '第 ' + (i + 1) + ' 段' })),
    variants: {
      bilibili: { title: '续费涨价怎么谈', body: '正文：先把官网折扣价算清楚。', tags: ['云渠道'], visual: '报价表封面' },
      douyin: { title: '续费涨价', body: '正文：先算官网折扣价。', tags: [], visual: '首帧报价表' },
      xhs: { title: '续费报价', body: '正文：先算官网折扣价。', tags: ['报价'], visual: '报价表封面' },
      channels: { title: '续费报价', body: '正文：先算官网折扣价。', tags: [], visual: '首帧报价表' }
    },
    assumptions: []
  };
}
function post(port, data) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/generate', method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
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
function waitHealth(port, child) {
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
  console.log('\nCloudDesk 内容包生成预算/错误信息回归\n');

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
          ? envelope({ content: JSON.stringify(goodPack()), finish_reason: 'stop', completion_tokens: 8788, reasoning_tokens: 6667 })
          : envelope({ content: '', finish_reason: 'length', completion_tokens: body.max_tokens || 3200, reasoning_tokens: body.max_tokens || 3200 });
      } else if (scenario === 'always-empty') {
        payload = envelope({ content: '', finish_reason: 'length', completion_tokens: 3200, reasoning_tokens: 3200 });
      } else {
        payload = envelope({ content: '{"hook":"续费涨价","points":["先算官网折扣价"', finish_reason: 'length' });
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
    await waitHealth(bridgePort, child);

    scenario = 'big-budget-ok';
    const ok = await post(bridgePort, { topic: '腾讯云代理商续费被涨价怎么报价', product: 'WorkBuddy 企业版', audience: '10-50 人的云代理商', points: ['先算官网折扣价', '再算返点与赚点', '给续费对比表'], tone: '实战复盘' });
    test('/generate 给推理模型留足预算（>=20000），成功返回四平台内容包', () => {
      assert.strictEqual(ok.status, 200, 'HTTP ' + ok.status + ' ' + JSON.stringify(ok.body).slice(0, 200));
      assert.strictEqual(ok.body.ok, true, 'ok 字段');
      assert.strictEqual(ok.body.generator, 'llm');
      assert.strictEqual(ok.body.pack.master.length, 10, 'master 段数');
      assert.deepStrictEqual(Object.keys(ok.body.pack.variants).sort(), ['bilibili', 'channels', 'douyin', 'xhs']);
    });
    test('请求体里的 max_tokens 与默认 32000 一致，不再用 3200', () => {
      assert.ok(seen.length >= 1, '假模型没收到请求');
      assert.strictEqual(seen[0].max_tokens, 32000, '实际 max_tokens=' + seen[0].max_tokens);
      assert.strictEqual(seen[0].model, 'deepseek-flash');
    });

    scenario = 'always-empty';
    const empty = await post(bridgePort, { topic: '续费报价怎么算' });
    test('模型只思考不输出时，错误带 finish_reason / reasoning_tokens / max_tokens', () => {
      assert.strictEqual(empty.status, 502, 'HTTP ' + empty.status);
      const msg = empty.body && empty.body.message || '';
      assert.ok(/finish_reason=length/.test(msg), '缺 finish_reason：' + msg);
      assert.ok(/reasoning_tokens=3200/.test(msg), '缺 reasoning_tokens：' + msg);
      assert.ok(/max_tokens=32000/.test(msg), '缺 max_tokens：' + msg);
      assert.ok(!/JSON\.parse：\s*$/.test(msg), '错误信息不能只有一个空冒号：' + msg);
    });

    scenario = 'truncated-json';
    const cut = await post(bridgePort, { topic: '续费报价怎么算' });
    test('输出被截断时明确说明截断，而不是「无法 JSON.parse」', () => {
      assert.strictEqual(cut.status, 502, 'HTTP ' + cut.status);
      const msg = cut.body && cut.body.message || '';
      assert.ok(/截断/.test(msg), '缺截断提示：' + msg);
      assert.ok(!/^模型输出无法 JSON\.parse/.test(msg), '不该再报 JSON.parse：' + msg);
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
