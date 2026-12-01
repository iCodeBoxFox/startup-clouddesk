/* CloudDesk 客户询价单（.xlsx）导入单测：node tests/requirement-xlsx.test.js
 * 覆盖反馈 fb-c3f9ee8826a3：客户发来真实的 Excel 采购询价单，报价引擎「上传客户诉求」读不了，
 * 识别后按钮卡在「识别中…」没有任何提示。
 * 这里锁三件事：xlsx 能读成文本、表格行能解析成报价参数、解析失败会抛错（界面据此提示）。
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const REQ = require('../req-parse.js');
const data = require('../kb-cvm-prices.json');

const TERMS = { month: { label: '包月', idx: 7 }, year: { label: '包年', idx: 8 }, y3: { label: '3 年', idx: 9 }, y5: { label: '5 年', idx: 10 } };
const env = {
  data,
  terms: TERMS,
  clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
  fmtMoney: (v) => '¥' + Math.round(Number(v) || 0).toLocaleString('en-US'),
  fmtPct: (v, d) => (Number(v) * 100).toFixed(d == null ? 1 : d) + '%'
};
const inflate = (bytes) => zlib.inflateRawSync(bytes);

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}
function asyncTest(name, fn) {
  return fn().then(() => { passed++; console.log('  ok  ' + name); },
    (err) => { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); });
}

const fixture = path.join(__dirname, 'fixtures', 'inquiry-form.xlsx');
// 真实客户单（不进仓库）：本机存在就一起验，不存在则跳过
const realFile = process.env.CLOUDDESK_REQ_XLSX || '/Users/zhangzhimin/Desktop/生产环境云资源采购询价单(1)(1).xlsx';

console.log('\nCloudDesk 询价单（xlsx）导入单测\n');

(async function () {
  let fixtureText = '';
  await asyncTest('xlsx 能被读成一行一条的文本（不是二进制乱码）', () => {
    const buf = fs.readFileSync(fixture);
    return REQ.readXlsxText(buf, inflate).then((text) => {
      fixtureText = text;
      assert.ok(text.indexOf('\u0000') < 0, '不该有二进制控制字符');
      assert.ok(text.indexOf('ECS工作节点') >= 0, '缺 ECS工作节点 行');
      assert.ok(text.indexOf('4 vCPU、8 GiB') >= 0, '缺规格文本');
      assert.ok(text.indexOf('北京') >= 0, '缺地域文本');
      assert.ok(text.split('\n').length >= 8, '行数只有 ' + text.split('\n').length);
      assert.strictEqual(text.split('\n')[0], '生产环境云资源采购询价单');
    });
  });

  test('含「、」的「4 vCPU、8 GiB」能识别成 4核8GB', () => {
    assert.strictEqual(REQ.parseCpuMem('每台 4 vCPU、8 GiB 内存'), '4核8GB');
    assert.strictEqual(REQ.parseCpuMem('SA9 4核8GB'), '4核8GB');
    assert.strictEqual(REQ.parseCpuMem('每节点 2 核 4 GB'), '2核4GB');
    assert.strictEqual(REQ.parseCpuMem('8C16G'), '8核16GB');
    assert.strictEqual(REQ.parseCpuMem('C6 机型'), null);
    assert.strictEqual(REQ.parseCpuMem('80 GiB 通用 SSD 云盘'), null);
  });

  test('数量优先取「有配置的那一行」，不被前面的「1 个集群」带走', () => {
    const hit = REQ.pickQuantity('托管 Kubernetes\t1 个集群\nECS工作节点\t4 vCPU、8 GiB\t3 台');
    assert.strictEqual(hit.qty, 3);
    assert.ok(hit.line.indexOf('ECS工作节点') >= 0);
  });

  test('表格型询价单解析成 CVM 4核8GB × 3 台 · 北京 · 包年', () => {
    const p = REQ.parseRequirement(fixtureText, {}, env);
    assert.strictEqual(p.qty, 3);
    assert.strictEqual(p.ref.region, '北京');
    assert.strictEqual(p.ref.cpu, '4核8GB');
    assert.strictEqual(p.ref.term, '包年');
    assert.ok(p.product.indexOf('腾讯云 CVM') === 0, 'product=' + p.product);
    assert.ok(p.product.indexOf('4核8GB') >= 0, 'product=' + p.product);
    assert.ok(p.list > 0 && p.cost === Math.round(p.list * 0.85), 'list=' + p.list + ' cost=' + p.cost);
    assert.ok(p.summary.indexOf('ECS工作节点') >= 0, 'summary=' + p.summary);
    assert.ok(p.summary.indexOf('其余行') >= 0, 'summary 应提示其余行另开报价单：' + p.summary);
    assert.strictEqual(p.discount, 1, '没写预算时不擅自打折');
    assert.strictEqual(p.delivery, 0, '询价单里的「部署…」不该自动加交付成本');
  });

  test('老格式纯文本仍然可用（SA9 4核8GB 40台 包年 预算 8 万元）', () => {
    const p = REQ.parseRequirement('杭州某某科技有限公司 续费腾讯云 CVM SA9 4核8GB 共 40 台 包年，预算 8 万元，需要迁移实施。', {}, env);
    assert.strictEqual(p.customer, '杭州某某科技有限公司');
    assert.strictEqual(p.qty, 40);
    assert.strictEqual(p.delivery, 3000, '提到迁移应带上交付成本');
    assert.ok(p.discount > 0.4 && p.discount < 1, 'discount=' + p.discount);
    assert.ok(p.summary.indexOf('识别预算') >= 0);
  });

  test('WorkBuddy 坐席路径不受影响', () => {
    const p = REQ.parseRequirement('客户：某某科技有限公司 采购 WorkBuddy 企业旗舰版 50 个坐席 包年', {}, env);
    assert.strictEqual(p.qty, 50);
    assert.strictEqual(p.list, 2376 * 50);
    assert.ok(p.product.indexOf('WorkBuddy 企业旗舰版') >= 0);
  });

  test('表格里没有机型时抛出可读错误（界面据此提示并恢复按钮）', () => {
    assert.throws(() => REQ.parseRequirement('采购项\t数量\n办公桌椅\t3 套\n保洁服务\t12 个月', {}, env), /没识别到机型/);
    assert.throws(() => REQ.parseRequirement('', {}, env), /没识别到机型/);
  });

  test('不是 zip 的文件给出明确错误，而不是静默读成乱码', () => {
    return REQ.readXlsxText(Buffer.from('not a zip'), inflate).then(
      () => { throw new Error('应当失败'); },
      (err) => { assert.ok(/不是有效的 \.xlsx/.test(err.message), 'err=' + err.message); }
    );
  });

  if (fs.existsSync(realFile)) {
    await asyncTest('真实客户询价单（本机）能读出并解析成 4核8GB × 3 台 · 北京', () => {
      const buf = fs.readFileSync(realFile);
      return REQ.readXlsxText(buf, inflate).then((text) => {
        assert.ok(text.indexOf('ECS工作节点') >= 0, '没读到 ECS工作节点');
        assert.ok(text.indexOf('询价资源合计') >= 0, '没读到合计行');
        const p = REQ.parseRequirement(text, {}, env);
        assert.strictEqual(p.qty, 3);
        assert.strictEqual(p.ref.region, '北京');
        assert.strictEqual(p.ref.cpu, '4核8GB');
        console.log('      真实文件：' + text.split('\n').length + ' 行 → ' + p.summary);
      });
    });
  } else {
    console.log('  skip  真实客户询价单不在本机（设 CLOUDDESK_REQ_XLSX 可测）');
  }

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => {
  console.error('测试脚本异常：', err);
  process.exit(1);
});
