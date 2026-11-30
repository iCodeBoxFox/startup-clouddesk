/* CloudDesk · 官方报价知识库
 * 数据于 2026-11-30 从腾讯云官方文档摘录：CVM 价格总览、WorkBuddy Enterprise 版本说明 / 计费概述 / 计费说明。
 * 官网价格会调整，报价前必须回到官方页面复核；本页只做快照与口径提醒，不作为长期有效报价。
 */
(function (root) {
  'use strict';
  var CD = root.CloudDesk;
  var H = CD.helpers;
  var esc = H.esc;
  var icon = H.icon;
  var toast = H.toast;

  var SNAPSHOT_DATE = '2026-11-30';
  function normalizeCvm(raw) {
    raw = raw || {};
    if (Array.isArray(raw.regions)) return raw;
    var name = raw.region || '广州';
    return {
      capturedAt: raw.capturedAt || SNAPSHOT_DATE,
      sourceUrl: raw.sourceUrl || 'https://buy.cloud.tencent.com/price/cvm/overview',
      priceMode: raw.priceMode || '官网优惠价',
      system: raw.system || 'Linux',
      regions: [{ name: name, zone: raw.zone || '', zones: raw.zone ? [raw.zone] : [], rows: raw.rows || [] }]
    };
  }
  var CVM = normalizeCvm(root.CloudDeskKbCvm);

  var SOURCES = {
    cvmPrice: { name: '云服务器 · 价格总览', url: 'https://cloud.tencent.com/document/product/213/2176', updated: '2026-05-06' },
    cvmBuy: { name: '云服务器 · 官方定价页', url: 'https://buy.cloud.tencent.com/price/cvm/overview', updated: '实时' },
    cvmCalc: { name: 'CVM 价格计算器', url: 'https://buy.cloud.tencent.com/price/cvm/calculator', updated: '实时' },
    cvmGz: { name: '云服务器定价页（可选地域 / 可用区）', url: CVM.sourceUrl, updated: CVM.capturedAt },
    wbVersion: { name: 'WorkBuddy Enterprise · 版本说明', url: 'https://cloud.tencent.com/document/product/1831/134332', updated: '2026-11-29' },
    wbBilling: { name: 'WorkBuddy Enterprise · 计费概述', url: 'https://cloud.tencent.com/document/product/1831/134333', updated: '2026-09-29' },
    wbRules: { name: 'WorkBuddy Enterprise · 计费说明', url: 'https://cloud.tencent.com/document/product/1831/134334', updated: '2026-10-27' },
    wbNotice: { name: 'CodeBuddy、WorkBuddy 计费方案调整公告', url: 'https://cloud.tencent.com/announce/detail/2270', updated: '2026-05-15' }
  };

  var GROUPS = [
    {
      id: 'cvm-instances', product: '腾讯云 CVM', title: 'CVM 机型价目表（按核数）',
      desc: '先选地域，再按机型系列或核数查价；每个配置含按量 T1/T2/T3、标准月价、包月、包年、3 年、5 年价。覆盖全部地域与可用区，每个地域采样一个有货的可用区。',
      kind: 'price', updated: CVM.capturedAt, sources: ['cvmGz', 'cvmBuy'],
      note: ''
    },
    {
      id: 'cvm-cn', product: '腾讯云 CVM', title: '包年包月时长折扣（中国内地）',
      desc: '适用广州、北京、上海、南京地域。折扣只作用于 CPU 与内存，不含镜像、系统盘、数据盘和带宽。',
      kind: 'matrix', updated: '2026-05-06', sources: ['cvmPrice'],
      columns: ['1–2 个月', '3–5 个月', '6–11 个月', '1 年', '2 年', '3 年', '4 年', '5 年'],
      rows: [
        { label: 'A 类 · 标准型 S5', sub: '2019-09-17 起购买 / 续费享特惠', cells: ['87折', '78折', '73折', '64折', '54折', '39折', '33折', '27折'] },
        { label: 'B 类 · 标准型 / 内存型', sub: 'SA9、SA5、S8、S6、S5；MA9、M9、M6、M5 等', cells: ['—', '—', '88折', '64折', '54折', '39折', '35折', '3折'] },
        { label: '通用 · 其余机型与地域', sub: '不在 A / B / C 类范围内的机型或地域', cells: ['—', '—', '88折', '83折', '70折', '5折', '5折', '5折'] }
      ],
      note: '包年包月刊例价单位为元/月。2023-06-01 起 S6、SA2、SA3 及内存型 M5、M6、MA2、MA3 纳入特惠时长折扣。具体机型单价随地域、配置和活动变化，请用官方价格计算器按配置查，再套用本表折扣。'
    },
    {
      id: 'cvm-intl', product: '腾讯云 CVM', title: '包年包月时长折扣（境外地域）',
      desc: '适用中国香港、新加坡、雅加达、曼谷、东京、首尔、硅谷、法兰克福、弗吉尼亚、圣保罗，覆盖所有在售机型。',
      kind: 'matrix', updated: '2026-05-06', sources: ['cvmPrice'],
      columns: ['1–5 个月', '6–11 个月', '1 年', '2 年', '3 年', '4 年', '5 年'],
      rows: [
        { label: 'C 类 · 所有在售机型', sub: '境外地域按量计费另享 78 折', cells: ['77折', '68折', '64折', '54折', '5折', '5折', '5折'] }
      ],
      note: '境外地域包年包月折扣同样只涉及 CPU 与内存，不含网络和磁盘费用。'
    },
    {
      id: 'cvm-payg', product: '腾讯云 CVM', title: '按量计费与三级阶梯价',
      desc: '按秒计费、按小时结算；价格计算器展示的是第一阶梯价。',
      kind: 'table', updated: '2026-05-06', sources: ['cvmPrice', 'cvmCalc'],
      headers: ['计费项', '官方规则', '说明'],
      align: ['left', 'left', 'left'],
      rows: [
        ['第一阶梯', '官方刊例价（元/小时）', '新购与存量实例都按阶梯价标准计费'],
        ['第二阶梯', '第一阶梯价 × 50%', '同一配置累计用量进入第二阶梯后'],
        ['第三阶梯', '第一阶梯价 × 34%', '继续累计后进入第三阶梯'],
        ['境外地域', '按量计费 78 折', '只涉及实例 CPU / 内存'],
        ['关机不收费', '符合条件时暂停收取实例费用', '不符合条件时关机后继续正常收费']
      ],
      note: '不支持三级阶梯的机型，三档价格相同；变更配置后从新配置的第一阶梯重新累计。'
    },
    {
      id: 'cvm-scope', product: '腾讯云 CVM', title: '报价边界与续费提醒',
      desc: '拿 CVM 官方价做客户报价前，先把这五条口径对齐，避免把不含项算进成交价。',
      kind: 'list', updated: '2026-05-06', sources: ['cvmPrice', 'cvmBuy', 'cvmCalc'],
      items: [
        '实例价格只含 CPU 与内存；镜像、系统盘、数据盘、公网带宽单独计费。',
        '包年包月刊例价单位是元/月；按量计费单位是元/小时。',
        '购买页展示的是新购价；续费、调整配置的价格可能不同，续费前要重新核价，不能直接沿上一年年费。',
        '特惠时长折扣只作用在 CPU 与内存，不含网络和磁盘费用。',
        '官网价格会根据情况调整，最终以官方定价页和价格计算器为准，不作为长期有效报价。'
      ]
    },
    {
      id: 'wb-plans', product: 'WorkBuddy', title: 'WorkBuddy 企业版订阅价',
      desc: '按用户数量按月 / 按年订阅；企业版创建后无法变更版本（旗舰版 / 专享版）。',
      kind: 'table', updated: '2026-09-29', sources: ['wbBilling', 'wbVersion'],
      headers: ['版本', '部署方式', '起购', '按月', '按年', '每月赠送'],
      align: ['left', 'left', 'center', 'num', 'num', 'num'],
      rows: [
        ['企业旗舰版', '腾讯云共享 VPC', '1 坐席', '198 元/人/月', '2,376 元/人/年', '2,000 Credits/人'],
        ['企业专享版', '腾讯云专享 VPC', '100 坐席', '316 元/人/月', '3,792 元/人/年', '2,000 Credits/人'],
        ['企业私有化版', '企业私有化', '咨询售前', '咨询', '咨询', '无用量限制']
      ],
      note: 'Credits 在团队内共享、每月刷新，对话问答不限频；许可证数量决定可同时使用的人数。'
    },
    {
      id: 'wb-addons', product: 'WorkBuddy', title: 'WorkBuddy 加量包',
      desc: '企业旗舰版、企业专享版可按需购买；预付费，先购买后抵扣。',
      kind: 'table', updated: '2026-09-29', sources: ['wbBilling', 'wbRules'],
      headers: ['有效期', '加量包规格', '官方价'],
      align: ['left', 'left', 'num'],
      rows: [
        ['6 个月', '2,000 Credits', '100 元'],
        ['6 个月', '5,000 Credits', '245 元'],
        ['6 个月', '10,000 Credits', '480 元'],
        ['6 个月', '50,000 Credits', '2,375 元'],
        ['6 个月', '200,000 Credits', '9,200 元']
      ],
      note: '加量包不能独立于企业版使用；到期后未使用的剩余用量自动失效。2026-03-11 前购买的有效期为 1 个月。'
    },
    {
      id: 'wb-rules', product: 'WorkBuddy', title: '计费、续费与到期规则',
      desc: '续费报价与到期提醒要按这些官方规则解释，避免把「按月价 × 12」直接当成续费年价。',
      kind: 'list', updated: '2026-10-27', sources: ['wbRules', 'wbVersion'],
      items: [
        '付费方式为预付费，先购买后抵扣；系统优先抵扣最先到期的 Credits（月固定用量、加量包）。',
        '企业订阅有效期为开通当日至次月同日 23:59:59；到期前建议开启自动续费，避免业务中断。',
        '企业到期或没有可用 Credits 时企业自动失效，将无法继续使用产品功能。',
        '加量包有效期 6 个月，到期未使用自动失效；企业版到期时无法抵扣加量包。',
        '使用自定义模型时不消耗 Credits；管理员可给每个成员设置周期用量上限。',
        '旗舰版内置腾讯文档、腾讯乐享知识库等办公协同权益，购买后可另行升级增强权益。'
      ]
    },
    {
      id: 'wb-changes', product: 'WorkBuddy', title: '价格调整记录与核对日期',
      desc: '官方报价会调整，这一组专门记录变更，报价时先看这里有没有新口径。',
      kind: 'list', updated: '2026-11-30', sources: ['wbNotice', 'wbBilling', 'wbVersion', 'wbRules'],
      items: [
        '2026-05-15 起执行新的企业版计费方案；当前旗舰版 198 元/人/月、专享版 316 元/人/月（见计费概述）。',
        '计费说明中的计费示例仍按 78 元/人/月 计算，属于调整前口径；当前报价以计费概述与版本说明为准。',
        '2026-05-15 至 2026-08-14 期间新购（不含续费 / 扩容）企业旗舰版，首月每个坐席额外赠送 2,000 Credits。',
        '官方文档更新时间：版本说明 2026-11-29、计费概述 2026-09-29、计费说明 2026-10-27、CVM 价格总览 2026-05-06。',
        '本知识库快照摘录于 ' + SNAPSHOT_DATE + '；之后官方若调整价格，以官方页面为准。'
      ]
    }
  ];

  var FILTERS = [
    { k: 'all', label: '全部' },
    { k: '腾讯云 CVM', label: '腾讯云 CVM' },
    { k: 'WorkBuddy', label: 'WorkBuddy' }
  ];

  function groupText(g) {
    var parts = [g.title, g.desc, g.product].concat(g.headers || [], g.columns || []);
    if (g.kind === 'price') {
      parts = parts.concat((CVM.regions || []).map(function (r) { return r.name; }));
      var reg = currentRegion();
      parts = parts.concat(regionFamilies(reg));
      (reg.rows || []).forEach(function (r) { parts = parts.concat(r); });
    }
    (g.rows || []).forEach(function (r) {
      if (Array.isArray(r)) parts = parts.concat(r);
      else parts = parts.concat([r.label, r.sub], r.cells || []);
    });
    (g.items || []).forEach(function (t) { parts.push(t); });
    return parts.join(' ').toLowerCase();
  }

  function currentRegion() {
    var list = CVM.regions || [];
    for (var i = 0; i < list.length; i++) if (list[i].name === CD.ui.kbRegion) return list[i];
    return list[0] || { name: '—', zones: [], rows: [] };
  }

  function regionFamilies(region) {
    var seen = {}, out = [];
    ((region && region.rows) || []).forEach(function (r) {
      if (!seen[r[0]]) { seen[r[0]] = 1; out.push(r[0]); }
    });
    return out;
  }

  function totalRows() {
    return (CVM.regions || []).reduce(function (a, r) { return a + ((r.rows || []).length); }, 0);
  }

  function priceNote() {
    var r = currentRegion();
    return '抓取条件：地域 ' + r.name + '（采样可用区 ' + (r.zone || '—') + '）、系统 Linux、价格类型 ' + (CVM.priceMode || '官网优惠价') + '，摘录于 ' + CVM.capturedAt + '。可用区：' + ((r.zones || []).join(' / ') || '—') + '。同地域不同可用区价格可能不同；系统盘、数据盘、带宽另计。';
  }

  function priceRows(g) {
    var q = String(CD.ui.kbQuery || '').trim().toLowerCase();
    var fam = CD.ui.kbFamily || 'all';
    return (currentRegion().rows || []).filter(function (r) {
      if (!q && fam !== 'all' && r[0] !== fam) return false;
      return !q || r.join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }

  function visibleGroups() {
    var q = String(CD.ui.kbQuery || '').trim().toLowerCase();
    return GROUPS.filter(function (g) {
      if (CD.ui.kbFilter !== 'all' && g.product !== CD.ui.kbFilter) return false;
      if (g.kind === 'price') {
        if (q && priceRows(g).length === 0) return false;
        return true;
      }
      return !q || groupText(g).indexOf(q) >= 0;
    });
  }

  function cellClass(g, i) {
    if (i === 0) return ' class="main-cell"';
    var a = g.align && g.align[i] ? g.align[i] : 'num';
    if (a === 'center') return ' class="kb-center kb-nowrap"';
    if (a === 'num') return ' class="num kb-nowrap"';
    return '';
  }

  function matrixHTML(g) {
    return '<div class="table-wrap"><table class="data-table kb-table kb-matrix"><thead><tr><th>机型 / 地域</th>' +
      g.columns.map(function (c) { return '<th class="num">' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      g.rows.map(function (r) {
        return '<tr><td><div class="main-cell">' + esc(r.label) + '</div><div class="sub-cell">' + esc(r.sub) + '</div></td>' +
          r.cells.map(function (v) {
            return '<td class="num ' + (v === '—' ? 'muted' : 'strong') + '">' + esc(v) + '</td>';
          }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function tableHTML(g) {
    return '<div class="table-wrap"><table class="data-table kb-table"><thead><tr>' +
      g.headers.map(function (h, i) {
        var a = g.align && g.align[i] ? g.align[i] : (i === 0 ? 'left' : 'num');
        return '<th' + (a === 'num' ? ' class="num"' : a === 'center' ? ' class="kb-center"' : '') + '>' + esc(h) + '</th>';
      }).join('') +
      '</tr></thead><tbody>' + g.rows.map(function (row) {
        return '<tr>' + row.map(function (v, i) {
          return '<td' + cellClass(g, i) + '>' + esc(v) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function listHTML(g) {
    return '<ul class="kb-list">' + g.items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
  }

  function sourcesHTML(ids) {
    return ids.map(function (id) {
      var s = SOURCES[id];
      if (!s) return '';
      return '<a class="kb-source" href="' + esc(s.url) + '" target="_blank" rel="noopener">' + icon('file') + '<span>' + esc(s.name) + '</span><em>' + esc(s.updated) + '</em></a>';
    }).join('');
  }

  function moneyCell(v) {
    return '<td class="num kb-nowrap">' + esc(v === '0' ? '—' : '¥' + v) + '</td>';
  }

  function regionCoverHTML() {
    var regions = CVM.regions || [];
    var zones = regions.reduce(function (a, r) { return a + ((r.zones || []).length); }, 0);
    return '<details class="kb-region-cover">' +
      '<summary>查看全部 ' + regions.length + ' 个地域 / ' + zones + ' 个可用区（每个地域采样一个有货的可用区）</summary>' +
      '<div class="table-wrap"><table class="data-table kb-table"><thead><tr><th>地域</th><th>可用区</th><th>采样可用区</th><th class="num">配置数</th></tr></thead><tbody>' +
        regions.map(function (r) {
          return '<tr><td class="main-cell">' + esc(r.name) + '</td><td>' + ((r.zones || []).map(esc).join(' / ') || '—') + '</td><td>' + esc(r.zone || '—') + '</td><td class="num">' + ((r.rows || []).length) + '</td></tr>';
        }).join('') +
      '</tbody></table></div></details>';
  }

  function priceTableHTML(g) {
    var region = currentRegion();
    var rows = priceRows(g);
    var fam = CD.ui.kbFamily || 'all';
    var q = String(CD.ui.kbQuery || '').trim();
    var fams = regionFamilies(region);
    var famOpts = ['<option value="all"' + (fam === 'all' ? ' selected' : '') + '>全部系列（' + (region.rows || []).length + '）</option>'].concat(
      fams.map(function (f) {
        return '<option value="' + esc(f) + '"' + (fam === f ? ' selected' : '') + '>' + esc(f) + '</option>';
      })
    ).join('');
    var regionOpts = (CVM.regions || []).map(function (r) {
      return '<option value="' + esc(r.name) + '"' + (region.name === r.name ? ' selected' : '') + '>' + esc(r.name) + '（' + (r.rows || []).length + '）</option>';
    }).join('');
    return '<div class="kb-price-bar">' +
        '<label class="kb-family"><span>地域</span><select class="select" id="kbRegion">' + regionOpts + '</select></label>' +
        '<label class="kb-family"><span>机型系列</span><select class="select" id="kbFamily">' + famOpts + '</select></label>' +
        '<button class="btn btn-outline btn-sm" type="button" data-action="kb-sync">' + icon('refresh') + '同步最新报价</button>' +
      '</div>' +
      '<div class="kb-price-meta">' +
        '<span class="tag tag-strong">' + esc(region.zone || '默认可用区') + ' · ' + esc(CVM.priceMode || '官网优惠价') + '</span>' +
        '<span class="tiny muted">可用区：' + esc((region.zones || []).join(' / ') || '—') + '</span>' +
        '<span class="tiny muted">' + (q ? '地域内搜索「' + esc(q) + '」：' + rows.length + ' 个配置（跨全部系列）' : '显示 ' + rows.length + ' / ' + (region.rows || []).length + ' 个配置') + '</span>' +
      '</div>' + regionCoverHTML() +
      '<div class="table-wrap"><table class="data-table kb-table kb-price-table"><thead><tr>' +
        '<th>机型 / 规格</th><th class="kb-center">核 / 内存</th>' +
        '<th class="num">按量 T1<br>(元/小时)</th><th class="num">T2<br>(元/小时)</th><th class="num">T3<br>(元/小时)</th>' +
        '<th class="num">标准月价</th><th class="num">包月</th><th class="num">包年</th><th class="num">3 年</th><th class="num">5 年</th>' +
      '</tr></thead><tbody>' +
        (rows.length ? rows.map(function (r) {
          return '<tr data-family="' + esc(r[0]) + '">' +
            '<td><div class="main-cell">' + esc(r[1]) + '</div><div class="sub-cell">' + esc(r[0]) + '</div></td>' +
            '<td class="kb-center kb-nowrap">' + esc(r[2]) + '</td>' +
            '<td class="num kb-nowrap">' + esc(r[3]) + '</td>' +
            '<td class="num kb-nowrap">' + esc(r[4]) + '</td>' +
            '<td class="num kb-nowrap">' + esc(r[5]) + '</td>' +
            moneyCell(r[6]) + moneyCell(r[7]) + moneyCell(r[8]) + moneyCell(r[9]) + moneyCell(r[10]) +
          '</tr>';
        }).join('') : '<tr><td colspan="10"><div class="empty"><div class="ico">' + icon('file') + '</div><h4>' + ((region.rows || []).length ? '没有匹配的机型' : '该地域暂无可售机型') + '</h4><p>换个地域、系列或关键词，如「4核8G」「SA5」。</p></div></td></tr>') +
      '</tbody></table></div>';
  }

  function groupHTML(g) {
    var body = g.kind === 'matrix' ? matrixHTML(g) : g.kind === 'table' ? tableHTML(g) : g.kind === 'price' ? priceTableHTML(g) : listHTML(g);
    var note = g.kind === 'price' ? priceNote() : g.note;
    var updated = g.kind === 'price' ? CVM.capturedAt : g.updated;
    return '<section class="card mt-3 kb-group" id="kb-' + esc(g.id) + '">' +
      '<div class="card-head"><div><h3>' + esc(g.title) + ' <span class="tag">' + esc(g.product) + '</span></h3><div class="sub">' + esc(g.desc) + '</div></div>' +
      '<span class="tiny muted nowrap">官方更新 ' + esc(updated) + '</span></div>' +
      (g.kind === 'matrix' || g.kind === 'table' || g.kind === 'price' ? '<div class="kb-scroll-hint">' + icon('arrow') + '<span>左右滑动查看完整报价</span></div>' : '') +
      '<div class="card-body' + (g.kind === 'matrix' || g.kind === 'table' ? ' flush' : g.kind === 'price' ? ' flush kb-price-body' : '') + '">' + body + '</div>' +
      (note ? '<div class="kb-note">' + icon('alert') + '<span>' + esc(note) + '</span></div>' : '') +
      '<div class="kb-src">' + sourcesHTML(g.sources) + '</div>' +
      '</section>';
  }

  function renderKB() {
    var groups = visibleGroups();
    var q = CD.ui.kbQuery || '';
    var filter = CD.ui.kbFilter || 'all';
    return '<div class="page-head"><div><h2>腾讯云 / WorkBuddy 官方报价知识库</h2>' +
        '<p class="sub">覆盖 <b>' + (CVM.regions || []).length + ' 个地域</b>，每个地域都列出可用区；第一张卡就是 <b>按核数的 CVM 机型价目</b>，每个机型的不同核数、内存对应多少钱。报价前先在这里核对，再回到官方页面确认最新价格。</p></div>' +
        '<div class="page-actions"><a class="btn btn-outline" href="' + SOURCES.cvmCalc.url + '" target="_blank" rel="noopener">' + icon('calc') + '打开官方价格计算器</a></div>' +
      '</div>' +
      '<div class="callout kb-warn">' + icon('alert') + '<div><b>价格会调整。</b>本页快照 <b>' + esc(CVM.capturedAt) + '</b>，共 ' + totalRows() + ' 条价格、' + (CVM.regions || []).length + ' 个地域；' + (CD.ui.kbSyncedAt ? '上次一键同步：' + esc(CD.ui.kbSyncedAt) + '。' : '点「同步最新报价」可拉取本页发布的最新快照。') + '成交前仍以官方定价页、价格计算器与当期账单为准。</div></div>' +
      '<div class="kb-quicknav">' +
        '<button class="chip is-active" type="button" data-action="kb-jump" data-target="kb-cvm-instances">CVM 机型价目 ' + (currentRegion().rows || []).length + ' 个</button>' +
        '<button class="chip" type="button" data-action="kb-jump" data-target="kb-cvm-cn">包年包月折扣</button>' +
        '<button class="chip" type="button" data-action="kb-jump" data-target="kb-cvm-payg">按量计费</button>' +
        '<button class="chip" type="button" data-action="kb-jump" data-target="kb-wb-plans">WorkBuddy 订阅价</button>' +
      '</div>' +
      '<div class="kpis kpis-3">' +
        '<div class="stat"><div class="stat-label">地域覆盖</div><div class="stat-value">' + (CVM.regions || []).length + ' 个</div><div class="stat-foot">每个地域都列出可用区与采样区</div></div>' +
        '<div class="stat"><div class="stat-label">当前地域配置</div><div class="stat-value">' + (currentRegion().rows || []).length + ' 个</div><div class="stat-foot">' + regionFamilies(currentRegion()).length + ' 个机型系列 · 按核数分档</div></div>' +
        '<div class="stat"><div class="stat-label">官方来源</div><div class="stat-value">' + Object.keys(SOURCES).length + ' 个</div><div class="stat-foot">每个分组底部可直接打开原文</div></div>' +
      '</div>' +
      '<div class="card kb-toolbar-card"><div class="card-body"><div class="kb-toolbar">' +
        '<div class="field kb-search"><label for="kbQuery">搜索报价</label><input class="input" id="kbQuery" type="search" value="' + esc(q) + '" placeholder="机型、核数或价格，如 SA5 / 4核8G / 198"></div>' +
        '<div class="chips">' + FILTERS.map(function (f) {
          return '<button class="chip ' + (filter === f.k ? 'is-active' : '') + '" type="button" data-action="kb-filter" data-k="' + esc(f.k) + '">' + esc(f.label) + '</button>';
        }).join('') + '</div>' +
      '</div></div></div>' +
      '<div id="kbList">' + (groups.length ? groups.map(groupHTML).join('') : '<div class="card mt-3"><div class="empty"><div class="ico">' + icon('file') + '</div><h4>没有匹配的报价</h4><p>换一个关键词，或切回「全部」。</p></div></div>') + '</div>' +
      '<div class="card mt-4"><div class="card-head"><div><h3>官方来源</h3><div class="sub">快照摘录自以下页面；更新时间以官方文档为准</div></div></div><div class="card-body"><div class="kb-sources">' +
        Object.keys(SOURCES).map(function (id) { return sourcesHTML([id]); }).join('') +
      '</div></div></div>';
  }

  CD.ui.kbQuery = CD.ui.kbQuery || '';
  CD.ui.kbFilter = CD.ui.kbFilter || 'all';
  var DEFAULT_REGION = (CVM.regions || []).filter(function (r) { return r.name === '广州'; })[0] || (CVM.regions || [])[0];
  CD.ui.kbRegion = CD.ui.kbRegion || (DEFAULT_REGION ? DEFAULT_REGION.name : '');
  CD.ui.kbFamily = CD.ui.kbFamily || 'all';

  CD.actions['kb-jump'] = function (el) {
    var target = document.getElementById(el.getAttribute('data-target') || '');
    if (target) target.scrollIntoView({ block: 'start' });
  };

  CD.actions['kb-filter'] = function (el) {
    CD.ui.kbFilter = el.getAttribute('data-k') || 'all';
    CD.refresh();
  };

  CD.actions['kb-sync'] = function (el) {
    var btn = el;
    var old = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = icon('refresh') + '同步中…'; }
    fetch('kb-cvm-prices.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        var next = normalizeCvm(data);
        var bad = !next.regions.length || !next.regions.some(function (r) { return Array.isArray(r.rows) && r.rows.length; });
        if (bad) throw new Error('数据为空或格式不对');
        var prev = CD.ui.kbRegion;
        CVM = next;
        root.CloudDeskKbCvm = CVM;
        CD.ui.kbRegion = CVM.regions.some(function (r) { return r.name === prev; }) ? prev : CVM.regions[0].name;
        CD.ui.kbFamily = 'all';
        CD.ui.kbSyncedAt = new Date().toLocaleString('zh-CN', { hour12: false });
        SOURCES.cvmGz.updated = CVM.capturedAt;
        CD.kb.cvm = CVM;
        CD.refresh();
        toast('已同步最新快照 · ' + CVM.capturedAt + ' · ' + CVM.regions.length + ' 个地域 · ' + totalRows() + ' 条价格');
      })
      .catch(function (err) {
        toast('同步失败：' + err.message + '，继续使用本页快照', 'err');
      })
      .then(function () {
        if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = old; }
      });
  };

  function rerenderList() {
    var box = document.getElementById('kbList');
    if (!box) return;
    var groups = visibleGroups();
    box.innerHTML = groups.length ? groups.map(groupHTML).join('') : '<div class="card mt-3"><div class="empty"><div class="ico">' + icon('file') + '</div><h4>没有匹配的报价</h4><p>换一个关键词，或切回「全部」。</p></div></div>';
  }

  document.addEventListener('input', function (e) {
    if (!e.target || e.target.id !== 'kbQuery') return;
    CD.ui.kbQuery = e.target.value;
    rerenderList();
  });

  document.addEventListener('change', function (e) {
    if (!e.target) return;
    if (e.target.id === 'kbRegion') {
      CD.ui.kbRegion = e.target.value || '';
      CD.ui.kbFamily = 'all';
      CD.refresh();
      return;
    }
    if (e.target.id !== 'kbFamily') return;
    CD.ui.kbFamily = e.target.value || 'all';
    rerenderList();
  });

  CD.register('kb', {
    title: '报价知识库', crumb: '工作台 / 报价知识库', render: renderKB,
    actions: function () {
      return '<button class="btn btn-primary" type="button" data-action="kb-sync">' + icon('refresh') + '<span class="btn-label">一键同步报价</span></button>' +
        '<button class="btn btn-outline" type="button" data-action="kb-jump" data-target="kb-cvm-instances">' + icon('calc') + '<span class="btn-label">查机型价</span></button>';
    }
  });

  CD.kb = { snapshotDate: SNAPSHOT_DATE, sources: SOURCES, groups: GROUPS, cvm: CVM };
})(typeof globalThis !== 'undefined' ? globalThis : this);
