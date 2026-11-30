#!/usr/bin/env node
/**
 * 生成 CloudDesk 选题池：底池 CSV + Skill 扩张 JSON → topics/pool.json → topics-pool.js
 *
 * 用法：
 *   node tools/build-topic-pool.mjs
 *
 * 输入：
 *   topics/content-topics.csv   216 条底池（人群 × 痛点 × 类型）
 *   topics/expanded.json        last30days / 抓取转成的候选（可选，数组）
 * 输出：
 *   topics/pool.json            合并后的池（给服务端/导入用）
 *   topics-pool.js              给静态页面直接加载（window.CloudDeskTopicPool）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSV = path.join(ROOT, 'topics', 'content-topics.csv');
const EXTRA = path.join(ROOT, 'topics', 'expanded.json');
const OUT_JSON = path.join(ROOT, 'topics', 'pool.json');
const OUT_JS = path.join(ROOT, 'topics-pool.js');

const PAIN_POINTS = {
  云账单虚高: ['把账单拆成资源、时长、带宽三块', '官网价与代理价逐项对比', '给出今天就能做的省钱动作'],
  AI买了没人用: ['按场景开通，不按人头全量', '先挑一个部门做 30 天试点', '用活跃数据决定续费还是缩容'],
  合同审得慢: ['合同类型先分流，模板先顶上', '高频条款做成可复用条款库', '审阅意见留痕，责任到人'],
  客服接不住: ['高峰时段先分流', '常见问题进知识库', '人工只接高价值对话'],
  数据不敢上云: ['数据先分级再上云', '权限与审计先到位', '用合规清单逐项过一遍'],
  续费被涨价: ['到期前 90 天锁住报价', '按真实用量谈阶梯价', '把涨幅上限写进续费合同']
};
const TYPE_TONE = { 案例: '案例拆解', 避坑: '避坑清单', 实测: '实战复盘', 清单: '避坑清单', 对比: '案例拆解', 问答: '实战复盘' };
const PLATFORM_MAP = { 小红书: 'xhs', 抖音: 'douyin', 知乎: 'xhs', 全平台: 'bilibili', '小红书/抖音': 'xhs', '小红书/知乎': 'xhs' };

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.length >= 10 && r[0] !== '编号');
}

function normalizeStatus(raw) {
  const s = String(raw || '').trim();
  if (s === '已用' || s === 'used') return 'used';
  if (s === '候选' || s === 'candidate') return 'candidate';
  if (s === '停用' || s === 'disabled') return 'disabled';
  return 'active';
}

function fromCsv() {
  const rows = parseCsv(fs.readFileSync(CSV, 'utf8'));
  return rows.map((r) => ({
    id: r[0],
    type: r[1],
    audience: r[2],
    pain: r[3],
    title: r[4],
    hook: r[5],
    platform: r[6],
    platformKey: PLATFORM_MAP[r[6]] || 'xhs',
    cta: r[7],
    status: normalizeStatus(r[8]),
    fingerprint: r[9] || [r[2], r[3], r[1]].join('-'),
    source: 'content-topics.csv',
    tone: TYPE_TONE[r[1]] || '实战复盘',
    points: PAIN_POINTS[r[3]] || ['先算清账', '再给可执行动作', '最后用真实场景收尾']
  }));
}

function fromExtra() {
  if (!fs.existsSync(EXTRA)) return [];
  const items = JSON.parse(fs.readFileSync(EXTRA, 'utf8'));
  if (!Array.isArray(items)) return [];
  return items.map((x, i) => ({
    id: x.id || 'X' + String(i + 1).padStart(3, '0'),
    type: x.type || '问答',
    audience: x.audience || '10–50 人的云代理商',
    pain: x.pain || '续费被涨价',
    title: x.title,
    hook: x.hook || '',
    platform: x.platform || '全平台',
    platformKey: x.platformKey || PLATFORM_MAP[x.platform] || 'xhs',
    cta: x.cta || '私信「内容」',
    status: normalizeStatus(x.status || 'candidate'),
    fingerprint: x.fingerprint || [x.audience, x.pain, x.type].join('-'),
    source: x.source || 'last30days',
    tone: x.tone || '实战复盘',
    points: Array.isArray(x.points) && x.points.length ? x.points.slice(0, 3) : ['来自真实讨论的信号', '给出可执行做法', '用案例收尾'],
    evidence: Array.isArray(x.evidence) ? x.evidence.slice(0, 3) : []
  }));
}

const all = [...fromCsv(), ...fromExtra()];
const seen = new Set();
const items = [];
for (const it of all) {
  if (!it.title || !it.fingerprint) continue;
  const key = it.fingerprint;
  if (seen.has(key)) continue;
  seen.add(key);
  items.push(it);
}

const pool = {
  version: 1,
  generatedAt: new Date().toISOString(),
  sources: { 'content-topics.csv': items.filter((x) => x.source === 'content-topics.csv').length, last30days: items.filter((x) => x.source === 'last30days').length },
  items
};
fs.writeFileSync(OUT_JSON, JSON.stringify(pool, null, 2));
fs.writeFileSync(OUT_JS, '/* CloudDesk 选题池（由 tools/build-topic-pool.mjs 生成，勿手改） */\n' +
  '(function (root) { root.CloudDeskTopicPool = ' + JSON.stringify(pool) + '; })(typeof window !== \'undefined\' ? window : globalThis);\n');

console.log('池已生成：' + items.length + ' 条（CSV ' + pool.sources['content-topics.csv'] + ' / last30days ' + pool.sources.last30days + '）');
console.log('→ ' + OUT_JSON);
console.log('→ ' + OUT_JS);
