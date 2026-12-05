#!/usr/bin/env node
/** CloudDesk bridge smoke test: node bridge/smoke.mjs */
const BASE = process.env.BRIDGE_URL || 'http://127.0.0.1:4318';
async function call(path, opts) {
  const r = await fetch(BASE + path, opts);
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, body: d };
}
const out = [];
try {
  const h = await call('/health');
  out.push({ step: 'health', status: h.status, ok: h.body && h.body.ok, llm: !!(h.body && h.body.llm && h.body.llm.configured) });
  const root = await call('/');
  out.push({ step: 'endpoints', status: root.status, list: root.body && root.body.endpoints });
  const quote = await call('/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  out.push({ step: 'quote-validation', status: quote.status, code: quote.body && quote.body.code });
  for (const gone of ['/topics', '/publish', '/login', '/generate']) {
    const r = await call(gone, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    out.push({ step: 'removed ' + gone, status: r.status });
  }
  console.log(JSON.stringify(out, null, 2));
  const ok = out.every((x) => (x.step === 'health' ? x.ok : x.step === 'quote-validation' ? x.status === 422 && x.code === 'MISSING_TEXT' : x.step.startsWith('removed') ? x.status === 404 : true));
  if (!ok) process.exit(1);
} catch (e) {
  console.error('SMOKE FAILED:', e.message);
  process.exit(1);
}
