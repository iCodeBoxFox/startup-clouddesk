#!/usr/bin/env node
/**
 * CloudDesk 本机能力服务（无第三方依赖）
 * - 选题抓取：IT之家 RSS + Hacker News Algolia
 * - 大模型生成：任何 OpenAI 兼容接口（密钥只放在本机环境变量）
 * - 真实平台发布：启动本机 Chrome，打开发布页并填入标题/正文；可选自动点击发布
 *
 * 运行：node bridge/server.mjs
 * 详细说明：bridge/README.md
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadKb, buildCatalog, normalizeDecomposition, priceRequirement, planPricing } from './quote-core.mjs';
import { quoteOfficial, priceApiConfigured, priceApiInfo, requiredPriceItems, missingPriceItems } from './price-api.mjs';
import { officialPriceConfigured, officialQuote, officialPriceInfo } from './price-official.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4318);
const CDP_PORT = Number(process.env.CDP_PORT || 9223);
const HOME = os.homedir();
const PROFILE = process.env.CHROME_PROFILE || path.join(HOME, '.clouddesk', 'chrome-profile');
const OUTBOX = process.env.OUTBOX_DIR || path.join(HOME, '.clouddesk', 'outbox');
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || '';
const PUBLISH_AUTO = process.env.PUBLISH_AUTO === '1';
const HEADLESS = process.env.HEADLESS === '1';
const TOPIC_TTL = 10 * 60 * 1000;
/* 报价知识库：优先用 KB_DIR，其次看 bridge/kb，最后看 bridge/../（产品目录） */
const KB_DIRS = (process.env.KB_DIR ? [process.env.KB_DIR] : []).concat([
  path.join(__dirname, 'kb'),
  __dirname,
  path.join(__dirname, '..')
]);
let kbCache = { at: 0, kb: null };
function quoteKb() {
  if (kbCache.kb && Date.now() - kbCache.at < 60 * 1000) return kbCache.kb;
  const kb = loadKb(KB_DIRS);
  kbCache = { at: Date.now(), kb };
  return kb;
}
const ALLOWED_ORIGINS = (process.env.ALLOW_ORIGINS || '*').split(',').map((x) => x.trim()).filter(Boolean);
const RL = new Map();
const DAILY_GENERATE_MAX = Number(process.env.DAILY_GENERATE_MAX || 200);
let genDay = { date: '', n: 0 };
/* 内容包生成预算：推理型模型（deepseek-flash）先花 completion token 思考，
   预算给 3200 时思考会把额度吃光、finish_reason=length 且 content 为空串，
   前端就只看到「模型输出无法 JSON.parse：」（反馈 fb-8f9b46c5f597）。
   这里对齐 /quote 的 32000；超时同步放大，app-views.js 里 /generate 的 timeout 必须不小于它。 */
const GENERATE_MAX_TOKENS = Number(process.env.GENERATE_MAX_TOKENS || 32000);
const GENERATE_TIMEOUT_MS = Number(process.env.GENERATE_TIMEOUT_MS || 150000);
/* 客户诉求抽取同理：长需求会让 deepseek-flash 思考 4000+ token，1200 的预算下 content 必为空 */
const REQP_MAX_TOKENS = Number(process.env.REQP_MAX_TOKENS || 32000);
const REQP_TIMEOUT_MS = Number(process.env.REQP_TIMEOUT_MS || 150000);
const INDUSTRY = ['AI', '大模型', '算力', '云', '腾讯', '阿里', '华为', '字节', '企业服务', 'SaaS', 'Agent', '智能体', '数据中心', '芯片', '办公', '协作', '软件', '数字化', 'DeepSeek', 'WorkBuddy', '钉钉', '飞书'];
const STRONG = ['腾讯云', '阿里云', '华为云', 'WorkBuddy', 'DeepSeek', '大模型', '智能体', 'Agent', 'SaaS', '企业服务', '算力', '数据中心', '钉钉', '飞书', '腾讯', '阿里', '字节', 'AI', '云', '芯片', '软件', '数字化'];

const LLM = {
  baseUrl: (process.env.LLM_BASE_URL || '').replace(/\/+$/, ''),
  apiKey: process.env.LLM_API_KEY || '',
  model: process.env.LLM_MODEL || 'deepseek-chat',
  get configured() { return !!(this.baseUrl && this.apiKey); }
};

const PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'content.md'), 'utf8');
const REQUIREMENT_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'requirement.md'), 'utf8');
const QUOTE_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'quote.md'), 'utf8');

const PLATFORMS = {
  xhs: { name: '小红书', url: 'https://creator.xiaohongshu.com/publish/publish?source=official', needsMedia: true, media: '图文' },
  bilibili: { name: 'B站', url: 'https://member.bilibili.com/platform/upload/text/new-article', needsMedia: false, media: '专栏' },
  douyin: { name: '抖音', url: 'https://creator.douyin.com/creator-micro/content/upload', needsMedia: true, media: '图文' },
  channels: { name: '视频号', url: 'https://channels.weixin.qq.com/platform/post/create', needsMedia: true, media: '图文' },
  mock: { name: '本机测试发布页', url: `http://127.0.0.1:${PORT}/mock-publish`, needsMedia: false, media: '文字' },
  'mock-media': { name: '本机图文测试页', url: `http://127.0.0.1:${PORT}/mock-media`, needsMedia: true, media: '图文' },
  'mock-login': { name: '本机登录墙测试页', url: `http://127.0.0.1:${PORT}/mock-login`, needsMedia: true, media: '图文' }
};

const LIMITS = {
  bilibili: { title: 80, body: 2000, tags: 10 },
  douyin: { title: 30, body: 600, tags: 5 },
  xhs: { title: 20, body: 1000, tags: 10 },
  channels: { title: 16, body: 1000, tags: 5 }
};


/* ---------------- 选题池（底池 + Skill 扩张） ---------------- */
const POOL_FILE = process.env.POOL_FILE || path.join(__dirname, 'topic-pool.json');
let POOL = null;
function loadPool() {
  if (POOL) return POOL;
  try {
    const parsed = JSON.parse(fs.readFileSync(POOL_FILE, 'utf8'));
    POOL = parsed && Array.isArray(parsed.items) ? parsed : { version: 1, updatedAt: '', items: [] };
  } catch (e) {
    POOL = { version: 1, updatedAt: '', items: [] };
  }
  return POOL;
}
function savePool() {
  const pool = loadPool();
  pool.updatedAt = new Date().toISOString();
  const tmp = POOL_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(pool, null, 2));
  fs.renameSync(tmp, POOL_FILE);
}
function poolStats() {
  const pool = loadPool();
  const by = { active: 0, candidate: 0, used: 0, disabled: 0 };
  const sources = {};
  pool.items.forEach((x) => {
    if (by[x.status] == null) by.active++; else by[x.status]++;
    sources[x.source || 'unknown'] = (sources[x.source || 'unknown'] || 0) + 1;
  });
  return { total: pool.items.length, active: by.active, candidate: by.candidate, used: by.used, disabled: by.disabled, sources, updatedAt: pool.updatedAt };
}
function addPoolItems(items, source) {
  const pool = loadPool();
  const have = new Set(pool.items.map((x) => x.fingerprint));
  let added = 0, skipped = 0;
  (Array.isArray(items) ? items : []).forEach((x) => {
    const title = String((x && x.title) || '').trim().slice(0, 200);
    if (!title) { skipped++; return; }
    const fp = String(x.fingerprint || [x.audience || '通用', x.pain || '云渠道', x.type || '问答'].join('-')).slice(0, 120);
    if (have.has(fp)) { skipped++; return; }
    have.add(fp);
    pool.items.push({
      id: String(x.id || 'S' + Date.now().toString(36) + added),
      type: String(x.type || '问答').slice(0, 20),
      audience: String(x.audience || '10–50 人的云代理商').slice(0, 60),
      pain: String(x.pain || '续费被涨价').slice(0, 40),
      title,
      hook: String(x.hook || '').slice(0, 300),
      platform: String(x.platform || '全平台').slice(0, 20),
      platformKey: String(x.platformKey || 'xhs').slice(0, 12),
      cta: String(x.cta || '').slice(0, 60),
      status: ['active', 'candidate', 'used', 'disabled'].indexOf(x.status) >= 0 ? x.status : 'candidate',
      fingerprint: fp,
      source: String(source || x.source || 'skill').slice(0, 60),
      tone: String(x.tone || '实战复盘').slice(0, 20),
      points: Array.isArray(x.points) ? x.points.slice(0, 3).map((v) => String(v).slice(0, 120)) : [],
      evidence: Array.isArray(x.evidence) ? x.evidence.slice(0, 3) : [],
      addedAt: new Date().toISOString()
    });
    added++;
  });
  if (added) savePool();
  return { ok: true, added, skipped, total: pool.items.length };
}
function setPoolStatus(key, status) {
  const pool = loadPool();
  const item = pool.items.find((x) => x.id === key || x.fingerprint === key);
  if (!item) return { ok: false, error: 'NOT_FOUND' };
  item.status = ['active', 'candidate', 'used', 'disabled'].indexOf(status) >= 0 ? status : 'active';
  savePool();
  return { ok: true, item };
}

fs.mkdirSync(OUTBOX, { recursive: true });
fs.mkdirSync(PROFILE, { recursive: true });

/* ---------------- helpers ---------------- */
function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,x-clouddesk-token',
    'Access-Control-Allow-Private-Network': 'true'
  });
  res.end(body);
}
function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('BODY_TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('INVALID_JSON')); }
    });
    req.on('error', reject);
  });
}
function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  if (ALLOWED_ORIGINS.indexOf('*') >= 0 || ALLOWED_ORIGINS.indexOf(origin) >= 0) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,x-clouddesk-token');
    /* 线上页面（公网 IP）调本机 127.0.0.1 的能力服务时，Chrome 的 Private Network Access
       会先发带 Access-Control-Request-Private-Network 的预检；不回这个头就会被浏览器拦掉 */
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}
function dailyGenerateOk() {
  const d = new Date().toISOString().slice(0, 10);
  if (genDay.date !== d) genDay = { date: d, n: 0 };
  if (genDay.n >= DAILY_GENERATE_MAX) return false;
  genDay.n++;
  return true;
}
function rateLimited(req, key, max) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  const k = ip + '|' + key;
  const now = Date.now();
  let e = RL.get(k);
  if (!e || now - e.t > 60000) { e = { t: now, n: 0 }; RL.set(k, e); }
  e.n++;
  if (RL.size > 5000) { for (const [kk, vv] of RL) if (now - vv.t > 120000) RL.delete(kk); }
  return e.n > max;
}
function authorized(req) {
  if (!BRIDGE_TOKEN) return true;
  return req.headers['x-clouddesk-token'] === BRIDGE_TOKEN;
}
function decodeXml(s) {
  var out = String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  out = out.replace(/<[^>]+>/g, ' ');
  out = out.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
  out = out.replace(/<[^>]+>/g, ' ');
  out = out.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return out.replace(/\s+/g, ' ').trim();
}
function firstTag(xml, name) {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeXml(m[1]) : '';
}
function fit(s, limit) {
  const arr = Array.from(String(s || ''));
  if (arr.length <= limit) return { text: arr.join(''), cut: false };
  return { text: arr.slice(0, limit - 1).join('') + '…', cut: true };
}
function safeHost(url) {
  try { return new URL(url).host; } catch { return ''; }
}

/* ---------------- topics ---------------- */
async function fetchRss(sourceName, feedUrl) {
  const res = await fetch(feedUrl, {
    headers: { 'User-Agent': 'CloudDeskBridge/1.0 (+local)' },
    signal: AbortSignal.timeout(12000)
  });
  if (!res.ok) throw new Error(sourceName + ' RSS HTTP ' + res.status);
  const xml = await res.text();
  const items = [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  return items.map((it, i) => ({
    id: sourceName.replace(/\s+/g, '-') + '-' + i,
    source: sourceName,
    title: firstTag(it, 'title'),
    link: firstTag(it, 'link'),
    description: firstTag(it, 'description').slice(0, 220),
    pubDate: firstTag(it, 'pubDate'),
    points: 0
  })).filter((x) => x.title && x.link);
}
async function fetchITHome() { return fetchRss('IT之家', 'https://www.ithome.com/rss/'); }
async function fetchTMTPost() { return fetchRss('钛媒体', 'https://www.tmtpost.com/rss'); }
async function searchHN(query, limit) {
  const url = 'https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(query) + '&tags=story&hitsPerPage=' + limit;
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('HN HTTP ' + res.status);
  const data = await res.json();
  return (data.hits || []).map((h) => ({
    id: 'hn-' + h.objectID,
    source: 'Hacker News',
    title: h.title || '',
    link: h.url || ('https://news.ycombinator.com/item?id=' + h.objectID),
    description: (h.points || 0) + ' points · ' + (h.num_comments || 0) + ' comments',
    pubDate: h.created_at || '',
    points: h.points || 0,
    reason: '海外热帖',
    industry: false,
    matched: false,
    score: 1
  })).filter((x) => x.title);
}
const topicCache = new Map();
async function topics(query, limit, source) {
  const q = String(query || '').trim();
  const key = source + '|' + q + '|' + limit;
  const hit = topicCache.get(key);
  if (hit && Date.now() - hit.at < TOPIC_TTL) return { ...hit.data, cached: true };

  const tokens = q.split(/[\s,，、]+/).filter((t) => t.length >= 2);
  function scoreItems(items) {
    const scored = items.map((x) => {
      const hay = x.title + ' ' + x.description;
      const kwHits = tokens.reduce((a, t) => a + (x.title.includes(t) ? 3 : 0) + (x.description.includes(t) ? 1 : 0), 0);
      const titleHits = STRONG.filter((k) => x.title.includes(k)).length;
      const descHits = INDUSTRY.filter((k) => x.description.includes(k)).length;
      const matched = kwHits > 0;
      const industry = titleHits > 0;
      const score = (matched ? 100 : 0) + titleHits * 10 + descHits + kwHits;
      return { ...x, score, matched, industry, titleHits, reason: matched ? '关键词命中' : industry ? '行业相关' : '最新' };
    });
    scored.sort((a, b) => b.score - a.score || (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
    const useful = scored.filter((x) => x.matched || x.industry);
    return { items: (useful.length ? useful : scored).slice(0, limit * 2), matchedCount: scored.filter((x) => x.matched).length, industryCount: scored.filter((x) => !x.matched && x.industry).length };
  }
  const tasks = [];
  if (source !== 'hn') {
    tasks.push(fetchITHome().then((items) => ({ source: 'IT之家', ...scoreItems(items) })));
    tasks.push(fetchTMTPost().then((items) => ({ source: '钛媒体', ...scoreItems(items) })));
  }
  if (source !== 'ithome' && source !== 'tmtpost') tasks.push(searchHN(q || 'cloud AI', limit).then((items) => ({ source: 'Hacker News', items: items.slice(0, limit), matchedCount: items.length, industryCount: 0 })));

  const results = await Promise.allSettled(tasks);
  const items = [];
  const errors = [];
  let matchedCount = 0;
  let industryCount = 0;
  for (const r of results) {
    if (r.status === 'fulfilled') { items.push(...r.value.items); matchedCount += r.value.matchedCount; industryCount += r.value.industryCount; }
    else errors.push(String(r.reason && r.reason.message || r.reason));
  }
  if (!items.length) throw new Error(errors.join('；') || '没有抓到选题');
  // 去重 + 排序（行业匹配优先、时间新优先）
  const seen = new Set();
  const unique = items.filter((x) => { const k = x.title; if (seen.has(k)) return false; seen.add(k); return true; });
  unique.sort((a, b) => (b.matched ? 2 : 0) + (b.industry ? 1 : 0) - ((a.matched ? 2 : 0) + (a.industry ? 1 : 0)) || b.score - a.score || (Date.parse(b.pubDate) || 0) - (Date.parse(a.pubDate) || 0));
  // 多源交错，避免单一来源刷屏
  const grouped = new Map();
  for (const x of unique) {
    if (!grouped.has(x.source)) grouped.set(x.source, []);
    if (x.source === 'Hacker News' && source !== 'hn' && grouped.get(x.source).length >= 1) continue;
    grouped.get(x.source).push(x);
  }
  const mixed = []; let round = 0;
  while (mixed.length < limit) {
    let added = false;
    for (const list of grouped.values()) { if (list[round]) { mixed.push(list[round]); added = true; if (mixed.length >= limit) break; } }
    if (!added) break; round++;
  }
  const data = {
    ok: true, query: q, fetchedAt: new Date().toISOString(), sources: ['IT之家 RSS', '钛媒体 RSS', 'Hacker News Algolia'],
    matchedCount, industryCount, errors, items: mixed.length ? mixed : unique.slice(0, limit)
  };
  topicCache.set(key, { at: Date.now(), data });
  return data;
}

/* ---------------- LLM ---------------- */
function chatUrl(base) {
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + '/chat/completions';
}
function normalizePack(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('模型没有返回 JSON 对象');
  if (raw.error) throw new Error('模型拒绝：' + raw.error);
  const must = ['bilibili', 'douyin', 'xhs', 'channels'];
  if (!raw.variants || typeof raw.variants !== 'object') throw new Error('缺少 variants');
  if (!Array.isArray(raw.master) || raw.master.length < 10) throw new Error('master 不足 10 段');
  const master = raw.master.slice(0, 10).map((m, i) => ({ k: String((m && m.k) || ['选题', '人群', '钩子', '支点', '案例', '反差', '清单', '改写', '标签', '检查'][i]), v: String((m && m.v) || 'UNKNOWN') }));
  const variants = {};
  for (const key of must) {
    const v = raw.variants[key];
    if (!v || !v.title || !v.body) throw new Error('缺少平台版本：' + key);
    const lim = LIMITS[key];
    const t = fit(v.title, lim.title);
    const b = fit(v.body, lim.body);
    const tags = Array.isArray(v.tags) ? v.tags.map((x) => String(x).replace(/^#/, '').trim()).filter(Boolean).slice(0, lim.tags) : [];
    variants[key] = { title: t.text, body: b.text, tags, visual: String(v.visual || '按平台比例做一张报价表封面，突出底价数字。'), titleCut: t.cut, bodyCut: b.cut };
  }
  return {
    hook: String(raw.hook || '').slice(0, 120),
    points: (Array.isArray(raw.points) ? raw.points : []).slice(0, 3).map(String),
    master,
    variants,
    assumptions: (Array.isArray(raw.assumptions) ? raw.assumptions : []).map(String).slice(0, 5)
  };
}
async function parseRequirementAI(text) {
  if (!LLM.configured) {
    const err = new Error('LLM_NOT_CONFIGURED');
    err.code = 'LLM_NOT_CONFIGURED';
    throw err;
  }
  const input = String(text || '').slice(0, 20000);
  if (!input.trim()) { const e = new Error('MISSING_TEXT'); e.code = 'MISSING_TEXT'; throw e; }
  const started = Date.now();
  const res = await fetch(chatUrl(LLM.baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + LLM.apiKey },
    body: JSON.stringify({
      model: LLM.model,
      temperature: 0.1,
      max_tokens: REQP_MAX_TOKENS,
      messages: [
        { role: 'system', content: REQUIREMENT_PROMPT },
        { role: 'user', content: JSON.stringify({ text: input }) }
      ]
    }),
    signal: AbortSignal.timeout(REQP_TIMEOUT_MS)
  });
  const bodyText = await res.text();
  if (!res.ok) throw new Error('LLM HTTP ' + res.status + ': ' + bodyText.slice(0, 200));
  let envelope;
  try { envelope = JSON.parse(bodyText); } catch (e) { throw new Error('模型接口返回的不是 JSON'); }
  const data = modelJson(envelope, REQP_MAX_TOKENS);
  if (!data || typeof data !== 'object') throw new Error('LLM 返回为空');
  const term = ['month', 'year', 'y3', 'y5'].includes(data.term) ? data.term : 'year';
  const qtyNum = Number(data.qty);
  const qty = Number.isFinite(qtyNum) && qtyNum >= 1 && qtyNum <= 10000 ? Math.round(qtyNum) : null;
  const budgetNum = Number(data.budgetYuan);
  const budgetYuan = Number.isFinite(budgetNum) && budgetNum > 0 ? Math.round(budgetNum) : null;
  return {
    type: data.type === 'cvm' || data.type === 'workbuddy' ? data.type : null,
    customer: typeof data.customer === 'string' && data.customer.trim() ? data.customer.trim().slice(0, 80) : null,
    region: typeof data.region === 'string' && data.region.trim() ? data.region.trim().slice(0, 30) : null,
    family: typeof data.family === 'string' && data.family.trim() ? data.family.trim().slice(0, 40) : null,
    specCode: typeof data.specCode === 'string' && data.specCode.trim() ? data.specCode.trim().toUpperCase().slice(0, 40) : null,
    cpuMem: typeof data.cpuMem === 'string' && data.cpuMem.trim() ? data.cpuMem.trim().slice(0, 20) : null,
    qty, term,
    budgetYuan,
    delivery: data.delivery === true,
    notes: typeof data.notes === 'string' && data.notes.trim() ? data.notes.trim().slice(0, 120) : null,
    error: typeof data.error === 'string' && data.error ? data.error.slice(0, 40) : null,
    elapsedMs: Date.now() - started,
    model: LLM.model
  };
}


/* ---------------- AI 报价（需求拆解 + 知识库定价） ---------------- */
function clampNum(v, lo, hi, fallback) {
  const x = Number(v);
  if (!Number.isFinite(x)) return fallback;
  return Math.min(hi, Math.max(lo, x));
}

async function quoteWithAI(input) {
  if (!LLM.configured) {
    const err = new Error('LLM_NOT_CONFIGURED');
    err.code = 'LLM_NOT_CONFIGURED';
    throw err;
  }
  const text = String((input && input.text) || '').slice(0, 20000);
  if (!text.trim()) { const e = new Error('MISSING_TEXT'); e.code = 'MISSING_TEXT'; throw e; }
  // 返点模型：官网折扣价 → 可拿返点 rebate → 本单赚点 targetPoints → 底线 minPoints
  const rebate = clampNum(input.rebate, 0, 0.99, 0.35);
  const targetPoints = clampNum(input.targetPoints, 0, 0.99, 0.2);
  const minPoints = clampNum(input.minPoints, 0, 0.99, 0.1);
  if (minPoints > targetPoints + 1e-9) {
    const pct = (x) => Math.round(x * 1000) / 10;
    const e = new Error('底线赚点（' + pct(minPoints) + '%）不能高于目标赚点（' + pct(targetPoints) + '%）');
    e.code = 'INVALID_MARGIN_RANGE';
    e.details = { minPoints, targetPoints };
    throw e;
  }
  const region = String(input.region || '北京').slice(0, 20);
  const term = ['month', 'year', 'y3', 'y5'].includes(input.term) ? input.term : 'year';
  const kb = quoteKb();
  const catalog = buildCatalog(kb);
  const started = Date.now();

  const res = await fetch(chatUrl(LLM.baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + LLM.apiKey },
    body: JSON.stringify({
      model: LLM.model,
      temperature: 0.1,
      // 推理型模型（如 deepseek-flash）会先花 token 思考，预算给少了 content 会是空串
      max_tokens: 32000,
      messages: [
        { role: 'system', content: QUOTE_PROMPT },
        { role: 'user', content: JSON.stringify({ text, catalog, defaults: { region, term, currency: 'CNY' } }) }
      ]
    }),
    signal: AbortSignal.timeout(90000)
  });
  const bodyText = await res.text();
  if (!res.ok) throw new Error('LLM HTTP ' + res.status + ': ' + bodyText.slice(0, 200));
  let envelope;
  try { envelope = JSON.parse(bodyText); } catch (e) { throw new Error('模型接口返回的不是 JSON'); }
  const content = envelope && envelope.choices && envelope.choices[0] && envelope.choices[0].message && envelope.choices[0].message.content;
  if (!content) {
    const ch = envelope && envelope.choices && envelope.choices[0];
    throw new Error('模型没有返回内容（finish_reason=' + ((ch && ch.finish_reason) || '?') + '，reasoning_tokens=' + ((envelope.usage && envelope.usage.completion_tokens_details && envelope.usage.completion_tokens_details.reasoning_tokens) || 0) + '）');
  }
  let raw;
  try {
    raw = JSON.parse(String(content).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim());
  } catch (e) {
    throw new Error('模型输出无法 JSON.parse：' + String(content).slice(0, 200));
  }
  const requirement = normalizeDecomposition(raw, catalog);
  if (!requirement.items.length) {
    const e = new Error('NO_ITEMS');
    e.code = 'NO_ITEMS';
    throw e;
  }
  /* 官网价主链路：
     1) 配了腾讯云 SecretId/SecretKey -> 官方云 API 询价（CVM/CBS/DB/Redis/TKE/CLB 等）；
     2) 配了自定义算价网关 -> 原 price-api HTTP 契约；
     3) 都没配 -> 知识库快照并明确 warning。
     官方询价按行降级：某行失败只回退该行知识库，不整单失败；响应会列出 warnings。 */
  const officialConfigured = officialPriceConfigured();
  const apiConfigured = priceApiConfigured();
  let officialPrices = {};
  let officialResult = null;
  let pricingSource = 'kb';
  const pricingWarnings = [];
  if (officialConfigured) {
    pricingSource = 'api';
    const off = await officialQuote(requirement, kb, { region, term });
    officialPrices = off.items || {};
    pricingWarnings.push(...(off.warnings || []));
    if (!Object.keys(officialPrices).length) {
      pricingSource = 'kb';
      pricingWarnings.push('官方算价没有返回任何价格，已回退知识库快照');
    }
  } else if (apiConfigured) {
    pricingSource = 'api';
    const needPrice = requiredPriceItems(requirement);
    if (needPrice.length) {
      officialResult = await quoteOfficial(requirement);
      if (!officialResult.ok) {
        const e = new Error('算价 API 调用失败：' + (officialResult.reason || '未知错误'));
        e.code = 'PRICE_API_FAILED';
        e.details = { reason: officialResult.reason || '', status: officialResult.status || null, pricingSource };
        throw e;
      }
      const missing = missingPriceItems(requirement, officialResult.items);
      if (missing.length) {
        const list = missing.map((m) => m.itemId + (m.name ? ' ' + m.name : '') + (m.key ? '（' + m.key + '）' : '')).join('、');
        const e = new Error('算价 API 缺 ' + missing.length + ' 行官方价：' + list);
        e.code = 'PRICE_API_INCOMPLETE';
        e.details = { missing, pricingSource };
        throw e;
      }
      officialPrices = officialResult.items;
    }
  } else {
    pricingWarnings.push('未配置腾讯云算价（TENCENT_SECRET_ID/TENCENT_SECRET_KEY 或 TENCENT_PRICE_API_URL），官网价已回退知识库快照，不是实时官网价，不能对客声称官网价');
  }
  const priced = priceRequirement(requirement, kb, {
    rebate,
    targetPoints,
    officialPrices
  });
  const pricing = planPricing(priced.totals, { rebate, targetPoints, minPoints });
  pricing.pricingSource = pricingSource;
  pricing.pricingSourceLabel = pricingSource === 'api' ? (officialConfigured ? '腾讯云官方算价 API' : '腾讯云算价 API') : '知识库快照（非实时官网价）';
  let warnings = (pricing.warnings || []).concat(pricingWarnings);
  const kbPricedLines = priced.lines.filter((l) => l.priceSource !== 'api');
  if (pricingSource === 'api' && kbPricedLines.length) {
    warnings = warnings.concat('有 ' + kbPricedLines.length + ' 行未能用算价 API 覆盖，已回退知识库兜底');
  }
  pricing.warnings = warnings;
  return {
    ok: true,
    pricingSource,
    pricingSourceLabel: pricingSource === 'api' ? (officialConfigured ? '腾讯云官方算价 API' : '腾讯云算价 API') : '知识库快照（非实时官网价）',
    warnings,
    priceApi: officialConfigured ? officialPriceInfo() : priceApiInfo(),
    requirement,
    lines: priced.lines,
    unpriced: priced.unpriced,
    totals: priced.totals,
    pricing,
    kb: {
      capturedAt: kb.capturedAt,
      serviceSkus: (kb.services.items || []).length,
      cvmRegions: kb.cvm && kb.cvm.regions ? kb.cvm.regions.length : 0,
      issues: kb.issues,
      pricingSource
    },
    model: LLM.model,
    usage: envelope.usage || null,
    elapsedMs: Date.now() - started
  };
}

/* 模型输出的 JSON 可能被包在 ```json 围栏里；围栏后带换行时旧写法剥不干净，JSON.parse 直接失败 */
function stripCodeFence(s) {
  let t = String(s || '').trim();
  t = t.replace(/^```(?:json)?[ \t]*\r?\n?/i, '');
  t = t.replace(/\r?\n?```[ \t]*$/i, '');
  return t.trim();
}
function firstChoice(data) {
  return data && data.choices && data.choices[0];
}
/* content 为空时把 finish_reason / reasoning_tokens / max_tokens 写进错误，别只剩下一个没有信息的冒号 */
function emptyContentError(data, maxTokens) {
  const ch = firstChoice(data);
  const usage = (data && data.usage) || {};
  const reasoning = (usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens) || 0;
  return new Error('模型没有返回内容（finish_reason=' + ((ch && ch.finish_reason) || '?') +
    '，reasoning_tokens=' + reasoning + '，max_tokens=' + maxTokens + '）');
}
/* 从 OpenAI 兼容响应里取 JSON 对象：空输出、截断、非 JSON 都给可定位的错误 */
function modelJson(data, maxTokens) {
  const choice = firstChoice(data);
  const content = stripCodeFence(choice && choice.message && choice.message.content);
  if (!content) throw emptyContentError(data, maxTokens);
  try { return JSON.parse(content); } catch {
    if (choice && choice.finish_reason === 'length') {
      throw new Error('模型输出被截断（finish_reason=length，max_tokens=' + maxTokens + '），请重试；仍失败就调大预算');
    }
    throw new Error('模型输出无法 JSON.parse：' + content.slice(0, 200));
  }
}

async function generate(input) {
  if (!LLM.configured) {
    const err = new Error('LLM_NOT_CONFIGURED');
    err.code = 'LLM_NOT_CONFIGURED';
    throw err;
  }
  const payload = {
    topic: String(input.topic || '').trim(),
    product: String(input.product || 'UNKNOWN'),
    audience: String(input.audience || 'UNKNOWN'),
    points: Array.isArray(input.points) ? input.points.slice(0, 5) : String(input.points || '').split(/\n+/).filter(Boolean).slice(0, 5),
    tone: String(input.tone || '实战复盘'),
    news: Array.isArray(input.news) ? input.news.slice(0, 6).map((n) => ({ title: String(n.title || '').slice(0, 160), source: String(n.source || '') })) : []
  };
  if (!payload.topic) { const e = new Error('MISSING_TOPIC'); e.code = 'MISSING_TOPIC'; throw e; }
  const started = Date.now();
  const res = await fetch(chatUrl(LLM.baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + LLM.apiKey },
    body: JSON.stringify({
      model: LLM.model,
      temperature: 0.6,
      max_tokens: GENERATE_MAX_TOKENS,
      messages: [
        { role: 'system', content: PROMPT },
        { role: 'user', content: JSON.stringify(payload) }
      ]
    }),
    signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('模型接口 HTTP ' + res.status + '：' + text.slice(0, 300));
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('模型接口返回的不是 JSON'); }
  const raw = modelJson(data, GENERATE_MAX_TOKENS);
  const pack = normalizePack(raw);
  return { ok: true, generator: 'llm', model: LLM.model, pack, usage: data.usage || null, elapsedMs: Date.now() - started };
}

/* ---------------- 平台登录二维码 ---------------- */
const LOGIN_URLS = {
  xhs: 'https://creator.xiaohongshu.com/login',
  bilibili: 'https://passport.bilibili.com/login',
  douyin: 'https://creator.douyin.com/',
  channels: 'https://channels.weixin.qq.com/login.html'
};
const LOGIN_HOSTS = {
  xhs: 'creator.xiaohongshu.com',
  bilibili: 'passport.bilibili.com',
  douyin: 'creator.douyin.com',
  channels: 'channels.weixin.qq.com'
};
/* 登录态判定用的 Cookie 名（各平台登录后才会出现） */
const AUTH_COOKIES = {
  douyin: ['sessionid', 'sessionid_ss', 'sid_tt'],
  xhs: ['web_session'],
  bilibili: ['SESSDATA'],
  channels: ['sessionid', 'wxuin']
};
async function sessionLoggedIn(cdp, platform) {
  const names = AUTH_COOKIES[platform];
  if (!names) return null;
  try { await cdp.cmd('Network.enable'); } catch (e) {}
  let cookies = [];
  try { const r = await cdp.cmd('Network.getCookies', {}); cookies = (r && r.cookies) || []; } catch (e) { return null; }
  const hit = cookies.filter((c) => names.indexOf(c.name) >= 0 && String(c.value || '').length > 4);
  return hit.length > 0;
}
/* 登录页是 SPA：二维码要等几秒才渲染，而且可能晚于页面截图；直接取二维码图片本身最稳 */
async function findQr(cdp) {
  const r = await cdp.cmd('Runtime.evaluate', {
    expression: `(function(){
      function vis(e){ return !!(e && e.offsetWidth > 110 && e.offsetHeight > 110); }
      function square(b){ return Math.abs(b.width - b.height) < 12 && b.width >= 110 && b.width <= 420; }
      var cands = [].slice.call(document.querySelectorAll('img,canvas'));
      for (var i = 0; i < cands.length; i++) {
        var e = cands[i];
        if (!vis(e)) continue;
        var b = e.getBoundingClientRect();
        if (!square(b)) continue;
        if (e.tagName === 'IMG' && /^data:image\/(png|jpeg|webp)/.test(e.src || '')) {
          return { kind: 'img', src: e.src, x: b.left, y: b.top, w: b.width, h: b.height };
        }
        if (e.tagName === 'CANVAS') {
          e.scrollIntoView({ block: 'center' });
          var r2 = e.getBoundingClientRect();
          return { kind: 'canvas', x: r2.left, y: r2.top, w: r2.width, h: r2.height };
        }
      }
      return null;
    })()`, returnByValue: true
  }, 60000);
  return (r && r.result && r.result.value) || null;
}
async function openLoginPanel(cdp) {
  await cdp.cmd('Runtime.evaluate', {
    expression: `(function(){
      function vis(e){ return !!(e && e.offsetWidth && e.offsetHeight); }
      var els = [].slice.call(document.querySelectorAll('button,div[role=button],span,a,div'));
      var hit = els.filter(function(e){
        var t = (e.innerText || '').trim();
        return (t === '登录' || t === '立即登录' || t === '扫码登录') && vis(e) && e.children.length < 3;
      });
      if (hit.length) { hit[0].click(); return true; }
      return false;
    })()`, returnByValue: true
  });
}
async function waitForQr(cdp, timeoutMs) {
  const started = Date.now();
  let clicked = false;
  while (Date.now() - started < timeoutMs) {
    const q = await findQr(cdp);
    if (q) return q;
    /* 页面本身没露出登录区时才去点「登录」；二维码渲染慢是正常的，别乱点表单按钮 */
    if (!clicked && Date.now() - started > 8000) {
      clicked = true;
      const r = await cdp.cmd('Runtime.evaluate', {
        expression: `(function(){ var t=document.body.innerText||''; return /扫码登录|验证码登录|密码登录/.test(t); })()`,
        returnByValue: true
      });
      if (!(r && r.result && r.result.value)) await openLoginPanel(cdp);
    }
    await new Promise((res) => setTimeout(res, 1000));
  }
  return null;
}
async function loginShot(platform) {
  const loginUrl = LOGIN_URLS[platform];
  if (!loginUrl) { const e = new Error('未知平台：' + platform); e.code = 'UNKNOWN_PLATFORM'; throw e; }
  await ensureChrome();
  const targets = await cdpTargets();
  let target = targets.find((t) => t.type === 'page');
  if (!target) target = await cdpNew('about:blank');
  const cdp = await cdpConnect(target.webSocketDebuggerUrl);
  try {
    await cdp.cmd('Page.enable');
    await cdp.cmd('Runtime.enable');
    /* 登录页有大量装饰动画（canvas 粒子），在低配服务器上会把主线程占满导致 CDP 超时；把 rAF 降到 ~3fps */
    try {
      await cdp.cmd('Page.addScriptToEvaluateOnNewDocument', {
        source: `(function(){
          var raf = window.requestAnimationFrame;
          window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 300); };
          window.cancelAnimationFrame = function (id) { return clearTimeout(id); };
        })();`
      });
    } catch (e) {}
    /* 页面已经停在对应平台且有二维码时直接复用：服务器渲染一次要 2 分钟，别每次都重来 */
    const host = LOGIN_HOSTS[platform] || '';
    const here = await cdp.cmd('Runtime.evaluate', { expression: 'location.href', returnByValue: true }).catch(() => null);
    const hereUrl = (here && here.result && here.result.value) || '';
    if (host && hereUrl.indexOf(host) >= 0) {
      const existing = await findQr(cdp).catch(() => null);
      if (existing) {
        const eInfo = await cdp.cmd('Runtime.evaluate', { expression: '({url: location.href, title: document.title})', returnByValue: true });
        const ev = (eInfo && eInfo.result && eInfo.result.value) || {};
        const shot0 = await cdp.cmd('Page.captureScreenshot', { format: 'png' });
        const logged0 = await sessionLoggedIn(cdp, platform);
        return {
          ok: true, platform, loginUrl, currentUrl: ev.url || hereUrl, title: ev.title || '',
          loggedIn: !!logged0,
          qr: existing.kind === 'img' ? existing.src : 'data:image/png;base64,' + (await cdp.cmd('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, existing.x - 14), y: Math.max(0, existing.y - 14), width: existing.w + 28, height: existing.h + 28, scale: 3 } })).data,
          image: 'data:image/png;base64,' + shot0.data,
          at: new Date().toISOString(),
          message: '复用服务端 Chrome 当前登录页上的二维码。'
        };
      }
    }
    /* 低配服务器上登录页的 canvas 粒子很吃内存，缩小视口能明显加快二维码渲染 */
    try { await cdp.cmd('Emulation.setDeviceMetricsOverride', { width: 720, height: 900, deviceScaleFactor: 1, mobile: false }); } catch (e) {}
    /* 先回空白页再进登录页，避免同源 SPA 复用发布页的旧状态 */
    await cdp.cmd('Page.navigate', { url: 'about:blank' });
    await new Promise((r) => setTimeout(r, 300));
    await cdp.cmd('Page.navigate', { url: loginUrl });
    await cdp.waitLoad(15000);
    try { await cdp.cmd('Page.stopLoading'); } catch (e) {}
    await new Promise((r) => setTimeout(r, 2000));
    const qr = await waitForQr(cdp, 200000);
    const info = await cdp.cmd('Runtime.evaluate', { expression: '({url: location.href, title: document.title})', returnByValue: true });
    const shot = await cdp.cmd('Page.captureScreenshot', { format: 'png' });
    try { await cdp.cmd('Emulation.clearDeviceMetricsOverride'); } catch (e) {}
    let qrImage = '';
    if (qr && qr.kind === 'img') qrImage = qr.src;
    else if (qr) {
      const clip = { x: Math.max(0, qr.x - 14), y: Math.max(0, qr.y - 14), width: qr.w + 28, height: qr.h + 28, scale: 3 };
      const qshot = await cdp.cmd('Page.captureScreenshot', { format: 'png', clip });
      qrImage = 'data:image/png;base64,' + qshot.data;
    }
    const v = (info && info.result && info.result.value) || {};
    const logged = await sessionLoggedIn(cdp, platform);
    return {
      ok: true, platform, loginUrl, currentUrl: v.url || loginUrl, title: v.title || '',
      loggedIn: !!logged,
      qr: qrImage,
      image: 'data:image/png;base64,' + shot.data,
      at: new Date().toISOString(),
      message: logged
        ? '服务端 Chrome 已有 ' + platform + ' 登录态，可以直接发布。'
        : qrImage
          ? '已截取服务端浏览器的登录二维码：用手机扫码，登录态会保存在服务器。'
          : '已截取登录页，但没找到二维码（服务器浏览器资源有限，渲染很慢）。点「刷新二维码」重试，或在本机运行 node bridge/server.mjs 后把能力服务地址改成本机，用你本机 Chrome 发布。'
    };
  } finally { cdp.close(); }
}
async function loginStatus(platform) {
  await ensureChrome();
  const targets = await cdpTargets();
  const target = targets.find((t) => t.type === 'page') || await cdpNew('about:blank');
  const cdp = await cdpConnect(target.webSocketDebuggerUrl);
  try {
    const loggedIn = await sessionLoggedIn(cdp, platform);
    return { ok: true, platform, loggedIn: !!loggedIn };
  } finally { cdp.close(); }
}

/* ---------------- Chrome CDP ---------------- */
let chromeStarting = null;
function chromeBinary() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}
async function cdpAlive() {
  try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(1200) }); return r.ok; }
  catch { return false; }
}
async function ensureChrome() {
  if (await cdpAlive()) return;
  if (chromeStarting) return chromeStarting;
  const bin = chromeBinary();
  if (!bin) { const e = new Error('没有找到 Chrome，请设置 CHROME_PATH'); e.code = 'NO_CHROME'; throw e; }
  chromeStarting = (async () => {
    const args = [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run', '--no-default-browser-check', '--disable-blink-features=AutomationControlled',
      '--window-size=1280,900', '--disable-gpu', '--hide-scrollbars', '--remote-allow-origins=*'
    ];
    if (process.platform === 'linux' || (typeof process.getuid === 'function' && process.getuid() === 0)) {
      args.push('--no-sandbox', '--disable-dev-shm-usage');
    }
    if (HEADLESS) args.push('--headless=new');
    args.push('about:blank');
    const child = spawn(bin, args, { detached: true, stdio: 'ignore' });
    child.unref();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 400));
      if (await cdpAlive()) return;
    }
    throw new Error('Chrome 启动超时（CDP ' + CDP_PORT + '）');
  })();
  try { await chromeStarting; } finally { chromeStarting = null; }
}
async function cdpTargets() {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(3000) });
  return r.json();
}
async function cdpNew(url) {
  const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?` + encodeURIComponent(url), { method: 'PUT', signal: AbortSignal.timeout(4000) });
  return r.json();
}
function cdpConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;
    const loadWaiters = [];
    const api = {
      cmd(method, params, timeoutMs) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {} }));
          setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('CDP 超时：' + method)); } }, timeoutMs || 35000);
        });
      },
      waitLoad(timeout = 25000) {
        return new Promise((res) => {
          const t = setTimeout(res, timeout);
          loadWaiters.push(() => { clearTimeout(t); res(); });
        });
      },
      close() { try { ws.close(); } catch {} }
    };
    ws.onopen = () => resolve(api);
    ws.onerror = (e) => reject(new Error('CDP 连接失败'));
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || 'CDP 错误')); else p.res(msg.result);
      }
      if (msg.method === 'Page.loadEventFired') { while (loadWaiters.length) loadWaiters.shift()(); }
    };
  });
}
const FILL_SCRIPT = (title, body) => `(function(){
  var TITLE = ${JSON.stringify(title)};
  var BODY = ${JSON.stringify(body)};
  function visible(el){ return !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length)); }
  function pick(sels){
    for (var i=0;i<sels.length;i++){
      var els = document.querySelectorAll(sels[i]);
      for (var j=0;j<els.length;j++){ if (visible(els[j])) return els[j]; }
    }
    return null;
  }
  function setNative(el, value){
    try {
      var proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, value); else el.value = value;
    } catch(e){ try { el.value = value; } catch(e2){} }
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
    el.dispatchEvent(new Event('blur',{bubbles:true}));
  }
  var titleEl = pick(['input[placeholder*="标题"]','textarea[placeholder*="标题"]','input[placeholder*="题目"]','input[placeholder*="title" i]','input.d-text','input[type="text"]']);
  var okT = false;
  if (titleEl) { titleEl.focus(); setNative(titleEl, TITLE); okT = true; }
  var bodyEl = pick(['div.ql-editor','div[contenteditable="true"]','textarea[placeholder*="正文"]','textarea[placeholder*="描述"]','textarea[placeholder*="内容"]','textarea']);
  var okB = false;
  if (bodyEl) {
    bodyEl.focus();
    if (bodyEl.isContentEditable) {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, BODY);
      bodyEl.dispatchEvent(new Event('input',{bubbles:true}));
      okB = true;
    } else { setNative(bodyEl, BODY); okB = true; }
  }
  return { okT: okT, okB: okB, title: titleEl ? (titleEl.value || titleEl.innerText || '') : '', body: bodyEl ? (bodyEl.innerText || bodyEl.value || '') : '', url: location.href, titleTag: document.title };
})()`;

/* ---------------- 图文发布：生成封面图 → 上传 → 填标题正文 → 发布 ---------------- */
/* 反馈 fb-8f9b46c5f597 之后手动发布失败：抖音/小红书/视频号是「先选图才出现标题正文」，
   而且服务端 Chrome 没登录时整页是登录墙。这里把两件事分开处理：登录单独报，图文自动配图。 */
const MEDIA_TAB_RE = /发布图文|上传图文|图文|图片|照片/;

async function cdpNewTarget(url) {
  const ver = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(3000) })).json();
  const ws = await cdpConnect(ver.webSocketDebuggerUrl);
  try {
    const r = await ws.cmd('Target.createTarget', { url });
    return r.targetId;
  } finally { ws.close(); }
}
async function cdpCloseTarget(id) {
  try { await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${id}`, { signal: AbortSignal.timeout(2000) }); } catch {}
}
function coverHtml(meta) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = esc(meta.title).slice(0, 60);
  const topic = esc(meta.topic || meta.body).slice(0, 70);
  const points = (Array.isArray(meta.points) ? meta.points : []).filter(Boolean).slice(0, 3)
    .map((p) => '<li>' + esc(p).slice(0, 60) + '</li>').join('');
  return '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'html,body{margin:0;width:1080px;height:1440px;overflow:hidden}' +
    'body{font-family:"PingFang SC","WenQuanYi Micro Hei","Noto Sans CJK SC",system-ui,sans-serif;background:#0b1f33;color:#fff}' +
    '.wrap{box-sizing:border-box;width:1080px;height:1440px;padding:96px 84px;display:flex;flex-direction:column;justify-content:space-between;' +
    'background:radial-gradient(1200px 760px at 82% -12%,#1d4ed8 0%,#0b1f33 58%)}' +
    '.brand{display:flex;align-items:center;gap:18px;font-size:32px;letter-spacing:1px;color:#93c5fd}' +
    '.brand b{color:#fff;font-size:40px;letter-spacing:0}' +
    'h1{font-size:84px;line-height:1.16;margin:72px 0 0;font-weight:800;letter-spacing:-1px;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}' +
    '.topic{margin-top:30px;font-size:36px;line-height:1.5;color:#bfdbfe;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}' +
    'ul{margin:46px 0 0;padding:0;list-style:none}' +
    'li{font-size:40px;line-height:1.45;margin:20px 0;padding-left:46px;position:relative;color:#e2e8f0;display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden}' +
    'li:before{content:"";position:absolute;left:0;top:17px;width:20px;height:20px;border-radius:6px;background:#38bdf8}' +
    '.foot{display:flex;justify-content:space-between;align-items:flex-end;font-size:26px;color:#94a3b8;border-top:1px solid rgba(148,163,184,.35);padding-top:26px}' +
    '.foot b{color:#e2e8f0}' +
    '</style></head><body><div class="wrap"><div>' +
    '<div class="brand"><b>CloudDesk</b> 云渠道报价与续费中台</div>' +
    '<h1>' + title + '</h1><div class="topic">' + topic + '</div><ul>' + points + '</ul></div>' +
    '<div class="foot"><span>' + esc(meta.platformName) + ' · 图文</span><span><b>报价 · 续费 · 内容</b></span></div>' +
    '</div></body></html>';
}
/* 用服务端 Chrome 把封面 HTML 渲染成 1080×1440 PNG，平台上传控件才能拿到真实图片 */
async function renderCover(meta) {
  await ensureChrome();
  const id = await cdpNewTarget('about:blank');
  try {
    const list = await cdpTargets();
    const t = list.find((x) => x.id === id);
    if (!t) throw new Error('封面页打开失败');
    const cdp = await cdpConnect(t.webSocketDebuggerUrl);
    try {
      await cdp.cmd('Page.enable');
      await cdp.cmd('Emulation.setDeviceMetricsOverride', { width: 1080, height: 1440, deviceScaleFactor: 1, mobile: false });
      const tree = await cdp.cmd('Page.getFrameTree');
      await cdp.cmd('Page.setDocumentContent', { frameId: tree.frameTree.frame.id, html: coverHtml(meta) });
      await new Promise((r) => setTimeout(r, 900));
      const shot = await cdp.cmd('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const buf = Buffer.from(shot.data, 'base64');
      const file = path.join(OUTBOX, `${new Date().toISOString().replace(/[:.]/g, '-')}-${meta.key}-cover.png`);
      fs.writeFileSync(file, buf);
      return { file, base64: shot.data, bytes: buf.length };
    } finally { cdp.close(); }
  } finally { cdpCloseTarget(id); }
}
async function pageProbe(cdp) {
  const r = await cdp.cmd('Runtime.evaluate', {
    expression: `(function(){
      var t=(document.body.innerText||'');
      return {
        url: location.href, title: document.title, text: t,
        login: /扫码登录|验证码登录|密码登录|请先登录|登录后发布/.test(t),
        files: document.querySelectorAll('input[type=file]').length,
        editor: !!document.querySelector('input[placeholder*="标题"], textarea, div[contenteditable="true"]')
      };
    })()`, returnByValue: true
  });
  return (r && r.result && r.result.value) || {};
}
async function waitPageReady(cdp, timeoutMs) {
  const until = Date.now() + timeoutMs;
  let p = await pageProbe(cdp);
  while (Date.now() < until) {
    if (p.login || p.files || p.editor) return p;
    await new Promise((r) => setTimeout(r, 800));
    p = await pageProbe(cdp);
  }
  return p;
}
async function clickMediaTab(cdp) {
  const r = await cdp.cmd('Runtime.evaluate', {
    expression: `(function(){
      var re = ${MEDIA_TAB_RE.toString()};
      var els = [].slice.call(document.querySelectorAll('button,div[role=button],span,li,a'));
      var hit = els.filter(function(e){ var t=(e.innerText||'').trim(); return t && t.length<=10 && re.test(t) && !e.disabled && (e.offsetWidth||e.offsetHeight); });
      if (hit.length) { hit[0].click(); return (hit[0].innerText||'').trim(); }
      return '';
    })()`, returnByValue: true
  });
  return (r && r.result && r.result.value) || '';
}
async function findFileNodeId(cdp) {
  try { await cdp.cmd('DOM.enable'); } catch (e) {}
  const doc = await cdp.cmd('DOM.getDocument', { depth: -1, pierce: true });
  const q = await cdp.cmd('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' });
  return (q && q.nodeId) || 0;
}
async function uploadCover(cdp, file) {
  let nodeId = await findFileNodeId(cdp);
  if (!nodeId) {
    await clickMediaTab(cdp);
    await new Promise((r) => setTimeout(r, 1500));
    nodeId = await findFileNodeId(cdp);
  }
  if (!nodeId) return false;
  await cdp.cmd('DOM.setFileInputFiles', { files: [file], nodeId });
  return true;
}
async function waitEditor(cdp, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const p = await pageProbe(cdp);
    if (p.editor) return true;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}
async function clickPublishButton(cdp) {
  const click = await cdp.cmd('Runtime.evaluate', {
    expression: `(function(){var bs=[].slice.call(document.querySelectorAll('button,div[role=button],span'));var hit=bs.filter(function(b){return /^(发布|立即发布|提交|发表)$/.test((b.innerText||'').trim()) && !b.disabled && (b.offsetWidth||b.offsetHeight);});if(hit.length){hit[hit.length-1].click();return true;}return false;})()`,
    returnByValue: true
  });
  return !!(click && click.result && click.result.value);
}

async function publish(input) {
  const key = String(input.platform || '');
  const p = PLATFORMS[key];
  if (!p) { const e = new Error('未知平台：' + key); e.code = 'UNKNOWN_PLATFORM'; throw e; }
  const title = String(input.title || '').trim();
  const body = String(input.body || '').trim();
  if (!title || !body) { const e = new Error('标题或正文为空'); e.code = 'MISSING_CONTENT'; throw e; }
  const tags = (Array.isArray(input.tags) ? input.tags : []).map((x) => String(x).replace(/^#/, '').trim()).filter(Boolean);
  const auto = input.autoPublish === false ? false : (input.autoPublish === true || PUBLISH_AUTO);
  const fullText = title + '\n\n' + body + '\n\n' + tags.map((t) => '#' + t).join(' ');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outbox = path.join(OUTBOX, `${stamp}-${key}.txt`);
  fs.writeFileSync(outbox, fullText, 'utf8');

  let copied = false;
  try {
    if (process.platform === 'darwin') {
      const pb = spawn('pbcopy');
      pb.stdin.end(fullText);
      copied = true;
    }
  } catch { copied = false; }

  let filled = false, verified = null, error = '', cover = null, uploaded = false;
  let published = false, needsLogin = false, loginProbe = null;
  try {
    await ensureChrome();
    const targets = await cdpTargets();
    let target = targets.find((t) => t.type === 'page');
    if (!target) target = await cdpNew(p.url);
    const cdp = await cdpConnect(target.webSocketDebuggerUrl);
    try {
      await cdp.cmd('Page.enable');
      await cdp.cmd('Runtime.enable');
      /* 先看 Cookie：没登录直接返回，别白等 12 秒页面、也别生成封面图 */
      if (AUTH_COOKIES[key] && (await sessionLoggedIn(cdp, key)) === false) {
        needsLogin = true;
      } else {
        await cdp.cmd('Page.navigate', { url: p.url });
        await cdp.waitLoad(15000);
        try { await cdp.cmd('Page.stopLoading'); } catch (e) {}
        await new Promise((r) => setTimeout(r, /^mock/.test(key) ? 500 : 3000));
        /* 平台是 SPA：登录墙/上传控件可能 3 秒后才渲染，等到有明确信号再判断归属 */
        loginProbe = await waitPageReady(cdp, 12000);
        needsLogin = !!(loginProbe.login && !loginProbe.files && !loginProbe.editor);
        /* 图文平台：先配一张封面图并上传，标题正文的输入框才会出现（不再要求视频） */
        if (p.needsMedia && !needsLogin) {
          cover = await renderCover({
            key, title, body, topic: String(input.topic || ''),
            points: Array.isArray(input.points) ? input.points : [], platformName: p.name
          });
          uploaded = await uploadCover(cdp, cover.file);
          if (uploaded) await waitEditor(cdp, 20000);
        }
        const res = await cdp.cmd('Runtime.evaluate', { expression: FILL_SCRIPT(title, body), returnByValue: true, awaitPromise: true });
        const v = res && res.result && res.result.value;
        if (v && v.okT && v.okB) filled = true;
        verified = v || null;
        /* 填不进去时再确认一次：有些平台的登录墙是上传动作之后才跳出来的 */
        if (!needsLogin && !filled) {
          const late = await pageProbe(cdp);
          if (late.login && !late.editor) { needsLogin = true; loginProbe = late; }
        }
        if (auto && filled && (!p.needsMedia || uploaded)) {
          const clicked = await clickPublishButton(cdp);
          verified = Object.assign({}, verified, { clicked });
          if (clicked) {
            await new Promise((r) => setTimeout(r, 2500));
            const after = await pageProbe(cdp);
            published = after.url !== p.url || /发布成功|提交成功|审核中|已发布|发表成功/.test(after.text || '');
            verified = Object.assign({}, verified, { afterUrl: after.url });
          }
        }
      }
    } finally { cdp.close(); }
  } catch (e) {
    error = e && e.message ? e.message : String(e);
  }
  const message = error
    ? '已复制文案并保存到发件箱，但浏览器操作失败：' + error
    : needsLogin
      ? p.name + '未登录：先点「先登录平台」扫码登录，登录后再发布（' + (p.media || '图文') + '，不需要视频）'
      : p.needsMedia && !uploaded
        ? '已生成封面图，但' + p.name + '页面没找到上传控件；页面可能改版，请手动选图后粘贴文案'
        : p.needsMedia && !filled
          ? '已上传封面图，但没找到标题/正文字段；请手动粘贴文案后发布'
          : published
            ? '已上传封面图、填入标题与正文并点击发布；请回平台确认后到台账标「已发布」'
            : auto && verified && verified.clicked
              ? '已填入标题与正文并点击发布；请回平台确认是否接受'
              : p.needsMedia
                ? '已上传封面图并填入标题与正文；请在平台点发布确认（图文，不需要视频）'
                : filled
                  ? '已打开' + p.name + '发布页并填入标题与正文；请在平台确认后点发布'
                  : '已打开' + p.name + '发布页并复制文案；页面结构可能变化，请手动粘贴后发布';
  return {
    ok: !error,
    mode: 'browser-assist',
    platform: key,
    platformName: p.name,
    needsMedia: !!p.needsMedia,
    media: p.media || '',
    filled,
    copied,
    uploaded,
    published,
    needsLogin,
    cover: cover ? 'data:image/png;base64,' + cover.base64 : '',
    coverFile: cover ? cover.file : '',
    coverBytes: cover ? cover.bytes : 0,
    autoPublish: auto,
    outbox,
    url: p.url,
    verified,
    error,
    message
  };
}

/* ---------------- HTTP ---------------- */
const server = http.createServer(async (req, res) => {
  applyCors(req, res);
  if (req.method === 'OPTIONS') { json(res, 204, {}); return; }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const route = url.pathname;
  try {
    if (route === '/' ) { json(res, 200, { ok: true, service: 'clouddesk-bridge', endpoints: ['/health', '/topics', '/generate', '/parse-requirement', '/quote', '/publish'] }); return; }
    if (route === '/health') {
      const chrome = chromeBinary();
      json(res, 200, {
        ok: true, service: 'clouddesk-bridge', version: '1.2.0', time: new Date().toISOString(),
        llm: { configured: LLM.configured, model: LLM.model, baseHost: safeHost(LLM.baseUrl), chatUrl: LLM.configured ? chatUrl(LLM.baseUrl) : '' },
        publish: { chrome: !!chrome, chromePath: chrome, auto: PUBLISH_AUTO, headless: HEADLESS, cdpPort: CDP_PORT, mode: 'browser-assist', platforms: Object.keys(PLATFORMS), login: true },
        topics: { sources: ['IT之家 RSS', '钛媒体 RSS', 'Hacker News Algolia'], cacheTtlSec: TOPIC_TTL / 1000, pool: poolStats() },
        limits: { generatePerMin: 8, topicsPerMin: 40, publishPerMin: 5, dailyGenerateMax: DAILY_GENERATE_MAX, dailyGenerateUsed: genDay.n, allowedOrigins: ALLOWED_ORIGINS },
        auth: { tokenRequired: !!BRIDGE_TOKEN },
        priceApi: officialPriceConfigured() ? officialPriceInfo() : priceApiInfo(),
        quote: { pricingSource: (officialPriceConfigured() || priceApiConfigured()) ? 'api' : 'kb-fallback' },
        kb: (() => { const kb = quoteKb(); return { capturedAt: kb.capturedAt, serviceSkus: (kb.services.items || []).length, cvm: !!(kb.cvm && kb.cvm.regions), issues: kb.issues }; })()
      });
      return;
    }
    if (route === '/mock-login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>CloudDesk 登录墙测试页</title><style>body{font-family:system-ui;margin:40px;max-width:640px}h1{font-size:24px}</style></head><body><h1>登录墙测试页</h1><p>扫码登录</p><p>验证码登录 · 密码登录</p><p>这是模拟未登录平台的测试页，不会发布到任何平台。</p></body></html>`);
      return;
    }
    if (route === '/mock-media') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>CloudDesk 图文发布测试页</title><style>body{font-family:system-ui;margin:40px;max-width:720px}input,div[contenteditable]{display:block;width:100%;padding:10px;border:1px solid #ccc;border-radius:6px;margin:8px 0 18px;box-sizing:border-box}div[contenteditable]{min-height:160px}button{margin-right:8px}#picked{color:#555;margin:10px 0}</style></head><body><h1>测试图文发布页</h1><p>模拟「先选图才出现标题正文」的平台页，不会发布到任何平台。</p><div><button id="tab-video" type="button">发布视频</button><button id="tab-image" type="button">发布图文</button></div><div id="picked"></div><div id="editor" hidden><label>标题</label><input id="title" placeholder="填写标题"><label>正文</label><div id="body" contenteditable="true"></div><button id="publish" type="button">发布</button></div><pre id="out"></pre><script>
document.getElementById('tab-image').addEventListener('click', function(){
  if (document.getElementById('file')) return;
  var f=document.createElement('input'); f.type='file'; f.id='file'; f.accept='image/*'; f.style.display='none';
  document.getElementById('picked').appendChild(f);
  f.addEventListener('change', function(){
    document.getElementById('editor').hidden=false;
    document.getElementById('picked').textContent='已选择：'+((f.files&&f.files[0]&&f.files[0].name)||'图片');
  });
});
document.getElementById('publish').addEventListener('click', function(){
  var t=document.getElementById('title').value, b=document.getElementById('body').innerText;
  document.getElementById('out').textContent='PUBLISHED title='+t+' body='+b.slice(0,60);
  var ok=document.createElement('div'); ok.id='ok'; ok.textContent='发布成功'; document.body.appendChild(ok);
});
</script></body></html>`);
      return;
    }
    if (route === '/mock-publish') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>CloudDesk 测试发布页</title><style>body{font-family:system-ui;margin:40px;max-width:720px}input,div[contenteditable]{display:block;width:100%;padding:10px;border:1px solid #ccc;border-radius:6px;margin:8px 0 18px;box-sizing:border-box}div[contenteditable]{min-height:160px}</style></head><body><h1>测试发布页</h1><p>这是 CloudDesk 本机服务的浏览器填充测试页，不会发布到任何平台。</p><label>标题</label><input id="title" placeholder="标题"><label>正文</label><div id="body" contenteditable="true"></div><button id="publish">发布</button><pre id="out"></pre><script>function out(){document.getElementById('out').textContent='TITLE='+document.getElementById('title').value+'\\nBODY='+document.getElementById('body').innerText}document.getElementById('title').addEventListener('input',out);document.getElementById('body').addEventListener('input',out);</script></body></html>`);
      return;
    }
    if (route === '/login' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      if (rateLimited(req, 'login', 6)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '登录截图太频繁，请一分钟后再试' }); return; }
      const body = await readBody(req);
      try { json(res, 200, await loginShot(String(body.platform || ''))); }
      catch (e) { json(res, 502, { ok: false, code: e.code || 'LOGIN_FAILED', message: e.message }); }
      return;
    }
    if (route === '/login/status' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      const body = await readBody(req);
      try { json(res, 200, await loginStatus(String(body.platform || ''))); }
      catch (e) { json(res, 502, { ok: false, code: e.code || 'LOGIN_STATUS_FAILED', message: e.message }); }
      return;
    }
    if (route === '/topics') {
      if (rateLimited(req, 'topics', 40)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '抓取太频繁，请一分钟后再试' }); return; }
      const q = url.searchParams.get('q') || '腾讯云 代理商 续费';
      const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit') || 8)));
      const source = url.searchParams.get('source') || 'all';
      const data = await topics(q, limit, source);
      json(res, 200, data);
      return;
    }
    if (route === '/generate' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      if (rateLimited(req, 'generate', 8)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '生成太频繁，请一分钟后再试' }); return; }
      if (!dailyGenerateOk()) { json(res, 429, { ok: false, code: 'DAILY_LIMIT', message: '今日 AI 生成额度已用完，明天再试' }); return; }
      const body = await readBody(req);
      try {
        const out = await generate(body);
        json(res, 200, out);
      } catch (e) {
        json(res, e.code === 'LLM_NOT_CONFIGURED' ? 503 : 502, { ok: false, code: e.code || 'LLM_FAILED', message: e.message, fallback: 'template' });
      }
      return;
    }
    if (route === '/parse-requirement' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      if (rateLimited(req, 'reqparse', 12)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '识别太频繁，请一分钟后再试' }); return; }
      if (!dailyGenerateOk()) { json(res, 429, { ok: false, code: 'DAILY_LIMIT', message: '今日 AI 额度已用完，明天再试' }); return; }
      const body = await readBody(req);
      try {
        const out = await parseRequirementAI(body.text);
        json(res, 200, { ok: true, result: out });
      } catch (e) {
        json(res, e.code === 'LLM_NOT_CONFIGURED' ? 503 : 502, { ok: false, code: e.code || 'LLM_FAILED', message: e.message, fallback: 'local' });
      }
      return;
    }
    if (route === '/quote' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      if (rateLimited(req, 'quote', 10)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '报价太频繁，请一分钟后再试' }); return; }
      if (!dailyGenerateOk()) { json(res, 429, { ok: false, code: 'DAILY_LIMIT', message: '今日 AI 额度已用完，明天再试' }); return; }
      const body = await readBody(req);
      try {
        json(res, 200, await quoteWithAI(body));
      } catch (e) {
        const code = e.code || 'LLM_FAILED';
        const badRequest = code === 'MISSING_TEXT' || code === 'NO_ITEMS' || code === 'INVALID_MARGIN_RANGE';
        const status = code === 'LLM_NOT_CONFIGURED' ? 503 : (badRequest ? 422 : 502);
        const payload = { ok: false, code, message: e.message, fallback: 'local' };
        if (e.details) {
          payload.details = e.details;
          if (e.details.missing) payload.missing = e.details.missing;
          if (e.details.pricingSource) payload.pricingSource = e.details.pricingSource;
          if (e.details.minPoints != null) payload.minPoints = e.details.minPoints;
          if (e.details.targetPoints != null) payload.targetPoints = e.details.targetPoints;
        }
        json(res, status, payload);
      }
      return;
    }
    if (route === '/publish' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      if (rateLimited(req, 'publish', 5)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '发布操作太频繁，请一分钟后再试' }); return; }
      const body = await readBody(req);
      try {
        const out = await publish(body);
        json(res, out.ok ? 200 : 502, out);
      } catch (e) { json(res, 400, { ok: false, code: e.code || 'PUBLISH_FAILED', message: e.message }); }
      return;
    }
    if (route === '/topics/pool') {
      if (req.method === 'POST') {
        if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
        if (rateLimited(req, 'pool', 60)) { json(res, 429, { ok: false, code: 'RATE_LIMIT', message: '写入太频繁，请一分钟后再试' }); return; }
        const body = await readBody(req);
        const out = addPoolItems(body.items, body.source);
        json(res, 200, out);
        return;
      }
      const status = url.searchParams.get('status') || '';
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 500)));
      const pool = loadPool();
      let items = pool.items.slice();
      if (status) items = items.filter((x) => x.status === status);
      if (q) items = items.filter((x) => (x.title + ' ' + x.audience + ' ' + x.pain + ' ' + (x.hook || '')).toLowerCase().indexOf(q) >= 0);
      json(res, 200, { ok: true, total: pool.items.length, stats: poolStats(), updatedAt: pool.updatedAt, items: items.slice(0, limit) });
      return;
    }
    if (route === '/topics/pool/status' && req.method === 'POST') {
      if (!authorized(req)) { json(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'BRIDGE_TOKEN 不匹配' }); return; }
      const body = await readBody(req);
      json(res, 200, setPoolStatus(String(body.id || body.fingerprint || ''), String(body.status || 'active')));
      return;
    }
    json(res, 404, { ok: false, code: 'NOT_FOUND' });
  } catch (e) {
    json(res, 502, { ok: false, code: 'BRIDGE_ERROR', message: e && e.message ? e.message : String(e) });
  }
});
server.listen(PORT, '127.0.0.1', () => {
  console.log('CloudDesk bridge 已启动: http://127.0.0.1:' + PORT);
  console.log('  健康检查: /health   选题: /topics?q=腾讯云   生成: POST /generate   发布: POST /publish');
  console.log('  LLM: ' + (LLM.configured ? LLM.model + ' @ ' + safeHost(LLM.baseUrl) : '未配置（设置 LLM_BASE_URL / LLM_API_KEY）'));
  console.log('  算价 API: ' + (priceApiConfigured() ? '已配置 @ ' + priceApiInfo().host : '未配置（回退知识库，响应会带 pricingSource=kb）'));
  console.log('  Chrome: ' + (chromeBinary() || '未找到（设置 CHROME_PATH）') + ' · 自动发布: ' + (PUBLISH_AUTO ? '开' : '关'));
  if (!BRIDGE_TOKEN) console.log('  提示: 只监听 127.0.0.1；如需经隧道暴露，请设置 BRIDGE_TOKEN');
});
