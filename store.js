/* CloudDesk · 本机数据仓库（localStorage） */
(function (root) {
  'use strict';
  var E = root.CloudDeskEngine;
  var KEY = 'clouddesk.state.v1';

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
            return this.state;
          }
        } catch (e) { /* fall through to seed */ }
      }
      this.state = this.repair(root.CloudDeskSeed.build());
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
      s.settings = s.settings || root.CloudDeskSeed.build().settings;
      s.seq = s.seq || { quote: 1030, customer: s.customers.length, lead: s.leads.length };
      return s;
    },

    save: function () {
      try { localStorage.setItem(KEY, JSON.stringify(this.state)); return true; }
      catch (e) { return false; }
    },

    reset: function () {
      this.state = this.repair(root.CloudDeskSeed.build());
      this.save();
      return this.state;
    },

    resetDemo: function () {
      return this.reset();
    },

    exportJSON: function () {
      return JSON.stringify(this.state, null, 2);
    },

    importJSON: function (text) {
      var parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.customers) || !Array.isArray(parsed.quotes)) throw new Error('文件不是 CloudDesk 数据（缺少 customers / quotes）');
      this.state = this.repair(parsed);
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
      var params = {
        listAmount: Number(o.listAmount) || 0,
        unitCost: Number(o.unitCost) || 0,
        discount: Number(o.discount) || 0,
        vatRate: o.vatRate != null ? o.vatRate : settings.vatRate,
        rebateRate: o.rebateRate != null ? o.rebateRate : settings.rebateRate,
        prepayRatio: o.prepayRatio != null ? o.prepayRatio : settings.prepayRatio,
        paymentDays: o.paymentDays != null ? o.paymentDays : settings.paymentDays,
        capitalRate: o.capitalRate != null ? o.capitalRate : settings.capitalRate,
        deliveryCost: o.deliveryCost != null ? o.deliveryCost : 0,
        targetMargin: o.targetMargin != null ? o.targetMargin : settings.targetMargin,
        minMargin: settings.minMargin
      };
      var result = E.calcQuote(params);
      var tiers = E.computeTiers(params);
      // 高于底线的报价：把推荐档对齐到本次实际成交价，客户版三档里的“推荐档”就是销售报的价
      if (tiers.length && !result.belowFloor && result.netMargin >= settings.minMargin - 1e-9) {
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
      var reasons = E.gateReasons(result, settings);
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
      var t = this.planTopicAt(date, 0);
      var n = this.planSeed(date);
      var platforms = ['bilibili', 'douyin', 'xhs', 'channels'];
      var week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      var d = new Date(String(date) + 'T00:00:00');
      return {
        id: 'pl_' + date,
        date: date,
        weekday: week[isNaN(d.getTime()) ? 0 : d.getDay()],
        platform: platforms[n % platforms.length],
        topic: t.topic,
        points: (t.points || []).slice(0, 3),
        tone: t.tone || '实战复盘',
        product: 'WorkBuddy 企业版',
        audience: '10–50 人的云代理商',
        offset: 0,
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
      var topics = root.CloudDeskSeed.contentTopics || [];
      r.offset = ((r.offset || 0) + 1) % Math.max(1, topics.length);
      var t = this.planTopicAt(r.date, r.offset);
      r.topic = t.topic;
      r.points = (t.points || []).slice(0, 3);
      r.tone = t.tone || r.tone || '实战复盘';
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

    planStatus: function (r) {
      if (!r) return 'planned';
      var topic = String(r.topic || '').toLowerCase();
      var hit = arr(this.state.content.ledger).filter(function (x) {
        return x.date === r.date && x.platform === r.platform && String(x.topic || '').toLowerCase() === topic;
      });
      if (hit.some(function (x) { return x.status === 'published'; })) return 'published';
      if (hit.some(function (x) { return x.status === 'assisted'; })) return 'assisted';
      return r.generatedAt ? 'generated' : 'planned';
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
      var entry = {
        id: uid('ct'),
        date: E.todayISO(),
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
