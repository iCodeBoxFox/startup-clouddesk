/* CloudDesk · 应用外壳、路由、总览、报价引擎、报价单与 G1 审批 */
(function (root) {
  'use strict';

  var E = root.CloudDeskEngine;
  var Store = root.CloudDeskStore;
  var Seed = root.CloudDeskSeed;

  var CD = root.CloudDesk = root.CloudDesk || {};
  CD.views = CD.views || {};
  CD.actions = CD.actions || {};
  CD.ui = CD.ui || { quoteFilter: 'all', customerFilter: 'all', leadFilter: 'all' };
  CD.ui.cvmPick = CD.ui.cvmPick || { region: '广州', family: '', spec: '', term: 'year', qty: 1, purchase: 0.85 };

  var draft = null;
  var quick = { listAmount: 120000, unitCost: 82000, targetMargin: 0.15 };

  /* ---------------- helpers ---------------- */
  function $(sel, r) { return (r || document).querySelector(sel); }
  function $$(sel, r) { return Array.prototype.slice.call((r || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { return E.n(v); }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function fmtMoney(v, digits) {
    var d = digits == null ? 0 : digits;
    var x = Number(v) || 0;
    var sign = x < 0 ? '-' : '';
    return sign + '¥' + Math.abs(x).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtNum(v, digits) {
    return (Number(v) || 0).toLocaleString('zh-CN', { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 });
  }
  function fmtPct(v, digits) {
    if (v == null || !Number.isFinite(Number(v))) return '—';
    return (Number(v) * 100).toFixed(digits == null ? 1 : digits) + '%';
  }
  function fmtDate(iso) { return iso || '—'; }
  function icon(name, cls) { return '<svg class="' + (cls || '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  function statusPill(label, cls) { return '<span class="status ' + cls + '">' + esc(label) + '</span>'; }
  function today() { return E.todayISO(); }
  function nowTime() {
    var d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }

  function quoteMeta(q) {
    var s = E.quoteStatus(q, today());
    var map = {
      draft: { label: '草稿', cls: 'st-neutral' },
      pending: { label: '待 G1 审批', cls: 'st-warn' },
      locked: { label: '已锁单', cls: 'st-ok' },
      expired: { label: '已过期', cls: 'st-neutral' },
      rejected: { label: '已驳回', cls: 'st-danger' }
    };
    return map[s] || map.draft;
  }
  function customerMeta(c) {
    if (c.status === 'renewed') return { label: '已续费', cls: 'st-ok' };
    if (c.status === 'churned') return { label: '已流失', cls: 'st-danger' };
    if (c.stage === '已过期未续') return { label: '已过期', cls: 'st-danger' };
    if (E.renewalInfo(c.expiry, today()).daysLeft <= 30) return { label: '即将到期', cls: 'st-warn' };
    return { label: '服务中', cls: 'st-accent' };
  }
  function leadMeta(l) {
    var map = {
      new: { label: '新线索', cls: 'st-info' },
      nurturing: { label: '培育中', cls: 'st-warn' },
      quoted: { label: '已转报价', cls: 'st-ok' },
      churned: { label: '已流失', cls: 'st-neutral' }
    };
    return map[l.status] || map.new;
  }

  function customerNet(c) {
    var s = Store.state.settings;
    return E.calcQuote({
      listAmount: c.annualFee, unitCost: c.cost, discount: 1,
      vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 0,
      targetMargin: s.targetMargin, minMargin: s.minMargin
    });
  }

  function toast(msg, type) {
    var rootEl = $('#toastRoot');
    if (!rootEl) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = icon(type === 'err' || type === 'warn' ? 'alert' : 'check') + '<span>' + esc(msg) + '</span>';
    rootEl.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(4px)';
      el.style.transition = 'opacity .18s, transform .18s';
      setTimeout(function () { el.remove(); }, 200);
    }, type === 'err' ? 4200 : 3000);
  }

  function copyText(text) {
    var done = function () { toast('已复制到剪贴板'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动选中', 'err'); }
      ta.remove();
    }
  }

  /* ---------------- modal ---------------- */
  function openModal(opts) {
    opts = opts || {};
    var rootEl = $('#modalRoot');
    rootEl.innerHTML = '<div class="modal-root is-open" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '对话框') + '">' +
      '<div class="modal-backdrop" data-action="close-modal"></div>' +
      '<div class="modal ' + (opts.size || '') + '">' +
      '<div class="modal-head"><div><h3>' + esc(opts.title || '') + '</h3>' + (opts.sub ? '<div class="sub">' + opts.sub + '</div>' : '') + '</div>' +
      '<button class="btn btn-ghost btn-icon" type="button" data-action="close-modal" aria-label="关闭">' + icon('x') + '</button></div>' +
      '<div class="modal-body' + (opts.flush ? ' flush' : '') + '">' + (opts.body || '') + '</div>' +
      (opts.footer ? '<div class="modal-foot">' + opts.footer + '</div>' : '') +
      '</div></div>';
    document.body.style.overflow = 'hidden';
    setTimeout(function () {
      var first = rootEl.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea, .modal-foot .btn-primary, .modal-head .btn');
      if (first) first.focus();
    }, 40);
  }
  function closeModal() {
    var rootEl = $('#modalRoot');
    if (rootEl) rootEl.innerHTML = '';
    document.body.style.overflow = '';
  }

  function printHTML(html) {
    var rootEl = $('#printRoot');
    rootEl.innerHTML = html;
    rootEl.setAttribute('aria-hidden', 'false');
    var cleanup = function () { rootEl.innerHTML = ''; rootEl.setAttribute('aria-hidden', 'true'); };
    window.addEventListener('afterprint', cleanup, { once: true });
    setTimeout(function () { window.print(); }, 80);
  }

  /* ---------------- routing ---------------- */
  function routeInfo() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var parts = h.split('?');
    var name = parts[0] || 'dashboard';
    var query = {};
    if (parts[1]) {
      parts[1].split('&').forEach(function (kv) {
        var p = kv.split('=');
        query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
      });
    }
    return { name: name, query: query };
  }

  function applyQuery(q) {
    if (q.filter) {
      if (q.filter === 'pending' || q.filter === 'locked' || q.filter === 'expired' || q.filter === 'rejected' || q.filter === 'draft' || q.filter === 'all') CD.ui.quoteFilter = q.filter;
      else {
        var map = { 7: 'd7', 30: 'd30', 60: 'd60', 90: 'd90' };
        CD.ui.customerFilter = map[q.filter] || q.filter;
      }
    }
  }

  function refresh() {
    var info = routeInfo();
    var page = CD.views[info.name] || CD.views.dashboard;
    if (!page) return;
    applyQuery(info.query);
    document.title = page.title + ' · CloudDesk';
    var crumb = $('#crumb'), title = $('#pageTitle'), actions = $('#topActions'), view = $('#view');
    if (!view) return;
    crumb.textContent = page.crumb || '工作台';
    title.textContent = page.title;
    actions.innerHTML = page.actions ? page.actions() : '<a class="btn btn-primary" href="#/quote">' + icon('plus') + '<span class="btn-label">新建报价</span></a>';
    view.innerHTML = page.render(info.query);
    if (page.after) page.after(info.query);
    $$('.nav-item').forEach(function (a) {
      var on = a.getAttribute('data-view') === info.name;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    updateBadges();
  }

  function navigate(hash) {
    if (location.hash === hash) { refresh(); }
    else location.hash = hash;
  }

  function updateBadges() {
    var st = Store.state;
    if (!st) return;
    var pending = st.quotes.filter(function (q) { return E.quoteStatus(q, today()) === 'pending'; }).length;
    var due = st.customers.filter(function (c) {
      if (c.status !== 'active') return false;
      var r = E.renewalInfo(c.expiry, today());
      return r.daysLeft <= 30;
    }).length;
    var bp = $('[data-badge="pending"]'), br = $('[data-badge="renewals"]');
    if (bp) { bp.textContent = pending; bp.hidden = pending === 0; }
    if (br) { br.textContent = due; br.hidden = due === 0; }
    var ws = $('#wsName');
    if (ws && st.settings) ws.textContent = (st.settings.shortName || '云启渠道') + ' · 杭州';
  }

  /* ---------------- 本机能力服务（抓取 / 大模型 / 真实发布） ---------------- */
  var BRIDGE_URL_KEY = 'clouddesk.bridge.url';
  var BRIDGE_TOKEN_KEY = 'clouddesk.bridge.token';
  var BRIDGE_AUTO_KEY = 'clouddesk.bridge.auto';
  CD.bridge = {
    status: 'idle', info: null, error: '', lastCheck: 0, _p: null,
    config: function () {
      var url = this.defaultUrl(), token = '', auto = false, savedAuto = null;
      try {
        url = localStorage.getItem(BRIDGE_URL_KEY) || url;
        token = localStorage.getItem(BRIDGE_TOKEN_KEY) || '';
        savedAuto = localStorage.getItem(BRIDGE_AUTO_KEY);
      } catch (e) {}
      if (savedAuto === '0' || savedAuto === '1') auto = savedAuto === '1';
      else auto = !!(this.info && this.info.publish && this.info.publish.auto);
      return { url: url.replace(/\/+$/, ''), token: token, auto: auto };
    },
    defaultUrl: function () {
      if (typeof window !== 'undefined' && window.CLOUDDESK_BRIDGE_URL) return String(window.CLOUDDESK_BRIDGE_URL).replace(/\/+$/, '');
      try {
        if (location.protocol === 'file:') return 'http://127.0.0.1:4318';
        var host = location.hostname;
        if (host === '127.0.0.1' || host === 'localhost') return 'http://127.0.0.1:4318';
        if (/\.github\.io$/.test(host)) return 'http://101.200.189.184/clouddesk-api';
        return location.origin + '/clouddesk-api';
      } catch (e) { return 'http://127.0.0.1:4318'; }
    },
    save: function (url, token, auto) {
      try {
        localStorage.setItem(BRIDGE_URL_KEY, String(url || '').trim().replace(/\/+$/, ''));
        localStorage.setItem(BRIDGE_TOKEN_KEY, String(token || '').trim());
        localStorage.setItem(BRIDGE_AUTO_KEY, auto ? '1' : '0');
      } catch (e) {}
      this.status = 'idle'; this.info = null; this.error = ''; this.lastCheck = 0;
      updateBridgeChip();
    },
    online: function () { return this.status === 'online' && !!this.info; },
    ai: function () { return this.online() && this.info.llm && this.info.llm.configured; },
    canPublish: function () { return this.online() && this.info.publish && this.info.publish.chrome; },
    check: function (force) {
      var self = this;
      if (self._p && !force) return self._p;
      self.status = 'checking'; updateBridgeChip();
      var cfg = self.config();
      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); }, 2500);
      self._p = fetch(cfg.url + '/health', { signal: ctrl.signal })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (data) {
          clearTimeout(timer);
          if (!data || !data.ok) throw new Error('服务返回异常');
          self.info = data; self.status = 'online'; self.error = ''; self.lastCheck = Date.now();
          updateBridgeChip();
          if (typeof CD.refresh === 'function' && /(content|settings)/.test(location.hash)) CD.refresh();
          return data;
        })
        .catch(function (err) {
          clearTimeout(timer);
          self.status = 'offline'; self.info = null; self.error = (err && err.message) || '连接失败'; self.lastCheck = Date.now();
          updateBridgeChip();
          if (typeof CD.refresh === 'function' && /(content|settings)/.test(location.hash)) CD.refresh();
          return null;
        })
        .then(function (x) { self._p = null; return x; });
      return self._p;
    },
    call: function (path, opts) {
      opts = opts || {};
      var cfg = this.config();
      var ctrl = new AbortController();
      var timeout = opts.timeout || 65000;
      var timer = setTimeout(function () { ctrl.abort(); }, timeout);
      var headers = { 'Content-Type': 'application/json' };
      if (cfg.token) headers['x-clouddesk-token'] = cfg.token;
      return fetch(cfg.url + path, {
        method: opts.method || 'GET',
        headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: ctrl.signal
      }).then(function (r) {
        clearTimeout(timer);
        return r.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : null; } catch (e) { data = { message: t }; }
          if (!r.ok) {
            var err = new Error((data && (data.message || data.code)) || ('HTTP ' + r.status));
            err.data = data; err.status = r.status;
            throw err;
          }
          return data;
        });
      }).catch(function (err) {
        clearTimeout(timer);
        if (err && err.name === 'AbortError') throw new Error('本机服务响应超时');
        throw err;
      });
    }
  };

  function updateBridgeChip() {
    var chip = $('#bridgeChip');
    if (!chip) return;
    var b = CD.bridge;
    var text = '本机服务检测中';
    var state = 'checking';
    if (b.status === 'online' && b.info) {
      if (b.info.llm && b.info.llm.configured) { text = '本机服务在线 · AI 已配置'; state = 'ai'; }
      else { text = '本机服务在线 · 模型未配置'; state = 'online'; }
    } else if (b.status === 'offline') { text = '本机服务未连接'; state = 'offline'; }
    chip.setAttribute('data-status', state);
    var label = $('#bridgeText');
    if (label) label.textContent = text;
  }
  CD.updateBridgeChip = updateBridgeChip;

  CD.helpers = {
    $: $, $$: $$, esc: esc, fmtMoney: fmtMoney, fmtNum: fmtNum, fmtPct: fmtPct, fmtDate: fmtDate,
    icon: icon, statusPill: statusPill, quoteMeta: quoteMeta, customerMeta: customerMeta, leadMeta: leadMeta,
    customerNet: customerNet, toast: toast, openModal: openModal, closeModal: closeModal, printHTML: printHTML,
    copyText: copyText, today: today, navigate: navigate, uid: uid, nowTime: nowTime
  };
  CD.refresh = refresh;
  CD.register = function (name, page) { CD.views[name] = page; };
  CD.getDraft = function () { return draft; };
  CD.setDraft = function (d) { draft = d; };
  CD.resetDraft = function () { draft = defaultDraft(); };
  CD.openQuote = openQuoteModal;

  /* ---------------- quick calc ---------------- */
  function quickResultHTML() {
    var s = Store.state.settings;
    var r = E.calcQuote({
      listAmount: quick.listAmount, unitCost: quick.unitCost, discount: 1,
      vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 0,
      targetMargin: quick.targetMargin, minMargin: s.minMargin
    });
    if (!r.floorAmount) {
      return '<div class="quick-out"><div class="q-label">底线</div><div class="q-big" style="font-size:16px">' + esc(r.floorError) + '</div></div>';
    }
    var below = r.marginAtList < s.minMargin;
    return '<div class="quick-out">' +
      '<div class="between"><span class="q-label">最低成交价（含税）</span><span class="tag tag-strong">底线</span></div>' +
      '<div class="q-big">' + fmtMoney(r.floorAmount) + '</div>' +
      '<div class="between"><span class="q-label">相当于标价</span><span class="q-val">' + fmtPct(r.floorDiscount, 1) + '（约 ' + (r.floorDiscount * 10).toFixed(1) + ' 折）</span></div>' +
      '<div class="between"><span class="q-label">按标价成交净利率</span><span class="q-val" style="color:' + (below ? 'var(--danger)' : 'var(--ok)') + '">' + fmtPct(r.marginAtList, 1) + '</span></div>' +
      '</div>';
  }

  CD.actions['quick-calc'] = function (el) {
    var k = el.getAttribute('data-q');
    var v = num(el.value);
    if (k === 'targetMarginPct') quick.targetMargin = clamp(v / 100, 0, 0.9);
    else if (k === 'listAmount' || k === 'unitCost') quick[k] = Math.max(0, v);
    var out = $('#quickOut');
    if (out) out.innerHTML = quickResultHTML();
  };
  CD.actions['quick-to-quote'] = function () {
    draft = {
      customerName: '杭州云启数字科技有限公司',
      product: '腾讯云 CVM 包年 · 40 台',
      seats: 40,
      listAmount: quick.listAmount,
      unitCost: quick.unitCost,
      discount: 1,
      vatRate: Store.state.settings.vatRate,
      rebateRate: Store.state.settings.rebateRate,
      prepayRatio: Store.state.settings.prepayRatio,
      paymentDays: Store.state.settings.paymentDays,
      capitalRate: Store.state.settings.capitalRate,
      deliveryCost: 0,
      targetMargin: quick.targetMargin,
      note: ''
    };
    navigate('#/quote');
  };

  /* ---------------- dashboard ---------------- */
  function renderDashboard() {
    var st = Store.state;
    var s = st.settings;
    var act = st.customers.filter(function (c) { return c.status === 'active'; });
    var revenue = 0, net = 0, annual = 0, due7 = 0, due30 = 0, expiredCount = 0, minDays = null;
    act.forEach(function (c) {
      var n = customerNet(c);
      revenue += n.revenueExTax;
      net += n.netProfit;
      annual += c.annualFee;
      var info = E.renewalInfo(c.expiry, today());
      if (info.daysLeft < 0) expiredCount++;
      else {
        if (minDays == null || info.daysLeft < minDays) minDays = info.daysLeft;
        if (info.daysLeft <= 7) due7++;
        if (info.daysLeft <= 30) due30++;
      }
    });
    var netMargin = revenue > 0 ? net / revenue : 0;
    var pending = st.quotes.filter(function (q) { return E.quoteStatus(q, today()) === 'pending'; });
    var pendingAmount = pending.reduce(function (a, q) { return a + q.dealAmount; }, 0);
    var failedContent = st.content.ledger.filter(function (x) { return x.status === 'failed'; }).length;
    var newLeads = st.leads.filter(function (l) { return l.status === 'new'; }).length;

    var buckets = [
      { key: 'd7', label: '7 天内', test: function (d) { return d >= 0 && d <= 7; } },
      { key: 'd30', label: '8–30 天', test: function (d) { return d > 7 && d <= 30; } },
      { key: 'd60', label: '31–60 天', test: function (d) { return d > 30 && d <= 60; } },
      { key: 'd90', label: '61–90 天', test: function (d) { return d > 60 && d <= 90; } },
      { key: 'expired', label: '已过期', test: function (d) { return d < 0; } }
    ];
    var bucketStats = buckets.map(function (b) {
      var list = act.filter(function (c) { return b.test(E.renewalInfo(c.expiry, today()).daysLeft); });
      return { label: b.label, count: list.length, amount: list.reduce(function (a, c) { return a + c.annualFee; }, 0) };
    });
    var maxBucket = Math.max.apply(null, bucketStats.map(function (b) { return b.count; }).concat([1]));

    var todos = [];
    if (pending.length) todos.push({ ico: 'lock', cls: 'warn', title: '有 ' + pending.length + ' 张报价单等 G1 审批', meta: fmtMoney(pendingAmount) + ' 合同额 · 审批后才可对客', action: '<button class="btn btn-outline btn-sm" data-action="open-quote" data-id="' + pending[0].id + '">去审批</button>' });
    act.forEach(function (c) {
      var info = E.renewalInfo(c.expiry, today());
      if (info.daysLeft <= 7 && info.daysLeft >= 0 && !c.reminders[7]) {
        todos.push({ ico: 'clock', cls: 'danger', title: c.name + ' 距到期 ' + info.daysLeft + ' 天', meta: '7 天提醒还没发 · 年费 ' + fmtMoney(c.annualFee), action: '<button class="btn btn-outline btn-sm" data-action="send-reminder" data-id="' + c.id + '" data-days="7">发提醒</button>' });
      }
    });
    st.customers.filter(function (c) { return c.status === 'active' && E.renewalInfo(c.expiry, today()).daysLeft < 0; }).forEach(function (c) {
      todos.push({ ico: 'alert', cls: 'danger', title: c.name + ' 已过期 ' + Math.abs(E.renewalInfo(c.expiry, today()).daysLeft) + ' 天', meta: '年费 ' + fmtMoney(c.annualFee) + ' · 未续费', action: '<button class="btn btn-outline btn-sm" data-action="open-customer" data-id="' + c.id + '">去处理</button>' });
    });
    if (failedContent) todos.push({ ico: 'alert', cls: 'warn', title: '内容发布有 ' + failedContent + ' 条失败', meta: '登录态失效，已进异常队列', action: '<a class="btn btn-outline btn-sm" href="#/content">去重试</a>' });
    if (newLeads) todos.push({ ico: 'inbox', cls: 'info', title: newLeads + ' 条新线索已自动欢迎', meta: '7 天培育序列进行中', action: '<a class="btn btn-outline btn-sm" href="#/leads">看线索</a>' });
    if (!todos.length) todos.push({ ico: 'check', cls: 'ok', title: '今天没有待处理事项', meta: '报价、续费、内容队列都清空了', action: '' });

    var renew = act.filter(function (c) { return E.renewalInfo(c.expiry, today()).daysLeft <= 90; });
    var funnel = [
      { label: '在管客户', n: act.length, pct: 100 },
      { label: '90 天内到期', n: renew.length, pct: act.length ? renew.length / act.length * 100 : 0 },
      { label: '已发续费提醒', n: renew.filter(function (c) { return c.reminders[90] || c.reminders[60] || c.reminders[30] || c.reminders[7]; }).length, pct: renew.length ? renew.filter(function (c) { return c.reminders[90] || c.reminders[60] || c.reminders[30] || c.reminders[7]; }).length / renew.length * 100 : 0 },
      { label: '报价中 / 已出报价', n: act.filter(function (c) { return c.stage === '报价中' || c.stage === '续费中'; }).length, pct: renew.length ? act.filter(function (c) { return c.stage === '报价中' || c.stage === '续费中'; }).length / renew.length * 100 : 0 },
      { label: '已续费', n: act.filter(function (c) { return c.stage === '已续费'; }).length, pct: renew.length ? act.filter(function (c) { return c.stage === '已续费'; }).length / renew.length * 100 : 0 }
    ];

    var byFamily = {};
    act.forEach(function (c) {
      byFamily[c.family] = byFamily[c.family] || { revenue: 0, net: 0, count: 0 };
      var n = customerNet(c);
      byFamily[c.family].revenue += n.revenueExTax;
      byFamily[c.family].net += n.netProfit;
      byFamily[c.family].count++;
    });
    var familyRows = Object.keys(byFamily).map(function (k) { return { name: k, d: byFamily[k] }; });
    var maxFamily = Math.max.apply(null, familyRows.map(function (f) { return f.d.net; }).concat([1]));

    var recent = st.audit.slice(0, 6);

    return '' +
      '<section class="hero" aria-labelledby="heroTitle">' +
        '<div class="hero-main">' +
          '<p class="hero-eyebrow">腾讯云 / WorkBuddy 渠道商中台</p>' +
          '<h2 id="heroTitle"><span class="hl">这一单最低能报多少，</span><span class="hl"><em>先算清楚再开口</em></span></h2>' +
          '<p>把标价、成本、返佣、预付、账期和税放进同一个算式，反推最低成交价；报价单三档、G1 审批锁单、续费提醒和内容线索都在这张工作台上。报价算错一单，比少一个客户更贵。</p>' +
          '<div class="hero-actions">' +
            '<a class="btn btn-light btn-lg" href="#/quote">' + icon('calc') + '算这一单</a>' +
            '<a class="btn btn-ghost-light btn-lg" href="#/customers?filter=30">' + icon('clock') + '看续费风险</a>' +
          '</div>' +
          '<div class="hero-stats">' +
            '<div class="hero-stat"><strong>' + act.length + '</strong><span>在管客户</span></div>' +
            '<div class="hero-stat"><strong>' + fmtMoney(annual) + '</strong><span>年费盘（含税）</span></div>' +
            '<div class="hero-stat"><strong>' + fmtPct(netMargin, 1) + '</strong><span>综合净利率</span></div>' +
            '<div class="hero-stat"><strong>' + due7 + '</strong><span>7 天内到期</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="hero-calc" aria-label="快速测算">' +
          '<h3>' + icon('spark') + '60 秒算一单</h3>' +
          '<p class="sub">按公司默认口径（返佣 5%、预付 30%、账期 60 天）估算。</p>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="qList">标价（含税）</label><input class="input num" id="qList" type="number" min="0" step="1000" value="' + quick.listAmount + '" data-action="quick-calc" data-q="listAmount"></div>' +
            '<div class="field"><label for="qCost">厂商成本（含税）</label><input class="input num" id="qCost" type="number" min="0" step="1000" value="' + quick.unitCost + '" data-action="quick-calc" data-q="unitCost"></div>' +
            '<div class="field span-2"><label for="qTarget">目标净利率</label><div class="input-affix"><input class="input num" id="qTarget" type="number" min="0" max="90" step="1" value="' + Math.round(quick.targetMargin * 100) + '" data-action="quick-calc" data-q="targetMarginPct"><span class="affix">%</span></div></div>' +
          '</div>' +
          '<div id="quickOut">' + quickResultHTML() + '</div>' +
          '<div class="foot"><span>完整测算含 12 项参数与三档报价</span><button class="btn btn-primary btn-sm" type="button" data-action="quick-to-quote">打开完整测算' + icon('arrow') + '</button></div>' +
        '</div>' +
      '</section>' +

      '<div class="kpis">' +
        '<div class="stat"><div class="stat-label">本季净收入（预估）<span>' + icon('report') + '</span></div><div class="stat-value">' + fmtMoney(net) + '</div><div class="stat-foot"><span class="up">' + fmtPct(netMargin, 1) + '</span> 净利率 · ' + act.length + ' 个在管客户</div></div>' +
        '<div class="stat"><div class="stat-label">待 G1 审批<span>' + icon('lock') + '</span></div><div class="stat-value">' + pending.length + ' 张</div><div class="stat-foot">' + (pending.length ? '涉及合同额 ' + fmtMoney(pendingAmount) : '没有卡在审批的报价') + '</div></div>' +
        '<div class="stat"><div class="stat-label">30 天内到期<span>' + icon('clock') + '</span></div><div class="stat-value">' + due30 + ' 家</div><div class="stat-foot">' + (expiredCount ? expiredCount + ' 家已过期' : (minDays != null ? '最近 ' + minDays + ' 天后到期' : '暂无近期到期')) + (expiredCount && minDays != null ? ' · 最近 ' + minDays + ' 天后到期' : '') + '</div></div>' +
        '<div class="stat"><div class="stat-label">内容异常队列<span>' + icon('send') + '</span></div><div class="stat-value">' + failedContent + ' 条</div><div class="stat-foot">' + (failedContent ? '登录态失效，需重试' : '四平台台账正常') + '</div></div>' +
      '</div>' +

      '<div class="grid-2">' +
        '<div class="card"><div class="card-head"><div><h3>续费到期日历</h3><div class="sub">在管客户按剩余天数分桶，金额为年费（含税）</div></div><a class="btn btn-ghost btn-sm" href="#/customers">全部客户' + icon('arrow') + '</a></div>' +
          '<div class="card-body"><div class="bars">' +
            bucketStats.map(function (b) {
              var cls = b.label === '已过期' ? 'red' : (b.label === '7 天内' ? 'warn' : (b.label === '8–30 天' ? 'teal' : ''));
              return '<div class="bar-row"><span class="bar-label">' + b.label + '</span><span class="bar-track"><span class="bar-fill ' + cls + '" style="width:' + Math.max(2, b.count / maxBucket * 100) + '%"></span></span><span class="bar-value">' + b.count + ' 家 · ' + fmtMoney(b.amount / 10000, 1) + '万</span></div>';
            }).join('') +
          '</div>' +
          '<div class="divider"></div>' +
          '<div class="row wrap" style="gap:14px;font-size:12px;color:var(--muted)">' +
            '<span>共 ' + act.length + ' 家在管</span><span>·</span><span>' + renew.length + ' 家进入 90 天续费窗口</span><span>·</span><span>' + fmtMoney(annual) + ' 年费盘</span>' +
          '</div>' +
          '</div></div>' +
        '<div class="card"><div class="card-head"><div><h3>今天要做的 ' + todos.length + ' 件事</h3><div class="sub">按紧急度排，点一下直接处理</div></div></div>' +
          '<ul class="todo-list">' + todos.slice(0, 5).map(function (t) {
            return '<li class="todo"><span class="todo-ico ' + t.cls + '">' + icon(t.ico) + '</span><div class="grow"><div class="todo-title">' + esc(t.title) + '</div><div class="todo-meta">' + esc(t.meta) + '</div></div><div class="todo-action">' + t.action + '</div></li>';
          }).join('') + '</ul></div>' +
      '</div>' +

      '<div class="grid-2 mt-4">' +
        '<div class="card"><div class="card-head"><div><h3>续费漏斗</h3><div class="sub">从在管客户到最终续费，哪一步在漏</div></div></div><div class="card-body"><div class="funnel">' +
          funnel.map(function (f) {
            return '<div class="funnel-step" style="position:relative;overflow:hidden"><span>' + f.label + '</span><span class="n">' + f.n + '</span><span class="pct">' + Math.round(f.pct) + '%</span><span class="funnel-bar" style="width:' + Math.max(3, f.pct) + '%;position:absolute;left:0;bottom:0"></span></div>';
          }).join('') +
        '</div></div></div>' +
        '<div class="card"><div class="card-head"><div><h3>净收入结构</h3><div class="sub">按代理产品线拆分，返佣与资金成本已扣</div></div></div><div class="card-body"><div class="bars">' +
          familyRows.map(function (f) {
            return '<div class="bar-row"><span class="bar-label">' + esc(f.name) + '</span><span class="bar-track"><span class="bar-fill teal" style="width:' + Math.max(4, f.d.net / maxFamily * 100) + '%"></span></span><span class="bar-value">' + fmtMoney(f.d.net) + '</span></div>';
          }).join('') +
          '<div class="bar-row"><span class="bar-label">合计</span><span class="bar-track"><span class="bar-fill" style="width:100%"></span></span><span class="bar-value">' + fmtMoney(net) + '</span></div>' +
        '</div><p class="help mt-3">净收入 = 不含税收入 − 不含税成本 + 厂商返佣 − 资金占用 − 交付成本。通用 CRM 不会替你算这一层。</p></div></div>' +
      '</div>' +

      '<div class="card mt-4"><div class="card-head"><div><h3>最近动作</h3><div class="sub">报价、审批、续费、线索、内容都留痕</div></div></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>明细</th></tr></thead><tbody>' +
          recent.map(function (a) {
            return '<tr><td class="nowrap muted">' + esc(a.at) + '</td><td class="nowrap">' + esc(a.actor) + '</td><td class="nowrap">' + esc(a.action) + '</td><td class="muted">' + esc(a.detail) + '</td></tr>';
          }).join('') +
        '</tbody></table></div></div>';
  }

  /* ---------------- quote engine view ---------------- */
  function defaultDraft() {
    var s = Store.state.settings;
    return {
      customerName: '杭州云启数字科技有限公司',
      product: '腾讯云 CVM 包年 · 40 台',
      seats: 40,
      listAmount: 228000,
      unitCost: 158000,
      discount: 0.86,
      vatRate: s.vatRate,
      rebateRate: s.rebateRate,
      prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays,
      capitalRate: s.capitalRate,
      deliveryCost: 3000,
      targetMargin: s.targetMargin,
      note: '',
      kbRef: null,
      reqRef: null
    };
  }
  function getDraft() {
    if (!draft) draft = defaultDraft();
    return draft;
  }

  /* ---------- 腾讯云机型价选型（知识库 → 报价引擎） ---------- */
  function cvmData() {
    var raw = root.CloudDeskKbCvm;
    if (!raw || !Array.isArray(raw.regions) || !raw.regions.length) return null;
    return raw;
  }
  function cvmFamilies(region) {
    var seen = {}, out = [];
    ((region && region.rows) || []).forEach(function (r) {
      if (!seen[r[0]]) { seen[r[0]] = 1; out.push(r[0]); }
    });
    return out;
  }
  var CVM_TERMS = { month: { label: '包月', idx: 7 }, year: { label: '包年', idx: 8 }, y3: { label: '3 年', idx: 9 }, y5: { label: '5 年', idx: 10 } };
  function cvmPickState() {
    var data = cvmData();
    if (!data) return null;
    var st = CD.ui.cvmPick || {};
    var region = null;
    for (var i = 0; i < data.regions.length; i++) if (data.regions[i].name === st.region) region = data.regions[i];
    if (!region) region = data.regions.filter(function (r) { return r.name === '广州'; })[0] || data.regions[0];
    var fams = cvmFamilies(region);
    var family = fams.indexOf(st.family) >= 0 ? st.family : fams[0];
    var specs = (region.rows || []).filter(function (r) { return r[0] === family; });
    var spec = specs.filter(function (r) { return r[1] === st.spec; })[0] || specs[0];
    var term = CVM_TERMS[st.term] ? st.term : 'year';
    var qty = Math.max(1, Math.round(Number(st.qty) || 1));
    var purchase = clamp(Number(st.purchase) || 0.85, 0.1, 1.5);
    return { data: data, region: region, fams: fams, family: family, specs: specs, spec: spec, term: term, qty: qty, purchase: purchase };
  }
  function cvmTermPrice(row, term) {
    if (!row) return 0;
    return Number(row[CVM_TERMS[term].idx]) || 0;
  }
  function cvmPickPreviewHTML(st) {
    if (!st || !st.spec) return '<div class="empty" style="padding:18px">该系列暂无可售规格</div>';
    var row = st.spec;
    var unit = cvmTermPrice(row, st.term);
    var list = Math.round(unit * st.qty);
    var cost = Math.round(list * st.purchase);
    var money = function (v) { return v > 0 ? fmtMoney(v, v < 1000 ? 2 : 0) : '—'; };
    return '<div class="kv-list" style="margin-top:12px">' +
        '<div><span>官方包月</span><strong>' + money(Number(row[7])) + '</strong></div>' +
        '<div><span>官方包年</span><strong>' + money(Number(row[8])) + '</strong></div>' +
        '<div><span>官方 3 年</span><strong>' + money(Number(row[9])) + '</strong></div>' +
        '<div><span>官方 5 年</span><strong>' + money(Number(row[10])) + '</strong></div>' +
        '<div><span>本单标价（' + esc(CVM_TERMS[st.term].label) + ' × ' + st.qty + ' 台）</span><strong>' + money(list) + '</strong></div>' +
        '<div><span>渠道成本（进货 ' + fmtPct(st.purchase, 0) + '）</span><strong>' + money(cost) + '</strong></div>' +
      '</div>' +
      '<p class="help mt-2">价格来自报价知识库：' + esc(st.region.name) + ' / ' + esc(st.region.zone || '—') + ' / 快照 ' + esc(st.data.capturedAt) + '。带入后可在报价单里改成交折扣。</p>';
  }
  function openCvmPicker() {
    var st = cvmPickState();
    if (!st) { toast('报价知识库还没有加载机型价，请刷新页面', 'err'); return; }
    var opt = function (v, label, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    var regionOpts = st.data.regions.map(function (r) { return opt(r.name, r.name + '（' + ((r.rows || []).length) + '）', st.region.name); }).join('');
    var famOpts = st.fams.map(function (f) { return opt(f, f, st.family); }).join('');
    var specOpts = st.specs.map(function (r) { return opt(r[1], r[1] + ' · ' + r[2], st.spec ? st.spec[1] : ''); }).join('');
    var termOpts = Object.keys(CVM_TERMS).map(function (k) { return opt(k, CVM_TERMS[k].label, st.term); }).join('');
    openModal({
      title: '从腾讯云机型价目选型',
      sub: '不同地域、机型和核数的官方价不同；选完带出标价与渠道成本',
      size: 'wide',
      body: '<div class="form-grid">' +
          '<div class="field"><label for="pickRegion">地域</label><select class="select" id="pickRegion">' + regionOpts + '</select></div>' +
          '<div class="field"><label for="pickFamily">机型系列</label><select class="select" id="pickFamily">' + famOpts + '</select></div>' +
          '<div class="field"><label for="pickSpec">规格（核 / 内存）</label><select class="select" id="pickSpec">' + specOpts + '</select></div>' +
          '<div class="field"><label for="pickTerm">计费周期</label><select class="select" id="pickTerm">' + termOpts + '</select></div>' +
          '<div class="field"><label for="pickQty">数量（台）</label><input class="input num" id="pickQty" type="number" min="1" step="1" value="' + st.qty + '"></div>' +
          '<div class="field"><label for="pickPurchase">渠道进货折扣</label><div class="input-affix"><input class="input num" id="pickPurchase" type="number" min="10" max="150" step="0.5" value="' + Math.round(st.purchase * 1000) / 10 + '"><span class="affix">%</span></div><span class="help">按官方价折算厂商成本，可按实际渠道折扣改</span></div>' +
        '</div>' +
        '<div id="cvmPickPreview">' + cvmPickPreviewHTML(st) + '</div>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn btn-primary" type="button" data-action="apply-cvm-pick">' + icon('check') + '带入报价</button>'
    });
  }


  document.addEventListener('change', function (e) {
    if (!e.target || !e.target.id) return;
    var st = CD.ui.cvmPick;
    if (e.target.id === 'pickRegion') { st.region = e.target.value; st.family = ''; st.spec = ''; openCvmPicker(); }
    else if (e.target.id === 'pickFamily') { st.family = e.target.value; st.spec = ''; openCvmPicker(); }
    else if (e.target.id === 'pickSpec') { st.spec = e.target.value; openCvmPicker(); }
    else if (e.target.id === 'pickTerm') { st.term = e.target.value; openCvmPicker(); }
  });

  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.id) return;
    var st = CD.ui.cvmPick;
    if (!st) return;
    if (e.target.id === 'pickQty') { st.qty = Math.max(1, Math.round(num(e.target.value) || 1)); var box = document.getElementById('cvmPickPreview'); if (box) box.innerHTML = cvmPickPreviewHTML(cvmPickState()); }
    else if (e.target.id === 'pickPurchase') { st.purchase = clamp(num(e.target.value) / 100, 0.1, 1.5); var box2 = document.getElementById('cvmPickPreview'); if (box2) box2.innerHTML = cvmPickPreviewHTML(cvmPickState()); }
  });


  /* ---------- 客户诉求文档 → 报价参数 ---------- */
  function readDocxText(file) {
    function inflateRaw(bytes) {
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('浏览器不支持 docx 解压，请直接粘贴文字'));
      var ds = new DecompressionStream('deflate-raw');
      return new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer().then(function (b) { return new Uint8Array(b); });
    }
    function entryBytes(buf, name) {
      var u8 = new Uint8Array(buf), dv = new DataView(buf), eocd = -1;
      for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) return Promise.reject(new Error('不是有效的 docx 文件'));
      var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true);
      for (var n = 0; n < count; n++) {
        if (dv.getUint32(off, true) !== 0x02014b50) break;
        var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
        var nlen = dv.getUint16(off + 28, true), elen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
        var loff = dv.getUint32(off + 42, true);
        var fn = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nlen));
        if (fn === name) {
          if (dv.getUint32(loff, true) !== 0x04034b50) break;
          var ln = dv.getUint16(loff + 26, true), le = dv.getUint16(loff + 28, true), dOff = loff + 30 + ln + le;
          var data = u8.subarray(dOff, dOff + csize);
          if (method === 0) return Promise.resolve(data);
          if (method === 8) return inflateRaw(data);
          break;
        }
        off += 46 + nlen + elen + clen;
      }
      return Promise.reject(new Error('docx 里找不到正文'));
    }
    return file.arrayBuffer().then(function (buf) {
      return entryBytes(buf, 'word/document.xml');
    }).then(function (bytes) {
      var xml = new TextDecoder('utf-8').decode(bytes);
      var doc = new DOMParser().parseFromString(xml, 'application/xml');
      var ps = doc.getElementsByTagName('w:p'), lines = [];
      for (var i = 0; i < ps.length; i++) {
        var ts = ps[i].getElementsByTagName('w:t'), s = '';
        for (var j = 0; j < ts.length; j++) s += ts[j].textContent;
        if (s) lines.push(s);
      }
      return lines.join('\n');
    });
  }

  function readReqFile(file) {
    var name = String(file.name || '').toLowerCase();
    if (/\.docx$/.test(name)) return readDocxText(file);
    if (/\.pdf$/.test(name)) return Promise.reject(new Error('PDF 暂不支持，请复制文字或转成 docx'));
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('文件读取失败')); };
      r.readAsText(file);
    });
  }

  function parseCpuMem(text) {
    var m = text.match(/(\d{1,3})\s*(?:核|vCPU|vcpu|C)\s*[\/\s]?\s*(\d{1,4})\s*(?:G|GB|GiB)\b/i);
    if (!m) return null;
    return Number(m[1]) + '核' + Number(m[2]) + 'GB';
  }

  function parseRequirement(text, ai) {
    ai = ai || {};
    var data = cvmData();
    if (!data) throw new Error('报价知识库机型价还没加载，请刷新页面');
    var t = String(text || '').replace(/\r/g, '');
    var customer = '';
    var cm = t.match(/(?:客户名称|客户|甲方|公司名称|单位名称)\s*[：:]\s*([^\n，,。；;]{2,40})/);
    if (!cm) cm = t.match(/(?:客户|甲方)\s*(?:是|为)\s*([^\n，,。；;]{2,40})/);
    if (cm) customer = cm[1].trim();
    if (!customer) {
      var cc = t.match(/([\u4e00-\u9fa5A-Za-z0-9（）()]{2,40}(?:股份有限公司|有限公司|科技有限公司|集团有限公司|集团))/);
      if (cc) customer = cc[1].trim();
    }
    if (ai.customer) customer = String(ai.customer);

    var region = null;
    var clean = function (n) { return n.replace('（惠）', ''); };
    for (var i = 0; i < data.regions.length; i++) {
      if (t.indexOf(clean(data.regions[i].name)) >= 0) { region = data.regions[i]; break; }
    }
    if (!region && /香港/.test(t)) region = data.regions.filter(function (r) { return r.name.indexOf('香港') >= 0; })[0];
    if (!region) region = data.regions.filter(function (r) { return r.name === '广州'; })[0] || data.regions[0];
    if (ai.region) {
      for (var aiRi = 0; aiRi < data.regions.length; aiRi++) {
        if (clean(data.regions[aiRi].name).indexOf(String(ai.region).replace('（惠）', '')) >= 0 || String(ai.region).indexOf(clean(data.regions[aiRi].name)) >= 0) { region = data.regions[aiRi]; break; }
      }
    }

    var qm = t.match(/(\d{1,4})\s*(?:台|节点|实例|个)/) || t.match(/(?:数量|台数)[：:\s]*(\d{1,4})/);
    var qty = qm ? Math.max(1, Number(qm[1])) : 1;
    if (ai.qty) qty = Math.max(1, Math.min(10000, Number(ai.qty)));

    var term = 'year';
    if (/(5\s*年|五年)/.test(t)) term = 'y5';
    else if (/(3\s*年|三年)/.test(t)) term = 'y3';
    else if (/(包月|月付|按月|每月)/.test(t)) term = 'month';
    else if (/(包年|年付|按年|一年|1\s*年)/.test(t)) term = 'year';
    if (CVM_TERMS[ai.term] && !/(5\s*年|五年|3\s*年|三年|包月|月付|按月|每月|包年|年付|按年|一年|1\s*年)/.test(t)) term = ai.term;

    var budget = 0;
    var bm = t.match(/预算[^\d]{0,8}([0-9]+(?:\.[0-9]+)?)\s*(万|w|元)/i);
    if (bm) budget = Number(bm[1]) * (/万|w/i.test(bm[2]) ? 10000 : 1);
    if (ai.budgetYuan) budget = Math.max(0, Number(ai.budgetYuan));
    var delivery = (/(迁移|实施|驻场|部署|割接)/.test(t) || ai.delivery === true) ? 3000 : 0;

    var spec = null, regionForSpec = region;
    if (ai.specCode) {
      var aiCode = String(ai.specCode).toUpperCase();
      for (var ar = 0; ar < data.regions.length && !spec; ar++) {
        for (var ac = 0; ac < data.regions[ar].rows.length; ac++) {
          if (String(data.regions[ar].rows[ac][1]).toUpperCase() === aiCode) { spec = data.regions[ar].rows[ac]; regionForSpec = data.regions[ar]; break; }
        }
      }
    }
    var sm = t.match(/\b((?:SA9e|SA9|S9e|S9pro|S9|SA5|S8|SA4|SA3|SA2|S6|S5|S4|S3|S2|MA9m|MA9e|MA9|M9e|M9pro|M9|MA5|M8|M6|M5|M4|MA4|MA3|MA2|C6|C5|C4)\.(?:[A-Z0-9]+))\b/i);
    if (sm) {
      var code = sm[1].toUpperCase();
      var hit = null;
      for (var ri = 0; ri < data.regions.length && !hit; ri++) {
        for (var rj = 0; rj < data.regions[ri].rows.length; rj++) {
          if (String(data.regions[ri].rows[rj][1]).toUpperCase() === code) { hit = data.regions[ri].rows[rj]; regionForSpec = data.regions[ri]; break; }
        }
      }
      if (hit) spec = hit;
    }
    if (!spec && (ai.family || ai.cpuMem)) {
      var aiFam = String(ai.family || '').toUpperCase();
      var aiCpu = ai.cpuMem ? String(ai.cpuMem).replace(/G(B|iB)?$/i, 'GB') : parseCpuMem(t);
      if (!/GB$/.test(aiCpu)) aiCpu = aiCpu.replace(/G$/, 'GB');
      var aiRows = regionForSpec.rows.filter(function (r) {
        var okCpu = !aiCpu || r[2] === aiCpu;
        var okFam = !aiFam || r[0].toUpperCase().indexOf(aiFam) >= 0;
        return okCpu && okFam;
      });
      if (aiRows.length) spec = aiRows[0];
    }
    if (!spec) {
      var fm = t.match(/\b(SA9e|SA9|S9e|S9pro|S9|SA5|S8|SA4|SA3|SA2|S6|S5|S4|S3|S2|MA9m|MA9e|MA9|M9e|M9pro|M9|MA5|M8|M6|M5|M4|MA4|MA3|MA2|C6|C5|C4)\b/i);
      var cpuMem = parseCpuMem(t);
      if (cpuMem) {
        var rows = regionForSpec.rows;
        var cand = rows.filter(function (r) { return r[2] === cpuMem; });
        if (fm) cand = cand.filter(function (r) { return r[0].toUpperCase().indexOf(fm[1].toUpperCase()) >= 0; });
        var prefer = ['标准型SA9', '标准型S9', '标准型SA5', '标准型S5'];
        cand.sort(function (a, b) { return (prefer.indexOf(a[0]) < 0 ? 9 : prefer.indexOf(a[0])) - (prefer.indexOf(b[0]) < 0 ? 9 : prefer.indexOf(b[0])); });
        if (cand.length) spec = cand[0];
      }
    }
    if (!spec && ai.type !== 'workbuddy' && !/WorkBuddy/i.test(t)) {
      throw new Error('没识别到机型/核数。请在文档里写明，例如「SA9 4核8GB 40台 包年」，或包含 WorkBuddy 坐席数。');
    }

    var d = getDraft();
    var product, list, cost, ref, summary, unit, purchase = 0.85;
    if (spec) {
      region = regionForSpec;
      unit = Number(spec[CVM_TERMS[term].idx]) || 0;
      if (!(unit > 0)) throw new Error('该机型在「' + CVM_TERMS[term].label + '」周期没有价格，请换个周期');
      list = Math.round(unit * qty);
      cost = Math.round(list * purchase);
      product = '腾讯云 CVM ' + spec[1] + ' · ' + spec[2] + ' · ' + region.name + ' · ' + CVM_TERMS[term].label + ' · ' + qty + ' 台';
      ref = { spec: spec[1], cpu: spec[2], region: region.name, zone: region.zone || '', term: CVM_TERMS[term].label, unit: unit, qty: qty, purchase: purchase, capturedAt: data.capturedAt, unitLabel: '台' };
      summary = (customer || '未识别客户') + ' · ' + spec[1] + ' ' + spec[2] + ' · ' + region.name + ' · ' + CVM_TERMS[term].label + ' × ' + qty + ' 台';
    } else {
      var plan = /专享版/.test(t) || /专享/.test(String(ai.family || '')) ? { name: '企业专享版', month: 316, year: 3792 } : { name: '企业旗舰版', month: 198, year: 2376 };
      var wm = t.match(/(\d{1,5})\s*(?:个)?\s*(?:坐席|席位|人)/);
      if (wm) qty = Math.max(1, Number(wm[1]));
      var years = term === 'y3' ? 3 : term === 'y5' ? 5 : 1;
      unit = (term === 'month' ? plan.month : plan.year) * years;
      list = Math.round(unit * qty);
      cost = Math.round(list * purchase);
      product = 'WorkBuddy ' + plan.name + ' · ' + (term === 'month' ? '包月' : (term === 'y3' ? '3 年' : term === 'y5' ? '5 年' : '包年')) + ' · ' + qty + ' 坐席';
      ref = { spec: plan.name, cpu: '坐席', region: 'WorkBuddy', zone: '官方订阅价', term: term === 'month' ? '包月' : '订阅', unit: unit, qty: qty, purchase: purchase, capturedAt: '2026-11-30', unitLabel: '坐席' };
      summary = (customer || '未识别客户') + ' · WorkBuddy ' + plan.name + ' · ' + qty + ' 坐席';
    }

    var discount = budget > 0 && list > 0 ? clamp(budget / list, 0.4, 1) : 1;
    if (budget > 0) summary += ' · 识别预算 ' + fmtMoney(budget) + ' · 建议折扣 ' + fmtPct(discount, 1);
    return { customer: customer, product: product, qty: qty, list: list, cost: cost, delivery: delivery, discount: discount, ref: ref, summary: summary };
  }

  function parseRequirementSmart(text) {
    function local(ai) {
      var p = parseRequirement(text, ai || {});
      p.source = ai ? '大模型识别' : '本地规则';
      return p;
    }
    if (!CD.bridge || !CD.bridge.ai()) return Promise.resolve(local(null));
    return CD.bridge.call('/parse-requirement', { method: 'POST', timeout: 50000, body: { text: text.slice(0, 20000) } })
      .then(function (res) {
        var ai = res && res.result;
        if (!ai || ai.error) return local(null);
        try { return local(ai); }
        catch (e) { return local(null); }
      })
      .catch(function () { return local(null); });
  }

  function applyRequirement(p) {
    var d = getDraft();
    if (p.customer) d.customerName = p.customer;
    d.product = p.product;
    d.seats = p.qty;
    d.listAmount = p.list;
    d.unitCost = p.cost;
    d.deliveryCost = p.delivery;
    d.discount = p.discount;
    d.kbRef = p.ref;
    d.reqRef = { summary: p.summary, at: new Date().toLocaleString('zh-CN', { hour12: false }), source: p.source || '本地规则' };
    refresh();
  }

  function openReqImport(text) {
    openModal({
      title: '上传客户诉求，自动生成报价参数',
      sub: '支持粘贴文本，或上传 .txt / .md / .csv / .docx；识别客户、机型、核数、数量、周期和预算',
      size: 'wide',
      body: '<div class="field"><label for="reqText">客户诉求原文</label><textarea class="textarea" id="reqText" rows="10" placeholder="例：杭州某某科技有限公司续费腾讯云 CVM，SA9 4核8GB 共 40 台，包年，预算 8 万元，需要迁移实施。">' + esc(text || '') + '</textarea></div>' +
        '<div class="row wrap mt-3"><input class="input" type="file" id="reqFile" accept=".txt,.md,.csv,.docx" style="max-width:380px"><span class="help">docx 在浏览器本地解析，不上传；PDF 请复制文字</span></div>' +
        '<div class="callout mt-3">' + icon('spark') + '<div>识别后自动填入客户、产品、数量、标价、渠道成本和建议折扣；你再调整成交折扣，就能生成报价单。<br><span class="tiny muted">' + (CD.bridge && CD.bridge.ai() ? '大模型已连接：优先用 AI 抽取字段，价格仍按官方价目表计算。' : (/^https:$/.test(location.protocol) ? '当前是 https 页面，浏览器会拦截 http 能力服务，先用本地规则；要用大模型请打开 <a href="http://101.200.189.184/clouddesk/" target="_blank" rel="noopener">服务器版</a>。' : '大模型未连接：先用本地规则抽取；在设置里连上能力服务后会自动改用大模型。')) + '</span></div></div>' +
        '<div id="reqHint"></div>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn btn-primary" type="button" data-action="req-parse">' + icon('spark') + '识别并生成参数</button>'
    });
  }

  document.addEventListener('change', function (e) {
    if (!e.target || e.target.id !== 'reqFile') return;
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    readReqFile(file).then(function (text) {
      var box = document.getElementById('reqText');
      if (box) box.value = text;
      var hint = document.getElementById('reqHint');
      if (hint) hint.innerHTML = '<p class="help mt-2">已读取 ' + esc(file.name) + '，共 ' + text.length + ' 字；点「识别并生成参数」。</p>';
    }).catch(function (err) { toast(err.message || '文件读取失败', 'err'); });
  });

  function quoteResultHTML(d) {
    var r = E.calcQuote(d);
    var tiers = E.computeTiers(d);
    var s = Store.state.settings;
    var below = r.floorAmount != null && r.dealAmount < r.floorAmount;
    var lowMargin = r.netMargin < s.minMargin;
    var marginPct = clamp(r.netMargin / 0.4 * 100, 0, 100);
    var meterCls = r.netMargin >= d.targetMargin ? '' : (r.netMargin >= s.minMargin ? 'warn' : 'danger');

    var risk;
    if (!r.floorAmount) {
      risk = '<div class="risk-box risk-danger">' + icon('alert') + '<div><b>底价无解。</b>' + esc(r.floorError) + '</div></div>';
    } else if (below) {
      risk = '<div class="risk-box risk-danger">' + icon('alert') + '<div><b>低于底线 ' + fmtMoney(r.floorAmount - r.dealAmount) + '。</b>提交后不会自动锁单，必须 G1 审批并留下理由。</div></div>';
    } else if (lowMargin) {
      risk = '<div class="risk-box risk-warn">' + icon('warning') + '<div><b>净利率低于公司红线 ' + fmtPct(s.minMargin, 0) + '。</b>可以生成，但要走 G1 审批。</div></div>';
    } else {
      risk = '<div class="risk-box risk-ok">' + icon('shield') + '<div><b>高于底线，可自动锁单。</b>生成后记录价格快照，客户版不含成本与净收入。</div></div>';
    }

    return '<div class="result-hero">' +
        '<div class="between"><span class="rh-label">最低成交价（含税）</span><span class="tag" style="background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2);color:#dbe3f2">净利反推</span></div>' +
        '<div class="rh-big">' + (r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解') + '</div>' +
        '<div class="rh-sub">' + (r.floorAmount != null ? '相当于标价的 ' + fmtPct(r.floorDiscount, 1) + ' · 目标净利率 ' + fmtPct(d.targetMargin, 0) : esc(r.floorError)) + '</div>' +
        '<div class="rh-grid">' +
          '<div><span>本单成交价</span><strong>' + fmtMoney(r.dealAmount) + '</strong></div>' +
          '<div><span>本单净收入</span><strong>' + fmtMoney(r.netProfit) + '</strong></div>' +
          '<div><span>净利率</span><strong style="color:' + (lowMargin ? '#ffb4a8' : '#8be0bd') + '">' + fmtPct(r.netMargin, 1) + '</strong></div>' +
          '<div><span>资金占用</span><strong>' + fmtMoney(r.capitalCost) + '</strong></div>' +
        '</div>' +
      '</div>' +

      '<div class="card-body" style="padding:14px 16px">' +
        '<div class="meter"><div class="meter-head"><span>净利率 vs 目标 ' + fmtPct(d.targetMargin, 0) + '</span><span>' + fmtPct(r.netMargin, 1) + '</span></div>' +
        '<div class="meter-track"><span class="meter-fill ' + meterCls + '" style="width:' + marginPct + '%"></span></div>' +
        '<div class="meter-scale"><span>0%</span><span>20%</span><span>40%</span></div></div>' +
        '<div class="mt-4">' + risk + '</div>' +
        '<table class="breakdown mt-4"><tbody>' +
          '<tr><td>含税成交价</td><td>' + fmtMoney(r.dealAmount) + '</td></tr>' +
          '<tr><td>不含税收入 <span class="muted tiny">÷ ' + (1 + d.vatRate).toFixed(2) + '</span></td><td class="pos">' + fmtMoney(r.revenueExTax) + '</td></tr>' +
          '<tr><td>不含税成本</td><td class="neg">−' + fmtMoney(r.costExTax) + '</td></tr>' +
          '<tr><td>厂商返佣 <span class="muted tiny">' + fmtPct(d.rebateRate, 0) + ' × 成本</span></td><td class="pos">+' + fmtMoney(r.rebate) + '</td></tr>' +
          '<tr><td>资金占用 <span class="muted tiny">' + fmtPct(d.prepayRatio, 0) + ' 预付 / ' + d.paymentDays + ' 天</span></td><td class="neg">−' + fmtMoney(r.capitalCost) + '</td></tr>' +
          '<tr><td>交付成本</td><td class="neg">−' + fmtMoney(r.deliveryCost) + '</td></tr>' +
          '<tr class="total"><td>净收入</td><td>' + fmtMoney(r.netProfit) + '</td></tr>' +
        '</tbody></table>' +
        '<div class="mt-4"><div class="between" style="margin-bottom:6px"><span class="small" style="font-weight:600">回款计划</span><span class="tiny muted">合计 ' + fmtMoney(r.dealAmount) + '</span></div>' +
          r.paymentPlan.map(function (p) {
            return '<div class="between" style="font-size:12px;padding:5px 0;border-bottom:1px dashed var(--line-soft)"><span>' + esc(p.label) + ' · ' + esc(p.due) + '</span><span class="num">' + fmtMoney(p.amount) + '</span></div>';
          }).join('') +
        '</div>' +
        (tiers.length ? '<div class="mt-4"><div class="between" style="margin-bottom:6px"><span class="small" style="font-weight:600">三档报价预览</span><span class="tiny muted">点一档试算</span></div><div class="tier-grid">' +
          tiers.map(function (t) {
            var active = Math.abs(t.discount - d.discount) < 0.0005;
            return '<button type="button" class="tier ' + (active ? 'is-active' : '') + '" data-action="pick-tier" data-discount="' + t.discount + '"><span class="t-name">' + t.name + '</span><span class="t-price">' + fmtMoney(t.dealAmount) + '</span><span class="t-meta">净利率 ' + fmtPct(t.netMargin, 1) + (t.requiresG1 ? ' · 需 G1' : '') + '</span></button>';
          }).join('') + '</div></div>' : '') +
        '<div class="stack mt-4">' +
          '<button class="btn btn-primary btn-block btn-lg" type="button" data-action="gen-quote">' + icon('file') + '生成三档报价单</button>' +
          '<button class="btn btn-outline btn-block" type="button" data-action="save-draft">存为草稿，稍后再报</button>' +
        '</div>' +
        '<p class="help mt-2" style="text-align:center">生成后可打印客户版 PDF；成本、返佣与净收入不会出现在客户版上。</p>' +
      '</div>';
  }

  function renderQuote() {
    var d = getDraft();
    var s = Store.state.settings;
    var customers = Store.state.customers;
    return '<div class="quote-layout">' +
      '<div class="card form-card">' +
        '<div class="card-head"><div><h3>报价参数</h3><div class="sub">改一个数，右边底价和净收入立刻重算</div></div><span class="tag tag-strong">' + esc(s.company) + '</span></div>' +
        '<div class="form-section">' +
          '<div class="section-title"><span class="idx">1</span>客户与标的<span class="hint">客户版只显示这一层</span></div>' +
          '<div class="form-grid">' +
            '<div class="field span-2"><label for="fCustomer">客户名称<span class="req">*</span></label><input class="input" id="fCustomer" list="customerList" value="' + esc(d.customerName) + '" data-q="customerName" autocomplete="off"><datalist id="customerList">' + customers.map(function (c) { return '<option value="' + esc(c.name) + '">'; }).join('') + '</datalist></div>' +
            '<div class="field"><label for="fProduct">产品 / 资源包<span class="req">*</span></label><input class="input" id="fProduct" value="' + esc(d.product) + '" data-q="product"></div>' +
            '<div class="field"><label for="fSeats">坐席 / 数量</label><input class="input num" id="fSeats" type="number" min="0" step="1" value="' + (d.seats || 0) + '" data-q="seats"></div>' +
          '</div>' +
          '<div class="row wrap mt-3"><button class="btn btn-outline btn-sm" type="button" data-action="open-cvm-picker">' + icon('calc') + '从腾讯云机型价选</button><button class="btn btn-outline btn-sm" type="button" data-action="open-req-import">' + icon('file') + '上传客户诉求</button><span class="help">选机型或传一份客户需求，自动生成报价参数</span></div>' +
          (d.kbRef ? '<div class="callout kb-ref mt-3">' + icon('file') + '<div><b>官方价已带入</b> · ' + esc(d.kbRef.spec) + ' · ' + esc(d.kbRef.cpu) + ' · ' + esc(d.kbRef.region) + ' / ' + esc(d.kbRef.term) + ' ' + fmtMoney(d.kbRef.unit, 2) + ' × ' + d.kbRef.qty + ' ' + (d.kbRef.unitLabel || '台') + ' · 渠道进货 ' + fmtPct(d.kbRef.purchase, 0) + '<br><span class="tiny muted">快照 ' + esc(d.kbRef.capturedAt) + '；不同机型 / 地域价格不同，可在本单改成交折扣。</span></div></div>' : '') +
          (d.reqRef ? '<div class="callout kb-ref mt-3">' + icon('spark') + '<div><b>已按客户诉求生成参数</b> · ' + esc(d.reqRef.summary) + '<br><span class="tiny muted">识别方式：' + esc(d.reqRef.source || '本地规则') + '；请核对客户、机型、数量和预算，成交折扣可直接改，确认后生成报价单。</span></div></div>' : '') +
        '</div>' +
        '<div class="form-section">' +
          '<div class="section-title"><span class="idx">2</span>价格与成本<span class="hint">都用含税金额</span></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="fList">标价（含税）<span class="req">*</span></label><div class="input-affix"><input class="input num" id="fList" type="number" min="0" step="100" value="' + d.listAmount + '" data-q="listAmount"><span class="affix">元</span></div></div>' +
            '<div class="field"><label for="fCost">厂商成本（含税）<span class="req">*</span></label><div class="input-affix"><input class="input num" id="fCost" type="number" min="0" step="100" value="' + d.unitCost + '" data-q="unitCost"><span class="affix">元</span></div><span class="help">不确定成本？<a href="#/kb">按机型 / 核数查官方价</a></span></div>' +
            '<div class="field span-2"><label for="fDiscount">成交折扣</label><div class="range-row"><input id="fDiscount" type="range" min="40" max="110" step="0.5" value="' + Math.round(d.discount * 1000) / 10 + '" data-q="discountPct"><div class="input-affix" style="width:104px"><input class="input num" type="number" min="40" max="110" step="0.5" value="' + Math.round(d.discount * 1000) / 10 + '" data-q="discountPct"><span class="affix">%</span></div></div><span class="help">折扣 = 成交价 ÷ 标价。低于底价会进 G1 审批。</span></div>' +
            '<div class="field"><label for="fDelivery">交付成本</label><div class="input-affix"><input class="input num" id="fDelivery" type="number" min="0" step="100" value="' + d.deliveryCost + '" data-q="deliveryCost"><span class="affix">元</span></div><span class="help">实施、迁移、驻场等人力</span></div>' +
            '<div class="field"><label for="fTarget">目标净利率</label><div class="input-affix"><input class="input num" id="fTarget" type="number" min="0" max="90" step="1" value="' + Math.round(d.targetMargin * 1000) / 10 + '" data-q="targetMarginPct"><span class="affix">%</span></div><span class="help">底价按它反推，公司红线 ' + fmtPct(s.minMargin, 0) + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="form-section">' +
          '<div class="section-title"><span class="idx">3</span>回款与资金<span class="hint">账期越长，底价越高</span></div>' +
          '<div class="form-grid">' +
            '<div class="field"><label for="fPrepay">预付比例</label><div class="range-row"><input id="fPrepay" type="range" min="0" max="100" step="5" value="' + Math.round(d.prepayRatio * 100) + '" data-q="prepayPct"><div class="input-affix" style="width:96px"><input class="input num" type="number" min="0" max="100" step="5" value="' + Math.round(d.prepayRatio * 100) + '" data-q="prepayPct"><span class="affix">%</span></div></div></div>' +
            '<div class="field"><label for="fDays">账期</label><div class="input-affix"><input class="input num" id="fDays" type="number" min="0" max="365" step="5" value="' + d.paymentDays + '" data-q="paymentDays"><span class="affix">天</span></div></div>' +
            '<div class="field"><label for="fCapital">年化资金成本</label><div class="input-affix"><input class="input num" id="fCapital" type="number" min="0" max="50" step="0.5" value="' + Math.round(d.capitalRate * 1000) / 10 + '" data-q="capitalPct"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="fRebate">厂商返佣率</label><div class="input-affix"><input class="input num" id="fRebate" type="number" min="0" max="100" step="0.5" value="' + Math.round(d.rebateRate * 1000) / 10 + '" data-q="rebatePct"><span class="affix">%</span></div><span class="help">按成本含税计，季度结算</span></div>' +
            '<div class="field"><label for="fVat">增值税率</label><div class="input-affix"><input class="input num" id="fVat" type="number" min="0" max="30" step="1" value="' + Math.round(d.vatRate * 1000) / 10 + '" data-q="vatPct"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="fNote">本单备注</label><input class="input" id="fNote" value="' + esc(d.note || '') + '" data-q="note" placeholder="如：客户拿竞品报价压价"></div>' +
          '</div>' +
        '</div>' +
        '<div class="form-section" style="background:var(--surface-2)"><div class="row wrap" style="font-size:12px;color:var(--muted)">' + icon('shield') + '<span>价格快照会随报价单冻结，审批后不可改口径。</span><button class="btn btn-ghost btn-sm" type="button" data-action="reset-draft" style="margin-left:auto">重置为示例</button></div></div>' +
      '</div>' +
      '<aside class="result-panel card"><div id="quoteResultPanel">' + quoteResultHTML(d) + '</div></aside>' +
    '</div>';
  }

  function syncQuoteControls(d, except) {
    var spans = $$('[data-q="discountPct"]');
    spans.forEach(function (el) { if (el !== except && num(el.value) !== Math.round(d.discount * 1000) / 10) el.value = Math.round(d.discount * 1000) / 10; });
    var pre = $$('[data-q="prepayPct"]');
    pre.forEach(function (el) { if (el !== except && num(el.value) !== Math.round(d.prepayRatio * 100)) el.value = Math.round(d.prepayRatio * 100); });
  }

  CD.actions['pick-tier'] = function (el) {
    var d = getDraft();
    d.discount = clamp(num(el.getAttribute('data-discount')), 0, 1.5);
    syncQuoteControls(d);
    var panel = $('#quoteResultPanel');
    if (panel) panel.innerHTML = quoteResultHTML(d);
  };

  CD.actions['open-cvm-picker'] = openCvmPicker;
  CD.actions['open-req-import'] = function () { openReqImport(''); };

  CD.actions['req-parse'] = function (el) {
    var box = document.getElementById('reqText');
    var text = box ? box.value : '';
    if (!text.trim()) { toast('请先粘贴或上传客户诉求', 'err'); if (box) box.focus(); return; }
    var btn = el, old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = icon('spark') + '识别中…'; }
    parseRequirementSmart(text).then(function (p) {
      applyRequirement(p);
      closeModal();
      toast('已生成报价参数 · ' + p.product + ' · ' + p.source);
    }).catch(function (err) {
      var hint = document.getElementById('reqHint');
      if (hint) hint.innerHTML = '<div class="risk-box risk-warn mt-3">' + icon('alert') + '<div>' + esc(err.message || '识别失败') + '</div></div>';
      if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
    });
  };

  CD.actions['apply-cvm-pick'] = function () {
    var st = cvmPickState();
    var d = getDraft();
    if (!st || !st.spec) { toast('没有可用的机型规格', 'err'); return; }
    var unit = cvmTermPrice(st.spec, st.term);
    var list = Math.round(unit * st.qty);
    if (!(list > 0)) { toast('该机型这个周期没有价格', 'err'); return; }
    d.product = '腾讯云 CVM ' + st.spec[1] + ' · ' + st.spec[2] + ' · ' + st.region.name + ' · ' + CVM_TERMS[st.term].label + ' · ' + st.qty + ' 台';
    d.seats = st.qty;
    d.listAmount = list;
    d.unitCost = Math.round(list * st.purchase);
    d.deliveryCost = 0;
    d.discount = 1;
    d.kbRef = { spec: st.spec[1], cpu: st.spec[2], region: st.region.name, zone: st.region.zone || '', term: CVM_TERMS[st.term].label, unit: unit, qty: st.qty, purchase: st.purchase, capturedAt: st.data.capturedAt, unitLabel: '台' };
    closeModal();
    refresh();
    toast('已带入 ' + st.spec[1] + ' 官方价 · ' + fmtMoney(list));
  };

  CD.actions['reset-draft'] = function () {
    draft = defaultDraft();
    refresh();
    toast('已重置为示例参数');
  };

  CD.actions['gen-quote'] = function () {
    var d = getDraft();
    if (!d.customerName.trim()) { toast('请填写客户名称', 'err'); $('#fCustomer').focus(); return; }
    if (!d.product.trim()) { toast('请填写产品 / 资源包', 'err'); $('#fProduct').focus(); return; }
    if (!(d.listAmount > 0)) { toast('请填写标价', 'err'); $('#fList').focus(); return; }
    if (!(d.unitCost > 0)) { toast('请填写厂商成本', 'err'); $('#fCost').focus(); return; }
    if (!(d.discount > 0)) { toast('成折扣需大于 0', 'err'); return; }
    var q = Store.createQuote({
      customerName: d.customerName, product: d.product, seats: d.seats,
      listAmount: d.listAmount, unitCost: d.unitCost, discount: d.discount,
      vatRate: d.vatRate, rebateRate: d.rebateRate, prepayRatio: d.prepayRatio,
      paymentDays: d.paymentDays, capitalRate: d.capitalRate, deliveryCost: d.deliveryCost,
      targetMargin: d.targetMargin, note: d.note, source: 'manual'
    });
    if (CD.pendingLeadId) {
      var leadId = CD.pendingLeadId;
      CD.pendingLeadId = null;
      var pl = Store.lead(leadId);
      if (pl && pl.company === q.customerName) Store.convertLead(leadId, q.id);
    }
    openQuoteModal(q.id, true);
    updateBadges();
    toast(q.status === 'pending' ? '报价单已生成，进入 G1 审批' : '报价单已生成并自动锁单', q.status === 'pending' ? 'warn' : 'ok');
  };

  CD.actions['save-draft'] = function () {
    var d = getDraft();
    if (!d.customerName.trim() || !(d.listAmount > 0)) { toast('至少填写客户名称和标价', 'err'); return; }
    var q = Store.createQuote({
      customerName: d.customerName, product: d.product || '未命名资源包', seats: d.seats,
      listAmount: d.listAmount, unitCost: d.unitCost, discount: d.discount,
      vatRate: d.vatRate, rebateRate: d.rebateRate, prepayRatio: d.prepayRatio,
      paymentDays: d.paymentDays, capitalRate: d.capitalRate, deliveryCost: d.deliveryCost,
      targetMargin: d.targetMargin, note: d.note, status: 'draft', source: 'manual'
    });
    refresh();
    toast('已存为草稿 ' + q.no);
  };

  /* ---------------- quote doc ---------------- */
  function quoteDocHTML(q) {
    var meta = quoteMeta(q);
    var tiers = q.tiers && q.tiers.length ? q.tiers : E.computeTiers(q.params);
    if (!tiers.length) tiers = [{ key: 'recommended', name: '推荐价', discount: q.discount, dealAmount: q.dealAmount, netProfit: q.result ? q.result.netProfit : 0, netMargin: q.result ? q.result.netMargin : 0, belowFloor: false, requiresG1: false }];
    var rec = tiers.find(function (t) { return t.key === 'recommended'; }) || tiers[1] || tiers[0];
    var customer = Store.customer(q.customerId);
    var statusText = meta.label;
    var stamp = '';
    if (meta.label === '待 G1 审批') stamp = '<span class="doc-stamp">审批中 · 未生效</span>';
    else if (meta.label === '已锁单') stamp = '<span class="doc-stamp">G1 已锁单</span>';
    var s = Store.state.settings;
    return '<div class="doc">' +
      '<div class="doc-head"><div class="doc-brand">' + esc(s.company) + '<small>CloudDesk · 云资源与协作平台服务商</small></div>' +
        '<div class="doc-head-right"><strong>报 价 单</strong>No. ' + esc(q.no) + '<br>日期：' + esc((q.createdAt || '').slice(0, 10)) + '<br>有效期至：' + esc(q.validUntil) + '</div></div>' +
      '<div class="doc-title">' + esc(q.product) + '</div>' +
      '<div class="doc-meta">' +
        '<div><span>客户名称</span><b>' + esc(q.customerName) + '</b></div>' +
        '<div><span>项目编号</span><b>' + esc(q.no) + '</b></div>' +
        '<div><span>坐席 / 数量</span><b>' + (q.seats ? q.seats + ' 个' : '按资源用量') + '</b></div>' +
        '<div><span>报价状态</span><b>' + esc(statusText) + ' ' + stamp + '</b></div>' +
        '<div><span>客户经理</span><b>' + esc(s.approver) + '</b></div>' +
        '<div><span>付款方式</span><b>预付 ' + Math.round(q.params.prepayRatio * 100) + '%，尾款验收后 ' + q.params.paymentDays + ' 天内</b></div>' +
      '</div>' +
      '<table><thead><tr><th style="width:16%">方案</th><th>服务内容</th><th style="width:19%">合同金额（含税）</th><th style="width:24%">付款安排</th></tr></thead><tbody>' +
        tiers.map(function (t) {
          var isRec = rec && t.key === rec.key;
          var tierName = t.key === 'standard' ? '标准档' : (t.key === 'recommended' ? '推荐档' : '基础档');
          var tierService = t.key === 'standard' ? '；含季度用量复盘、续费提醒与专属客户经理'
            : t.key === 'recommended' ? '；含季度用量复盘与续费提醒'
              : '；含基础工单支持，不含复盘与专属客户经理';
          var seatSuffix = q.seats ? ((q.product.indexOf('坐席') >= 0 || q.product.indexOf('台') >= 0) ? '' : '，' + q.seats + ' 个坐席') : '';
          return '<tr><td>' + tierName + (isRec ? '<br><span style="color:#2457f5;font-size:12px">推荐</span>' : '') + '</td><td>' + esc(q.product) + seatSuffix + tierService + '。</td><td class="num">' + fmtMoney(t.dealAmount) + '</td><td>' + (t.key === 'floor' ? '100% 预付' : '预付 ' + Math.round(q.params.prepayRatio * 100) + '%，尾款 ' + q.params.paymentDays + ' 天') + '</td></tr>';
        }).join('') +
      '</tbody></table>' +
      '<h4>推荐方案</h4>' +
      '<p style="margin:0 0 6px">推荐方案：' + (rec ? (rec.key === 'standard' ? '标准档' : (rec.key === 'recommended' ? '推荐档' : '基础档')) : '推荐档') + ' ' + + fmtMoney(rec ? rec.dealAmount : q.dealAmount) + '（含 ' + Math.round(q.params.vatRate * 100) + '% 增值税）。含 7×12 小时工单响应、季度用量复盘、到期前 90/60/30/7 天续费提醒。</p>' +
      '<h4>付款与开票</h4>' +
      '<ul class="doc-terms">' +
        '<li>预付款：合同签署后 5 个工作日内支付 ' + Math.round(q.params.prepayRatio * 100) + '%（' + fmtMoney(q.dealAmount * q.params.prepayRatio) + '）。</li>' +
        '<li>尾款：服务验收后 ' + q.params.paymentDays + ' 天内支付剩余 ' + fmtMoney(q.dealAmount * (1 - q.params.prepayRatio)) + '。</li>' +
        '<li>发票：增值税专用发票，税率 ' + Math.round(q.params.vatRate * 100) + '%，收票后 10 个工作日内寄出。</li>' +
        '<li>本报价有效期至 ' + esc(q.validUntil) + '；逾期或厂商政策调整需重新核价。</li>' +
        '<li>报价不含客户侧网络改造、等保测评等第三方费用。</li>' +
      '</ul>' +
      '<div class="doc-sign"><div>甲方（盖章）<div class="line"></div>日期：</div><div>乙方（盖章）<div class="line"></div>日期：</div></div>' +
      '<p class="doc-note">本报价由 CloudDesk 生成，快照编号 ' + esc(q.snapshotHash) + '，有效期至 ' + esc(q.validUntil) + '。本页为客户版，不含成本、返佣与净收入；最终价格以双方盖章合同为准。</p>' +
    '</div>';
  }

  function openQuoteModal(id, isNew) {
    var q = Store.quote(id);
    if (!q) return;
    var meta = quoteMeta(q);
    var reasons = (q.gate && q.gate.reasons) || E.gateReasons(q.result, Store.state.settings);
    var status = E.quoteStatus(q, today());
    var body = '' +
      (isNew ? '<div class="callout" style="margin-bottom:14px;border-color:#c6e9d8;background:var(--ok-soft)">' + icon('check') + '<div><b>报价单已生成。</b>' + (status === 'pending' ? '价格低于底价或净利红线，已进入 G1 审批，审批前不能对客。' : '高于底线，已自动锁单并冻结价格快照。') + '</div></div>' : '') +
      '<div class="between wrap" style="margin-bottom:12px">' + statusPill(meta.label, meta.cls) +
        '<div class="row wrap" style="font-size:12px;color:var(--muted)"><span class="mono">' + esc(q.no) + '</span><span>·</span><span>有效期至 ' + esc(q.validUntil) + '</span><span>·</span><span>快照 ' + esc(q.snapshotHash) + '</span></div></div>' +
      (reasons.length ? '<div class="risk-box risk-warn" style="margin-bottom:12px">' + icon('alert') + '<div><b>审批关注点：</b>' + reasons.map(esc).join('；') + '</div></div>' : '') +
      '<div class="doc-scroll" style="max-height:46vh;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--surface-3)">' + quoteDocHTML(q) + '</div>' +
      '<details class="mt-3"><summary style="cursor:pointer;font-size:13px;color:var(--muted)">内部测算与价格快照</summary>' +
        '<div class="kv-list mt-2">' +
          '<div><span>含税成交价</span><strong>' + fmtMoney(q.dealAmount) + '</strong></div>' +
          '<div><span>净收入</span><strong>' + fmtMoney(q.result.netProfit) + '</strong></div>' +
          '<div><span>净利率</span><strong>' + fmtPct(q.result.netMargin, 2) + '</strong></div>' +
          '<div><span>最低成交价</span><strong>' + (q.result.floorAmount != null ? fmtMoney(q.result.floorAmount) : '无解') + '</strong></div>' +
          '<div><span>厂商成本（含税）</span><strong>' + fmtMoney(q.unitCost) + '</strong></div>' +
          '<div><span>返佣率 / 预付 / 账期</span><strong>' + fmtPct(q.params.rebateRate, 0) + ' / ' + fmtPct(q.params.prepayRatio, 0) + ' / ' + q.params.paymentDays + ' 天</strong></div>' +
        '</div>' +
        '<pre class="snap mt-2">' + esc(JSON.stringify(q.snapshot, null, 2)) + '</pre>' +
        '<p class="help">审批记录：' + esc(q.approval && q.approval.status !== 'none' ? (q.approval.status === 'approved' ? '通过' : q.approval.status === 'rejected' ? '驳回' : '待审批') + ' · ' + q.approval.approver + ' · ' + q.approval.at + (q.approval.note ? ' · ' + q.approval.note : '') : '暂无') + '</p>' +
      '</details>';
    var footer = '<button class="btn btn-ghost" type="button" data-action="close-modal">关闭</button>' +
      '<button class="btn btn-outline" type="button" data-action="print-quote" data-id="' + q.id + '">' + icon('print') + '打印 / 导出 PDF</button>';
    if (status === 'pending') {
      footer += '<button class="btn btn-outline" type="button" data-action="reject-modal" data-id="' + q.id + '">驳回</button>' +
        '<button class="btn btn-primary" type="button" data-action="approve-modal" data-id="' + q.id + '">' + icon('shield') + 'G1 通过并锁单</button>';
    } else if (status === 'draft') {
      footer += '<button class="btn btn-primary" type="button" data-action="submit-draft" data-id="' + q.id + '">提交审批 / 锁单</button>';
    }
    openModal({ title: '报价单 ' + q.no, sub: esc(q.customerName) + ' · ' + esc(q.product), body: body, footer: footer, size: 'doc-modal' });
  }

  CD.actions['open-quote'] = function (el) { openQuoteModal(el.getAttribute('data-id')); };
  CD.actions['print-quote'] = function (el) {
    var q = Store.quote(el.getAttribute('data-id'));
    if (!q) return;
    printHTML(quoteDocHTML(q));
  };
  CD.actions['submit-draft'] = function (el) {
    var q = Store.quote(el.getAttribute('data-id'));
    if (!q) return;
    var reasons = E.gateReasons(q.result, Store.state.settings);
    if (reasons.length || Store.state.settings.autoApprove === false) {
      q.status = 'pending';
      q.gate = { reasons: reasons, required: true, checkedAt: E.todayISO() + ' ' + nowTime() };
      q.approval = { status: 'pending', approver: '', at: '', note: '' };
      Store.log('提交 G1 审批', q.customerName + ' · ' + q.no + ' · ' + reasons.join('；'), { tag: 'quote', ref: q.id });
      Store.save();
      closeModal(); refresh(); toast('已提交 G1 审批', 'warn');
    } else {
      Store.approveQuote(q.id, '系统自动', '高于最低成交价与净利红线，自动锁单');
      closeModal(); refresh(); toast('已锁单');
    }
  };

  CD.actions['approve-modal'] = function (el) {
    var q = Store.quote(el.getAttribute('data-id'));
    if (!q) return;
    var s = Store.state.settings;
    var reasons = (q.gate && q.gate.reasons) || E.gateReasons(q.result, s);
    openModal({
      title: 'G1 审批 · ' + q.no,
      sub: esc(q.customerName) + ' · ' + fmtMoney(q.dealAmount) + ' · 净利率 ' + fmtPct(q.result.netMargin, 2),
      body: '<div class="risk-box risk-warn mb-3" style="margin-bottom:14px">' + icon('alert') + '<div>' + (reasons.length ? reasons.map(esc).join('；') : '高于底线，可锁单') + '</div></div>' +
        '<div class="kv-list" style="margin-bottom:14px">' +
          '<div><span>最低成交价</span><strong>' + (q.result.floorAmount != null ? fmtMoney(q.result.floorAmount) : '无解') + '</strong></div>' +
          '<div><span>本单成交价</span><strong>' + fmtMoney(q.dealAmount) + '</strong></div>' +
          '<div><span>净收入</span><strong>' + fmtMoney(q.result.netProfit) + '</strong></div>' +
          '<div><span>净利率</span><strong>' + fmtPct(q.result.netMargin, 2) + '</strong></div>' +
        '</div>' +
        '<div class="form-grid"><div class="field"><label for="apApprover">审批人</label><input class="input" id="apApprover" value="' + esc(s.approver) + '"></div>' +
        '<div class="field"><label for="apRole">角色</label><input class="input" id="apRole" value="' + esc(s.approverRole) + '" disabled></div>' +
        '<div class="field span-2"><label for="apNote">审批意见<span class="req">*</span></label><textarea class="textarea" id="apNote" placeholder="例：客户有增购承诺，允许让到该价格；或：低于底线，驳回。"></textarea><span class="help">意见会写进审批留痕，客户版报价单只显示审批人，不显示意见。</span></div></div>' +
        '<label class="check mt-3"><input type="checkbox" id="apCheck"><span>我已核对价格快照、返佣口径与付款条件，确认此次锁单。</span></label>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn btn-danger-soft" type="button" data-action="confirm-reject" data-id="' + q.id + '">驳回</button>' +
        '<button class="btn btn-primary" type="button" data-action="confirm-approve" data-id="' + q.id + '">' + icon('shield') + '通过并锁单</button>'
    });
  };

  CD.actions['confirm-approve'] = function (el) {
    var id = el.getAttribute('data-id');
    var approver = ($('#apApprover') || {}).value || '';
    var note = ($('#apNote') || {}).value || '';
    var checked = ($('#apCheck') || {}).checked;
    if (!approver.trim()) { toast('请填写审批人', 'err'); return; }
    if (!checked) { toast('请先勾选核对声明', 'err'); return; }
    if (!note.trim()) { toast('请填写审批意见', 'err'); $('#apNote').focus(); return; }
    Store.approveQuote(id, approver.trim(), note.trim());
    closeModal(); refresh(); toast('已通过 G1 审批并锁单');
  };

  CD.actions['confirm-reject'] = function (el) {
    var id = el.getAttribute('data-id');
    var approver = ($('#apApprover') || {}).value || '';
    var note = ($('#apNote') || {}).value || '';
    if (!note.trim()) { toast('驳回必须填写原因', 'err'); $('#apNote').focus(); return; }
    Store.rejectQuote(id, approver.trim(), note.trim());
    closeModal(); refresh(); toast('已驳回并留痕', 'warn');
  };

  /* ---------------- quotes list ---------------- */
  function renderQuotes() {
    var st = Store.state;
    var todayStr = today();
    var all = st.quotes.map(function (q) { return { q: q, s: E.quoteStatus(q, todayStr) }; });
    var counts = { all: all.length, pending: 0, locked: 0, expired: 0, rejected: 0, draft: 0 };
    all.forEach(function (x) { counts[x.s] = (counts[x.s] || 0) + 1; });
    var filter = CD.ui.quoteFilter;
    var rows = filter === 'all' ? all : all.filter(function (x) { return x.s === filter; });
    var pendingAmount = all.filter(function (x) { return x.s === 'pending'; }).reduce(function (a, x) { return a + x.q.dealAmount; }, 0);
    var lockedAmount = all.filter(function (x) { return x.s === 'locked'; }).reduce(function (a, x) { return a + x.q.dealAmount; }, 0);
    var avgMargin = all.length ? all.reduce(function (a, x) { return a + x.q.result.netMargin; }, 0) / all.length : 0;

    var tabs = [
      { k: 'all', label: '全部' }, { k: 'pending', label: '待审批' }, { k: 'locked', label: '已锁单' },
      { k: 'draft', label: '草稿' }, { k: 'expired', label: '已过期' }, { k: 'rejected', label: '已驳回' }
    ];

    return '<div class="page-head"><div><h2>报价单台账</h2><p class="sub">每张报价单冻结一份价格快照；低于底线必须 G1 审批，通过后才算锁单。客户版 PDF 不含成本与净收入。</p></div></div>' +
      '<div class="kpis kpis-3">' +
        '<div class="stat"><div class="stat-label">待 G1 审批</div><div class="stat-value">' + counts.pending + ' 张</div><div class="stat-foot">合同额 ' + fmtMoney(pendingAmount) + '</div></div>' +
        '<div class="stat"><div class="stat-label">已锁单合同额</div><div class="stat-value">' + fmtMoney(lockedAmount) + '</div><div class="stat-foot">' + counts.locked + ' 张有效报价</div></div>' +
        '<div class="stat"><div class="stat-label">平均净利率</div><div class="stat-value">' + fmtPct(avgMargin, 1) + '</div><div class="stat-foot">红线 ' + fmtPct(st.settings.minMargin, 0) + ' · 目标 ' + fmtPct(st.settings.targetMargin, 0) + '</div></div>' +
      '</div>' +
      '<div class="tabs">' + tabs.map(function (t) {
        return '<button class="tab ' + (filter === t.k ? 'is-active' : '') + '" type="button" data-action="quote-filter" data-k="' + t.k + '">' + t.label + ' <span class="muted">' + (counts[t.k] || 0) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>编号 / 客户</th><th>产品</th><th class="num">成交价</th><th class="num">净收入</th><th class="num">净利率</th><th>有效期</th><th>状态</th><th class="actions">操作</th></tr></thead><tbody>' +
        rows.map(function (x) {
          var q = x.q, meta = quoteMeta(q);
          return '<tr><td><div class="main-cell mono">' + esc(q.no) + '</div><div class="sub-cell">' + esc(q.customerName) + '</div></td>' +
            '<td>' + esc(q.product) + '<div class="sub-cell">' + (q.seats ? q.seats + ' 坐席 · ' : '') + (q.source === 'renewal' ? '续费报价' : '新签报价') + '</div></td>' +
            '<td class="num strong">' + fmtMoney(q.dealAmount) + '</td>' +
            '<td class="num">' + fmtMoney(q.result.netProfit) + '</td>' +
            '<td class="num" style="color:' + (q.result.netMargin < st.settings.minMargin ? 'var(--danger)' : 'var(--ok)') + '">' + fmtPct(q.result.netMargin, 1) + '</td>' +
            '<td class="nowrap">' + esc(q.validUntil) + (x.s === 'expired' ? '<div class="sub-cell" style="color:var(--danger)">已失效</div>' : '') + '</td>' +
            '<td>' + statusPill(meta.label, meta.cls) + '</td>' +
            '<td class="actions"><button class="btn btn-ghost btn-sm" data-action="open-quote" data-id="' + q.id + '">查看</button>' +
            (x.s === 'pending' ? '<button class="btn btn-primary btn-sm" data-action="approve-modal" data-id="' + q.id + '">审批</button>' : '') +
            '<button class="btn btn-ghost btn-sm" data-action="print-quote" data-id="' + q.id + '" title="打印 / 导出 PDF">' + icon('print') + '</button></td></tr>';
        }).join('') +
        (rows.length ? '' : '<tr><td colspan="8"><div class="empty"><div class="ico">' + icon('file') + '</div><h4>这个筛选下暂无报价单</h4><p>换一个状态，或直接新建一张三档报价。</p><a class="btn btn-primary" href="#/quote">新建报价</a></div></td></tr>') +
      '</tbody></table></div></div>';
  }

  CD.actions['quote-filter'] = function (el) {
    CD.ui.quoteFilter = el.getAttribute('data-k');
    refresh();
  };

  /* ---------------- shared actions ---------------- */
  CD.actions['close-modal'] = function () { closeModal(); };
  CD.actions['copy'] = function (el) { copyText(el.getAttribute('data-copy') || ''); };
  CD.actions['print-html'] = function (el) {
    var target = el.getAttribute('data-target');
    var node = target ? $(target) : null;
    if (node) printHTML(node.outerHTML);
  };

  function defaultActions() {
    return '<a class="btn btn-outline" href="#/quotes">' + icon('file') + '<span class="btn-label">报价台账</span></a>' +
      '<a class="btn btn-primary" href="#/quote">' + icon('plus') + '<span class="btn-label">新建报价</span></a>';
  }

  /* ---------------- register + boot ---------------- */
  CD.register('dashboard', { title: '总览', crumb: '工作台 / 总览', render: renderDashboard, actions: function () { return defaultActions(); } });
  CD.register('quote', {
    title: '报价引擎', crumb: '工作台 / 报价引擎', render: renderQuote,
    actions: function () {
      return '<a class="btn btn-outline" href="#/kb">' + icon('book') + '<span class="btn-label">查机型价</span></a>' +
        '<button class="btn btn-outline" type="button" data-action="reset-draft">' + icon('refresh') + '<span class="btn-label">重置示例</span></button>' +
        '<a class="btn btn-primary" href="#/quotes">' + icon('file') + '<span class="btn-label">报价单台账</span></a>';
    }
  });
  CD.register('quotes', { title: '报价单与审批', crumb: '工作台 / 报价单与审批', render: renderQuotes, actions: function () { return '<a class="btn btn-primary" href="#/quote">' + icon('plus') + '新建报价</a>'; } });

  CD.boot = function () {
    Store.load();
    if (!draft) draft = defaultDraft();
    var params = new URLSearchParams(location.search);
    if (params.get('view') && !location.hash) location.hash = '#/' + params.get('view');
    if (!location.hash) location.hash = '#/dashboard';

    document.addEventListener('click', function (e) {
      var el = e.target.closest('[data-action]');
      if (!el) return;
      var action = el.getAttribute('data-action');
      var fn = CD.actions[action];
      if (!fn) return;
      if (action === 'quick-calc') return;
      if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA') e.preventDefault();
      fn(el, e);
    });

    document.addEventListener('input', function (e) {
      var el = e.target;
      if (!el || !el.getAttribute) return;
      if (el.getAttribute('data-action') === 'quick-calc') { CD.actions['quick-calc'](el); return; }
      var key = el.getAttribute('data-q');
      if (!key) return;
      if (el.closest('#quoteResultPanel')) return;
      var d = getDraft();
      if (key === 'discountPct') d.discount = clamp(num(el.value) / 100, 0, 1.5);
      else if (key === 'targetMarginPct') d.targetMargin = clamp(num(el.value) / 100, 0, 0.9);
      else if (key === 'prepayPct') d.prepayRatio = clamp(num(el.value) / 100, 0, 1);
      else if (key === 'rebatePct') d.rebateRate = clamp(num(el.value) / 100, 0, 1);
      else if (key === 'vatPct') d.vatRate = clamp(num(el.value) / 100, 0, 0.5);
      else if (key === 'capitalPct') d.capitalRate = clamp(num(el.value) / 100, 0, 1);
      else if (key === 'seats' || key === 'listAmount' || key === 'unitCost' || key === 'paymentDays' || key === 'deliveryCost') d[key] = Math.max(0, num(el.value));
      else d[key] = el.value;
      if (key === 'discountPct' || key === 'prepayPct') syncQuoteControls(d, el);
      var panel = $('#quoteResultPanel');
      if (panel) panel.innerHTML = quoteResultHTML(d);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
    });

    window.addEventListener('hashchange', function () {
      closeModal();
      refresh();
      window.scrollTo({ top: 0, behavior: 'auto' });
    });

    refresh();
    setTimeout(function () { CD.bridge.check(); }, 120);
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (typeof CD.boot === 'function') CD.boot();
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
