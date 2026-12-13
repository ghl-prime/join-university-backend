/**
 * One-off collector: reads every URL in the live site's sitemaps and saves its SEO (title, description, robots,
 * canonical, Open Graph, Twitter, JSON-LD) to seed/seo-live/seo-live.json, and downloads every image those tags
 * point at into seed/seo-live/images/. Polite: 3 requests at a time with a short pause. Re-run is safe.
 *   node scripts/seo-live-collect.mjs [--limit N]
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://joinuniversity.org.uk';
const UA = 'Mozilla/5.0 (compatible; JU-SEO-migration/1.0)';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'seo-live');
const IMG = path.join(OUT, 'images');
const limitArg = process.argv.indexOf('--limit');
const LIMIT = limitArg > -1 ? Number(process.argv[limitArg + 1]) : Infinity;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, binary = false) {
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (res.status === 429 || res.status >= 500) { await sleep(2000 * (i + 1)); continue; }
      if (!res.ok) return { status: res.status, body: null, finalUrl: res.url };
      return { status: res.status, body: binary ? Buffer.from(await res.arrayBuffer()) : await res.text(), finalUrl: res.url, type: res.headers.get('content-type') };
    } catch { await sleep(1500 * (i + 1)); }
  }
  return { status: 0, body: null };
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;/g, '–').replace(/&#8212;/g, '—').replace(/&#8217;/g, '’').replace(/&#8216;/g, '‘').replace(/&#038;/g, '&').replace(/&hellip;/g, '…').replace(/&nbsp;/g, ' ');

function parse(html) {
  const head = html.slice(0, html.indexOf('</head>') > 0 ? html.indexOf('</head>') : html.length);
  const metas = {};
  for (const m of head.matchAll(/<meta\s+([^>]*?)\/?>/gi)) {
    const a = Object.fromEntries([...m[1].matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map((x) => [x[1].toLowerCase(), decode(x[2])]));
    const key = a.property || a.name;
    if (key && a.content !== undefined) (metas[key] ??= []).push(a.content);
  }
  const one = (k) => metas[k]?.[0];
  const og = {}; const tw = {}; const article = {};
  for (const [k, v] of Object.entries(metas)) {
    if (k.startsWith('og:')) og[k.slice(3)] = v.length > 1 ? v : v[0];
    else if (k.startsWith('twitter:')) tw[k.slice(8)] = v[0];
    else if (k.startsWith('article:')) article[k.slice(8)] = v[0];
  }
  const jsonLd = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { jsonLd.push(JSON.parse(m[1])); } catch { /* skip malformed block */ }
  }
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, '').trim();
  return {
    title: decode(head.match(/<title>([^<]*)<\/title>/i)?.[1] ?? '').trim(),
    description: one('description'),
    keywords: one('keywords'),
    robots: one('robots'),
    canonical: head.match(/<link rel="canonical" href="([^"]+)"/i)?.[1],
    og, twitter: tw, article, jsonLd, h1: h1 ? decode(h1) : undefined,
  };
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const n = i++; await fn(items[n], n); await sleep(250); }
  }));
}

const urls = [];
const index = await get(`${ORIGIN}/sitemap_index.xml`);
for (const sm of [...index.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])) {
  const x = await get(sm);
  for (const m of x.body.matchAll(/<loc>([^<]+)<\/loc>/g)) urls.push(m[1]);
}
const targets = [...new Set(urls)].slice(0, LIMIT);
console.log(`${targets.length} URLs in sitemaps`);

const pages = [];
await pool(targets, 3, async (url, n) => {
  const r = await get(url);
  if (!r.body) { pages.push({ url, error: `HTTP ${r.status}` }); return; }
  pages.push({ url, ...parse(r.body) });
  if ((n + 1) % 25 === 0) console.log(`  ${n + 1}/${targets.length}`);
});
pages.sort((a, b) => a.url.localeCompare(b.url));

// ---- images: every OG/Twitter image and every uploads image referenced in JSON-LD
const imageUrls = new Set();
const add = (u) => { if (typeof u === 'string' && /^https?:\/\/[^ ]+\.(webp|png|jpe?g|gif|svg|avif)(\?.*)?$/i.test(u)) imageUrls.add(u); };
const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (typeof x === 'string' && /^(url|contentUrl|thumbnailUrl|image)$/.test(k)) add(x); else walk(x); } };
for (const p of pages) {
  if (p.error) continue;
  add(p.og?.image); add(p.twitter?.image); walk(p.jsonLd);
}
await mkdir(IMG, { recursive: true });
const files = {};
const used = new Set();
for (const u of imageUrls) {
  const base = decodeURIComponent(path.basename(new URL(u).pathname)).replace(/[^\w.\-]+/g, '-');
  let name = base; if (used.has(name)) name = `${createHash('md5').update(u).digest('hex').slice(0, 6)}-${base}`;
  used.add(name);
  files[u] = name;
}
let ok = 0; const failed = [];
await pool([...imageUrls], 3, async (u) => {
  const dest = path.join(IMG, files[u]);
  try { await access(dest); ok++; return; } catch { /* download */ }
  const r = await get(u, true);
  if (r.body && /^image\//.test(r.type ?? '')) { await writeFile(dest, r.body); ok++; } else failed.push(u);
});
for (const u of failed) delete files[u];
console.log(`${ok}/${imageUrls.size} images saved, ${failed.length} failed`);

await mkdir(OUT, { recursive: true });
await writeFile(path.join(OUT, 'seo-live.json'), JSON.stringify({ collectedAt: new Date().toISOString(), origin: ORIGIN, images: files, pages }, null, 2) + '\n');
console.log(`pages: ${pages.length}, with errors: ${pages.filter((p) => p.error).length}, 404-titled: ${pages.filter((p) => /not found/i.test(p.title ?? '')).length}`);
