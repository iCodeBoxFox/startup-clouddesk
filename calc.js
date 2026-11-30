/* CloudDesk · 客户报价测算器（公开页，数据写入本机工作台） */
(function () {
  'use strict';
  var E = window.CloudDeskEngine;
  var Store = window.CloudDeskStore;

  var state = { amount: 200000, cost: 140000, days: 60, prepay: 0.3, rebate: 0.05, target: 0.15, vat: 0.06, capital: 0.08, delivery: 0 };
  var $ = function (s) { return document.querySelector(s); };
  function fmtMoney(v) {
    var x = Number(v) || 0;
    return (x < 0 ? '-¥' : '¥') + Math.abs(x).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  }
  function fmtPct(v) { return (Number(v) * 100).toFixed(1) + '%'; }
  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function compute() {
    return E.calcQuote({
      listAmount: state.amount,
      unitCost: state.cost,
      discount: 1,
      vatRate: state.vat,
      rebateRate: state.rebate,
      prepayRatio: state.prepay,
      paymentDays: state.days,
      capitalRate: state.capital,
      deliveryCost: state.delivery,
      targetMargin: state.target,
      minMargin: 0.12
    });
  }

  function render() {
    var r = compute();
    var margin = r.netMargin;
    var bad = r.netProfit < 0;
    var belowFloor = r.floorAmount != null && r.dealAmount < r.floorAmount - 0.01;
    var low = margin < 0.12;

    $('#rNet').textContent = fmtMoney(r.netProfit);
    $('#rNet').style.color = bad ? '#ffb3a7' : (low ? '#f2cd92' : '#fff');
    $('#rSub').textContent = '净利率 ' + fmtPct(margin) + ' · 账期 ' + state.days + ' 天 · 返佣 ' + fmtMoney(r.rebate);
    $('#rDiscount').textContent = fmtMoney(state.amount);
    $('#rCapital').textContent = fmtMoney(r.capitalCost);
    $('#rFloor').textContent = r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解';
    $('#rFloorDiscount').textContent = r.floorAmount != null ? fmtPct(r.floorDiscount) : '—';
    $('#rTarget').textContent = fmtPct(state.target);
    $('#rMargin').textContent = fmtPct(margin);

    var fill = clamp(margin / 0.4 * 100, 0, 100);
    var fillEl = $('#rFill');
    fillEl.style.width = fill + '%';
    fillEl.style.background = margin >= state.target ? '#43c08a' : (low ? '#e0a442' : '#e05a48');

    var risk = $('#rRisk');
    if (bad) {
      risk.className = 'cr-risk bad';
      risk.innerHTML = '<b>这单做下来是亏的。</b>净收入为负，别用「标价减成本」判断；把账期、返佣和交付成本加进来再看一遍。';
    } else if (belowFloor) {
      risk.className = 'cr-risk bad';
      risk.innerHTML = '<b>低于最低成交价 ' + fmtMoney(r.floorAmount - r.dealAmount) + '。</b>按目标净利率 ' + fmtPct(state.target) + ' 反推，这个价格建议先走审批再签。';
    } else if (low) {
      risk.className = 'cr-risk warn';
      risk.innerHTML = '<b>净利率低于 12% 安全线。</b>还能做，但账期再拉长 30 天或客户再压 2 个点，就要亏。';
    } else {
      risk.className = 'cr-risk ok';
      risk.innerHTML = '<b>这笔单子健康。</b>净利率 ' + fmtPct(margin) + '，高于目标 ' + fmtPct(state.target) + '；最低成交价 ' + (r.floorAmount != null ? fmtMoney(r.floorAmount) : '—') + '。';
    }
  }

  function bind() {
    document.querySelectorAll('[data-calc]').forEach(function (el) {
      el.addEventListener('input', function () {
        var k = el.getAttribute('data-calc');
        var v = Number(el.value);
        if (!Number.isFinite(v)) v = 0;
        if (k === 'amount' || k === 'cost' || k === 'delivery') state[k] = Math.max(0, v);
        else if (k === 'days') state.days = clamp(v, 0, 365);
        else if (k === 'prepay' || k === 'rebate' || k === 'target' || k === 'vat' || k === 'capital') state[k] = clamp(v / 100, 0, 1);
        render();
      });
    });
  }

  function submitLead(e) {
    e.preventDefault();
    var name = ($('#lName').value || '').trim();
    var company = ($('#lCompany').value || '').trim();
    var phone = ($('#lPhone').value || '').trim();
    var scale = $('#lScale').value;
    var digits = phone.replace(/\D/g, '');
    var err = $('#leadErr');
    function fail(msg, id) { err.hidden = false; err.textContent = msg; $(id).focus(); }
    if (!name) { fail('请填写姓名', '#lName'); return; }
    if (!company) { fail('请填写公司', '#lCompany'); return; }
    if (digits.length < 7) { fail('请填写有效的手机号或企微', '#lPhone'); return; }
    err.hidden = true;

    var r = compute();
    var lead = Store.addLead({
      name: name, company: company, phone: phone, source: '测算器留资', scale: scale,
      need: '测算器：合同额 ' + fmtMoney(state.amount) + '，净利率 ' + fmtPct(r.netMargin) + '，底价 ' + (r.floorAmount != null ? fmtMoney(r.floorAmount) : '无解')
    });

    $('#leadForm').hidden = true;
    var box = $('#leadSuccess');
    box.hidden = false;
    box.innerHTML = '<h3>已收到，30 秒内客户经理会加您</h3>' +
      '<p>按「' + esc(scale) + '」已经给您准备好了三档报价模板。欢迎语已自动发出，不用等人工上线。</p>' +
      '<div class="tags">' + lead.tags.map(function (t) { return '<span class="tag tag-strong">' + esc(t) + '</span>'; }).join('') + '</div>' +
      '<p class="tiny muted">线索评分 ' + lead.score + ' · 已写入 CloudDesk 工作台，来源「测算器留资」。</p>' +
      '<a class="btn btn-primary btn-block" href="index.html#/leads">在工作台查看这条线索</a>';
  }

  document.addEventListener('DOMContentLoaded', function () {
    try { Store.load(); } catch (e) { /* 本机存储不可用时仍可测算 */ }
    bind();
    render();
    $('#leadForm').addEventListener('submit', submitLead);
  });
})();
