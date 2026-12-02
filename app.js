/* CloudDesk · 应用外壳、路由、总览、报价引擎、报价单与 G1 审批 */
(function (root) {
  'use strict';

  var E = root.CloudDeskEngine;
  var Store = root.CloudDeskStore;
  var Seed = root.CloudDeskSeed;
  var REQ = root.CloudDeskReqParse;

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
  /* 官网折扣按「折」显示（6.4 折）；知识库没拆出原价的物料返回 —，不显示成 10 折 */
  function fmtDiscount(v) {
    var r = Number(v);
    if (!(r > 0) || !Number.isFinite(r)) return '—';
    return (Math.round(r * 100) / 10).toFixed(1).replace(/\.0$/, '') + ' 折';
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
    if (ws && st.settings) ws.textContent = (st.settings.shortName || '云渠道商');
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
    /* 健康检查：先试当前配置的地址，失败再试默认地址；失败后自动重试 3 次（2s/6s/15s），
       避免服务刚重启或页面开得早就一直显示「未连接」。 */
    check: function (force) {
      var self = this;
      if (self._p && !force) return self._p;
      self.status = 'checking'; updateBridgeChip();
      var cfg = self.config();
      var urls = [cfg.url];
      var def = String(self.defaultUrl() || '').replace(/\/+$/, '');
      if (def && urls.indexOf(def) < 0) urls.push(def);
      var lastErr = null;
      function probe(url) {
        var ctrl = new AbortController();
        var timer = setTimeout(function () { ctrl.abort(); }, 5000);
        return fetch(url + '/health', { signal: ctrl.signal })
          .then(function (r) {
            clearTimeout(timer);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json().then(function (d) { return { url: url, data: d }; });
          })
          .catch(function (err) {
            clearTimeout(timer);
            lastErr = (err && err.name === 'AbortError') ? '连接超时' : ((err && err.message) || '连接失败');
            throw err;
          });
      }
      function tryAll(i) {
        if (i >= urls.length) return Promise.reject(new Error(lastErr || '连接失败'));
        return probe(urls[i]).catch(function () { return tryAll(i + 1); });
      }
      self._p = tryAll(0)
        .then(function (hit) {
          if (!hit.data || !hit.data.ok) throw new Error('服务返回异常');
          self.info = hit.data; self.status = 'online'; self.error = ''; self.lastCheck = Date.now();
          self.retry = 0; self.usedUrl = hit.url;
          updateBridgeChip();
          if (typeof CD.refresh === 'function' && /(content|settings|quote)/.test(location.hash)) CD.refresh();
          return hit.data;
        })
        .catch(function (err) {
          self.status = 'offline'; self.info = null;
          self.error = ((err && err.message) || '连接失败') + '（' + cfg.url + '）';
          self.lastCheck = Date.now();
          updateBridgeChip();
          if (typeof CD.refresh === 'function' && /(content|settings|quote)/.test(location.hash)) CD.refresh();
          var deltas = [2000, 6000, 15000];
          var n = self.retry || 0;
          if (n < deltas.length) {
            self.retry = n + 1;
            setTimeout(function () { self.check(true); }, deltas[n]);
          }
          return null;
        })
        .then(function (x) { self._p = null; return x; });
      return self._p;
    },
    /* 动作前确保连上：返回 Promise<boolean> */
    ensure: function () {
      if (this.online()) return Promise.resolve(true);
      return this.check(true).then(function () { return !!CD.bridge.online(); });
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
      customerName: '',
      product: '',
      seats: 0,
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
      note: '',
      kbRef: null,
      reqRef: null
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
      customerName: '',
      product: '',
      seats: 0,
      listAmount: 0,
      unitCost: 0,
      discount: 1,
      vatRate: s.vatRate,
      rebateRate: s.rebateRate,
      prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays,
      capitalRate: s.capitalRate,
      deliveryCost: 0,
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
    if (/\.xlsx$/.test(name)) {
      return file.arrayBuffer().then(function (buf) {
        return REQ.readXlsxText(buf);
      }).catch(function (err) {
        throw new Error('读取 .xlsx 失败：' + (err.message || '文件可能损坏') + '；可另存为 .docx 或直接粘贴文字');
      });
    }
    if (/\.xls$/.test(name)) return Promise.reject(new Error('老版 .xls 不支持，请在 Excel / WPS 里另存为 .xlsx 再上传'));
    if (/\.pdf$/.test(name)) return Promise.reject(new Error('PDF 暂不支持，请复制文字或转成 docx'));
    if (file.text) return file.text();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('文件读取失败')); };
      r.readAsText(file);
    });
  }

  function parseRequirement(text, ai) {
    return REQ.parseRequirement(text, ai || {}, {
      data: cvmData(),
      terms: CVM_TERMS,
      clamp: clamp,
      fmtMoney: fmtMoney,
      fmtPct: fmtPct
    });
  }

  function parseRequirementSmart(text) {
    // 一律走 Promise：识别失败（例如表格里没有机型）由调用方给出提示并恢复按钮
    return Promise.resolve().then(function () {
      function local(ai) {
        var p = parseRequirement(text, ai || {});
        p.source = ai ? '大模型识别' : '本地规则';
        return p;
      }
      if (!CD.bridge || !CD.bridge.ai()) return local(null);
      // 需求抽取走推理型模型时服务端预算 150s，前端必须等得比它久，否则会被 50s 截断后静默回退本地规则
      return CD.bridge.call('/parse-requirement', { method: 'POST', timeout: 160000, body: { text: text.slice(0, 20000) } })
        .then(function (res) {
          var ai = res && res.result;
          if (!ai || ai.error) return local(null);
          try { return local(ai); }
          catch (e) { return local(null); }
        })
        .catch(function () { return local(null); });
    });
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
      sub: '支持粘贴文本，或上传 .txt / .md / .csv / .docx / .xlsx（客户询价单可直接传）；识别客户、机型、核数、数量、周期和预算',
      size: 'wide',
      body: '<div class="field"><label for="reqText">客户诉求原文</label><textarea class="textarea" id="reqText" rows="10" placeholder="例：杭州某某科技有限公司续费腾讯云 CVM，SA9 4核8GB 共 40 台，包年，预算 8 万元，需要迁移实施。">' + esc(text || '') + '</textarea></div>' +
        '<div class="row wrap mt-3"><input class="input" type="file" id="reqFile" accept=".txt,.md,.csv,.docx,.xlsx,.xls" style="max-width:380px"><span class="help">docx / xlsx 在浏览器本地解析，不上传；PDF 请复制文字</span></div>' +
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


  /* ---------- AI 报价：上传需求单 → 拆解 → 知识库定价 → 客户版报价单 ---------- */
  function aiState() {
    if (!CD.ui.ai) CD.ui.ai = { text: '', fileName: '', uploadNote: '', customer: '', rebate: 35, targetPoints: 20, minPoints: 10, result: null, error: '', hint: '', busy: false, needCustomer: false, savedQuoteId: '', savedQuoteNo: '' };
    if (CD.ui.ai.rebate == null) CD.ui.ai.rebate = 35;
    return CD.ui.ai;
  }

  function aiMarginField(id, label, val, min, max, step, help) {
    return '<div class="field"><label for="' + id + '">' + label + '</label><div class="input-affix"><input class="input num" id="' + id + '" type="number" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '"><span class="affix">%</span></div>' + (help ? '<span class="help">' + help + '</span>' : '') + '</div>';
  }

  /* 模型有时把原文条件同时写进 spec 和 note，重复的不再显示一遍 */
  function aiSpecNote(it) {
    var spec = String(it.spec || '').trim();
    var note = String(it.note || '').trim();
    if (!spec) return esc(note);
    if (!note || note === spec || spec.indexOf(note) >= 0 || note.indexOf(spec) >= 0) return esc(spec);
    return esc(spec) + '<br><span class="muted">' + esc(note) + '</span>';
  }

  function aiSourceCell(l) {
    if (!l.sourceUrl) return '<span class="muted">—</span>';
    var host = String(l.sourceUrl).replace(/^https?:\/\//, '').split('/')[0];
    return '<a href="' + esc(l.sourceUrl) + '" target="_blank" rel="noopener" title="' + esc(l.sourceUrl) + '">' + esc(host) + '</a>';
  }

  /* 一行的扣减明细：原价 → 官网折扣 → 折后官网价 → 返点 → 加点 → 我们报价 → 毛利 → 来源 */
  function aiBreakdown(l) {
    var rebatePct = Number(l.officialAmount) > 0 ? Number(l.rebateAmount) / Number(l.officialAmount) : 0;
    var unitText = fmtMoney(l.officialUnit, 2) + ' ' + esc(l.unitBasis || '') + ' × ' + (l.qty || 0) + ' ' + esc(l.unit || '');
    var parts = [];
    if (Number(l.listAmount) > 0) {
      parts.push('原价 ' + fmtMoney(l.listUnit, 2) + ' ' + esc(l.unitBasis || '') + ' × ' + (l.qty || 0) + ' ' + esc(l.unit || '') + ' = <b>' + fmtMoney(l.listAmount) + '</b>');
      parts.push(Number(l.officialDiscount) > 0
        ? '官网折扣 ' + fmtDiscount(l.officialDiscount) + ' → 折后官网价 <b>' + fmtMoney(l.officialAmount) + '</b>（' + unitText + '）'
        : '折后官网价 <b>' + fmtMoney(l.officialAmount) + '</b>（' + unitText + '；知识库未拆分原价）');
    } else {
      parts.push('官网单价 ' + unitText + ' = <b>' + fmtMoney(l.officialAmount) + '</b>');
    }
    parts = parts.concat([
      '− 渠道返点 ' + fmtPct(rebatePct, 0) + '：−' + fmtMoney(l.rebateAmount) + ' → 成本 ' + fmtMoney(l.costAmount),
      '+ 我方加点：+' + fmtMoney(l.markupAmount),
      '= 我们报价 <b>' + fmtMoney(l.ourAmount) + '</b>（客户折扣 ' + fmtPct(l.customerDiscount, 1) + '，优惠 ' + fmtMoney(l.customerDiscountAmount) + '）',
      '毛利 <b>' + fmtMoney(l.profitAmount) + '</b> · 毛利率 ' + fmtPct(l.marginOnDeal, 1)
    ]);
    if (l.parts && l.parts.length > 1) parts.push('这是聚合报价，合并了 ' + l.parts.length + ' 行：' + l.parts.map(function (p) { return esc(p.name) + ' × ' + p.qty; }).join('、'));
    var src = '来源：<a href="' + esc(l.sourceUrl || '') + '" target="_blank" rel="noopener">' + esc(l.sourceTitle || l.sourceUrl || '—') + '</a>' + (l.sourceLocator ? ' · ' + esc(l.sourceLocator) : '');
    return '<div class="ai-break"><ul>' + parts.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul><div class="tiny muted">' + src + '</div></div>';
  }

  function aiResultHTML(st) {
    if (st.error) {
      return '<div class="card"><div class="card-body"><div class="risk-box risk-danger">' + icon('alert') + '<div><b>报价没跑通。</b>' + esc(st.error) + (st.hint ? '<br><span class="tiny muted">' + esc(st.hint) + '</span>' : '') + '</div></div><div class="row wrap mt-3"><button class="btn btn-outline" type="button" data-action="ai-reconnect">' + icon('refresh') + '重试连接</button><button class="btn btn-ghost" type="button" data-action="ai-run">重新解析</button></div></div></div>';
    }
    if (st.busy) {
      return '<div class="card"><div class="card-body"><div class="callout">' + icon('spark') + '<div><b>AI 正在拆解需求并匹配官方资源…</b><br><span class="tiny muted">通常 40–60 秒：先拆需求行，再逐行按算价 API 核价，最后算本单报价与赚点。</span></div></div></div></div>';
    }
    var r = st.result;
    if (!r) return '';
    var req = r.requirement || {}, items = req.items || [], lines = r.lines || [], unpriced = r.unpriced || [], pricing = r.pricing || {}, totals = r.totals || {};
    /* 优先用后端回显的实际口径，回显缺失时才用本次 state 兜底，避免页面显示被后续输入改掉 */
    var usedTargetPoints = pricing.targetPoints != null ? pricing.targetPoints : st.targetPoints / 100;
    var usedMinPoints = pricing.minPoints != null ? pricing.minPoints : st.minPoints / 100;
    /* 官网价来源：算价 API / 知识库快照。旧响应没有 pricingSource 时按知识库展示，不能冒充实时官网价 */
    var priceSource = r.pricingSource || (lines[0] && lines[0].priceSource === 'api' ? 'api' : 'kb');
    var sourceLabel = r.pricingSourceLabel || (priceSource === 'api' ? '腾讯云算价 API' : '知识库快照（非实时官网价）');
    var sourceDate = priceSource === 'api' ? ((lines[0] && lines[0].capturedAt) || '') : ((r.kb && r.kb.capturedAt) || '');
    var byId = {};
    lines.forEach(function (l) {
      var ids = l.itemIds && l.itemIds.length ? l.itemIds : [l.itemId];
      ids.forEach(function (id) { byId[id] = { line: l, ok: true, merged: ids.length > 1 }; });
    });
    unpriced.forEach(function (u) { byId[u.itemId] = { line: u, ok: false }; });
    var seenLines = [];
    var rows = items.map(function (it, i) {
      var hit = byId[it.itemId] || {};
      var l = hit.line || {};
      var dup = hit.ok && seenLines.indexOf(l) >= 0;
      if (hit.ok && !dup) seenLines.push(l);
      var quoted = hit.ok && !dup;
      var statusCell;
      if (quoted) {
        statusCell = '<span class="status st-ok">已核价</span>' + (l.parts && l.parts.length > 1 ? '<br><span class="tiny muted">聚合 ' + l.parts.length + ' 行</span>' : '');
      } else if (dup) {
        statusCell = '<span class="status st-neutral">已并入上一行</span>';
      } else {
        statusCell = '<span class="status st-warn">待核价</span><br><span class="muted">' + esc((l.reason || '知识库没有对应物料')) + '</span>';
      }
      return '<tr><td>' + (i + 1) + '</td><td><b>' + esc(it.name) + '</b></td>' +
        '<td class="tiny">' + aiSpecNote(it) + '</td>' +
        '<td class="num">' + (it.quantity == null ? '—' : it.quantity) + ' ' + esc(it.unit || '') + '</td>' +
        '<td class="num">' + (quoted ? (Number(l.listAmount) > 0 ? fmtMoney(l.listAmount) : '—') : '—') + '</td>' +
        '<td class="num">' + (quoted ? fmtDiscount(l.officialDiscount) : '—') + '</td>' +
        '<td class="num">' + (quoted ? fmtMoney(l.officialAmount) : '—') + '</td>' +
        '<td class="num"><b>' + (quoted ? fmtMoney(l.ourAmount) : '—') + '</b></td>' +
        '<td class="num">' + (quoted ? fmtPct(l.profitPoints, 0) : '—') + '</td>' +
        '<td class="tiny">' + (quoted ? aiSourceCell(l) + (l.parts && l.parts.length > 1 ? '<br><span class="tiny muted">聚合 ' + l.parts.length + ' 行</span>' : '') : statusCell) + '</td>' +
        '<td class="tiny">' + (quoted ? '<a href="#" data-action="ai-break" data-ai="' + i + '">明细</a>' : '') + '</td></tr>' +
        (quoted ? '<tr class="ai-break-row" data-break="' + i + '" hidden><td colspan="11">' + aiBreakdown(l) + '</td></tr>' : '');
    }).join('');
    var warnings = (pricing.warnings || []).slice();
    if (priceSource !== 'api' && !warnings.length) warnings.push('官网价来自知识库快照，不是实时官网价；配置腾讯云算价 API 后才会按实时价报价');
    var questions = req.questions || [];
    var head = '<div class="ai-summary">' +
      '<div class="ai-total"><span>本单报价合计（含税 / 年）</span><strong>' + fmtMoney(totals.ourAmount) + '</strong>' +
        '<em>' + (req.region || '北京') + ' · ' + (req.term === 'month' ? '包月' : '包年') + ' · 官网合计 ' + fmtMoney(totals.officialAmount) + ' · 已核价 ' + lines.length + ' 项' + (unpriced.length ? ' · 待核价 ' + unpriced.length + ' 项' : '') + '</em></div>' +
      '<div class="ai-meter">' +
        '<div><span>客户折扣（较官网）</span><b>' + fmtPct(pricing.customerDiscount, 1) + '</b></div>' +
        '<div><span>毛利 / 毛利率</span><b>' + fmtMoney(totals.profitAmount) + ' · ' + fmtPct(pricing.marginOnDeal, 1) + '</b></div>' +
        '<div><span>最大赚点 / 最小赚点（本次）</span><b>' + fmtPct(usedTargetPoints, 0) + ' / ' + fmtPct(usedMinPoints, 0) + '</b></div>' +
        '<div><span>底线价（赚点 ' + fmtPct(pricing.minPoints, 0) + '）</span><b>' + (pricing.floorPrice != null ? fmtMoney(pricing.floorPrice) : '—') + '</b></div>' +
      '</div>' +
    '</div>';
    var saved = st.savedQuoteId ? Store.quote(st.savedQuoteId) : null;
    return '<div class="card">' +
      '<div class="card-head"><div><h3>报价结果' + (saved ? ' <span class="tag tag-strong">已自动保存 · ' + esc(saved.no) + '</span>' : '') + '</h3><div class="sub">' + esc(r.model || '') + ' · ' + esc(String(r.elapsedMs || 0)) + 'ms · 可拿返点 ' + fmtPct(pricing.rebate, 0) + ' · 最大赚点 ' + fmtPct(usedTargetPoints, 0) + ' · 最小赚点 ' + fmtPct(usedMinPoints, 0) + ' · 官网价来源 ' + esc(sourceLabel) + (sourceDate ? ' ' + esc(sourceDate) : '') + '</div></div>' +
        '<div class="row wrap"><button class="btn btn-outline btn-sm" type="button" data-action="ai-run">' + icon('refresh') + '重新解析</button><button class="btn btn-primary btn-sm" type="button" data-action="ai-apply">' + icon('file') + (saved ? '查看客户版报价单' : '生成客户版报价单') + '</button></div></div>' +
      '<div class="card-body">' + head +
        '<div class="table-wrap mt-3"><table class="data-table"><thead><tr><th>#</th><th>项目</th><th>规格 / 原文条件</th><th class="num">数量</th><th class="num">原价（年）</th><th class="num">官网折扣</th><th class="num">折后官网价（年）</th><th class="num">我们报价（年）</th><th class="num">赚点</th><th>知识来源</th><th></th></tr></thead><tbody>' + (rows || '<tr><td colspan="11" class="muted">模型没有拆出需求行</td></tr>') + '</tbody></table></div>' +
        '<p class="help mt-2">原价 = 官网标准价（CVM 按标准月价 × 合同周期）；官网折扣 = 折后官网价 ÷ 原价；知识库只存官方折后价的物料，原价按官方价计、折扣显示 —，不推算。</p>' +
        (warnings.length ? '<div class="risk-box risk-warn mt-3">' + icon('alert') + '<div>' + warnings.map(esc).join('<br>') + '</div></div>' : '') +
        (questions.length ? '<details class="mt-3"><summary style="cursor:pointer;font-size:13px;color:var(--muted)">要先问客户的 ' + questions.length + ' 个问题</summary><ul class="mt-2" style="margin:8px 0 0;padding-left:20px;font-size:13px">' + questions.map(function (q) { return '<li>' + esc(q) + '</li>'; }).join('') + '</ul></details>' : '') +
        (req.assumptions && req.assumptions.length ? '<p class="help mt-2">假设：' + req.assumptions.map(esc).join('；') + '</p>' : '') +
      '</div></div>';
  }

  /* 报价进行中的小弹窗：大模型要 40–60 秒，按钮文字变化不够，给一个带进度的浮层 */
  var aiBusyTimer = null, aiBusyStart = 0;
  function aiBusyShow() {
    aiBusyHide();
    aiBusyStart = Date.now();
    var el = document.createElement('div');
    el.id = 'aiBusy';
    el.className = 'ai-busy';
    el.innerHTML = '<div class="ai-busy-card" role="status" aria-live="polite">' +
      '<div class="ai-spinner" aria-hidden="true"></div>' +
      '<div class="ai-busy-text"><b>AI 正在报价…</b><span class="tiny muted">先拆需求行，再按知识库逐行核价</span></div>' +
      '<div class="ai-busy-step" id="aiBusyStep">第 1/3 步 · 拆解需求</div>' +
      '<div class="ai-busy-elapsed" id="aiBusyElapsed">已用 0 秒 · 通常 40–60 秒</div>' +
      '</div>';
    document.body.appendChild(el);
    aiBusyTimer = setInterval(function () {
      var s = Math.round((Date.now() - aiBusyStart) / 1000);
      var e = document.getElementById('aiBusyElapsed');
      if (e) e.textContent = '已用 ' + s + ' 秒 · 通常 40–60 秒';
      var st = document.getElementById('aiBusyStep');
      if (st) {
        var step = s < 15 ? '第 1/3 步 · 拆解需求' : (s < 40 ? '第 2/3 步 · 匹配知识库并核价' : '第 3/3 步 · 计算本单报价');
        if (st.textContent !== step) st.textContent = step;
      }
    }, 1000);
  }
  function aiBusyHide() {
    if (aiBusyTimer) { clearInterval(aiBusyTimer); aiBusyTimer = null; }
    var el = document.getElementById('aiBusy');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  /* 上传只读取文件、填好原文；报价必须由用户点「AI 拆解并报价」触发（fb-e36ad75cb080） */
  function aiHandleFile(file) {
    if (!file) return;
    var st = aiState();
    if (st.busy) { toast('AI 正在报价，等这次结束再换文件', 'err'); return; }
    st.error = ''; st.hint = '';
    readReqFile(file).then(function (text) {
      st.text = text; st.fileName = file.name; st.result = null;
      st.savedQuoteId = ''; st.savedQuoteNo = '';
      st.uploadNote = '已读取 ' + file.name + '（' + text.length + ' 字）；上传只解析文件，点「AI 拆解并报价」才开始报价。';
      refresh();
      toast('已读取 ' + file.name + '（' + text.length + ' 字），点「AI 拆解并报价」开始');
    }).catch(function (err) {
      st.error = err.message || '文件读取失败';
      st.hint = '支持 .xlsx / .docx / .txt / .csv / .md；老版 .xls 请另存为 .xlsx。';
      st.uploadNote = '';
      refresh();
    });
  }

  CD.actions['ai-run'] = function (el) {
    var st = aiState();
    var box = document.getElementById('aiText');
    var text = box ? box.value : st.text;
    if (!text.trim()) { toast('请先上传或粘贴客户需求单', 'err'); if (box) box.focus(); return; }
    st.text = text; st.error = ''; st.hint = ''; st.uploadNote = '';
    /* 以表单当前值为准：input 事件可能没触发、或被重渲染覆盖，不能沿用旧 state 里的默认 20% */
    var rebateInput = document.getElementById('aiRebate');
    if (rebateInput) {
      var rebateRaw = String(rebateInput.value == null ? '' : rebateInput.value).replace(/%/g, '').trim();
      var rebateValue = Number(rebateRaw);
      if (rebateRaw === '' || !Number.isFinite(rebateValue)) { toast('请填写可拿返点（0–99）', 'err'); rebateInput.focus(); return; }
      st.rebate = clamp(rebateValue, 0, 99);
    }
    var targetInput = document.getElementById('aiTargetPoints');
    if (targetInput) {
      var targetRaw = String(targetInput.value == null ? '' : targetInput.value).replace(/%/g, '').trim();
      var targetValue = Number(targetRaw);
      if (targetRaw === '' || !Number.isFinite(targetValue)) { toast('请填写最大赚点（0–99）', 'err'); targetInput.focus(); return; }
      st.targetPoints = clamp(targetValue, 0, 99);
    }
    var minInput = document.getElementById('aiMinPoints');
    if (minInput) {
      var minRaw = String(minInput.value == null ? '' : minInput.value).replace(/%/g, '').trim();
      var minValue = Number(minRaw);
      if (minRaw === '' || !Number.isFinite(minValue)) { toast('请填写最小赚点（0–99）', 'err'); minInput.focus(); return; }
      st.minPoints = clamp(minValue, 0, 99);
    }
    if (st.minPoints > st.targetPoints) {
      toast('最小赚点不能高于最大赚点', 'err');
      if (minInput) minInput.focus();
      return;
    }
    if (!(CD.bridge && CD.bridge.online())) {
      st.busy = true; refresh();
      CD.bridge.ensure().then(function (ok) {
        if (ok) { CD.actions['ai-run'](el); return; }
        st.busy = false;
        st.error = '能力服务未连接：' + (CD.bridge.error || '连接失败');
        st.hint = '检查 ' + CD.bridge.config().url + ' 的 /health 是否可访问；修好后点「重试连接」。';
        refresh();
      });
      return;
    }
    st.busy = true;
    var view = document.getElementById('aiResult');
    if (view) view.innerHTML = aiResultHTML(st);
    aiBusyShow();
    CD.bridge.call('/quote', { method: 'POST', timeout: 120000, body: { text: text, rebate: st.rebate / 100, targetPoints: st.targetPoints / 100, minPoints: st.minPoints / 100 } })
      .then(function (res) {
        aiBusyHide();
        st.busy = false; st.result = res;
        if (res.requirement && res.requirement.customer) st.customer = res.requirement.customer;
        var saved = aiSaveQuote(st, res);
        refresh();
        toast('已拆 ' + (((res.requirement || {}).items) || []).length + ' 行需求，核价 ' + ((res.lines || []).length) + ' 行；' +
          (saved ? '已自动保存到报价台账 ' + saved.no : '没有可核价的行，未生成报价单'), saved ? 'ok' : 'warn');
      })
      .catch(function (err) {
        aiBusyHide();
        st.busy = false; st.result = null;
        st.error = (err && err.message) || '请求失败';
        st.hint = err && err.status === 503 ? '能力服务没有配置大模型（LLM_BASE_URL / LLM_API_KEY）。' : '可以再试一次；或先在「规则与设置」里确认能力服务已连接。';
        refresh();
      });
  };

  CD.actions['ai-reconnect'] = function () {
    var st = aiState();
    st.error = ''; st.hint = ''; st.busy = true;
    refresh();
    CD.bridge.check(true).then(function (info) {
      st.busy = false;
      refresh();
      toast(info ? '能力服务已连接' : '还是连不上：' + (CD.bridge.error || ''), info ? 'ok' : 'err');
    });
  };

  CD.actions['ai-clear'] = function () {
    var st = aiState();
    st.text = ''; st.fileName = ''; st.uploadNote = ''; st.result = null; st.error = ''; st.hint = ''; st.busy = false;
    st.savedQuoteId = ''; st.savedQuoteNo = '';
    refresh();
  };

  /* AI 结果 → 报价单入参；客户名缺失时先按「待确认客户」存档，改名会同步，不把结果只留在页面上 */
  function aiQuoteOptions(st, r) {
    var lines = (r.lines || []).map(function (l) { return l; });
    if (!lines.length) return null;
    var customer = String(st.customer || (r.requirement && r.requirement.customer) || '').trim() || '待确认客户';
    var unpriced = (r.unpriced || []).map(function (u) { return { name: u.name, spec: u.spec, qty: u.qty, unit: u.unit, reason: u.reason }; });
    var req = r.requirement || {};
    var pricing = r.pricing || {};
    var termLabel = req.term === 'month' ? '包月' : (req.term === 'y3' ? '3 年' : (req.term === 'y5' ? '5 年' : '包年'));
    return {
      customerName: customer,
      product: '云资源采购 · ' + (req.region || '北京') + ' · ' + termLabel + ' · ' + lines.length + ' 项已核价' + (unpriced.length ? ' · ' + unpriced.length + ' 项待核价' : ''),
      lines: lines,
      unpriced: unpriced,
      pricing: pricing,
      note: 'AI 拆解 ' + ((req.items || []).length) + ' 行需求；可拿返点 ' + Math.round((pricing.rebate || 0) * 100) + '%、最大赚点 ' + Math.round((pricing.targetPoints || 0) * 100) + '%、最小赚点 ' + Math.round((pricing.minPoints || 0) * 100) + '%；官网价来源 ' + (r.pricingSourceLabel || (r.pricingSource === 'api' ? '腾讯云算价 API' : '知识库快照（非实时官网价）')) + ((r.kb && r.kb.capturedAt && r.pricingSource !== 'api') ? ' ' + r.kb.capturedAt : '')
    };
  }

  /* 报价出来就落库（反馈 fb-d15f5cb60bed）；重新解析时替换上一张未审批的 AI 单，保留单号 */
  function aiSaveQuote(st, r) {
    var o = aiQuoteOptions(st, r);
    if (!o) return null;
    o.replaceId = st.savedQuoteId || '';
    var q = null;
    try { q = Store.createAIQuote(o); } catch (e) { q = null; }
    if (q) { st.savedQuoteId = q.id; st.savedQuoteNo = q.no; }
    return q;
  }

  CD.actions['ai-apply'] = function () {
    var st = aiState();
    var r = st.result;
    if (!r) { toast('先跑一次 AI 报价', 'err'); return; }
    var saved = st.savedQuoteId ? Store.quote(st.savedQuoteId) : null;
    if (saved) { openQuoteModal(saved.id, false); return; }
    var customer = String(st.customer || (r.requirement && r.requirement.customer) || '').trim();
    if (!customer) {
      st.needCustomer = true; refresh();
      var el = document.getElementById('aiCustomer');
      if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      toast('请填写客户名称', 'err'); return;
    }
    var q = aiSaveQuote(st, r);
    if (!q) { toast('没有已核价的行，先补知识库或确认需求', 'err'); return; }
    openQuoteModal(q.id, true);
    toast('已生成客户版报价单 ' + q.no);
  };

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.id) return;
    var st = aiState();
    if (t.id === 'aiText') st.text = t.value;
    else if (t.id === 'aiCustomer') { st.customer = t.value; if (st.needCustomer && t.value.trim()) { st.needCustomer = false; var hint = t.parentNode && t.parentNode.querySelector('.help'); if (hint && /客户版报价单/.test(hint.textContent)) hint.remove(); } }
    else if (t.id === 'aiRebate') st.rebate = clamp(num(t.value), 0, 99);
    else if (t.id === 'aiTargetPoints') st.targetPoints = clamp(num(t.value), 0, 99);
    else if (t.id === 'aiMinPoints') st.minPoints = clamp(num(t.value), 0, 99);
  });

  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest && e.target.closest('[data-action="ai-break"]');
    if (!el) return;
    e.preventDefault();
    var i = el.getAttribute('data-ai');
    var row = document.querySelector('[data-break="' + i + '"]');
    if (row) row.hidden = !row.hidden;
  });

  document.addEventListener('change', function (e) {
    if (!e.target) return;
    if (e.target.id === 'aiFile') { aiHandleFile(e.target.files && e.target.files[0]); return; }
    /* 自动保存时客户名可能还没填（存成「待确认客户」）；改名/补名后同步到那张报价单 */
    if (e.target.id === 'aiCustomer') {
      var st = aiState();
      var q = st.savedQuoteId ? Store.quote(st.savedQuoteId) : null;
      var name = String(e.target.value || '').trim();
      if (!q || !name || q.customerName === name) return;
      q.customerName = name.slice(0, 60);
      q.customerId = (Store.customerByName(q.customerName) || {}).id || '';
      q.updatedAt = today() + ' ' + nowTime();
      Store.log('修改报价单客户名称', q.no + ' · ' + q.customerName, { tag: 'quote', ref: q.id });
      Store.save();
      toast('已把客户名称同步到报价单 ' + q.no);
    }
  });

  document.addEventListener('click', function (e) {
    var drop = e.target && e.target.closest && e.target.closest('.ai-drop');
    if (drop) { var input = document.getElementById('aiFile'); if (input) input.click(); }
  });

  document.addEventListener('dragover', function (e) {
    var drop = e.target && e.target.closest && e.target.closest('.ai-drop');
    if (!drop) return;
    e.preventDefault(); drop.classList.add('is-over');
  });
  document.addEventListener('dragleave', function (e) {
    var drop = e.target && e.target.closest && e.target.closest('.ai-drop');
    if (drop) drop.classList.remove('is-over');
  });
  document.addEventListener('drop', function (e) {
    var drop = e.target && e.target.closest && e.target.closest('.ai-drop');
    if (!drop) return;
    e.preventDefault(); drop.classList.remove('is-over');
    aiHandleFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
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
    var st = aiState();
    var s = Store.state.settings;
    var info = CD.bridge && CD.bridge.info;
    var kbInfo = info && info.kb;
    var ready = !!(CD.bridge && CD.bridge.online() && CD.bridge.ai());
    return '<div class="ai-quote-page">' +
      '<section class="card ai-hero">' +
        '<div class="card-head"><div><h3>上传客户需求单，AI 拆解后报价</h3><div class="sub">先拆完整需求清单，再按报价知识库逐行计价；知识库没有官方价的物料标待核价，不猜价格</div></div><span class="tag tag-strong">' + esc(s.company) + '</span></div>' +
        '<div class="card-body">' +
          '<div class="ai-drop" id="aiDrop" role="button" tabindex="0" aria-label="上传客户需求单">' +
            icon('file') +
            '<div class="big">点击或拖入客户询价单</div>' +
            '<div class="tiny muted">支持 .xlsx / .docx / .txt / .csv / .md · 文件只在本机解析，不上传</div>' +
            (st.fileName ? '<div class="tag tag-strong mt-2">已读取：' + esc(st.fileName) + '</div>' : '') +
            (st.uploadNote ? '<div class="tiny muted">' + esc(st.uploadNote) + '</div>' : '') +
          '</div>' +
          '<input type="file" id="aiFile" accept=".txt,.md,.csv,.docx,.xlsx,.xls" hidden>' +
          '<details class="mt-3"' + (st.text && !st.fileName ? ' open' : '') + '><summary style="cursor:pointer;font-size:13px;color:var(--muted)">或直接粘贴原文</summary>' +
            '<textarea class="textarea mt-2" id="aiText" rows="6" placeholder="把客户的询价单原文贴进来">' + esc(st.text) + '</textarea></details>' +
          '<div class="form-grid mt-4">' +
            '<div class="field"><label for="aiCustomer">客户名称</label><input class="input" id="aiCustomer" value="' + esc(st.customer) + '" placeholder="AI 识别到会自动带出">' + (st.needCustomer ? '<span class="help" style="color:var(--danger)">客户版报价单要写客户名称，先填一下</span>' : '') + '</div>' +
            aiMarginField('aiRebate', '可拿返点', st.rebate, 0, 99, 1, '按官网折扣价计，如 35%') +
            aiMarginField('aiTargetPoints', '最大赚点', st.targetPoints, 0, 99, 1, '决定本单报价；填 15 表示按 15% 返点报价') +
            aiMarginField('aiMinPoints', '最小赚点', st.minPoints, 0, 99, 1, '决定底线价；低于它要 G1 审批') +
          '</div>' +
          '<div class="row wrap mt-4"><button class="btn btn-primary btn-lg" type="button" data-action="ai-run"' + (st.busy ? ' disabled' : '') + '>' + icon('spark') + (st.busy ? 'AI 拆解中…' : 'AI 拆解并报价') + '</button>' +
            (st.result || st.error ? '<button class="btn btn-ghost" type="button" data-action="ai-clear">' + icon('refresh') + '清空重来</button>' : '') +
            '<span class="help">' + (ready ? '能力服务在线' + (kbInfo ? ' · ' + (kbInfo.serviceSkus || 0) + ' 类物料 · 快照 ' + esc(kbInfo.capturedAt || '') : '') : '能力服务未连接（' + esc(CD.bridge.config().url) + '）：<a href="#" data-action="ai-reconnect">重试连接</a>') + '</span>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<div class="mt-4" id="aiResult">' + ((st.result || st.error || st.busy) ? aiResultHTML(st) : '') + '</div>' +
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
    var tiers = E.docTiers(q);
    if (!tiers.length) tiers = [{ key: 'recommended', name: '推荐价', primary: true, discount: q.discount, dealAmount: q.dealAmount, belowFloor: false, requiresG1: false }];
    var rec = tiers.filter(function (t) { return t.primary; })[0] || tiers[tiers.length - 1];
    var customer = Store.customer(q.customerId);
    var statusText = meta.label;
    var stamp = '';
    if (meta.label === '待 G1 审批') stamp = '<span class="doc-stamp">审批中 · 未生效</span>';
    else if (meta.label === '已锁单') stamp = '<span class="doc-stamp">G1 已锁单</span>';
    var s = Store.state.settings;
    /* 客户版也要写清官网价的真实来源：算价 API 还是知识库快照，不能让客户以为快照是实时官网价 */
    var lineSource = q.pricingSource || ((q.lines && q.lines[0] && q.lines[0].priceSource === 'api') ? 'api' : 'kb');
    var priceSourceLabel = q.pricingSourceLabel || (lineSource === 'api' ? '腾讯云算价 API' : '知识库快照（非实时官网价）');
    var priceSourceDate = (q.lines && q.lines[0] && q.lines[0].capturedAt) || '';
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
      (q.lines && q.lines.length
        ? (function () {
          /* 客户版固定列：官网价与对客报价；不随任何开关渲染内部字段 */
          var head = '<tr><th style="width:4%">#</th><th style="width:13%">项目</th><th style="width:19%">规格 / 物料</th><th style="width:6%">数量</th><th class="num" style="width:11%">原价（年）</th><th class="num" style="width:7%">官网折扣</th><th class="num" style="width:11%">折后官网价（年）</th><th class="num" style="width:11%">本单报价（年）</th></tr>';
          var body = q.lines.map(function (l, i) {
            var off = Number(l.officialAmount != null ? l.officialAmount : l.listAmount) || 0;
            var ours = Number(l.ourAmount != null ? l.ourAmount : l.listAmount) || 0;
            var list = Number(l.listAmount) || 0;
            return '<tr><td>' + (i + 1) + '</td><td>' + esc(l.name) + '</td><td>' + esc(l.skuSpec || l.spec || '') + (l.note ? '<br><span class="tiny muted">' + esc(l.note) + '</span>' : '') + '</td><td class="num">' + (l.qty || '') + ' ' + esc(l.unit || '') + '</td>' +
              '<td class="num">' + (list > 0 ? fmtMoney(list) : '—') + '</td><td class="num">' + fmtDiscount(l.officialDiscount) + '</td>' +
              '<td class="num">' + fmtMoney(off) + '</td><td class="num"><b>' + fmtMoney(ours) + '</b></td></tr>';
          }).join('');
          var total = q.lines.reduce(function (a, l) { return a + (Number(l.ourAmount != null ? l.ourAmount : l.listAmount) || 0); }, 0);
          return '<h4>资源明细</h4>' +
            '<table class="doc-lines"><thead>' + head + '</thead><tbody>' + body + '</tbody><tfoot><tr><td colspan="7" class="num"><b>本单报价合计（含税 / 年）</b></td><td class="num"><b>' + fmtMoney(total) + '</b></td></tr></tfoot></table>' +
            '<p class="tiny muted">原价按官网标准价计（CVM 为标准月价 × 合同周期）；官网折扣 = 折后官网价 ÷ 原价；知识库只存官方折后价的物料，原价按官方价计、折扣显示「—」，不推算。官网价来源：' + esc(priceSourceLabel) + (priceSourceDate ? '（取价日期 ' + esc(priceSourceDate) + '）' : '') + '；本单报价已包含客户折扣。' +
            ((q.unpriced && q.unpriced.length) ? '<br>另有 ' + q.unpriced.length + ' 项暂无官方价，未计入本报价：' + q.unpriced.map(function (u) { return esc(u.name); }).join('、') + '。需人工核价后补充。' : '') + '</p>';
        })()
        : '') +
      '<table><thead><tr><th style="width:16%">方案</th><th>服务内容</th><th style="width:19%">合同金额（含税）</th><th style="width:24%">付款安排</th></tr></thead><tbody>' +
        tiers.map(function (t) {
          var isRec = !!t.primary;
          var tierName = t.name || (t.key === 'standard' ? '标准档' : (t.key === 'recommended' ? '推荐档' : '基础档'));
          var tierService = t.key === 'standard' ? '；含季度用量复盘、续费提醒与专属客户经理'
            : t.key === 'recommended' ? '；含季度用量复盘与续费提醒'
              : '；含基础工单支持，不含复盘与专属客户经理';
          var seatSuffix = q.seats ? ((q.product.indexOf('坐席') >= 0 || q.product.indexOf('台') >= 0) ? '' : '，' + q.seats + ' 个坐席') : '';
          return '<tr><td>' + tierName + (isRec ? '<br><span style="color:#2457f5;font-size:12px">推荐</span>' : '') + '</td><td>' + esc(q.product) + seatSuffix + tierService + '。</td><td class="num">' + fmtMoney(t.dealAmount) + '</td><td>' + (t.key === 'floor' ? '100% 预付' : '预付 ' + Math.round(q.params.prepayRatio * 100) + '%，尾款 ' + q.params.paymentDays + ' 天') + '</td></tr>';
        }).join('') +
      '</tbody></table>' +
      (q.lines && q.lines.length
        ? (function () {
          /* 第二张表同样只保留官网价、对客报价与官方来源；内部字段不进入客户版 */
          var head = '<tr><th style="width:15%">项目</th><th style="width:14%">官网单价</th><th style="width:7%">数量</th><th class="num" style="width:12%">官网价（年）</th><th class="num" style="width:12%">本单报价（年）</th><th>来源页面 / 位置</th></tr>';
          var body = q.lines.map(function (l) {
            var off = Number(l.officialAmount != null ? l.officialAmount : l.listAmount) || 0;
            var ours = Number(l.ourAmount != null ? l.ourAmount : l.listAmount) || 0;
            return '<tr><td>' + esc(l.name) + '</td><td>' + fmtMoney(l.officialUnit, 2) + ' ' + esc(l.unitBasis || '') + '</td><td class="num">' + (l.qty || '') + ' ' + esc(l.unit || '') + '</td><td class="num">' + fmtMoney(off) + '</td>' +
              '<td class="num">' + fmtMoney(ours) + '</td><td class="tiny">' + esc(l.sourceTitle || '') + (l.sourceLocator ? '<br>' + esc(l.sourceLocator) : '') + '</td></tr>';
          }).join('');
          return '<h4>计价依据与来源</h4><table class="doc-basis"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
        })()
        : '') +
      '<h4>推荐方案</h4>' +
      '<p style="margin:0 0 6px">推荐方案：' + (rec ? (rec.name || (rec.key === 'standard' ? '标准档' : (rec.key === 'recommended' ? '推荐档' : '基础档'))) : '推荐档') + ' ' + fmtMoney(rec ? rec.dealAmount : q.dealAmount) + '（含 ' + Math.round(q.params.vatRate * 100) + '% 增值税）。含 7×12 小时工单响应、季度用量复盘、到期前 90/60/30/7 天续费提醒。</p>' +
      '<h4>付款与开票</h4>' +
      '<ul class="doc-terms">' +
        '<li>预付款：合同签署后 5 个工作日内支付 ' + Math.round(q.params.prepayRatio * 100) + '%（' + fmtMoney(q.dealAmount * q.params.prepayRatio) + '）。</li>' +
        '<li>尾款：服务验收后 ' + q.params.paymentDays + ' 天内支付剩余 ' + fmtMoney(q.dealAmount * (1 - q.params.prepayRatio)) + '。</li>' +
        '<li>发票：增值税专用发票，税率 ' + Math.round(q.params.vatRate * 100) + '%，收票后 10 个工作日内寄出。</li>' +
        '<li>本报价有效期至 ' + esc(q.validUntil) + '；逾期或厂商政策调整需重新核价。</li>' +
        '<li>报价不含客户侧网络改造、等保测评等第三方费用。</li>' +
      '</ul>' +
      '<div class="doc-sign"><div>甲方（盖章）<div class="line"></div>日期：</div><div>乙方（盖章）<div class="line"></div>日期：</div></div>' +
      '<p class="doc-note">本报价由 CloudDesk 生成，快照编号 ' + esc(q.snapshotHash) + '，有效期至 ' + esc(q.validUntil) + '。本页为客户版，仅列对客报价信息；最终价格以双方盖章合同为准。</p>' +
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
