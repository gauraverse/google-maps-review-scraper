/* ============================================================
   Google Maps Review Scraper — page worker (v2)

   Injected by the dashboard into its worker tab after each listing
   loads. Waits for a "start" message, then:
     1. waits for the place to render and reads its details
     2. opens the Reviews tab, optionally sorts by Newest
     3. scrolls like a person: wheel-sized flicks, uneven pauses,
        the odd scroll-back, reading stops and micro-breaks
     4. clicks "More" on long reviews as they come into view
     5. reads cards as it goes (survives Google recycling cards)
     6. streams rows back to the dashboard, then reports done

   Reads the page only. Nothing leaves the browser.
   ============================================================ */

(function () {
  'use strict';

  if (window.__gmrvWorker) return;
  window.__gmrvWorker = true;

  const SEL = {
    card: 'div.jftiEf',
    cardAlt: 'div[data-review-id][aria-label]',
    author: '.d4r55',
    authorMeta: '.RfnDt',
    stars: '.kvMYJc',
    date: '.rsqaWe',
    dateAlt: '.xRkPPb',
    body: '.MyEned .wiI7pd',
    bodyAlt: '.wiI7pd',
    avatar: 'img.NBa7we',
    more: 'button.w8nwRe, button[aria-label="See more"]',
    ownerReply: '.CDe7pd',
    ownerReplyDate: '.DZSIDd',
    photo: 'button.Tya61d',
    likes: '.pkWtMe',
    placeName: 'h1.DUwDvf',
    category: 'button.DkEaL',
    address: 'button[data-item-id="address"]',
    ratingBox: 'div.F7nice'
  };

  const STOP = { stop: true };

  let A = null; // the active run: { token, cfg, paused, stopped, pausedAt }

  /* ---------- small tools ---------- */

  const raw = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
  const qa = (sel, ctx) => Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  const q = (sel, ctx) => (ctx || document).querySelector(sel);
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const between = (pair) => randInt(pair[0], pair[1]);
  const tri = (pair) => pair[0] + (pair[1] - pair[0]) * (Math.random() + Math.random()) / 2;

  function gauss() {
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // Reading/dwell times are right-skewed: mostly short, sometimes long.
  function logNormal(median, sigma) {
    return Math.min(median * 6, Math.max(median * 0.35, median * Math.exp(sigma * gauss())));
  }

  /* Sleep that honours Pause and Stop from the dashboard. Time spent paused
     does not count towards the wait. */
  async function hs(ms) {
    let end = Date.now() + ms;
    for (;;) {
      if (A.stopped) throw STOP;
      if (A.paused) {
        const t0 = Date.now();
        while (A.paused && !A.stopped) await raw(400);
        end += Date.now() - t0;
        continue;
      }
      const left = end - Date.now();
      if (left <= 0) return;
      await raw(Math.min(left, 250));
    }
  }

  async function waitFor(fn, timeout, every) {
    const end = Date.now() + timeout;
    for (;;) {
      let v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      if (Date.now() > end) return null;
      await hs(every || 400);
    }
  }

  function send(type, payload) {
    try {
      return chrome.runtime.sendMessage(Object.assign({
        channel: 'gmrv-worker', token: A && A.token, type: type
      }, payload || {})).catch(() => {});
    } catch (e) {
      return Promise.resolve();
    }
  }

  /* ---------- control from the dashboard ---------- */

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || msg.channel !== 'gmrv-ctl') return;
    if (msg.cmd === 'ping') {
      respond({ alive: true, busy: !!A, token: A ? A.token : null, href: location.href });
      return;
    }
    if (msg.cmd === 'profile') {
      readProfile(msg.timeout || 20000)
        .then(respond, (e) => respond({ ok: false, error: String(e && e.message ? e.message : e) }));
      return true; // answer arrives asynchronously
    }
    if (msg.cmd === 'start') {
      if (A) { respond({ ok: false, reason: 'busy' }); return; }
      A = { token: msg.token, cfg: msg.cfg, paused: false, stopped: false };
      respond({ ok: true });
      run().catch(() => {});
      return;
    }
    if (!A || msg.token !== A.token) { respond({ ok: false }); return; }
    if (msg.cmd === 'pause') A.paused = true;
    if (msg.cmd === 'resume') A.paused = false;
    if (msg.cmd === 'stop') { A.stopped = true; A.paused = false; }
    respond({ ok: true });
  });

  /* ---------- page structure ---------- */

  function mainPanel() {
    return q('div[role="main"]') || document.body;
  }

  function cards() {
    let list = qa(SEL.card);
    if (!list.length) {
      list = qa(SEL.cardAlt).filter((c) => !c.parentElement || !c.parentElement.closest(SEL.cardAlt));
    }
    return list;
  }

  function moreButtons(ctx) {
    return qa(SEL.more, ctx);
  }

  function placeReady() {
    return !!(q(SEL.placeName) || q('button[role="tab"]') || cards().length);
  }

  function resultsList() {
    const feed = q('div[role="feed"]');
    return !!(feed && !q(SEL.placeName) && qa('a.hfpxzc', feed).length > 1);
  }

  function pageText() {
    return (document.body && document.body.textContent) || '';
  }

  function digits(s) {
    const d = String(s || '').replace(/[^\d]/g, '');
    return d ? parseInt(d, 10) : null;
  }

  function featureId(href) {
    const m = String(href || '').match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i) ||
              String(href || '').match(/(0x[0-9a-f]{6,}:0x[0-9a-f]{6,})/i);
    return m ? m[1].toLowerCase() : '';
  }

  function readMeta() {
    const main = q('div[role="main"]');
    const h1 = q(SEL.placeName) || q('h1', main || document);
    let name = clean(h1 && h1.textContent);
    if (!name && main) name = clean(main.getAttribute('aria-label'));
    if (!name) name = clean(document.title.replace(/\s*-\s*Google Maps\s*$/i, ''));

    const addrBtn = q(SEL.address);
    let address = addrBtn ? clean(addrBtn.getAttribute('aria-label') || addrBtn.textContent) : '';
    address = address.replace(/^Address:\s*/i, '');

    let rating = '';
    const box = q(SEL.ratingBox);
    if (box) {
      const r = q('span[aria-hidden="true"]', box);
      const m = clean(r && r.textContent).match(/^(\d(?:[.,]\d)?)$/);
      if (m) rating = m[1].replace(',', '.');
    }

    return {
      name: name,
      category: clean((q(SEL.category) || {}).textContent),
      address: address,
      rating: rating,
      listed: readListedCount(),
      url: location.href,
      featureId: featureId(location.href)
    };
  }

  /* The listing's own total ("1,234 reviews"). Several places on the page
     show it; they should agree, so the largest believable one wins. */
  function readListedCount() {
    const root = mainPanel();
    const found = [];
    const box = q(SEL.ratingBox, root);
    if (box) {
      qa('[aria-label]', box).forEach((el) => {
        const m = (el.getAttribute('aria-label') || '').match(/([\d,.\s]+)\s+reviews?\b/i);
        if (m) found.push(digits(m[1]));
      });
      const t = clean(box.textContent).match(/\(([\d,.\s]+)\)/);
      if (t) found.push(digits(t[1]));
    }
    // Reviews tab summary: a short element whose whole text is "N reviews".
    // Reviewer lines like "3 reviews" live inside review cards — skip those.
    const leaves = qa('div, span', root).filter((el) =>
      el.children.length <= 1 && !el.closest('[data-review-id]') && !el.closest(SEL.card) &&
      !el.closest(SEL.authorMeta));
    for (let i = 0; i < leaves.length && i < 4000; i++) {
      const txt = clean(leaves[i].textContent);
      if (txt.length > 24) continue;
      const m = txt.match(/^([\d][\d,.\s]*)\s+reviews?$/i);
      if (m) found.push(digits(m[1]));
    }
    const good = found.filter((n) => n !== null && n >= 0 && n < 10000000);
    return good.length ? Math.max.apply(null, good) : null;
  }

  function findScroller() {
    let node = cards()[0];
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (/(auto|scroll|overlay)/.test(style.overflowY) &&
          node.scrollHeight > node.clientHeight + 40) {
        return node;
      }
      node = node.parentElement;
    }
    const cands = qa('div').filter((d) => {
      const s = getComputedStyle(d);
      return /(auto|scroll|overlay)/.test(s.overflowY) && d.querySelector(SEL.card + ',' + SEL.cardAlt);
    });
    cands.sort((a, b) => b.scrollHeight - a.scrollHeight);
    return cands[0] || null;
  }

  /* ---------- reading one card ---------- */
  // Every field has a primary selector (Google's current class) and a
  // fallback that relies on visible text or structure instead, so one class
  // rename does not silently empty a whole column.

  // The owner's reply block. Primary: .CDe7pd. Fallback: the element that
  // holds the "Response from the owner" heading.
  function replyNode(card) {
    const direct = q(SEL.ownerReply, card);
    if (direct) return direct;
    const head = qa('span, div', card).find((e) =>
      e.children.length === 0 && /^response from the owner$/i.test(clean(e.textContent)));
    if (!head) return null;
    let node = head.parentElement;
    // climb until the block holds more than the heading and its date
    for (let i = 0; i < 4 && node && node !== card; i++) {
      const rest = clean(node.textContent)
        .replace(/response from the owner/i, '')
        .replace(/(edited\s+)?(\d+|an?|one)\s+\w+\s+ago/i, '').trim();
      if (rest.length > 0) return node;
      node = node.parentElement;
    }
    return null;
  }

  // Review body and owner reply share a class name, so the reply is excluded
  // explicitly — otherwise the owner's words become the customer's review.
  function bodyNode(card, reply) {
    const nodes = qa(SEL.body, card).concat(qa(SEL.bodyAlt, card));
    for (const n of nodes) {
      if (n.closest(SEL.ownerReply)) continue;
      if (reply && reply.contains(n)) continue;
      return n;
    }
    return null;
  }

  // Keeps the writer's own line breaks (innerText turns <br> into \n). If
  // textContent holds more characters — text clamped by CSS — that wins.
  function fullText(node) {
    if (!node) return '';
    const norm = (s) => String(s || '').replace(/\r/g, '')
      .replace(/[ \t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const visible = norm(node.innerText);
    const whole = norm(node.textContent);
    const bare = (s) => s.replace(/\s+/g, '');
    return bare(whole).length > bare(visible).length ? whole : visible;
  }

  // "1,234" -> 1234 ; "1.2K" -> 1200 ; "" -> null
  function count(s) {
    const m = String(s || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([KkMm])?/);
    if (!m) return null;
    let n = parseFloat(m[1]);
    if (m[2]) n *= /k/i.test(m[2]) ? 1000 : 1000000;
    return Math.round(n);
  }

  function readId(card) {
    if (!card) return '';
    if (card.getAttribute('data-review-id')) return card.getAttribute('data-review-id');
    const holder = q('[data-review-id]', card);
    return holder ? holder.getAttribute('data-review-id') : '';
  }

  function readRating(card) {
    const tries = [q(SEL.stars, card), q('[role="img"][aria-label*="star" i]', card)];
    for (const el of tries) {
      if (!el) continue;
      const m = (el.getAttribute('aria-label') || '').match(/([0-9](?:[.,][0-9])?)/);
      if (m) return Math.round(parseFloat(m[1].replace(',', '.')));
    }
    // Hotel-style cards: "4/5"
    const span = qa('span', card).find((s) => /^\s*[1-5]\s*\/\s*5\s*$/.test(s.textContent));
    if (span) return parseInt(span.textContent, 10);
    return ''; // unreadable — left blank rather than guessed
  }

  function readRelative(card, reply) {
    const el = q(SEL.date, card) || q(SEL.dateAlt, card);
    if (el && !(reply && reply.contains(el))) return clean(el.textContent);
    const span = qa('span', card).find((s) =>
      !(reply && reply.contains(s)) && s.children.length === 0 &&
      /\bago\b/i.test(s.textContent) && s.textContent.length < 40);
    return span ? clean(span.textContent) : '';
  }

  function readAvatar(card) {
    const img = q(SEL.avatar, card);
    if (!img || !img.src) return '';
    return img.src.replace(/=[swh]\d+[^"']*$/, '=s128-c');
  }

  // Reviewer block: link to their contributor profile, and the line under the
  // name — "1 review" or "Local Guide · 2 reviews · 48 photos".
  function readReviewer(card, reply) {
    let metaEl = q(SEL.authorMeta, card);
    if (!metaEl || (reply && reply.contains(metaEl))) {
      metaEl = qa('div, span', card).find((e) =>
        e.children.length === 0 && !(reply && reply.contains(e)) &&
        /^(local guide\b.*|[\d,.]+[KkMm]?\s+reviews?\b.*)$/i.test(clean(e.textContent)) &&
        clean(e.textContent).length < 80) || null;
    }
    const meta = clean(metaEl && metaEl.textContent);

    const link = q('[data-href*="/contrib/"]', card) || q('a[href*="/contrib/"]', card);
    const rawUrl = link ? (link.getAttribute('data-href') || link.getAttribute('href') || '') : '';
    const id = (rawUrl.match(/\/contrib\/(\d+)/) || [])[1] || '';
    const pick = (re) => { const m = meta.match(re); return m ? count(m[1]) : null; };
    const reviews = pick(/([\d,.]+[KkMm]?)\s*reviews?\b/i);
    const photos = pick(/([\d,.]+[KkMm]?)\s*photos?\b/i);
    return {
      author_meta: meta,
      local_guide: /local guide/i.test(meta),
      reviewer_reviews: reviews === null ? '' : reviews,
      reviewer_photos: photos === null ? (meta ? 0 : '') : photos,
      contrib_id: id,
      author_url: id ? 'https://www.google.com/maps/contrib/' + id : rawUrl.replace(/\?.*$/, '')
    };
  }

  // Thumbs-up count. Primary: .pkWtMe. Fallback: the like button itself,
  // whose label or text carries the number. A like button with no number
  // means nobody has liked it yet: 0.
  function readLikes(card, reply) {
    const mine = (el) => !(reply && reply.contains(el));
    for (const el of qa(SEL.likes, card)) {
      if (!mine(el)) continue;
      const n = count(el.textContent);
      if (n !== null) return n;
    }
    const btns = qa('button', card).filter((b) => mine(b) && (
      /(^|\s)(like|likes|helpful)\b/i.test(b.getAttribute('aria-label') || '') ||
      /thumbsup|thumbs_up|thumbs-up|vote/i.test(b.getAttribute('jsaction') || '')));
    for (const b of btns) {
      const lab = b.getAttribute('aria-label') || '';
      const m = lab.match(/([\d,.]+[KkMm]?)\s*(likes?|people|found)/i);
      if (m) return count(m[1]);
      const txt = clean(b.textContent);
      if (txt && txt.length < 8 && /\d/.test(txt)) return count(txt);
    }
    return btns.length ? 0 : '';
  }

  // Review photos, as full-size links. Primary: button.Tya61d backgrounds.
  // Fallbacks: any background-image or <img> from Google's photo hosts that
  // is not the reviewer's avatar and not inside the owner's reply.
  function bigPhoto(u) {
    u = String(u || '').replace(/&quot;/g, '').replace(/^["']|["']$/g, '').trim();
    return /=[\w-]+$/.test(u) ? u.replace(/=[\w-]+$/, '=s1600') : u;
  }
  function isPhotoUrl(u) {
    return /^https:\/\/[^/]*(googleusercontent|ggpht)\.com\//.test(u) && !/\/a\/|\/a-\//.test(u);
  }
  function readPhotos(card, reply) {
    const urls = [];
    const add = (u) => {
      if (!u || !isPhotoUrl(u)) return;
      const big = bigPhoto(u);
      if (!urls.includes(big)) urls.push(big);
    };
    const bg = (el) => ((el.getAttribute('style') || '').match(/url\((?:&quot;|["'])?([^"')&]+)/) || [])[1];
    qa(SEL.photo, card).forEach((b) => add(bg(b)));
    if (!urls.length) {
      qa('[style*="background-image"]', card).forEach((el) => {
        if (!(reply && reply.contains(el))) add(bg(el));
      });
      qa('img', card).forEach((img) => {
        if (img.matches(SEL.avatar) || (reply && reply.contains(img))) return;
        add(img.getAttribute('src'));
      });
    }
    return urls;
  }

  function readReply(card, reply) {
    if (!reply) return { text: '', rel: '' };
    let text = fullText(q(SEL.bodyAlt, reply));
    if (!text) {
      text = fullText(reply)
        .replace(/^response from the owner\s*/i, '')
        .replace(/^(edited\s+)?(\d+|an?|one)\s+\w+\s+ago\s*/i, '');
    }
    let rel = clean((q(SEL.ownerReplyDate, reply) || {}).textContent);
    if (!rel) {
      const m = clean(reply.textContent).match(/response from the owner\s+((?:edited\s+)?(?:\d+|an?|one)\s+\w+\s+ago)/i);
      if (m) rel = m[1];
    }
    return { text, rel };
  }

  function readCard(card) {
    const authorRaw = (q(SEL.author, card) || {}).textContent || card.getAttribute('aria-label') || '';
    const author = clean(authorRaw);
    if (!author) return null;

    const reply = replyNode(card);
    const text = fullText(bodyNode(card, reply));
    const relative = readRelative(card, reply);
    const who = readReviewer(card, reply);
    const own = readReply(card, reply);
    const photos = readPhotos(card, reply);

    return Object.assign({
      google_id: readId(card),
      author: author,
      rating: readRating(card),
      relative: relative,
      posted: relative.replace(/^edited\s+/i, ''),
      edited: /^edited\b/i.test(relative),
      text: text,
      avatar: readAvatar(card),
      photos: photos,
      photos_count: photos.length,
      likes: readLikes(card, reply),
      translated: /translated by google/i.test(card.textContent || ''),
      owner_reply: own.text,
      owner_reply_relative: own.rel
    }, who);
  }

  /* ---------- a reviewer's contributor profile ---------- */
  // Opened by the dashboard at google.com/maps/contrib/<id>/reviews. The
  // header carries "Local Guide · Level 7", points and contribution counts.
  // Read by visible text rather than class names, from the header area only
  // (the first part of the panel), so numbers in the reviews below it are
  // not mistaken for the reviewer's own totals.
  async function readProfile(timeout) {
    const end = Date.now() + timeout;
    const panelText = () => {
      const main = q('div[role="main"]');
      return main ? (main.innerText || '') : '';
    };
    let txt = '';
    while (Date.now() < end) {
      txt = panelText();
      if (txt.length > 30 && /local guide|level\s+\d|points|contribution|reviews?\b|ratings?\b|private/i.test(txt)) break;
      await raw(500);
    }
    await raw(randInt(1400, 3200)); // settle, and read like a person would
    const main = q('div[role="main"]') || document.body;
    const all = (main.innerText || '').replace(/\u00a0/g, ' ');
    const head = all.slice(0, 2500);
    const num = (re) => { const m = head.match(re); return m ? count(m[1]) : ''; };
    const N = '([\\d,.]+[KkMm]?)';
    const out = {
      ok: true,
      name: clean((q('h1', main) || {}).textContent) || clean(main.getAttribute && main.getAttribute('aria-label')),
      local_guide: /local guide/i.test(head),
      level: num(/\blevel\s+(\d{1,2})\b/i),
      points: num(new RegExp(N + '\\s+points?\\b', 'i')),
      reviews: num(new RegExp(N + '\\s+reviews?\\b', 'i')),
      ratings: num(new RegExp(N + '\\s+ratings?\\b', 'i')),
      photos: num(new RegExp(N + '\\s+photos?\\b', 'i')),
      videos: num(new RegExp(N + '\\s+videos?\\b', 'i')),
      answers: num(new RegExp(N + '\\s+answers?\\b', 'i')),
      edits: num(new RegExp(N + '\\s+edits?\\b', 'i')),
      places_added: num(new RegExp(N + '\\s+places?\\s+added\\b', 'i')),
      contributions: num(new RegExp(N + '\\s+contributions?\\b', 'i')),
      private: /private profile|hasn['’]t (shared|posted)|has not (shared|posted)/i.test(head),
      url: location.href.replace(/\?.*$/, '')
    };
    out.found = out.level !== '' || out.points !== '' || out.reviews !== '' || out.private;
    if (!out.found) {
      out.snapshot = { url: location.href, title: document.title, html: (main.outerHTML || '').slice(0, 600000) };
    }
    return out;
  }

  /* ---------- the harvest store ---------- */

  const store = new Map();   // key -> row
  const dirty = new Set();
  const seenCards = new WeakSet();
  const stats = { expanded: 0, steps: 0, breaks: 0, readPauses: 0, backScrolls: 0, nudges: 0, hiddenMs: 0 };

  const blank = (v) => v === '' || v === null || v === undefined || v === false ||
    (Array.isArray(v) && v.length === 0) || v === 0;

  function keyOf(r) {
    if (r.google_id) return r.google_id;
    if (r.text) return 'k:' + r.author.toLowerCase() + '|' + r.text.slice(0, 80).toLowerCase();
    return 'k:' + r.author.toLowerCase() + '|' + r.rating + '|' + r.relative;
  }

  function upsert(r) {
    const k = keyOf(r);
    const prev = store.get(k);
    if (!prev) {
      store.set(k, r);
      dirty.add(k);
      return;
    }
    let changed = false;
    const next = Object.assign({}, prev);
    if ((r.text || '').length > (prev.text || '').length) { next.text = r.text; changed = true; }
    if ((r.owner_reply || '').length > (prev.owner_reply || '').length) { next.owner_reply = r.owner_reply; changed = true; }
    if ((r.photos || []).length > (prev.photos || []).length) { next.photos = r.photos; next.photos_count = r.photos.length; changed = true; }
    if (typeof r.likes === 'number' && r.likes > (Number(prev.likes) || 0)) { next.likes = r.likes; changed = true; }
    for (const f of Object.keys(r)) {
      if (blank(next[f]) && !blank(r[f])) {
        next[f] = r[f];
        changed = true;
      }
    }
    if (changed) { store.set(k, next); dirty.add(k); }
  }

  // New cards always; already-seen cards only when near the viewport (they
  // may have just been expanded). Everything, when `all` is set.
  function harvest(scroller, all) {
    const box = scroller ? scroller.getBoundingClientRect() : null;
    for (const card of cards()) {
      if (!all && box && seenCards.has(card)) {
        const cr = card.getBoundingClientRect();
        if (cr.bottom < box.top - 120 || cr.top > box.bottom + 120) continue;
      }
      seenCards.add(card);
      try {
        const r = readCard(card);
        if (r) upsert(r);
      } catch (e) { /* one odd card is not worth stopping for */ }
    }
  }

  let lastFlush = 0;
  async function flush(force) {
    if (!dirty.size) return;
    if (!force && dirty.size < 40 && Date.now() - lastFlush < 4000) return;
    const rows = [];
    dirty.forEach((k) => rows.push(Object.assign({ _key: k }, store.get(k))));
    dirty.clear();
    lastFlush = Date.now();
    await send('rows', { rows: rows });
  }

  /* ---------- human-ish actions ---------- */

  // One flick of the wheel: a few ~100px notches, each eased over a few frames.
  async function flick(sc, notches, dir) {
    for (let n = 0; n < notches; n++) {
      if (A.stopped) throw STOP;
      const px = randInt(85, 125) * dir;
      const frames = randInt(4, 7);
      for (let f = 0; f < frames; f++) {
        sc.scrollTop += px / frames;
        await raw(randInt(11, 19));
      }
      if (n < notches - 1) await raw(randInt(25, 90));
    }
  }

  function atBottom(sc) {
    return sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 30;
  }

  async function humanClick(el, P) {
    await hs(randInt(120, 420));
    try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {}
    el.click();
    await hs(between(P.look) / 3);
  }

  // Opens every "More" from the top of the list down to just below the
  // viewport — including ones a long flick skipped past, which a recycling
  // list might otherwise drop before they are read. Their cards are re-read.
  async function expandVisible(sc, P) {
    // Register any new cards first, in page order, so the file keeps
    // Google's order even when a long review is expanded before its
    // neighbours are read.
    harvest(sc, false);
    const box = sc.getBoundingClientRect();
    const btns = moreButtons(sc).filter((b) => {
      if (b.__gmrvDone || !b.isConnected) return false;
      const r = b.getBoundingClientRect();
      return r.height > 0 && r.top < box.bottom + 300;
    });
    const touched = [];
    for (const b of btns) {
      b.__gmrvDone = true;
      const card = b.closest(SEL.card) || b.closest(SEL.cardAlt);
      try { b.click(); stats.expanded++; } catch (e) {}
      if (card) touched.push(card);
      await hs(tri(P.clickGap));
    }
    for (const card of touched) {
      try { const r = readCard(card); if (r) upsert(r); } catch (e) {}
    }
    return btns.length;
  }

  /* ---------- steps ---------- */

  function progress(phase, note) {
    send('progress', {
      phase: phase,
      note: note || '',
      cards: cards().length,
      captured: store.size,
      expanded: stats.expanded,
      hidden: document.hidden
    });
  }

  async function openReviews(P) {
    if (cards().length) return true;

    const tabs = qa('button[role="tab"]').filter((b) =>
      /\breviews?\b/i.test((b.getAttribute('aria-label') || '') + ' ' + b.textContent));
    const fallbacks = qa('button[jsaction*="moreReviews"], button[aria-label*="reviews" i]')
      .filter((b) => b.offsetParent !== null && !/write|search/i.test(b.getAttribute('aria-label') || ''));
    const candidates = tabs.concat(fallbacks);

    for (const btn of candidates.slice(0, 4)) {
      await humanClick(btn, P);
      const ok = await waitFor(() => cards().length > 0, 15000);
      if (ok) return true;
    }
    return false;
  }

  async function sortNewest(P) {
    const btn = q('button[aria-label="Sort reviews"]') || q('button[data-value="Sort"]') ||
      qa('button').find((b) => /^sort\b/i.test(clean(b.getAttribute('aria-label') || b.textContent)));
    if (!btn) return 'not available';

    const before = readId(cards()[0]);
    await humanClick(btn, P);
    const items = await waitFor(() => {
      const list = qa('[role="menuitemradio"]').filter((i) => i.offsetParent !== null || i.getClientRects().length);
      return list.length ? list : null;
    }, 6000, 250);
    if (!items) return 'menu did not open';

    let item = items.find((i) => /newest/i.test(i.textContent));
    if (!item && items.length === 4) item = items[1]; // Relevant, Newest, Highest, Lowest
    if (!item) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return 'option missing';
    }
    if (item.getAttribute('aria-checked') === 'true') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return 'newest';
    }
    await hs(randInt(350, 1000));
    item.click();
    // The list reloads; the first card changing is the signal. If the newest
    // review was already first, the wait simply times out.
    await waitFor(() => {
      const c = cards()[0];
      return c && readId(c) !== before;
    }, 8000, 300);
    await waitFor(() => cards().length > 0, 8000, 300);
    await hs(randInt(1200, 2600));
    return 'newest';
  }

  async function scrollAll(sc, P, cfg, listed) {
    let lastCount = cards().length;
    let stalls = 0;
    let hiddenSince = 0;
    let nextBreakAt = between(P.breakEvery);
    const target = cfg.maxReviews > 0 ? cfg.maxReviews : Infinity;
    let lastPaint = 0;

    for (let step = 0; step < 40000; step++) {
      stats.steps++;

      // Now and then, scroll back up a little — re-reading something.
      if (Math.random() < P.backScrollProb && sc.scrollTop > 900) {
        stats.backScrolls++;
        await flick(sc, randInt(1, 3), -1);
        await hs(logNormal(P.dwellMedian * 0.7, P.dwellSigma));
      }

      await flick(sc, between(P.notches), 1);
      await expandVisible(sc, P);
      harvest(sc, false);

      await hs(logNormal(P.dwellMedian, P.dwellSigma));
      if (Math.random() < P.readPauseProb) {
        stats.readPauses++;
        await hs(tri(P.readPause));
      }

      const now = cards().length;
      if (now > lastCount) {
        lastCount = now;
        stalls = 0;
        hiddenSince = 0;
      } else if (atBottom(sc)) {
        // A hidden tab loads slowly or not at all, so stalls only count while
        // the tab is visible. If it stays hidden for 4 minutes, give up and
        // let the coverage check flag it.
        if (document.hidden) {
          if (!hiddenSince) hiddenSince = Date.now();
          stats.hiddenMs += 1000;
          if (Date.now() - hiddenSince > 240000) { progress('loading', 'Tab hidden too long'); break; }
          await hs(1500);
        } else {
          hiddenSince = 0;
          stalls++;
          if (listed !== null && now >= listed) break; // everything Google listed is here
          if (stalls === Math.ceil(P.stallLimit / 2)) {
            // A person who sees the spinner hang scrolls up and back down.
            stats.nudges++;
            await flick(sc, randInt(4, 8), -1);
            await hs(randInt(700, 1600));
            await flick(sc, randInt(10, 16), 1);
          }
          if (stalls >= P.stallLimit) break;
          await hs(P.stallWait * (1 + stalls * 0.45) + randInt(0, 600));
        }
      }

      if (target !== Infinity) {
        const have = cfg.textOnly ? Array.from(store.values()).filter((r) => r.text).length : store.size;
        if (have >= target) break;
      }

      if (store.size >= nextBreakAt) {
        stats.breaks++;
        const ms = tri(P.microBreak);
        progress('break', 'Short break, ' + Math.round(ms / 1000) + 's');
        await flush(true);
        await hs(ms);
        nextBreakAt = store.size + between(P.breakEvery);
      }

      await flush(false);
      if (Date.now() - lastPaint > 1500) {
        lastPaint = Date.now();
        progress('loading', listed !== null ? (now + ' of ' + listed + ' loaded') : (now + ' loaded'));
      }
    }
  }

  async function finalSweep(sc, P) {
    // Anything not expanded on the way down: the text is already on the page,
    // so these are quicker but still spaced out.
    let pending = moreButtons(sc || document).filter((b) => !b.__gmrvDone && b.isConnected);
    if (pending.length) progress('expanding', pending.length + ' long reviews left to open');
    for (const b of pending) {
      b.__gmrvDone = true;
      try { b.click(); stats.expanded++; } catch (e) {}
      await hs(randInt(40, 160));
    }
    if (pending.length) await hs(randInt(600, 1200));

    // Cards whose text still ends in an ellipsis get a targeted retry.
    for (let pass = 0; pass < 3; pass++) {
      const cut = cards().filter((card) => {
        const rep = replyNode(card);
        return /…\s*$/.test(fullText(bodyNode(card, rep))) || (rep && /…\s*$/.test(readReply(card, rep).text));
      });
      if (!cut.length) break;
      progress('expanding', cut.length + ' still truncated, retrying');
      for (const card of cut) {
        for (const btn of qa(SEL.more, card)) { try { btn.click(); stats.expanded++; } catch (e) {} }
        await hs(randInt(60, 180));
      }
      await hs(700 + pass * 500);
    }
  }

  function snapshot() {
    try {
      const html = (q('div[role="main"]') || document.body).outerHTML;
      return { url: location.href, title: document.title, html: html.slice(0, 1500000) };
    } catch (e) {
      return null;
    }
  }

  /* ---------- the run ---------- */

  async function run() {
    const cfg = A.cfg;
    const P = cfg.pace;
    const hb = setInterval(() => send('heartbeat', { hidden: document.hidden }), 8000);
    let meta = null;
    let sort = 'not requested';
    let scroller = null;

    try {
      progress('opening', 'Waiting for the listing');
      const ready = await waitFor(() => placeReady() || resultsList(), 30000);
      if (!ready) {
        const limited = /limited view of google maps/i.test(pageText());
        const err = new Error(limited
          ? 'Google is showing a "limited view" with reviews hidden. Sign in to Google in this Chrome profile, then retry.'
          : 'The listing did not load within 30 seconds.');
        err.code = limited ? 'limited-view' : 'not-loaded';
        throw err;
      }
      if (resultsList()) {
        const err = new Error('This search matched several places. Paste the exact Maps link for this business.');
        err.code = 'ambiguous';
        throw err;
      }

      await hs(tri(P.look));
      meta = readMeta();
      send('meta', { meta: meta });

      progress('reviews-tab', 'Opening the Reviews tab');
      const opened = await openReviews(P);
      if (!opened) {
        meta.listed = meta.listed === null ? readListedCount() : meta.listed;
        if (!meta.listed) {
          meta.listed = 0;
          await send('done', { meta: meta, stats: stats, sort: sort, note: 'No reviews on this listing' });
          return;
        }
        const limited = /limited view of google maps/i.test(pageText());
        const err = new Error(limited
          ? 'Google is showing a "limited view" with reviews hidden. Sign in to Google in this Chrome profile, then retry.'
          : 'Could not open the Reviews tab.');
        err.code = limited ? 'limited-view' : 'no-reviews-tab';
        throw err;
      }

      await hs(tri(P.look) / 2);
      const listedNow = readListedCount();
      if (listedNow !== null) meta.listed = listedNow;
      send('meta', { meta: meta });

      if (cfg.sortNewest) {
        progress('sorting', 'Sorting by newest');
        sort = await sortNewest(P);
      }

      scroller = findScroller();
      if (!scroller) {
        const err = new Error('Found reviews but not the panel that scrolls them. Google may have changed its layout.');
        err.code = 'no-scroller';
        throw err;
      }

      harvest(scroller, true);
      await flush(true);
      progress('loading', 'Loading reviews');
      await scrollAll(scroller, P, cfg, meta.listed);

      await finalSweep(scroller, P);
      progress('reading', 'Reading every card');
      harvest(scroller, true);
      await flush(true);

      const rows = Array.from(store.values());
      const truncated = rows.filter((r) => /…$/.test(r.text || '')).length;
      const coverage = meta.listed ? store.size / meta.listed : null;
      const wantSnap = cfg.debug && meta.listed && coverage !== null && coverage < cfg.coverageMin &&
        !(cfg.maxReviews > 0 && store.size >= cfg.maxReviews);

      await send('done', {
        meta: meta,
        stats: Object.assign({}, stats, { truncated: truncated, cardsOnPage: cards().length }),
        sort: sort,
        snapshot: wantSnap ? snapshot() : null
      });
    } catch (e) {
      try { harvest(scroller, true); } catch (x) {}
      await flush(true);
      if (e === STOP) {
        await send('done', { meta: meta || readMeta(), stats: stats, sort: sort, stopped: true });
      } else {
        await send('error', {
          code: e && e.code ? e.code : 'exception',
          message: e && e.message ? e.message : String(e),
          meta: meta,
          stats: stats,
          snapshot: A.cfg.debug ? snapshot() : null
        });
      }
    } finally {
      clearInterval(hb);
      A = null;
    }
  }
})();
