/* CloudDesk 图文发布回归：node tests/publish-image-text.test.js
 * 用户反馈：抖音台账发布失败，页面提示「请先选择视频或图片」，但台账只要图文、不需要视频。
 * 修复要求：媒体平台先自动生成封面图（1080×1440 PNG）→ 上传到页面 → 标题正文出现后填入 → 点发布。
 * 这里用真 Chrome（headless）+ bridge 自带的 /mock-media 页（模拟「先选图才出现输入框」），
 * 验证整条链路；没有 Chrome 的环境会显式跳过，不算通过。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const serverFile = path.join(root, 'bridge', 'server.mjs');

function chromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].find((p) => fs.existsSync(p)) || '';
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
function post(port, pathname, data) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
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
  const deadline = Date.now() + 20000;
  return new Promise((resolve, reject) => {
    (function tick() {
      fetch('http://127.0.0.1:' + port + '/health')
        .then((r) => r.json())
        .then((d) => (d && d.ok ? resolve(d) : retry()))
        .catch(retry);
      function retry() {
        if (Date.now() > deadline) reject(new Error('bridge 未在 20s 内就绪'));
        else setTimeout(tick, 250);
      }
    })();
  });
}
async function closeChrome(cdpPort) {
  try {
    const ver = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/version', { signal: AbortSignal.timeout(2000) })).json();
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; setTimeout(r, 1000); });
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close', params: {} }));
    await new Promise((r) => setTimeout(r, 800));
    ws.close();
  } catch (e) { /* Chrome 已退出 */ }
}

(async function () {
  console.log('\nCloudDesk 图文发布（封面图 + 标题正文）回归\n');
  const chrome = chromeBinary();
  if (!chrome) {
    console.log('  skip  没有找到 Chrome（可设 CHROME_PATH），本机图文发布无法验证');
    process.exitCode = 0;
    return;
  }
  const port = await freePort();
  const cdpPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'clouddesk-cdp-'));
  const child = spawn(process.execPath, [serverFile], {
    cwd: root,
    env: Object.assign({}, process.env, {
      PORT: String(port), CDP_PORT: String(cdpPort), CHROME_PROFILE: profile,
      HEADLESS: '1', PUBLISH_AUTO: '1', CHROME_PATH: chrome
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', (c) => { logs += c.toString(); });
  child.stderr.on('data', (c) => { logs += c.toString(); });

  let failed = 0;
  try {
    await waitHealth(port);
    const res = await post(port, '/publish', {
      platform: 'mock-media',
      title: 'AI审合同靠谱吗？先看这3步',
      body: 'AI审合同靠不靠谱，先看它能不能把报价、账期、赔付条款拎出来。合同先分流，模板先比对；高频条款做成条款库；审阅意见留痕。',
      tags: ['AI审合同', '合同管理'],
      topic: '50人电商公司问：AI 审合同靠谱吗',
      points: ['先看能不能拎出报价、账期、赔付条款', '高频条款做成可复用条款库', '审阅意见留痕，谁改谁确认'],
      autoPublish: true
    });
    const d = res.body || {};
    const checks = [
      ['返回 200', res.status === 200 && d.ok === true, 'HTTP ' + res.status + ' ' + JSON.stringify(d).slice(0, 200)],
      ['不需要视频，标记为图文', d.needsMedia === true && d.media === '图文', 'needsMedia=' + d.needsMedia + ' media=' + d.media],
      ['自动生成了封面图文件', !!d.coverFile && fs.existsSync(d.coverFile), 'coverFile=' + d.coverFile],
      ['封面图是 1080×1440 PNG', (() => {
        if (!d.coverFile || !fs.existsSync(d.coverFile)) return false;
        const b = fs.readFileSync(d.coverFile);
        return b.length > 30000 && b.slice(1, 4).toString() === 'PNG' && b.readUInt32BE(16) === 1080 && b.readUInt32BE(20) === 1440;
      })(), 'bytes=' + (d.coverBytes || 0)],
      ['封面图上传到页面', d.uploaded === true, 'uploaded=' + d.uploaded],
      ['标题和正文填入', d.filled === true, 'filled=' + d.filled],
      ['点击发布并检测到成功', d.published === true, 'published=' + d.published + ' msg=' + d.message],
      ['没有误报登录', d.needsLogin === false, 'needsLogin=' + d.needsLogin]
    ];
    for (const [name, pass, detail] of checks) {
      if (pass) console.log('  ok  ' + name);
      else { failed++; console.log('FAIL  ' + name + '\n      ' + detail); }
    }

    /* 未登录的平台要单独报登录，而不是报「请先选视频」；用本机登录墙页，避免依赖真实平台可达性 */
    const loginProbe = await post(port, '/publish', {
      platform: 'mock-login', title: '未登录测试', body: '只验证登录检测，不会发布。', tags: [], topic: '登录检测', autoPublish: true
    });
    const lp = loginProbe.body || {};
    if (lp.needsLogin === true && /登录/.test(lp.message || '') && lp.published === false && lp.uploaded === false) console.log('  ok  未登录时提示先扫码登录，不误报缺视频');
    else { failed++; console.log('FAIL  未登录提示\n      ' + JSON.stringify(lp).slice(0, 300)); }

    console.log('\n结果：' + (checks.length + 1 - failed) + ' 通过，' + failed + ' 失败');
    if (failed) {
      console.log('bridge 日志：\n' + logs.split('\n').slice(-15).join('\n'));
      process.exitCode = 1;
    }
  } catch (e) {
    console.error('图文发布回归失败：', e.message);
    if (logs) console.error(logs.split('\n').slice(-20).join('\n'));
    process.exitCode = 1;
  } finally {
    child.kill('SIGKILL');
    await closeChrome(cdpPort);
    fs.rmSync(profile, { recursive: true, force: true });
  }
})();
