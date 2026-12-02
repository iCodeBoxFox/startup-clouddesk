/* CloudDesk · 腾讯云算价 API 适配器
 *
 * 目标：报价的「官网价」只来自算价接口，不再用浏览器模拟点击价格计算器。
 * 配置（服务端环境变量，密钥不下发前端）：
 *   TENCENT_PRICE_API_URL  算价接口完整 URL（必填，http/https）
 *   TENCENT_PRICE_API_KEY  API Key（也兼容 TENCENTCLOUD_API_KEY）
 *   TENCENT_PRICE_TIMEOUT_MS  超时毫秒，默认 20000，范围 1000–120000
 *
 * 请求契约（可由网关/自建代理实现）：
 *   POST {TENCENT_PRICE_API_URL}
 *   Authorization: Bearer <key>
 *   X-API-Key: <key>
 *   {
 *     "items": [{ "itemId","key","name","spec","quantity","unit","region","term","billing" }],
 *     "mapping": [{ "itemId","key" }],
 *     "currency": "CNY"
 *   }
 * 响应契约（官方价按 itemId 返回；items 里只需要给有价格的行）：
 *   { "items": [{ "itemId","officialAmount","listAmount"?, "sourceUrl"?, "sourceTitle"?, "capturedAt"? }] }
 * 为兼容不同网关，也接受 { "prices": [...] }、{ "result": { "items": [...] } }、
 * { "data": { "items": [...] } }，以及 items 为 { "<itemId>": {...} } 的对象形式。
 * 金额字段兼容 officialAmount/official_amount/officialPrice/price/amount，
 * 原价字段兼容 listAmount/list_amount/originalAmount/original_amount/listPrice。
 * 响应里缺少 itemId 或金额的行会被跳过，不会猜价格。
 */
const DEFAULT_TIMEOUT_MS = 20000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 120000;
const AMOUNT_KEYS = ['officialAmount', 'official_amount', 'officialPrice', 'official_price', 'price', 'amount', 'totalAmount', 'total_amount'];
const LIST_KEYS = ['listAmount', 'list_amount', 'originalAmount', 'original_amount', 'listPrice', 'list_price', 'standardAmount', 'standard_amount'];

function envConfig() {
  const url = String(process.env.TENCENT_PRICE_API_URL || '').trim();
  const key = String(process.env.TENCENT_PRICE_API_KEY || process.env.TENCENTCLOUD_API_KEY || '').trim();
  const raw = Number(process.env.TENCENT_PRICE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(raw)
    ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(raw)))
    : DEFAULT_TIMEOUT_MS;
  return { url, key, timeoutMs };
}

function configurationState() {
  const cfg = envConfig();
  let host = '';
  let urlValid = false;
  try {
    const u = new URL(cfg.url);
    urlValid = u.protocol === 'http:' || u.protocol === 'https:';
    host = u.host;
  } catch { /* 下面统一给 reason */ }
  let reason = '';
  if (!cfg.url) reason = '未配置 TENCENT_PRICE_API_URL';
  else if (!cfg.key) reason = '未配置 TENCENT_PRICE_API_KEY';
  else if (!urlValid) reason = 'TENCENT_PRICE_API_URL 不是合法的 http(s) URL';
  /* configured 表示「URL + key 都给了」；URL 写错属于已配置但请求失败，
     让 /quote 返回 PRICE_API_FAILED，而不是静默回退知识库。 */
  return { url: cfg.url, key: cfg.key, timeoutMs: cfg.timeoutMs, host, urlValid, keySet: !!cfg.key, configured: !!(cfg.url && cfg.key), reason };
}

export function priceApiConfigured() {
  return configurationState().configured;
}

/* 给 /health 用：只返回 host/是否配置/超时，绝不返回 key 或完整 URL(可能带查询密钥) */
export function priceApiInfo() {
  const c = configurationState();
  return {
    configured: c.configured,
    host: c.host,
    urlValid: c.urlValid,
    keySet: c.keySet,
    timeoutMs: c.timeoutMs,
    reason: c.reason
  };
}

function normalizeAmount(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(/[,\s¥￥]/g, '')) : Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round((n + Number.EPSILON) * 100) / 100 : null;
}

function firstFinite(row, keys) {
  for (const k of keys) {
    const v = normalizeAmount(row && row[k]);
    if (v != null) return v;
  }
  return null;
}

function firstString(row, keys) {
  for (const k of keys) {
    const v = row && row[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return '';
}

function objectRows(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  return Object.keys(obj).map((k) => {
    const v = obj[k];
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.assign({ itemId: k }, v) : null;
  }).filter(Boolean);
}

/* 兼容多层包装：顶层数组、items/prices/rows/list、result/data/payload、以及 keyed-object */
function asRows(data, depth) {
  if (depth > 4 || !data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data !== 'object') return [];
  for (const key of ['items', 'prices', 'rows', 'list']) {
    const v = data[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const rows = objectRows(v);
      if (rows.length) return rows;
    }
  }
  for (const key of ['result', 'data', 'payload']) {
    if (data[key] != null) {
      const rows = asRows(data[key], depth + 1);
      if (rows.length) return rows;
    }
  }
  return [];
}

function rowToPrice(row) {
  if (!row || typeof row !== 'object') return null;
  const itemId = firstString(row, ['itemId', 'item_id', 'id', 'skuId', 'sku_id', 'resourceId', 'resource_id']);
  const officialAmount = firstFinite(row, AMOUNT_KEYS);
  if (!itemId || officialAmount == null) return null;
  const listAmount = firstFinite(row, LIST_KEYS);
  return {
    officialAmount,
    listAmount: listAmount != null && listAmount > 0 ? listAmount : null,
    sourceUrl: firstString(row, ['sourceUrl', 'source_url', 'url']).slice(0, 300),
    sourceTitle: (firstString(row, ['sourceTitle', 'source_title', 'title']) || '腾讯云算价接口').slice(0, 160),
    capturedAt: (firstString(row, ['capturedAt', 'captured_at', 'asOf', 'as_of']) || new Date().toISOString().slice(0, 10)).slice(0, 30)
  };
}

/* 需要算价 API 覆盖的行：已映射到 catalog key 且有正数量 */
export function requiredPriceItems(requirement) {
  const items = (requirement && Array.isArray(requirement.items)) ? requirement.items : [];
  const mapByItem = {};
  ((requirement && requirement.mapping) || []).forEach((m) => {
    if (m && m.itemId) mapByItem[String(m.itemId)] = m;
  });
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const itemId = String((it && it.itemId) || '');
    const key = mapByItem[itemId] && mapByItem[itemId].key;
    const qty = Number(it && it.quantity);
    if (!itemId || !key || !(qty > 0) || seen.has(itemId)) continue;
    seen.add(itemId);
    out.push({
      itemId,
      key: String(key),
      name: String((it && it.name) || '').slice(0, 80),
      spec: String((it && it.spec) || '').slice(0, 200)
    });
  }
  return out;
}

/* API 返回按 itemId 索引时，列出缺价的需求行；调用方据此返回 PRICE_API_INCOMPLETE */
export function missingPriceItems(requirement, prices) {
  const got = prices && typeof prices === 'object' ? prices : {};
  return requiredPriceItems(requirement).filter((it) => {
    const p = got[it.itemId];
    return !(p && normalizeAmount(p.officialAmount) != null);
  }).map((it) => Object.assign({}, it, { reason: '算价 API 未返回该行官方价' }));
}

export async function quoteOfficial(requirement) {
  const cfg = configurationState();
  if (!cfg.configured) {
    return { ok: false, configured: false, items: {}, reason: cfg.reason };
  }
  const items = (requirement && Array.isArray(requirement.items)) ? requirement.items : [];
  if (!items.length) return { ok: true, configured: true, items: {}, reason: '无资源行' };
  const body = {
    items: items.map((it) => ({
      itemId: it.itemId,
      key: it.key || '',
      name: it.name || '',
      spec: it.spec || '',
      quantity: it.quantity,
      unit: it.unit || '',
      billing: it.billing || 'prepay',
      region: requirement.region || '',
      term: requirement.term || 'year'
    })),
    mapping: requirement.mapping || [],
    currency: 'CNY'
  };
  let res;
  try {
    res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: 'Bearer ' + cfg.key,
        'X-API-Key': cfg.key
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(cfg.timeoutMs)
    });
  } catch (err) {
    const msg = String((err && err.message) || err).slice(0, 200);
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      configured: true,
      items: {},
      reason: (timeout ? '算价接口超时（' + cfg.timeoutMs + 'ms）：' : '算价接口请求失败：') + msg
    };
  }
  let text = '';
  try { text = await res.text(); } catch (err) {
    return { ok: false, configured: true, items: {}, status: res.status, reason: '算价接口响应读取失败：' + String((err && err.message) || err).slice(0, 200) };
  }
  if (!res.ok) {
    return { ok: false, configured: true, items: {}, status: res.status, reason: '算价接口 HTTP ' + res.status + '：' + text.slice(0, 200) };
  }
  let data;
  try { data = JSON.parse(text); } catch {
    return { ok: false, configured: true, items: {}, status: res.status, reason: '算价接口返回不是合法 JSON：' + text.slice(0, 200) };
  }
  const rows = asRows(data, 0);
  if (!rows.length) {
    return { ok: false, configured: true, items: {}, status: res.status, reason: '算价接口没有返回可识别的 items/prices 数组', raw: data };
  }
  const prices = {};
  let skipped = 0;
  for (const row of rows) {
    const price = rowToPrice(row);
    if (!price) { skipped++; continue; }
    prices[String(firstString(row, ['itemId', 'item_id', 'id', 'skuId', 'sku_id', 'resourceId', 'resource_id']))] = price;
  }
  if (!Object.keys(prices).length) {
    return {
      ok: false,
      configured: true,
      items: {},
      status: res.status,
      reason: '算价接口返回的 ' + rows.length + ' 行都没有 itemId + 可用金额',
      raw: data
    };
  }
  return { ok: true, configured: true, items: prices, skipped, status: res.status, raw: data };
}
