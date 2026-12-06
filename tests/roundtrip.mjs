// Usage: node tests/roundtrip.mjs <a CSV saved in the 19-column layout>
// Rebuilds the file from its own reviews through today's code and checks the
// result is byte-for-byte identical — proof the CSV format has not drifted.
import fs from 'fs';
import { enrichRows } from '../lib/rows.js';
import { csvRows, colsFor, toCsv } from '../lib/csv.js';
const src = fs.readFileSync(process.argv[2], 'utf8');
// minimal CSV parser
const t = src.replace(/^﻿/, ''); const rows = []; let row = [], f = '', q = false;
for (let i = 0; i < t.length; i++) { const c = t[i];
  if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
  else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
  else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; } else f += c; }
const head = rows.shift(); const recs = rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
// what the 2.1 worker stores for these same reviews
const stored = recs.map((r) => ({
  google_id: r.google_id, author: r.author, rating: Number(r.rating), relative: r.relative,
  posted: r.relative.replace(/^Edited\s+/i, ''), edited: /^Edited/i.test(r.relative), text: r.text, avatar: r.avatar,
  photos: r.photo_urls ? r.photo_urls.split(' | ') : [], photos_count: r.photo_urls ? r.photo_urls.split(' | ').length : 0,
  likes: r.likes ? Number(r.likes) : 0, translated: r.translated === 'yes', owner_reply: r.owner_reply, owner_reply_relative: r.owner_reply_relative,
  author_meta: r.author_meta, local_guide: /local guide/i.test(r.author_meta),
  contrib_id: (r.author_url.match(/contrib\/(\d+)/) || [])[1] || '', author_url: r.author_url.replace(/\/reviews$/, '')
}));
const out = enrichRows(stored, { includeStarOnly: true, maxReviews: 0, businessName: recs[0].business_name, placeUrl: recs[0].place_url, scrapedAt: recs[0].scraped_at });
const csv = toCsv(colsFor('classic'), csvRows(out, 'classic'));

if (csv !== src) process.exitCode = 1;
console.log(csv === src ? 'IDENTICAL to the input file (' + recs.length + ' reviews, ' + head.length + ' columns)' : 'DIFFERENT');
