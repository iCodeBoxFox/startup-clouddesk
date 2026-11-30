/* CloudDesk · 正式种子：空业务数据 + 报价口径 + 选题池
 * 演示客户/报价夹具在 demo.js，只由 selftest 与单测加载，正式页面不引用。
 */
(function (root) {
  'use strict';

  /* 正式环境初始状态：没有客户、报价、线索、内容与审计，只保留报价口径与知识库 */
  function empty() {
    return {
      version: 1,
      createdAt: new Date().toISOString(),
      settings: {
        company: '云渠道商',
        shortName: '云渠道商',
        approver: '',
        approverRole: 'G1 审批人',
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
      customers: [],
      quotes: [],
      leads: [],
      reports: [],
      content: { drafts: [], ledger: [], plan: [], pool: [] },
      audit: [],
      seq: { quote: 1034, customer: 0, lead: 0 }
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

  root.CloudDeskSeed = { empty: empty, platforms: {
    bilibili: { name: 'B站', mark: 'B', cls: 'pf-bili', titleLimit: 80, bodyLimit: 2000, tagLimit: 10 },
    douyin: { name: '抖音', mark: '抖', cls: 'pf-douyin', titleLimit: 30, bodyLimit: 600, tagLimit: 5 },
    xhs: { name: '小红书', mark: '红', cls: 'pf-xhs', titleLimit: 20, bodyLimit: 1000, tagLimit: 10 },
    channels: { name: '视频号', mark: '视', cls: 'pf-channels', titleLimit: 16, bodyLimit: 1000, tagLimit: 5 }
  }, contentTopics: contentTopics };
})(typeof globalThis !== 'undefined' ? globalThis : this);
