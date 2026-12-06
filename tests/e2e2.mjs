import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import os from 'os';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const TMP = path.join(os.tmpdir(), 'gmrv-tests');
// Playwright from this folder's node_modules, or from PLAYWRIGHT_DIR if set.
const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, 'x.js') : import.meta.url);
import { placePage, resultsPage, sorryPage } from './fixture.mjs';

const { chromium } = require('playwright');

const EXT = fs.realpathSync(ROOT);
const extId = crypto.createHash('sha256').update(EXT).digest('hex').slice(0, 32)
  .split('').map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const DL = path.join(TMP, 'downloads2');
const PROFILE = path.join(TMP, 'profile2');
fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
fs.rmSync(PROFILE, { recursive: true, force: true });

const PLACES = {
  'Sunrise+Dental': { tag: 'A', name: 'Sunrise Dental', category: 'Dentist', address: '12 Hill Rd, Bandra, Mumbai', rating: 4.6, listed: 57, loadable: 57, virtualize: true, fid: '0xaaa1:0xaaa2' },
  'Blue+Fern+Cafe': { tag: 'B', name: 'Blue Fern Cafe', category: 'Cafe', address: '4 Linking Rd, Mumbai', rating: 4.1, listed: 34, loadable: 30, fid: '0xbbb1:0xbbb2' },
  'Harbor+Hardware': { tag: 'C', name: 'Harbor Hardware', category: 'Hardware store', address: 'Dock St, Mumbai', rating: 3.9, listed: 12, loadable: 12, fid: '0xccc1:0xccc2' },
  'Zero+Reviews+Co': { tag: 'E', name: 'Zero Reviews Co', category: 'Office', address: 'Nowhere', rating: 0, listed: 0, loadable: 0, fid: '0xeee1:0xeee2' },
  'Big+Place': { tag: 'H', name: 'Big Place', category: 'Mall', address: 'Main Rd', rating: 4.3, listed: 160, loadable: 160, fid: '0xfff1:0xfff2', latency: 250 }
};
const placeUrl = (slug) => `https://www.google.com/maps/place/${slug}/@19.07,72.87,17z/data=!4m6!3m5!1s${PLACES[slug].fid}!8m2!3d19!4d72`;

const hits = [];
async function router(route) {
  const url = new URL(route.request().url());
  if (!/^https?:$/.test(url.protocol)) return route.continue();
  hits.push(url.href);
  const html = (body) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  const redirect = (loc) => route.fulfill({ status: 302, headers: { location: loc }, body: '' });
  if (url.hostname.endsWith('googleusercontent.com')) return route.abort();
  if (url.hostname === 'maps.app.goo.gl') return redirect(placeUrl('Harbor+Hardware') + '?entry=tts');
  if (url.hostname === 'www.google.com') {
    if (url.pathname.startsWith('/sorry')) return html(sorryPage);
    const m = url.pathname.match(/^\/maps\/place\/([^/]+)/);
    if (m && m[1] === 'Blocked+Place') return redirect('https://www.google.com/sorry/index?continue=' + encodeURIComponent(url.href));
    if (m && PLACES[m[1]]) return html(placePage(PLACES[m[1]]));
    if (url.pathname.startsWith('/maps/search/')) return html(resultsPage(decodeURIComponent(url.pathname.split('/')[3])));
    if (url.pathname === '/maps' && url.searchParams.get('cid')) return redirect(placeUrl('Sunrise+Dental'));
  }
  return route.fulfill({ status: 404, body: 'not found' });
}

const TEST_PACE = {
  notches: [8, 12], dwellMedian: 40, dwellSigma: 0.3, readPauseProb: 0.05, readPause: [100, 200],
  backScrollProb: 0.1, breakEvery: [40, 60], microBreak: [300, 600], stallLimit: 4, stallWait: 400,
  clickGap: [5, 20], look: [100, 300], cooldownSec: [1, 2], longBreakEvery: [2, 2], longBreakSec: [1, 1]
};

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

let failures = 0;
const check = (cond, msg) => { console.log((cond ? '  ok   ' : '  FAIL ') + msg); if (!cond) failures++; };

const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: false,
  acceptDownloads: true,
  downloadsPath: DL,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run'],
  viewport: { width: 1300, height: 900 }
});
await ctx.route('**/*', router);
ctx.on('page', (p) => p.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) console.log('   [console]', p.url().slice(0, 50), m.text()); }));
ctx.on('page', (p) => p.on('pageerror', (e) => console.log('   [pageerror]', p.url().slice(0, 50), e.message)));


const dash = await ctx.newPage();
await dash.goto(`chrome-extension://${extId}/dashboard.html`);
await dash.evaluate(async (pace) => {
  await chrome.storage.local.set({ 'gmrv.settings': { profile: 'custom', customPace: pace, sortNewest: false, forceEnglish: true, includeStarOnly: false, format: 'plugin', saveXlsx: false, saveCsv: true, profiles: 'off', autoRetry: true, autoSave: true, debug: true, maxReviews: 0, coveragePct: 95, shuffle: false } });
}, TEST_PACE);
await dash.reload();
await dash.waitForSelector('#profileSeg button');

// 1. Popup flow: open the popup page on a Maps tab and press "Scrape this listing now"
const maps = await ctx.newPage();
await maps.goto(placeUrl('Big+Place'));
await maps.bringToFront();
const popup = await ctx.newPage();
// The popup reads the *active* tab of its window; emulate by opening it in the Maps window via chrome.tabs query override is not possible,
// so hand over the same way the popup does.
await popup.goto(`chrome-extension://${extId}/popup.html`);
await popup.evaluate(async (url) => {
  const got = await chrome.storage.local.get('gmrv.inbox');
  await chrome.storage.local.set({ 'gmrv.inbox': (got['gmrv.inbox'] || []).concat([url]), 'gmrv.autostart': true });
}, placeUrl('Big+Place'));
await popup.close();
await dash.waitForFunction(() => /Running|Cool-down/.test(document.getElementById('pill').textContent), null, { timeout: 20000 });
check(true, 'inbox hand-over adds the listing and auto-starts');

// 2. Pause mid-scrape: the count must stop moving, then resume to finish
await dash.waitForFunction(() => parseInt(document.getElementById('statRev').textContent.replace(/,/g,''), 10) >= 30, null, { timeout: 120000, polling: 300 });
await dash.click('#pauseBtn');
await new Promise((r) => setTimeout(r, 1500));
const a = await dash.textContent('#statRev');
await new Promise((r) => setTimeout(r, 6000));
const b = await dash.textContent('#statRev');
check(a === b && (await dash.textContent('#pill')) === 'Paused', 'pause freezes scraping (' + a + ' → ' + b + ')');
await dash.click('#pauseBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent === 'Batch done', null, { timeout: 300000, polling: 1000 });
let q = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
check(q[0].status === 'done' && q[0].captured === 160, 'resumed run completes 160/160');

// 3. Plugin format, star-only excluded, max reviews
await dash.evaluate(() => { window.__dl = []; const o = chrome.downloads.download.bind(chrome.downloads); chrome.downloads.download = (x) => { window.__dl.push(x.filename); return o(x); }; });
await dash.selectOption('[data-setting="maxReviews"]', []).catch(() => {});
await dash.fill('[data-setting="maxReviews"]', '25');
await dash.dispatchEvent('[data-setting="maxReviews"]', 'change');
await dash.fill('#input', placeUrl('Sunrise+Dental'));
await dash.click('#addBtn');
await dash.click('#startBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent === 'Batch done', null, { timeout: 300000, polling: 1000 });
q = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
const s = q.find((j) => j.name === 'Sunrise Dental');
console.log('  max-25 job:', s.status, s.captured, s.coverage, s.notes);
check(s.status === 'done' && s.captured >= 25 && s.captured < 57, 'max reviews stops early and counts as complete');
await new Promise((r) => setTimeout(r, 1500));
const files = fs.readdirSync(DL).map((f) => fs.readFileSync(path.join(DL, f))).filter((b) => b[0] === 0xEF).map((b) => b.toString('utf8'));
const csv = files.map(parseCsv).find((rows) => rows.length && rows[0].google_id && rows[0].google_id.startsWith('RA'));
check(!!csv && Object.keys(csv[0]).join() === 'author,rating,relative,text,avatar,google_id', 'plugin format = exactly the 6 v1 columns');
check(!!csv && csv.length === 25 && csv.every((r) => r.text), 'max 25 rows, star-only excluded');
await dash.screenshot({ path: path.join(TMP, 'dashboard2.png'), fullPage: true });
await ctx.close();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(failures ? 1 : 0);
