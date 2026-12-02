/* CloudDesk · 本机数据仓库（localStorage） */
(function (root) {
  'use strict';
  var E = root.CloudDeskEngine;
  var KEY = 'clouddesk.state.v1';
  var DEMO_CUSTOMER_IDS = { c1: 1, c2: 1, c3: 1, c4: 1, c5: 1, c6: 1, c7: 1, c8: 1, c9: 1, c10: 1 };
  var DEMO_QUOTE_IDS = { q1: 1, q2: 1, q3: 1, q4: 1, q5: 1 };
  var DEMO_LEAD_IDS = { l1: 1, l2: 1, l3: 1, l4: 1, l5: 1 };
  var DEMO_CONTENT_IDS = { ct1: 1, ct2: 1, ct3: 1 };
  var DEMO_AUDIT_IDS = { a1: 1, a2: 1, a3: 1, a4: 1, a5: 1, a6: 1, a7: 1, a8: 1 };
  var DEMO_NAMES = ['杭州云启数字科技有限公司', '苏州智造云信息技术有限公司', '宁波甬商物流股份有限公司', '上海澄明教育科技有限公司', '合肥星轨网络科技有限公司', '南京云帆软件有限公司', '无锡衡远制造有限公司', '上海栈桥信息技术有限公司', '杭州岚图网络科技有限公司', '绍兴锦程纺织有限公司'];

  function uid(p) {
    return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function nowStamp() {
    var d = new Date();
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return E.todayISO(d) + ' ' + hh + ':' + mm;
  }
  function arr(x) { return Array.isArray(x) ? x : []; }

  var Store = {
    KEY: KEY,
    state: null,

    load: function () {
      var raw = null;
      try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
      if (raw) {
        try {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.version === 1 && Array.isArray(parsed.customers) && Array.isArray(parsed.quotes)) {
            this.state = this.repair(parsed);
            if (this.cleanDemo(this.state)) this.save();
            return this.state;
          }
        } catch (e) { /* fall through to seed */ }
      }
      this.state = this.repair((root.CloudDeskSeed.empty || root.CloudDeskSeed.build)());
      this.save();
      return this.state;
    },

    repair: function (s) {
      s.customers = arr(s.customers);
      s.quotes = arr(s.quotes);
      s.leads = arr(s.leads);
      s.audit = arr(s.audit);
      s.reports = arr(s.reports);
      s.content = s.content || {};
      s.content.drafts = arr(s.content.drafts);
      s.content.ledger = arr(s.content.ledger);
      s.content.plan = arr(s.content.plan);
      s.content.pool = arr(s.content.pool);
      s.settings = s.settings || (root.CloudDeskSeed.empty ? root.CloudDeskSeed.empty().settings : root.CloudDeskSeed.build().settings);
      s.seq = s.seq || { quote: 1030, customer: s.customers.length, lead: s.leads.length };
      return s;
    },

    save: function () {
      try { localStorage.setItem(KEY, JSON.stringify(this.state)); return true; }
      catch (e) { return false; }
    },

    reset: function () {
      this.state = this.repair((root.CloudDeskSeed.empty || root.CloudDeskSeed.build)());
      this.save();
      return this.state;
    },

    resetDemo: function () {
      return this.reset();
    },

    loadDemo: function () {
      if (!root.CloudDeskDemo || typeof root.CloudDeskDemo.build !== 'function') throw new Error('演示夹具未加载');
      this.state = this.repair(root.CloudDeskDemo.build());
      this.save();
      return this.state;
    },

    /* 清理旧版本演示数据；只删已知演示 ID/名称，保留真实客户与报价 */
    cleanDemo: function (s) {
      var changed = false;
      var removed = {};
      var mark = function (id) { if (id) removed[id] = 1; };
      s.customers = arr(s.customers).filter(function (c) {
        if (DEMO_CUSTOMER_IDS[c.id] || DEMO_NAMES.indexOf(c.name) >= 0) { mark(c.id); changed = true; return false; }
        return true;
      });
      s.quotes = arr(s.quotes).filter(function (q) {
        if (DEMO_QUOTE_IDS[q.id] || removed[q.customerId] || DEMO_NAMES.indexOf(q.customerName) >= 0) { mark(q.id); changed = true; return false; }
        return true;
      });
      s.leads = arr(s.leads).filter(function (l) {
        if (DEMO_LEAD_IDS[l.id] || DEMO_NAMES.indexOf(l.company) >= 0) { mark(l.id); changed = true; return false; }
        return true;
      });
      s.reports = arr(s.reports).filter(function (r) {
        if (removed[r.customerId] || DEMO_NAMES.indexOf(r.customerName) >= 0) { changed = true; return false; }
        return true;
      });
      if (s.content) {
        s.content.ledger = arr(s.content.ledger).filter(function (x) {
          if (DEMO_CONTENT_IDS[x.id]) { changed = true; return false; }
          return true;
        });
      }
      s.audit = arr(s.audit).filter(function (a) {
        if (DEMO_AUDIT_IDS[a.id] || removed[a.ref]) { changed = true; return false; }
        return true;
      });
      if (s.settings) {
        if (s.settings.company === '云启渠道（杭州）有限公司') { s.settings.company = '云渠道商'; changed = true; }
        if (s.settings.shortName === '云启渠道') { s.settings.shortName = '云渠道商'; changed = true; }
        if (s.settings.approver === '张明远') { s.settings.approver = ''; changed = true; }
      }
      if (changed) {
        s.seq = s.seq || { quote: 1034, customer: 0, lead: 0 };
        s.seq.customer = 0;
        s.seq.lead = 0;
        s.seq.quote = Math.max(1034, Number(s.seq.quote) || 0);
      }
      return changed;
    },

    exportJSON: function () {
      return JSON.stringify(this.state, null, 2);
    },

    importJSON: function (text) {
      var parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.customers) || !Array.isArray(parsed.quotes)) throw new Error('文件不是 CloudDesk 数据（缺少 customers / quotes）');
      this.state = this.repair(parsed);
      this.cleanDemo(this.state);
      this.state.version = 1;
      this.save();
      return this.state;
    },

    log: function (action, detail, meta) {
      meta = meta || {};
      this.state.audit.unshift({
        id: uid('a'),
        at: nowStamp(),
        actor: meta.actor || '你',
        action: action,
        detail: detail,
        tag: meta.tag || 'system',
        ref: meta.ref || ''
      });
      if (this.state.audit.length > 120) this.state.audit.length = 120;
    },

    nextQuoteNo: function () {
      this.state.seq.quote = (this.state.seq.quote || 1030) + 1;
      return 'CD-' + E.todayISO().slice(0, 4) + '-' + this.state.seq.quote;
    },

    customerByName: function (name) {
      var s = (name || '').trim();
      return this.state.customers.find(function (c) { return c.name === s; }) || null;
    },
    customer: function (id) {
      return this.state.customers.find(function (c) { return c.id === id; }) || null;
    },
    quote: function (id) {
      return this.state.quotes.find(function (q) { return q.id === id; }) || null;
    },
    lead: function (id) {
      return this.state.leads.find(function (l) { return l.id === id; }) || null;
    },

    /** 新建报价单：算结果、三档、门禁与快照 */
    createQuote: function (o) {
      o = o || {};
      var st = this.state;
      var settings = st.settings;
      var lines = (Array.isArray(o.lines) ? o.lines : []).map(function (l) {
        return {
          itemId: String(l.itemId || ''),
          name: String(l.name || '').slice(0, 80),
          spec: String(l.spec || '').slice(0, 200),
          qty: Number(l.qty) || 0,
          unit: String(l.unit || '').slice(0, 20),
          key: String(l.key || ''),
          skuName: String(l.skuName || '').slice(0, 80),
          skuSpec: String(l.skuSpec || '').slice(0, 120),
          listUnit: Number(l.listUnit) || 0,
          listAmount: Number(l.listAmount) || 0,
          costAmount: Number(l.costAmount) || 0,
          purchase: Number(l.purchase) || 0,
          source: String(l.source || '').slice(0, 200),
          capturedAt: String(l.capturedAt || '').slice(0, 30)
        };
      });
      var unpriced = (Array.isArray(o.unpriced) ? o.unpriced : []).map(function (u) {
        return { name: String(u.name || '').slice(0, 80), spec: String(u.spec || '').slice(0, 200), qty: Number(u.qty) || 0, unit: String(u.unit || '').slice(0, 20), reason: String(u.reason || '').slice(0, 160) };
      });
      var linesList = lines.reduce(function (a, l) { return a + l.listAmount; }, 0);
      var linesCost = lines.reduce(function (a, l) { return a + l.costAmount; }, 0);
      var params = {
        listAmount: lines.length ? Math.round(linesList * 100) / 100 : (Number(o.listAmount) || 0),
        unitCost: lines.length ? Math.round(linesCost * 100) / 100 : (Number(o.unitCost) || 0),
        discount: Number(o.discount) || 0,
        vatRate: o.vatRate != null ? o.vatRate : settings.vatRate,
        rebateRate: o.rebateRate != null ? o.rebateRate : settings.rebateRate,
        prepayRatio: o.prepayRatio != null ? o.prepayRatio : settings.prepayRatio,
        paymentDays: o.paymentDays != null ? o.paymentDays : settings.paymentDays,
        capitalRate: o.capitalRate != null ? o.capitalRate : settings.capitalRate,
        deliveryCost: o.deliveryCost != null ? o.deliveryCost : 0,
        targetMargin: o.targetMargin != null ? o.targetMargin : settings.targetMargin,
        minMargin: o.minMargin != null ? Number(o.minMargin) : settings.minMargin
      };
      var result = E.calcQuote(params);
      var givenTiers = Array.isArray(o.tiers) ? o.tiers.filter(function (t) { return t && t.key && Number(t.dealAmount) > 0; }).map(function (t) {
        return {
          key: String(t.key), name: String(t.name || ''), discount: Number(t.discount) || 0,
          dealAmount: Number(t.dealAmount) || 0, netProfit: Number(t.netProfit) || 0,
          netMargin: Number(t.netMargin) || 0, belowFloor: !!t.belowFloor, requiresG1: !!t.requiresG1
        };
      }) : [];
      var tiers = givenTiers.length ? givenTiers : E.computeTiers(params);
      // 高于底线的报价：把推荐档对齐到本次实际成交价，客户版三档里的“推荐档”就是销售报的价
      if (!givenTiers.length && tiers.length && !result.belowFloor && result.netMargin >= settings.minMargin - 1e-9) {
        tiers = tiers.map(function (t) {
          if (t.key !== 'recommended') return t;
          return {
            key: 'recommended', name: '推荐价', desc: t.desc,
            discount: params.discount, dealAmount: result.dealAmount,
            netProfit: result.netProfit, netMargin: result.netMargin,
            belowFloor: false, requiresG1: false
          };
        });
      }
      var reasons = E.gateReasons(result, Object.assign({}, settings, { minMargin: params.minMargin }));
      var wantDraft = o.status === 'draft';
      var needGate = reasons.length > 0 || (!wantDraft && settings.autoApprove === false);
      var status = wantDraft ? 'draft' : (needGate ? 'pending' : 'locked');
      var customer = this.customerByName(o.customerName);
      var no = this.nextQuoteNo();
      var q = {
        id: uid('q'),
        no: no,
        customerId: customer ? customer.id : (o.customerId || ''),
        customerName: (o.customerName || '').trim(),
        product: (o.product || '').trim(),
        seats: Number(o.seats) || 0,
        status: status,
        source: o.source || 'manual',
        createdAt: nowStamp(),
        updatedAt: nowStamp(),
        validUntil: E.addDays(E.todayISO(), settings.validityDays),
        listAmount: params.listAmount,
        unitCost: params.unitCost,
        discount: params.discount,
        dealAmount: result.dealAmount,
        note: o.note || '',
        params: params,
        result: result,
        tiers: tiers,
        lines: lines,
        unpriced: unpriced,
        gate: { reasons: reasons, required: status === 'pending', checkedAt: nowStamp() },
        approval: status === 'locked'
          ? { status: 'approved', approver: '系统自动', at: nowStamp(), note: '高于最低成交价与净利红线，自动锁单' }
          : { status: status === 'pending' ? 'pending' : 'none', approver: '', at: '', note: '' },
        snapshot: {
          listAmount: params.listAmount, unitCost: params.unitCost, discount: params.discount,
          vatRate: params.vatRate, rebateRate: params.rebateRate, prepayRatio: params.prepayRatio,
          paymentDays: params.paymentDays, capitalRate: params.capitalRate, deliveryCost: params.deliveryCost,
          targetMargin: params.targetMargin, dealAmount: result.dealAmount, netProfit: result.netProfit, netMargin: result.netMargin
        }
      };
      q.snapshotHash = E.shortHash(JSON.stringify(q.snapshot));
      st.quotes.unshift(q);
      if (status === 'pending') {
        this.log('提交 G1 审批', q.customerName + ' · ' + no + ' · ' + reasons.join('；'), { tag: 'quote', ref: q.id });
      } else if (status === 'locked') {
        this.log('报价自动锁单', q.customerName + ' · ' + no + ' · 净利率 ' + (result.netMargin * 100).toFixed(1) + '%', { tag: 'quote', ref: q.id, actor: '系统' });
      } else {
        this.log('新建报价草稿', q.customerName + ' · ' + no, { tag: 'quote', ref: q.id });
      }
      this.save();
      return q;
    },

    /* AI 多行报价（返点模型）：官方价 → 本单报价 → 底线价，逐行带来源 */
    createAIQuote: function (o) {
      o = o || {};
      var st = this.state, settings = st.settings;
      var lines = (Array.isArray(o.lines) ? o.lines : []).map(function (l) {
        return {
          itemId: String(l.itemId || ''), name: String(l.name || '').slice(0, 80), spec: String(l.spec || '').slice(0, 200),
          qty: Number(l.qty) || 0, unit: String(l.unit || '').slice(0, 20), key: String(l.key || ''),
          skuName: String(l.skuName || '').slice(0, 80), skuSpec: String(l.skuSpec || '').slice(0, 160),
          officialAmount: Number(l.officialAmount) || 0, costAmount: Number(l.costAmount) || 0,
          ourAmount: Number(l.ourAmount) || 0, profitAmount: Number(l.profitAmount) || 0,
          profitPoints: Number(l.profitPoints) || 0, marginOnDeal: Number(l.marginOnDeal) || 0,
          customerDiscount: Number(l.customerDiscount) || 0, sourceUrl: String(l.sourceUrl || '').slice(0, 300),
          capturedAt: String(l.capturedAt || '').slice(0, 30),
          officialUnit: Number(l.officialUnit) || 0,
          unitBasis: String(l.unitBasis || '').slice(0, 40),
          listUnit: Number(l.listUnit) || 0,
          listAmount: Number(l.listAmount) || 0,
          officialDiscount: Number(l.officialDiscount) || 0,
          rebateAmount: Number(l.rebateAmount) || 0,
          markupAmount: Number(l.markupAmount) || 0,
          customerDiscountAmount: Number(l.customerDiscountAmount) || 0,
          sourceTitle: String(l.sourceTitle || '').slice(0, 160),
          sourceLocator: String(l.sourceLocator || '').slice(0, 300),
          itemIds: Array.isArray(l.itemIds) ? l.itemIds.slice(0, 20) : [],
          parts: Array.isArray(l.parts) ? l.parts.slice(0, 20).map(function (p) { return { name: String(p.name || '').slice(0, 80), qty: Number(p.qty) || 0 }; }) : []
        };
      });
      var unpriced = (Array.isArray(o.unpriced) ? o.unpriced : []).map(function (u) {
        return { name: String(u.name || '').slice(0, 80), spec: String(u.spec || '').slice(0, 200), qty: Number(u.qty) || 0, unit: String(u.unit || '').slice(0, 20), reason: String(u.reason || '').slice(0, 200) };
      });
      var official = Math.round(lines.reduce(function (a, l) { return a + l.officialAmount; }, 0) * 100) / 100;
      var list = Math.round(lines.reduce(function (a, l) { return a + l.listAmount; }, 0) * 100) / 100;
      var officialDiscount = list > official + 0.005 ? Math.round((official / list) * 10000) / 10000 : 0;
      var cost = Math.round(lines.reduce(function (a, l) { return a + l.costAmount; }, 0) * 100) / 100;
      var our = Math.round(lines.reduce(function (a, l) { return a + l.ourAmount; }, 0) * 100) / 100;
      var profit = Math.round((our - cost) * 100) / 100;
      var margin = our > 0 ? profit / our : 0;
      var pricing = o.pricing || {};
      var floor = Number(pricing.floorPrice) || 0;
      var minPoints = Number(pricing.minPoints) || 0;
      var reasons = [];
      if (our < floor - 0.005) reasons.push('本单报价低于底线价 ¥' + Math.round(floor - our).toLocaleString('zh-CN') + '（赚点低于底线 ' + Math.round(minPoints * 100) + '%）');
      var status = reasons.length ? 'pending' : 'locked';
      var params = {
        listAmount: official, unitCost: cost, discount: official > 0 ? our / official : 0,
        vatRate: settings.vatRate, rebateRate: 0, prepayRatio: settings.prepayRatio,
        paymentDays: settings.paymentDays, capitalRate: settings.capitalRate, deliveryCost: 0,
        targetMargin: minPoints, minMargin: minPoints
      };
      var result = {
        dealAmount: our, listAmount: official, unitCost: cost, discount: params.discount,
        netProfit: profit, netMargin: margin, floorAmount: floor || null, floorError: '',
        rebate: 0, capitalCost: 0, deliveryCost: 0, targetMargin: minPoints, minMargin: minPoints,
        prepayAmount: our * params.prepayRatio, tailAmount: our * (1 - params.prepayRatio)
      };
      var q = {
        id: uid('q'), no: this.nextQuoteNo(),
        customerId: (this.customerByName(o.customerName) || {}).id || '',
        customerName: String(o.customerName || '').trim(),
        product: String(o.product || '').trim(),
        seats: 0, status: status, source: 'ai',
        createdAt: nowStamp(), updatedAt: nowStamp(),
        validUntil: E.addDays(E.todayISO(), settings.validityDays),
        listAmount: official, officialListAmount: list, officialDiscount: officialDiscount,
        unitCost: cost, discount: params.discount, dealAmount: our,
        note: o.note || '',
        params: params, result: result,
        tiers: Array.isArray(pricing.tiers) ? pricing.tiers : [],
        lines: lines, unpriced: unpriced,
        pricingSource: String(pricing.pricingSource || ''),
        pricingSourceLabel: String(pricing.pricingSourceLabel || ''),
        showInternal: !!o.showInternal,
        gate: { reasons: reasons, required: status === 'pending', checkedAt: nowStamp() },
        approval: status === 'locked'
          ? { status: 'approved', approver: '系统自动', at: nowStamp(), note: '高于底线价，自动锁单' }
          : { status: 'pending', approver: '', at: '', note: '' },
        snapshot: {
          listAmount: official, officialListAmount: list, officialDiscount: officialDiscount,
          unitCost: cost, discount: params.discount,
          vatRate: params.vatRate, rebate: Number(pricing.rebate) || 0,
          targetPoints: Number(pricing.targetPoints) || 0, minPoints: minPoints,
          dealAmount: our, netProfit: profit, netMargin: margin, floorAmount: floor
        }
      };
      q.snapshotHash = E.shortHash(JSON.stringify(q.snapshot));
      /* 重新解析：上一张还没被人审批过的 AI 报价单原位替换，保留单号，避免台账里堆重复单 */
      var replaced = false;
      if (o.replaceId) {
        for (var i = 0; i < st.quotes.length; i++) {
          var old = st.quotes[i];
          if (old.id !== o.replaceId) continue;
          var humanApproved = old.approval && old.approval.status === 'approved' && old.approval.approver && old.approval.approver !== '系统自动';
          var humanRejected = old.approval && old.approval.status === 'rejected';
          if (old.source === 'ai' && !humanApproved && !humanRejected) {
            q.id = old.id; q.no = old.no; q.createdAt = old.createdAt;
            st.quotes.splice(i, 1);
            replaced = true;
          }
          break;
        }
      }
      st.quotes.unshift(q);
      var tail = replaced ? '（替换上次未审批的 AI 报价）' : '';
      if (status === 'pending') this.log('提交 G1 审批', q.customerName + ' · ' + q.no + ' · ' + reasons.join('；') + tail, { tag: 'quote', ref: q.id });
      else this.log('AI 报价自动锁单', q.customerName + ' · ' + q.no + ' · 本单报价 ' + Math.round(our).toLocaleString('zh-CN') + ' · 毛利 ' + (margin * 100).toFixed(1) + '%' + tail, { tag: 'quote', ref: q.id, actor: '系统' });
      this.save();
      return q;
    },

    approveQuote: function (id, approver, note) {
      var q = this.quote(id);
      if (!q) return null;
      q.status = 'locked';
      q.updatedAt = nowStamp();
      q.approval = { status: 'approved', approver: approver || this.state.settings.approver, at: nowStamp(), note: note || '' };
      if (!q.validUntil || q.validUntil < E.todayISO()) q.validUntil = E.addDays(E.todayISO(), this.state.settings.validityDays);
      this.log('G1 审批通过并锁单', q.customerName + ' · ' + q.no + ' · 审批人 ' + q.approval.approver, { tag: 'quote', ref: q.id, actor: q.approval.approver });
      this.save();
      return q;
    },

    rejectQuote: function (id, approver, note) {
      var q = this.quote(id);
      if (!q) return null;
      q.status = 'rejected';
      q.updatedAt = nowStamp();
      q.approval = { status: 'rejected', approver: approver || this.state.settings.approver, at: nowStamp(), note: note || '' };
      this.log('G1 审批驳回', q.customerName + ' · ' + q.no + ' · ' + (note || ''), { tag: 'quote', ref: q.id, actor: q.approval.approver });
      this.save();
      return q;
    },

    updateSettings: function (patch) {
      Object.assign(this.state.settings, patch);
      this.log('更新公司报价口径', '目标净利 ' + (this.state.settings.targetMargin * 100).toFixed(0) + '% · 红线 ' + (this.state.settings.minMargin * 100).toFixed(0) + '%', { tag: 'system' });
      this.save();
      return this.state.settings;
    },

    addCustomer: function (o) {
      var c = {
        id: uid('c'),
        name: o.name,
        contact: o.contact || '',
        phone: o.phone || '',
        product: o.product || '',
        family: o.family || '腾讯云',
        seats: Number(o.seats) || 0,
        expiry: o.expiry || E.addDays(E.todayISO(), 365),
        annualFee: Number(o.annualFee) || 0,
        cost: Number(o.cost) || 0,
        status: 'active',
        stage: '正常',
        tags: o.tags || [],
        notes: o.notes || '',
        reminders: { 90: '', 60: '', 30: '', 7: '' },
        createdAt: nowStamp()
      };
      this.state.customers.unshift(c);
      this.state.seq.customer = (this.state.seq.customer || 0) + 1;
      this.log('新增客户', c.name + ' · ' + c.product, { tag: 'renewal', ref: c.id });
      this.save();
      return c;
    },

    sendReminder: function (customerId, checkpoint) {
      var c = this.customer(customerId);
      if (!c) return null;
      c.reminders = c.reminders || { 90: '', 60: '', 30: '', 7: '' };
      c.reminders[checkpoint] = nowStamp();
      if (c.stage === '正常' || c.stage === '待触达') c.stage = '已提醒';
      this.log('续费提醒已发送', c.name + ' · 到期前 ' + checkpoint + ' 天 · 企微', { tag: 'renewal', ref: c.id, actor: '系统' });
      this.save();
      return c;
    },

    markRenewed: function (customerId) {
      var c = this.customer(customerId);
      if (!c) return null;
      c.status = 'renewed';
      c.stage = '已续费';
      this.log('客户已续费', c.name + ' · 年费 ¥' + Math.round(c.annualFee).toLocaleString('zh-CN'), { tag: 'renewal', ref: c.id });
      this.save();
      return c;
    },

    markChurned: function (customerId, reason, note) {
      var c = this.customer(customerId);
      if (!c) return null;
      c.status = 'churned';
      c.stage = '已流失';
      c.churnReason = reason || '未填写';
      c.churnNote = note || '';
      this.log('客户流失归档', c.name + ' · 原因：' + c.churnReason, { tag: 'renewal', ref: c.id });
      this.save();
      return c;
    },

    generateRenewalQuote: function (customerId, uplift, seats, dealAmount) {
      var c = this.customer(customerId);
      if (!c) return null;
      var rate = uplift == null ? 0.05 : uplift;
      var list = Math.round(c.annualFee * 1.15 / 100) * 100;
      var cost = Math.round(c.cost * 1.02 / 100) * 100;
      var custom = Number(dealAmount);
      var deal = isFinite(custom) && custom > 0 ? custom : Math.round(c.annualFee * (1 + rate) / 100) * 100;
      var delta = c.annualFee > 0 ? deal / c.annualFee - 1 : 0;
      var q = this.createQuote({
        customerId: c.id,
        customerName: c.name,
        product: c.product + ' · 续费',
        seats: seats != null ? seats : c.seats,
        listAmount: list,
        unitCost: cost,
        discount: list > 0 ? deal / list : 0,
        deliveryCost: 1200,
        source: 'renewal',
        note: '续费报价：成交价 ¥' + Math.round(deal).toLocaleString('zh-CN') + '，较上一年年费 ' + (delta > 0 ? '+' : '') + (delta * 100).toFixed(1) + '%，有效期 ' + this.state.settings.validityDays + ' 天。'
      });
      c.stage = '报价中';
      c.lastQuoteId = q.id;
      this.log('生成续费报价', c.name + ' · ' + q.no + ' · 成交价 ¥' + Math.round(q.dealAmount).toLocaleString('zh-CN'), { tag: 'renewal', ref: c.id, actor: '系统' });
      this.save();
      return q;
    },

    addLead: function (o) {
      var tags = [];
      var scale = o.scale || '';
      var sm = scale.match(/(\d+)/);
      var scaleN = sm ? Number(sm[1]) : 0;
      var isBig = scale.indexOf('以上') >= 0 || scaleN >= 100;
      if (isBig) tags.push('大客户');
      else if (scaleN >= 50) tags.push('中型客户');
      else if (scaleN >= 20) tags.push('小型客户');
      else tags.push('微型客户');
      if ((o.need || '').indexOf('续费') >= 0) tags.push('续费季');
      if ((o.need || '').indexOf('增购') >= 0) tags.push('增购意向');
      if ((o.need || '').indexOf('私有化') >= 0) tags.push('私有化');
      if (o.source) tags.push(o.source);
      var base = 52;
      if (isBig) base += 16;
      else if (scaleN >= 50) base += 9;
      if ((o.need || '').indexOf('续费') >= 0) base += 8;
      if (o.source === '测算器留资') base += 6;
      var lead = {
        id: uid('l'),
        name: (o.name || '').trim(),
        company: (o.company || '').trim(),
        phone: (o.phone || '').trim(),
        source: o.source || '手动录入',
        scale: scale || '未填写',
        need: (o.need || '').trim(),
        score: Math.min(95, base),
        status: 'new',
        createdAt: nowStamp(),
        welcomedAt: nowStamp(),
        tags: tags.slice(0, 5),
        quoteId: '',
        note: o.note || ''
      };
      this.state.leads.unshift(lead);
      this.state.seq.lead = (this.state.seq.lead || 0) + 1;
      this.log('线索自动承接', lead.name + '（' + lead.company + '）来自' + lead.source + ' · 30 秒内发欢迎语 · 标签 ' + lead.tags.join('/'), { tag: 'lead', ref: lead.id, actor: '系统' });
      this.save();
      return lead;
    },

    updateLead: function (id, patch) {
      var l = this.lead(id);
      if (!l) return null;
      Object.assign(l, patch);
      this.save();
      return l;
    },

    convertLead: function (id, quoteId) {
      var l = this.lead(id);
      if (!l) return null;
      l.status = 'quoted';
      l.quoteId = quoteId || '';
      l.nextAction = '等待客户确认报价';
      this.log('线索转为报价', l.name + '（' + l.company + '）', { tag: 'lead', ref: l.id });
      this.save();
      return l;
    },

    churnLead: function (id, reason) {
      var l = this.lead(id);
      if (!l) return null;
      l.status = 'churned';
      l.churnReason = reason || '未填写';
      this.log('线索标记流失', l.name + '（' + l.company + '）· ' + l.churnReason, { tag: 'lead', ref: l.id });
      this.save();
      return l;
    },

    contentByKey: function (dedupeKey) {
      return this.state.content.ledger.find(function (x) {
        return x.dedupeKey === dedupeKey && (x.status === 'published' || x.status === 'assisted');
      }) || null;
    },

    /* ---------- 选题池（底池 CSV + Skill 扩张） ---------- */
    ensureTopicPool: function () {
      var st = this.state;
      if (!arr(st.content.pool).length && root.CloudDeskTopicPool && arr(root.CloudDeskTopicPool.items).length) {
        st.content.pool = root.CloudDeskTopicPool.items.map(function (x) { return Object.assign({}, x); });
        this.save();
      }
      return arr(st.content.pool);
    },

    poolStats: function () {
      var pool = this.ensureTopicPool();
      var by = { active: 0, candidate: 0, used: 0, disabled: 0 };
      var sources = {};
      pool.forEach(function (x) {
        if (by[x.status] == null) by.active++; else by[x.status]++;
        sources[x.source || 'unknown'] = (sources[x.source || 'unknown'] || 0) + 1;
      });
      return { total: pool.length, active: by.active, candidate: by.candidate, used: by.used, disabled: by.disabled, sources: sources };
    },

    addPoolItems: function (items, source) {
      var pool = this.ensureTopicPool();
      var seen = {};
      pool.forEach(function (x) { seen[x.fingerprint] = true; });
      var added = 0, skipped = 0;
      arr(items).forEach(function (x) {
        var title = String(x.title || '').trim();
        if (!title) { skipped++; return; }
        var fp = x.fingerprint || [x.audience || '通用', x.pain || '云渠道', x.type || '问答'].join('-');
        if (seen[fp]) { skipped++; return; }
        seen[fp] = true;
        pool.push({
          id: x.id || 'S' + Date.now().toString(36).slice(-5) + added,
          type: x.type || '问答',
          audience: x.audience || '10–50 人的云代理商',
          pain: x.pain || '续费被涨价',
          title: title,
          hook: x.hook || '',
          platform: x.platform || '全平台',
          platformKey: x.platformKey || 'xhs',
          cta: x.cta || '私信「内容」',
          status: x.status || 'candidate',
          fingerprint: fp,
          source: source || x.source || 'skill',
          tone: x.tone || '实战复盘',
          points: Array.isArray(x.points) && x.points.length ? x.points.slice(0, 3) : ['来自真实讨论的信号', '给出可执行做法', '用案例收尾'],
          evidence: Array.isArray(x.evidence) ? x.evidence.slice(0, 3) : [],
          addedAt: nowStamp()
        });
        added++;
      });
      if (added) this.save();
      return { ok: true, added: added, skipped: skipped, total: pool.length };
    },

    syncPool: function (items) {
      if (!arr(items).length) return { added: 0, total: this.ensureTopicPool().length };
      var pool = this.ensureTopicPool();
      var have = {};
      pool.forEach(function (x) { have[x.fingerprint] = true; });
      var added = 0;
      arr(items).forEach(function (x) {
        if (!x || !x.fingerprint || have[x.fingerprint]) return;
        have[x.fingerprint] = true;
        pool.push(Object.assign({}, x));
        added++;
      });
      if (added) this.save();
      return { added: added, total: pool.length };
    },

    setPoolStatus: function (key, status) {
      var hit = this.ensureTopicPool().find(function (x) { return x.id === key || x.fingerprint === key; });
      if (!hit) return null;
      hit.status = status;
      this.save();
      return hit;
    },

    poolActive: function () {
      return this.ensureTopicPool().filter(function (x) { return x.status === 'active'; });
    },

    planUsedFingerprints: function (exceptId) {
      var used = {};
      arr(this.state.content.plan).forEach(function (r) { if (r.id !== exceptId && r.fingerprint) used[r.fingerprint] = true; });
      return used;
    },

    poolPick: function (used, exclude, start) {
      var pool = this.poolActive();
      var n = pool.length;
      if (!n) return null;
      var s = ((Number(start) || 0) % n + n) % n;
      for (var k = 0; k < n; k++) {
        var x = pool[(s + k) % n];
        if (used && used[x.fingerprint]) continue;
        if (exclude && exclude.indexOf(x.fingerprint) >= 0) continue;
        return x;
      }
      return null;
    },

    fillPlanRow: function (r, used) {
      var t = this.poolPick(used, null, this.planSeed(r.date) * 37);
      if (!t) {
        var old = this.planTopicAt(r.date, 0);
        r.topic = old.topic;
        r.points = (old.points || []).slice(0, 3);
        r.tone = old.tone || '实战复盘';
        r.fingerprint = '';
        r.poolId = '';
        r.source = '内置';
        return r;
      }
      r.topic = t.title;
      r.points = (t.points || []).slice(0, 3);
      r.tone = t.tone || '实战复盘';
      r.product = 'WorkBuddy 企业版';
      r.audience = t.audience || r.audience;
      r.poolId = t.id;
      r.fingerprint = t.fingerprint;
      r.source = t.source || '选题池';
      if (used) used[t.fingerprint] = true;
      return r;
    },

    /* ---------- 每日发布计划（每天发什么主题、发到哪个平台） ---------- */
    ensureContentPlan: function (days) {
      days = Math.max(1, Math.min(14, Number(days) || 7));
      var st = this.state;
      var today = E.todayISO();
      var before = JSON.stringify(st.content.plan || []);
      var kept = arr(st.content.plan).filter(function (r) { return r && r.date && r.date >= today; });
      var have = {};
      kept.forEach(function (r) { have[r.date] = true; });
      for (var i = 0; i < days; i++) {
        var date = E.addDays(today, i);
        if (!have[date]) kept.push(this.buildPlanRow(date));
      }
      kept.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      var self = this;
      var used = this.planUsedFingerprints('');
      kept.forEach(function (r) {
        if (!r.fingerprint && !r.generatedAt) self.fillPlanRow(r, used);
        else if (r.fingerprint) used[r.fingerprint] = true;
      });
      st.content.plan = kept;
      if (JSON.stringify(kept) !== before) this.save();
      return kept;
    },

    planSeed: function (date) {
      var t = Date.parse(String(date) + 'T00:00:00Z');
      return isNaN(t) ? 0 : Math.floor(t / 86400000);
    },

    planTopicAt: function (date, offset) {
      var topics = root.CloudDeskSeed.contentTopics || [];
      if (!topics.length) return { topic: '云渠道续费与报价', points: ['先算底价', '再谈折扣', '留痕审批'], tone: '实战复盘' };
      return topics[((this.planSeed(date) + (offset || 0)) % topics.length + topics.length) % topics.length];
    },

    buildPlanRow: function (date) {
      var n = this.planSeed(date);
      var platforms = ['bilibili', 'douyin', 'xhs', 'channels'];
      var week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      var d = new Date(String(date) + 'T00:00:00');
      return {
        id: 'pl_' + date,
        date: date,
        weekday: week[isNaN(d.getTime()) ? 0 : d.getDay()],
        platform: platforms[n % platforms.length],
        topic: '',
        points: [],
        tone: '实战复盘',
        product: 'WorkBuddy 企业版',
        audience: '10–50 人的云代理商',
        offset: 0,
        fingerprint: '',
        poolId: '',
        source: '',
        packId: '',
        generatedAt: ''
      };
    },

    planRow: function (id) {
      return arr(this.state.content.plan).find(function (r) { return r.id === id; }) || null;
    },

    shufflePlanTopic: function (id) {
      var r = this.planRow(id);
      if (!r) return null;
      var used = this.planUsedFingerprints(id);
      var exclude = r.fingerprint ? [r.fingerprint] : [];
      var pool = this.poolActive();
      var cur = -1;
      for (var i = 0; i < pool.length; i++) if (pool[i].fingerprint === r.fingerprint) { cur = i; break; }
      var t = this.poolPick(used, exclude, cur + 1);
      if (t) {
        r.topic = t.title;
        r.points = (t.points || []).slice(0, 3);
        r.tone = t.tone || r.tone || '实战复盘';
        r.audience = t.audience || r.audience;
        r.poolId = t.id;
        r.fingerprint = t.fingerprint;
        r.source = t.source || '选题池';
      } else {
        var topics = root.CloudDeskSeed.contentTopics || [];
        r.offset = ((r.offset || 0) + 1) % Math.max(1, topics.length);
        var old = this.planTopicAt(r.date, r.offset);
        r.topic = old.topic;
        r.points = (old.points || []).slice(0, 3);
        r.fingerprint = '';
        r.poolId = '';
        r.source = '内置';
      }
      r.packId = '';
      r.generatedAt = '';
      this.save();
      return r;
    },

    markPlanGenerated: function (id, pack) {
      var r = this.planRow(id);
      if (!r) return null;
      r.packId = pack && pack.id ? pack.id : '';
      r.generatedAt = nowStamp();
      this.save();
      return r;
    },

    markPlanUsed: function (topic, platform, date) {
      var t = String(topic || '').toLowerCase();
      var cands = arr(this.state.content.plan).filter(function (r) {
        return r.platform === platform && String(r.topic || '').toLowerCase() === t;
      });
      var row = cands.find(function (r) { return r.date === date; }) || cands[0];
      if (row && row.fingerprint) this.setPoolStatus(row.fingerprint, 'used');
    },

    planLedger: function (r) {
      if (!r) return [];
      var topic = String(r.topic || '').toLowerCase();
      return arr(this.state.content.ledger).filter(function (x) {
        return x.date === r.date && x.platform === r.platform && String(x.topic || '').toLowerCase() === topic;
      });
    },

    planStatus: function (r) {
      if (!r) return 'planned';
      var hit = this.planLedger(r);
      if (hit.some(function (x) { return x.status === 'published'; })) return 'published';
      if (hit.some(function (x) { return x.status === 'assisted'; })) return 'assisted';
      if (hit.some(function (x) { return x.status === 'failed'; })) return 'failed';
      return r.generatedAt ? 'generated' : 'planned';
    },

    /* 把能力服务 /publish 的返回翻译成台账状态（每日计划生成后自动发布用）。
       只在真的填入成功时记为已发布/待确认，其余一律 failed 并写清缺什么，不假装发布成功。 */
    planPublishOutcome: function (res, platform) {
      var r = res || {};
      var name = (root.CloudDeskSeed.platforms[platform] || {}).name || platform;
      var verified = r.verified || {};
      var needsLogin = !!r.needsLogin || /login|passport|signin/i.test(String(verified.url || ''));
      if (needsLogin) return { status: 'failed', note: '发布页跳到了登录：先在服务端 Chrome 登录 ' + name + '，再点「重试发布」' };
      if (!r.ok || !r.filled) return { status: 'failed', note: r.message || (name + ' 发布页没有填入成功') };
      if (r.published) return { status: 'published', note: '图文自动发布：已上传封面图、填入文案并点击发布，请回平台确认' };
      if (r.needsMedia) return { status: 'assisted', note: '已生成封面图并上传、填入标题/正文（图文，不需要视频）；请在平台点发布确认' };
      if (verified.clicked) return { status: 'published', note: '自动发布：已填入并点击发布，请回平台确认' };
      return { status: 'assisted', note: '已填入标题与正文；平台未确认自动点击，请在打开的页面点发布' };
    },

    publishedContent: function (dedupeKey) {
      return this.state.content.ledger.find(function (x) {
        return x.dedupeKey === dedupeKey && x.status === 'published';
      }) || null;
    },

    publishContent: function (o) {
      var existing = this.contentByKey(o.dedupeKey);
      if (existing) {
        var pname = (root.CloudDeskSeed.platforms[existing.platform] || {}).name;
        return { ok: false, reason: existing.status === 'assisted' ? '该选题今天已打开过「' + pname + '」发布页，还没确认发布；先到台账标记已发布' : '该选题今天已在「' + pname + '」发布过，台账已去重' };
      }
      var status = o.status === 'assisted' ? 'assisted' : o.status === 'failed' ? 'failed' : 'published';
      var mode = o.mode === 'bridge' ? 'bridge' : 'simulated';
      var date = /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || '')) ? String(o.date) : E.todayISO();
      var entry = {
        id: uid('ct'),
        date: date,
        platform: o.platform,
        topic: o.topic,
        title: o.title,
        status: status,
        mode: mode,
        note: o.note || '',
        url: o.url || '',
        body: o.body || '',
        tags: Array.isArray(o.tags) ? o.tags.slice(0, 20) : [],
        dedupeKey: o.dedupeKey,
        publishedAt: status === 'published' ? nowStamp() : ''
      };
      this.state.content.ledger.unshift(entry);
      this.markPlanUsed(o.topic, o.platform, entry.date);
      var pn = (root.CloudDeskSeed.platforms[o.platform] || {}).name;
      this.log(status === 'assisted' ? '已打开发布页（待确认）' : status === 'failed' ? '发布失败' : (mode === 'bridge' ? '真实发布完成' : '模拟发布记账'),
        pn + '《' + o.title + '》' + (o.note ? ' · ' + o.note : ''), { tag: 'content', ref: entry.id, actor: '系统' });
      this.save();
      return { ok: true, entry: entry };
    },

    removeContent: function (id) {
      var before = this.state.content.ledger.length;
      this.state.content.ledger = this.state.content.ledger.filter(function (x) { return x.id !== id; });
      if (this.state.content.ledger.length === before) return false;
      this.log('删除内容台账', id, { tag: 'content', ref: id });
      this.save();
      return true;
    },

    markContentPublished: function (id) {
      var entry = this.state.content.ledger.find(function (x) { return x.id === id; });
      if (!entry) return null;
      entry.status = 'published';
      entry.publishedAt = nowStamp();
      this.markPlanUsed(entry.topic, entry.platform, entry.date);
      this.log('确认内容已发布', (root.CloudDeskSeed.platforms[entry.platform] || {}).name + '《' + entry.title + '》', { tag: 'content', ref: entry.id });
      this.save();
      return entry;
    },

    publishFailed: function (o, error) {
      var entry = {
        id: uid('ct'),
        date: E.todayISO(),
        platform: o.platform,
        topic: o.topic,
        title: o.title,
        status: 'failed',
        dedupeKey: o.dedupeKey,
        error: error || '登录态失效，已转异常队列'
      };
      this.state.content.ledger.unshift(entry);
      this.log('内容发布失败', (root.CloudDeskSeed.platforms[o.platform] || {}).name + '《' + o.title + '》· ' + entry.error, { tag: 'content', ref: entry.id, actor: '系统' });
      this.save();
      return entry;
    },

    retryContent: function (id) {
      var entry = this.state.content.ledger.find(function (x) { return x.id === id; });
      if (!entry) return null;
      entry.status = 'published';
      entry.publishedAt = nowStamp();
      delete entry.error;
      this.log('异常队列重试成功', (root.CloudDeskSeed.platforms[entry.platform] || {}).name + '《' + entry.title + '》', { tag: 'content', ref: entry.id, actor: '系统' });
      this.save();
      return entry;
    },

    saveReport: function (o) {
      var r = {
        id: uid('r'),
        createdAt: nowStamp(),
        customerId: o.customerId || '',
        customerName: o.customerName,
        leadId: o.leadId || '',
        type: o.type || '续费诊断',
        title: o.title,
        chapters: o.chapters,
        metrics: o.metrics,
        html: o.html || ''
      };
      this.state.reports.unshift(r);
      if (this.state.reports.length > 30) this.state.reports.length = 30;
      this.log('生成诊断报告', r.customerName + ' · ' + r.type + ' · 12 章', { tag: 'lead', ref: r.id, actor: '系统' });
      this.save();
      return r;
    }
  };

  root.CloudDeskStore = Store;
})(typeof globalThis !== 'undefined' ? globalThis : this);
