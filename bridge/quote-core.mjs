/* CloudDesk · AI 报价执行（服务端纯函数）
 *
 * 数据流：客户诉求文本 → 大模型按 Skill（prompts/quote.md）拆解需求并映射知识库 key
 *        → 服务端算价 API 按 itemId 返回官方价（未配置时回退知识库）
 *        → 这里逐行算钱 → 汇总成本、按目标/底线净利率反推成交价。
 *
 * 原则：
 * - 配置了算价 API 时，官网价以 officialPrices 为准，逐行标记 priceSource='api'；
 * - 未配置算价 API 时，才用知识库（kb-cvm-prices.json / kb-services.json）兜底，标记 priceSource='kb'；
 * - 两者都没有的物料一律标「待核价」，不猜价格；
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
  const m = iu.match(/^(GiB|GB|TB)\s*(\/\s*(月|日|天|年))?/i);
  if (!m) return { ok: false, reason: '按容量计价，数量单位要写 GiB/GB（原文是「' + (iu || String(item && item.quantity) || '空') + '」）' };
  let q = qty;
  const unit = m[1].toUpperCase();
  if (unit === 'TB') q = q * 1024;
  let perDay = !!(m[2] && /日|天/.test(m[2]));
  let converted = unit === 'TB';
  if (perDay && /月/.test(su)) { q = q * 30; converted = true; perDay = false; }
  const perYear = !!(m[2] && /年/.test(m[2]));
  if (perYear && /月/.test(su)) { q = q / 12; converted = true; }
  return { ok: true, qty: Math.round(q * 100) / 100, converted: converted || q !== qty, fromUnit: iu };
}

/* ---------------- 定价（返点模型） ----------------
 * 口径：官网折扣价 P（含税）→ 我能拿到的返点 R（按 P 计）→ 成本 C = P × (1 − R)
 *       报价 S = P × (1 − R + r)，r 是这一单我想赚的点（按 P 计）
 *       毛利 G = S − C = P × r；对成交价毛利率 = G / S
 *       底线 S_min = P × (1 − R + r_min)
 */

function round2(v) { return Math.round((Number(v) + Number.EPSILON) * 100) / 100; }
function round4(v) { return Math.round((Number(v) + Number.EPSILON) * 10000) / 10000; }

function num(v) {
  if (v == null || v === '') return null;
  const x = typeof v === 'string' ? Number(String(v).replace(/[,\s¥%]/g, '')) : Number(v);
  return Number.isFinite(x) ? x : null;
}

function rate(v, fallback) {
  const x = num(v);
  if (x == null) return fallback;
  return Math.min(0.99, Math.max(0, x));
}

/* 从需求文本里抽「核数 / 内存 / 存储容量」（中间件按规格计价用） */
export function parseSpec(text) {
  const t = String(text || '').replace(/,/g, ' ');
  const cpuM = t.match(/(\d{1,2})\s*(?:核|vCPU|vcpu)/i);
  let memM = t.match(/(\d{1,2})\s*核\s*(\d{1,4})\s*(?:GB|GiB|G)\b/i);
  let memGB = null;
  if (memM) memGB = Number(memM[2]);
  else {
    const m = t.match(/(?:内存|容量|缓存)\D{0,6}(\d{1,4})\s*(?:GB|GiB|G)\b/i) || t.match(/(\d{1,4})\s*(?:GB|GiB|G)\b/i);
    if (m) memGB = Number(m[1]);
  }
  const st = t.match(/(?:存储|云盘|SSD)\D{0,8}(\d{1,4})\s*(?:GB|GiB)\b/i);
  return { cpu: cpuM ? Number(cpuM[1]) : null, memGB, storageGB: st ? Number(st[1]) : 0 };
}

/* 规格表里挑最合适的一档：同内存优先、其次核数不小于需求的里最小；通用型优先 */
export function pickSpec(specs, want) {
  const list = (specs || []).slice();
  if (!list.length) return null;
  const rank = (s) => (s.type === '通用型' ? 0 : s.type === '经济型' ? 1 : 2);
  if (want.memGB) {
    const sameMem = list.filter((s) => s.memGB === want.memGB);
    if (sameMem.length) {
      const cn = want.cpu || 0;
      const enough = sameMem.filter((s) => s.cpu >= cn);
      const pool = enough.length ? enough : sameMem;
      pool.sort((a, b) => a.cpu - b.cpu || rank(a) - rank(b));
      return pool[0];
    }
    const near = list.slice().sort((a, b) => Math.abs(a.memGB - want.memGB) - Math.abs(b.memGB - want.memGB) || rank(a) - rank(b));
    return near[0];
  }
  if (want.cpu) {
    const sameCpu = list.filter((s) => s.cpu === want.cpu).sort((a, b) => rank(a) - rank(b));
    if (sameCpu.length) return sameCpu[0];
  }
  return list.slice().sort((a, b) => rank(a) - rank(b) || a.priceMonth - b.priceMonth)[0];
}

/* 阶梯累进：按 GB/月 用量落在哪几档，逐档乘单价 */
export function tieredAmount(qty, tiers) {
  let left = Number(qty) || 0, prev = 0, sum = 0;
  for (const t of tiers || []) {
    const upTo = t.upTo == null ? Infinity : Number(t.upTo);
    const span = Math.min(left, upTo - prev);
    if (span <= 0) { prev = upTo; continue; }
    sum += span * Number(t.price || 0);
    left -= span;
    prev = upTo;
    if (left <= 0) break;
  }
  return sum;
}

function serviceAnnual(sku, qty) {
  const price = num(sku.price);
  if (price == null || price < 0) return null;
  const factor = sku.period === 'month' ? 12 : 1;
  return price * qty * factor;
}


/**
 * 逐行定价（返点模型）。
 * @param {object} requirement 模型输出的拆解结果
 * @param {object} kb loadKb 结果
 * @param {object} opts { rebate, targetPoints }
 */
export function priceRequirement(requirement, kb, opts) {
  opts = opts || {};
  const rebate = rate(opts.rebate, 0.35);
  const targetPoints = rate(opts.targetPoints, 0.2);
  const officialPrices = opts.officialPrices || {};
  const term = TERM_MONTHS[requirement && requirement.term] ? requirement.term : 'year';
  const region = (requirement && requirement.region) || (kb.services && kb.services.defaultRegion) || '北京';
  const items = (requirement && Array.isArray(requirement.items)) ? requirement.items : [];
  const mapByItem = {};
  ((requirement && requirement.mapping) || []).forEach((m) => { if (m && m.itemId) mapByItem[m.itemId] = m; });
  const services = (kb.services && kb.services.items) || [];

  const lines = [];
  const unpriced = [];

  /* 算价 API 返回的官方价（按 itemId）。没有 officialAmount 的不算覆盖。 */
  function apiPrice(itemId) {
    const p = officialPrices[itemId];
    if (!p || p.officialAmount == null) return null;
    const amount = Number(p.officialAmount);
    if (!Number.isFinite(amount) || amount < 0) return null;
    return p;
  }

  function pushLine(base, key, skuName, skuSpec, officialUnit, officialAmount, unitBasis, src, extra) {
    const override = apiPrice(base.itemId);
    const hasApi = !!override;
    const official = round2(hasApi ? Number(override.officialAmount) : officialAmount);
    const qty = Number(base.qty) || 0;
    const rebateAmt = round2(official * rebate);
    const cost = round2(official - rebateAmt);
    const markup = round2(official * targetPoints);
    const our = round2(cost + markup);
    const profit = round2(our - cost);
    /* 原价口径：
       - API 价优先：API 给了 listAmount 就用它；没给就按官方价计、折扣 0，不用知识库原价去猜；
       - 回退知识库时：能拆出官网标准价（CVM 标准月价 × 周期）就按原价计，拆不出原价 = 官方价。 */
    let listUnit, listAmount;
    if (hasApi) {
      if (override.listAmount != null && Number(override.listAmount) > 0) {
        listAmount = round2(Number(override.listAmount));
        listUnit = qty > 0 ? round2(listAmount / qty) : listAmount;
      } else {
        listAmount = official;
        listUnit = qty > 0 ? round2(official / qty) : official;
      }
    } else {
      const hasList = !!(extra && Number(extra.listUnit) > 0);
      listUnit = hasList ? round2(Number(extra.listUnit)) : (qty > 0 ? round2(official / qty) : official);
      listAmount = hasList ? round2(listUnit * qty) : official;
    }
    const officialDiscount = listAmount > official + 0.005 ? round4(official / listAmount) : 0;
    const sourceUrl = hasApi ? (override.sourceUrl || '') : ((src && src.url) || '');
    const sourceTitle = hasApi ? (override.sourceTitle || '腾讯云算价接口') : ((src && src.title) || skuName);
    const sourceLocator = hasApi ? (override.sourceLocator || '腾讯云算价 API') : ((src && src.locator) || '');
    const capturedAt = hasApi
      ? (override.capturedAt || new Date().toISOString().slice(0, 10))
      : ((src && src.capturedAt) || '');
    const line = Object.assign({}, base, {
      key,
      skuName,
      skuSpec: (hasApi && override.skuSpec) ? override.skuSpec : skuSpec,
      officialUnit: hasApi && qty > 0 ? round2(official / qty) : round2(officialUnit),
      unitBasis,
      annualPerQty: qty > 0 ? round2(official / qty) : 0,
      qty,
      officialAmount: official,
      rebateAmount: rebateAmt,
      costAmount: cost,
      markupAmount: markup,
      ourAmount: our,
      customerDiscountAmount: round2(official - our),
      profitAmount: profit,
      profitPoints: targetPoints,
      marginOnDeal: our > 0 ? profit / our : 0,
      customerDiscount: official > 0 ? (official - our) / official : 0,
      sourceUrl,
      sourceTitle,
      sourceLocator,
      capturedAt,
      priceSource: hasApi ? 'api' : 'kb',
      parts: [{ itemId: base.itemId, name: base.name, spec: base.spec, qty: qty }],
      status: 'quoted'
    }, extra || {});
    /* extra 里也带 listUnit 原值，统一用四舍五入后的值，避免浮点尾数进报价单 */
    line.listUnit = listUnit;
    line.listAmount = listAmount;
    line.officialDiscount = officialDiscount;
    line.priceSource = hasApi ? 'api' : 'kb';
    /* 算价 API 可以给行附注（如系统盘已含在 CVM 报价里） */
    if (hasApi && override.note) {
      line.note = [line.note, override.note].filter(Boolean).join('；');
      line.skuSpec = [line.skuSpec, override.note].filter(Boolean).join(' · ');
    }
    lines.push(line);
  }

  /* 知识库匹配不到、但算价 API 已给出官方价时，仍按 API 价成行（API 优先，KB 只兜底） */
  function pushApiFallback(base, key, why) {
    const api = apiPrice(base.itemId);
    if (!api) return false;
    const qty = Number(base.qty) || 0;
    const unit = String(base.unit || '项');
    const termLabel = TERM_LABEL[term] || term;
    pushLine(
      Object.assign({}, base, { unit }),
      key,
      base.name || key,
      (base.spec || base.name || key),
      qty > 0 ? Number(api.officialAmount) / qty : Number(api.officialAmount),
      Number(api.officialAmount),
      '元/' + unit + '/' + termLabel,
      { url: api.sourceUrl || '', title: api.sourceTitle || '腾讯云算价接口', locator: api.sourceLocator || '腾讯云算价 API', capturedAt: api.capturedAt || '' },
      { groupKey: 'api|' + key + '|' + (base.spec || base.name || base.itemId), priceNote: why || '知识库未匹配，价格来自算价 API' }
    );
    return true;
  }

  /* 同一资源买了多次（同一机型/同一云硬盘 SKU）合并成一行，数量相加，保留原始行做明细 */
  function mergeSameResource(lines) {
    const byKey = new Map();
    const out = [];
    lines.forEach((l) => {
      /* API 行和 KB 行不合并，避免把不同价格来源混成一行 */
      const k = l.groupKey + '|' + (l.priceSource || 'kb') + (l.priceSource === 'api' ? '|' + (l.itemId || '') : '');
      const hit = byKey.get(k);
      if (!hit) { byKey.set(k, l); out.push(l); return; }
      hit.qty = round2(hit.qty + l.qty);
      /* 金额直接相加，保留算价 API 返回的总价精度（避免 10000/3*3 这类尾差） */
      hit.officialAmount = round2(Number(hit.officialAmount) + Number(l.officialAmount));
      hit.listAmount = round2((Number(hit.listAmount) || 0) + (Number(l.listAmount) || 0));
      hit.parts = hit.parts.concat(l.parts);
      hit.itemIds = (hit.itemIds || [hit.itemId]).concat(l.itemId);
      hit.note = (hit.note ? hit.note + '；' : '') + (l.note || '');
    });
    out.forEach((l) => {
      l.officialAmount = round2(Number(l.officialAmount) || 0);
      l.annualPerQty = l.qty > 0 ? round2(l.officialAmount / l.qty) : 0;
      l.rebateAmount = round2(l.officialAmount * rebate);
      l.costAmount = round2(l.officialAmount - l.rebateAmount);
      l.markupAmount = round2(l.officialAmount * targetPoints);
      l.ourAmount = round2(l.costAmount + l.markupAmount);
      l.customerDiscountAmount = round2(l.officialAmount - l.ourAmount);
      l.profitAmount = round2(l.ourAmount - l.costAmount);
      l.marginOnDeal = l.ourAmount > 0 ? l.profitAmount / l.ourAmount : 0;
      l.customerDiscount = l.officialAmount > 0 ? (l.officialAmount - l.ourAmount) / l.officialAmount : 0;
      l.listAmount = round2(Number(l.listAmount) || 0);
      l.listUnit = l.qty > 0 ? round2(l.listAmount / l.qty) : l.listAmount;
      l.officialDiscount = l.listAmount > l.officialAmount + 0.005 ? round4(l.officialAmount / l.listAmount) : 0;
      if (l.parts.length > 1) {
        l.officialUnit = l.annualPerQty;
        l.name = l.parts.map((p) => p.name).join(' / ');
        l.spec = l.parts.map((p) => (p.qty ? p.qty + ' ' + l.unit : '') + ' · ' + (p.spec || '')).join('；');
      }
    });
    return out;
  }

  const PAYG_HOURS = 730; // 按量预估：每月 730 小时（7×24）
  items.forEach((item, i) => {
    const itemId = String(item.itemId || 'L' + (i + 1));
    const payg = /按量|后付费|按小时|按流量/.test(String(item.spec || '') + ' ' + String(item.note || '') + ' ' + String(item.billing || ''));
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
    if (!key) { unpriced.push(Object.assign({}, base, { reason: map.reason || '知识库没有对应物料' })); return; }
    if (qty == null || qty <= 0) { unpriced.push(Object.assign({}, base, { key, reason: '客户未给数量，需确认后再报' })); return; }

    if (key === 'cvm') {
      const fallbackBase = payg ? Object.assign({}, base, { qty: 1, unit: '台', billing: 'payg' }) : base;
      const cpuMem = normalizeCpuMem(item.spec + ' ' + item.name);
      if (!cpuMem) {
        if (pushApiFallback(fallbackBase, key, '知识库没识别到核数/内存，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: '没识别到核数/内存，需确认机型' }));
        return;
      }
      const hit = resolveCvmRow(kb.cvm, region, cpuMem, term);
      if (!hit) {
        if (pushApiFallback(fallbackBase, key, '知识库价目表没有该地域/规格，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: '官方价目表里没有「' + region + ' · ' + cpuMem + ' · ' + (TERM_LABEL[term] || term) + '」的价格' }));
        return;
      }
      if (payg) {
        const hourly = Number(hit.row[3]) || 0;
        pushLine(Object.assign({}, base, { qty: 1, unit: '台', billing: 'payg' }), key, '腾讯云 CVM',
          hit.row[1] + ' · ' + hit.row[2] + ' · ' + hit.region.name + ' · 按量',
          hourly, hourly * PAYG_HOURS * qty * 12, '元/台/小时',
          { url: (kb.cvm && kb.cvm.sourceUrl) || '', title: '腾讯云 CVM 价格总览（按量）', locator: '价格总览 → 地域「' + hit.region.name + '」→ ' + hit.row[1] + ' → 按量 T1 ' + hourly + ' 元/小时', capturedAt: (kb.cvm && kb.cvm.capturedAt) || '' },
          { groupKey: 'cvm|' + hit.region.name + '|' + cpuMem + '|payg', cpuMem: cpuMem, note: '按量计费，按 730 小时/月 × 12 个月预估' });
        return;
      }
      pushLine(Object.assign({}, base, { qty, unit: '台' }), key, '腾讯云 CVM',
        hit.row[1] + ' · ' + hit.row[2] + ' · ' + hit.region.name + ' · ' + TERM_LABEL[term],
        hit.unit, hit.unit * qty, '元/台/' + TERM_LABEL[term],
        {
          url: (kb.cvm && kb.cvm.sourceUrl) || '',
          title: '腾讯云 CVM 价格总览（' + TERM_LABEL[term] + '）',
          locator: '价格总览 → 地域「' + hit.region.name + '」→ ' + hit.row[0] + ' → ' + hit.row[1] + ' → ' + TERM_LABEL[term],
          capturedAt: (kb.cvm && kb.cvm.capturedAt) || ''
        },
        {
          groupKey: 'cvm|' + hit.region.name + '|' + cpuMem + '|' + term,
          cpuMem: cpuMem,
          /* 原价 = 标准月价 × 合同月数；折后价 = 官方包年/包月/3年/5年价 */
          listUnit: Number(hit.row[6]) * (TERM_MONTHS[term] || 12)
        });
      return;
    }

    const sku = services.filter((s) => s.key === key)[0];
    if (!sku) {
      if (pushApiFallback(payg ? Object.assign({}, base, { qty: 1, unit: '套', billing: 'payg' }) : base, key, '知识库里没有这个物料，价格来自算价 API')) return;
      unpriced.push(Object.assign({}, base, { key, reason: '知识库里没有这个物料（key=' + key + '）' }));
      return;
    }
    if (payg) {
      if (sku.paygPrice == null) {
        if (pushApiFallback(Object.assign({}, base, { qty: 1, unit: '套', billing: 'payg' }), key, '知识库没有按量价，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: '这个物料没有按量价（只支持包年包月）' }));
        return;
      }
      pushLine(Object.assign({}, base, { qty: 1, unit: '套', billing: 'payg' }), key, sku.name,
        (sku.spec || '') + ' · 按量', sku.paygPrice, sku.paygPrice * PAYG_HOURS * 12, '元/套/小时',
        { url: sku.sourceUrl || '', title: sku.sourceTitle || sku.name, locator: (sku.paygNote || '') + '；按 730 小时/月 × 12 个月预估', capturedAt: sku.capturedAt || '' },
        { groupKey: 'svc|' + key + '|payg', note: '按量计费，按 730 小时/月 × 12 个月预估' });
      return;
    }
    let cap = { ok: true, qty: 1 };
    let annual = null, matched = null, monthly = null, basis = '元/' + (sku.unit || '');
    if (sku.pricingModel === 'tiered') {
      const cap3 = capacityQty(item, sku);
      if (!cap3.ok) {
        if (pushApiFallback(base, key, '知识库无法把数量换算成阶梯计价单位，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: cap3.reason }));
        return;
      }
      const gb = cap3.qty || 0;
      monthly = tieredAmount(gb, sku.tiers);
      annual = monthly * 12;
      matched = { memGB: gb, type: '阶梯' };
      basis = '元/阶梯累进';
      cap = { ok: true, qty: 1 };
    } else if (sku.pricingModel === 'spec-table' || sku.pricingModel === 'per-gb') {
      const want = parseSpec(item.spec + ' ' + item.name + ' ' + (item.note || ''));
      if (!want.memGB && !want.cpu) {
        if (pushApiFallback(base, key, '知识库没识别到内存/核数规格，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: '没识别到内存/核数规格，没法按规格表计价' }));
        return;
      }
      if (sku.pricingModel === 'spec-table') {
        matched = pickSpec(sku.specs, want);
        if (!matched) {
          if (pushApiFallback(base, key, '知识库规格表没有可匹配规格，价格来自算价 API')) return;
          unpriced.push(Object.assign({}, base, { key, reason: '规格表里没有可匹配的规格' }));
          return;
        }
        monthly = matched.priceMonth + (want.storageGB || 0) * (sku.storagePricePerGBMonth || 0);
        annual = monthly * 12 * (sku.yearDiscount || 1);
      } else {
        // 按容量/用量计价的 SKU：先用 capacityQty 把「日/年」统一换算成月，再乘单价
        const cap2 = /^(GB|GiB)/i.test(sku.unit || '') ? capacityQty(item, sku) : { ok: true, qty: want.memGB || 1 };
        if (!cap2.ok) {
          if (pushApiFallback(base, key, '知识库无法把数量换算成计价单位，价格来自算价 API')) return;
          unpriced.push(Object.assign({}, base, { key, reason: cap2.reason }));
          return;
        }
        const gb = cap2.qty || want.memGB || 1;
        matched = { memGB: gb };
        monthly = gb * sku.pricePerGBMonth * (sku.nodes || 1);
        annual = monthly * 12;
      }
      basis = '元/套/年';
      cap = { ok: true, qty: 1 };
    } else {
      cap = capacityQty(item, sku);
      if (!cap.ok) {
        if (pushApiFallback(base, key, '知识库无法把数量换算成计价单位，价格来自算价 API')) return;
        unpriced.push(Object.assign({}, base, { key, reason: cap.reason }));
        return;
      }
      annual = serviceAnnual(sku, cap.qty);
    }
    if (annual == null) {
      if (pushApiFallback(base, key, (sku.note || '知识库官方价缺项') + '，价格来自算价 API')) return;
      unpriced.push(Object.assign({}, base, { key, reason: (sku.note || '官方价缺项') + '，需人工核价' }));
      return;
    }
    const lineQty = (sku.pricingModel === 'spec-table' || sku.pricingModel === 'per-gb') ? 1 : cap.qty;
    const lineUnit = (sku.pricingModel === 'spec-table' || sku.pricingModel === 'per-gb') ? '套' : sku.unit;
    let skuSpecText = sku.spec || '';
    if (matched) {
      if (key === 'redis') skuSpecText = matched.memGB + 'GB 主从 · 北京 · 包年';
      else if (sku.pricingModel === 'spec-table') skuSpecText = matched.cpu + '核' + matched.memGB + 'GB ' + matched.type + '主备 · 北京 · 包年';
      else if (key === 'cls' || sku.pricingModel === 'tiered') skuSpecText = (sku.spec || '') + ' · ' + matched.memGB + 'GB/月';
      else skuSpecText = matched.memGB + 'GB · 北京 · 包年';
    }
    pushLine(Object.assign({}, base, {
      qty: lineQty,
      unit: lineUnit,
      note: (matched
        ? (matched.cpu ? matched.cpu + '核' + matched.memGB + 'GB（' + matched.type + '）' : matched.memGB + 'GB') +
          (monthly != null ? ' · 月价 ' + monthly.toFixed(2) + ' 元' : '') +
          (sku.yearDiscount && sku.yearDiscount < 1 ? ' · 年付 ' + Math.round(sku.yearDiscount * 100) / 10 + ' 折' : '')
        : (base.note || (cap.converted ? '原文 ' + qty + ' ' + (item.unit || '') : ''))).slice(0, 200)
    }), key, sku.name,
      skuSpecText,
      annual, annual, basis,
      {
        url: sku.sourceUrl || '',
        title: sku.sourceTitle || sku.name,
        locator: sku.sourceLocator || '',
        capturedAt: sku.capturedAt || (kb.services && kb.services.capturedAt) || ''
      },
      { groupKey: 'svc|' + key + '|' + (sku.unit || ''), priceNote: sku.priceNote || '' });
  });

  const merged = mergeSameResource(lines);

  const totals = {
    officialAmount: round2(merged.reduce((a, l) => a + l.officialAmount, 0)),
    costAmount: round2(merged.reduce((a, l) => a + l.costAmount, 0)),
    ourAmount: round2(merged.reduce((a, l) => a + l.ourAmount, 0)),
    profitAmount: round2(merged.reduce((a, l) => a + l.profitAmount, 0)),
    rebateAmount: round2(merged.reduce((a, l) => a + l.rebateAmount, 0)),
    customerDiscountAmount: round2(merged.reduce((a, l) => a + l.customerDiscountAmount, 0)),
    listAmount: round2(merged.reduce((a, l) => a + (Number(l.listAmount) || 0), 0)),
    lines: merged.length,
    mergedFrom: lines.length,
    unpriced: unpriced.length
  };
  totals.marginOnDeal = totals.ourAmount > 0 ? totals.profitAmount / totals.ourAmount : 0;
  totals.customerDiscount = totals.officialAmount > 0 ? (totals.officialAmount - totals.ourAmount) / totals.officialAmount : 0;
  totals.officialDiscount = totals.listAmount > totals.officialAmount + 0.005 ? round4(totals.officialAmount / totals.listAmount) : 0;
  return { region, term, rebate, targetPoints, lines: merged, unpriced, totals };
}

/**
 * 汇总方案：标准价（官网）/ 本单报价 / 底线价（r_min）。
 */
export function planPricing(totals, opts) {
  opts = opts || {};
  const rebate = rate(opts.rebate, 0.35);
  const targetPoints = rate(opts.targetPoints, 0.2);
  const minPoints = rate(opts.minPoints, 0.1);
  const official = Number(totals && totals.officialAmount) || 0;
  const cost = Number(totals && totals.costAmount) || 0;
  const our = Number(totals && totals.ourAmount) || 0;
  const profit = Number(totals && totals.profitAmount) || 0;
  const floorPrice = round2(official * (1 - rebate + minPoints));
  const targetPrice = round2(official * (1 - rebate + targetPoints));
  const warnings = [];
  if (!(official > 0)) warnings.push('已核价金额为 0，算不出官网价与本单报价');
  if (targetPoints > rebate + 1e-9) warnings.push('目标赚点（' + Math.round(targetPoints * 100) + '%）高于可拿返点（' + Math.round(rebate * 100) + '%），卖到官网价也只有 ' + Math.round(rebate * 100) + '% 毛利');
  if (our < floorPrice - 0.005) warnings.push('本单报价低于底线价 ¥' + Math.round(floorPrice).toLocaleString('zh-CN') + '，需要 G1 审批');
  if (minPoints > rebate + 1e-9) warnings.push('底线赚点（' + Math.round(minPoints * 100) + '%）高于可拿返点，无解');
  const tiers = [];
  if (official > 0) {
    tiers.push({ key: 'standard', name: '官网价', discount: 1, dealAmount: official, netProfit: round2(official - cost), netMargin: official > 0 ? (official - cost) / official : 0, requiresG1: false });
    if (Math.abs(our - official) > 0.5) {
      tiers.push({ key: 'recommended', name: '本单报价', discount: official > 0 ? our / official : 1, dealAmount: our, netProfit: profit, netMargin: our > 0 ? profit / our : 0, requiresG1: false });
    }
    tiers.push({ key: 'floor', name: '底线价', discount: official > 0 ? floorPrice / official : 1, dealAmount: floorPrice, netProfit: round2(floorPrice - cost), netMargin: floorPrice > 0 ? (floorPrice - cost) / floorPrice : 0, requiresG1: true });
  }
  return {
    rebate, targetPoints, minPoints,
    officialAmount: official, costAmount: cost, ourAmount: our, profitAmount: profit,
    marginOnDeal: our > 0 ? profit / our : 0,
    customerDiscount: official > 0 ? (official - our) / official : 0,
    targetPrice, floorPrice, tiers, warnings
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
  /* 口径归一：客户写「SSD 云盘/云硬盘」但没点名高性能/增强/极速时，按通用型 SSD（0.5 元/GiB/月）报价。
     这是复核单采用的档位；真正的 SSD 云硬盘（1 元）必须显式写「高性能/增强/极速/SSD 云硬盘」才保留。 */
  items.forEach((it) => {
    const m = mapping.find((x) => x.itemId === it.itemId);
    if (!m || m.key !== 'cbs-ssd') return;
    const text = `${it.name} ${it.spec} ${it.note}`;
    if (/SSD/i.test(text) && !/(高性能|增强型|极速型|IOPS)/.test(text)) {
      m.key = 'cbs-general-ssd';
      m.reason = (m.reason ? m.reason + '；' : '') + '未点名高性能/增强/极速，按通用型 SSD 计价';
    }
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
