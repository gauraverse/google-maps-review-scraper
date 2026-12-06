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
import { placePage, resultsPage, sorryPage, profilePage } from './fixture.mjs';
import { execFileSync } from 'child_process';

const { chromium } = require('playwright');

const EXT = fs.realpathSync(ROOT);
const extId = crypto.createHash('sha256').update(EXT).digest('hex').slice(0, 32)
  .split('').map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const DL = path.join(TMP, 'downloads');
const PROFILE = path.join(TMP, 'profile');
fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
fs.rmSync(PROFILE, { recursive: true, force: true });

const PLACES = {
  'Sunrise+Dental': { tag: 'A', name: 'Sunrise Dental', category: 'Dentist', address: '12 Hill Rd, Bandra, Mumbai', rating: 4.6, listed: 57, loadable: 57, virtualize: true, fid: '0xaaa1:0xaaa2' },
  'Blue+Fern+Cafe': { tag: 'B', name: 'Blue Fern Cafe', category: 'Cafe', address: '4 Linking Rd, Mumbai', rating: 4.1, listed: 34, loadable: 30, fid: '0xbbb1:0xbbb2', altLayout: true },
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
    const cm = url.pathname.match(/^\/maps\/contrib\/(\d+)/);
    if (cm) return html(profilePage(cm[1]));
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
  clickGap: [5, 20], look: [100, 300], cooldownSec: [1, 2], longBreakEvery: [2, 2], longBreakSec: [1, 1], profileGapSec: [1, 1]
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
  await chrome.storage.local.set({ 'gmrv.settings': { profile: 'custom', customPace: pace, sortNewest: true, forceEnglish: true, includeStarOnly: true, format: 'extended', csvRev: 1, saveXlsx: true, saveCsv: true, profiles: 'local-guides', profileCap: 6, autoRetry: true, autoSave: true, debug: true, maxReviews: 0, coveragePct: 95, shuffle: false } });
}, TEST_PACE);
await dash.reload();
await dash.waitForSelector('#profileSeg button');

async function hookDownloads() {
  await dash.evaluate(() => {
    window.__dl = [];
    const orig = chrome.downloads.download.bind(chrome.downloads);
    chrome.downloads.download = (opts) => { window.__dl.push(opts.filename); return orig(opts); };
  });
}
// The module captured chrome.downloads.download by reference at call time, so patching works.
await hookDownloads();

const input = [
  placeUrl('Sunrise+Dental') + '!9m1!1b1',
  placeUrl('Blue+Fern+Cafe'),
  'maps.app.goo.gl/harbor123',
  'Kraft Pack Containers',
  placeUrl('Zero+Reviews+Co'),
  'https://maps.google.com/?cid=12345',
  'https://www.facebook.com/not-maps'
].join('\n');
await dash.fill('#input', input);
await dash.click('#addBtn');
console.log('add message:', await dash.textContent('#addMsg'));
check((await dash.textContent('#addMsg')).startsWith('6 added'), 'six usable lines queued, one rejected');

const t0 = Date.now();
await dash.click('#startBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent === 'Batch done', null, { timeout: 600000, polling: 1000 });
console.log('batch 1 took', Math.round((Date.now() - t0) / 1000), 's');

const q1 = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
for (const j of q1) console.log(`  #${j.no} ${j.status.padEnd(8)} ${String(j.captured).padStart(3)}/${j.listed} att=${j.attempts} sort=${j.sort} name=${j.name} notes=${j.notes} err=${j.error}`);
const by = (n) => q1.find((j) => j.no === n);
check(by(1).status === 'done' && by(1).captured === 57 && by(1).coverage === 1, 'A: virtualised list fully captured 57/57');
check(by(2).status === 'partial' && by(2).captured === 30 && by(2).attempts === 2, 'B: 30/34 flagged incomplete, retried once');
check(by(3).status === 'done' && by(3).captured === 12 && by(3).name === 'Harbor Hardware', 'C: short link resolved, 12/12');
check(by(4).status === 'failed' && by(4).code === 'ambiguous' && by(4).attempts === 1, 'D: name search with several results fails clearly, not retried');
check(by(5).status === 'done' && by(5).captured === 0, 'E: zero-review listing done with 0');
check(by(6).status === 'skipped' && /#1/.test(by(6).notes), 'F: cid link for the same place skipped as duplicate');
check(by(1).sort === 'newest', 'sorted by newest');
check(hits.some((h) => h.includes('Harbor+Hardware') && h.includes('hl=en')), 'short link re-opened with hl=en');

const dl = await dash.evaluate(() => window.__dl);
console.log('download requests:', dl);
check(dl.filter((f) => /Blue Fern.*\.xlsx$/.test(f)).length === 1, 'B workbook saved once (after retry), not twice');
check(dl.some((f) => /01 - Sunrise Dental\.xlsx$/.test(f)) && dl.some((f) => /01 - Sunrise Dental\.csv$/.test(f)), 'per-business .xlsx and .csv');
check(dl.some((f) => /_batch-summary\.xlsx$/.test(f)) && dl.some((f) => /_batch-summary\.csv$/.test(f)), 'batch summary workbook + csv');
check(!dl.some((f) => /Kraft/.test(f)), 'no file for failed ambiguous search');
check(dl.every((f) => f.startsWith('Google Reviews/')), 'all inside Google Reviews/<batch>/');
check(/known from earlier/.test(by(2).notes) && /looked up/.test(by(1).notes), 'reviewer cache reused across businesses (' + by(2).notes + ')');
check(hits.some((h) => /\/maps\/contrib\/500006\/reviews\?hl=en/.test(h)), 'profiles opened in English');

await new Promise((r) => setTimeout(r, 2000));
fs.rmSync(path.join(TMP, 'kept'), { recursive: true, force: true });
fs.mkdirSync(path.join(TMP, 'kept'), { recursive: true });
for (const f of fs.readdirSync(DL)) fs.copyFileSync(path.join(DL, f), path.join(TMP, 'kept', f));
const raws = fs.readdirSync(DL).map((f) => fs.readFileSync(path.join(DL, f)));
const csvs = raws.filter((b) => b[0] === 0xEF && b[1] === 0xBB).map((b) => parseCsv(b.toString('utf8')));
console.log('files on disk:', raws.length, '(csv:', csvs.length + ')');
const expectRow = (i, r, tag, name) => {
  const guide = i % 2 === 0;
  const want = {
    local_guide: guide ? 'yes' : '',
    reviewer_reviews: String(guide ? i + 2 : (i % 3 ? i + 1 : 1)),
    reviewer_photos: String(guide ? i * 3 : 0),
    likes: String(i % 7 === 0 ? 3 : (i % 3 === 1 ? 1 : 0)),
    edited: i % 5 === 2 ? 'yes' : '',
    owner_reply: i % 4 === 0 ? `Thanks from the owner for review ${i}.\n\nSupport Team,\n${name} Team` : '',
    owner_reply_relative: i % 4 === 0 ? (i % 8 === 0 ? 'Edited 2 years ago' : '2 years ago') : '',
    photos_count: String(i % 6 === 0 ? 2 : 0),
    author_url: 'https://www.google.com/maps/contrib/' + (500000 + i)
  };
  const bad = Object.keys(want).filter((k) => r[k] !== want[k]);
  if (i % 6 === 0 && !(r.photo_urls.split(' | ').length === 2 && r.photo_urls.split(' | ').every((u) => u.endsWith('=s1600')))) bad.push('photo_urls');
  if (r.posted.startsWith('Edited')) bad.push('posted');
  return bad.map((k) => k + '=' + JSON.stringify(r[k]) + ' want ' + JSON.stringify(want[k]));
};
for (const [tag, name, n] of [['A', 'Sunrise Dental', 57], ['B', 'Blue Fern Cafe', 30]]) {
  const rows = csvs.find((rs) => rs.length && 'google_id' in rs[0] && rs[0].business_name === name);
  check(!!rows && rows.length === n, `${tag} csv has ${n} rows`);
  if (!rows) continue;
  const errs = [];
  rows.forEach((r) => { const i = parseInt(r.google_id.slice(2), 10); expectRow(i, r, tag, name).forEach((e) => errs.push(r.google_id + ' ' + e)); });
  if (errs.length) console.log(errs.slice(0, 8).join('\n'));
  check(!errs.length, `${tag} (${tag === 'B' ? 'fallback selectors' : 'primary selectors'}): likes, owner reply + date, line breaks, edited, reviewer counts, Local Guide, photo links all exact`);
  check(rows.every((r, k) => k === 0 || r.google_id > rows[k - 1].google_id), `${tag} rows keep Google's order (newest first, no reshuffles)`);
  check(!rows.some((r) => /Thanks from the owner/.test(r.text)), `${tag} owner replies never leak into review text`);
  const longOnes = rows.filter((r) => /Lorem/.test(r.text));
  check(longOnes.every((r) => /END-\d+$/.test(r.text) && !/…/.test(r.text)), `${tag} every long review expanded in full (${longOnes.length})`);
}
const csvA = csvs.find((rs) => rs.length && 'google_id' in rs[0] && rs[0].business_name === 'Sunrise Dental');
if (csvA) {
  const lv = Object.fromEntries(csvA.filter((r) => r.reviewer_level).map((r) => [r.google_id, [r.reviewer_level, r.reviewer_points, r.reviewer_ratings]]));
  console.log('  levels:', JSON.stringify(lv));
  check(lv.RA0000 && lv.RA0000[0] === '3' && lv.RA0000[1] === '1000' && lv.RA0006[0] === '9' && lv.RA0006[1] === '1222' && lv.RA0006[2] === '30',
    'Local Guide level, points, ratings read from profile header (not the 9,999/Level 99 noise below)');
  check(Object.keys(lv).length === 4 && !lv.RA0004 && !lv.RA0010 && !lv.RA0012, 'cap of 6 respected (newest six Local Guides); unreadable + private profiles left blank');
  check(csvA[0].date_approx.length === 10 && csvA[56].date_approx.length === 4, 'approx dates follow granularity');
  check(Object.keys(csvA[0]).slice(0, 6).join() === 'author,rating,relative,text,avatar,google_id', 'plugin columns first');
}
const summary = csvs.find((rows) => rows.length && 'coverage_pct' in rows[0]);
check(!!summary && summary.length === 6, 'summary csv has 6 rows');
const py = execFileSync('python3', [path.join(HERE, 'check_xlsx.py'), path.join(TMP, 'kept')], { encoding: 'utf8' });
console.log(py.trim());
check(/XLSX OK/.test(py), 'workbooks open in openpyxl with expected sheets, links and values');

/* ---------------- run 2: stop mid-scrape, continue, then a block ---------------- */
await hookDownloads();
await dash.fill('#input', placeUrl('Big+Place'));
await dash.click('#addBtn');
await dash.click('#startBtn');
await dash.waitForFunction(() => {
  const r = [...document.querySelectorAll('#queueBody tr')].find((tr) => /Big Place/.test(tr.textContent));
  return r && /Running/.test(r.textContent) && parseInt(r.querySelector('.num').textContent, 10) >= 40;
}, null, { timeout: 120000, polling: 300 });
await dash.click('#stopBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent !== 'Stopping…' && document.getElementById('pill').textContent !== 'Running', null, { timeout: 60000 });
let q2 = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
let big = q2.find((j) => j.name === 'Big Place');
console.log('  after stop:', big.status, big.captured);
check(big.status === 'stopped' && big.captured >= 40 && big.captured < 160, 'stop keeps partial rows and marks stopped');
check((await dash.textContent('#startBtn')) === 'Continue batch', 'Start button offers to continue');
await dash.click('#startBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent === 'Batch done', null, { timeout: 300000, polling: 1000 });
q2 = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
big = q2.find((j) => j.name === 'Big Place');
check(big.status === 'done' && big.captured === 160, 'continued run merges to 160/160');

await dash.fill('#input', 'https://www.google.com/maps/place/Blocked+Place/data=!1s0x999:0x998');
await dash.click('#addBtn');
await dash.click('#startBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent === 'Needs you', null, { timeout: 60000 });
check(/unusual traffic/.test(await dash.textContent('#banners')), 'captcha page pauses batch with banner');
q2 = await dash.evaluate(() => chrome.storage.local.get('gmrv.queue').then((g) => g['gmrv.queue']));
const blocked = q2.find((j) => /Blocked/.test(j.input));
check(blocked.status === 'queued' && blocked.attempts === 0, 'blocked business goes back in the queue, attempt not counted');
await dash.click('#stopBtn');
await dash.waitForFunction(() => document.getElementById('pill').textContent !== 'Stopping…', null, { timeout: 30000 });

await dash.screenshot({ path: path.join(TMP, 'dashboard.png'), fullPage: true });
await ctx.close();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exit(failures ? 1 : 0);
