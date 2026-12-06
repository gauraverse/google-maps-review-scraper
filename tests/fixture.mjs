// Mock Google Maps pages that mimic the DOM classes and behaviours the
// worker relies on: Reviews tab, sort menu, lazy-loading on scroll,
// "More" buttons, owner replies, star-only reviews, optional card recycling.

export function reviewData(cfg) {
  const out = [];
  for (let i = 0; i < cfg.loadable; i++) {
    const long = i % 3 === 0;
    const starOnly = i % 11 === 5;
    const base = `Review ${i} for ${cfg.name}. `;
    const full = starOnly ? '' : (long ? base + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(10) + `END-${i}` : base + `Short and sweet END-${i}`);
    const units = ['a day ago', '3 days ago', '2 weeks ago', 'a month ago', '4 months ago', 'a year ago', '2 years ago'];
    const guide = i % 2 === 0;
    out.push({
      contrib: String(500000 + i),
      meta: guide ? `Local Guide · ${i + 2} reviews · ${i * 3} photos` : (i % 3 ? `${i + 1} reviews` : '1 review'),
      edited: i % 5 === 2,
      replyRel: i % 8 === 0 ? 'Edited 2 years ago' : '2 years ago',
      id: `R${cfg.tag}${String(i).padStart(4, '0')}`,
      author: `Author ${cfg.tag}-${i}`,
      rating: (i % 5) + 1,
      relative: units[Math.min(units.length - 1, Math.floor(i / Math.max(1, cfg.loadable / units.length)))],
      full,
      long,
      reply: i % 4 === 0 ? `Thanks from the owner for review ${i}.<br><br>Support Team,<br>${cfg.name} Team` : '',
      photos: i % 6 === 0 ? 2 : 0,
      guide,
      likes: i % 7 === 0 ? 3 : (i % 3 === 1 ? 1 : 0),
      newestRank: i
    });
  }
  return out;
}

export function placePage(cfg) {
  const data = reviewData(cfg);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${cfg.name} - Google Maps</title>
<style>
 body{margin:0;font:14px Arial;display:flex;height:100vh}
 div[role=main]{width:420px;height:100vh;display:flex;flex-direction:column;border-right:1px solid #ccc}
 .m6QErb{flex:1;overflow-y:auto}
 .jftiEf{padding:12px;border-bottom:1px solid #eee;min-height:120px}
 .map{flex:1;background:#dde}
 [role=menu]{position:absolute;background:#fff;border:1px solid #999;top:160px;left:200px;z-index:9}
 [role=menuitemradio]{padding:6px 12px;cursor:pointer}
 .Tya61d{width:60px;height:60px;display:inline-block}
</style></head><body>
<div role="main" aria-label="${cfg.name}">
  <div id="head">
    <h1 class="DUwDvf">${cfg.name}</h1>
    ${cfg.listed ? `<div class="F7nice"><span><span aria-hidden="true">${cfg.rating}</span><span role="img" aria-label="${cfg.rating} stars"></span></span><span><span role="img" aria-label="${cfg.listed.toLocaleString('en-US')} reviews">(${cfg.listed.toLocaleString('en-US')})</span></span></div>` : ''}
    <button class="DkEaL">${cfg.category}</button>
    <button data-item-id="address" aria-label="Address: ${cfg.address}"><div class="Io6YTe">${cfg.address}</div></button>
    <div role="tablist">
      <button role="tab" aria-label="Overview of ${cfg.name}">Overview</button>
      ${cfg.listed ? `<button role="tab" id="revtab" aria-label="Reviews for ${cfg.name}"><div>Reviews</div></button>` : ''}
      <button role="tab" aria-label="About ${cfg.name}">About</button>
    </div>
  </div>
  <div id="content"><p>Overview content. A reviewer once wrote "great". 3 reviews nearby.</p></div>
</div>
<div class="map"></div>
<script>
const CFG = ${JSON.stringify(cfg)};
const DATA = ${JSON.stringify(data)};
window.__loadRequests = 0;
let order = 'relevant';
let list = [];
let loaded = 0, loading = false, removed = 0;
function ordered(){
  if (order === 'newest') return DATA.slice().sort((a,b)=>a.newestRank-b.newestRank);
  // deterministic "relevance" shuffle
  return DATA.slice().sort((a,b)=> ((a.newestRank*7919)%97) - ((b.newestRank*7919)%97) || a.newestRank-b.newestRank);
}
function cardHtml(r){
  const alt = !!CFG.altLayout;
  const shown = r.long ? r.full.slice(0,180) + '…' : r.full;
  const rel = (r.edited ? 'Edited ' : '') + r.relative;
  const photoUrl = (k) => 'https://lh5.googleusercontent.com/p/'+r.id+'-'+k+'=w300-h450-p-k-no';
  return '<div class="jftiEf fontBodyMedium" data-review-id="'+r.id+'" aria-label="'+r.author+'">' +
    '<img class="NBa7we" src="https://lh3.googleusercontent.com/a/'+r.id+'=w36-h36-p-rp-mo-br100">' +
    '<button class="'+(alt?'zzAuthor':'WEBjve')+'" data-href="https://www.google.com/maps/contrib/'+r.contrib+'/reviews?hl=en"><div class="d4r55">'+r.author+'</div>' +
    '<div class="'+(alt?'zzMeta':'RfnDt')+'">'+r.meta+'</div></button>' +
    '<span class="kvMYJc" role="img" aria-label="'+r.rating+' stars"></span><span class="rsqaWe">'+rel+'</span>' +
    (r.full ? '<div class="MyEned"><span class="wiI7pd">'+shown+'</span>'+(r.long?'<button class="w8nwRe" aria-label="See more">More</button>':'')+'</div>' : '') +
    (r.photos ? '<div>'+Array.from({length:r.photos},(_,k)=>'<button class="'+(alt?'zzPhoto':'Tya61d')+'" style="background-image: url(&quot;'+photoUrl(k)+'&quot;);"></button>').join('')+'</div>' : '') +
    (alt
      ? '<button aria-label="Like" jsaction="pane.wfvdle.thumbsUp"><span>'+(r.likes||'')+'</span></button><button aria-label="Share">Share</button>'
      : '<button class="GBkF3d" aria-label="Like" jsaction="pane.review.like"><span class="pkWtMe">'+(r.likes||'')+'</span></button><button aria-label="Share">Share</button>') +
    (r.reply ? (alt
      ? '<div class="zzReply"><div><span>Response from the owner</span> <span>'+r.replyRel+'</span></div><div class="wiI7pd">'+r.reply+'</div></div>'
      : '<div class="CDe7pd"><span>Response from the owner</span><span class="DZSIDd">'+r.replyRel+'</span><div class="wiI7pd">'+r.reply+'</div></div>') : '') +
    '</div>';
}
function appendPage(container, scroller){
  const src = ordered();
  const next = src.slice(loaded, loaded + 10);
  next.forEach(r => {
    const wrap = document.createElement('div');
    wrap.innerHTML = cardHtml(r);
    const card = wrap.firstChild;
    const more = card.querySelector('.w8nwRe');
    if (more) more.addEventListener('click', () => { card.querySelector('.wiI7pd').textContent = r.full; more.remove(); });
    container.appendChild(card);
  });
  loaded += next.length;
  if (CFG.virtualize) {
    const cards = container.querySelectorAll('.jftiEf');
    const extra = cards.length - 30;
    if (extra > 0) {
      let h = 0;
      for (let i = 0; i < extra; i++) { h += cards[i].offsetHeight; cards[i].remove(); }
      const sp = container.querySelector('.spacer');
      sp.style.height = (parseFloat(sp.style.height||'0') + h) + 'px';
    }
  }
}
function openReviews(){
  const content = document.getElementById('content');
  content.remove();
  const sc = document.createElement('div');
  sc.className = 'm6QErb DxyBCb kA9KIf dS8AEf';
  sc.innerHTML = '<div class="jANrlb"><div class="fontDisplayLarge">'+CFG.rating+'</div><div class="fontBodySmall">'+CFG.listed.toLocaleString('en-US')+' reviews</div></div>' +
    '<button aria-label="Sort reviews" data-value="Sort">Sort</button><div class="list"><div class="spacer"></div></div>';
  document.querySelector('div[role=main]').appendChild(sc);
  const container = sc.querySelector('.list');
  sc.querySelector('button[aria-label="Sort reviews"]').addEventListener('click', () => {
    const m = document.createElement('div');
    m.setAttribute('role','menu');
    m.innerHTML = ['Most relevant','Newest','Highest rating','Lowest rating'].map((t,i)=>'<div role="menuitemradio" aria-checked="'+(i===0)+'" data-index="'+i+'">'+t+'</div>').join('');
    document.body.appendChild(m);
    m.addEventListener('click', (e) => {
      const it = e.target.closest('[role=menuitemradio]'); if (!it) return;
      m.remove();
      setTimeout(() => {
        order = it.textContent === 'Newest' ? 'newest' : 'relevant';
        container.innerHTML = '<div class="spacer"></div>'; loaded = 0; sc.scrollTop = 0;
        appendPage(container, sc);
      }, 500);
    });
  });
  setTimeout(() => appendPage(container, sc), 400);
  sc.addEventListener('scroll', () => {
    if (loading || loaded >= DATA.length) return;
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 250) {
      loading = true; window.__loadRequests++;
      setTimeout(() => { appendPage(container, sc); loading = false; }, CFG.latency || 350);
    }
  });
}
const t = document.getElementById('revtab');
if (t) t.addEventListener('click', () => setTimeout(openReviews, 300));
</script></body></html>`;
}

export function resultsPage(q) {
  return `<!doctype html><html><head><title>${q} - Google Maps</title></head><body>
<div role="main" aria-label="Results for ${q}"><div role="feed">
<a class="hfpxzc" href="#1">One</a><a class="hfpxzc" href="#2">Two</a><a class="hfpxzc" href="#3">Three</a>
</div></div></body></html>`;
}

export const sorryPage = `<!doctype html><html><head><title>Sorry...</title></head><body>
<form id="captcha-form">Our systems have detected unusual traffic from your computer network.</form></body></html>`;

export function profilePage(id) {
  const n = parseInt(id, 10) - 500000;
  if (n === 4) return '<!doctype html><html><head><title>Google Maps</title></head><body><div role="main"><div>Loading…</div></div></body></html>';
  const priv = n % 7 === 3;
  const filler = 'Lorem ipsum filler about places this person visited. '.repeat(60);
  return `<!doctype html><html><head><title>Contributor ${id} - Google Maps</title></head><body>
<div role="main" aria-label="Contributions by Author ${n}"><h1>Author ${n}</h1>
${priv ? '<div>This is a private profile</div>' : `<div>Local Guide · Level ${3 + (n % 7)}</div><div>${(1000 + n * 37).toLocaleString('en-US')} points</div>
<div><span>${n + 2} reviews</span> · <span>${n * 5} ratings</span> · <span>${n * 3} photos</span></div>`}
<div class="list">${filler}<div>Other Place · 9,999 reviews · 8,888 points · Level 99</div></div>
</div></body></html>`;
}
