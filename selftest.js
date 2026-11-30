/* CloudDesk · 主流程端到端自测（真实调用 store.js，跑完恢复原数据） */
(function () {
  'use strict';
  var E = window.CloudDeskEngine;
  var Store = window.CloudDeskStore;
  var backup = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) { return '¥' + Math.round(Number(v) || 0).toLocaleString('zh-CN'); }
  function pct(v) { return (Number(v) * 100).toFixed(1) + '%'; }

  function makeFlow(id, title, sub, fn) {
    var nodes = [];
    var ctx = {
      step: function (label, detail, test) {
        var pass = false;
        try { pass = typeof test === 'function' ? !!test() : !!test; } catch (e) { pass = false; }
        nodes.push({ label: label, detail: detail, ok: pass });
        return pass;
      }
    };
    var error = '';
    try { fn(ctx); } catch (e) { error = e && e.message ? e.message : String(e); }
    var ok = !error && nodes.length > 0 && nodes.every(function (n) { return n.ok; });
    if (error) nodes.push({ label: '流程中断', detail: error, ok: false });
    return { id: id, title: title, sub: sub, nodes: nodes, ok: ok };
  }

  function flowQuote() {
    return makeFlow('quote', '报价 → G1 审批 → 锁单', '低于底价的报价必须审批，通过后才能对客', function (t) {
      var q = Store.createQuote({
        customerName: '杭州云启数字科技有限公司', product: '腾讯云 CVM 包年 · 40 台', seats: 40,
        listAmount: 228000, unitCost: 158000, discount: 0.75, deliveryCost: 3000, source: 'manual'
      });
      t.step('创建报价单', '编号 ' + q.no + ' · 成交 ' + money(q.dealAmount) + ' · 底价 ' + money(q.result.floorAmount) + ' · 状态 ' + q.status, q.status === 'pending');
      t.step('门禁拦截并留痕', '原因：' + q.gate.reasons.join('；') + ' · 快照 ' + q.snapshotHash, q.gate.required === true && q.gate.reasons.length >= 1);
      t.step('价格快照冻结', '标价 ' + money(q.snapshot.listAmount) + ' · 成本 ' + money(q.snapshot.unitCost) + ' · 目标净利 ' + pct(q.snapshot.targetMargin), q.snapshot.listAmount === 228000 && q.snapshot.dealAmount === q.dealAmount);
      var approved = Store.approveQuote(q.id, '张明远', '自测：客户有 20 坐席增购承诺');
      t.step('G1 审批通过', '审批人 ' + q.approval.approver + ' · 时间 ' + q.approval.at + ' · 意见已记录', approved.status === 'locked' && approved.approval.status === 'approved');
      t.step('锁单后有效期', '有效期至 ' + q.validUntil + ' · 状态 ' + E.quoteStatus(q, E.todayISO()), E.quoteStatus(q, E.todayISO()) === 'locked' && !!q.validUntil);
      t.step('动作留痕', '审计 ' + Store.state.audit.filter(function (a) { return a.ref === q.id; }).length + ' 条（提交 + 审批）', Store.state.audit.filter(function (a) { return a.ref === q.id; }).length >= 2);
    });
  }

  function flowRenewal() {
    return makeFlow('renewal', '续费扫描 → 提醒 → 报价 → 续费', '从到期日自动分桶，到续费报价与状态迁移', function (t) {
      var c = Store.customer('c1');
      var info = E.renewalInfo(c.expiry, E.todayISO());
      t.step('到期扫描分桶', c.name + ' · ' + c.expiry + ' · ' + info.label + ' · 桶 ' + info.bucket, info.bucket === 'd7');
      Store.sendReminder('c1', 7);
      t.step('7 天提醒发送', '记录时间 ' + (c.reminders[7] || '—') + ' · 阶段 ' + c.stage, !!c.reminders[7]);
      var rq = Store.generateRenewalQuote('c1', 0.05);
      t.step('生成续费报价', '编号 ' + rq.no + ' · 成交 ' + money(rq.dealAmount) + ' · 净利率 ' + pct(rq.result.netMargin), rq.source === 'renewal' && rq.dealAmount > 0);
      var c2 = Store.customer('c2');
      var custom = Store.generateRenewalQuote('c2', null, null, 100000);
      t.step('手动输入续费成交价', '成交 ' + money(custom.dealAmount) + ' · 较上一年 ' + pct(custom.dealAmount / c2.annualFee - 1) + ' · 状态 ' + custom.status, Math.abs(custom.dealAmount - 100000) < 1 && custom.dealAmount < c2.annualFee);
      t.step('客户阶段迁移', '阶段 = 报价中 · 关联 ' + rq.no, c.stage === '报价中' && c.lastQuoteId === rq.id);
      Store.markRenewed('c1');
      t.step('标记已续费', '客户状态 ' + c.status + ' · 阶段 ' + c.stage, c.status === 'renewed');
    });
  }

  function flowLead() {
    return makeFlow('lead', '留资 → 自动承接 → 转报价', '30 秒欢迎、自动标签、报价关联', function (t) {
      var lead = Store.addLead({
        name: '周明（自测）', company: '测试云服科技', phone: '138 0000 0000',
        source: '测算器留资', scale: '50–100 坐席', need: 'WorkBuddy 续费 + 增购 20 坐席'
      });
      t.step('线索自动承接', 'ID ' + lead.id + ' · 评分 ' + lead.score + ' · 标签 ' + lead.tags.join('/'), lead.status === 'new' && lead.tags.length >= 3);
      t.step('30 秒欢迎已发', '时间 ' + lead.welcomedAt, !!lead.welcomedAt);
      var q = Store.createQuote({
        customerName: lead.company, product: 'WorkBuddy 企业版', seats: 75,
        listAmount: 195000, unitCost: 136500, discount: 0.9, deliveryCost: 1200, source: 'lead'
      });
      Store.convertLead(lead.id, q.id);
      t.step('转报价并关联', '线索状态 ' + lead.status + ' · 报价 ' + q.no, lead.status === 'quoted' && lead.quoteId === q.id);
      t.step('线索来源可回看', '来源 ' + lead.source + ' · 报价 source=' + q.source, lead.source === '测算器留资' && q.source === 'lead');
    });
  }

  function flowContent() {
    return makeFlow('content', '内容生成 → 发布台账 → 去重', '四平台字段上限在应用层改写，台账在这里校验', function (t) {
      var key = E.todayISO() + '|bilibili|自测选题';
      var r1 = Store.publishContent({ platform: 'bilibili', topic: '自测选题', title: '自测：续费季报价先算底线', dedupeKey: key });
      t.step('发布写入台账', '台账 ' + Store.state.content.ledger.length + ' 条 · 日期 ' + E.todayISO(), r1.ok === true && !!r1.entry.id);
      var r2 = Store.publishContent({ platform: 'bilibili', topic: '自测选题', title: '重复发布', dedupeKey: key });
      t.step('同日同平台去重', r2.reason || '未拦截', r2.ok === false);
      var failed = Store.state.content.ledger.filter(function (x) { return x.status === 'failed'; })[0];
      if (failed) {
        Store.retryContent(failed.id);
        t.step('异常队列重试', '原失败条目 ' + failed.id + ' → ' + failed.status, failed.status === 'published');
      } else {
        t.step('异常队列重试', '演示数据里没有失败条目', false);
      }
    });
  }

  function flowContentPlan() {
    return makeFlow('content-plan', '每日计划 → 生成 → 发布状态', '7 天计划、平台轮换、换主题与发布回写', function (t) {
      var rows = Store.ensureContentPlan(7);
      t.step('生成未来 7 天计划', '首日 ' + rows[0].date + ' · 末日 ' + rows[6].date, rows.length === 7 && rows[0].date === E.todayISO() && E.daysBetween(rows[0].date, rows[6].date) === 6);
      var plats = rows.map(function (r) { return r.platform; });
      t.step('平台按天轮换', plats.join(' / '), ['bilibili', 'douyin', 'xhs', 'channels'].every(function (p) { return plats.indexOf(p) >= 0; }));
      var first = rows[0];
      var before = first.topic;
      var changed = Store.shufflePlanTopic(first.id);
      t.step('换一个主题', before + ' → ' + changed.topic, !!changed && changed.topic !== before);
      Store.markPlanGenerated(first.id, { id: 'pack_selftest_' + Date.now() });
      t.step('生成后计划状态', Store.planStatus(Store.planRow(first.id)) + ' · ' + first.id, Store.planStatus(Store.planRow(first.id)) === 'generated');
      var pub = Store.publishContent({ platform: first.platform, topic: changed.topic, title: '自测计划发布', dedupeKey: E.todayISO() + '|' + first.platform + '|' + changed.topic.toLowerCase() });
      t.step('发布回写计划状态', pub.ok ? '台账写入 · ' + Store.planStatus(Store.planRow(first.id)) : pub.reason, pub.ok === true && Store.planStatus(Store.planRow(first.id)) === 'published');
    });
  }

  function flowTopicPool() {
    return makeFlow('topic-pool', '选题池 → Skill 候选 → 排期 → 已用', '216 条底池、候选去重、启用后进计划、发布标记已用', function (t) {
      var stats = Store.poolStats();
      var pains = {};
      Store.ensureTopicPool().forEach(function (x) { pains[x.pain] = (pains[x.pain] || 0) + 1; });
      var six = Object.keys(pains).length;
      t.step('底池加载', stats.total + ' 条 · ' + six + ' 类痛点 · 来源 ' + JSON.stringify(stats.sources), stats.total >= 216 && six === 6 && stats.sources['content-topics.csv'] === 216);
      var rows = Store.ensureContentPlan(7);
      var fps = rows.map(function (r) { return r.fingerprint; });
      t.step('计划从池里取题且不重复', fps.join(' / '), rows.every(function (r) { return !!r.fingerprint; }) && new Set(fps).size === 7);
      var item = { title: '自测：续费前压价先别急着让', hook: '续费前压价是最常见的一刀', audience: '20人设计工作室', pain: '续费被涨价', type: '避坑', fingerprint: '自测池-续费被涨价-避坑', source: 'last30days' };
      var add1 = Store.addPoolItems([item], 'last30days');
      var add2 = Store.addPoolItems([item], 'last30days');
      t.step('候选入池并按指纹去重', '首次 +' + add1.added + ' · 重复 +' + add2.added + ' · 跳过 ' + add2.skipped, add1.added === 1 && add2.added === 0);
      var row = Store.ensureContentPlan(7)[1];
      row.topic = item.title; row.points = ['a', 'b', 'c']; row.fingerprint = item.fingerprint; row.generatedAt = ''; row.poolId = 'S-test';
      Store.save();
      var led = Store.publishContent({ platform: row.platform, topic: item.title, title: '自测池发布', dedupeKey: E.todayISO() + '|' + row.platform + '|' + item.title.toLowerCase() });
      var used = Store.ensureTopicPool().find(function (x) { return x.fingerprint === item.fingerprint; });
      t.step('发布后标记已用', led.ok ? '台账写入 · 池状态 ' + used.status : led.reason, led.ok === true && used.status === 'used');
    });
  }

  function flowReport() {
    return makeFlow('report', '诊断报告 → 12 章入库', '报告生成后保留章节、指标与 HTML 产物', function (t) {
      var chapters = [];
      for (var i = 1; i <= 12; i++) chapters.push({ n: i, title: '第 ' + i + ' 章', html: '<p>自测内容</p>' });
      var rep = Store.saveReport({
        customerName: '杭州云启数字科技有限公司', customerId: 'c1', type: '续费诊断',
        title: '自测报告', chapters: chapters,
        metrics: { netProfit: 42020, netMargin: 0.227, floorAmount: 181859, risk: '高' },
        html: '<div class="report-paper">12 章自测报告</div>'
      });
      t.step('12 章报告入库', 'ID ' + rep.id + ' · 章节 ' + rep.chapters.length + ' · 类型 ' + rep.type, rep.chapters.length === 12);
      t.step('报告产物可打印', 'HTML ' + (rep.html ? rep.html.length + ' 字符' : '缺失') + ' · 指标 ' + Object.keys(rep.metrics).length + ' 项', !!rep.html && Object.keys(rep.metrics).length === 4);
      t.step('生成动作留痕', '审计 ' + Store.state.audit.length + ' 条 · 最近 ' + Store.state.audit[0].action, Store.state.audit.some(function (a) { return a.action === '生成诊断报告'; }));
    });
  }

  function run() {
    backup = null;
    try { backup = localStorage.getItem(Store.KEY); } catch (e) { backup = null; }
    var restored = false;
    var flows = [];
    try {
      try { localStorage.removeItem(Store.KEY); } catch (e) { /* ignore */ }
      Store.state = null;
      Store.loadDemo();
      flows = [flowQuote(), flowRenewal(), flowLead(), flowContent(), flowContentPlan(), flowTopicPool(), flowReport()];
    } finally {
      try {
        if (backup == null) localStorage.removeItem(Store.KEY);
        else localStorage.setItem(Store.KEY, backup);
        restored = true;
      } catch (e) { restored = false; }
    }
    render(flows, restored);
  }

  function render(flows, restored) {
    var steps = flows.reduce(function (a, f) { return a.concat(f.nodes); }, []);
    var passed = steps.filter(function (n) { return n.ok; }).length;
    var failed = steps.length - passed;
    var flowsOk = flows.filter(function (f) { return f.ok; }).length;

    document.getElementById('summary').innerHTML =
      '<div class="sum-card ' + (failed ? 'bad' : 'ok') + '"><span>检查点</span><strong>' + passed + ' / ' + steps.length + '</strong></div>' +
      '<div class="sum-card ' + (failed ? 'bad' : 'ok') + '"><span>失败</span><strong>' + failed + '</strong></div>' +
      '<div class="sum-card ' + (flowsOk === flows.length ? 'ok' : 'bad') + '"><span>流程</span><strong>' + flowsOk + ' / ' + flows.length + '</strong></div>' +
      '<div class="sum-card"><span>数据恢复</span><strong style="font-size:17px">' + (restored ? '已恢复原数据' : '恢复失败') + '</strong></div>';

    document.getElementById('flows').innerHTML = flows.map(function (f) {
      return '<section class="flow"><div class="flow-head"><div><h2>' + esc(f.title) + '</h2><div class="sub">' + esc(f.sub) + '</div></div>' +
        '<span class="status ' + (f.ok ? 'st-ok' : 'st-danger') + '">' + (f.ok ? '通过' : '失败') + '</span></div>' +
        '<div class="flow-body">' + f.nodes.map(function (n) {
          return '<div class="node ' + (n.ok ? 'pass' : 'fail') + '"><span class="dot"></span><div class="label">' + esc(n.label) + ' <span class="tag ' + (n.ok ? 'tag-ok' : 'tag-danger') + '">' + (n.ok ? 'OK' : '断点') + '</span></div><div class="detail">' + esc(n.detail) + '</div></div>';
        }).join('') + '</div>' +
        (!f.ok ? '<div class="flow-fail">失败：' + esc(f.nodes.filter(function (n) { return !n.ok; }).map(function (n) { return n.label + ' → ' + n.detail; }).join('；')) + '</div>' : '') +
        '</section>';
    }).join('');
  }

  document.addEventListener('DOMContentLoaded', function () {
    run();
    var btn = document.getElementById('rerun');
    if (btn) btn.addEventListener('click', function () {
      btn.disabled = true;
      run();
      setTimeout(function () { btn.disabled = false; }, 300);
    });
  });
})();
