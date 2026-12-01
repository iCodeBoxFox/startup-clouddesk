#!/usr/bin/env node
/** CloudDesk bridge smoke test: node bridge/smoke.mjs [--publish] */
const BASE = process.env.BRIDGE_URL || 'http://127.0.0.1:4318';
const doPublish = process.argv.includes('--publish');
async function j(path, opts) {
  const r = await fetch(BASE + path, opts);
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch { d = t; }
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status + ' ' + JSON.stringify(d).slice(0, 300));
  return d;
}
const out = [];
try {
  const h = await j('/health');
  out.push({ step: 'health', ok: h.ok, llm: h.llm.configured, chrome: h.publish.chrome, mode: h.publish.mode });
  const t = await j('/topics?q=' + encodeURIComponent('腾讯云 代理商 续费') + '&limit=5');
  out.push({ step: 'topics', ok: t.ok, items: t.items.length, matched: t.matchedCount, industry: t.industryCount, first: t.items[0] && t.items[0].title });
  if (doPublish) {
    const p = await j('/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'mock', title: 'CloudDesk 自测标题', body: '这是 smoke.mjs 填入的正文。', tags: ['自测'] })
    });
    out.push({ step: 'publish-mock', ok: p.ok, filled: p.filled, verified: !!(p.verified && p.verified.okT && p.verified.okB), outbox: p.outbox });
  }
  console.log(JSON.stringify(out, null, 2));
  if (out.some((x) => !x.ok)) process.exit(1);
} catch (e) {
  console.error('SMOKE FAILED:', e.message);
  process.exit(1);
}
