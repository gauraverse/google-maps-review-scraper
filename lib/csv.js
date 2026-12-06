/* ============================================================
   CSV output.

   "plugin" keeps the exact six columns of v1, shaped for the
   Google Maps Reviews WordPress plugin import. "extended" keeps
   those six first, in the same order, then adds the extra fields.
   ============================================================ */

export const PLUGIN_COLS = ['author', 'rating', 'relative', 'text', 'avatar', 'google_id'];

// The 19-column layout v2.0 saved — kept identical (names, order, values)
// so files line up with ones already made and anything importing them.
export const CLASSIC_COLS = PLUGIN_COLS.concat([
  'date_approx', 'author_url', 'author_meta', 'local_guide', 'photos_count',
  'photo_urls', 'likes', 'translated', 'owner_reply', 'owner_reply_relative',
  'business_name', 'place_url', 'scraped_at'
]);

export const EXTENDED_COLS = PLUGIN_COLS.concat([
  'date_approx', 'posted', 'edited', 'likes', 'photos_count', 'photo_urls',
  'owner_reply', 'owner_reply_relative',
  'author_url', 'contrib_id', 'author_meta', 'local_guide', 'reviewer_level', 'reviewer_points',
  'reviewer_reviews', 'reviewer_ratings', 'reviewer_photos',
  'translated', 'business_name', 'place_url', 'scraped_at'
]);

export const SUMMARY_COLS = [
  'no', 'input', 'business_name', 'category', 'address', 'rating',
  'listed_reviews', 'captured_reviews', 'with_text', 'star_only', 'owner_replied', 'with_photos',
  'local_guides', 'profiles_looked_up', 'coverage_pct',
  'status', 'attempts', 'sort', 'file', 'place_url', 'feature_id', 'cid',
  'started_at', 'finished_at', 'duration_sec', 'notes'
];

const esc = (v) => '"' + String(v === undefined || v === null ? '' : v).replace(/"/g, '""') + '"';

export function toCsv(cols, rows) {
  return '﻿' + cols.join(',') + '\r\n' +
    rows.map((r) => cols.map((c) => esc(r[c])).join(',')).join('\r\n') +
    (rows.length ? '\r\n' : '');
}

/* "2 months ago" -> "2026-08" ; "3 weeks ago" -> "2026-09-17" ; "a year ago" -> "2025".
   Granularity follows what Google actually told us — a review "2 years ago"
   gets a year, not an invented day. English only (the worker forces hl=en). */
export function approxDate(relative, scrapedAt) {
  const s = String(relative || '').toLowerCase();
  const m = s.match(/\b(\d+|an?|one)\s+(minute|hour|day|week|month|year)s?\s+ago\b/);
  if (!m) return '';
  const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : 1;
  const d = new Date(scrapedAt || Date.now());
  const unit = m[2];
  if (unit === 'minute' || unit === 'hour') return d.toISOString().slice(0, 10);
  if (unit === 'day') { d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); }
  if (unit === 'week') { d.setDate(d.getDate() - n * 7); return d.toISOString().slice(0, 10); }
  if (unit === 'month') { d.setMonth(d.getMonth() - n); return d.toISOString().slice(0, 7); }
  d.setFullYear(d.getFullYear() - n);
  return d.toISOString().slice(0, 4);
}

export function safeName(s, max) {
  let out = String(s || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(out)) out = '_' + out;
  return (out || 'business').slice(0, max || 80).trim();
}

/* Export-ready rows (lib/rows.js) -> CSV cells. The plugin format keeps
   v1's behaviour of one line per review; the extended one keeps the
   reviewer's own line breaks inside the quoted cell. */
export function colsFor(format) {
  if (format === 'plugin') return PLUGIN_COLS;
  if (format === 'extended') return EXTENDED_COLS;
  return CLASSIC_COLS;
}

export function csvRows(rows, format) {
  const flat = (v) => String(v === undefined || v === null ? '' : v).replace(/\s*\n+\s*/g, ' ').trim();
  const yes = (v) => (v ? 'yes' : '');
  return rows.map((r) => {
    const o = Object.assign({}, r, {
      edited: yes(r.edited), local_guide: yes(r.local_guide), translated: yes(r.translated)
    });
    if (format === 'plugin' || format === 'classic') { o.text = flat(o.text); o.owner_reply = flat(o.owner_reply); }
    if (format === 'classic') {
      // v2.0 conventions: blank rather than 0, profile link ending /reviews
      o.photos_count = r.photos_count ? r.photos_count : '';
      o.likes = r.likes ? r.likes : '';
      if (r.contrib_id) o.author_url = 'https://www.google.com/maps/contrib/' + r.contrib_id + '/reviews';
    }
    return o;
  });
}
