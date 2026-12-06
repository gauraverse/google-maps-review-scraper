/* ============================================================
   Stored review rows -> export-ready rows.

   Adds what is derived rather than scraped: approximate date, star
   string, "replied" flag, and the reviewer's profile figures from the
   reviewer cache (Local Guide level, points, ratings…). Also reads
   rows saved by v2.0, which kept photos as one " | " string.
   ============================================================ */

import { approxDate } from './csv.js';

function photoList(r) {
  if (Array.isArray(r.photos)) return r.photos.slice();
  if (r.photo_urls) return String(r.photo_urls).split(/\s*\|\s*|\n/).filter(Boolean);
  return [];
}

function metaCounts(meta) {
  const t = String(meta || '');
  const n = (re) => {
    const m = t.replace(/,/g, '').match(re);
    if (!m) return '';
    let v = parseFloat(m[1]);
    if (m[2]) v *= /k/i.test(m[2]) ? 1000 : 1000000;
    return Math.round(v);
  };
  return {
    reviews: n(/(\d+(?:\.\d+)?)\s*([KkMm])?\s*reviews?\b/i),
    photos: n(/(\d+(?:\.\d+)?)\s*([KkMm])?\s*photos?\b/i)
  };
}

const val = (v) => (v === null || v === undefined ? '' : v);

export function enrichRows(stored, opts) {
  const cache = opts.reviewers || {};
  const max = opts.maxReviews > 0 ? opts.maxReviews : Infinity;
  const out = [];
  for (const r of stored) {
    if (!opts.includeStarOnly && !r.text) continue;
    if (out.length >= max) break;

    const photos = photoList(r);
    const fromMeta = metaCounts(r.author_meta);
    const contrib = r.contrib_id || ((String(r.author_url || '').match(/\/contrib\/(\d+)/) || [])[1] || '');
    const prof = contrib && cache[contrib] && cache[contrib].ok ? cache[contrib] : null;
    const relative = r.relative || '';
    const rating = r.rating === '' || r.rating === null || r.rating === undefined ? '' : Number(r.rating);
    const localGuide = !!(r.local_guide || /local guide/i.test(r.author_meta || '') || (prof && prof.local_guide));

    const reviews = val(r.reviewer_reviews) !== '' ? r.reviewer_reviews
      : (fromMeta.reviews !== '' ? fromMeta.reviews : (prof ? val(prof.reviews) : ''));
    let photosBy = val(r.reviewer_photos) !== '' ? r.reviewer_photos
      : (fromMeta.photos !== '' ? fromMeta.photos : (prof ? val(prof.photos) : ''));
    if (photosBy === '' && r.author_meta) photosBy = 0; // the line was there and listed no photos

    out.push({
      n: out.length + 1,
      google_id: r.google_id || '',
      author: r.author || '',
      rating: rating,
      stars: rating ? '★'.repeat(rating) + '☆'.repeat(Math.max(0, 5 - rating)) : '',
      relative: relative,
      posted: r.posted || relative.replace(/^edited\s+/i, ''),
      edited: r.edited !== undefined ? !!r.edited : /^edited\b/i.test(relative),
      date_approx: approxDate(relative, opts.scrapedAt),
      text: r.text || '',
      avatar: r.avatar || '',
      photos: photos,
      photos_count: photos.length,
      photo_urls: photos.join(' | '),
      likes: val(r.likes),
      translated: !!r.translated,
      owner_reply: r.owner_reply || '',
      owner_reply_relative: r.owner_reply_relative || '',
      replied: !!r.owner_reply,
      author_meta: r.author_meta || '',
      local_guide: localGuide,
      reviewer_reviews: reviews,
      reviewer_photos: photosBy,
      reviewer_level: prof ? val(prof.level) : '',
      reviewer_points: prof ? val(prof.points) : '',
      reviewer_ratings: prof ? val(prof.ratings) : '',
      reviewer_videos: prof ? val(prof.videos) : '',
      reviewer_contributions: prof ? val(prof.contributions) : '',
      profile_private: prof ? !!prof.private : false,
      profile_checked: !!prof,
      contrib_id: contrib,
      author_url: contrib ? 'https://www.google.com/maps/contrib/' + contrib : (r.author_url || ''),
      business_name: opts.businessName || '',
      place_url: opts.placeUrl || '',
      scraped_at: opts.scrapedAt || ''
    });
  }
  return out;
}

/* Figures for the workbook's Summary sheet. */
export function stats(rows) {
  const s = {
    total: rows.length,
    withText: 0, starOnly: 0, ratingSum: 0, rated: 0,
    replied: 0, withPhotos: 0, photos: 0, likes: 0, localGuides: 0,
    edited: 0, translated: 0, profiles: 0, levelSum: 0, levelled: 0, topLevel: 0,
    byStar: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    byYear: {}
  };
  for (const r of rows) {
    if (r.text) s.withText++; else s.starOnly++;
    if (r.rating) { s.ratingSum += r.rating; s.rated++; s.byStar[r.rating] = (s.byStar[r.rating] || 0) + 1; }
    if (r.replied) s.replied++;
    if (r.photos_count) { s.withPhotos++; s.photos += r.photos_count; }
    if (typeof r.likes === 'number') s.likes += r.likes;
    if (r.local_guide) s.localGuides++;
    if (r.edited) s.edited++;
    if (r.translated) s.translated++;
    if (r.profile_checked) s.profiles++;
    if (r.reviewer_level !== '') { s.levelSum += r.reviewer_level; s.levelled++; s.topLevel = Math.max(s.topLevel, r.reviewer_level); }
    const y = String(r.date_approx || '').slice(0, 4);
    if (/^\d{4}$/.test(y)) {
      const b = s.byYear[y] || (s.byYear[y] = { n: 0, sum: 0, rated: 0 });
      b.n++;
      if (r.rating) { b.sum += r.rating; b.rated++; }
    }
  }
  s.avg = s.rated ? s.ratingSum / s.rated : '';
  s.avgLevel = s.levelled ? s.levelSum / s.levelled : '';
  return s;
}
