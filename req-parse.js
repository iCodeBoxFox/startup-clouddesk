/* CloudDesk · 客户诉求文档解析：.xlsx / 文本 → 报价参数
 * 纯函数，浏览器与 node 都可用（解压由调用方注入：浏览器 DecompressionStream，node zlib）。
 * 只做本地解析，文件不上传。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CloudDeskReqParse = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var XLSX_MAX_BYTES = 20 * 1024 * 1024;

  /* ---------------- xlsx → 文本 ---------------- */

  function decodeEntities(s) {
    return String(s)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
        try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; }
      })
      .replace(/&#(\d+);/g, function (_, d) {
        try { return String.fromCodePoint(Number(d)); } catch (e) { return ''; }
      })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }

  function stripTags(xml) { return decodeEntities(String(xml).replace(/<[^>]*>/g, '')); }

  function utf8(bytes) { return new TextDecoder('utf-8').decode(bytes); }

  function zipEntries(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 .xlsx 文件（找不到 ZIP 目录）');
    var count = dv.getUint16(eocd + 10, true), off = dv.getUint32(eocd + 16, true), out = [];
    for (var n = 0; n < count; n++) {
      if (off + 46 > u8.length || dv.getUint32(off, true) !== 0x02014b50) break;
      var method = dv.getUint16(off + 10, true);
      var csize = dv.getUint32(off + 20, true);
      var nlen = dv.getUint16(off + 28, true);
      var elen = dv.getUint16(off + 30, true);
      var clen = dv.getUint16(off + 32, true);
      var loff = dv.getUint32(off + 42, true);
      var name = utf8(u8.subarray(off + 46, off + 46 + nlen));
      var ln = dv.getUint16(loff + 26, true), le = dv.getUint16(loff + 28, true);
      out.push({ name: name, method: method, csize: csize, start: loff + 30 + ln + le });
      off += 46 + nlen + elen + clen;
    }
    return out;
  }

  function sheetRows(xml, shared) {
    var rows = [], rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g, rm;
    while ((rm = rowRe.exec(xml))) {
      var cells = [], cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm;
      while ((cm = cellRe.exec(rm[1]))) {
        var attrs = cm[1] || '', inner = cm[2] || '';
        var t = (attrs.match(/\bt="([^"]*)"/) || [])[1] || '';
        var v = (inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/) || [])[1];
        if (v == null) v = (inner.match(/<is\b[^>]*>([\s\S]*?)<\/is>/) || [])[1];
        var val = '';
        if (v != null) {
          if (t === 's') { var idx = Number(v); val = shared[idx] != null ? shared[idx] : ''; }
          else if (t === 'inlineStr' || t === 'str') val = stripTags(v);
          else val = decodeEntities(String(v)).trim();
        }
        cells.push(String(val).replace(/[\r\n]+/g, ' ').trim());
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(cells.join('\t'));
    }
    return rows;
  }

  /* 把工作表读成「一行一条、列用 Tab 分隔」的文本，交给下面的规则解析。
   * inflate(bytes) 返回原始字节或 Promise；不传时用浏览器 DecompressionStream。 */
  function readXlsxText(buf, inflate) {
    return Promise.resolve().then(function () {
      var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (u8.length > XLSX_MAX_BYTES) throw new Error('文件超过 20 MB，请只保留询价那几行再上传');
      var entries = zipEntries(u8);
      var sharedEntry = null, sheets = [];
      entries.forEach(function (e) {
        if (e.name === 'xl/sharedStrings.xml') sharedEntry = e;
        else if (/^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)) sheets.push(e);
      });
      if (!sheets.length) throw new Error('这个 .xlsx 里没有工作表，可能不是 Excel 文件');
      sheets.sort(function (a, b) {
        return Number(a.name.match(/(\d+)/)[1]) - Number(b.name.match(/(\d+)/)[1]);
      });
      function entryText(entry) {
        if (!entry) return Promise.resolve('');
        var raw = u8.subarray(entry.start, entry.start + entry.csize);
        if (entry.method === 0) return Promise.resolve(utf8(raw));
        if (entry.method !== 8) return Promise.reject(new Error('不支持的 .xlsx 压缩方式'));
        var inflated;
        if (inflate) inflated = inflate(raw);
        else if (typeof DecompressionStream !== 'undefined') {
          inflated = new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
        } else return Promise.reject(new Error('当前浏览器不支持解压 .xlsx，请另存为 .docx 或直接粘贴文字'));
        return Promise.resolve(inflated).then(function (out) {
          return utf8(out instanceof Uint8Array ? out : new Uint8Array(out));
        });
      }
      return entryText(sharedEntry).then(function (sharedXml) {
        var shared = [], re = /<si\b[^>]*>([\s\S]*?)<\/si>/g, m;
        while ((m = re.exec(sharedXml))) shared.push(stripTags(m[1]));
        return Promise.all(sheets.map(entryText)).then(function (xmls) {
          var rows = [];
          xmls.forEach(function (xml) { rows = rows.concat(sheetRows(xml, shared)); });
          var text = rows.join('\n').trim();
          if (!text) throw new Error('表格里没有可读取的文字');
          return text;
        });
      });
    });
  }

  /* ---------------- 文本 → 报价参数 ---------------- */

  function parseCpuMem(text) {
    var m = String(text).match(/(\d{1,3})\s*(?:核|vCPU|vcpu|CPU|C)\s*(?:[、,，/／|｜]\s*|\s*)(?:内存\s*)?(\d{1,4})\s*(?:GiB|GB|G)\b/i);
    if (!m) return null;
    return Number(m[1]) + '核' + Number(m[2]) + 'GB';
  }

  /* 表格里一行常常同时有配置和数量（「4 vCPU、8 GiB … 3 台」），
   * 优先取这种行，避免误取前面的「1 个集群」；取不到再退回全文第一个数量。 */
  function pickQuantity(text) {
    var lines = text.split('\n'), hit = null;
    for (var i = 0; i < lines.length; i++) {
      if (!parseCpuMem(lines[i])) continue;
      var m = lines[i].match(/(\d{1,4})\s*(?:台|节点|实例|个)/);
      if (m) { hit = { qty: Math.max(1, Number(m[1])), line: lines[i] }; break; }
    }
    if (hit) return hit;
    var g = text.match(/(\d{1,4})\s*(?:台|节点|实例|个)/) || text.match(/(?:数量|台数)[：:\s]*(\d{1,4})/);
    return { qty: g ? Math.max(1, Number(g[1])) : 1, line: '' };
  }

  /* 表格型采购单：算一下有多少行带数量，用来提示「本单只取了一行」 */
  function countFormRows(text) {
    if (text.indexOf('\t') < 0) return 0;
    return text.split('\n').filter(function (line) {
      return line.indexOf('\t') >= 0 && /(\d{1,4}\s*(台|套|个|块|集群|节点|实例)|GB\s*\/\s*(月|日))/.test(line);
    }).length;
  }

  /* env: { data, terms, clamp, fmtMoney, fmtPct } */
  function parseRequirement(text, ai, env) {
    ai = ai || {};
    env = env || {};
    var data = env.data;
    if (!data) throw new Error('报价知识库机型价还没加载，请刷新页面');
    var CVM_TERMS = env.terms || { month: { label: '包月', idx: 7 }, year: { label: '包年', idx: 8 }, y3: { label: '3 年', idx: 9 }, y5: { label: '5 年', idx: 10 } };
    var clamp = env.clamp || function (v, a, b) { return Math.min(b, Math.max(a, v)); };
    var fmtMoney = env.fmtMoney || function (v) { return '¥' + (Number(v) || 0); };
    var fmtPct = env.fmtPct || function (v, d) { return (Number(v) * 100).toFixed(d == null ? 1 : d) + '%'; };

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

    var qtyHit = pickQuantity(t);
    var qty = qtyHit.qty;
    if (ai.qty) qty = Math.max(1, Math.min(10000, Number(ai.qty)));

    var term = 'year';
    if (/(5\s*年|五年)/.test(t)) term = 'y5';
    else if (/(3\s*年|三年)/.test(t)) term = 'y3';
    else if (/(包月|月付|按月|每月)/.test(t)) term = 'month';
    else if (/(包年|年付|按年|一年|1\s*年|12\s*个月)/.test(t)) term = 'year';
    if (CVM_TERMS[ai.term] && !/(5\s*年|五年|3\s*年|三年|包月|月付|按月|每月|包年|年付|按年|一年|1\s*年|12\s*个月)/.test(t)) term = ai.term;

    var budget = 0;
    var bm = t.match(/预算[^\d]{0,8}([0-9]+(?:\.[0-9]+)?)\s*(万|w|元)/i);
    if (bm) budget = Number(bm[1]) * (/万|w/i.test(bm[2]) ? 10000 : 1);
    if (ai.budgetYuan) budget = Math.max(0, Number(ai.budgetYuan));
    // 询价单里「部署…」是在描述客户的系统，不是我们要交付的人力；
    // 表格型只按资源报价，交付成本留给报价人自己填。
    var isSheet = t.indexOf('\t') >= 0;
    var delivery = (!isSheet && /(迁移|实施|驻场|部署|割接)/.test(t) || ai.delivery === true) ? 3000 : 0;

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

    var who = customer || '未识别客户';
    // 表格型采购单：标出取自哪一行
    var rowLabel = '';
    if (qtyHit.line && qtyHit.line.indexOf('\t') >= 0) {
      var lb = String(qtyHit.line.split('\t')[0] || '').trim();
      if (lb && lb.length <= 24) rowLabel = lb;
    }
    var formRows = countFormRows(t);

    var product, list, cost, ref, summary, unit, purchase = 0.85;
    if (spec) {
      region = regionForSpec;
      unit = Number(spec[CVM_TERMS[term].idx]) || 0;
      if (!(unit > 0)) throw new Error('该机型在「' + CVM_TERMS[term].label + '」周期没有价格，请换个周期');
      list = Math.round(unit * qty);
      cost = Math.round(list * purchase);
      product = '腾讯云 CVM ' + spec[1] + ' · ' + spec[2] + ' · ' + region.name + ' · ' + CVM_TERMS[term].label + ' · ' + qty + ' 台';
      ref = { spec: spec[1], cpu: spec[2], region: region.name, zone: region.zone || '', term: CVM_TERMS[term].label, unit: unit, qty: qty, purchase: purchase, capturedAt: data.capturedAt, unitLabel: '台' };
      summary = [who].concat(rowLabel ? [rowLabel + ' 行'] : [], [spec[1] + ' ' + spec[2], region.name, CVM_TERMS[term].label + ' × ' + qty + ' 台']).join(' · ');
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
      summary = who + ' · WorkBuddy ' + plan.name + ' · ' + qty + ' 坐席';
    }
    if (formRows >= 3 && spec) summary += ' · 采购单共 ' + formRows + ' 行，其余行请分别生成报价单';

    var discount = budget > 0 && list > 0 ? clamp(budget / list, 0.4, 1) : 1;
    if (budget > 0) summary += ' · 识别预算 ' + fmtMoney(budget) + ' · 建议折扣 ' + fmtPct(discount, 1);
    return { customer: customer, product: product, qty: qty, list: list, cost: cost, delivery: delivery, discount: discount, ref: ref, summary: summary };
  }

  return {
    readXlsxText: readXlsxText,
    parseCpuMem: parseCpuMem,
    pickQuantity: pickQuantity,
    countFormRows: countFormRows,
    parseRequirement: parseRequirement
  };
});
