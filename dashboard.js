/* ============================================================
   Batch dashboard — the orchestrator.

   Lives in an extension tab (not the service worker) so long batches
   are not cut off by Chrome's 30-second worker shutdown. It:
     • keeps the queue and settings in chrome.storage.local
     • opens one worker window and sends it to each listing in turn
     • injects worker.js and streams rows back as they are read
     • waits a randomised cool-down between listings, and a longer
       break every few listings
     • stops the whole batch the moment Google shows its
       "unusual traffic" page, and waits for you
     • saves one CSV per business, plus a batch summary
   ============================================================ */

import {
  parseInput, withEnglish, hasEnglish, isMapsUrl, isSorryUrl, isConsentUrl,
  isGoogleHost, isPermittedHost, toPermittedHost, featureIdFrom, cidFromFeatureId
} from './lib/urls.js';
import { PROFILES, paceFor, randInt, randTri, roughReviewsPerMinute } from './lib/pace.js';
import { SUMMARY_COLS, toCsv, safeName, csvRows, colsFor } from './lib/csv.js';
import { enrichRows, stats } from './lib/rows.js';
import { businessWorkbook, batchWorkbook } from './lib/report.js';
import { XLSX_MIME } from './lib/xlsx.js';
import { paintSignature, KEY as LIFETIME_KEY } from './lib/signature.js';

const VERSION = chrome.runtime.getManifest().version;

const K = {
  queue: 'gmrv.queue',
  settings: 'gmrv.settings',
  batch: 'gmrv.batch',
  inbox: 'gmrv.inbox',
  autostart: 'gmrv.autostart',
  worker: 'gmrv.worker',
  reviewers: 'gmrv.reviewers',
  rows: (id) => 'gmrv.rows.' + id,
  debug: (id) => 'gmrv.debug.' + id
};

const DEFAULTS = {
  profile: 'balanced',
  customPace: null,
  sortNewest: true,
  forceEnglish: true,
  includeStarOnly: true,
  shuffle: false,
  autoRetry: true,
  autoSave: true,
  debug: true,
  format: 'classic',           // CSV columns: classic (v2.0 layout) | extended | plugin
  saveXlsx: true,
  saveCsv: true,
  profiles: 'local-guides',    // off | local-guides | all
  profileCap: 30,
  maxReviews: 0,
  coveragePct: 95
};

const WATCHDOG_MS = 150000;
const STOPPED = { stopped: true };

let settings = Object.assign({}, DEFAULTS);
let queue = [];
let batch = null;
const rowsCache = new Map();      // jobId -> Map(key -> row)

const R = {
  state: 'idle',                  // idle | running | paused | blocked | stopping
  current: null,                  // { job, token, lastBeat, resolve, duplicateOf }
  worker: { windowId: null, tabId: null },
  wait: null,                     // { kind, until, total, frozenLeft }
  skipWait: false,
  stopRequested: false,
  waiters: [],
  hidden: false,
  suspicious: 0,
  blockedReason: '',
  blockedKind: '',
  sessionStart: 0,
  log: []
};

/* ============================================================
   helpers
   ============================================================ */

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const pad = (n, w) => String(n).padStart(w || 2, '0');
const esc = (s) => String(s === undefined || s === null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return h + 'h ' + pad(m) + 'm';
  if (m) return m + 'm ' + pad(s) + 's';
  return s + 's';
}

function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : (Date.now() + '-' + Math.random())).replace(/-/g, '').slice(0, 16);
}

function log(text, level) {
  const t = new Date();
  R.log.unshift({ t: pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds()), text, level: level || '' });
  if (R.log.length > 300) R.log.length = 300;
  renderLog();
}

/* ============================================================
   storage
   ============================================================ */

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    chrome.storage.local.set({ [K.queue]: queue, [K.settings]: settings, [K.batch]: batch }).catch(() => {});
  }, 250);
}

async function saveNow() {
  clearTimeout(saveTimer);
  await chrome.storage.local.set({ [K.queue]: queue, [K.settings]: settings, [K.batch]: batch });
}

async function rowsFor(jobId) {
  if (rowsCache.has(jobId)) return rowsCache.get(jobId);
  const got = await chrome.storage.local.get(K.rows(jobId));
  const map = new Map();
  (got[K.rows(jobId)] || []).forEach((r) => map.set(r._key, r));
  rowsCache.set(jobId, map);
  return map;
}

const rowSaveTimers = new Map();
function saveRowsSoon(jobId) {
  if (rowSaveTimers.has(jobId)) return;
  rowSaveTimers.set(jobId, setTimeout(() => {
    rowSaveTimers.delete(jobId);
    saveRows(jobId);
  }, 5000));
}

async function saveRows(jobId) {
  const map = rowsCache.get(jobId);
  if (!map) return;
  await chrome.storage.local.set({ [K.rows(jobId)]: Array.from(map.values()) }).catch((e) => {
    log('Could not store rows for a business: ' + e.message, 'bad');
  });
}

async function dropRows(jobId) {
  rowsCache.delete(jobId);
  await chrome.storage.local.remove([K.rows(jobId), K.debug(jobId)]);
}

/* Same merge rule as the page worker: longest text wins, blanks get filled. */
function mergeRows(map, rows) {
  for (const r of rows) {
    const key = r._key;
    const prev = map.get(key);
    if (!prev) { map.set(key, r); continue; }
    const next = Object.assign({}, prev);
    if ((r.text || '').length > (prev.text || '').length) next.text = r.text;
    if ((r.owner_reply || '').length > (prev.owner_reply || '').length) next.owner_reply = r.owner_reply;
    if ((r.photos || []).length > (prev.photos || []).length) { next.photos = r.photos; next.photos_count = r.photos.length; }
    if (typeof r.likes === 'number' && r.likes > (Number(prev.likes) || 0)) next.likes = r.likes;
    const blank = (v) => v === '' || v === null || v === undefined || v === false || v === 0 ||
      (Array.isArray(v) && !v.length);
    for (const f of Object.keys(r)) {
      if (blank(next[f]) && !blank(r[f])) next[f] = r[f];
    }
    map.set(key, next);
  }
}

/* ============================================================
   queue
   ============================================================ */

function newJob(item) {
  const maxNo = queue.reduce((m, j) => Math.max(m, j.no || 0), 0);
  const fid = featureIdFrom(item.url);
  return {
    id: uid(),
    no: maxNo + 1,
    input: item.input,
    url: item.url,
    kind: item.kind,
    label: item.label || '',
    status: 'queued',
    attempts: 0,
    name: '', category: '', address: '', rating: '',
    listed: null, captured: 0, withText: 0, starOnly: 0, coverage: null,
    sort: '', file: '', placeUrl: '', featureId: fid, cid: cidFromFeatureId(fid),
    startedAt: '', finishedAt: '', durationSec: 0,
    notes: '', error: '', code: '', hasDebug: false, savedAttempt: 0,
    phase: '', phaseNote: ''
  };
}

function addFromText(text) {
  const items = parseInput(text);
  const bad = items.filter((i) => i.error);
  let added = 0;
  let dupes = 0;
  for (const it of items) {
    if (it.error) continue;
    const fid = featureIdFrom(it.url);
    const exists = queue.some((j) => j.url === it.url || (fid && j.featureId === fid));
    if (exists) { dupes++; continue; }
    queue.push(newJob(it));
    added++;
  }
  save();
  render();
  return { added, dupes, bad };
}

/* ============================================================
   state & control
   ============================================================ */

function setState(s) {
  R.state = s;
  render();
}

function release() {
  const w = R.waiters;
  R.waiters = [];
  w.forEach((fn) => fn());
}

// Every step of the loop passes through here: holds while paused/blocked,
// throws when a stop has been asked for.
async function gate() {
  while (R.state === 'paused' || R.state === 'blocked') {
    await new Promise((res) => R.waiters.push(res));
  }
  if (R.stopRequested) throw STOPPED;
}

function tellWorker(cmd) {
  const cur = R.current;
  if (!cur || !R.worker.tabId) return;
  chrome.tabs.sendMessage(R.worker.tabId, { channel: 'gmrv-ctl', cmd, token: cur.token }).catch(() => {});
}

function pause() {
  if (R.state !== 'running') return;
  setState('paused');
  tellWorker('pause');
  log('Paused');
}

function resume() {
  if (R.state !== 'paused' && R.state !== 'blocked') return;
  if (R.state === 'blocked') {
    batch.cooldownMult = 2;
    log('Resumed after a block — cool-downs doubled for a while', 'warn');
  } else {
    log('Resumed');
  }
  R.blockedReason = '';
  R.blockedKind = '';
  setState('running');
  tellWorker('resume');
  release();
}

function stop() {
  if (R.state === 'idle') return;
  R.stopRequested = true;
  setState('stopping');
  tellWorker('stop');
  release();
  log('Stopping — the current business keeps what it has read so far');
}

function block(kind, reason) {
  R.blockedKind = kind;
  R.blockedReason = reason;
  setState('blocked');
  tellWorker('pause');
  log(reason, 'bad');
  try { if (R.worker.windowId) chrome.windows.update(R.worker.windowId, { focused: true, state: 'normal' }); } catch (e) {}
}

/* ============================================================
   the worker window
   ============================================================ */

async function ensureWorker() {
  if (R.worker.tabId) {
    try {
      const t = await chrome.tabs.get(R.worker.tabId);
      if (t) return t.id;
    } catch (e) { /* closed */ }
  }
  const win = await chrome.windows.create({ url: 'about:blank', focused: true, width: 1180, height: 900, type: 'normal' });
  R.worker = { windowId: win.id, tabId: win.tabs[0].id };
  chrome.storage.session && chrome.storage.session.set({ [K.worker]: R.worker }).catch(() => {});
  try { await chrome.tabs.update(R.worker.tabId, { autoDiscardable: false }); } catch (e) {}
  log('Opened the worker window. Keep it visible while the batch runs.');
  return R.worker.tabId;
}

/* Opens a URL in the worker tab and resolves once the new page has finished
   loading — or as soon as it turns out to be Google's block or consent page. */
function navigate(tabId, url) {
  return new Promise((resolve) => {
    let done = false;
    let sawLoading = false;
    const timer = setTimeout(() => finish({ kind: 'timeout' }), 60000);

    function finish(r) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve(r);
    }
    function onUpd(id, info, tab) {
      if (id !== tabId) return;
      const u = info.url || (tab && tab.url) || '';
      if (u && isSorryUrl(u)) return finish({ kind: 'sorry', url: u });
      if (u && isConsentUrl(u)) return finish({ kind: 'consent', url: u });
      if (info.status === 'loading') sawLoading = true;
      if (info.status === 'complete' && sawLoading && u && u !== 'about:blank') finish({ kind: 'ok', url: u });
    }
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.update(tabId, { url }).catch((e) => finish({ kind: 'error', error: e.message }));
  });
}

/* ============================================================
   messages from the page worker
   ============================================================ */

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.channel !== 'gmrv-worker') return;
  const cur = R.current;
  if (!cur || msg.token !== cur.token) return;
  if (sender.tab && sender.tab.id !== R.worker.tabId) return;
  cur.lastBeat = Date.now();
  const job = cur.job;

  if (typeof msg.hidden === 'boolean' && msg.hidden !== R.hidden) {
    R.hidden = msg.hidden;
    if (R.hidden) log('The worker window is hidden — Google loads slowly there. Bring it back on screen.', 'warn');
    renderBanners();
  }

  switch (msg.type) {
    case 'progress':
      job.phase = msg.phase;
      job.phaseNote = msg.note || '';
      if (msg.phase === 'break') log('#' + job.no + ' ' + (msg.note || 'short break'));
      renderSoon();
      break;

    case 'meta':
      applyMeta(job, msg.meta);
      checkDuplicate(cur);
      renderSoon();
      break;

    case 'rows': {
      const map = rowsCache.get(job.id);
      if (map) {
        const before = map.size;
        mergeRows(map, msg.rows || []);
        if (map.size > before) bumpLifetime(map.size - before);
        job.captured = map.size;
        saveRowsSoon(job.id);
        renderSoon();
      }
      break;
    }

    case 'done':
    case 'error':
      if (cur.resolve) cur.resolve({ type: msg.type, msg });
      break;
  }
});

// The ⚡ counter in the signature: reviews captured on this computer, ever.
let lifetimePending = 0;
let lifetimeTimer = null;
function bumpLifetime(n) {
  lifetimePending += n;
  if (lifetimeTimer) return;
  lifetimeTimer = setTimeout(async () => {
    lifetimeTimer = null;
    const add = lifetimePending;
    lifetimePending = 0;
    try {
      const got = await chrome.storage.local.get(LIFETIME_KEY);
      await chrome.storage.local.set({ [LIFETIME_KEY]: (got[LIFETIME_KEY] || 0) + add });
    } catch (e) { /* cosmetic only */ }
  }, 1500);
}

function applyMeta(job, meta) {
  if (!meta) return;
  if (meta.name) job.name = meta.name;
  if (meta.category) job.category = meta.category;
  if (meta.address) job.address = meta.address;
  if (meta.rating) job.rating = meta.rating;
  if (meta.listed !== null && meta.listed !== undefined) job.listed = meta.listed;
  if (meta.url) job.placeUrl = meta.url.replace(/[?&]hl=en\b/, '').replace(/\?$/, '');
  if (meta.featureId) {
    job.featureId = meta.featureId;
    job.cid = cidFromFeatureId(meta.featureId);
  }
}

// Two different links for the same place: keep the first, skip the second.
function checkDuplicate(cur) {
  const job = cur.job;
  if (!job.featureId || cur.duplicateOf) return;
  const other = queue.find((o) => o !== job && o.featureId === job.featureId &&
    ['done', 'partial', 'running'].includes(o.status));
  if (other) {
    cur.duplicateOf = other.no;
    log('#' + job.no + ' is the same place as #' + other.no + ' — skipping it', 'warn');
    tellWorker('stop');
  }
}

/* Resolves when the worker reports done/error, or something goes wrong
   around it: block page, closed window, or silence past the watchdog. */
function waitForEnd(cur) {
  return new Promise((resolve) => {
    let settled = false;
    const tabId = R.worker.tabId;

    function finish(r) {
      if (settled) return;
      settled = true;
      clearInterval(dog);
      chrome.tabs.onUpdated.removeListener(onUpd);
      chrome.tabs.onRemoved.removeListener(onRem);
      cur.resolve = null;
      resolve(r);
    }
    cur.resolve = finish;

    async function alive() {
      try {
        const res = await chrome.tabs.sendMessage(tabId, { channel: 'gmrv-ctl', cmd: 'ping' });
        return !!(res && res.alive && res.token === cur.token);
      } catch (e) {
        return false;
      }
    }

    function onUpd(id, info, tab) {
      if (id !== tabId) return;
      const u = info.url || (tab && tab.url) || '';
      if (isSorryUrl(u)) return finish({ type: 'blocked', url: u });
      if (isConsentUrl(u)) return finish({ type: 'consent', url: u });
      if (info.status === 'complete') {
        // Maps rewrites its own URL constantly; only a real reload kills us.
        setTimeout(async () => {
          if (!settled && !(await alive())) finish({ type: 'lost', reason: 'The page reloaded or navigated away mid-scrape.' });
        }, 1500);
      }
    }
    function onRem(id) {
      if (id === tabId) finish({ type: 'lost', reason: 'The worker window was closed.', closed: true });
    }
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.onRemoved.addListener(onRem);

    const dog = setInterval(async () => {
      if (settled || R.state === 'paused' || R.state === 'blocked') return;
      if (Date.now() - cur.lastBeat > WATCHDOG_MS) {
        if (await alive()) { cur.lastBeat = Date.now(); return; }
        finish({ type: 'lost', reason: 'The page stopped responding.' });
      }
    }, 5000);
  });
}

/* ============================================================
   one business
   ============================================================ */

async function runJob(job) {
  job.status = 'running';
  job.attempts++;
  job.startedAt = nowIso();
  job.finishedAt = '';
  job.error = '';
  job.code = '';
  job.phase = 'opening';
  job.phaseNote = 'Opening the listing';
  await rowsFor(job.id);
  save();
  render();
  log('#' + job.no + ' ' + (job.name || job.label || job.input) + ' — starting' +
    (job.attempts > 1 ? ' (attempt ' + job.attempts + ')' : ''));

  const cur = { job, token: uid(), lastBeat: Date.now(), resolve: null, duplicateOf: null };
  R.current = cur;
  let result;

  try {
    const tabId = await ensureWorker();
    let target = settings.forceEnglish ? withEnglish(job.url) : job.url;
    let nav = await navigate(tabId, target);

    for (let hop = 0; hop < 2 && nav.kind === 'ok'; hop++) {
      let fix = null;
      try {
        const u = new URL(nav.url);
        if (isGoogleHost(u.hostname) && !isPermittedHost(u.hostname)) fix = toPermittedHost(nav.url);
        else if (settings.forceEnglish && isMapsUrl(nav.url) && !hasEnglish(nav.url)) fix = withEnglish(nav.url);
      } catch (e) { fix = null; }
      if (!fix) break;
      nav = await navigate(tabId, fix);
    }

    if (nav.kind === 'sorry') result = { type: 'blocked', url: nav.url };
    else if (nav.kind === 'consent') result = { type: 'consent', url: nav.url };
    else if (nav.kind === 'timeout') result = { type: 'error', msg: { code: 'timeout', message: 'The page did not finish loading in 60 seconds.' } };
    else if (nav.kind === 'error') result = { type: 'error', msg: { code: 'nav', message: nav.error } };
    else if (!isMapsUrl(nav.url)) result = { type: 'error', msg: { code: 'not-maps', message: 'The link did not open a Google Maps page (' + nav.url.slice(0, 80) + ').' } };

    if (!result) {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['worker.js'] });
      const cfg = {
        pace: paceFor(settings),
        sortNewest: settings.sortNewest,
        maxReviews: Number(settings.maxReviews) || 0,
        textOnly: !settings.includeStarOnly,
        coverageMin: settings.coveragePct / 100,
        debug: settings.debug
      };
      const ended = waitForEnd(cur);
      const resp = await chrome.tabs.sendMessage(tabId, { channel: 'gmrv-ctl', cmd: 'start', token: cur.token, cfg });
      if (!resp || !resp.ok) {
        cur.resolve && cur.resolve({ type: 'error', msg: { code: 'start', message: 'The page worker did not start.' } });
      } else if (R.state === 'paused' || R.state === 'blocked') {
        tellWorker('pause');
      } else if (R.stopRequested) {
        tellWorker('stop');
      }
      result = await ended;
    }
  } catch (e) {
    result = { type: 'error', msg: { code: 'exception', message: e && e.message ? e.message : String(e) } };
  }

  R.current = null;
  return finalize(job, result, cur);
}

async function finalize(job, result, cur) {
  const map = rowsCache.get(job.id) || new Map();
  const rows = Array.from(map.values());
  job.captured = rows.length;
  job.withText = rows.filter((r) => r.text).length;
  job.starOnly = job.captured - job.withText;
  job.finishedAt = nowIso();
  job.durationSec = Math.round((Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000);
  job.phase = '';
  job.phaseNote = '';
  let outcome = 'ok';

  const m = result.msg || {};
  if (m.meta) applyMeta(job, m.meta);
  if (m.sort) job.sort = m.sort;

  if (cur.duplicateOf) {
    job.status = 'skipped';
    job.notes = 'Same place as #' + cur.duplicateOf;
    await dropRows(job.id);
    rowsCache.set(job.id, new Map());
    job.captured = job.withText = job.starOnly = 0;
  } else if (result.type === 'done') {
    const notes = [];
    const st = m.stats || {};
    if (m.stopped) {
      job.status = 'stopped';
      notes.push('Stopped by you');
    } else if (m.note) {
      job.status = 'done';
      notes.push(m.note);
    } else if (job.listed === null || job.listed === undefined) {
      job.status = 'done';
      notes.push("Couldn't read Google's review total, so coverage is unknown");
    } else {
      const want = settings.maxReviews > 0 ? Math.min(job.listed, settings.maxReviews) : job.listed;
      job.coverage = want > 0 ? Math.min(1, job.captured / want) : 1;
      job.status = job.coverage >= settings.coveragePct / 100 ? 'done' : 'partial';
      if (job.status === 'partial') notes.push('Google lists ' + job.listed + ', loaded ' + job.captured);
    }
    if (st.truncated) notes.push(st.truncated + ' still truncated');
    const unrated = rows.filter((r) => r.rating === '' || r.rating === null).length;
    if (unrated) notes.push(unrated + ' with unreadable stars');
    if (job.sort && !['newest', 'not requested'].includes(job.sort) && settings.sortNewest) notes.push('Sort: ' + job.sort);
    job.notes = notes.join(' · ');
    if (m.snapshot) await keepDebug(job, m.snapshot);
    log('#' + job.no + ' ' + (job.name || job.input) + ' — ' + job.captured + ' reviews' +
      (job.listed !== null ? ' of ' + job.listed : '') + ' (' + job.status + ', ' + fmtDur(job.durationSec) + ')',
      job.status === 'done' ? 'ok' : 'warn');
  } else if (result.type === 'blocked') {
    job.status = 'queued';
    job.attempts = Math.max(0, job.attempts - 1);
    job.notes = 'Interrupted by Google’s traffic check — will run again';
    outcome = 'blocked';
  } else if (result.type === 'consent') {
    job.status = 'queued';
    job.attempts = Math.max(0, job.attempts - 1);
    job.notes = 'Waiting for the Google cookie notice';
    outcome = 'consent';
  } else {
    job.status = 'failed';
    job.code = m.code || (result.type === 'lost' ? 'lost' : 'error');
    job.error = m.message || result.reason || 'Unknown error';
    job.notes = job.captured ? job.captured + ' reviews read before it stopped' : '';
    if (m.snapshot) await keepDebug(job, m.snapshot);
    log('#' + job.no + ' failed: ' + job.error, 'bad');
    if (result.closed) outcome = 'closed';
  }

  await saveRows(job.id);
  await saveNow();
  render();

  // Soft-block signals: two listings in a row that stop at the first page
  // of reviews, or Google hiding reviews behind a "limited view".
  const looksThrottled =
    (job.status === 'partial' && job.listed > 20 && job.captured <= 12) ||
    job.code === 'limited-view' || job.code === 'not-loaded';
  if (looksThrottled) R.suspicious++;
  else if (job.status === 'done') R.suspicious = 0;

  if (job.status === 'done' && batch.cooldownMult > 1) {
    batch.cooldownMult = Math.max(1, batch.cooldownMult * 0.8);
  }

  return outcome;
}

function willRetry(job) {
  return settings.autoRetry && !batch.retryRound && job.attempts < 2 &&
    (job.status === 'partial' || job.status === 'failed') && job.code !== 'ambiguous';
}

async function keepDebug(job, snap) {
  try {
    await chrome.storage.local.set({ [K.debug(job.id)]: snap });
    job.hasDebug = true;
  } catch (e) { /* not essential */ }
}

/* ============================================================
   the batch loop
   ============================================================ */

function newBatch() {
  const d = new Date();
  const label = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '.' + pad(d.getMinutes());
  const p = paceFor(settings);
  batch = {
    id: uid(),
    label,
    folder: 'Google Reviews/' + label,
    startedAt: nowIso(),
    finishedAt: '',
    sinceLongBreak: 0,
    nextLongBreakAt: randInt(p.longBreakEvery[0], p.longBreakEvery[1]),
    retryRound: false,
    cooldownMult: 1,
    summarySaved: false
  };
  log('New batch: files go to Downloads/' + batch.folder + '/');
}

function shuffleQueued() {
  const idx = [];
  queue.forEach((j, i) => { if (j.status === 'queued') idx.push(i); });
  const picked = idx.map((i) => queue[i]);
  for (let i = picked.length - 1; i > 0; i--) {
    const k = Math.floor(Math.random() * (i + 1));
    [picked[i], picked[k]] = [picked[k], picked[i]];
  }
  idx.forEach((qi, n) => { queue[qi] = picked[n]; });
}

async function start() {
  if (R.state !== 'idle') return;
  queue.forEach((j) => { if (j.status === 'stopped') j.status = 'queued'; });
  if (!queue.some((j) => j.status === 'queued')) {
    log('Nothing queued. Add businesses first, or press ↻ on one to run it again.', 'warn');
    return;
  }
  if (!batch || batch.finishedAt) newBatch();
  if (settings.shuffle) shuffleQueued();

  R.stopRequested = false;
  R.skipWait = false;
  R.suspicious = 0;
  R.sessionStart = Date.now();
  setState('running');
  save();

  try {
    await loop();
  } catch (e) {
    if (e !== STOPPED) log('Batch stopped by an error: ' + (e && e.message ? e.message : e), 'bad');
  } finally {
    R.wait = null;
    R.current = null;
    const finished = !queue.some((j) => j.status === 'queued');
    if (finished && !R.stopRequested) {
      batch.finishedAt = nowIso();
      await saveAllPending();
      if (settings.autoSave && !batch.summarySaved) {
        await saveSummary();
        batch.summarySaved = true;
      }
      const done = queue.filter((j) => j.status === 'done').length;
      log('Batch complete — ' + done + ' of ' + queue.length + ' businesses fully captured', 'ok');
      document.title = '✓ Batch done — Review Scraper';
    }
    R.stopRequested = false;
    await saveNow();
    setState('idle');
  }
}

async function loop() {
  let first = true;
  for (;;) {
    await gate();
    let job = queue.find((j) => j.status === 'queued');

    if (!job && settings.autoRetry && !batch.retryRound) {
      const again = queue.filter((j) => (j.status === 'partial' || j.status === 'failed') &&
        j.attempts < 2 && j.code !== 'ambiguous');
      batch.retryRound = true;
      if (again.length) {
        log('Retry round: ' + again.length + ' business' + (again.length > 1 ? 'es' : '') +
          ' (rows from the first attempt are kept and merged)');
        again.forEach((j) => { j.status = 'queued'; });
        job = again[0];
      }
    }
    if (!job) return;

    if (!first) await pauseBetween();
    first = false;
    await gate();
    if (job.status !== 'queued') continue; // removed or changed during the wait

    const outcome = await runJob(job);
    let after = 'ok';
    if (outcome === 'ok') {
      try {
        if (wantsProfiles(job)) after = await enrichProfiles(job);
      } finally {
        if (settings.autoSave && !willRetry(job) && job.status !== 'skipped' &&
            (job.captured > 0 || job.status === 'done')) {
          await saveOutputs(job, true);
        }
      }
    }

    if (outcome === 'blocked' || after === 'blocked') {
      block('captcha', 'Google showed its “unusual traffic” check. The batch is paused. ' +
        'Solve it in the worker window if one is offered, wait 30–60 minutes, then press Resume.');
    } else if (outcome === 'consent' || after === 'consent') {
      block('consent', 'Google is asking about cookies in the worker window. Choose an option there, then press Resume.');
    } else if (outcome === 'closed') {
      R.worker = { windowId: null, tabId: null };
      block('closed', 'The worker window was closed. Press Resume to open a new one and carry on.');
    } else if (R.suspicious >= 2) {
      R.suspicious = 0;
      block('throttle', 'The last two businesses stopped loading early — Google may be throttling. ' +
        'Paused to be safe. Wait 20–30 minutes, then press Resume (cool-downs will be doubled).');
    }
    if (R.stopRequested) throw STOPPED;
  }
}

async function pauseBetween() {
  const p = paceFor(settings);
  const mult = batch.cooldownMult || 1;
  batch.sinceLongBreak++;
  if (batch.sinceLongBreak >= batch.nextLongBreakAt) {
    batch.sinceLongBreak = 0;
    batch.nextLongBreakAt = randInt(p.longBreakEvery[0], p.longBreakEvery[1]);
    await timedWait('Long break', randTri(p.longBreakSec[0], p.longBreakSec[1]) * mult);
  } else {
    await timedWait('Cool-down', randTri(p.cooldownSec[0], p.cooldownSec[1]) * mult);
  }
}

/* Deadline-based, so if Chrome throttles this tab the wait only ever runs
   long, never short. Pausing freezes the remaining time. */
async function timedWait(kind, sec, quiet) {
  const total = Math.max(1, sec);
  R.wait = { kind, until: Date.now() + total * 1000, total, frozenLeft: null };
  R.skipWait = false;
  if (!quiet) log(kind + ' — ' + fmtDur(total));
  render();
  try {
    for (;;) {
      if (R.stopRequested) throw STOPPED;
      if (R.skipWait) { log('Wait skipped'); break; }
      if (R.state === 'paused' || R.state === 'blocked') {
        const left = R.wait.until - Date.now();
        R.wait.frozenLeft = left;
        await gate();
        R.wait.until = Date.now() + Math.max(0, left);
        R.wait.frozenLeft = null;
        continue;
      }
      if (Date.now() >= R.wait.until) break;
      await sleep(Math.min(1000, R.wait.until - Date.now()));
      renderNow();
    }
  } finally {
    R.wait = null;
    R.skipWait = false;
    render();
  }
}

/* ============================================================
   files
   ============================================================ */

function fileNameFor(job, ext) {
  const folder = batch ? batch.folder : 'Google Reviews/' + new Date().toISOString().slice(0, 10);
  const name = safeName(job.name || job.label || job.input, 70);
  return folder + '/' + pad(job.no, 2) + ' - ' + name + '.' + (ext || 'xlsx');
}

async function download(filename, data, mime) {
  const blob = new Blob([data], { type: mime || 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    return await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
}

async function exportRows(job) {
  const map = await rowsFor(job.id);
  const reviewers = await reviewerCache();
  return enrichRows(Array.from(map.values()), {
    includeStarOnly: settings.includeStarOnly,
    maxReviews: Number(settings.maxReviews) || 0,
    reviewers,
    businessName: job.name,
    placeUrl: job.placeUrl || job.url,
    scrapedAt: job.finishedAt || nowIso()
  });
}

/* Writes this business's files: the formatted workbook and/or the CSV. */
async function saveOutputs(job, auto) {
  const rows = await exportRows(job);
  const s = stats(rows);
  job.exportStats = {
    withText: s.withText, starOnly: s.starOnly, replied: s.replied, withPhotos: s.withPhotos,
    photos: s.photos, likes: s.likes, localGuides: s.localGuides, profiles: s.profiles
  };
  const wantX = settings.saveXlsx || !settings.saveCsv; // never save nothing
  const saved = [];
  try {
    if (wantX) {
      const name = fileNameFor(job, 'xlsx');
      const bytes = await businessWorkbook(job, rows, {
        coverageMin: settings.coveragePct / 100,
        profileNote: job.profileNote || '',
        exportNote: rows.length !== job.captured ? rows.length + ' in this file (filters applied)' : ''
      });
      await download(name, bytes, XLSX_MIME);
      saved.push(name);
    }
    if (settings.saveCsv) {
      const name = fileNameFor(job, 'csv');
      const cols = colsFor(settings.format);
      await download(name, toCsv(cols, csvRows(rows, settings.format)));
      saved.push(name);
    }
    job.file = saved[0] || '';
    job.savedAttempt = job.attempts;
    save();
    log('Saved #' + job.no + ' → ' + saved.map((n) => n.split('/').pop()).join(' + ') + ' (' + rows.length + ' reviews)' + (auto ? '' : ''));
  } catch (e) {
    log('Could not save #' + job.no + ': ' + (e && e.message ? e.message : e), 'bad');
  }
}

async function saveAllPending() {
  if (!settings.autoSave) return;
  for (const j of queue) {
    if (j.captured > 0 && j.savedAttempt !== j.attempts && j.status !== 'skipped') {
      await saveOutputs(j, true);
      await sleep(250);
    }
  }
}

function summaryRows() {
  return queue.map((j) => {
    const x = j.exportStats || {};
    return {
      no: j.no,
      input: j.input,
      business_name: j.name,
      category: j.category,
      address: j.address,
      rating: j.rating,
      listed_reviews: j.listed === null ? '' : j.listed,
      captured_reviews: j.captured,
      with_text: j.withText,
      star_only: j.starOnly,
      owner_replied: x.replied === undefined ? '' : x.replied,
      with_photos: x.withPhotos === undefined ? '' : x.withPhotos,
      local_guides: x.localGuides === undefined ? '' : x.localGuides,
      profiles_looked_up: x.profiles === undefined ? '' : x.profiles,
      coverage_pct: j.coverage === null ? '' : Math.round(j.coverage * 1000) / 10,
      status: j.status,
      attempts: j.attempts,
      sort: j.sort,
      file: j.file,
      place_url: j.placeUrl || j.url,
      feature_id: j.featureId,
      cid: j.cid,
      started_at: j.startedAt,
      finished_at: j.finishedAt,
      duration_sec: j.durationSec,
      notes: [j.notes, j.error].filter(Boolean).join(' · ')
    };
  });
}

async function saveSummary() {
  const folder = batch ? batch.folder : 'Google Reviews';
  if (settings.saveXlsx || !settings.saveCsv) {
    await download(folder + '/_batch-summary.xlsx', await batchWorkbook(batch, queue), XLSX_MIME);
  }
  if (settings.saveCsv) await download(folder + '/_batch-summary.csv', toCsv(SUMMARY_COLS, summaryRows()));
  log('Saved the batch summary');
}

/* ============================================================
   reviewer profiles
   ============================================================ */

let reviewersMem = null;
async function reviewerCache() {
  if (reviewersMem) return reviewersMem;
  const got = await chrome.storage.local.get(K.reviewers);
  reviewersMem = got[K.reviewers] || {};
  return reviewersMem;
}
let reviewerSaveTimer = null;
function saveReviewersSoon() {
  clearTimeout(reviewerSaveTimer);
  reviewerSaveTimer = setTimeout(() => {
    chrome.storage.local.set({ [K.reviewers]: reviewersMem || {} }).catch(() => {});
  }, 1500);
}

const PROFILE_FRESH_MS = 30 * 86400000;

function wantsProfiles(job) {
  return settings.profiles !== 'off' && ['done', 'partial'].includes(job.status) &&
    job.captured > 0 && !willRetry(job);
}

/* Opens each reviewer's contributor profile in the worker window — like
   clicking their name — and reads Local Guide level, points and their
   contribution counts. Paced like everything else, capped per business,
   and cached for 30 days so a reviewer seen in an earlier business or
   batch is not visited again. */
async function enrichProfiles(job) {
  const map = await rowsFor(job.id);
  const cache = await reviewerCache();
  const now = Date.now();
  const todo = [];
  let cached = 0;
  for (const r of map.values()) {
    if (!r.contrib_id) continue;
    if (settings.profiles === 'local-guides' && !r.local_guide) continue;
    if (todo.includes(r.contrib_id)) continue;
    const c = cache[r.contrib_id];
    if (c && c.ok && now - c.fetchedAt < PROFILE_FRESH_MS) { cached++; continue; }
    todo.push(r.contrib_id);
  }
  const cap = Number(settings.profileCap) || 0;
  const list = cap > 0 ? todo.slice(0, cap) : todo;
  const beyond = todo.length - list.length;
  if (!list.length) {
    job.profileNote = cached ? cached + ' from earlier lookups' : '';
    return 'ok';
  }

  const p = paceFor(settings);
  log('#' + job.no + ' looking up ' + list.length + ' reviewer profile' + (list.length > 1 ? 's' : '') +
    (beyond ? ' (' + beyond + ' more beyond the cap)' : '') + (cached ? ', ' + cached + ' already known' : ''));
  R.enriching = job;
  let fetched = 0;
  let failed = 0;
  let misses = 0;
  let result = 'ok';
  try {
    const tabId = await ensureWorker();
    for (let i = 0; i < list.length; i++) {
      await gate();
      job.phase = 'profiles';
      job.phaseNote = 'Reviewer profile ' + (i + 1) + ' of ' + list.length;
      renderSoon();
      await timedWait('Reviewer pause', randTri(p.profileGapSec[0], p.profileGapSec[1]) * (batch.cooldownMult || 1), true);
      await gate();

      const id = list[i];
      const url = withEnglish('https://www.google.com/maps/contrib/' + id + '/reviews');
      const nav = await navigate(tabId, url);
      if (nav.kind === 'sorry') { result = 'blocked'; break; }
      if (nav.kind === 'consent') { result = 'consent'; break; }
      if (nav.kind !== 'ok') { failed++; continue; }

      let res = null;
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['worker.js'] });
        res = await chrome.tabs.sendMessage(tabId, { channel: 'gmrv-ctl', cmd: 'profile', timeout: 20000 });
      } catch (e) {
        res = null;
      }
      if (res && res.ok && res.found) {
        delete res.snapshot;
        cache[id] = Object.assign(res, { fetchedAt: Date.now() });
        fetched++;
        misses = 0;
      } else {
        failed++;
        misses++;
        if (res && res.snapshot && settings.debug && !job.hasProfileDebug) {
          await chrome.storage.local.set({ [K.debug(job.id) + '.profile']: res.snapshot }).catch(() => {});
          job.hasProfileDebug = true;
        }
        // Three empty profiles in a row: the layout changed or Google is
        // holding back. Either way, stop visiting for this business.
        if (misses >= 3) {
          log('#' + job.no + ' three reviewer profiles in a row showed nothing readable — skipping the rest', 'warn');
          break;
        }
      }
      saveReviewersSoon();
    }
  } finally {
    R.enriching = null;
    job.phase = '';
    job.phaseNote = '';
    const parts = [];
    if (fetched) parts.push(fetched + ' looked up');
    if (cached) parts.push(cached + ' known from earlier');
    if (failed) parts.push(failed + ' unreadable');
    if (beyond) parts.push(beyond + ' beyond the cap of ' + cap);
    job.profileNote = parts.join(', ');
    if (job.profileNote) job.notes = [job.notes, 'Profiles: ' + job.profileNote].filter(Boolean).join(' · ');
    saveReviewersSoon();
    save();
    render();
  }
  if (result === 'blocked') job.notes += ' · profile lookups stopped by Google’s traffic check';
  return result;
}

async function saveDebug(job) {
  const got = await chrome.storage.local.get([K.debug(job.id), K.debug(job.id) + '.profile']);
  const prof = got[K.debug(job.id) + '.profile'];
  if (prof) {
    await download('Google Reviews/_debug/' + pad(job.no) + ' - reviewer profile.html',
      '<!-- ' + prof.url + ' -->\n' + prof.html, 'text/html');
  }
  const snap = got[K.debug(job.id)];
  if (!snap) return;
  const head = '<!-- ' + snap.url + ' | ' + snap.title + ' | saved ' + nowIso() + ' -->\n';
  await download('Google Reviews/_debug/' + pad(job.no) + ' - ' + safeName(job.name || job.input, 50) + '.html',
    head + snap.html, 'text/html');
}

/* ============================================================
   rendering
   ============================================================ */

let renderQueued = false;
function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => { renderQueued = false; render(); }, 400);
}

function render() {
  renderPill();
  renderControls();
  renderQueue();
  renderBanners();
  renderNow();
}

function renderPill() {
  const pill = $('pill');
  let cls = 'idle';
  let text = 'Idle';
  if (R.state === 'running') {
    if (R.wait) { cls = 'waiting'; text = R.wait.kind; } else { cls = 'running'; text = 'Running'; }
  } else if (R.state === 'paused') { cls = 'paused'; text = 'Paused'; }
  else if (R.state === 'blocked') { cls = 'blocked'; text = 'Needs you'; }
  else if (R.state === 'stopping') { cls = 'paused'; text = 'Stopping…'; }
  else if (batch && batch.finishedAt && queue.length) { cls = 'done'; text = 'Batch done'; }
  pill.className = 'pill ' + cls;
  pill.textContent = text;
}

function renderControls() {
  const idle = R.state === 'idle';
  const startBtn = $('startBtn');
  const pauseBtn = $('pauseBtn');
  startBtn.disabled = !idle || !queue.some((j) => j.status === 'queued' || j.status === 'stopped');
  startBtn.textContent = batch && !batch.finishedAt && queue.some((j) => j.attempts > 0) ? 'Continue batch' : 'Start';
  pauseBtn.disabled = !(R.state === 'running' || R.state === 'paused' || R.state === 'blocked');
  pauseBtn.textContent = R.state === 'paused' || R.state === 'blocked' ? 'Resume' : 'Pause';
  $('stopBtn').disabled = idle || R.state === 'stopping';
  $('skipWaitBtn').hidden = !R.wait;
  $('showWorkerBtn').hidden = !R.worker.windowId || idle;
  $('clearAllBtn').disabled = !idle;
  $('clearDoneBtn').disabled = !queue.some((j) => ['done', 'skipped', 'partial', 'failed'].includes(j.status));
}

function renderNow() {
  const total = queue.length;
  const finished = queue.filter((j) => ['done', 'partial', 'failed', 'skipped'].includes(j.status)).length;
  const reviews = queue.reduce((s, j) => s + (j.captured || 0), 0);
  $('statBiz').textContent = finished + ' / ' + total;
  $('statRev').textContent = reviews.toLocaleString('en-IN');
  $('statTime').textContent = R.state !== 'idle' && R.sessionStart ? fmtDur((Date.now() - R.sessionStart) / 1000) : '—';
  $('batchBar').style.width = total ? Math.round((finished / total) * 100) + '%' : '0';

  let line = '';
  if (R.wait) {
    const left = R.wait.frozenLeft !== null ? R.wait.frozenLeft : R.wait.until - Date.now();
    line = R.wait.kind + (R.wait.kind === 'Reviewer pause' ? ': next reviewer profile in ' : ': next business in ') + fmtDur(left / 1000) +
      (R.wait.frozenLeft !== null ? ' (paused)' : '');
  } else if (R.enriching) {
    const j = R.enriching;
    line = '#' + j.no + ' ' + (j.name || j.input) + ' — ' + (j.phaseNote || 'reviewer profiles');
  } else if (R.current) {
    const j = R.current.job;
    line = '#' + j.no + ' ' + (j.name || j.label || j.input) + ' — ' + (j.phaseNote || j.phase || 'working') +
      ' · ' + (j.captured || 0) + ' read';
  } else if (R.state === 'idle') {
    line = queue.some((j) => j.status === 'queued')
      ? 'Ready. Press Start.'
      : (total ? 'Nothing queued.' : 'Add businesses, choose a pace, press Start.');
  }
  $('nowLine').textContent = line;

  if (R.state !== 'idle') {
    document.title = '(' + finished + '/' + total + ') ' + (R.wait ? R.wait.kind : R.state === 'blocked' ? 'Needs you' : 'Scraping') + ' — Review Scraper';
  } else if (!(batch && batch.finishedAt)) {
    document.title = 'Review Scraper — Batch';
  }
}

const STATUS_LABEL = {
  queued: 'Queued', running: 'Running', done: 'Done', partial: 'Incomplete',
  failed: 'Failed', skipped: 'Skipped', stopped: 'Stopped'
};

// Only rows whose content changed are replaced, so a click on a row's button
// is not swallowed by a refresh while a batch is running.
let lastRowHtml = [];
const finder = { text: '', status: '' };

// Every word typed must appear somewhere in the business's details.
function haystack(j) {
  return [
    '#' + j.no, j.name, j.label, j.input, j.category, j.address, j.notes, j.error,
    j.placeUrl, j.url, j.file, STATUS_LABEL[j.status] || j.status, j.cid, j.featureId
  ].filter(Boolean).join(' \n ').toLowerCase();
}
function shownJobs() {
  const words = finder.text.toLowerCase().split(/\s+/).filter(Boolean);
  return queue.filter((j) =>
    (!finder.status || j.status === finder.status) &&
    words.every((w) => haystack(j).includes(w)));
}
function highlight(text) {
  const words = finder.text.split(/\s+/).filter((w) => w.length > 1)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return esc(text);
  const re = new RegExp('(' + words.join('|') + ')', 'gi');
  // split() with a capture group puts the matches at odd positions
  return String(text || '').split(re)
    .map((part, i) => (i % 2 ? '<mark class="hit">' + esc(part) + '</mark>' : esc(part))).join('');
}

function renderQueue() {
  const body = $('queueBody');
  const list = shownJobs();
  const filtering = !!(finder.text.trim() || finder.status);
  $('emptyQueue').hidden = list.length > 0;
  $('emptyQueue').textContent = queue.length
    ? 'No businesses match' + (finder.text.trim() ? ' “' + finder.text.trim() + '”' : '') +
      (finder.status ? ' with status ' + (STATUS_LABEL[finder.status] || finder.status) : '') + '.'
    : 'The queue is empty.';
  $('qCount').textContent = filtering ? list.length + ' of ' + queue.length : (queue.length ? queue.length + ' total' : '');
  const html = queueRowsHtml(list);
  if (html.length !== lastRowHtml.length || body.rows.length !== html.length) {
    body.innerHTML = html.join('');
  } else {
    html.forEach((h, i) => { if (h !== lastRowHtml[i]) body.rows[i].outerHTML = h; });
  }
  lastRowHtml = html;
}

function queueRowsHtml(list) {
  return (list || queue).map((j) => {
    const title = j.name || j.label || j.input;
    const sub = j.name ? (j.category ? j.category + ' · ' : '') + (j.address || '') : j.input;
    let note = '';
    if (j.status === 'running') note = '<div class="biz-note">' + esc(j.phaseNote || j.phase) + '</div>';
    else if (j.error) note = '<div class="biz-note bad">' + esc(j.error) + (j.notes ? ' · ' + esc(j.notes) : '') + '</div>';
    else if (j.notes) note = '<div class="biz-note ' + (j.status === 'partial' ? 'warn' : '') + '">' + esc(j.notes) + '</div>';

    const reviews = (j.captured || 0).toLocaleString('en-IN') +
      (j.listed !== null && j.listed !== undefined ? ' <span class="muted">/ ' + j.listed.toLocaleString('en-IN') + '</span>' : '');

    let cov = '<span class="muted">—</span>';
    if (j.coverage !== null && j.coverage !== undefined) {
      const pct = Math.round(j.coverage * 1000) / 10;
      cov = '<div class="cov"><div class="track"><div class="fill ' + (j.status === 'partial' ? 'warn' : '') +
        '" style="width:' + Math.min(100, pct) + '%"></div></div><span class="pct">' + pct + '%</span></div>';
    } else if (j.status === 'running' && j.listed) {
      const pct = Math.min(100, Math.round((j.captured / j.listed) * 100));
      cov = '<div class="cov"><div class="track"><div class="fill" style="width:' + pct + '%;background:var(--accent)"></div></div><span class="pct">' + pct + '%</span></div>';
    }

    const running = j.status === 'running';
    const acts = [];
    if (j.captured > 0 || j.status === 'done') acts.push('<button class="icon-btn" data-act="csv" data-id="' + j.id + '" title="Save this business’s file again">Save</button>');
    if (j.hasDebug || j.hasProfileDebug) acts.push('<button class="icon-btn" data-act="debug" data-id="' + j.id + '" title="Save the page snapshot for diagnosis">Debug</button>');
    acts.push('<button class="icon-btn" data-act="open" data-id="' + j.id + '" title="Open on Google Maps">↗</button>');
    if (!running && j.status !== 'queued') acts.push('<button class="icon-btn" data-act="retry" data-id="' + j.id + '" title="Run again (keeps rows already read)">↻</button>');
    if (!running) acts.push('<button class="icon-btn" data-act="remove" data-id="' + j.id + '" title="Remove">✕</button>');

    return '<tr class="' + (running ? 'running' : '') + '">' +
      '<td class="n">' + j.no + '</td>' +
      '<td><div class="biz-name">' + highlight(title) + '</div>' +
        (sub ? '<div class="biz-sub">' + highlight(sub) + '</div>' : '') + note + '</td>' +
      '<td><span class="chip ' + j.status + '">' + (STATUS_LABEL[j.status] || j.status) + '</span>' +
        (j.attempts > 1 ? ' <span class="muted small">×' + j.attempts + '</span>' : '') + '</td>' +
      '<td class="num">' + reviews + '</td>' +
      '<td>' + cov + '</td>' +
      '<td class="act">' + acts.join('') + '</td>' +
      '</tr>';
  });
}

function renderBanners() {
  const out = [];
  if (R.state === 'blocked') {
    out.push('<div class="banner bad"><div><strong>Paused — needs you</strong>' + esc(R.blockedReason) +
      '</div><button class="primary" data-banner="resume">Resume</button></div>');
  }
  if (R.hidden && R.state !== 'idle') {
    out.push('<div class="banner warn"><div><strong>Worker window is hidden</strong>' +
      'Chrome slows hidden or minimised windows, and Google loads reviews slowly there. ' +
      'Keep it on screen — beside this one is fine.</div>' +
      '<button class="ghost" data-banner="show">Show it</button></div>');
  }
  $('banners').innerHTML = out.join('');
}

function renderLog() {
  $('log').innerHTML = R.log.map((l) =>
    '<li><span class="t">' + l.t + '</span><span class="' + l.level + '">' + esc(l.text) + '</span></li>').join('');
}

/* ---------- settings panel ---------- */

const PACE_FIELDS = [
  { key: 'cooldownSec', label: 'Wait between businesses (sec)', pair: true, scale: 1, min: 1 },
  { key: 'longBreakEvery', label: 'Long break every N businesses', pair: true, scale: 1, min: 1 },
  { key: 'longBreakSec', label: 'Long break length (sec)', pair: true, scale: 1, min: 1 },
  { key: 'notches', label: 'Scroll size (wheel notches)', pair: true, scale: 1, min: 1 },
  { key: 'dwellMedian', label: 'Typical pause after a scroll (ms)', pair: false, scale: 1, min: 10 },
  { key: 'readPauseProb', label: 'Chance of a reading pause (%)', pair: false, scale: 100, min: 0 },
  { key: 'breakEvery', label: 'Short break every N reviews', pair: true, scale: 1, min: 1 },
  { key: 'microBreak', label: 'Short break length (sec)', pair: true, scale: 0.001, min: 0 },
  { key: 'stallLimit', label: 'Checks at the bottom before “all loaded”', pair: false, scale: 1, min: 2 },
  { key: 'profileGapSec', label: 'Wait between reviewer profiles (sec)', pair: true, scale: 1, min: 1 }
];

function renderSettings() {
  const seg = $('profileSeg');
  const names = Object.keys(PROFILES).concat(['custom']);
  seg.innerHTML = names.map((n) =>
    '<button role="radio" data-profile="' + n + '" aria-checked="' + (settings.profile === n) + '">' +
    (n === 'custom' ? 'Custom' : PROFILES[n].label) + '</button>').join('');

  const p = paceFor(settings);
  $('profileBlurb').textContent = settings.profile === 'custom'
    ? 'Your own timings, below.'
    : PROFILES[settings.profile].blurb;
  $('paceEstimate').textContent = 'Rough pace: ~' + roughReviewsPerMinute(p) + ' reviews a minute while scrolling, ' +
    fmtDur(p.cooldownSec[0]) + '–' + fmtDur(p.cooldownSec[1]) + ' between businesses, a ' +
    fmtDur(p.longBreakSec[0]) + '–' + fmtDur(p.longBreakSec[1]) + ' break every ' +
    p.longBreakEvery[0] + '–' + p.longBreakEvery[1] + ' businesses.';

  const gap = (p.profileGapSec[0] + p.profileGapSec[1]) / 2 + 6; // + page load and reading
  const cap = Number(settings.profileCap) || 0;
  $('profileEstimate').textContent = settings.profiles === 'off'
    ? 'Profiles off: level and points columns stay empty.'
    : 'About ' + Math.round(gap) + 's per profile at this pace' +
      (cap ? ' — up to ~' + fmtDur(cap * gap) + ' extra per business at the cap of ' + cap + '.' : ' — no cap, so a busy listing can take hours.');

  $('paceFields').innerHTML = PACE_FIELDS.map((f) => {
    const v = p[f.key];
    const show = (x) => Math.round(x * f.scale * 100) / 100;
    const inputs = f.pair
      ? '<span class="pair"><input type="number" data-pace="' + f.key + '" data-i="0" min="' + f.min + '" value="' + show(v[0]) + '">–' +
        '<input type="number" data-pace="' + f.key + '" data-i="1" min="' + f.min + '" value="' + show(v[1]) + '"></span>'
      : '<input type="number" data-pace="' + f.key + '" min="' + f.min + '" value="' + show(v) + '">';
    return '<div class="f"><span>' + f.label + '</span>' + inputs + '</div>';
  }).join('');

  document.querySelectorAll('[data-setting]').forEach((el) => {
    const k = el.getAttribute('data-setting');
    if (el.type === 'checkbox') el.checked = !!settings[k];
    else el.value = settings[k];
  });
}

function readPaceFields() {
  const p = paceFor(settings);
  const out = {};
  PACE_FIELDS.forEach((f) => {
    const els = document.querySelectorAll('[data-pace="' + f.key + '"]');
    const vals = Array.from(els).map((el) => Math.max(f.min, Number(el.value) || 0) / f.scale);
    if (f.pair) {
      const a = Math.min(vals[0], vals[1]);
      const b = Math.max(vals[0], vals[1]);
      out[f.key] = f.key === 'notches' || f.key === 'longBreakEvery' || f.key === 'breakEvery'
        ? [Math.round(a), Math.round(b)] : [a, b];
    } else {
      out[f.key] = f.key === 'readPauseProb' ? Math.min(1, vals[0]) : vals[0];
    }
  });
  return Object.assign({}, p, out);
}

/* ============================================================
   events
   ============================================================ */

function wire() {
  // version lives in the footer bar (lib/signature.js)

  $('addBtn').addEventListener('click', () => {
    const res = addFromText($('input').value);
    $('addMsg').textContent = res.added + ' added' + (res.dupes ? ', ' + res.dupes + ' already queued' : '') +
      (res.bad.length ? ', ' + res.bad.length + ' not usable' : '');
    $('addErrors').innerHTML = res.bad.map((b) => '<div>✕ ' + esc(b.input) + ' — ' + esc(b.error) + '</div>').join('');
    if (!res.bad.length) $('input').value = '';
    else $('input').value = res.bad.map((b) => b.input).join('\n');
    if (res.added) log(res.added + ' business' + (res.added > 1 ? 'es' : '') + ' added to the queue');
  });

  $('qSearch').addEventListener('input', (e) => { finder.text = e.target.value; renderQueue(); });
  $('qStatus').addEventListener('change', (e) => { finder.status = e.target.value; renderQueue(); });
  // "/" jumps to the search box, Esc clears it.
  document.addEventListener('keydown', (e) => {
    const typing = /^(input|textarea|select)$/i.test((e.target && e.target.tagName) || '');
    if (e.key === '/' && !typing) { e.preventDefault(); $('qSearch').focus(); }
    if (e.key === 'Escape' && e.target === $('qSearch')) {
      $('qSearch').value = ''; finder.text = ''; renderQueue();
    }
  });

  $('startBtn').addEventListener('click', start);
  $('pauseBtn').addEventListener('click', () => (R.state === 'running' ? pause() : resume()));
  $('stopBtn').addEventListener('click', stop);
  $('skipWaitBtn').addEventListener('click', () => { R.skipWait = true; });
  $('showWorkerBtn').addEventListener('click', showWorker);

  $('summaryBtn').addEventListener('click', saveSummary);
  $('allCsvBtn').addEventListener('click', async () => {
    for (const j of queue) {
      if (j.captured > 0 && j.status !== 'running') { await saveOutputs(j, false); await sleep(250); }
    }
  });
  $('clearDoneBtn').addEventListener('click', async () => {
    const gone = queue.filter((j) => ['done', 'skipped', 'partial', 'failed'].includes(j.status));
    queue = queue.filter((j) => !gone.includes(j));
    for (const j of gone) await dropRows(j.id);
    save();
    render();
    log('Cleared ' + gone.length + ' finished business' + (gone.length === 1 ? '' : 'es'));
  });
  $('clearAllBtn').addEventListener('click', async () => {
    if (R.state !== 'idle') return;
    if (!confirm('Remove every business and all captured reviews from the dashboard? Files already saved stay in Downloads.')) return;
    for (const j of queue) await dropRows(j.id);
    queue = [];
    batch = null;
    await saveNow();
    render();
    log('Queue cleared');
  });
  $('clearLogBtn').addEventListener('click', () => { R.log = []; renderLog(); });

  $('queueBody').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const job = queue.find((j) => j.id === b.getAttribute('data-id'));
    if (!job) return;
    const act = b.getAttribute('data-act');
    if (act === 'csv') saveOutputs(job, false);
    if (act === 'debug') saveDebug(job);
    if (act === 'open') chrome.tabs.create({ url: job.placeUrl || job.url, active: true });
    if (act === 'retry' && job.status !== 'running') {
      job.status = 'queued';
      job.error = '';
      job.code = '';
      job.notes = 'Queued again — earlier rows are kept and merged';
      if (job.attempts >= 2) job.attempts = 1; // allow one more automatic retry
      if (batch && batch.finishedAt) batch.finishedAt = '';
      if (batch) batch.retryRound = false;
      save();
      render();
    }
    if (act === 'remove' && job.status !== 'running') {
      queue = queue.filter((j) => j !== job);
      await dropRows(job.id);
      save();
      render();
    }
  });

  $('banners').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-banner]');
    if (!b) return;
    if (b.getAttribute('data-banner') === 'resume') resume();
    if (b.getAttribute('data-banner') === 'show') showWorker();
  });

  $('profileSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-profile]');
    if (!b) return;
    const name = b.getAttribute('data-profile');
    if (name === 'custom' && !settings.customPace) settings.customPace = paceFor(settings);
    settings.profile = name;
    save();
    renderSettings();
  });

  $('paceFields').addEventListener('change', () => {
    settings.customPace = readPaceFields();
    settings.profile = 'custom';
    save();
    renderSettings();
  });

  document.querySelectorAll('[data-setting]').forEach((el) => {
    el.addEventListener('change', () => {
      const k = el.getAttribute('data-setting');
      if (el.type === 'checkbox') settings[k] = el.checked;
      else if (el.type === 'number') {
        let v = Number(el.value) || 0;
        if (k === 'coveragePct') v = Math.min(100, Math.max(50, v));
        if (k === 'maxReviews' || k === 'profileCap') v = Math.max(0, Math.round(v));
        settings[k] = v;
        el.value = v;
      } else settings[k] = el.value;
      save();
      if (k === 'profiles' || k === 'profileCap') renderSettings();
    });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[K.inbox] && changes[K.inbox].newValue) consumeInbox();
  });

  chrome.windows.onRemoved.addListener((id) => {
    if (id === R.worker.windowId && !R.current) R.worker = { windowId: null, tabId: null };
  });

  window.addEventListener('beforeunload', (e) => {
    if (R.state !== 'idle') { e.preventDefault(); e.returnValue = ''; }
  });

  setInterval(() => { if (R.state !== 'idle') renderNow(); }, 1000);
}

function showWorker() {
  if (R.worker.windowId) chrome.windows.update(R.worker.windowId, { focused: true, state: 'normal' }).catch(() => {});
}

async function consumeInbox() {
  const got = await chrome.storage.local.get([K.inbox, K.autostart]);
  const inbox = got[K.inbox] || [];
  if (!inbox.length) return;
  await chrome.storage.local.set({ [K.inbox]: [], [K.autostart]: false });
  const res = addFromText(inbox.join('\n'));
  if (res.added) log(res.added + ' added from the toolbar button');
  if (res.dupes && !res.added) log('That listing is already in the queue');
  if (got[K.autostart] && R.state === 'idle') start();
}

/* ============================================================
   boot
   ============================================================ */

async function boot() {
  // One dashboard at a time — two would fight over the worker window.
  const self = await chrome.tabs.getCurrent();
  const others = (await chrome.tabs.query({ url: chrome.runtime.getURL('dashboard.html') }))
    .filter((t) => !self || t.id !== self.id);
  if (others.length) {
    await chrome.tabs.update(others[0].id, { active: true });
    await chrome.windows.update(others[0].windowId, { focused: true });
    window.close();
    return;
  }
  if (self) chrome.tabs.update(self.id, { autoDiscardable: false }).catch(() => {});

  const got = await chrome.storage.local.get([K.queue, K.settings, K.batch]);
  settings = Object.assign({}, DEFAULTS, got[K.settings] || {});
  // 2.1.2: the optional CSV uses the original 19-column layout. Settings
  // saved by 2.1.0/2.1.1 defaulted to the wider one — switch those once.
  if (!settings.csvRev) {
    if (settings.format === 'extended') settings.format = 'classic';
    settings.csvRev = 1;
  }
  // 2.1.3: the CSV is saved automatically next to each workbook — switch it
  // on once for installs that had it off. Unticking it afterwards sticks.
  if (settings.csvRev < 2) {
    settings.saveCsv = true;
    settings.csvRev = 2;
  }
  queue = got[K.queue] || [];
  batch = got[K.batch] || null;

  // A batch interrupted by closing this tab: nothing is lost, it waits for Start.
  let interrupted = 0;
  queue.forEach((j) => {
    if (j.status === 'running') {
      j.status = 'stopped';
      j.notes = 'Interrupted when the dashboard closed — rows kept';
      j.phase = '';
      j.phaseNote = '';
      interrupted++;
    }
  });

  try {
    const s = chrome.storage.session ? await chrome.storage.session.get(K.worker) : {};
    if (s[K.worker] && s[K.worker].tabId) {
      await chrome.tabs.get(s[K.worker].tabId);
      R.worker = s[K.worker];
    }
  } catch (e) { /* the old window is gone */ }

  wire();
  paintSignature();
  renderSettings();
  render();
  log('Dashboard ready (v' + VERSION + ')');
  if (interrupted) log(interrupted + ' business was interrupted — press Continue batch to pick up where it left off', 'warn');
  save();
  consumeInbox();
}

boot();
