/* CloudDesk AI 报价上传回归：node tests/quote-upload-autorun.test.js
 * 反馈 fb-e36ad75cb080：在报价页上传客户需求单后，AI 报价被自动触发、进度浮层自己弹出；
 * 期望：上传只读取文件并填好原文，点「AI 拆解并报价」才发起报价并显示进度浮层。
 * 这里直接校验 app.js 的触发链路源码，防止以后又把 ai-run 挂回上传回调。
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

/* 从 startMarker 起找到函数体（花括号配对），只看这一个函数的源码 */
function bodyOf(startMarker) {
  const i = src.indexOf(startMarker);
  assert.ok(i >= 0, 'app.js 里找不到：' + startMarker);
  const open = i + startMarker.length - 1; // 标记本身以「{」结尾
  assert.strictEqual(src[open], '{', '标记要以函数体的「{」结尾：' + startMarker);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    const c = src[j];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, j);
    }
  }
  throw new Error('花括号不配对：' + startMarker);
}

console.log('\nCloudDesk AI 报价上传触发回归\n');

const uploadBody = bodyOf('function aiHandleFile(file) {');
const runBody = bodyOf("CD.actions['ai-run'] = function (el) {");

test('上传需求单不再自动调用「AI 拆解并报价」', () => {
  assert.ok(!/ai-run/.test(uploadBody), 'aiHandleFile 里又出现了 ai-run：上传会把报价一起触发');
  assert.ok(!/CD\.actions\s*\[/.test(uploadBody), 'aiHandleFile 不应直接调用任何 action');
});

test('上传只把文件读到状态里，并清掉上一次结果', () => {
  assert.ok(/st\.fileName\s*=\s*file\.name/.test(uploadBody), '上传后要记住文件名');
  assert.ok(/st\.text\s*=\s*text/.test(uploadBody), '上传后要把原文填进状态');
  assert.ok(/st\.result\s*=\s*null/.test(uploadBody), '换文件后要清掉上一次报价结果');
});

test('上传后明确提示「点按钮才开始报价」', () => {
  assert.ok(/AI 拆解并报价/.test(uploadBody), '上传后要告诉用户点「AI 拆解并报价」');
});

test('报价进行中的浮层仍由点击 ai-run 触发', () => {
  assert.ok(/aiBusyShow\s*\(/.test(runBody), 'ai-run 里没有 aiBusyShow()：点击后不会弹进度浮层');
  assert.ok(/aiBusyHide\s*\(/.test(runBody), 'ai-run 里没有 aiBusyHide()：浮层收起逻辑丢了');
});

test('报价页主按钮仍然绑定 ai-run', () => {
  assert.ok(/data-action="ai-run"/.test(src), '找不到 data-action="ai-run" 的按钮绑定');
});

console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
if (failures.length) process.exit(1);
