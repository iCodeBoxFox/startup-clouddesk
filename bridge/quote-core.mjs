/* CloudDesk · AI 报价执行（服务端纯函数）
 *
 * 数据流：客户诉求文本 → 大模型按 Skill（prompts/quote.md）拆解需求并映射知识库 key
 *        → 这里把每一行按知识库价格算钱 → 汇总成本、按目标/底线净利率反推成交价。
 *
 * 原则：
 * - 价格只来自知识库（kb-cvm-prices.json / kb-services.json），模型不参与算钱；
 * - 知识库没有的物料一律标「待核价」，不猜价格；
 * - 净利率口径与 engine.js 保持一致（tests/quote-agent.test.js 交叉校验）。
 */
import fs from 'node:fs';
import path from 'node:path';

export const TERM_MONTHS = { month: 1, year: 12, y3: 36, y5: 60 };
export const TERM_LABEL = { month: '包月', year: '包年', y3: '3 年', y5: '5 年' };
const CVM_TERM_IDX = { month: 7, year: 8, y3: 9, y5: 10 };
const CVM_FAMILY_PREF = ['标准型SA9', '标准型S9', '标准型SA5', '标准型S5'];

export const DEFAULT_PRICING = {
  vatRate: 0.06,
  rebateRate: 0.05,
  prepayRatio: 0.3,
  paymentDays: 60,
  capitalRate: 0.08,
  deliveryCost: 0
};

/* ---------------- 知识库 ---------------- */

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

export function loadKb(dirs) {
  const roots = (dirs || []).filter(Boolean);
  let cvm = null, services = null, cvmPath = '', servicesPath = '';
  for (const dir of roots) {
    if (!cvm) {
      const f = path.join(dir, 'kb-cvm-prices.json');
      if (fs.existsSync(f)) { const d = readJson(f); if (d && Array.isArray(d.regions)) { cvm = d; cvmPath = f; } }
    }
    if (!services) {
      const f = path.join(dir, 'kb-services.json');
      if (fs.existsSync(f)) { const d = readJson(f); if (d && Array.isArray(d.items)) { services = d; servicesPath = f; } }
    }
  }
  return {
    cvm,
    services: services || { capturedAt: '', items: [] },
    cvmPath,
    servicesPath,
    capturedAt: (services && services.capturedAt) || (cvm && cvm.capturedAt) || '',
    issues: [
      cvm ? '' : '缺 kb-cvm-prices.json，CVM 行无法报价',
      services && services.items && services.items.length ? '' : '缺 kb-services.json，非 CVM 行无法报价'
    ].filter(Boolean)
  };
}

/* 给大模型看的物料清单：只给 key/名称/规格/单位/计价说明，不给价格（模型不参与算钱） */
export function buildCatalog(kb) {
  const out = [{ key: 'cvm', name: '云服务器 CVM', spec: '按核数/内存匹配官方机型价', unit: '台', priceNote: '按机型 + 地域 + 周期计价，系统匹配' }];
  ((kb.services && kb.services.items) || []).forEach((it) => {
    out.push({
      key: it.key,
      name: it.name,
      spec: it.spec || '',
      unit: it.unit || '',
      priceNote: it.priceNote || (it.price == null ? '暂无官方价，需人工核价' : '按知识库单价计价')
    });
  });
  return out;
}

/* ---------------- 规格解析 ---------------- */

export function normalizeCpuMem(text) {
  const m = String(text || '').match(/(\d{1,3})\s*(?:核|vCPU|vcpu|CPU|C)\s*(?:[、,，/／|｜]\s*|\s*)(?:内存\s*)?(\d{1,4})\s*(?:GiB|GB|G)\b/i);
  if (!m) return null;
  return Number(m[1]) + '核' + Number(m[2]) + 'GB';
}

function cleanRegionName(n) { return String(n || '').replace('（惠）', ''); }

export function resolveCvmRegion(cvm, region) {
  if (!cvm || !Array.isArray(cvm.regions) || !cvm.regions.length) return null;
  const want = cleanRegionName(region || '北京');
  const exact = cvm.regions.filter((r) => cleanRegionName(r.name) === want)[0];
  if (exact) return exact;
  const loose = cvm.regions.filter((r) => cleanRegionName(r.name).indexOf(want) >= 0 || want.indexOf(cleanRegionName(r.name)) >= 0)[0];
  if (loose) return loose;
  return cvm.regions.filter((r) => r.name === '广州')[0] || cvm.regions[0];
}

export function resolveCvmRow(cvm, regionName, cpuMem, term) {
  const region = resolveCvmRegion(cvm, regionName);
  if (!region) return null;
  const idx = CVM_TERM_IDX[term];
  if (!idx) return null;
  const rows = (region.rows || []).filter((r) => r[2] === cpuMem && Number(r[idx]) > 0);
  if (!rows.length) return null;
  rows.sort((a, b) => {
    const ai = CVM_FAMILY_PREF.indexOf(a[0]); const bi = CVM_FAMILY_PREF.indexOf(b[0]);
    return (ai < 0 ? 9 : ai) - (bi < 0 ? 9 : bi);
  });
  const row = rows[0];
  return { region, row, unit: Number(row[idx]) };
}


/* 按容量/用量计价的物料：把数量换算到 SKU 的计价单位；单位对不上就拒绝定价，不静默按 1 个算 */
export function capacityQty(item, sku) {
  const qty = num(item && item.quantity);
  const iu = String((item && item.unit) || '');
  const su = String((sku && sku.unit) || '');
  const skuIsCapacity = /^(GB|GiB|TB)/i.test(su);
  if (!skuIsCapacity) return { ok: true, qty, converted: false };
  const m = iu.match(/^(GiB|GB|TB)\s*(\/\s*(月|日|天))?/i);
  if (!m) return { ok: false, reason: '按容量计价，数量单位要写 GiB/GB（原文是「' + (iu || String(item && item.quantity) || '空') + '」）' };
  let q = qty;
  const unit = m[1].toUpperCase();
  if (unit === 'TB') q = q * 1024;
  let perDay = !!(m[2] && /日|天/.test(m[2]));
  let converted = unit === 'TB';
  if (perDay && /月/.test(su)) { q = q * 30; converted = true; perDay = false; }
  return { ok: true, qty: Math.round(q * 100) / 100, converted: converted || q !== qty, fromUnit: iu };
}

/* ---------------- 定价 ---------------- */

function num(v) {
  if (v == null || v === '') return null;
  const x = typeof v === 'string' ? Number(String(v).replace(/[,\s¥%]/g, '')) : Number(v);
  return Number.isFinite(x) ? x : null;
}

function serviceAnnual(sku, qty) {
  const price = num(sku.price);
  if (price == null || price < 0) return null;
  const factor = sku.period === 'month' ? 12 : 1;
  return price * qty * factor;
}

/**
 * 把拆解结果逐行定价。
 * @param {object} requirement 模型输出的 JSON（items/mapping/region/term）
 * @param {object} kb loadKb 结果
 * @param {object} opts { purchaseRatio, targetMargin, minMargin }
 */
export function priceRequirement(requirement, kb, opts) {
  opts = opts || {};
  const purchaseDefault = num(opts.purchaseRatio);
  const purchase = purchaseDefault != null && purchaseDefault > 0 ? purchaseDefault : 0.85;
  const term = TERM_MONTHS[requirement && requirement.term] ? requirement.term : 'year';
  const region = (requirement && requirement.region) || (kb.services && kb.services.defaultRegion) || '北京';
  const items = (requirement && Array.isArray(requirement.items)) ? requirement.items : [];
  const mapByItem = {};
  ((requirement && requirement.mapping) || []).forEach((m) => { if (m && m.itemId) mapByItem[m.itemId] = m; });
  const services = (kb.services && kb.services.items) || [];

  const lines = [];
  const unpriced = [];

  items.forEach((item, i) => {
    const itemId = String(item.itemId || 'L' + (i + 1));
    const qty = num(item.quantity);
    const map = mapByItem[itemId] || {};
    const key = map.key ? String(map.key) : '';
    const base = {
      itemId,
      name: String(item.name || '').slice(0, 80),
      spec: String(item.spec || '').slice(0, 200),
      qty: qty,
      unit: String(item.unit || '').slice(0, 20),
      note: String(item.note || '').slice(0, 200)
    };
    if (!key) {
      unpriced.push(Object.assign({}, base, { reason: map.reason || '知识库没有对应物料' }));
      return;
    }
    if (qty == null || qty <= 0) {
      unpriced.push(Object.assign({}, base, { key, reason: '客户未给数量，需确认后再报' }));
      return;
    }
    if (key === 'cvm') {
      const cpuMem = normalizeCpuMem(item.spec + ' ' + item.name);
      if (!cpuMem) {
        unpriced.push(Object.assign({}, base, { key, reason: '没识别到核数/内存，需确认机型' }));
        return;
      }
      const hit = resolveCvmRow(kb.cvm, region, cpuMem, term);
      if (!hit) {
        unpriced.push(Object.assign({}, base, { key, reason: '官方价目表里没有「' + region + ' · ' + cpuMem + ' · ' + (TERM_LABEL[term] || term) + '」的价格' }));
        return;
      }
      const listAmount = Math.round(hit.unit * qty * 100) / 100;
      lines.push(Object.assign({}, base, {
        key,
        skuName: '腾讯云 CVM',
        skuSpec: hit.row[1] + ' · ' + hit.row[2] + ' · ' + hit.region.name + ' · ' + TERM_LABEL[term],
        unit: '台',
        listUnit: hit.unit,
        listAmount,
        costAmount: Math.round(listAmount * purchase * 100) / 100,
        purchase,
        source: '腾讯云 CVM 官方价目快照',
        capturedAt: (kb.cvm && kb.cvm.capturedAt) || '',
        status: 'quoted'
      }));
      return;
    }
    const sku = services.filter((s) => s.key === key)[0];
    if (!sku) {
      unpriced.push(Object.assign({}, base, { key, reason: '知识库里没有这个物料（key=' + key + '）' }));
      return;
    }
    const cap = capacityQty(item, sku);
    if (!cap.ok) {
      unpriced.push(Object.assign({}, base, { key, reason: cap.reason }));
      return;
    }
    const billedQty = cap.qty;
    const annual = serviceAnnual(sku, billedQty);
    if (annual == null) {
      unpriced.push(Object.assign({}, base, { key, reason: (sku.note || '官方价缺项') + '，需人工核价' }));
      return;
    }
    const skuPurchase = num(sku.purchase) != null ? num(sku.purchase) : purchase;
    const listAmount = Math.round(annual * 100) / 100;
    lines.push(Object.assign({}, base, {
      key,
      qty: billedQty,
      unit: sku.unit,
      note: (base.note || (cap.converted ? '原文 ' + qty + ' ' + (item.unit || '') : '')).slice(0, 200),
      skuName: sku.name,
      skuSpec: sku.spec || '',
      listUnit: sku.price,
      listAmount,
      costAmount: Math.round(listAmount * skuPurchase * 100) / 100,
      purchase: skuPurchase,
      source: sku.sourceUrl || '',
      capturedAt: sku.capturedAt || (kb.services && kb.services.capturedAt) || '',
      status: 'quoted'
    }));
  });

  const totals = {
    listAmount: Math.round(lines.reduce((a, l) => a + l.listAmount, 0) * 100) / 100,
    costAmount: Math.round(lines.reduce((a, l) => a + l.costAmount, 0) * 100) / 100,
    lines: lines.length,
    unpriced: unpriced.length
  };
  return { region, term, lines, unpriced, totals };
}

/* ---------------- 利润率口径（与 engine.js 交叉校验） ---------------- */

export function marginAt(dealAmount, costAmount, pricing) {
  const p = Object.assign({}, DEFAULT_PRICING, pricing || {});
  const revenue = dealAmount / (1 + p.vatRate);
  if (!(revenue > 0)) return 0;
  const net = revenue - costAmount / (1 + p.vatRate) + costAmount * p.rebateRate
    - dealAmount * (1 - p.prepayRatio) * p.capitalRate * (p.paymentDays / 365)
    - (p.deliveryCost || 0);
  return net / revenue;
}

/** 在「按官方标价成交」的前提下，净利率做到 margin 允许的最高成本（用来反推进货折扣上限） */
export function costAtMarginAtList(margin, listAmount, pricing) {
  const p = Object.assign({}, DEFAULT_PRICING, pricing || {});
  const b = p.rebateRate - 1 / (1 + p.vatRate);
  if (!(b < 0)) return null;
  const a = (margin - 1) / (1 + p.vatRate) + (1 - p.prepayRatio) * p.capitalRate * (p.paymentDays / 365);
  return Math.max(0, listAmount * a / b);
}

export function priceAtMargin(costAmount, margin, pricing) {
  const p = Object.assign({}, DEFAULT_PRICING, pricing || {});
  const denom = (1 - margin) / (1 + p.vatRate) - (1 - p.prepayRatio) * p.capitalRate * (p.paymentDays / 365);
  if (denom <= 0) return null;
  const numr = costAmount / (1 + p.vatRate) - costAmount * p.rebateRate + (p.deliveryCost || 0);
  return Math.max(0, numr / denom);
}

/**
 * 汇总定价：标价能做多少净利率、目标净利率要卖多少钱、底线净利率的地板价。
 * 目标价高于标价时如实告警，不假装做到。
 */
export function planPricing(totals, opts) {
  opts = opts || {};
  const pricing = Object.assign({}, DEFAULT_PRICING, opts.pricing || {});
  const list = Number(totals && totals.listAmount) || 0;
  const cost = Number(totals && totals.costAmount) || 0;
  const targetMargin = Number(opts.targetMargin != null ? opts.targetMargin : 0.3);
  const minMargin = Number(opts.minMargin != null ? opts.minMargin : 0.1);
  const marginAtList = list > 0 ? marginAt(list, cost, pricing) : 0;
  const targetPrice = priceAtMargin(cost, targetMargin, pricing);
  const floorPrice = priceAtMargin(cost, minMargin, pricing);
  const recommendation = targetPrice != null ? Math.min(targetPrice, list) : list;
  const warnings = [];
  if (!(list > 0)) warnings.push('已核价金额为 0，无法按目标净利率反推成交价');
  if (targetPrice != null && targetPrice > list + 0.005) {
    const maxCost = costAtMarginAtList(targetMargin, list, pricing);
    const maxPurchase = maxCost != null && list > 0 ? maxCost / list : null;
    warnings.push('按渠道进货 ' + Math.round((list > 0 ? cost / list : 0) * 100) + '%、官方标价 ¥' + Math.round(list).toLocaleString('zh-CN') +
      '，净利率最高 ' + (marginAtList * 100).toFixed(1) + '%，到不了目标的 ' + (targetMargin * 100).toFixed(0) +
      '%；要拿到目标净利率，成交价需 ¥' + Math.round(targetPrice).toLocaleString('zh-CN') + '（高于官方价）' +
      (maxPurchase != null ? '，或把进货折扣谈到 ' + Math.round(maxPurchase * 100) + '% 以下' : '') + '。');
  }
  if (floorPrice != null && list > 0 && floorPrice > list + 0.005) {
    warnings.push('底线净利率 ' + (minMargin * 100).toFixed(0) + '% 对应的成交价也高于官方标价，需要靠服务费或更低进货折扣');
  }
  const tiers = [];
  tiers.push({ key: 'standard', name: '标准价', discount: 1, dealAmount: list, netProfit: list ? marginAt(list, cost, pricing) * (list / (1 + pricing.vatRate)) : 0, netMargin: marginAtList, requiresG1: false });
  if (recommendation != null && Math.abs(recommendation - list) > 0.5) {
    tiers.push({ key: 'recommended', name: '推荐价', discount: list ? recommendation / list : 1, dealAmount: recommendation, netMargin: marginAt(recommendation, cost, pricing), netProfit: marginAt(recommendation, cost, pricing) * (recommendation / (1 + pricing.vatRate)), requiresG1: false });
  }
  if (floorPrice != null) {
    tiers.push({ key: 'floor', name: '底线价', discount: list ? floorPrice / list : 1, dealAmount: floorPrice, netMargin: marginAt(floorPrice, cost, pricing), netProfit: marginAt(floorPrice, cost, pricing) * (floorPrice / (1 + pricing.vatRate)), requiresG1: true });
  }
  return {
    listAmount: list,
    costAmount: cost,
    purchaseRatio: list > 0 ? cost / list : 0,
    targetMargin, minMargin,
    marginAtList,
    targetPrice,
    floorPrice,
    recommendation,
    tiers,
    warnings
  };
}

/* ---------------- 模型输出校验 ---------------- */

export function normalizeDecomposition(raw, catalog) {
  if (!raw || typeof raw !== 'object') throw new Error('模型没有返回 JSON 对象');
  if (raw.error) {
    const e = new Error(String(raw.error));
    e.code = String(raw.error);
    throw e;
  }
  const keys = new Set(['cvm'].concat((catalog || []).map((c) => c.key)));
  const items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 60).map((it, i) => ({
    itemId: String((it && it.itemId) || 'L' + (i + 1)).slice(0, 12),
    name: String((it && it.name) || '').slice(0, 80),
    spec: String((it && it.spec) || '').slice(0, 200),
    quantity: it && it.quantity != null && it.quantity !== '' && Number.isFinite(Number(it.quantity)) && Number(it.quantity) >= 0 ? Number(it.quantity) : null,
    unit: String((it && it.unit) || '').slice(0, 20),
    term: ['month', 'year'].includes(it && it.term) ? it.term : (raw.term === 'month' ? 'month' : 'year'),
    note: String((it && it.note) || '').slice(0, 200)
  }));
  const mapping = (Array.isArray(raw.mapping) ? raw.mapping : []).map((m) => ({
    itemId: String((m && m.itemId) || '').slice(0, 12),
    key: m && m.key && keys.has(String(m.key)) ? String(m.key) : null,
    reason: String((m && m.reason) || '').slice(0, 120)
  }));
  const mappedIds = new Set(mapping.map((m) => m.itemId));
  items.forEach((it) => {
    if (!mappedIds.has(it.itemId)) mapping.push({ itemId: it.itemId, key: null, reason: '模型没有给出映射' });
  });
  return {
    customer: raw.customer ? String(raw.customer).slice(0, 80) : '',
    region: String(raw.region || '').slice(0, 30),
    term: ['month', 'year', 'y3', 'y5'].includes(raw.term) ? raw.term : 'year',
    currency: 'CNY',
    items,
    mapping,
    questions: (Array.isArray(raw.questions) ? raw.questions : []).slice(0, 8).map((q) => String(q).slice(0, 200)),
    assumptions: (Array.isArray(raw.assumptions) ? raw.assumptions : []).slice(0, 8).map((a) => String(a).slice(0, 200))
  };
}
