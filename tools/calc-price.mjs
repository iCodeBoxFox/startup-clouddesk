#!/usr/bin/env node
/* 官方价计算器取价（无需登录）
 *
 * 用无头浏览器打开腾讯云官方价格计算器，读取页面上渲染出的费用，输出 JSON。
 * 取不到就返回 ok:false（调用方回退知识库快照，再由报价引擎加返点/赚点）。
 *
 * 用法：
 *   node tools/calc-price.mjs --product cvm
 *   node tools/calc-price.mjs --product cos --url "https://www.tencentcloud.com/pricing/cos/calculator"
 *   node tools/calc-price.mjs --product cvm --json
 *
 * 依赖本机 agent-browser CLI（headless），不涉及任何账号登录。
 */
import { execFileSync } from 'node:child_process';

const PRESETS = {
  cvm: {
    url: 'https://buy.cloud.tencent.com/price/cvm/calculator',
    // 计算器页按机型列出「98.4元/月」这样的行；返回全部，交给调用方按规格挑
    extract: `(function(){var t=document.body.innerText.split('\\n').map(function(s){return s.trim()}).filter(Boolean);return JSON.stringify(t.filter(function(l){return /^[0-9,.]+元/.test(l)}).slice(0,60));})()`,
  },
  cdn: {
    url: 'https://buy.cloud.tencent.com/price/cdn/calculator',
    extract: `(function(){var t=document.body.innerText.split('\\n').map(function(s){return s.trim()}).filter(Boolean);return JSON.stringify(t.filter(function(l){return /元|GB/.test(l)}).slice(0,40));})()`,
  },
  cos: {
    url: 'https://www.tencentcloud.com/pricing/cos/calculator',
    extract: `(function(){var t=document.body.innerText.split('\\n').map(function(s){return s.trim()}).filter(Boolean);return JSON.stringify(t.filter(function(l){return /USD|\\$|GB/.test(l)}).slice(0,40));})()`,
  },
};

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

function main() {
  const product = arg('product');
  const preset = PRESETS[product];
  if (!preset) {
    console.error('未知产品：' + product + '，可选：' + Object.keys(PRESETS).join(', '));
    process.exit(2);
  }
  const url = arg('url', preset.url);
  const session = 'calc-' + product + '-' + Date.now();
  try {
    execFileSync('agent-browser', ['--session', session, 'open', url], { stdio: 'ignore', timeout: 90000 });
    execFileSync('agent-browser', ['--session', session, 'wait', '--load', 'networkidle'], { stdio: 'ignore', timeout: 90000 });
    const out = execFileSync('agent-browser', ['--session', session, 'eval', preset.extract], { encoding: 'utf8', timeout: 60000 });
    let lines = JSON.parse(out.trim().split('\n').pop());
    if (typeof lines === 'string') lines = JSON.parse(lines);
    try { execFileSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore' }); } catch (e) {}
    const result = { ok: true, product, url, capturedAt: new Date().toISOString().slice(0, 10), source: 'calculator', lines };
    if (process.argv.includes('--json')) console.log(JSON.stringify(result));
    else {
      console.log('产品：' + product + '（' + url + '）');
      lines.slice(0, 20).forEach((l) => console.log('  ' + l));
    }
  } catch (e) {
    try { execFileSync('agent-browser', ['--session', session, 'close'], { stdio: 'ignore' }); } catch (e2) {}
    const result = { ok: false, product, url, error: String(e.message || e).slice(0, 200) };
    if (process.argv.includes('--json')) console.log(JSON.stringify(result));
    else console.error('取价失败：' + result.error + '（回退知识库快照）');
    process.exit(1);
  }
}

main();
