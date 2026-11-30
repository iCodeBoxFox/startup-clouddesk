/* CloudDesk · 客户续费、线索承接、内容发布、诊断报告、规则与设置 */
(function (root) {
  'use strict';

  var CD = root.CloudDesk;
  var E = root.CloudDeskEngine;
  var Store = root.CloudDeskStore;
  var Seed = root.CloudDeskSeed;
  var H = CD.helpers;
  var esc = H.esc;
  var fmtMoney = H.fmtMoney;
  var fmtPct = H.fmtPct;
  var fmtNum = H.fmtNum;
  var icon = H.icon;
  var statusPill = H.statusPill;
  var today = H.today;
  var toast = H.toast;
  var openModal = H.openModal;
  var closeModal = H.closeModal;
  var refresh = function () { CD.refresh(); };
  var navigate = H.navigate;
  var num = E.n;
  var $ = H.$;
  var $$ = H.$$;

  /* ============================================================
   * 客户与续费
   * ============================================================ */
  var CFILTERS = [
    { k: 'all', label: '全部' }, { k: 'd7', label: '7 天内' }, { k: 'd30', label: '30 天内' },
    { k: 'd60', label: '60 天内' }, { k: 'd90', label: '90 天内' }, { k: 'expired', label: '已过期' },
    { k: 'renewed', label: '已续费' }, { k: 'churned', label: '已流失' }
  ];

  function customerMatch(c, k) {
    if (k === 'all') return true;
    if (k === 'renewed') return c.status === 'renewed';
    if (k === 'churned') return c.status === 'churned';
    if (c.status !== 'active') return false;
    var d = E.renewalInfo(c.expiry, today()).daysLeft;
    if (k === 'expired') return d < 0;
    if (k === 'd7') return d >= 0 && d <= 7;
    if (k === 'd30') return d >= 0 && d <= 30;
    if (k === 'd60') return d >= 0 && d <= 60;
    if (k === 'd90') return d >= 0 && d <= 90;
    return true;
  }

  function reminderLine(c, day) {
    var sent = c.reminders && c.reminders[day];
    var info = E.renewalInfo(c.expiry, today());
    if (sent) return '<div class="between" style="padding:7px 0;border-bottom:1px dashed var(--line-soft);font-size:12px"><span class="row">' + icon('check') + ' 到期前 ' + day + ' 天提醒</span><span class="muted">' + esc(sent) + ' 已发</span></div>';
    var can = c.status === 'active' && info.daysLeft >= 0 && info.daysLeft <= day;
    return '<div class="between" style="padding:7px 0;border-bottom:1px dashed var(--line-soft);font-size:12px"><span class="row" style="color:var(--muted)">' + icon('clock') + ' 到期前 ' + day + ' 天提醒</span>' +
      (can ? '<button class="btn btn-outline btn-sm" data-action="send-reminder" data-id="' + c.id + '" data-days="' + day + '">发企微提醒</button>' : '<span class="muted tiny">' + (info.daysLeft < 0 ? '已过节点' : '未到节点') + '</span>') + '</div>';
  }

  function renderCustomers() {
    var st = Store.state;
    var s = st.settings;
    var all = st.customers;
    var filter = CD.ui.customerFilter || 'all';
    var counts = {};
    CFILTERS.forEach(function (f) { counts[f.k] = all.filter(function (c) { return customerMatch(c, f.k); }).length; });
    var rows = all.filter(function (c) { return customerMatch(c, filter); });

    var active = all.filter(function (c) { return c.status === 'active'; });
    var renew90 = active.filter(function (c) { return E.renewalInfo(c.expiry, today()).daysLeft <= 90; });
    var annual90 = renew90.reduce(function (a, c) { return a + c.annualFee; }, 0);
    var netTotal = 0;
    active.forEach(function (c) { netTotal += H.customerNet(c).netProfit; });
    var renewed = all.filter(function (c) { return c.status === 'renewed'; }).length;
    var churned = all.filter(function (c) { return c.status === 'churned'; }).length;
    var rate = (renewed + churned) ? renewed / (renewed + churned) : null;

    return '<div class="page-head"><div><h2>客户台账与续费</h2><p class="sub">账号、坐席、到期日、年费、成本、净收入放在一屏。到期前 90/60/30/7 天提醒，续费报价按同一套口径生成，不用再翻聊天记录。</p></div></div>' +
      '<div class="kpis">' +
        '<div class="stat"><div class="stat-label">在管客户</div><div class="stat-value">' + active.length + ' 家</div><div class="stat-foot">' + all.length + ' 家客户档案</div></div>' +
        '<div class="stat"><div class="stat-label">90 天内到期年费</div><div class="stat-value">' + fmtMoney(annual90) + '</div><div class="stat-foot">' + renew90.length + ' 家进入续费窗口</div></div>' +
        '<div class="stat"><div class="stat-label">在管净收入（年）</div><div class="stat-value">' + fmtMoney(netTotal) + '</div><div class="stat-foot">已扣返佣、资金占用与税</div></div>' +
        '<div class="stat"><div class="stat-label">续费率</div><div class="stat-value">' + (rate == null ? '—' : fmtPct(rate, 0)) + '</div><div class="stat-foot">' + renewed + ' 已续 / ' + churned + ' 已流失</div></div>' +
      '</div>' +
      '<div class="chips" style="margin-bottom:14px">' + CFILTERS.map(function (f) {
        return '<button class="chip ' + (filter === f.k ? 'is-active' : '') + '" type="button" data-action="customer-filter" data-k="' + f.k + '">' + f.label + ' <span class="count">' + counts[f.k] + '</span></button>';
      }).join('') + '</div>' +
      '<div class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>客户 / 产品</th><th class="num">坐席</th><th>到期</th><th class="num">年费（含税）</th><th class="num">成本</th><th class="num">净收入</th><th class="num">净利率</th><th>状态</th><th class="actions">操作</th></tr></thead><tbody>' +
        rows.map(function (c) {
          var info = E.renewalInfo(c.expiry, today());
          var n = H.customerNet(c);
          var meta = H.customerMeta(c);
          var pillCls = info.daysLeft < 0 ? 'urgent' : (info.daysLeft <= 30 ? 'soon' : '');
          return '<tr><td><div class="main-cell">' + esc(c.name) + '</div><div class="sub-cell">' + esc(c.product) + '</div></td>' +
            '<td class="num">' + (c.seats || '—') + '</td>' +
            '<td class="nowrap"><div>' + esc(c.expiry) + '</div><span class="days-pill ' + pillCls + '">' + esc(info.label) + '</span></td>' +
            '<td class="num strong">' + fmtMoney(c.annualFee) + '</td>' +
            '<td class="num muted">' + fmtMoney(c.cost) + '</td>' +
            '<td class="num">' + fmtMoney(n.netProfit) + '</td>' +
            '<td class="num" style="color:' + (n.netMargin < s.minMargin ? 'var(--danger)' : 'var(--ok)') + '">' + fmtPct(n.netMargin, 1) + '</td>' +
            '<td>' + statusPill(meta.label, meta.cls) + '</td>' +
            '<td class="actions"><button class="btn btn-ghost btn-sm" data-action="open-customer" data-id="' + c.id + '">详情</button>' +
            (c.status === 'active' ? '<button class="btn btn-primary btn-sm" data-action="renew-modal" data-id="' + c.id + '" data-uplift="0.05">续费报价</button>' : '') + '</td></tr>';
        }).join('') +
        (rows.length ? '' : '<tr><td colspan="9"><div class="empty"><div class="ico">' + icon('users') + '</div><h4>这个筛选下没有客户</h4><p>换一个到期区间，或新增一个客户档案。</p></div></td></tr>') +
      '</tbody></table></div></div>' +
      '<p class="help mt-3">净收入按年费口径估算：不含税收入 − 不含税成本 + 返佣 − 资金占用。资金占用按公司默认预付与账期计算，单客户可在报价引擎里精算。</p>';
  }

  CD.actions['customer-filter'] = function (el) { CD.ui.customerFilter = el.getAttribute('data-k'); refresh(); };

  CD.actions['open-customer'] = function (el) {
    var c = Store.customer(el.getAttribute('data-id'));
    if (!c) return;
    var info = E.renewalInfo(c.expiry, today());
    var n = H.customerNet(c);
    var meta = H.customerMeta(c);
    var body = '<div class="between wrap" style="margin-bottom:14px">' + statusPill(meta.label, meta.cls) + '<span class="days-pill ' + (info.daysLeft < 0 ? 'urgent' : info.daysLeft <= 30 ? 'soon' : '') + '">' + esc(info.label) + '</span></div>' +
      '<div class="kv-list" style="margin-bottom:14px">' +
        '<div><span>联系人</span><strong>' + esc(c.contact || '—') + ' · ' + esc(c.phone || '') + '</strong></div>' +
        '<div><span>产品 / 坐席</span><strong>' + esc(c.product) + (c.seats ? ' · ' + c.seats + ' 坐席' : '') + '</strong></div>' +
        '<div><span>年费（含税）</span><strong>' + fmtMoney(c.annualFee) + '</strong></div>' +
        '<div><span>厂商成本（含税）</span><strong>' + fmtMoney(c.cost) + '</strong></div>' +
        '<div><span>净收入 / 净利率</span><strong>' + fmtMoney(n.netProfit) + ' · ' + fmtPct(n.netMargin, 1) + '</strong></div>' +
        '<div><span>到期日</span><strong>' + esc(c.expiry) + '</strong></div>' +
      '</div>' +
      (c.notes ? '<div class="callout" style="margin-bottom:14px">' + icon('file') + '<div>' + esc(c.notes) + '</div></div>' : '') +
      '<h4 style="font-size:13px;margin-bottom:6px">续费提醒记录</h4>' +
      '<div style="border:1px solid var(--line);border-radius:8px;padding:2px 12px">' +
        [90, 60, 30, 7].map(function (d) { return reminderLine(c, d); }).join('') +
      '</div>' +
      (c.status === 'churned' ? '<p class="help mt-2" style="color:var(--danger)">流失原因：' + esc(c.churnReason || '未填写') + (c.churnNote ? ' · ' + esc(c.churnNote) : '') + '</p>' : '') +
      '<p class="help mt-2">当前阶段：' + esc(c.stage || '正常') + '。提醒按到期日自动判断节点，发送记录写进动作留痕。</p>';
    var footer = '<button class="btn btn-ghost" type="button" data-action="close-modal">关闭</button>' +
      (c.status === 'active' ? '<button class="btn btn-outline" type="button" data-action="churn-modal" data-id="' + c.id + '">标记流失</button>' +
        '<button class="btn btn-outline" type="button" data-action="renewed-customer" data-id="' + c.id + '">' + icon('check') + '标记已续费</button>' +
        '<button class="btn btn-primary" type="button" data-action="renew-modal" data-id="' + c.id + '" data-uplift="0.05">' + icon('calc') + '生成续费报价</button>' : '');
    openModal({ title: c.name, sub: esc(c.product) + ' · 到期 ' + esc(c.expiry), body: body, footer: footer });
  };

  CD.actions['send-reminder'] = function (el) {
    var id = el.getAttribute('data-id'), day = el.getAttribute('data-days');
    var c = Store.sendReminder(id, day);
    if (!c) return;
    closeModal(); refresh();
    toast('已发送到期前 ' + day + ' 天提醒 · ' + c.contact);
  };

  CD.actions['renewed-customer'] = function (el) {
    var c = Store.markRenewed(el.getAttribute('data-id'));
    if (!c) return;
    closeModal(); refresh();
    toast(c.name + ' 已标记续费');
  };

  CD.actions['churn-modal'] = function (el) {
    var c = Store.customer(el.getAttribute('data-id'));
    if (!c) return;
    openModal({
      title: '标记流失 · ' + c.name,
      sub: '流失原因会归档，用来复盘续费动作哪里没做到',
      body: '<div class="field"><label for="churnReason">流失原因<span class="req">*</span></label><select class="select" id="churnReason"><option value="">请选择</option><option>预算冻结</option><option>价格高于竞品</option><option>换供应商</option><option>业务关停</option><option>服务不满意</option><option>其他</option></select></div>' +
        '<div class="field mt-3"><label for="churnNote">补充说明</label><textarea class="textarea" id="churnNote" placeholder="例：采购说预算冻结到明年 Q1，已约定 1 月重新联系。"></textarea></div>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button><button class="btn btn-danger" type="button" data-action="confirm-churn" data-id="' + c.id + '">确认流失</button>'
    });
  };

  CD.actions['confirm-churn'] = function (el) {
    var reason = ($('#churnReason') || {}).value || '';
    var note = ($('#churnNote') || {}).value || '';
    if (!reason) { toast('请选择流失原因', 'err'); return; }
    Store.markChurned(el.getAttribute('data-id'), reason, note);
    closeModal(); refresh(); toast('已归档流失原因', 'warn');
  };

  /* 续费报价：默认建议价 + 快捷让利 + 人工输入成交价 */
  var RENEW_PRESETS = [
    { label: '让利 15%', factor: 0.85 },
    { label: '让利 10%', factor: 0.9 },
    { label: '让利 5%', factor: 0.95 },
    { label: '原价续', factor: 1 },
    { label: '上浮 5%', factor: 1.05 }
  ];

  function renewBase(c) {
    return {
      list: Math.round(c.annualFee * 1.15 / 100) * 100,
      cost: Math.round(c.cost * 1.02 / 100) * 100
    };
  }

  function renewCalc(c, deal) {
    var s = Store.state.settings;
    var b = renewBase(c);
    var d = Number(deal) || 0;
    var r = E.calcQuote({
      listAmount: b.list, unitCost: b.cost, discount: b.list > 0 ? d / b.list : 0,
      vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 1200,
      targetMargin: s.targetMargin, minMargin: s.minMargin
    });
    return { list: b.list, cost: b.cost, r: r, delta: c.annualFee > 0 ? d / c.annualFee - 1 : 0 };
  }

  function renewRiskHTML(c, deal) {
    var r = renewCalc(c, deal).r;
    if (!(deal > 0)) return '<div class="risk-box risk-warn">' + icon('alert') + '<div>请填写续费成交价；可以直接输入想让的价，不受快捷选项限制。</div></div>';
    if (r.floorAmount == null) return '<div class="risk-box risk-warn">' + icon('alert') + '<div>' + esc(r.floorError) + '</div></div>';
    if (r.dealAmount < r.floorAmount - E.EPS) return '<div class="risk-box risk-warn">' + icon('alert') + '<div>成交价低于最低成交价 ' + fmtMoney(r.floorAmount) + '，生成后进入 G1 审批，审批前不能对客。</div></div>';
    return '<div class="risk-box risk-ok">' + icon('shield') + '<div>高于最低成交价 ' + fmtMoney(r.floorAmount) + '，生成后自动锁单，并保留价格快照。</div></div>';
  }

  function renewFiguresHTML(c, deal) {
    var x = renewCalc(c, deal);
    var r = x.r;
    return '<div><span>上一年年费</span><strong>' + fmtMoney(c.annualFee) + '</strong></div>' +
      '<div><span>较上一年</span><strong id="renewDelta">' + (x.delta > 0 ? '+' : '') + fmtPct(x.delta, 1) + '</strong></div>' +
      '<div><span>新年度标价</span><strong id="renewList">' + fmtMoney(x.list) + '</strong></div>' +
      '<div><span>续费折扣</span><strong id="renewDiscount">' + fmtPct(x.list > 0 ? r.dealAmount / x.list : 0, 1) + '</strong></div>' +
      '<div><span>最低成交价</span><strong id="renewFloor">' + (r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解') + '</strong></div>' +
      '<div><span>预估净收入</span><strong id="renewNet">' + fmtMoney(r.netProfit) + '</strong></div>' +
      '<div><span>净利率</span><strong id="renewMargin">' + fmtPct(r.netMargin, 1) + '</strong></div>' +
      '<div><span>成本（含税）</span><strong>' + fmtMoney(x.cost) + '</strong></div>';
  }

  function applyRenewPrice(input) {
    var c = Store.customer(input.getAttribute('data-renew-id'));
    if (!c) return;
    var deal = Math.max(0, num(input.value));
    var x = renewCalc(c, deal);
    var r = x.r;
    var btn = $('[data-action="create-renewal"]');
    if (btn) {
      btn.setAttribute('data-deal', String(deal));
      btn.disabled = !(deal > 0);
    }
    var set = function (id, text, color) {
      var el = document.getElementById(id);
      if (!el) return;
      el.textContent = text;
      if (color) el.style.color = color;
    };
    set('renewDelta', (x.delta > 0 ? '+' : '') + fmtPct(x.delta, 1), x.delta < 0 ? 'var(--warn)' : '');
    set('renewList', fmtMoney(x.list));
    set('renewDiscount', fmtPct(x.list > 0 ? r.dealAmount / x.list : 0, 1));
    set('renewFloor', r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解');
    set('renewNet', fmtMoney(r.netProfit));
    set('renewMargin', fmtPct(r.netMargin, 1), r.netMargin < Store.state.settings.minMargin ? 'var(--danger)' : 'var(--ok)');
    var risk = document.getElementById('renewRisk');
    if (risk) risk.innerHTML = renewRiskHTML(c, deal);
  }

  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'renewDeal') applyRenewPrice(e.target);
  });

  CD.actions['renew-modal'] = function (el) {
    var c = Store.customer(el.getAttribute('data-id'));
    if (!c) return;
    var b = renewBase(c);
    var uplift = num(el.getAttribute('data-uplift') || 0.05);
    var deal = Math.round(c.annualFee * (1 + uplift) / 100) * 100;
    var presetDeals = RENEW_PRESETS.map(function (p) { return Math.round(c.annualFee * p.factor / 100) * 100; });
    openModal({
      title: '续费报价 · ' + c.name,
      sub: esc(c.product) + ' · 到期 ' + esc(c.expiry),
      body: '<div class="field"><label for="renewDeal">续费成交价（含税）</label>' +
          '<div class="input-affix"><input class="input num" id="renewDeal" type="number" min="0" step="100" value="' + deal + '" data-renew-id="' + c.id + '" data-renew-list="' + b.list + '" data-renew-cost="' + b.cost + '"><span class="affix">元</span></div>' +
          '<span class="help">默认按上一年年费上浮 5% 给建议价；老客户、大客户可以直接输入任意成交价，让利不受选项限制。</span></div>' +
        '<div class="chips" style="margin:12px 0 14px">' + RENEW_PRESETS.map(function (p, i) {
          return '<button class="chip' + (Math.abs(presetDeals[i] - deal) < 1 ? ' is-active' : '') + '" type="button" data-action="renew-preset" data-deal="' + presetDeals[i] + '">' + p.label + '</button>';
        }).join('') + '</div>' +
        '<div class="kv-list" style="margin-bottom:12px">' + renewFiguresHTML(c, deal) + '</div>' +
        '<div id="renewRisk">' + renewRiskHTML(c, deal) + '</div>' +
        '<p class="help mt-2">生成后会写入客户台账与报价单台账；客户版 PDF 不含成本与返佣。官方价参考：<a href="#/kb">报价知识库</a>。</p>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button>' +
        '<button class="btn btn-primary" type="button" data-action="create-renewal" data-id="' + c.id + '" data-deal="' + deal + '">' + icon('file') + '生成续费报价单</button>'
    });
    applyRenewPrice(document.getElementById('renewDeal'));
  };

  CD.actions['renew-preset'] = function (el) {
    var input = document.getElementById('renewDeal');
    if (!input) return;
    input.value = el.getAttribute('data-deal');
    applyRenewPrice(input);
    $$('.chip[data-action="renew-preset"]').forEach(function (b) { b.classList.toggle('is-active', b === el); });
  };

  CD.actions['create-renewal'] = function (el) {
    var deal = num(el.getAttribute('data-deal'));
    var c = Store.customer(el.getAttribute('data-id'));
    if (!c) return;
    if (!(deal > 0)) { toast('请先填写续费成交价', 'err'); return; }
    if (deal > renewBase(c).list * 1.5) { toast('续费成交价不能超过标价的 1.5 倍', 'err'); return; }
    var q = Store.generateRenewalQuote(c.id, null, null, deal);
    if (!q) return;
    closeModal(); refresh();
    if (CD.openQuote) CD.openQuote(q.id, true);
    toast('续费报价已生成 · ' + q.no);
  };

  CD.actions['add-customer-modal'] = function () {
    var defExpiry = E.addDays(today(), 30);
    openModal({
      title: '新增客户',
      sub: '先建档案，到期日会自动进入续费日历',
      body: '<div class="form-grid">' +
        '<div class="field span-2"><label for="custName">客户全称<span class="req">*</span></label><input class="input" id="custName" placeholder="例：杭州某某科技有限公司"></div>' +
        '<div class="field"><label for="custContact">联系人</label><input class="input" id="custContact"></div>' +
        '<div class="field"><label for="custPhone">手机 / 企微</label><input class="input" id="custPhone"></div>' +
        '<div class="field span-2"><label for="custProduct">产品 / 资源包<span class="req">*</span></label><input class="input" id="custProduct" placeholder="例：腾讯云 CVM 包年 · 20 台"></div>' +
        '<div class="field"><label for="custFamily">产品线</label><select class="select" id="custFamily"><option>腾讯云</option><option>WorkBuddy</option><option>混合</option></select></div>' +
        '<div class="field"><label for="custSeats">坐席 / 数量</label><input class="input num" id="custSeats" type="number" min="0" value="0"></div>' +
        '<div class="field"><label for="custExpiry">到期日<span class="req">*</span></label><input class="input" id="custExpiry" type="date" value="' + defExpiry + '"></div>' +
        '<div class="field"><label for="custFee">年费（含税）<span class="req">*</span></label><input class="input num" id="custFee" type="number" min="0" placeholder="120000"></div>' +
        '<div class="field"><label for="custCost">厂商成本（含税）</label><input class="input num" id="custCost" type="number" min="0" placeholder="84000"></div>' +
        '<div class="field"><label for="custNotes">备注</label><input class="input" id="custNotes" placeholder="续费关注点、决策人"></div>' +
      '</div>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button><button class="btn btn-primary" type="button" data-action="create-customer">保存客户</button>'
    });
  };

  CD.actions['create-customer'] = function () {
    var name = ($('#custName') || {}).value || '';
    var product = ($('#custProduct') || {}).value || '';
    var fee = num(($('#custFee') || {}).value);
    if (!name.trim()) { toast('请填写客户全称', 'err'); $('#custName').focus(); return; }
    if (!product.trim()) { toast('请填写产品 / 资源包', 'err'); $('#custProduct').focus(); return; }
    if (!(fee > 0)) { toast('请填写年费', 'err'); $('#custFee').focus(); return; }
    Store.addCustomer({
      name: name.trim(), product: product.trim(), contact: (($('#custContact') || {}).value || '').trim(),
      phone: (($('#custPhone') || {}).value || '').trim(), family: (($('#custFamily') || {}).value || '腾讯云'),
      seats: num(($('#custSeats') || {}).value), expiry: (($('#custExpiry') || {}).value || E.addDays(today(), 30)),
      annualFee: fee, cost: num(($('#custCost') || {}).value), notes: (($('#custNotes') || {}).value || '').trim()
    });
    closeModal(); refresh(); toast('客户已建档 · 已进入续费日历');
  };

  /* ============================================================
   * 线索承接
   * ============================================================ */
  var LEAD_STEPS = [
    { d: 0, title: '自动欢迎（30 秒内）', body: '企微 + 短信双通道发欢迎语，附测算器链接', channel: '企微' },
    { d: 1, title: '报价区间与测算表', body: '按坐席规模发三档报价区间，邀请回填用量', channel: '企微' },
    { d: 2, title: '同规模客户案例', body: '发一个同规模客户续费前后的净利率对比', channel: '企微' },
    { d: 3, title: '12 章诊断报告', body: '用量、成本、续费风险自动生成 PDF', channel: '邮件' },
    { d: 5, title: '续费清单模板', body: '到期前 90/60/30/7 天该做什么，一页清单', channel: '企微' },
    { d: 7, title: '人工跟进', body: '销售约 20 分钟电话，确认坐席与预算', channel: '电话' }
  ];

  function leadElapsed(l) {
    return Math.max(0, E.daysBetween((l.createdAt || today()).slice(0, 10), today()));
  }
  function welcomeText(l) {
    return '您好' + l.name + '，我是云启渠道的客户经理。看到您在测算器上关注「' + (l.need || '云资源报价') + '」，按您 ' + (l.scale || '当前') + '的规模，续费前先把底价和净收入算清楚最省事。我稍后发您一份三档报价对比，明天再跟您确认，可以吗？';
  }
  function parseSeats(scale) {
    var m = String(scale || '').match(/(\d+)\s*(?:[–\-~至]\s*(\d+))?/);
    if (!m) return 30;
    if (m[2]) return Math.round((Number(m[1]) + Number(m[2])) / 2);
    return Number(m[1]) || 30;
  }

  function renderLeads() {
    var st = Store.state;
    var filter = CD.ui.leadFilter || 'all';
    var leads = st.leads;
    var counts = { all: leads.length, new: 0, nurturing: 0, quoted: 0, churned: 0 };
    leads.forEach(function (l) { counts[l.status] = (counts[l.status] || 0) + 1; });
    var rows = filter === 'all' ? leads : leads.filter(function (l) { return l.status === filter; });
    var conv = leads.length ? leads.filter(function (l) { return l.status === 'quoted'; }).length / leads.length : 0;
    var waitReply = leads.filter(function (l) { return l.status === 'new'; }).length;

    return '<div class="page-head"><div><h2>线索自动承接</h2><p class="sub">测算器留资、私信、评论进来后，30 秒内发欢迎语、自动打标签，按 7 天节奏培育。销售只需要在最后一天打电话。<a href="calc.html" target="_blank" rel="noopener">打开客户测算器 ↗</a></p></div></div>' +
      '<div class="kpis">' +
        '<div class="stat"><div class="stat-label">线索总数</div><div class="stat-value">' + leads.length + ' 条</div><div class="stat-foot">' + waitReply + ' 条新线索待首次跟进</div></div>' +
        '<div class="stat"><div class="stat-label">培育中</div><div class="stat-value">' + (counts.nurturing || 0) + ' 条</div><div class="stat-foot">自动序列运行中</div></div>' +
        '<div class="stat"><div class="stat-label">已转报价</div><div class="stat-value">' + (counts.quoted || 0) + ' 条</div><div class="stat-foot">转化率 ' + fmtPct(conv, 0) + '</div></div>' +
        '<div class="stat"><div class="stat-label">平均线索评分</div><div class="stat-value">' + (leads.length ? Math.round(leads.reduce(function (a, l) { return a + l.score; }, 0) / leads.length) : 0) + '</div><div class="stat-foot">按规模、需求、来源自动打分</div></div>' +
      '</div>' +
      '<div class="chips" style="margin-bottom:14px">' + [['all', '全部'], ['new', '新线索'], ['nurturing', '培育中'], ['quoted', '已转报价'], ['churned', '已流失']].map(function (f) {
        return '<button class="chip ' + (filter === f[0] ? 'is-active' : '') + '" type="button" data-action="lead-filter" data-k="' + f[0] + '">' + f[1] + ' <span class="count">' + (counts[f[0]] || 0) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="card"><div class="lead-list">' +
        rows.map(function (l) {
          var meta = H.leadMeta(l);
          var elapsed = leadElapsed(l);
          var next = LEAD_STEPS.find(function (s) { return s.d > elapsed; });
          return '<div class="lead-row">' +
            '<div><div class="lead-name">' + esc(l.name) + ' · ' + esc(l.company) + '</div><div class="lead-sub">' + esc(l.source) + ' · ' + esc(l.scale) + ' · ' + esc(l.createdAt) + '</div><div class="row wrap mt-2">' + l.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div></div>' +
            '<div class="score"><span class="score-bar"><i style="width:' + l.score + '%"></i></span><b>' + l.score + '</b></div>' +
            '<div>' + statusPill(meta.label, meta.cls) + '</div>' +
            '<div class="lead-next"><div class="lead-sub" style="color:var(--ink-2)">需求 · ' + esc(l.need) + '</div><div class="lead-sub">' + (l.status === 'quoted' ? '已关联报价单' : l.status === 'churned' ? '已归档：' + esc(l.churnReason || '') : '下一步 · D' + (next ? next.d : 7) + ' ' + (next ? next.title : '人工跟进')) + '</div><div class="lead-sub">培育进度 ' + Math.min(6, LEAD_STEPS.filter(function (s) { return s.d <= elapsed; }).length) + '/6</div></div>' +
            '<div class="actions"><button class="btn btn-ghost btn-sm" data-action="open-lead" data-id="' + l.id + '">培育详情</button>' +
            (l.status !== 'churned' && l.status !== 'quoted' ? '<button class="btn btn-primary btn-sm" data-action="lead-to-quote" data-id="' + l.id + '">转报价</button>' : '') + '</div>' +
            '</div>';
        }).join('') +
        (rows.length ? '' : '<div class="empty"><div class="ico">' + icon('inbox') + '</div><h4>这个筛选下没有线索</h4><p>换一个状态，或模拟一条测算器留资，看自动承接怎么跑。</p></div>') +
      '</div></div>' +
      '<p class="help mt-3">自动欢迎与 7 天序列按创建日推进；转报价会把线索状态改为「已转报价」并保留来源，方便回看哪条内容带来了客户。</p>';
  }

  CD.actions['lead-filter'] = function (el) { CD.ui.leadFilter = el.getAttribute('data-k'); refresh(); };

  CD.actions['open-lead'] = function (el) {
    var l = Store.lead(el.getAttribute('data-id'));
    if (!l) return;
    var meta = H.leadMeta(l);
    var elapsed = leadElapsed(l);
    var seq = LEAD_STEPS.map(function (s, idx) {
      var done = elapsed >= s.d;
      var next = !done && !LEAD_STEPS.some(function (x, i) { return i < idx && elapsed < x.d; });
      return '<div class="seq-step ' + (done ? 'done' : next ? 'next' : '') + '"><div class="seq-day">D' + s.d + ' · ' + esc(s.channel) + '</div><div class="seq-title">' + esc(s.title) + '</div><div class="seq-body">' + esc(s.body) + '</div></div>';
    }).join('');
    var body = '<div class="between wrap" style="margin-bottom:12px">' + statusPill(meta.label, meta.cls) + '<span class="tag">评分 ' + l.score + '</span></div>' +
      '<div class="kv-list" style="margin-bottom:14px">' +
        '<div><span>联系人 / 手机</span><strong>' + esc(l.name) + ' · ' + esc(l.phone || '—') + '</strong></div>' +
        '<div><span>来源 / 创建</span><strong>' + esc(l.source) + ' · ' + esc(l.createdAt) + '</strong></div>' +
        '<div><span>规模</span><strong>' + esc(l.scale) + '</strong></div>' +
        '<div><span>需求</span><strong>' + esc(l.need) + '</strong></div>' +
      '</div>' +
      '<div class="callout" style="margin-bottom:14px;border-color:#cfe0f5;background:var(--info-soft)">' + icon('send') + '<div><b>30 秒自动欢迎语</b>（' + esc(l.welcomedAt || l.createdAt) + ' 已发送）<br><span style="color:var(--muted)">' + esc(welcomeText(l)) + '</span></div></div>' +
      '<h4 style="font-size:13px;margin-bottom:8px">7 天培育序列</h4><div class="sequence">' + seq + '</div>' +
      (l.note ? '<p class="help mt-3">备注：' + esc(l.note) + '</p>' : '') +
      (l.status === 'churned' ? '<p class="help mt-2" style="color:var(--danger)">已流失 · ' + esc(l.churnReason || '') + '</p>' : '');
    var footer = '<button class="btn btn-ghost" type="button" data-action="close-modal">关闭</button>';
    if (l.status !== 'churned' && l.status !== 'quoted') {
      footer += '<button class="btn btn-outline" type="button" data-action="churn-lead-modal" data-id="' + l.id + '">标记流失</button>' +
        '<button class="btn btn-primary" type="button" data-action="lead-to-quote" data-id="' + l.id + '">' + icon('calc') + '带入报价引擎</button>';
    }
    openModal({ title: l.name + ' · ' + l.company, sub: esc(l.source) + ' · ' + esc(l.scale), body: body, footer: footer });
  };

  CD.actions['lead-to-quote'] = function (el) {
    var l = Store.lead(el.getAttribute('data-id'));
    if (!l) return;
    var seats = parseSeats(l.scale);
    var s = Store.state.settings;
    var list = Math.max(30000, Math.round(seats * 2600 / 1000) * 1000);
    var cost = Math.round(list * 0.7 / 100) * 100;
    var productName = (l.need || '').indexOf('WorkBuddy') >= 0 ? 'WorkBuddy 企业版'
      : (l.need || '').indexOf('腾讯云') >= 0 ? '腾讯云资源包'
        : (l.need || '云资源包');
    CD.setDraft({
      customerName: l.company,
      product: productName,
      seats: seats,
      listAmount: list,
      unitCost: cost,
      discount: 0.9,
      vatRate: s.vatRate,
      rebateRate: s.rebateRate,
      prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays,
      capitalRate: s.capitalRate,
      deliveryCost: 1200,
      targetMargin: s.targetMargin,
      note: '线索来自' + l.source + '，需求：' + l.need
    });
    CD.pendingLeadId = l.id;
    closeModal();
    navigate('#/quote');
    toast('已带入报价引擎，生成报价后线索自动转为「已转报价」');
  };

  CD.actions['churn-lead-modal'] = function (el) {
    var l = Store.lead(el.getAttribute('data-id'));
    if (!l) return;
    openModal({
      title: '线索流失 · ' + l.name,
      body: '<div class="field"><label for="leadChurn">流失原因</label><select class="select" id="leadChurn"><option value="">请选择</option><option>预算不足</option><option>选择了竞品</option><option>需求不明确</option><option>联系不上</option><option>非目标客户</option></select></div>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button><button class="btn btn-danger" type="button" data-action="confirm-lead-churn" data-id="' + l.id + '">确认流失</button>'
    });
  };

  CD.actions['confirm-lead-churn'] = function (el) {
    var reason = ($('#leadChurn') || {}).value || '';
    if (!reason) { toast('请选择流失原因', 'err'); return; }
    Store.churnLead(el.getAttribute('data-id'), reason);
    closeModal(); refresh(); toast('线索已归档', 'warn');
  };

  CD.actions['add-lead-modal'] = function () {
    openModal({
      title: '模拟一条测算器留资',
      sub: '就像客户刚在测算器填完手机号，系统会自动承接',
      body: '<div class="form-grid">' +
        '<div class="field"><label for="leadName">姓名<span class="req">*</span></label><input class="input" id="leadName" placeholder="例：周明"></div>' +
        '<div class="field"><label for="leadCompany">公司<span class="req">*</span></label><input class="input" id="leadCompany" placeholder="例：杭州某某科技"></div>' +
        '<div class="field"><label for="leadPhone">手机</label><input class="input" id="leadPhone" placeholder="138 0000 0000"></div>' +
        '<div class="field"><label for="leadSource">来源</label><select class="select" id="leadSource"><option>测算器留资</option><option>小红书私信</option><option>B站评论</option><option>公众号</option><option>手动录入</option></select></div>' +
        '<div class="field"><label for="leadScale">坐席规模</label><select class="select" id="leadScale"><option>10 坐席以下</option><option>20–50 坐席</option><option>50–100 坐席</option><option>100 坐席以上</option></select></div>' +
        '<div class="field"><label for="leadNeed">需求</label><input class="input" id="leadNeed" placeholder="例：WorkBuddy 续费 + 增购 20 坐席"></div>' +
        '<div class="field span-2"><label for="leadNote">备注</label><input class="input" id="leadNote" placeholder="客户最关心什么"></div>' +
      '</div><p class="help mt-3">提交后会立刻生成欢迎语、按规模和需求打标签，并启动 7 天培育序列。</p>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button><button class="btn btn-primary" type="button" data-action="create-lead">' + icon('send') + '接收并自动承接</button>'
    });
  };

  CD.actions['create-lead'] = function () {
    var name = ($('#leadName') || {}).value || '';
    var company = ($('#leadCompany') || {}).value || '';
    if (!name.trim()) { toast('请填写姓名', 'err'); $('#leadName').focus(); return; }
    if (!company.trim()) { toast('请填写公司', 'err'); $('#leadCompany').focus(); return; }
    var l = Store.addLead({
      name: name.trim(), company: company.trim(), phone: (($('#leadPhone') || {}).value || '').trim(),
      source: (($('#leadSource') || {}).value || '手动录入'), scale: (($('#leadScale') || {}).value || ''),
      need: (($('#leadNeed') || {}).value || '').trim(), note: (($('#leadNote') || {}).value || '').trim()
    });
    closeModal(); refresh(); toast('已自动欢迎并打标 · 序列已启动');
    CD.actions['open-lead']({ getAttribute: function () { return l.id; } });
  };

  /* ============================================================
   * 内容发布
   * ============================================================ */
  var contentInput = { topic: '续费季报价', product: 'WorkBuddy 企业版', audience: '10–50 人的云代理商', points: '底价按目标净利率反推\n续费提前 90 天锁报价\n低于底线必须 G1 审批', tone: '实战复盘' };
  var contentPack = null;

  function splitPoints(s) {
    return String(s || '').split(/[\n；;、]+/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 4);
  }
  function charLen(s) { return Array.from(String(s || '')).length; }
  function fitTitle(s, limit) {
    var arr = Array.from(String(s));
    if (arr.length <= limit) return { text: s, cut: false };
    return { text: arr.slice(0, limit - 1).join('') + '…', cut: true };
  }
  function fitBody(s, limit) {
    var arr = Array.from(String(s));
    if (arr.length <= limit) return { text: s, cut: false };
    return { text: arr.slice(0, limit - 2).join('') + '…', cut: true };
  }

  function buildPack(input) {
    var ps = splitPoints(input.points);
    while (ps.length < 3) ps.push('把每一个价格变量写进合同，别靠口头承诺');
    var topic = input.topic || '云渠道报价';
    var product = input.product || '云资源';
    var audience = input.audience || '中小云代理商';
    var hook = input.tone === '避坑清单'
      ? '云代理商报价最常见的三个坑，第三个最容易被忽略。'
      : input.tone === '案例拆解'
        ? '一个 80 人的研发团队续费，净利率从 9.8% 拉回 16%，靠的不是涨价。'
        : '报价算错一单，可能把整个季度的净利搭进去。';
    var tagBase = ['#云渠道', '#腾讯云', '#WorkBuddy', '#报价', '#续费'];
    var tags = tagBase.slice(0, 5);
    var d = today();

    var biliTitle = fitTitle(topic + '｜云代理商把一单净收入算清楚的 3 个步骤', 80);
    var biliBody = fitBody(
      '【开场 · 0:00–0:20】\n画面：一份被红笔改过的 Excel 报价表。\n口播：' + hook + ' 今天用 ' + product + ' 的一个真实场景，把' + topic + '拆开讲。\n\n' +
      '【第一部分 · 0:20–1:30】' + ps[0] + '\n把标价、成本、返佣、预付、账期和税放进同一个算式，先反推最低成交价，再决定让几个点。\n\n' +
      '【第二部分 · 1:30–2:40】' + ps[1] + '\n续费不是到期前一周才做的事。90 天锁报价、60 天确认预算、30 天出三档方案、7 天催回签，每一步都留记录。\n\n' +
      '【第三部分 · 2:40–3:40】' + ps[2] + '\n低于底线的报价自动进 G1 审批，审批意见和价格快照一起留痕。销售离职，客户和口径都还在。\n\n' +
      '【结尾 · 3:40–4:00】\n镜头：CloudDesk 报价引擎，底价随账期自动变化。\n口播：这套算法和模板，我整理成了三档报价表。评论区留「报价」，发你一份。\n\n' +
      '适合：' + audience + '。产品线：' + product + '。', 2000);

    var dyTitle = fitTitle('报价低于底价，这单就白干', 30);
    var dyBody = fitBody(
      '【15 秒口播】\n' + hook + '\n\n第一，' + ps[0] + '。第二，' + ps[1] + '。第三，' + ps[2] + '。\n\n' +
      '报价前先跑一遍底价，别等签完合同才发现净利是负的。\n\n' + tags.join(' '), 600);

    var xhsTitle = fitTitle('续费季报价，别再用 Excel', 20);
    var xhsBody = fitBody(
      '做云代理第 3 年，我最怕的不是没客户，是报价算错。\n\n' +
      '上个月一单 ' + product + '，客户压价 8 个点，团队以为还能赚，结果把返佣和 90 天账期的资金成本一算，净利率只剩 3%。\n\n' +
      '后来我们把报价拆成三步：\n' +
      '① ' + ps[0] + '\n' +
      '② ' + ps[1] + '\n' +
      '③ ' + ps[2] + '\n\n' +
      '现在出报价前先看最低成交价，低于底线系统直接锁单，要 G1 审批并写理由。\n' +
      '续费提前 90 天进日历，不再靠翻聊天记录。\n\n' +
      '给同样做 ' + audience + ' 的朋友：先算清，再开口。\n\n' + tags.join(' '), 1000);

    var chTitle = fitTitle('报价先算底线', 16);
    var chBody = fitBody(
      '【60 秒口播】\n' + hook + '\n\n' +
      '很多代理商报价只看标价减成本，忽略了返佣、预付和账期。' + ps[0] + '。\n' +
      '第二，' + ps[1] + '。\n第三，' + ps[2] + '。\n\n' +
      '我们现在每单先跑底价，三档报价给客户选，低于底线自动进审批。续费提前 90 天提醒，客户想走也留得下原因。\n\n' + tags.join(' '), 1000);

    var visuals = {
      bilibili: '封面：一张标红的报价表，大字「这一单到底赚多少？」；右下角放 CloudDesk 小标。',
      douyin: '首帧：报价表 + 红字「净利率 9.7%」；第 3 秒切到底价计算器录屏。',
      xhs: '封面：三档报价单平铺，手写批注「先算底线」；第二张放参数表。',
      channels: '首帧：计算器界面，底价数字放大；字幕「报价先算底线」。'
    };
    function variant(key, titleObj, bodyObj, tagArr) {
      var p = Seed.platforms[key];
      return {
        key: key,
        title: titleObj.text,
        body: bodyObj.text,
        tags: tagArr.slice(0, p.tagLimit),
        visual: visuals[key],
        titleLimit: p.titleLimit,
        bodyLimit: p.bodyLimit,
        titleCut: titleObj.cut,
        bodyCut: bodyObj.cut,
        dedupeKey: d + '|' + key + '|' + topic.toLowerCase()
      };
    }

    return {
      id: 'pack_' + Date.now().toString(36),
      createdAt: H.nowTime(),
      date: d,
      topic: topic,
      product: product,
      audience: audience,
      tone: input.tone,
      hook: hook,
      points: ps,
      master: [
        { k: '选题', v: topic + '（' + input.tone + '）' },
        { k: '人群', v: audience },
        { k: '钩子', v: hook },
        { k: '支点', v: ps.join('；') },
        { k: '案例', v: '80 人研发团队续费，净利率从 9.8% 拉回 16%' },
        { k: '反差', v: '报价不是越低越容易签，低于底线的单子越做越亏' },
        { k: '清单', v: '算底价 → 出三档 → 走 G1 审批 → 锁有效期' },
        { k: '改写', v: 'B站脚本 / 抖音口播 / 小红书图文 / 视频号口播' },
        { k: '标签', v: tags.join(' ') },
        { k: '检查', v: '标题不超限 · 同题同日去重 · 发布登录态有效' }
      ],
      variants: [
        variant('bilibili', biliTitle, biliBody, tags),
        variant('douyin', dyTitle, dyBody, tags),
        variant('xhs', xhsTitle, xhsBody, tags),
        variant('channels', chTitle, chBody, tags)
      ]
    };
  }

  function packText(v) {
    return v.title + '\n\n' + v.body + '\n\n' + v.tags.join(' ');
  }

  function renderContent() {
    var st = Store.state;
    if (!contentPack) contentPack = st.content.drafts[0] || null;
    var ledger = st.content.ledger;
    var failed = ledger.filter(function (x) { return x.status === 'failed'; }).length;
    var published = ledger.filter(function (x) { return x.status === 'published'; }).length;

    var packHTML = '';
    if (contentPack) {
      packHTML = '<div class="card mt-4"><div class="card-head"><div><h3>内容包 · ' + esc(contentPack.topic) + '</h3><div class="sub">' + esc(contentPack.product) + ' · ' + esc(contentPack.tone) + ' · 生成于 ' + esc(contentPack.date) + ' ' + esc(contentPack.createdAt) + '</div></div><span class="tag tag-accent">4 个平台已改写</span></div>' +
        '<div class="card-body"><div class="callout" style="margin-bottom:12px">' + icon('spark') + '<div><b>母版钩子：</b>' + esc(contentPack.hook) + '<br><span class="muted">三个支点：' + contentPack.points.map(function (p) { return '「' + esc(p) + '」'; }).join(' ') + '</span></div></div>' +
        (contentPack.master && contentPack.master.length ? '<details class="master-box"><summary>母版 10 段（选题到发布检查）</summary><div class="master-grid">' +
          contentPack.master.map(function (m) { return '<div><span>' + esc(m.k) + '</span><strong>' + esc(m.v) + '</strong></div>'; }).join('') +
        '</div></details>' : '') +
        '<div class="platform-grid">' +
          contentPack.variants.map(function (v) {
            var p = Seed.platforms[v.key];
            var dupe = Store.publishedContent(v.dedupeKey);
            var titleLen = charLen(v.title), bodyLen = charLen(v.body);
            return '<div class="platform-card">' +
              '<div class="platform-head"><span class="pf-mark ' + p.cls + '">' + p.mark + '</span><span class="name">' + p.name + '</span><span class="limit">标题 ≤' + p.titleLimit + ' · 正文 ≤' + p.bodyLimit + '</span></div>' +
              '<div class="platform-body">' +
                '<div class="ttl">' + esc(v.title) + '</div>' +
                '<div class="row wrap" style="gap:8px"><span class="counter' + (titleLen > p.titleLimit ? ' over' : '') + '">标题 ' + titleLen + '/' + p.titleLimit + '</span><span class="counter' + (bodyLen > p.bodyLimit ? ' over' : '') + '">正文 ' + bodyLen + '/' + p.bodyLimit + '</span>' + (v.titleCut || v.bodyCut ? '<span class="tag tag-warn">已按上限改写</span>' : '<span class="tag tag-ok">未超限</span>') + '</div>' +
                '<div class="body-text">' + esc(v.body) + '</div>' +
                '<div class="visual-tip">' + icon('spark') + '<span><b>配图建议：</b>' + esc(v.visual) + '</span></div>' +
                '<div class="tags">' + v.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' +
              '</div>' +
              '<div class="platform-foot"><span class="ok">' + (dupe ? '今日已发布 · 台账去重' : '未发布') + '</span><div class="row"><button class="btn btn-ghost btn-sm" type="button" data-action="copy-content" data-platform="' + v.key + '">' + icon('copy') + '复制</button><button class="btn btn-primary btn-sm" type="button" data-action="publish-content" data-platform="' + v.key + '"' + (dupe ? ' disabled' : '') + '>' + icon('send') + '模拟发布</button></div></div>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<p class="help mt-3">发布走的是模拟通道：真实上线时接 social-auto-upload / 小红书 MCP，登录态失效的进异常队列；去重键为「日期 + 平台 + 选题」，同一天同一选题不会重复发。</p>' +
        '</div></div>';
    } else {
      packHTML = '<div class="card mt-4"><div class="content-empty">' + icon('send') + '<div>还没有内容包。填上面的选题，30 秒生成四平台版本。</div></div></div>';
    }

    return '<div class="page-head"><div><h2>内容自动发布</h2><p class="sub">一个选题，按 B站 / 抖音 / 小红书 / 视频号各自的字段上限改写成四条内容；发布进台账、自动去重，失败的进异常队列。</p></div><div class="page-actions"><span class="tag">已发布 ' + published + ' · 异常 ' + failed + '</span></div></div>' +
      '<div class="card" id="contentForm"><div class="card-head"><div><h3>生成内容包</h3><div class="sub">模板化生成，不调用外部 LLM；发布通道为模拟，台账真实落盘</div></div><span class="tag tag-strong">10 段内容结构</span></div>' +
        '<div class="card-body"><div class="form-grid">' +
          '<div class="field"><label for="cTopic">选题<span class="req">*</span></label><input class="input" id="cTopic" value="' + esc(contentInput.topic) + '" data-c="topic"></div>' +
          '<div class="field"><label for="cProduct">产品线</label><input class="input" id="cProduct" value="' + esc(contentInput.product) + '" data-c="product"></div>' +
          '<div class="field"><label for="cAudience">目标客户</label><input class="input" id="cAudience" value="' + esc(contentInput.audience) + '" data-c="audience"></div>' +
          '<div class="field"><label for="cTone">语气</label><select class="select" id="cTone" data-c="tone"><option' + (contentInput.tone === '实战复盘' ? ' selected' : '') + '>实战复盘</option><option' + (contentInput.tone === '避坑清单' ? ' selected' : '') + '>避坑清单</option><option' + (contentInput.tone === '案例拆解' ? ' selected' : '') + '>案例拆解</option></select></div>' +
          '<div class="field span-2"><label for="cPoints">三个支点（一行一个）</label><textarea class="textarea" id="cPoints" data-c="points" placeholder="一行一个卖点">' + esc(contentInput.points) + '</textarea><span class="help">会分别落进四个平台的正文结构，不会写空话。</span></div>' +
        '</div>' +
        '<div class="row mt-3"><button class="btn btn-primary" type="button" data-action="generate-content">' + icon('spark') + '生成四平台内容</button><span class="help">小红书标题 20 字上限、视频号 16 字，超了自动改写。</span></div>' +
        '</div></div>' +
      packHTML +
      '<div class="card mt-4"><div class="card-head"><div><h3>发布台账</h3><div class="sub">每次发布留一条记录，同一选题同日同平台只发一次</div></div></div>' +
        '<div class="table-wrap"><table class="data-table"><thead><tr><th>日期</th><th>平台</th><th>标题</th><th>状态</th><th>去重键</th><th class="actions">操作</th></tr></thead><tbody>' +
          ledger.map(function (x) {
            var p = Seed.platforms[x.platform] || { name: x.platform, mark: '?', cls: '' };
            return '<tr><td class="nowrap">' + esc(x.date) + '</td><td class="nowrap"><span class="row"><span class="pf-mark ' + p.cls + '" style="width:20px;height:20px;border-radius:4px;font-size:12px">' + p.mark + '</span>' + esc(p.name) + '</span></td>' +
              '<td>' + esc(x.title) + (x.error ? '<div class="sub-cell" style="color:var(--danger)">' + esc(x.error) + '</div>' : '') + '</td>' +
              '<td>' + (x.status === 'published' ? statusPill('已发布', 'st-ok') : statusPill('失败', 'st-danger')) + '</td>' +
              '<td class="mono tiny muted">' + esc(x.dedupeKey) + '</td>' +
              '<td class="actions">' + (x.status === 'failed' ? '<button class="btn btn-outline btn-sm" data-action="retry-content" data-id="' + x.id + '">' + icon('refresh') + '重试</button>' : '<span class="tiny muted">—</span>') + '</td></tr>';
          }).join('') +
          (ledger.length ? '' : '<tr><td colspan="6"><div class="empty"><div class="ico">' + icon('send') + '</div><h4>台账还是空的</h4><p>生成内容包并模拟发布一条，台账就会出现记录。</p></div></td></tr>') +
        '</tbody></table></div></div>';
  }

  CD.actions['generate-content'] = function () {
    contentInput = {
      topic: ($('#cTopic') || {}).value || '云渠道报价',
      product: ($('#cProduct') || {}).value || '云资源',
      audience: ($('#cAudience') || {}).value || '中小云代理商',
      points: ($('#cPoints') || {}).value || '',
      tone: ($('#cTone') || {}).value || '实战复盘'
    };
    contentPack = buildPack(contentInput);
    Store.state.content.drafts.unshift(contentPack);
    if (Store.state.content.drafts.length > 8) Store.state.content.drafts.length = 8;
    Store.save();
    refresh();
    toast('四平台内容已生成，标题与正文均按平台上限改写');
  };

  CD.actions['copy-content'] = function (el) {
    if (!contentPack) return;
    var key = el.getAttribute('data-platform');
    var v = contentPack.variants.find(function (x) { return x.key === key; });
    if (!v) return;
    H.copyText(packText(v));
  };

  CD.actions['publish-content'] = function (el) {
    if (!contentPack) return;
    var key = el.getAttribute('data-platform');
    var v = contentPack.variants.find(function (x) { return x.key === key; });
    if (!v) return;
    if (Store.publishedContent(v.dedupeKey)) { toast('该选题今天已在这个平台发过，台账已去重', 'err'); return; }
    var p = Seed.platforms[key];
    el.disabled = true;
    el.innerHTML = '发布中…';
    setTimeout(function () {
      var res = Store.publishContent({ platform: key, topic: contentPack.topic, title: v.title, dedupeKey: v.dedupeKey });
      if (!res.ok) { toast(res.reason, 'err'); refresh(); return; }
      refresh();
      toast('已发布到 ' + p.name + '，台账已记录');
    }, 520);
  };

  CD.actions['retry-content'] = function (el) {
    var x = Store.retryContent(el.getAttribute('data-id'));
    if (!x) return;
    refresh();
    toast('异常队列已重试成功 · ' + (Seed.platforms[x.platform] || {}).name);
  };

  /* ============================================================
   * 诊断报告
   * ============================================================ */
  var reportSubject = '';
  var reportType = '续费诊断';
  var reportPreview = null;

  function resolveSubject(key) {
    if (!key) return null;
    if (key.indexOf('c:') === 0) {
      var c = Store.customer(key.slice(2));
      if (!c) return null;
      return { key: key, name: c.name, contact: c.contact, product: c.product, seats: c.seats, expiry: c.expiry, annualFee: c.annualFee, cost: c.cost, notes: c.notes, customerId: c.id, leadId: '', isLead: false };
    }
    if (key.indexOf('l:') === 0) {
      var l = Store.lead(key.slice(2));
      if (!l) return null;
      var seats = parseSeats(l.scale);
      var fee = Math.round(seats * 2600 / 1000) * 1000;
      return { key: key, name: l.company, contact: l.name, product: l.need || 'WorkBuddy 企业版 · ' + seats + ' 坐席', seats: seats, expiry: E.addDays(today(), 90), annualFee: fee, cost: Math.round(fee * 0.7 / 100) * 100, notes: l.note, customerId: '', leadId: l.id, isLead: true, source: l.source };
    }
    return null;
  }

  function reportHTML(subject, type) {
    var s = Store.state.settings;
    var c = subject;
    var r = E.calcQuote({
      listAmount: c.annualFee, unitCost: c.cost, discount: 1,
      vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 1200,
      targetMargin: s.targetMargin, minMargin: s.minMargin
    });
    var tiers = E.computeTiers({
      listAmount: c.annualFee, unitCost: c.cost, discount: 1,
      vatRate: s.vatRate, rebateRate: s.rebateRate, prepayRatio: s.prepayRatio,
      paymentDays: s.paymentDays, capitalRate: s.capitalRate, deliveryCost: 1200,
      targetMargin: s.targetMargin, minMargin: s.minMargin
    });
    var info = E.renewalInfo(c.expiry, today());
    var risk = info.daysLeft < 0 ? '已过期' : info.daysLeft <= 30 ? '高' : info.daysLeft <= 60 ? '中' : '低';
    var expired = info.daysLeft < 0;
    var sentReminders = [90, 60, 30, 7].filter(function (d) { return Store.customer(c.customerId) && Store.customer(c.customerId).reminders && Store.customer(c.customerId).reminders[d]; }).length;
    var planDates;
    if (expired) planDates = [today(), E.addDays(today(), 3), E.addDays(today(), 14)];
    else if (info.daysLeft <= 7) planDates = [today(), E.addDays(today(), 3), c.expiry];
    else if (info.daysLeft <= 30) planDates = [today(), E.addDays(c.expiry, -7), c.expiry];
    else if (info.daysLeft <= 90) planDates = [today(), E.addDays(c.expiry, -30), E.addDays(c.expiry, -7)];
    else planDates = [E.addDays(c.expiry, -90), E.addDays(c.expiry, -30), E.addDays(c.expiry, -7)];
    var chapters = [];

    chapters.push({
      n: 1, title: '诊断摘要',
      html: '<ul><li><b>续费窗口：</b>' + esc(c.expiry) + ' 到期，' + (expired ? '已过期 ' + Math.abs(info.daysLeft) + ' 天，需立即止损。' : '剩余 ' + info.daysLeft + ' 天，处于' + (info.daysLeft <= 30 ? '关键谈判期' : '准备期') + '。') + '</li>' +
        '<li><b>净收入：</b>按当前年费与成本口径测算，年净收入约 ' + fmtMoney(r.netProfit) + '，净利率 ' + fmtPct(r.netMargin, 1) + '，' + (r.netMargin < s.minMargin ? '低于公司红线 ' + fmtPct(s.minMargin, 0) + '。' : '高于公司红线 ' + fmtPct(s.minMargin, 0) + '。') + '</li>' +
        '<li><b>最大风险：</b>' + (risk === '高' || expired ? '到期时间紧、续费动作未闭环，存在直接流失风险。' : '价格谈判空间与账期条件尚未锁定，净收入可能被进一步压缩。') + '</li></ul>'
    });
    chapters.push({
      n: 2, title: '当前服务与用量结构',
      html: '<table class="report-kv"><tr><td>客户 / 联系人</td><td>' + esc(c.name) + ' / ' + esc(c.contact || '—') + '</td></tr><tr><td>产品与规模</td><td>' + esc(c.product) + (c.seats ? ' · ' + c.seats + ' 坐席 / 台' : '') + '</td></tr><tr><td>合同年费（含税）</td><td>' + fmtMoney(c.annualFee) + '</td></tr><tr><td>到期日</td><td>' + esc(c.expiry) + '（' + esc(info.label) + '）</td></tr>' + (c.isLead ? '<tr><td>线索来源</td><td>' + esc(c.source || '—') + '，尚未建客户档案</td></tr>' : '') + '</table>' +
        '<p>该客户当前为单一产品线采购。用量与坐席数据若接入腾讯云 Billing API，可在续费前 30 天自动刷新；本期报告按台账年费口径测算。</p>'
    });
    chapters.push({
      n: 3, title: '成本与折扣现状',
      html: '<p>上一年度按标价 100% 成交的假设下，厂商成本占合同额 ' + fmtPct(c.cost / c.annualFee, 1) + '。云渠道的真实成本还包括返佣结算周期与账期资金占用，这两项在通用 CRM 里通常不可见。</p>' +
        '<table class="report-kv"><tr><td>厂商成本（含税）</td><td>' + fmtMoney(c.cost) + '</td></tr><tr><td>返佣率（按成本）</td><td>' + fmtPct(s.rebateRate, 0) + '，预计 ' + fmtMoney(r.rebate) + '</td></tr><tr><td>预付 / 账期</td><td>' + fmtPct(s.prepayRatio, 0) + ' / ' + s.paymentDays + ' 天</td></tr><tr><td>年化资金成本</td><td>' + fmtPct(s.capitalRate, 0) + '</td></tr></table>'
    });
    chapters.push({
      n: 4, title: '净收入测算',
      html: '<table class="report-kv"><tr><td>含税合同额</td><td>' + fmtMoney(r.dealAmount) + '</td></tr><tr><td>不含税收入（÷' + (1 + s.vatRate).toFixed(2) + '）</td><td>' + fmtMoney(r.revenueExTax) + '</td></tr><tr><td>不含税成本</td><td>−' + fmtMoney(r.costExTax) + '</td></tr><tr><td>厂商返佣</td><td>+' + fmtMoney(r.rebate) + '</td></tr><tr><td>资金占用</td><td>−' + fmtMoney(r.capitalCost) + '</td></tr><tr><td>交付成本</td><td>−' + fmtMoney(r.deliveryCost) + '</td></tr><tr><td><b>净收入</b></td><td><b>' + fmtMoney(r.netProfit) + '（' + fmtPct(r.netMargin, 1) + '）</b></td></tr></table>' +
        '<p>净收入按目标净利率 ' + fmtPct(s.targetMargin, 0) + ' 校准。若客户要求延长账期 30 天，资金占用会增加约 ' + fmtMoney(r.dealAmount * (1 - s.prepayRatio) * s.capitalRate * 30 / 365) + '，底价需相应上移。</p>'
    });
    chapters.push({
      n: 5, title: '底价与谈判区间',
      html: '<p>按目标净利率反推，本客户最低成交价为 <b>' + (r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解') + '</b>' + (r.floorAmount != null ? '（相当于当前年费的 ' + fmtPct(r.floorDiscount, 1) + '）。' : '，需调整成本或账期条件。') + '</p>' +
        '<table class="report-kv"><tr><td>标准价（原价续费）</td><td>' + (tiers[0] ? fmtMoney(tiers[0].dealAmount) : '—') + '</td></tr><tr><td>推荐价</td><td>' + (tiers[1] ? fmtMoney(tiers[1].dealAmount) + '（净利率 ' + fmtPct(tiers[1].netMargin, 1) + '）' : '—') + '</td></tr><tr><td>底线价</td><td>' + (tiers[2] ? fmtMoney(tiers[2].dealAmount) + '（净利率 ' + fmtPct(tiers[2].netMargin, 1) + '）' : '—') + '</td></tr><tr><td>公司净利红线</td><td>' + fmtPct(s.minMargin, 0) + '，低于需 G1 审批</td></tr></table>' +
        '<p>谈判时先给标准价，再让到推荐价；底线价只在客户有明确增购或多年承诺时使用。</p>'
    });
    chapters.push({
      n: 6, title: '续费风险',
      html: '<p>当前风险等级：<b>' + risk + '</b>。' + (expired ? '合同已过期 ' + Math.abs(info.daysLeft) + ' 天，服务仍在运行但无合同保障。' : '距到期 ' + info.daysLeft + ' 天，已发 ' + sentReminders + '/4 个提醒节点。') + '</p>' +
        '<ul><li>决策链：' + esc(c.contact || '未记录') + ' 是否为最终决策人，需在下次沟通确认。</li><li>预算：' + (expired ? '预算冻结是最常见流失原因，需确认新财年预算。' : '续费预算是否已进入客户年度采购计划。') + '</li><li>竞品：客户是否在比价，是否拿其他代理商的报价压价。</li></ul>'
    });
    chapters.push({
      n: 7, title: '增量机会',
      html: '<ul><li><b>坐席 / 资源扩容：</b>' + (c.seats ? '当前 ' + c.seats + ' 个坐席，按 20% 扩容测算可增加合同额约 ' + fmtMoney(c.annualFee * 0.2) + '。' : '当前按资源用量采购，可推荐包年资源包锁定单价。') + '</li>' +
        '<li><b>交叉销售：</b>腾讯云客户可加 COS / CDN / 数据库；WorkBuddy 客户可加企业版高级坐席或培训服务包。</li>' +
        '<li><b>服务包：</b>账单代付、用量月报、到期提醒可打包为年度服务，提升续费黏性。</li></ul>'
    });
    chapters.push({
      n: 8, title: '竞品与替代',
      html: '<p>客户当前的替代方案主要有三类：</p><ul><li><b>直接找厂商：</b>价格透明但缺少本地服务与账期支持，代理商的价值在服务与垫资。</li><li><b>换其他代理商：</b>通常以更低折扣切入，但返佣与账期口径不透明，客户未必真省钱。</li><li><b>通用 CRM / Excel：</b>能记客户，但算不清返佣、预付与账期叠加后的净收入，报价容易出错。</li></ul><p>本报告不引用未经核实的竞品报价；具体竞品信息需在下次沟通中确认后补录。</p>'
    });
    chapters.push({
      n: 9, title: '合同与合规',
      html: '<ul><li>报价有效期 ' + s.validityDays + ' 天，逾期需重新核价。</li><li>预付 ' + fmtPct(s.prepayRatio, 0) + '，尾款验收后 ' + s.paymentDays + ' 天内支付；发票为增值税专用发票，税率 ' + fmtPct(s.vatRate, 0) + '。</li><li>合同需明确：资源规格、服务期限、续费价格调整机制、厂商政策变化时的处理方式。</li><li>客户版报价单不含成本、返佣与净收入；内部价格快照与 G1 审批记录单独留痕。</li></ul>'
    });
    chapters.push({
      n: 10, title: '90 天行动计划',
      html: '<table class="report-kv"><tr><td>第 1 步 · ' + planDates[0] + (expired ? '（立即止损）' : ' 前') + '</td><td>确认续费预算与决策人，发三档报价与用量复盘。</td></tr><tr><td>第 2 步 · ' + planDates[1] + ' 前</td><td>锁定续费价格与账期，走 G1 审批并出客户版报价单。</td></tr><tr><td>第 3 步 · ' + planDates[2] + ' 前</td><td>完成合同签署与回款，未回签则启动流失原因归档。</td></tr></table>' +
        '<p>每一步都在工作台留动作记录；续费提醒按 90/60/30/7 天自动触发。</p>'
    });
    chapters.push({
      n: 11, title: '续费报价建议',
      html: '<table class="report-kv"><tr><td>标准价</td><td>' + (tiers[0] ? fmtMoney(tiers[0].dealAmount) : '—') + '</td></tr><tr><td>推荐价</td><td>' + (tiers[1] ? fmtMoney(tiers[1].dealAmount) : '—') + '</td></tr><tr><td>底线价</td><td>' + (tiers[2] ? fmtMoney(tiers[2].dealAmount) : '—') + '</td></tr><tr><td>建议付款</td><td>预付 ' + fmtPct(s.prepayRatio, 0) + '，尾款 ' + s.paymentDays + ' 天</td></tr></table>' +
        '<p>建议以推荐价对客，底线价作为 G1 审批后的最后让价。若客户要求延长账期，按每 30 天约 ' + fmtMoney(r.dealAmount * (1 - s.prepayRatio) * s.capitalRate * 30 / 365) + ' 的资金成本上移底价。</p>'
    });
    chapters.push({
      n: 12, title: '附录：假设与口径',
      html: '<ul><li>净收入 = 不含税收入 − 不含税成本 + 厂商返佣 − 资金占用 − 交付成本。</li><li>不含税金额 = 含税金额 ÷ (1 + ' + fmtPct(s.vatRate, 0) + ')。</li><li>资金占用 = 合同额 × (1 − 预付比例) × 年化资金成本 × 账期 ÷ 365。</li><li>本报告按台账年费与成本估算，未接入实时账单；接入腾讯云 Billing API 后可按真实用量刷新。</li><li>生成时间 ' + today() + ' ' + H.nowTime() + '，生成人：' + esc(s.approver) + '。本报告仅供内部续费决策，不构成对客户的正式报价。</li></ul>'
    });

    var html = '<div class="report-paper"><div class="report-cover"><div class="kicker">CloudDesk · 云渠道诊断</div><h2>' + esc(c.name) + '</h2><div class="meta"><span>报告类型：<b>' + esc(type) + '</b></span><span>产品：<b>' + esc(c.product) + '</b></span><span>到期：<b>' + esc(c.expiry) + '</b></span><span>生成：<b>' + today() + '</b></span></div></div>' +
      chapters.map(function (ch) { return '<section class="report-chapter"><h3><span class="n">' + ch.n + '</span>' + esc(ch.title) + '</h3>' + ch.html + '</section>'; }).join('') +
      '<div class="report-sign"><span>CloudDesk 自动生成 · 12 章模板</span><span>审批 / 复核：' + esc(s.approver) + '</span></div></div>';

    return { html: html, chapters: chapters, metrics: { netProfit: r.netProfit, netMargin: r.netMargin, floorAmount: r.floorAmount, risk: risk, daysLeft: info.daysLeft } };
  }

  function renderReport() {
    var customers = Store.state.customers.filter(function (c) { return c.status !== 'churned'; });
    var leads = Store.state.leads.filter(function (l) { return l.status !== 'churned'; });
    if (!reportSubject) reportSubject = customers.length ? 'c:' + customers[0].id : '';
    if (!reportPreview || !reportPreview.html) {
      var latest = Store.state.reports[0];
      reportPreview = latest && latest.html ? latest : null;
    }
    var options = '<optgroup label="客户">' + customers.map(function (c) { return '<option value="c:' + c.id + '"' + (reportSubject === 'c:' + c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</optgroup>' +
      '<optgroup label="线索（未建客户）">' + leads.map(function (l) { return '<option value="l:' + l.id + '"' + (reportSubject === 'l:' + l.id ? ' selected' : '') + '>' + esc(l.name) + ' · ' + esc(l.company) + '</option>'; }).join('') + '</optgroup>';

    var preview = reportPreview ? reportPreview.html : '<div class="card"><div class="content-empty" style="padding:48px 24px">' + icon('report') + '<div><b>还没有生成报告</b><br>选择一个客户或线索，30 秒套出 12 章诊断。<br>第 5 章给底价，第 11 章直接填三档续费报价。</div></div></div>';

    return '<div class="page-head"><div><h2>12 章续费诊断</h2><p class="sub">读客户台账与报价口径，套 12 章模板自动填数：续费风险、净收入、底价区间、90 天行动和续费报价建议，一页出 PDF。</p></div></div>' +
      '<div class="grid-2-even">' +
        '<div class="card"><div class="card-head"><div><h3>诊断对象</h3><div class="sub">客户或线索都可以，线索按规模估算年费</div></div></div><div class="card-body">' +
          '<div class="form-grid"><div class="field span-2"><label for="rSubject">客户 / 线索</label><select class="select" id="rSubject" data-r="subject">' + options + '</select></div>' +
          '<div class="field span-2"><label for="rType">报告类型</label><select class="select" id="rType" data-r="type"><option' + (reportType === '续费诊断' ? ' selected' : '') + '>续费诊断</option><option' + (reportType === '新客方案' ? ' selected' : '') + '>新客方案</option></select></div></div>' +
          '<div class="callout mt-3">' + icon('shield') + '<div>报告里的成本、返佣和净收入只用于内部决策；客户版报价单会自动隐去这些字段。</div></div>' +
          '<button class="btn btn-primary btn-block mt-3" type="button" data-action="generate-report">' + icon('spark') + '生成 12 章报告</button>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><div><h3>12 章结构</h3><div class="sub">固定模板，数字来自当前台账</div></div></div><div class="card-body"><div class="funnel">' +
          ['诊断摘要', '当前服务与用量结构', '成本与折扣现状', '净收入测算', '底价与谈判区间', '续费风险', '增量机会', '竞品与替代', '合同与合规', '90 天行动计划', '续费报价建议', '附录：假设与口径'].map(function (t, i) {
            return '<div class="funnel-step"><span class="mono" style="color:var(--muted);width:18px">' + String(i + 1).padStart(2, '0') + '</span><span>' + t + '</span></div>';
          }).join('') +
        '</div></div></div>' +
      '</div>' +
      (Store.state.reports.length ? '<div class="mt-3 row wrap" style="font-size:12px;color:var(--muted)">最近生成：' + Store.state.reports.slice(0, 4).map(function (r) { return '<button class="chip" type="button" data-action="load-report" data-id="' + r.id + '">' + esc(r.customerName) + ' · ' + esc(r.type) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="mt-4" id="reportPreview">' + preview + '</div>';
  }

  CD.actions['generate-report'] = function () {
    var sel = ($('#rSubject') || {}).value;
    if (sel) reportSubject = sel;
    var ty = ($('#rType') || {}).value;
    if (ty) reportType = ty;
    var subject = resolveSubject(reportSubject);
    if (!subject) { toast('请选择诊断对象', 'err'); return; }
    var built = reportHTML(subject, reportType);
    var saved = Store.saveReport({
      customerId: subject.customerId, customerName: subject.name, leadId: subject.leadId,
      type: reportType, title: subject.name + ' · ' + reportType, chapters: built.chapters,
      metrics: built.metrics, html: built.html
    });
    reportPreview = saved;
    refresh();
    toast('12 章诊断报告已生成');
    var el = $('#reportPreview');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  CD.actions['load-report'] = function (el) {
    var r = Store.state.reports.find(function (x) { return x.id === el.getAttribute('data-id'); });
    if (!r) return;
    reportPreview = r;
    refresh();
  };

  CD.actions['print-report'] = function () {
    if (!reportPreview || !reportPreview.html) { toast('先生成报告', 'err'); return; }
    H.printHTML(reportPreview.html);
  };

  /* ============================================================
   * 规则与设置
   * ============================================================ */
  function renderSettings() {
    var s = Store.state.settings;
    var pct = function (v) { return Math.round(v * 1000) / 10; };
    var limits = Object.keys(Seed.platforms).map(function (k) {
      var p = Seed.platforms[k];
      return '<tr><td class="row"><span class="pf-mark ' + p.cls + '" style="width:22px;height:22px;border-radius:5px;font-size:12px">' + p.mark + '</span>' + p.name + '</td><td class="num">' + p.titleLimit + ' 字</td><td class="num">' + p.bodyLimit + ' 字</td><td class="num">' + p.tagLimit + ' 个</td></tr>';
    }).join('');

    return '<div class="page-head"><div><h2>报价口径与审批规则</h2><p class="sub">这里改的是全公司共用的报价口径：目标净利率、净利红线、税、返佣、账期和资金成本。改完新报价立即生效，历史报价单保留原快照。</p></div></div>' +
      '<div class="grid-2">' +
        '<div class="card"><div class="card-head"><div><h3>公司信息与审批人</h3><div class="sub">G1 审批留痕会记名字</div></div></div><div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field span-2"><label for="setCompany">公司全称</label><input class="input" id="setCompany" value="' + esc(s.company) + '"></div>' +
            '<div class="field"><label for="setShortName">简称</label><input class="input" id="setShortName" value="' + esc(s.shortName) + '"></div>' +
            '<div class="field"><label for="setApprover">G1 审批人</label><input class="input" id="setApprover" value="' + esc(s.approver) + '"></div>' +
            '<div class="field span-2"><label for="setApproverRole">审批人角色</label><input class="input" id="setApproverRole" value="' + esc(s.approverRole) + '"></div>' +
          '</div>' +
          '<label class="check mt-3"><input type="checkbox" id="setAutoApprove"' + (s.autoApprove ? ' checked' : '') + '><span>高于底价且净利率达标的报价自动锁单；关闭后所有报价都要 G1 审批。</span></label>' +
        '</div></div>' +
        '<div class="card"><div class="card-head"><div><h3>默认报价口径</h3><div class="sub">新报价的初始参数</div></div></div><div class="card-body">' +
          '<div class="form-grid">' +
            '<div class="field"><label for="setTarget">目标净利率</label><div class="input-affix"><input class="input num" id="setTarget" type="number" min="0" max="90" step="0.5" value="' + pct(s.targetMargin) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setMin">净利红线</label><div class="input-affix"><input class="input num" id="setMin" type="number" min="0" max="90" step="0.5" value="' + pct(s.minMargin) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setRebate">厂商返佣率</label><div class="input-affix"><input class="input num" id="setRebate" type="number" min="0" max="100" step="0.5" value="' + pct(s.rebateRate) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setVat">增值税率</label><div class="input-affix"><input class="input num" id="setVat" type="number" min="0" max="30" step="1" value="' + pct(s.vatRate) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setPrepay">默认预付比例</label><div class="input-affix"><input class="input num" id="setPrepay" type="number" min="0" max="100" step="5" value="' + pct(s.prepayRatio) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setDays">默认账期</label><div class="input-affix"><input class="input num" id="setDays" type="number" min="0" max="365" step="5" value="' + s.paymentDays + '"><span class="affix">天</span></div></div>' +
            '<div class="field"><label for="setCapital">年化资金成本</label><div class="input-affix"><input class="input num" id="setCapital" type="number" min="0" max="50" step="0.5" value="' + pct(s.capitalRate) + '"><span class="affix">%</span></div></div>' +
            '<div class="field"><label for="setValidity">报价有效期</label><div class="input-affix"><input class="input num" id="setValidity" type="number" min="1" max="90" step="1" value="' + s.validityDays + '"><span class="affix">天</span></div></div>' +
          '</div>' +
          '<button class="btn btn-primary mt-3" type="button" data-action="save-settings">' + icon('check') + '保存口径</button>' +
        '</div></div>' +
      '</div>' +
      '<div class="grid-2 mt-4">' +
        '<div class="card"><div class="card-head"><div><h3>四平台字段上限</h3><div class="sub">生成内容时按这些上限自动改写</div></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>平台</th><th class="num">标题</th><th class="num">正文</th><th class="num">标签</th></tr></thead><tbody>' + limits + '</tbody></table></div></div>' +
        '<div class="card"><div class="card-head"><div><h3>数据与演示</h3><div class="sub">全部数据只存在这台机器的浏览器里</div></div></div><div class="card-body">' +
          '<div class="callout" style="margin-bottom:12px">' + icon('shield') + '<div>没有后端、没有登录、不上传客户资料。导出 JSON 可以备份或换机导入。</div></div>' +
          '<div class="row wrap"><button class="btn btn-outline" type="button" data-action="export-data">' + icon('download') + '导出 JSON</button>' +
          '<button class="btn btn-outline" type="button" data-action="import-data">' + icon('file') + '导入 JSON</button>' +
          '<button class="btn btn-danger-soft" type="button" data-action="reset-modal">' + icon('refresh') + '重置演示数据</button></div>' +
          '<p class="help mt-3">重置会清空本机修改，恢复成初始演示数据。正式使用前先导出备份。</p>' +
          '<p class="help mt-2">想看主流程通不通？<a href="selftest.html" target="_blank" rel="noopener">打开端到端自测（21 个检查点）→</a></p>' +
        '</div></div>' +
      '</div>' +
      '<div class="card mt-4"><div class="card-head"><div><h3>报价算法口径</h3><div class="sub">这套中台和 Excel 的区别就在这里</div></div></div><div class="card-body">' +
        '<div class="grid-2-even"><div><p class="small" style="font-weight:600;margin-bottom:6px">净收入</p><p class="help">净收入 = 不含税收入 − 不含税成本 + 厂商返佣 − 资金占用 − 交付成本。返佣按成本含税计，资金占用 = 合同额 ×（1 − 预付比例）× 年化资金成本 × 账期 ÷ 365。</p>' +
          '<p class="small" style="font-weight:600;margin:12px 0 6px">最低成交价</p><p class="help">按目标净利率反推：成交价 × [（1 − 目标净利率）÷（1 + 税率）−（1 − 预付比例）× 资金成本 × 账期 ÷ 365] = 成本 ÷（1 + 税率）− 返佣 + 交付成本。目标净利率过高时会返回「无解」，不会给出一个假底价。</p></div>' +
          '<div><p class="small" style="font-weight:600;margin-bottom:6px">G1 审批规则</p><ul class="help" style="padding-left:18px;line-height:1.9"><li>成交价低于最低成交价 → 必须 G1 审批，审批前不能对客。</li><li>净利率低于公司红线 → 必须 G1 审批。</li><li>通过后锁单，冻结价格快照；客户版报价单不含成本与净收入。</li><li>报价有效期到期后自动标记为已过期，需重新核价。</li></ul>' +
          '<p class="small" style="font-weight:600;margin:12px 0 6px">版本</p><p class="help">CloudDesk v1.0 · 静态工作台 · 数据存本机 localStorage。接入腾讯云 Billing API 后可自动拉子客账单与用量，本版为手工台账口径。</p></div>' +
        '</div>' +
      '</div></div>';
  }

  CD.actions['save-settings'] = function () {
    var target = num(($('#setTarget') || {}).value) / 100;
    var min = num(($('#setMin') || {}).value) / 100;
    var validity = Math.round(num(($('#setValidity') || {}).value));
    if (!(target > 0) || target > 0.9) { toast('目标净利率需在 0–90% 之间', 'err'); return; }
    if (!(min >= 0) || min > 0.9) { toast('净利红线需在 0–90% 之间', 'err'); return; }
    if (target < min) { toast('目标净利率不能低于净利红线', 'err'); return; }
    if (!(validity >= 1 && validity <= 90)) { toast('报价有效期需在 1–90 天', 'err'); return; }
    Store.updateSettings({
      company: (($('#setCompany') || {}).value || '').trim() || '云启渠道（杭州）有限公司',
      shortName: (($('#setShortName') || {}).value || '').trim() || '云启渠道',
      approver: (($('#setApprover') || {}).value || '').trim() || '张明远',
      approverRole: (($('#setApproverRole') || {}).value || '').trim() || '总经理 · G1',
      targetMargin: target, minMargin: min,
      rebateRate: num(($('#setRebate') || {}).value) / 100,
      vatRate: num(($('#setVat') || {}).value) / 100,
      prepayRatio: num(($('#setPrepay') || {}).value) / 100,
      paymentDays: num(($('#setDays') || {}).value),
      capitalRate: num(($('#setCapital') || {}).value) / 100,
      validityDays: validity,
      autoApprove: !!($('#setAutoApprove') || {}).checked
    });
    if (CD.resetDraft) CD.resetDraft();
    refresh(); toast('报价口径已保存，新报价立即生效');
  };

  CD.actions['export-data'] = function () {
    try {
      var blob = new Blob([Store.exportJSON()], { type: 'application/json;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'clouddesk-' + today() + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      toast('数据已导出为 JSON');
    } catch (e) { toast('导出失败：' + e.message, 'err'); }
  };

  CD.actions['reset-modal'] = function () {
    openModal({
      title: '重置演示数据',
      body: '<p>会清空本机的报价、客户、线索、内容台账与设置，恢复成初始演示数据。此操作不能撤销。</p><p class="help mt-2">建议先导出 JSON 备份。</p>',
      footer: '<button class="btn btn-ghost" type="button" data-action="close-modal">取消</button><button class="btn btn-danger" type="button" data-action="confirm-reset">确认重置</button>'
    });
  };
  CD.actions['confirm-reset'] = function () {
    Store.resetDemo();
    contentPack = null; reportPreview = null; reportSubject = '';
    closeModal(); refresh(); toast('已恢复演示数据');
  };

  CD.actions['import-data'] = function () {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json';
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) { input.remove(); return; }
      var reader = new FileReader();
      reader.onload = function () {
        try {
          Store.importJSON(String(reader.result));
          contentPack = null; reportPreview = null; reportSubject = '';
          refresh(); toast('数据已导入');
        } catch (err) { toast('导入失败：' + err.message, 'err'); }
        input.remove();
      };
      reader.readAsText(file);
    });
    input.click();
  };

  document.addEventListener('change', function (e) {
    var el = e.target;
    if (!el) return;
    if (el.getAttribute && el.getAttribute('data-r') === 'subject') reportSubject = el.value;
    if (el.getAttribute && el.getAttribute('data-r') === 'type') reportType = el.value;
    if (el.getAttribute && el.getAttribute('data-c')) contentInput[el.getAttribute('data-c')] = el.value;
  });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el && el.getAttribute && el.getAttribute('data-c')) contentInput[el.getAttribute('data-c')] = el.value;
  });

  /* ============================================================
   * 注册
   * ============================================================ */
  CD.register('customers', {
    title: '客户与续费', crumb: '工作台 / 客户与续费', render: renderCustomers,
    actions: function () { return '<button class="btn btn-primary" type="button" data-action="add-customer-modal">' + icon('plus') + '<span class="btn-label">新增客户</span></button>'; }
  });
  CD.register('leads', {
    title: '线索承接', crumb: '工作台 / 线索承接', render: renderLeads,
    actions: function () { return '<a class="btn btn-outline" href="calc.html" target="_blank" rel="noopener">' + icon('calc') + '<span class="btn-label">客户测算器</span></a><button class="btn btn-primary" type="button" data-action="add-lead-modal">' + icon('plus') + '<span class="btn-label">模拟留资</span></button>'; }
  });
  CD.register('content', {
    title: '内容发布', crumb: '工作台 / 内容发布', render: renderContent,
    actions: function () { return '<a class="btn btn-outline" href="#/settings">' + icon('settings') + '<span class="btn-label">平台上限</span></a><button class="btn btn-primary" type="button" data-action="scroll-content">' + icon('spark') + '<span class="btn-label">生成内容</span></button>'; }
  });
  CD.register('report', {
    title: '诊断报告', crumb: '工作台 / 诊断报告', render: renderReport,
    actions: function () { return '<button class="btn btn-outline" type="button" data-action="print-report">' + icon('print') + '<span class="btn-label">打印报告</span></button><button class="btn btn-primary" type="button" data-action="generate-report">' + icon('spark') + '<span class="btn-label">生成报告</span></button>'; }
  });
  CD.register('settings', {
    title: '规则与设置', crumb: '工作台 / 规则与设置', render: renderSettings,
    actions: function () { return '<button class="btn btn-outline" type="button" data-action="export-data">' + icon('download') + '<span class="btn-label">导出数据</span></button>'; }
  });

  CD.actions['scroll-content'] = function () {
    var el = document.getElementById('contentForm');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
