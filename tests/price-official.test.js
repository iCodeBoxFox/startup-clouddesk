/* CloudDesk 官方算价配置回归：node tests/price-official.test.js
 * 只测配置开关与密钥不外泄；真实询价由部署后的端到端回归覆盖。
 */
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { failures.push({ name, message: err.message }); console.log('FAIL  ' + name + '\n      ' + err.message); }
}

const root = path.join(__dirname, '..');
const ENV_KEYS = ['TENCENT_SECRET_ID', 'TENCENT_SECRET_KEY'];

(async function () {
  const mod = await import(pathToFileURL(path.join(root, 'bridge', 'price-official.mjs')).href);
  console.log('\nCloudDesk 官方算价配置单测\n');

  await test('未配置 SecretId/SecretKey 时 configured=false', () => {
    ENV_KEYS.forEach((k) => { delete process.env[k]; });
    assert.strictEqual(mod.officialPriceConfigured(), false);
    const info = mod.officialPriceInfo();
    assert.strictEqual(info.configured, false);
    assert.strictEqual(info.keySet, false);
    assert.ok(/未配置/.test(info.reason), info.reason);
  });

  await test('配置后 configured=true，/health 信息不包含 SecretKey', async () => {
    process.env.TENCENT_SECRET_ID = 'AKIDtestOnly1111';
    process.env.TENCENT_SECRET_KEY = 'secret-test-only-2222';
    assert.strictEqual(mod.officialPriceConfigured(), true);
    const info = mod.officialPriceInfo();
    assert.strictEqual(info.configured, true);
    assert.strictEqual(info.mode, 'official');
    assert.strictEqual(info.keySet, true);
    const text = JSON.stringify(info);
    assert.ok(!text.includes('AKIDtestOnly1111'), 'info 不能带 SecretId');
    assert.ok(!text.includes('secret-test-only-2222'), 'info 不能带 SecretKey');
  });

  await test('未配置时 officialQuote 返回 ok=false，不发请求', async () => {
    ENV_KEYS.forEach((k) => { delete process.env[k]; });
    const r = await mod.officialQuote({ region: '北京', term: 'year', items: [], mapping: [] }, { services: { items: [] }, cvm: { regions: [] } });
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.items, {});
  });

  console.log('\n结果：' + passed + ' 通过，' + failures.length + ' 失败\n');
  if (failures.length) process.exit(1);
})().catch((err) => { console.error('测试脚本异常：', err); process.exit(1); });
