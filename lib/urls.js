/* ============================================================
   Turning whatever the user pastes into a Google Maps address
   the worker tab can open.

   Accepted, one per line:
     https://www.google.com/maps/place/...           (place link)
     https://www.google.com/maps/place/...!9m1!1b1   (reviews link)
     https://maps.app.goo.gl/xxxx, goo.gl/maps/xxxx (share links)
     https://g.page/xxxx                            (business short link)
     https://maps.google.com/?cid=123456789         (CID link)
     https://search.google.com/local/reviews?placeid=ChIJ...
     https://search.google.com/local/writereview?placeid=ChIJ...
     https://www.google.com/search?...#lrd=0x..:0x..,1  (Search review popup)
     A plain business name + area                   (Maps search)
   Lines starting with # are ignored.
   ============================================================ */

// Google country domains the extension has permission to read. Anything
// else is rewritten to www.google.com before the page is opened.
export const GOOGLE_HOSTS = [
  'google.com', 'google.co.in', 'google.com.au', 'google.co.uk', 'google.ca',
  'google.co.nz', 'google.ae', 'google.com.sg', 'google.ie', 'google.co.za',
  'google.de', 'google.fr', 'google.es', 'google.it', 'google.nl',
  'google.com.br', 'google.com.mx', 'google.com.my', 'google.com.ph',
  'google.co.id', 'google.com.sa', 'google.com.qa', 'google.lk', 'google.com.np',
  'google.com.bd', 'google.com.pk'
];

const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.page', 'g.co'];

function bareHost(host) {
  return String(host || '').toLowerCase().replace(/^www\./, '').replace(/^maps\./, '');
}

export function isGoogleHost(host) {
  const h = bareHost(host);
  return /^google\.[a-z.]+$/.test(h);
}

export function isPermittedHost(host) {
  return GOOGLE_HOSTS.includes(bareHost(host));
}

export function isMapsUrl(url) {
  try {
    const u = new URL(url);
    if (!isGoogleHost(u.hostname)) return false;
    return u.pathname.startsWith('/maps') ||
      (/^maps\./i.test(u.hostname) && (u.searchParams.has('cid') || u.pathname === '/'));
  } catch (e) {
    return false;
  }
}

export function isSorryUrl(url) {
  try {
    const u = new URL(url);
    return isGoogleHost(u.hostname) && u.pathname.startsWith('/sorry');
  } catch (e) {
    return false;
  }
}

export function isConsentUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase().startsWith('consent.');
  } catch (e) {
    return false;
  }
}

/* "0x3be7c9...:0x8f0a..." — the pair Google uses to identify a place inside
   Maps URLs. The second half, as a decimal, is the public CID. */
export function featureIdFrom(url) {
  const s = String(url || '');
  let m = s.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i) ||
          s.match(/[?&#]ftid=(0x[0-9a-f]+:0x[0-9a-f]+)/i) ||
          s.match(/[?&#]lrd=(0x[0-9a-f]+:0x[0-9a-f]+)/i);
  if (m) return m[1].toLowerCase();
  try { m = decodeURIComponent(s).match(/(0x[0-9a-f]{6,}:0x[0-9a-f]{6,})/i); } catch (e) { m = null; }
  return m ? m[1].toLowerCase() : '';
}

export function cidFromFeatureId(fid) {
  const m = String(fid || '').match(/:(0x[0-9a-f]+)$/i);
  if (!m) return '';
  try { return BigInt(m[1]).toString(10); } catch (e) { return ''; }
}

/* Identity of a place regardless of which link format was pasted. */
export function placeKey(url) {
  const fid = featureIdFrom(url);
  if (fid) return 'fid:' + fid;
  try {
    const u = new URL(url);
    const cid = u.searchParams.get('cid');
    if (cid) return 'cid:' + cid;
    const q = u.searchParams.get('q') || '';
    const pm = q.match(/place_id:([A-Za-z0-9_-]+)/);
    if (pm) return 'pid:' + pm[1];
  } catch (e) { /* fall through */ }
  return '';
}

/* Forces the English interface so button labels, review counts and
   "2 months ago" dates read the same for every business. */
export function withEnglish(url) {
  try {
    const u = new URL(url);
    if (!isGoogleHost(u.hostname)) return url;
    u.searchParams.set('hl', 'en');
    return u.toString();
  } catch (e) {
    return url;
  }
}

export function hasEnglish(url) {
  try { return new URL(url).searchParams.get('hl') === 'en'; } catch (e) { return false; }
}

export function toPermittedHost(url) {
  try {
    const u = new URL(url);
    if (isGoogleHost(u.hostname) && !isPermittedHost(u.hostname)) {
      u.hostname = 'www.google.com';
      return u.toString();
    }
  } catch (e) { /* leave as is */ }
  return url;
}

/* One pasted line -> { input, url, kind, label, error } */
export function normalizeLine(raw) {
  const input = String(raw || '').trim();
  const out = { input, url: '', kind: '', label: '', error: '' };
  if (!input || input.startsWith('#')) return null;

  let text = input.replace(/^<|>$/g, '');
  // Links pasted without a scheme ("maps.app.goo.gl/abc", "www.google.com/maps/...")
  if (!/^[a-z]+:\/\//i.test(text) &&
      /^(www\.|maps\.)?(google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl|g\.page|g\.co|search\.google\.com)\//i.test(text)) {
    text = 'https://' + text;
  }

  let u = null;
  if (/^https?:\/\//i.test(text)) {
    try { u = new URL(text); } catch (e) { u = null; }
  }

  if (!u) {
    if (/^https?:\/\//i.test(text)) {
      out.error = 'Not a readable link';
      return out;
    }
    // Plain words: a Maps search, which works when it lands on one place.
    out.kind = 'search';
    out.label = text;
    out.url = 'https://www.google.com/maps/search/' + encodeURIComponent(text);
    return out;
  }

  const host = u.hostname.toLowerCase();

  if (SHORT_HOSTS.includes(host)) {
    if (host === 'goo.gl' && !u.pathname.startsWith('/maps')) {
      out.error = 'goo.gl link that is not a Maps link';
      return out;
    }
    out.kind = 'short';
    out.url = u.toString();
    return out;
  }

  if (host === 'search.google.com') {
    const pid = u.searchParams.get('placeid');
    if (pid) {
      out.kind = 'placeid';
      out.url = 'https://www.google.com/maps/place/?q=place_id:' + encodeURIComponent(pid);
      return out;
    }
    out.error = 'search.google.com link without a placeid';
    return out;
  }

  if (!isGoogleHost(host)) {
    out.error = 'Not a Google Maps link';
    return out;
  }

  // Google Search review popup: ...#lrd=0xAAA:0xBBB,1,,,
  const lrd = (u.hash + '&' + u.search).match(/lrd=(0x[0-9a-f]+:0x[0-9a-f]+)/i);
  if (lrd && !u.pathname.startsWith('/maps')) {
    const cid = cidFromFeatureId(lrd[1]);
    if (cid) {
      out.kind = 'cid';
      out.url = 'https://www.google.com/maps?cid=' + cid;
      return out;
    }
  }

  const cid = u.searchParams.get('cid');
  if (cid && /^\d+$/.test(cid)) {
    out.kind = 'cid';
    out.url = 'https://www.google.com/maps?cid=' + cid;
    return out;
  }

  if (u.pathname.startsWith('/maps')) {
    out.kind = /!9m1!1b1|\/reviews/.test(u.href) ? 'reviews' : 'place';
    if (u.pathname.startsWith('/maps/search/')) out.kind = 'search';
    u.hash = '';
    out.url = toPermittedHost(u.toString());
    const nm = u.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (nm) {
      try { out.label = decodeURIComponent(nm[1].replace(/\+/g, ' ')); } catch (e) { out.label = nm[1]; }
    }
    return out;
  }

  out.error = 'Google link that is not a Maps place (open the business on Maps and copy that link)';
  return out;
}

export function parseInput(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(normalizeLine)
    .filter(Boolean);
}
