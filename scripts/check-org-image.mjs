#!/usr/bin/env node
// Checks that /api/org-image serves org logos and nothing else. Run it against a local
// `npm run dev` (Vercel previews can't reach Corteza).
//
// Usage: node scripts/check-org-image.mjs [itemId] [baseUrl]
//   itemId  a proposal with at least one picture (e.g. IM-12's record ID); its first
//           picture must NOT be served as an org logo. Skipped if left out.
//   baseUrl defaults to http://localhost:3000
//
// Checks: a listed org's logo is served as an image; that org's page logo URL (with
// ?org=) is served; a proposal picture, a made-up ID and a non-number all get 404.

const GATEWAY = 'https://app.democracydistributed.com/api/gateway';
const itemId = process.argv[2];
const base = (process.argv[3] || 'http://localhost:3000').replace(/\/$/, '');

let failed = 0;
function report(ok, label, detail) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
}

async function status(path) {
  const res = await fetch(base + path);
  await res.arrayBuffer().catch(() => null);
  return { code: res.status, type: res.headers.get('content-type') || '' };
}

async function expectImage(label, path) {
  const r = await status(path);
  report(r.code === 200 && r.type.startsWith('image/'), label, `${r.code} ${r.type}`);
}

async function expect404(label, path) {
  const r = await status(path);
  report(r.code === 404, label, String(r.code));
}

const orgsRaw = await (await fetch(`${GATEWAY}/orgs`)).json();
const orgs = Array.isArray(orgsRaw) ? orgsRaw : orgsRaw.orgs || [];
const withLogo = orgs.find((o) => o.coverPhoto);
if (!withLogo) {
  report(false, 'an org in /orgs has a logo', 'none found');
} else {
  const orgId = withLogo.orgId || withLogo.id;
  await expectImage(`listed logo is served (${withLogo.name})`, `/api/org-image/${withLogo.coverPhoto}`);
  if (orgId) await expectImage('org page logo URL is served', `/api/org-image/${withLogo.coverPhoto}?org=${encodeURIComponent(orgId)}`);
}

if (itemId) {
  const item = await (await fetch(`${GATEWAY}/item?itemId=${encodeURIComponent(itemId)}`)).json();
  const pic = (typeof item === 'string' ? JSON.parse(item) : item)?.attachments?.[0];
  if (pic) await expect404('proposal picture is not served as a logo', `/api/org-image/${pic}`);
  else report(false, 'proposal has a picture to test with', `item ${itemId} has none`);
  if (pic && withLogo) {
    const orgId = withLogo.orgId || withLogo.id;
    await expect404('proposal picture with ?org= is not served', `/api/org-image/${pic}?org=${encodeURIComponent(orgId)}`);
  }
} else {
  console.log('SKIP  proposal picture check (pass an itemId to run it)');
}

await expect404('made-up ID gets 404', '/api/org-image/123456789012345678');
await expect404('non-number gets 404', '/api/org-image/not-an-id');

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
