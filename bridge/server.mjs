#!/usr/bin/env node
/**
 * CloudDesk 能力服务（无第三方依赖）
 * - 客户诉求抽取：大模型把询价文字拆成报价条目
 * - 腾讯云官方算价：官方云 API / 自定义算价网关，未配置时回退知识库快照
 *
 * 运行：node bridge/server.mjs
 * 详细说明：bridge/README.md
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadKb, buildCatalog, normalizeDecomposition, priceRequirement, planPricing } from './quote-core.mjs';
import { quoteOfficial, priceApiConfigured, priceApiInfo, requiredPriceItems, missingPriceItems } from './price-api.mjs';
import { officialPriceConfigured, officialQuote, officialPriceInfo } from './price-official.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4318);
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || '';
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
/* 客户诉求抽取同理：长需求会让 deepseek-flash 思考 4000+ token，1200 的预算下 content 必为空 */
const REQP_MAX_TOKENS = Number(process.env.REQP_MAX_TOKENS || 32000);
const REQP_TIMEOUT_MS = Number(process.env.REQP_TIMEOUT_MS || 150000);
const LLM = {
  baseUrl: (process.env.LLM_BASE_URL || '').replace(/\/+$/, ''),
  apiKey: process.env.LLM_API_KEY || '',
  model: process.env.LLM_MODEL || 'deepseek-chat',
  get configured() { return !!(this.baseUrl && this.apiKey); }
};

const REQUIREMENT_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'requirement.md'), 'utf8');
const QUOTE_PROMPT = fs.readFileSync(path.join(__dirname, 'prompts', 'quote.md'), 'utf8');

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

/* ---------------- LLM ---------------- */
function chatUrl(base) {
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + '/chat/completions';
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

/* ---------------- HTTP ---------------- */
const server = http.createServer(async (req, res) => {
  applyCors(req, res);
  if (req.method === 'OPTIONS') { json(res, 204, {}); return; }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const route = url.pathname;
  try {
    if (route === '/' ) { json(res, 200, { ok: true, service: 'clouddesk-bridge', endpoints: ['/health', '/parse-requirement', '/quote'] }); return; }
    if (route === '/health') {
      json(res, 200, {
        ok: true, service: 'clouddesk-bridge', version: '1.3.0', time: new Date().toISOString(),
        llm: { configured: LLM.configured, model: LLM.model, baseHost: safeHost(LLM.baseUrl), chatUrl: LLM.configured ? chatUrl(LLM.baseUrl) : '' },
        limits: { dailyGenerateMax: DAILY_GENERATE_MAX, dailyGenerateUsed: genDay.n, allowedOrigins: ALLOWED_ORIGINS },
        auth: { tokenRequired: !!BRIDGE_TOKEN },
        priceApi: officialPriceConfigured() ? officialPriceInfo() : priceApiInfo(),
        quote: { pricingSource: (officialPriceConfigured() || priceApiConfigured()) ? 'api' : 'kb-fallback' },
        kb: (() => { const kb = quoteKb(); return { capturedAt: kb.capturedAt, serviceSkus: (kb.services.items || []).length, cvm: !!(kb.cvm && kb.cvm.regions), issues: kb.issues }; })()
      });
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
    json(res, 404, { ok: false, code: 'NOT_FOUND' });
  } catch (e) {
    json(res, 502, { ok: false, code: 'BRIDGE_ERROR', message: e && e.message ? e.message : String(e) });
  }
});
server.listen(PORT, '127.0.0.1', () => {
  console.log('CloudDesk bridge 已启动: http://127.0.0.1:' + PORT);
  console.log('  健康检查: /health   诉求抽取: POST /parse-requirement   报价: POST /quote');
  console.log('  LLM: ' + (LLM.configured ? LLM.model + ' @ ' + safeHost(LLM.baseUrl) : '未配置（设置 LLM_BASE_URL / LLM_API_KEY）'));
  console.log('  算价 API: ' + (priceApiConfigured() ? '已配置 @ ' + priceApiInfo().host : '未配置（回退知识库，响应会带 pricingSource=kb）'));
  if (!BRIDGE_TOKEN) console.log('  提示: 只监听 127.0.0.1；如需经隧道暴露，请设置 BRIDGE_TOKEN');
});
