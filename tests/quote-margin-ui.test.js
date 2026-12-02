/* CloudDesk AI 报价赚点表单测试：node tests/quote-margin-ui.test.js
 * 线上问题：用户填“最大赚点 15% / 最小赚点 10%”，实际仍按默认 20% 报价。
 * 修复要求：
 * 1) 点击 ai-run 时直接从 DOM 读取并写回 state，不再只依赖 input 事件/旧 state；
 * 2) 校验 min <= max，不合法时阻止请求；
 * 3) payload 送 0–1 数值，不送 % 字符串，也不落回默认 20%。
 * 这是浏览器行为，单测用源码守卫覆盖关键实现。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
function sourceSlice(startMarker, endMarker) {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, '源码里找不到：' + startMarker);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, '源码里找不到结束标记：' + endMarker);
  return src.slice(start, end);
}

console.log('\nCloudDesk AI 报价赚点表单单测\n');

const aiRun = sourceSlice("CD.actions['ai-run']", "\n  CD.actions['ai-reconnect']");

test('ai-run 在点击时直接读取 aiTargetPoints / aiMinPoints / aiRebate 的 DOM 当前值', () => {
  ['aiTargetPoints', 'aiMinPoints', 'aiRebate'].forEach((id) => {
    assert.ok(aiRun.indexOf("getElementById('" + id + "')") >= 0, 'ai-run 未读取 #' + id);
  });
  assert.ok(/st\.targetPoints\s*=/.test(aiRun), '未把最大赚点写回 state');
  assert.ok(/st\.minPoints\s*=/.test(aiRun), '未把最小赚点写回 state');
  assert.ok(/st\.rebate\s*=/.test(aiRun), '未把可拿返点写回 state');
});

test('存在 minPoints <= targetPoints 校验，并给出“最小赚点不能高于最大赚点”提示', () => {
  assert.ok(/st\.minPoints\s*>\s*st\.targetPoints/.test(aiRun), '缺少 min > max 判断');
  assert.ok(aiRun.indexOf('最小赚点不能高于最大赚点') >= 0, '缺少用户可读的提示文案');
  assert.ok(/return;/.test(aiRun.slice(aiRun.indexOf('st.minPoints > st.targetPoints'))), '校验失败后应阻止请求');
});

test('请求 payload 使用 st.targetPoints/100 与 st.minPoints/100（0–1 数值）', () => {
  assert.ok(/targetPoints:\s*st\.targetPoints\s*\/\s*100/.test(aiRun), 'targetPoints 未按 /100 传数值');
  assert.ok(/minPoints:\s*st\.minPoints\s*\/\s*100/.test(aiRun), 'minPoints 未按 /100 传数值');
  assert.ok(/rebate:\s*st\.rebate\s*\/\s*100/.test(aiRun), 'rebate 未按 /100 传数值');
  const payloadLine = aiRun.split('\n').filter((line) => line.indexOf('CD.bridge.call') >= 0 || line.indexOf('targetPoints:') >= 0).join('\n');
  assert.ok(payloadLine.indexOf('%') < 0, 'payload 不应拼接 % 字符串：' + payloadLine);
});

test('ai-run 不再落回默认 20%：没有 targetPoints || 20 之类的兜底', () => {
  assert.ok(!/targetPoints\s*\|\|\s*20/.test(aiRun), 'ai-run 仍会把空值兜底成 20%');
  assert.ok(!/minPoints\s*\|\|\s*10/.test(aiRun), 'ai-run 仍会把空值兜底成 10%');
  assert.ok(aiRun.indexOf('getElementById') >= 0, '没有 DOM 读取，旧 state 会覆盖用户输入');
});

test('字段文案改为“最大赚点 / 最小赚点”，help 说明分别决定本单报价与底线价', () => {
  assert.ok(src.indexOf("aiMarginField('aiTargetPoints', '最大赚点'") >= 0, '缺少“最大赚点”字段');
  assert.ok(src.indexOf("aiMarginField('aiMinPoints', '最小赚点'") >= 0, '缺少“最小赚点”字段');
  assert.ok(/最大赚点[^\n]*决定本单报价/.test(src), '最大赚点 help 未说明决定本单报价');
  assert.ok(/最小赚点[^\n]*决定底线价/.test(src), '最小赚点 help 未说明决定底线价');
  assert.ok(src.indexOf('目标赚点') < 0, '仍残留“目标赚点”旧文案');
  assert.ok(src.indexOf('底线赚点') < 0, '仍残留“底线赚点”旧文案');
});

test('结果页展示本次实际使用的最大赚点 / 最小赚点，便于核对', () => {
  assert.ok(src.indexOf('最大赚点 / 最小赚点（本次）') >= 0, '结果页未展示本次使用的赚点');
  assert.ok(/pricing\.targetPoints != null \? pricing\.targetPoints : st\.targetPoints \/ 100/.test(src), '最大赚点未优先取后端本次实际口径');
  assert.ok(/pricing\.minPoints != null \? pricing\.minPoints : st\.minPoints \/ 100/.test(src), '最小赚点未优先取后端本次实际口径');
  assert.ok(/fmtPct\(usedTargetPoints/.test(src), '结果页最大赚点未渲染');
  assert.ok(/fmtPct\(usedMinPoints/.test(src), '结果页最小赚点未渲染');
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
