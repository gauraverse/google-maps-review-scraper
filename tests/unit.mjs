import { normalizeLine, featureIdFrom, cidFromFeatureId, withEnglish, isMapsUrl, isSorryUrl, placeKey } from '../lib/urls.js';
import { approxDate, safeName, toCsv, csvRows, PLUGIN_COLS, EXTENDED_COLS } from '../lib/csv.js';
import { enrichRows } from '../lib/rows.js';
import { PROFILES, roughReviewsPerMinute } from '../lib/pace.js';
let fail=0; const eq=(a,b,m)=>{ const ok=JSON.stringify(a)===JSON.stringify(b); if(!ok){fail++; console.log('FAIL',m,'\n  got ',a,'\n  want',b);} };
const cases = [
 ['https://www.google.com/maps/place/Sunrise+Dental/@19.07,72.87,17z/data=!4m8!3m7!1s0x3be7c9b1d2b1f:0x8f0a1b2c3d4e5f60!8m2!3d19!4d72!9m1!1b1', 'reviews'],
 ['https://maps.app.goo.gl/AbCdEf123', 'short'],
 ['maps.app.goo.gl/AbCdEf123', 'short'],
 ['https://goo.gl/maps/xyz', 'short'],
 ['https://g.page/sunrise-dental?share', 'short'],
 ['https://maps.google.com/?cid=10328477347123456789', 'cid'],
 ['https://search.google.com/local/reviews?placeid=ChIJabc123', 'placeid'],
 ['https://search.google.com/local/writereview?placeid=ChIJabc123', 'placeid'],
 ['https://www.google.com/search?q=sunrise+dental#lrd=0x3be7c9b1d2b1f:0x8f0a1b2c3d4e5f60,1,,,', 'cid'],
 ['Kraft Pack Containers Bhiwandi', 'search'],
 ['https://www.google.de/maps/place/X/@1,2,3z', 'place'],
];
for (const [i,k] of cases) { const r = normalizeLine(i); eq(r.kind, k, i); if (r.error) console.log('ERR', i, r.error); console.log(k.padEnd(8), r.url); }
eq(normalizeLine('https://facebook.com/x').error.length>0, true, 'fb rejected');
eq(normalizeLine('https://www.google.com/search?q=foo').error.length>0, true, 'plain search rejected');
eq(normalizeLine('# comment'), null, 'comment');
eq(normalizeLine('https://www.google.de/maps/place/X/@1,2,3z').url.startsWith('https://www.google.de/'), true, 'de kept (permitted)');
eq(featureIdFrom('...!1s0x3be7c9b1d2b1f:0x8f0a1b2c3d4e5f60!8m2'), '0x3be7c9b1d2b1f:0x8f0a1b2c3d4e5f60', 'fid');
eq(cidFromFeatureId('0x1:0x8f0a1b2c3d4e5f60'), BigInt('0x8f0a1b2c3d4e5f60').toString(), 'cid');
eq(withEnglish('https://www.google.com/maps/place/X?entry=tts'), 'https://www.google.com/maps/place/X?entry=tts&hl=en', 'hl');
eq(withEnglish('https://maps.app.goo.gl/x'), 'https://maps.app.goo.gl/x', 'no hl on short');
eq(isMapsUrl('https://www.google.co.in/maps/place/X'), true, 'maps co.in');
eq(isMapsUrl('https://www.google.com/maps?cid=1'), true, 'maps cid');
eq(isSorryUrl('https://www.google.com/sorry/index?continue=x'), true, 'sorry');
eq(placeKey('https://www.google.com/maps/place/?q=place_id:ChIJabc'), 'pid:ChIJabc', 'pk');
const at = '2026-10-08T10:00:00Z';
eq(approxDate('2 months ago', at), '2026-08', 'months');
eq(approxDate('a year ago', at), '2025', 'year');
eq(approxDate('Edited 3 weeks ago', at), '2026-09-17', 'weeks');
eq(approxDate('a day ago', at), '2026-10-07', 'day');
eq(approxDate('5 hours ago', at), '2026-10-08', 'hours');
eq(approxDate('il y a 2 mois', at), '', 'non-english');
eq(safeName('A/B: "Café" <1>?.'), 'A B Café 1', 'safename');
eq(safeName('CON'), '_CON', 'reserved');
const csv = toCsv(['a','b'], [{a:'x "q"', b:'line1, two'}]);
eq(csv, '﻿a,b\r\n"x ""q""","line1, two"\r\n', 'csv');
eq(toCsv(['a'], []), '﻿a\r\n', 'empty csv');
const rows=[{author:'A',text:'t',rating:5,relative:'2 months ago'},{author:'B',text:'',rating:4,relative:'a year ago'}];
eq(enrichRows(rows,{includeStarOnly:false,maxReviews:0}).length,1,'staronly filter');
eq(enrichRows(rows,{includeStarOnly:true,maxReviews:1}).length,1,'max');
const legacy = enrichRows([{author:'Old',text:'a\nb',rating:4,relative:'Edited a year ago',photo_urls:'https://x/1 | https://x/2',author_meta:'Local Guide · 1,204 reviews · 2.1K photos',owner_reply:'Thanks\nTeam'}],{includeStarOnly:true,maxReviews:0,scrapedAt:at})[0];
eq([legacy.photos_count, legacy.reviewer_reviews, legacy.reviewer_photos, legacy.local_guide, legacy.edited, legacy.posted, legacy.stars, legacy.replied], [2, 1204, 2100, true, true, 'a year ago', '★★★★☆', true], 'v2.0 rows upgrade: photos, K counts, edited');
const pl = csvRows([legacy],'plugin')[0]; eq([pl.text, pl.owner_reply, pl.local_guide], ['a b','Thanks Team','yes'], 'plugin csv flattens line breaks');
eq(csvRows([legacy],'extended')[0].text, 'a\nb', 'extended csv keeps line breaks');
eq(EXTENDED_COLS.slice(0,6), PLUGIN_COLS, 'plugin cols first');
for (const k of Object.keys(PROFILES)) console.log(k, roughReviewsPerMinute(PROFILES[k]), 'reviews/min');
console.log(fail ? fail+' FAILED' : 'ALL PASS');
