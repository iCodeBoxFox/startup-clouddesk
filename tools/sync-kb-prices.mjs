#!/usr/bin/env node
/* 报价知识库同步工具
 *
 * 用途：把「最新抓到的官方价」安全地合并进 kb-services.json，并检查每条价目是否可追溯。
 * 不抓网页（抓取在浏览器里做），只负责合并、留痕、校验，避免手改 JSON 出错。
 *
 * 用法：
 *   node tools/sync-kb-prices.mjs --audit [--kb kb-services.json]
 *   node tools/sync-kb-prices.mjs --from prices.json [--dry-run] [--kb kb-services.json]
 *
 * prices.json 格式（只更新已存在的 key，不新增、不删除）：
 *   [
 *     { "key":"cbs-general-ssd", "price":0.5, "sourceUrl":"https://...", "capturedAt":"2026-12-02", "verifiedFrom":"doc" }
 *   ]
 * 字段：price / pricePerGBMonth / specs（整表替换）/ storagePricePerGBMonth / yearDiscount
 *       sourceUrl / capturedAt / verifiedFrom(doc|purchase-page|derived) / note
 *
 * 规则：
 *   - 每条更新必须带 capturedAt 和 verifiedFrom，否则拒绝写入（来源不明的价格不许进库）；
 *   - 写入前备份 kb-services.json.bak-<时间戳>；
 *   - --audit：每条必须有 price、pricePerGBMonth 或 pricingModel+specs，且有 sourceUrl/capturedAt/verifiedFrom；
 *     有问题退出码 1，并列出缺什么。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_KB = path.join(__dirname, '..', 'kb-services.json');
const PRICE_FIELDS = ['price', 'pricePerGBMonth', 'storagePricePerGBMonth', 'yearDiscount', 'specs'];
const META_FIELDS = ['sourceUrl', 'sourceTitle', 'sourceLocator', 'capturedAt', 'verifiedFrom', 'note', 'priceNote'];

export function auditKb(kb) {
  const issues = [];
  (kb.items || []).forEach((it) => {
    const hasPrice = it.price != null || it.pricePerGBMonth != null
      || (it.pricingModel === 'spec-table' && Array.isArray(it.specs) && it.specs.length);
    const missing = [];
    if (!hasPrice) missing.push('价格');
    if (!it.sourceUrl) missing.push('来源 URL');
    if (!it.capturedAt) missing.push('核对日期');
    if (!it.verifiedFrom) missing.push('来源类型(verifiedFrom)');
    if (missing.length) issues.push({ key: it.key, name: it.name, missing });
  });
  return { total: (kb.items || []).length, issues };
}

export function applyPrices(kb, updates) {
  const byKey = new Map((kb.items || []).map((it) => [it.key, it]));
  const applied = [];
  const rejected = [];
  (updates || []).forEach((u) => {
    const it = byKey.get(u.key);
    if (!it) { rejected.push({ key: u.key, reason: '知识库里没有这个 key（同步只更新，不新增）' }); return; }
    if (!u.capturedAt || !u.verifiedFrom) { rejected.push({ key: u.key, reason: '缺 capturedAt 或 verifiedFrom，来源不明的价格不许入库' }); return; }
    if (u.verifiedFrom === 'derived' && !u.note) { rejected.push({ key: u.key, reason: '推导弹出的价格必须写 note 说明算法' }); return; }
    const before = {};
    const after = {};
    PRICE_FIELDS.forEach((f) => {
      if (u[f] !== undefined) {
        before[f] = it[f];
        it[f] = u[f];
        after[f] = u[f];
      }
    });
    META_FIELDS.forEach((f) => { if (u[f] !== undefined) it[f] = u[f]; });
    applied.push({ key: u.key, name: it.name, before, after });
  });
  return { applied, rejected };
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--audit') out.audit = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--from') out.from = argv[++i];
    else if (a === '--kb') out.kb = argv[++i];
    else out._.push(a);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const kbPath = args.kb ? path.resolve(args.kb) : DEFAULT_KB;
  if (!fs.existsSync(kbPath)) { console.error('找不到知识库：' + kbPath); process.exit(1); }
  const kb = JSON.parse(fs.readFileSync(kbPath, 'utf8'));

  if (args.audit) {
    const { total, issues } = auditKb(kb);
    if (!issues.length) { console.log('知识库审计通过：' + total + ' 条，全部有价格、来源、核对日期和来源类型。'); return; }
    console.log('知识库审计：' + total + ' 条，' + issues.length + ' 条缺信息：');
    issues.forEach((i) => console.log('  - ' + i.key + '（' + i.name + '）缺：' + i.missing.join('、')));
    process.exit(1);
  }

  if (!args.from) { console.error('用法：--audit 或 --from prices.json [--dry-run]'); process.exit(1); }
  const updates = JSON.parse(fs.readFileSync(path.resolve(args.from), 'utf8'));
  const { applied, rejected } = applyPrices(kb, updates);

  applied.forEach((a) => {
    const diff = PRICE_FIELDS.filter((f) => a.after[f] !== undefined).map((f) => f + ': ' + JSON.stringify(a.before[f]) + ' → ' + JSON.stringify(a.after[f])).join('；');
    console.log('  ✓ ' + a.key + '（' + a.name + '） ' + diff);
  });
  rejected.forEach((r) => console.log('  ✗ ' + r.key + '：' + r.reason));

  if (rejected.length) { console.log('有 ' + rejected.length + ' 条被拒绝，未写入任何改动。'); process.exit(1); }
  if (args.dryRun) { console.log('dry-run：未写入'); return; }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backup = kbPath + '.bak-' + stamp;
  fs.copyFileSync(kbPath, backup);
  kb.capturedAt = updates.map((u) => u.capturedAt).sort().pop() || kb.capturedAt;
  fs.writeFileSync(kbPath, JSON.stringify(kb, null, 2) + '\n', 'utf8');
  console.log('已写入 ' + applied.length + ' 条，备份：' + path.basename(backup));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
