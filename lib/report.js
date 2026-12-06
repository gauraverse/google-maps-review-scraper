/* ============================================================
   Workbook layouts.

   One workbook per business:
     Summary  — the listing, coverage, rating breakdown, reply rate,
                reviews per year, reviewer profile figures
     Reviews  — one row per review, columns grouped under REVIEWER /
                REVIEW / OWNER REPLY / REFERENCE bands, frozen header,
                filters on every column, clickable links
     Photos   — one row per review photo, each a clickable link
   And one batch workbook listing every business in the run.
   ============================================================ */

import { Workbook, colName } from './xlsx.js';
import { stats } from './rows.js';

const SITE = 'https://tools.gauraverse.com/';
const AUTHOR = 'Gaurav · tools.gauraverse.com';

// Signature line at the foot of a sheet: "Made with ♥ by Gaurav", linked.
function signature(ws, span) {
  ws.blank();
  const r = ws.addRow([{ v: 'Made with ♥ by Gaurav  ·  tools.gauraverse.com — Quiet utilities for loud problems', s: 'sig', link: SITE, tip: SITE }]);
  ws.merge(r, 0, r, span);
}

const blankish = (v) => v === '' || v === null || v === undefined;
const num = (v, s) => (blankish(v) ? { v: '', s: s || 'int' } : { v: Number(v), s: s || 'int' });
const yesNo = (b) => (b ? { v: 'Yes', s: 'yes' } : { v: 'No', s: 'center' });

/* ---------- per-business workbook ---------- */

const REVIEW_COLS = [
  { group: 'REVIEWER', band: 'bandBlue' },
  { key: 'n', head: '#', w: 5, cell: (r) => ({ v: r.n, s: 'center' }) },
  { key: 'author', head: 'Reviewer', w: 22, cell: (r) => ({ v: r.author, s: 'bold' }) },
  { key: 'local_guide', head: 'Local Guide', w: 8, cell: (r) => yesNo(r.local_guide) },
  { key: 'reviewer_level', head: 'LG level', w: 7, cell: (r) => num(r.reviewer_level) },
  { key: 'reviewer_points', head: 'LG points', w: 9, cell: (r) => num(r.reviewer_points) },
  { key: 'reviewer_reviews', head: 'Their reviews', w: 9, cell: (r) => num(r.reviewer_reviews) },
  { key: 'reviewer_ratings', head: 'Their ratings', w: 9, cell: (r) => num(r.reviewer_ratings) },
  { key: 'reviewer_photos', head: 'Their photos', w: 9, cell: (r) => num(r.reviewer_photos) },
  { key: 'author_url', head: 'Profile', w: 11, cell: (r) => (r.author_url ? { v: 'Open profile', s: 'link', link: r.author_url, tip: r.author_url } : { v: '', s: 'text' }) },

  { group: 'REVIEW', band: 'bandBrand' },
  { key: 'rating', head: 'Rating', w: 7, cell: (r) => num(r.rating, 'center') },
  { key: 'stars', head: 'Stars', w: 12, cell: (r) => ({ v: r.stars, s: 'stars' }) },
  { key: 'posted', head: 'Posted', w: 14, cell: (r) => ({ v: r.posted, s: 'text' }) },
  { key: 'date_approx', head: 'Date (approx.)', w: 11, cell: (r) => ({ v: r.date_approx, s: 'center' }) },
  { key: 'edited', head: 'Edited', w: 7, cell: (r) => yesNo(r.edited) },
  { key: 'text', head: 'Review', w: 70, wrap: true, cell: (r) => ({ v: r.text, s: 'wrap' }) },
  { key: 'likes', head: 'Likes', w: 7, cell: (r) => num(r.likes) },
  { key: 'photos_count', head: 'Photos', w: 7, cell: (r) => num(r.photos_count) },
  { key: 'photo_links', head: 'Photo links (all on Photos sheet)', w: 34,
    cell: (r) => (r.photos.length ? { v: r.photos.join('\n'), s: 'link', link: r.photos[0], tip: 'First photo — every photo is linked on the Photos sheet' } : { v: '', s: 'text' }) },
  { key: 'translated', head: 'Translated by Google', w: 10, cell: (r) => yesNo(r.translated) },

  { group: 'OWNER REPLY', band: 'bandGreen' },
  { key: 'replied', head: 'Replied', w: 8, cell: (r) => yesNo(r.replied) },
  { key: 'owner_reply', head: 'Owner reply', w: 55, wrap: true, cell: (r) => ({ v: r.owner_reply, s: 'wrap' }) },
  { key: 'owner_reply_relative', head: 'Reply posted', w: 17, cell: (r) => ({ v: r.owner_reply_relative, s: 'text' }) },

  { group: 'REFERENCE', band: 'bandDark' },
  { key: 'google_id', head: 'Review ID', w: 24, cell: (r) => ({ v: r.google_id, s: 'muted' }) },
  { key: 'avatar', head: 'Avatar', w: 9, cell: (r) => (r.avatar ? { v: 'Image', s: 'link', link: r.avatar } : { v: '', s: 'text' }) }
];

function reviewsSheet(wb, rows) {
  const ws = wb.addSheet('Reviews');
  ws.tab = 'FFEC612A';
  const cols = REVIEW_COLS.filter((c) => c.key);
  ws.setCols(cols.map((c) => c.w));

  // Band row: one merged cell per group.
  const band = [];
  let start = 0;
  let current = null;
  const spans = [];
  REVIEW_COLS.forEach((c) => {
    if (c.group) {
      if (current) spans.push([current, start, band.length - 1]);
      current = c;
      start = band.length;
      return;
    }
    band.push({ v: band.length === start ? current.group : '', s: current.band });
  });
  spans.push([current, start, band.length - 1]);
  ws.addRow(band, { height: 18 });
  spans.forEach(([, a, b]) => { if (b > a) ws.merge(0, a, 0, b); });

  ws.addRow(cols.map((c) => ({ v: c.head, s: 'head' })), { height: 32 });
  rows.forEach((r) => ws.addRow(cols.map((c) => c.cell(r))));

  ws.freeze = { row: 2, col: 3 };
  ws.filter = 'A2:' + colName(cols.length - 1) + (rows.length + 2);
  const wrapIdx = cols.map((c, i) => (c.wrap ? i : -1)).filter((i) => i >= 0);
  ws.autoHeights(2, wrapIdx);
  return ws;
}

function photosSheet(wb, rows) {
  const withPhotos = rows.filter((r) => r.photos.length);
  if (!withPhotos.length) return null;
  const ws = wb.addSheet('Photos');
  ws.tab = 'FF2F5D9E';
  ws.setCols([8, 24, 7, 11, 13, 8, 90, 24]);
  ws.addRow(['Review #', 'Reviewer', 'Rating', 'Stars', 'Posted', 'Photo #', 'Photo link (full size)', 'Review ID']
    .map((h) => ({ v: h, s: 'head' })), { height: 22 });
  let n = 0;
  for (const r of withPhotos) {
    r.photos.forEach((url, i) => {
      n++;
      ws.addRow([
        { v: r.n, s: 'center' }, { v: r.author, s: 'bold' }, num(r.rating, 'center'), { v: r.stars, s: 'stars' },
        { v: r.posted, s: 'text' }, { v: i + 1, s: 'center' },
        { v: url, s: 'link', link: url }, { v: r.google_id, s: 'muted' }
      ]);
    });
  }
  ws.freeze = { row: 1, col: 2 };
  ws.filter = 'A1:H' + (n + 1);
  return ws;
}

function summarySheet(wb, job, rows, opts) {
  const s = stats(rows);
  const ws = wb.addSheet('Summary');
  ws.tab = 'FF14181D';
  ws.landscape = false;
  ws.setCols([30, 16, 12, 30, 4, 4]);

  const pair = (label, cell, extra) => ws.addRow([{ v: label, s: 'label' }, cell, extra || { v: '', s: 'text' }]);
  const pct = (a, b) => (b ? { v: a / b, s: 'pct' } : { v: '', s: 'text' });
  const section = (t) => { ws.blank(); ws.addRow([{ v: t, s: 'section' }], { height: 20 }); };

  ws.addRow([{ v: job.name || job.label || job.input, s: 'title' }], { height: 30 });
  ws.merge(0, 0, 0, 3);
  ws.addRow([{ v: [job.category, job.address].filter(Boolean).join('  ·  '), s: 'subtitle' }]);
  ws.merge(1, 0, 1, 3);

  section('Listing');
  pair('Google rating', blankish(job.rating) ? { v: '', s: 'text' } : { v: Number(job.rating), s: 'dec1' });
  pair('Reviews Google lists', num(job.listed));
  pair('Reviews captured', num(job.captured), { v: opts.exportNote || '', s: 'muted' });
  const cov = job.coverage;
  pair('Coverage', blankish(cov) ? { v: 'unknown', s: 'muted' } : { v: cov, s: 'pct' },
    blankish(cov) ? { v: '', s: 'text' } : (cov >= opts.coverageMin ? { v: 'Complete', s: 'ok' } : { v: 'Incomplete', s: 'warn' }));
  pair('Written reviews', num(s.withText), pct(s.withText, s.total));
  pair('Star-only ratings', num(s.starOnly), pct(s.starOnly, s.total));
  pair('Sorted by', { v: job.sort || '—', s: 'text' });
  pair('Scraped', { v: (job.finishedAt || '').replace('T', ' ').replace(/:\d\dZ$/, ' UTC'), s: 'text' });
  const link = job.placeUrl || job.url;
  pair('Google Maps link', link ? { v: 'Open listing', s: 'link', link, tip: link } : { v: '', s: 'text' });
  if (job.featureId) pair('Place ID (feature / CID)', { v: job.featureId + (job.cid ? '  /  ' + job.cid : ''), s: 'muted' });

  section('Reviews in this file');
  pair('Average rating', s.avg === '' ? { v: '', s: 'text' } : { v: Math.round(s.avg * 100) / 100, s: 'dec1' });
  pair('Owner replied to', num(s.replied), pct(s.replied, s.total));
  pair('Reviews with photos', num(s.withPhotos), pct(s.withPhotos, s.total));
  pair('Photos attached in total', num(s.photos));
  pair('Likes in total', num(s.likes));
  pair('Written by Local Guides', num(s.localGuides), pct(s.localGuides, s.total));
  pair('Edited by the reviewer', num(s.edited), pct(s.edited, s.total));
  pair('Translated by Google', num(s.translated), pct(s.translated, s.total));

  section('Rating breakdown');
  ws.addRow([{ v: 'Stars', s: 'headLeft' }, { v: 'Reviews', s: 'head' }, { v: 'Share', s: 'head' }, { v: '', s: 'head' }]);
  const most = Math.max(1, ...[1, 2, 3, 4, 5].map((k) => s.byStar[k] || 0));
  [5, 4, 3, 2, 1].forEach((k) => {
    const c = s.byStar[k] || 0;
    ws.addRow([
      { v: '★'.repeat(k) + '☆'.repeat(5 - k) + '  ' + k, s: 'stars' }, num(c), pct(c, s.rated),
      { v: '█'.repeat(Math.round((c / most) * 16)), s: 'stars' }
    ]);
  });

  const years = Object.keys(s.byYear).sort().reverse();
  if (years.length) {
    section('Reviews by year (from "x years ago" — approximate)');
    ws.addRow([{ v: 'Year', s: 'headLeft' }, { v: 'Reviews', s: 'head' }, { v: 'Avg rating', s: 'head' }]);
    years.forEach((y) => {
      const b = s.byYear[y];
      ws.addRow([{ v: y, s: 'text' }, num(b.n), b.rated ? { v: Math.round((b.sum / b.rated) * 100) / 100, s: 'dec1' } : { v: '', s: 'text' }]);
    });
  }

  section('Reviewer profiles');
  pair('Profiles looked up', num(s.profiles), { v: opts.profileNote || '', s: 'muted' });
  pair('Average Local Guide level', s.avgLevel === '' ? { v: '', s: 'text' } : { v: Math.round(s.avgLevel * 10) / 10, s: 'dec1' });
  pair('Highest Local Guide level', s.topLevel ? num(s.topLevel) : { v: '', s: 'text' });

  ws.blank();
  ws.addRow([{ v: 'Dates: Google shows only "2 months ago"-style ages. "Date (approx.)" is worked back from the scrape date — a year for "x years ago", a month for months, a day for weeks/days.', s: 'tint' }], { height: 42 });
  ws.merge(ws.rows.length - 1, 0, ws.rows.length - 1, 3);
  signature(ws, 3);
  return ws;
}

export async function businessWorkbook(job, rows, opts) {
  const wb = new Workbook({ title: (job.name || 'Google reviews') + ' — Google reviews', author: AUTHOR });
  summarySheet(wb, job, rows, opts);
  reviewsSheet(wb, rows);
  photosSheet(wb, rows);
  return wb.toBytes();
}

/* ---------- batch workbook ---------- */

const STATUS_STYLE = { done: 'ok', partial: 'warn', failed: 'bad', skipped: 'idle', stopped: 'idle', queued: 'idle', running: 'warn' };
const STATUS_TEXT = { done: 'Done', partial: 'Incomplete', failed: 'Failed', skipped: 'Skipped', stopped: 'Stopped', queued: 'Queued', running: 'Running' };

export async function batchWorkbook(batch, jobs) {
  const wb = new Workbook({ title: 'Google reviews — batch ' + (batch ? batch.label : ''), author: AUTHOR });
  const ws = wb.addSheet('Businesses');
  ws.tab = 'FFEC612A';
  const heads = ['#', 'Business', 'Category', 'Address', 'Google rating', 'Google lists', 'Captured', 'Coverage', 'Status',
    'Written', 'Star-only', 'Owner replied', 'With photos', 'Local Guides', 'Profiles looked up', 'Attempts',
    'Sorted', 'File', 'Maps link', 'Started', 'Finished', 'Minutes', 'Notes'];
  ws.setCols([5, 28, 16, 30, 8, 9, 9, 9, 11, 8, 8, 9, 9, 9, 9, 8, 9, 34, 11, 17, 17, 8, 50]);

  ws.addRow([{ v: 'Google review batch' + (batch ? ' — ' + batch.label : ''), s: 'title' }], { height: 30 });
  ws.merge(0, 0, 0, 5);
  const done = jobs.filter((j) => j.status === 'done').length;
  const total = jobs.reduce((a, j) => a + (j.captured || 0), 0);
  ws.addRow([{ v: jobs.length + ' businesses · ' + done + ' complete · ' + total.toLocaleString('en-IN') + ' reviews captured', s: 'subtitle' }]);
  ws.merge(1, 0, 1, 5);
  ws.blank();
  ws.addRow(heads.map((h) => ({ v: h, s: 'head' })), { height: 32 });

  jobs.forEach((j) => {
    const x = j.exportStats || {};
    ws.addRow([
      { v: j.no, s: 'center' },
      { v: j.name || j.label || j.input, s: 'bold' },
      { v: j.category || '', s: 'text' },
      { v: j.address || '', s: 'wrap' },
      blankish(j.rating) ? { v: '', s: 'text' } : { v: Number(j.rating), s: 'dec1' },
      num(j.listed),
      num(j.captured),
      blankish(j.coverage) ? { v: '', s: 'text' } : { v: j.coverage, s: 'pct' },
      { v: STATUS_TEXT[j.status] || j.status, s: STATUS_STYLE[j.status] || 'center' },
      num(x.withText), num(x.starOnly), num(x.replied), num(x.withPhotos), num(x.localGuides), num(x.profiles),
      num(j.attempts),
      { v: j.sort || '', s: 'text' },
      { v: (j.file || '').split('/').pop(), s: 'text' },
      (j.placeUrl || j.url) ? { v: 'Open', s: 'link', link: j.placeUrl || j.url, tip: j.placeUrl || j.url } : { v: '', s: 'text' },
      { v: (j.startedAt || '').replace('T', ' ').replace('Z', ''), s: 'text' },
      { v: (j.finishedAt || '').replace('T', ' ').replace('Z', ''), s: 'text' },
      j.durationSec ? { v: Math.round(j.durationSec / 6) / 10, s: 'dec1' } : { v: '', s: 'text' },
      { v: [j.notes, j.error].filter(Boolean).join(' · '), s: 'wrap' }
    ]);
  });
  ws.freeze = { row: 4, col: 2 };
  ws.filter = 'A4:' + colName(heads.length - 1) + (jobs.length + 4);
  ws.autoHeights(4, [3, 22]);
  signature(ws, 8);
  return wb.toBytes();
}
