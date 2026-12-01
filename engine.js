/* CloudDesk · 报价引擎
 * 纯函数，无 DOM 依赖。浏览器挂到 window.CloudDeskEngine，Node 里可 require 做单测。
 *
 * 口径（与云渠道实际结算一致）：
 *   成交价（含税） = 标价 × 折扣
 *   不含税收入     = 成交价 ÷ (1 + 增值税率)
 *   不含税成本     = 厂商成本 ÷ (1 + 增值税率)
 *   厂商返佣       = 成本 × 返佣率（按成本含税计，现金返还）
 *   资金占用成本   = 成交价 × (1 − 预付比例) × 年化资金成本 × 账期 ÷ 365
 *   净收入         = 不含税收入 − 不含税成本 + 返佣 − 资金占用成本 − 交付成本
 *   净利率         = 净收入 ÷ 不含税收入
 *
 *   最低成交价（含税）由目标净利率反推：
 *     A × [(1 − m)/(1 + t) − (1 − q) × k × n/365] = C/(1+t) − C×r + D
 *   A 成交价，m 目标净利率，t 税率，q 预付比例，k 年化资金成本，n 账期，C 成本，r 返佣率，D 交付成本
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CloudDeskEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var EPS = 0.005;
  var DAY_MS = 86400000;

  function n(v, fallback) {
    var x = typeof v === 'string' ? Number(v.replace(/[,\s¥%]/g, '')) : Number(v);
    return Number.isFinite(x) ? x : (fallback || 0);
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round2(v) { return Math.round((v + Number.EPSILON) * 100) / 100; }
  function round4(v) { return Math.round((v + Number.EPSILON) * 10000) / 10000; }

  function defaults(overrides) {
    var d = {
      vatRate: 0.06,
      rebateRate: 0.05,
      prepayRatio: 0.3,
      paymentDays: 60,
      capitalRate: 0.08,
      deliveryCost: 0,
      targetMargin: 0.15,
      minMargin: 0.12
    };
    if (overrides) for (var k in overrides) if (Object.prototype.hasOwnProperty.call(overrides, k) && overrides[k] != null) d[k] = overrides[k];
    return d;
  }

  function normalize(input) {
    input = input || {};
    var dft = defaults(input);
    return {
      listAmount: Math.max(0, n(input.listAmount)),
      unitCost: Math.max(0, n(input.unitCost)),
      discount: clamp(n(input.discount, 1), 0, 1.5),
      vatRate: clamp(n(dft.vatRate), 0, 0.5),
      rebateRate: clamp(n(dft.rebateRate), 0, 1),
      prepayRatio: clamp(n(dft.prepayRatio), 0, 1),
      paymentDays: clamp(n(dft.paymentDays), 0, 365),
      capitalRate: clamp(n(dft.capitalRate), 0, 1),
      deliveryCost: Math.max(0, n(dft.deliveryCost)),
      targetMargin: clamp(n(dft.targetMargin), -1, 0.9),
      minMargin: clamp(n(dft.minMargin), -1, 0.9)
    };
  }

  function calcQuote(rawInput) {
    var i = normalize(rawInput);
    var dealAmount = i.listAmount * i.discount;
    var revenueExTax = dealAmount / (1 + i.vatRate);
    var costExTax = i.unitCost / (1 + i.vatRate);
    var rebate = i.unitCost * i.rebateRate;
    var capitalCost = dealAmount * (1 - i.prepayRatio) * i.capitalRate * (i.paymentDays / 365);
    var netProfit = revenueExTax - costExTax + rebate - capitalCost - i.deliveryCost;
    var netMargin = revenueExTax > 0 ? netProfit / revenueExTax : 0;

    // 底价反推
    var denom = (1 - i.targetMargin) / (1 + i.vatRate) - (1 - i.prepayRatio) * i.capitalRate * (i.paymentDays / 365);
    var numerator = costExTax - rebate + i.deliveryCost;
    var floorAmount = null;
    var floorError = '';
    if (i.listAmount <= 0) {
      floorError = '请先填写标价';
    } else if (denom <= 0) {
      floorError = '目标净利率过高：现有账期和资金成本下，任何成交价都达不到该净利率';
    } else {
      floorAmount = numerator / denom;
      if (floorAmount < 0) floorAmount = 0;
    }
    var floorDiscount = floorAmount != null && i.listAmount > 0 ? floorAmount / i.listAmount : null;
    var feasible = floorAmount != null && floorAmount <= i.listAmount + EPS;
    var belowFloor = floorAmount != null && dealAmount < floorAmount - EPS;
    var gapToFloor = floorAmount != null ? dealAmount - floorAmount : null;
    var marginAtList = null;
    if (i.listAmount > 0 && floorAmount != null) {
      var listRevenue = i.listAmount / (1 + i.vatRate);
      var listCapital = i.listAmount * (1 - i.prepayRatio) * i.capitalRate * (i.paymentDays / 365);
      marginAtList = (listRevenue - costExTax + rebate - listCapital - i.deliveryCost) / listRevenue;
    }

    var prepayAmount = dealAmount * i.prepayRatio;
    var tailAmount = dealAmount - prepayAmount;

    return {
      // 输入（归一化后）
      listAmount: i.listAmount,
      unitCost: i.unitCost,
      discount: i.discount,
      vatRate: i.vatRate,
      rebateRate: i.rebateRate,
      prepayRatio: i.prepayRatio,
      paymentDays: i.paymentDays,
      capitalRate: i.capitalRate,
      deliveryCost: i.deliveryCost,
      targetMargin: i.targetMargin,
      minMargin: i.minMargin,
      // 结果
      dealAmount: dealAmount,
      revenueExTax: revenueExTax,
      costExTax: costExTax,
      rebate: rebate,
      capitalCost: capitalCost,
      netProfit: netProfit,
      netMargin: netMargin,
      marginAtList: marginAtList,
      floorAmount: floorAmount,
      floorDiscount: floorDiscount,
      floorError: floorError,
      feasible: feasible,
      belowFloor: belowFloor,
      gapToFloor: gapToFloor,
      prepayAmount: prepayAmount,
      tailAmount: tailAmount,
      paymentPlan: [
        { label: '预付款 ' + Math.round(i.prepayRatio * 100) + '%', ratio: i.prepayRatio, amount: prepayAmount, due: '合同签署后 5 个工作日内' },
        { label: '尾款 ' + Math.round((1 - i.prepayRatio) * 100) + '%', ratio: 1 - i.prepayRatio, amount: tailAmount, due: i.paymentDays > 0 ? '验收后 ' + i.paymentDays + ' 天内' : '验收后立即' }
      ],
      targetProfit: revenueExTax * i.targetMargin
    };
  }

  /** 三档报价：标准价 / 推荐价 / 底线价 */
  function computeTiers(rawInput, opts) {
    opts = opts || {};
    var i = normalize(rawInput);
    var base = calcQuote(i);
    if (!(i.listAmount > 0)) return [];
    if (base.floorAmount == null) return [];
    var floorDiscount = base.floorDiscount;
    if (!Number.isFinite(floorDiscount)) return [];
    var recDiscount = floorDiscount + (1 - floorDiscount) * 0.45;
    recDiscount = clamp(recDiscount, floorDiscount, 1);
    var defs = [
      { key: 'standard', name: '标准价', desc: '标价成交，适合新客首单', discount: 1 },
      { key: 'recommended', name: '推荐价', desc: '留出谈判空间，守住目标净利', discount: recDiscount },
      { key: 'floor', name: '底线价', desc: '低于此价必须 G1 审批', discount: floorDiscount }
    ];
    return defs.map(function (d) {
      var r = calcQuote(Object.assign({}, i, { discount: d.discount }));
      return {
        key: d.key,
        name: d.name,
        desc: d.desc,
        discount: d.discount,
        dealAmount: r.dealAmount,
        netProfit: r.netProfit,
        netMargin: r.netMargin,
        belowFloor: r.belowFloor,
        requiresG1: r.belowFloor || r.netMargin < i.minMargin - 1e-9
      };
    });
  }

  /** 客户版报价单的三档：成交价与标价相同时，标准档和推荐档会同一价格，
   *  客户版只保留标准档（推荐 = 标准档），避免一张单出现两行同价、服务却更少的方案。
   *  primary 标出这单实际推荐哪一档。 */
  function docTiers(q) {
    var tiers = (q && q.tiers && q.tiers.length ? q.tiers : computeTiers(q && q.params)) || [];
    tiers = tiers.map(function (t) { return Object.assign({}, t); });
    var std = null, rec = null;
    tiers.forEach(function (t) { if (t.key === 'standard') std = t; if (t.key === 'recommended') rec = t; });
    if (std && rec && Math.abs(Number(std.dealAmount) - Number(rec.dealAmount)) < 1) {
      tiers = tiers.filter(function (t) { return t.key !== 'recommended'; });
      std.primary = true;
    } else if (rec) {
      rec.primary = true;
    } else if (std) {
      // 没有推荐档（推荐价被标价封顶）时，标准档就是本次推荐
      std.primary = true;
    } else if (tiers.length) {
      tiers[Math.min(1, tiers.length - 1)].primary = true;
    }
    return tiers;
  }

  /** 是否必须走 G1 审批；返回原因数组 */
  function gateReasons(result, settings) {
    var reasons = [];
    var minMargin = settings && Number.isFinite(Number(settings.minMargin)) ? Number(settings.minMargin) : 0.12;
    if (!result) return reasons;
    if (result.floorAmount == null) reasons.push('无法反推底价：' + (result.floorError || '参数不完整'));
    else if (result.dealAmount < result.floorAmount - EPS) {
      reasons.push('成交价低于最低成交价 ¥' + Math.round(result.floorAmount - result.dealAmount).toLocaleString('zh-CN'));
    }
    if (result.netMargin < minMargin - 1e-9) {
      reasons.push('净利率 ' + (result.netMargin * 100).toFixed(1) + '% 低于公司红线 ' + (minMargin * 100).toFixed(0) + '%');
    }
    return reasons;
  }

  function quoteStatus(q, today) {
    if (!q) return 'draft';
    if (q.status === 'draft') return 'draft';
    if (q.status === 'rejected') return 'rejected';
    if (q.status === 'pending') return 'pending';
    if (q.status === 'locked') {
      if (q.validUntil && today && q.validUntil < today) return 'expired';
      return 'locked';
    }
    return q.status || 'draft';
  }

  function todayISO(d) {
    var x = d ? new Date(d) : new Date();
    if (Number.isNaN(x.getTime())) x = new Date();
    var y = x.getFullYear(), m = String(x.getMonth() + 1).padStart(2, '0'), day = String(x.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }
  function parseISO(s) {
    if (!s) return null;
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function addDays(iso, days) {
    var d = parseISO(iso) || new Date();
    d.setDate(d.getDate() + Number(days || 0));
    return todayISO(d);
  }
  function daysBetween(fromISO, toISO) {
    var a = parseISO(fromISO), b = parseISO(toISO);
    if (!a || !b) return 0;
    var utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((utcB - utcA) / DAY_MS);
  }

  function renewalInfo(expiryISO, today) {
    var daysLeft = daysBetween(today || todayISO(), expiryISO);
    var bucket, label;
    if (daysLeft < 0) { bucket = 'expired'; label = '已过期 ' + Math.abs(daysLeft) + ' 天'; }
    else if (daysLeft <= 7) { bucket = 'd7'; label = daysLeft + ' 天后到期'; }
    else if (daysLeft <= 30) { bucket = 'd30'; label = daysLeft + ' 天后到期'; }
    else if (daysLeft <= 60) { bucket = 'd60'; label = daysLeft + ' 天后到期'; }
    else if (daysLeft <= 90) { bucket = 'd90'; label = daysLeft + ' 天后到期'; }
    else { bucket = 'later'; label = daysLeft + ' 天后到期'; }
    return { daysLeft: daysLeft, bucket: bucket, label: label };
  }

  function shortHash(str) {
    var h = 2166136261;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ('00000000' + (h >>> 0).toString(16)).slice(-8);
  }

  return {
    EPS: EPS,
    n: n,
    clamp: clamp,
    round2: round2,
    round4: round4,
    defaults: defaults,
    normalize: normalize,
    calcQuote: calcQuote,
    computeTiers: computeTiers,
    docTiers: docTiers,
    gateReasons: gateReasons,
    quoteStatus: quoteStatus,
    todayISO: todayISO,
    addDays: addDays,
    daysBetween: daysBetween,
    renewalInfo: renewalInfo,
    shortHash: shortHash
  };
});
