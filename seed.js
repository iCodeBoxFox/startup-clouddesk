/* CloudDesk · 正式种子：空业务数据 + 报价口径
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
      audit: [],
      seq: { quote: 1034, customer: 0, lead: 0 }
    };
  }

  root.CloudDeskSeed = { empty: empty };
})(typeof globalThis !== 'undefined' ? globalThis : this);
