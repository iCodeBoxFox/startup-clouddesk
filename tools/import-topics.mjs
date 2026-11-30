#!/usr/bin/env node
/**
 * 把选题（last30days 扩张 / 人工整理）导入线上选题池。
 *
 * 用法：
 *   node tools/import-topics.mjs                          # 默认导入 topics/expanded.json
 *   node tools/import-topics.mjs topics/expanded.json
 *   CLOUDDESK_API=http://127.0.0.1:4318 node tools/import-topics.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const API = (process.env.CLOUDDESK_API || 'http://101.200.189.184/clouddesk-api').replace(/\/+$/, '');
const file = process.argv[2] || path.join(process.cwd(), 'topics', 'expanded.json');
if (!fs.existsSync(file)) {
  console.error('找不到文件：' + file);
  process.exit(1);
}
const items = JSON.parse(fs.readFileSync(file, 'utf8'));
if (!Array.isArray(items) || !items.length) {
  console.error('文件里没有数组格式的选题');
  process.exit(1);
}
const res = await fetch(API + '/topics/pool', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ items, source: 'last30days' })
});
const data = await res.json().catch(() => ({}));
if (!res.ok || !data.ok) {
  console.error('导入失败 HTTP ' + res.status + '：' + (data.message || JSON.stringify(data)));
  process.exit(1);
}
console.log('导入完成：新增 ' + data.added + ' 条，跳过重复 ' + data.skipped + ' 条，池内共 ' + data.total + ' 条');
console.log('接口：' + API + '/topics/pool');
