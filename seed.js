/* CloudDesk · 演示种子数据（全部在本机，不含真实客户信息） */
(function (root) {
  'use strict';
  var E = root.CloudDeskEngine;

  function dt(daysAgo, hm) {
    var d = new Date();
    d.setDate(d.getDate() - daysAgo);
    var iso = E.todayISO(d);
    return iso + ' ' + (hm || '10:00');
  }
  function day(offset) { return E.addDays(E.todayISO(), offset); }

  function makeQuote(o) {
    var params = {
      listAmount: o.listAmount,
      unitCost: o.unitCost,
      discount: o.discount,
      vatRate: o.vatRate != null ? o.vatRate : 0.06,
      rebateRate: o.rebateRate != null ? o.rebateRate : 0.05,
      prepayRatio: o.prepayRatio != null ? o.prepayRatio : 0.3,
      paymentDays: o.paymentDays != null ? o.paymentDays : 60,
      capitalRate: o.capitalRate != null ? o.capitalRate : 0.08,
      deliveryCost: o.deliveryCost != null ? o.deliveryCost : 1200,
      targetMargin: o.targetMargin != null ? o.targetMargin : 0.15,
      minMargin: 0.12
    };
    var result = E.calcQuote(params);
    var tiers = E.computeTiers(params);
    var snapshot = { listAmount: params.listAmount, unitCost: params.unitCost, discount: params.discount, vatRate: params.vatRate, rebateRate: params.rebateRate, prepayRatio: params.prepayRatio, paymentDays: params.paymentDays, capitalRate: params.capitalRate, deliveryCost: params.deliveryCost, targetMargin: params.targetMargin, dealAmount: result.dealAmount, netProfit: result.netProfit, netMargin: result.netMargin };
    return {
      id: o.id,
      no: o.no,
      customerId: o.customerId || '',
      customerName: o.customerName,
      product: o.product,
      seats: o.seats || 0,
      status: o.status,
      source: o.source || 'manual',
      createdAt: o.createdAt,
      updatedAt: o.updatedAt || o.createdAt,
      validUntil: o.validUntil,
      listAmount: o.listAmount,
      unitCost: o.unitCost,
      discount: o.discount,
      dealAmount: result.dealAmount,
      note: o.note || '',
      params: params,
      result: result,
      tiers: tiers,
      approval: o.approval || { status: 'none', approver: '', at: '', note: '' },
      snapshot: snapshot,
      snapshotHash: E.shortHash(JSON.stringify(snapshot))
    };
  }

  function build() {
    var today = E.todayISO();

    var customers = [
      {
        id: 'c1', name: '杭州云启数字科技有限公司', contact: '陈立', phone: '138 5712 0043',
        product: '腾讯云 CVM 包年 · 40 台', family: '腾讯云', seats: 40,
        expiry: day(7), annualFee: 196080, cost: 158000, status: 'active', stage: '续费中',
        tags: ['重点客户', 'CVM'], notes: '去年十月续的，CTO 关心跨区容灾和账单拆分。',
        reminders: { 90: dt(60, '09:30'), 60: dt(30, '09:30'), 30: dt(2, '09:20'), 7: '' }
      },
      {
        id: 'c2', name: '苏州智造云信息技术有限公司', contact: '王敏', phone: '139 6288 1170',
        product: 'WorkBuddy 企业版 · 60 坐席', family: 'WorkBuddy', seats: 60,
        expiry: day(23), annualFee: 118000, cost: 88000, status: 'active', stage: '报价中',
        tags: ['WorkBuddy', '增购意向'], notes: '研发团队扩到 80 人，可能加 20 个坐席。',
        reminders: { 90: dt(52, '10:10'), 60: dt(22, '10:05'), 30: '', 7: '' }
      },
      {
        id: 'c3', name: '宁波甬商物流股份有限公司', contact: '张海洋', phone: '137 5741 6620',
        product: '腾讯云 COS + CDN 流量包', family: '腾讯云', seats: 0,
        expiry: day(58), annualFee: 96500, cost: 74400, status: 'active', stage: '待触达',
        tags: ['COS', '流量型'], notes: '双十一流量峰值前要确认扩容包。',
        reminders: { 90: dt(20, '14:00'), 60: '', 30: '', 7: '' }
      },
      {
        id: 'c4', name: '上海澄明教育科技有限公司', contact: '李倩', phone: '136 0192 8834',
        product: 'WorkBuddy 企业版 · 120 坐席', family: 'WorkBuddy', seats: 120,
        expiry: day(86), annualFee: 252000, cost: 176400, status: 'active', stage: '待触达',
        tags: ['大客户', '教育'], notes: '采购流程要走招标，报价单需要盖章版。',
        reminders: { 90: '', 60: '', 30: '', 7: '' }
      },
      {
        id: 'c5', name: '合肥星轨网络科技有限公司', contact: '周凯', phone: '135 1561 2208',
        product: '腾讯云 TDSQL-C · 3 实例', family: '腾讯云', seats: 0,
        expiry: day(140), annualFee: 132000, cost: 101600, status: 'active', stage: '正常',
        tags: ['数据库'], notes: '',
        reminders: { 90: '', 60: '', 30: '', 7: '' }
      },
      {
        id: 'c6', name: '南京云帆软件有限公司', contact: '赵一鸣', phone: '133 0512 7719',
        product: '腾讯云轻量 + 域名 · 12 台', family: '腾讯云', seats: 0,
        expiry: day(210), annualFee: 42600, cost: 31800, status: 'active', stage: '正常',
        tags: ['轻量'], notes: '',
        reminders: { 90: '', 60: '', 30: '', 7: '' }
      },
      {
        id: 'c7', name: '无锡衡远制造有限公司', contact: '孙德海', phone: '130 0510 4421',
        product: '腾讯云 CVM 包年 · 10 台', family: '腾讯云', seats: 0,
        expiry: day(-5), annualFee: 58800, cost: 47200, status: 'active', stage: '已过期未续',
        tags: ['流失风险'], notes: '采购说预算冻结，已两周未回消息。',
        reminders: { 90: dt(95, '09:00'), 60: dt(65, '09:00'), 30: dt(35, '09:00'), 7: dt(12, '09:00') }
      },
      {
        id: 'c8', name: '上海栈桥信息技术有限公司', contact: '顾晓', phone: '135 0199 7620',
        product: 'WorkBuddy 企业版 · 40 坐席', family: 'WorkBuddy', seats: 40,
        expiry: day(300), annualFee: 86000, cost: 61000, status: 'renewed', stage: '已续费',
        tags: ['已续费', '可增购'], notes: '上季度已续费，扩了 10 个坐席，年底再谈高级版。',
        reminders: { 90: dt(180, '10:00'), 60: dt(150, '10:00'), 30: dt(120, '10:00'), 7: dt(98, '10:00') }
      },
      {
        id: 'c9', name: '杭州岚图网络科技有限公司', contact: '罗成', phone: '188 5711 3092',
        product: '腾讯云轻量应用服务器 · 8 台', family: '腾讯云', seats: 0,
        expiry: day(-60), annualFee: 28600, cost: 23400, status: 'churned', stage: '已流失',
        churnReason: '预算冻结', churnNote: '客户业务收缩，采购说预算冻结到明年，明年 3 月再看。',
        tags: ['已流失'], notes: '',
        reminders: { 90: dt(150, '09:00'), 60: dt(120, '09:00'), 30: dt(90, '09:00'), 7: dt(67, '09:00') }
      },
      {
        id: 'c10', name: '绍兴锦程纺织有限公司', contact: '金伟', phone: '136 0575 8814',
        product: '腾讯云 CVM + COS · 6 台', family: '腾讯云', seats: 0,
        expiry: day(180), annualFee: 64800, cost: 48600, status: 'renewed', stage: '已续费',
        tags: ['已续费', '制造业'], notes: '年初续费，按年付锁价，COO 关心备份与容灾。',
        reminders: { 90: dt(90, '14:00'), 60: dt(60, '14:00'), 30: dt(30, '14:00'), 7: dt(7, '14:00') }
      }
    ];

    var quotes = [
      makeQuote({
        id: 'q1', no: 'CD-' + today.slice(0, 4) + '-1031', customerId: 'c1',
        customerName: '杭州云启数字科技有限公司', product: '腾讯云 CVM 包年 · 40 台 · 续费',
        seats: 40, status: 'locked', createdAt: dt(38, '11:20'), updatedAt: dt(37, '09:12'),
        validUntil: day(8), listAmount: 228000, unitCost: 158000, discount: 0.86,
        deliveryCost: 3000, source: 'renewal',
        note: '续费按 40 台锁价，含跨区容灾架构复核。',
        approval: { status: 'approved', approver: '张明远', at: dt(37, '09:12'), note: '高于底线，续费折扣按老客户政策执行。' }
      }),
      makeQuote({
        id: 'q2', no: 'CD-' + today.slice(0, 4) + '-1032', customerId: 'c2',
        customerName: '苏州智造云信息技术有限公司', product: 'WorkBuddy 企业版 · 60 坐席',
        seats: 60, status: 'pending', createdAt: dt(2, '16:40'), updatedAt: dt(2, '16:40'),
        validUntil: day(12), listAmount: 118000, unitCost: 88000, discount: 0.82,
        deliveryCost: 1200, source: 'manual',
        note: '客户拿竞品报价压价，希望再让 3 个点。',
        approval: { status: 'pending', approver: '', at: '', note: '' }
      }),
      makeQuote({
        id: 'q3', no: 'CD-' + today.slice(0, 4) + '-1033', customerId: 'c4',
        customerName: '上海澄明教育科技有限公司', product: 'WorkBuddy 企业版 · 120 坐席',
        seats: 120, status: 'draft', createdAt: dt(0, '09:05'), updatedAt: dt(0, '09:05'),
        validUntil: day(14), listAmount: 252000, unitCost: 176400, discount: 0.9,
        deliveryCost: 2000, source: 'manual',
        note: '招标前置报价，待客户确认坐席数。'
      }),
      makeQuote({
        id: 'q4', no: 'CD-' + today.slice(0, 4) + '-1029', customerId: 'c3',
        customerName: '宁波甬商物流股份有限公司', product: '腾讯云 COS + CDN 流量包',
        seats: 0, status: 'locked', createdAt: dt(46, '15:10'), updatedAt: dt(45, '10:00'),
        validUntil: day(-12), listAmount: 106000, unitCost: 80000, discount: 0.91,
        deliveryCost: 1500, source: 'manual',
        note: '已过期，客户尚未回签。',
        approval: { status: 'approved', approver: '张明远', at: dt(45, '10:00'), note: '标准折扣内，同意。' }
      }),
      makeQuote({
        id: 'q5', no: 'CD-' + today.slice(0, 4) + '-1027', customerId: 'c7',
        customerName: '无锡衡远制造有限公司', product: '腾讯云 CVM 包年 · 10 台 · 续费',
        seats: 0, status: 'rejected', createdAt: dt(18, '14:30'), updatedAt: dt(17, '09:40'),
        validUntil: day(-4), listAmount: 72000, unitCost: 58000, discount: 0.68,
        deliveryCost: 800, source: 'renewal',
        note: '客户只肯给 4.9 万，销售申请破价。',
        approval: { status: 'rejected', approver: '张明远', at: dt(17, '09:40'), note: '净收入为负，且无增购承诺，驳回。' }
      })
    ];

    var leads = [
      {
        id: 'l1', name: '林哲', company: '杭州数澜科技', phone: '186 5710 2231',
        source: '测算器留资', scale: '50–100 坐席', need: 'WorkBuddy 续费 + 增购 20 坐席',
        score: 86, status: 'nurturing', createdAt: dt(2, '10:12'),
        tags: ['WorkBuddy', '续费季', '中型客户', '高意向'], quoteId: '',
        note: '测算器显示当前净利率 9.8%，对续费报价敏感。'
      },
      {
        id: 'l2', name: '许静', company: '苏州云合数据', phone: '159 6255 8812',
        source: '小红书私信', scale: '20–50 坐席', need: '腾讯云代理报价口径',
        score: 71, status: 'nurturing', createdAt: dt(4, '15:30'),
        tags: ['腾讯云', '小型客户'], quoteId: '',
        note: '问了三档报价怎么给客户解释。'
      },
      {
        id: 'l3', name: '高翔', company: '上海翼云网络', phone: '137 0188 6502',
        source: 'B站评论', scale: '10 坐席以下', need: '想换掉现在的 Excel 报价表',
        score: 58, status: 'new', createdAt: dt(0, '08:50'),
        tags: ['小型客户', '工具需求'], quoteId: '',
        note: ''
      },
      {
        id: 'l4', name: '曾敏', company: '宁波力洋供应链', phone: '138 5744 9092',
        source: '公众号', scale: '100 坐席以上', need: '集团 3 家子公司统一续费',
        score: 92, status: 'quoted', createdAt: dt(9, '11:05'),
        tags: ['大客户', '集团采购', '高意向'], quoteId: 'q2',
        note: '已转到苏州智造云的报价方案做参考。'
      },
      {
        id: 'l5', name: '韩雪', company: '合肥智算中心', phone: '187 5512 3345',
        source: '测算器留资', scale: '50–100 坐席', need: 'WorkBuddy 私有化',
        score: 44, status: 'churned', createdAt: dt(16, '09:20'),
        tags: ['WorkBuddy', '价格敏感'], quoteId: '',
        note: '预算只有 3 万，低于成本线。', churnReason: '预算不足'
      }
    ];

    var ledger = [
      { id: 'ct1', date: day(-3), platform: 'bilibili', topic: '续费季报价', title: '续费季报价：三步算清一单到底赚多少', status: 'published', dedupeKey: day(-3) + '|bilibili|续费季报价', views: 3120 },
      { id: 'ct2', date: day(-2), platform: 'xhs', topic: '代理商报价翻车', title: '报价少算返佣，这一单白干', status: 'published', dedupeKey: day(-2) + '|xhs|代理商报价翻车', views: 1840 },
      { id: 'ct3', date: day(-1), platform: 'douyin', topic: '云代理商的账期', title: '账期 90 天，你的净利还剩多少', status: 'failed', dedupeKey: day(-1) + '|douyin|云代理商的账期', error: '登录态失效，已转异常队列' }
    ];

    var audit = [
      { id: 'a1', at: dt(0, '09:05'), actor: '你', action: '新建报价草稿', detail: '上海澄明教育 · WorkBuddy 120 坐席 · CD-' + today.slice(0, 4) + '-1033', tag: 'quote', ref: 'q3' },
      { id: 'a2', at: dt(1, '18:20'), actor: '系统', action: '续费提醒已发送', detail: '杭州云启 · 距到期 8 天 · 企微', tag: 'renewal', ref: 'c1' },
      { id: 'a3', at: dt(2, '16:40'), actor: '你', action: '提交 G1 审批', detail: '苏州智造云 · 报价低于底价，待张明远审批', tag: 'quote', ref: 'q2' },
      { id: 'a4', at: dt(2, '10:12'), actor: '系统', action: '线索自动承接', detail: '林哲（杭州数澜科技）来自测算器，30 秒内已发欢迎语并打 4 个标签', tag: 'lead', ref: 'l1' },
      { id: 'a5', at: dt(3, '11:30'), actor: '系统', action: '内容发布成功', detail: 'B站《续费季报价：三步算清一单到底赚多少》', tag: 'content', ref: 'ct1' },
      { id: 'a6', at: dt(37, '09:12'), actor: '张明远', action: 'G1 审批通过并锁单', detail: '杭州云启 · CD-' + today.slice(0, 4) + '-1031 · 净利率 21.1%', tag: 'quote', ref: 'q1' },
      { id: 'a7', at: dt(17, '09:40'), actor: '张明远', action: 'G1 审批驳回', detail: '无锡衡远 · 折后净收入为负，驳回破价申请', tag: 'quote', ref: 'q5' },
      { id: 'a8', at: dt(46, '15:10'), actor: '你', action: '报价单已过期', detail: '宁波甬商 · CD-' + today.slice(0, 4) + '-1029 · 有效期 14 天', tag: 'quote', ref: 'q4' }
    ];

    return {
      version: 1,
      createdAt: new Date().toISOString(),
      settings: {
        company: '云启渠道（杭州）有限公司',
        shortName: '云启渠道',
        approver: '张明远',
        approverRole: '总经理 · G1',
        targetMargin: 0.15,
        minMargin: 0.12,
        vatRate: 0.06,
        rebateRate: 0.05,
        prepayRatio: 0.3,
        paymentDays: 60,
        capitalRate: 0.08,
        validityDays: 14,
        autoApprove: true
      },
      customers: customers,
      quotes: quotes,
      leads: leads,
      content: { drafts: [], ledger: ledger, plan: [] },
      audit: audit,
      seq: { quote: 1034, customer: 10, lead: 5 }
    };
  }

  /* 每日计划选题池：一条主题 + 三个支点，直接够生成四平台内容 */
  var contentTopics = [
    { topic: '续费季报价：先算清底价，再谈折扣', points: ['按目标净利率反推最低成交价', '账期、返佣、预付放进同一个算式', '低于底线必须走 G1 审批'], tone: '实战复盘' },
    { topic: '客户拿竞品报价压价，三档报价怎么让', points: ['标准 / 推荐 / 底线三档怎么排', '让到哪一档必须审批', '用净收入比价，不跟折扣较劲'], tone: '避坑清单' },
    { topic: '账期从 30 天拉到 90 天，净收入少了多少', points: ['把资金占用换算成钱', '账期越长底价越高', '回款节点写进合同'], tone: '案例拆解' },
    { topic: '销售离职，客户台账和报价口径怎么交接', points: ['价格快照冻结成交口径', '审批意见跟着报价单留痕', '续费提醒按台账自动跑'], tone: '实战复盘' },
    { topic: 'WorkBuddy 企业版续费，增购坐席怎么算净收入', points: ['续费和增购拆开算', '返佣按实际结算口径', '坐席阶梯价差写进报价单'], tone: '案例拆解' },
    { topic: 'CVM 包年包月怎么报价，才不会月底亏', points: ['包年与按量阶梯分开算', '预付比例直接影响底价', '续费提前 90 天锁价'], tone: '避坑清单' },
    { topic: 'AI 坐席替代人工，云代理商的新增购从哪来', points: ['从成本项变成效率项', '先按一个部门试点再扩', '用用量数据证明价值'], tone: '实战复盘' },
    { topic: '一张报价单里，客户最在意的三个数字', points: ['首年总价与折扣', '续费涨幅上限', '不达标怎么退'], tone: '案例拆解' }
  ];

  root.CloudDeskSeed = { build: build, platforms: {
    bilibili: { name: 'B站', mark: 'B', cls: 'pf-bili', titleLimit: 80, bodyLimit: 2000, tagLimit: 10 },
    douyin: { name: '抖音', mark: '抖', cls: 'pf-douyin', titleLimit: 30, bodyLimit: 600, tagLimit: 5 },
    xhs: { name: '小红书', mark: '红', cls: 'pf-xhs', titleLimit: 20, bodyLimit: 1000, tagLimit: 10 },
    channels: { name: '视频号', mark: '视', cls: 'pf-channels', titleLimit: 16, bodyLimit: 1000, tagLimit: 5 }
  }, contentTopics: contentTopics };
})(typeof globalThis !== 'undefined' ? globalThis : this);
