'use strict';
{
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'on') for (const [n, f] of Object.entries(v)) e.addEventListener(n, f);
    else if (k === 'data') Object.assign(e.dataset, v);
    else if (k in e && k !== 'style') e[k] = v; else if (v != null) e.setAttribute(k, v);
  }
  e.append(...kids.filter((x) => x != null)); return e;
};
const RING = 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z';
const ICON = {
  search: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.300 15.300L20.500 20.500',
  like: 'M12 20.5s-8-4.900-8.800-10.200C2.700 7 5 4.500 7.600 4.500c1.900 0 3.500 1.100 4.400 2.900.900-1.800 2.500-2.900 4.400-2.900 2.600 0 4.900 2.500 4.400 5.800C20 15.600 12 20.500 12 20.500z',
  know: 'M12 3.500l8.500 4.700-8.500 4.700-8.500-4.700zM3.500 12.300l8.500 4.700 8.500-4.700M3.500 16.200l8.500 4.700 8.500-4.700', hard: RING + 'M9.300 9.600a2.800 2.800 0 1 1 4.100 2.500c-1 .500-1.400 1-1.400 2M12 17v.010', less: RING + 'M8 12h8',
  note: 'M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z', save: 'M6 4h12v16.500l-6-4.800-6 4.800z', play: 'M8 5v14l11-7z', back: 'M15 5l-7 7 7 7', go: 'M9 5l7 7-7 7',
  sound: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', mute: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
};
const svgNS = 'http://www.w3.org/2000/svg';
const icon = (name) => { const s = document.createElementNS(svgNS, 'svg'), p = document.createElementNS(svgNS, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[name]); s.append(p); return s; };

/* ---------- saved on this phone ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('tangent.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tangent.' + k, JSON.stringify(v)); } catch { /* full or blocked */ } },
  del(k) { try { localStorage.removeItem('tangent.' + k); } catch { /* blocked */ } },
};
let S = Object.assign(Rank.blank(), store.get('state', {}));
let link = store.get('link', null); // {key, repo}
let feedInfo = store.get('feed', { batches: [], tuning: [] });
let posts = new Map(), dirty = store.get('dirty', false), lastSync = store.get('lastSync', 0), syncError = '';
let pushTimer = 0;
function changed() { S.updated = Date.now(); store.set('state', S); dirty = true; store.set('dirty', true); clearTimeout(pushTimer); pushTimer = setTimeout(push, 20000); }

/* ---------- GitHub ---------- */
class ApiError extends Error { constructor(status) { super('GitHub answered ' + status); this.status = status; } }
async function api(path, opt = {}, l = link) {
  const r = await fetch('https://api.github.com/' + path, { ...opt, cache: 'no-store', headers: { Authorization: 'Bearer ' + l.key, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opt.headers || {}) } });
  if (!r.ok) throw new ApiError(r.status);
  return r;
}
const file = (p, l = link) => `repos/${l.repo}/contents/${p.split('/').map(encodeURIComponent).join('/')}`;
const readJSON = async (p, l) => (await api(file(p, l), { headers: { Accept: 'application/vnd.github.raw+json' } }, l)).json();
const cacheName = 'tangent-posts';
async function batch(path) {
  const url = '_data/' + path;
  try { const c = await caches.open(cacheName), hit = await c.match(url); if (hit) return hit.json(); } catch { /* no cache here */ }
  if (!link) return [];
  const d = await readJSON(path);
  try { (await caches.open(cacheName)).put(url, new Response(JSON.stringify(d))); } catch { /* no cache here */ }
  return d;
}
const HOSTS = /^https:\/\/((?:upload|thumb)\.wikimedia\.org|images-assets\.nasa\.gov|www\.artic\.edu|images\.metmuseum\.org)\//;
const okMedia = (m) => m && ((m.type === 'svg' && /^\s*<svg[\s>]/.test(m.src || '')) || (['image', 'video'].includes(m.type) && HOSTS.test(m.src || '')));
const okPost = (p) => p && typeof p.id === 'string' && Array.isArray(p.path) && p.path.length && p.title && (p.form === 'reel' ? Array.isArray(p.scenes) && p.scenes.length && p.scenes.every(okMedia) : okMedia(p.media) && p.body);
async function loadPosts() {
  const wanted = new Set([...feedInfo.batches.slice(-200).map((b) => b.file), ...Object.values(S.saved).map((x) => x.file).filter(Boolean)]);
  let failed = 0;
  for (const f of wanted) {
    if ([...posts.values()].some((p) => p.file === f)) continue;
    try { for (const p of await batch(f)) if (okPost(p)) posts.set(p.id, Object.assign(p, { file: f })); } catch { failed++; }
  }
  return failed;
}
function retune() {
  // Claude has read a note in full: replace what the phone guessed with what Claude understood.
  for (const t of feedInfo.tuning || []) {
    if (!t.note || S.tuned[t.note]) continue;
    const n = S.notes.find((x) => x.id === t.note);
    if (n && n.guess) Rank.apply(S, n.guess, -1);
    Rank.apply(S, t); S.tuned[t.note] = 1; if (n) n.done = true; dirty = true;
  }
}
let syncing = null;
const sync = () => (syncing ||= (async () => {
  try {
    feedInfo = await readJSON('feed.json'); store.set('feed', feedInfo);
    if (!lastSync) { // first time on this phone: bring back earlier reactions
      try { const old = await readJSON('state/app.json'); if (old && old.v === 1 && old.updated > S.updated) S = Object.assign(Rank.blank(), old); } catch (e) { if (e.status !== 404) throw e; }
    }
    const failed = await loadPosts();
    retune(); store.set('state', S);
    syncError = failed ? 'Some posts could not be loaded. Trying again next time.' : '';
    if (!failed) { lastSync = Date.now(); store.set('lastSync', lastSync); }
    if (dirty) await push();
  } catch (e) { syncError = why(e); throw e; } finally { syncing = null; showSync(); }
})());
const why = (e) => (e.status === 401 ? 'GitHub no longer accepts the access key. Disconnect and paste a new one.' : e.status === 403 || e.status === 404 ? 'The access key cannot open that repository.' : e.status ? 'GitHub had a problem. Your reactions are safe on this phone.' : 'You are offline. Your reactions are safe on this phone.');
let pushing = false;
async function push() {
  if (!link || !dirty || pushing) return;
  pushing = true; clearTimeout(pushTimer);
  const sent = S.updated, body = btoa(encode(JSON.stringify(S)));
  try {
    for (let i = 0; i < 2; i++) {
      let sha; try { sha = (await (await api(file('state/app.json'))).json()).sha; } catch (e) { if (e.status !== 404) throw e; }
      try { await api(file('state/app.json'), { method: 'PUT', body: JSON.stringify({ message: 'Update reactions', content: body, sha, committer: { name: 'Tangent', email: 'tangent@users.noreply.github.com' } }) }); break; } catch (e) { if (i || ![409, 422].includes(e.status)) throw e; }
    }
    if (S.updated === sent) { dirty = false; store.set('dirty', false); }
    lastSync = Date.now(); store.set('lastSync', lastSync); syncError = '';
  } catch (e) { syncError = why(e); } finally { pushing = false; showSync(); }
}
function encode(str) { let o = ''; for (const b of new TextEncoder().encode(str)) o += String.fromCharCode(b); return o; }

/* ---------- toast ---------- */
let toastTimer = 0;
function toast(text, undo) {
  const t = $('toast'); if (!text) { t.hidden = true; return; }
  t.firstElementChild.textContent = text; t.lastElementChild.hidden = !undo; t.lastElementChild.onclick = () => { t.hidden = true; undo && undo(); };
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}

/* ---------- actions shared by posts and reels ---------- */
const ACTS = [['like', 'Like', 'Like, show more like this'], ['know', 'Deeper', 'Explain this deeper'], ['hard', 'Too hard', 'Too hard, keep it simpler later'], ['note', 'Write', 'Write what should change'], ['save', 'Save', 'Save']];
const deeperOf = (p) => [...posts.values()].find((x) => x.follows === p.id && (x.level || 2) >= (p.level || 2));
const isOn = (a, p) => (a === 'like' ? !!S.liked[p.id] : a === 'save' ? !!S.saved[p.id] : a === 'know' ? S.lv[p.id] === 1 : a === 'hard' ? S.lv[p.id] === -1 : a === 'less' ? !!S.less[p.id] : false);
// The feed is ordered by your taste as it was when you opened the app, so a like never reshuffles
// what you are looking at. Coming back to the app, a note, or the Topics page brings it up to date.
let taste = null;
const TASTE = ['weights', 'levels', 'liked', 'lv', 'less', 'seen'];
function freshTaste() { taste = JSON.parse(JSON.stringify(Object.fromEntries(TASTE.map((k) => [k, S[k]])))); taste.ready = -1; }
// The share of the feed each topic gets, worked out once per visit.
function sharesNow() {
  if (!taste) freshTaste();
  if (posts.size && !S.ema && Rank.unlike(S, learning())) { freshTaste(); changed(); }
  if (taste.ready !== posts.size) {
    taste.sh = Rank.shares(taste, learning(), today()); taste.news = Rank.news(taste, live(), today()); taste.ready = posts.size;
    S.shares = Object.fromEntries([...taste.sh.top, ...taste.sh.sub].map(([k, v]) => [k, Math.round(v * 1000) / 10])); // for the nightly batch
  }
  return taste.sh;
}
// Topics added by hand whose first posts haven't been seen yet: those posts come first.
function freshTopics() {
  const keys = Object.keys(S.mine).filter((k) => !S.gone[k]); if (!keys.length) return [];
  const met = Object.keys(S.seen).map((id) => posts.get(id)).filter(Boolean);
  return keys.filter((k) => !met.some((p) => Rank.key(p.path, k.split(' > ').length) === k));
}
function choose(pool, recent) {
  const sh = sharesNow(), v = { ...S, ...taste, seen: S.seen, fresh: freshTopics() }, past = Object.keys(S.seen).slice(-60).map((id) => posts.get(id)).filter((p) => p && p.path[0] !== 'News').map((p) => p.path[0]);
  const p = Rank.next(v, pool, recent, sh, past); S.slot = v.slot; return p;
}
// "Not interested" is the one tap that counts straight away, and only for its own subject.
function shift(before) { if (!taste) return; const was = JSON.parse(before).weights; for (const k of new Set([...Object.keys(was), ...Object.keys(S.weights)])) { const d = (S.weights[k] || 0) - (was[k] || 0); if (d) taste.weights[k] = (taste.weights[k] || 0) + d; } taste.ready = -1; }
function act(a, p) {
  if (a === 'note') return openNote(p);
  // The deeper part may already be here: open it instead of asking again.
  if (a === 'know') { const next = deeperOf(p); if (next) { if (S.lv[p.id] !== 1) { Rank.react(S, 'know', p); changed(); paint(p); } return openDetail(next); } }
  const before = JSON.stringify(S), say = Rank.react(S, a, p);
  const less = () => { if (a === 'less') queueStale(); };
  if (a === 'less') shift(before);
  changed(); paint(p); less();
  if (say) toast(say, () => { const at = S.seen, now = JSON.stringify(S); S = JSON.parse(before); Object.assign(S.seen, at); if (a === 'less') shift(now); changed(); paint(p); less(); });
}
function paint(p) {
  for (const box of document.querySelectorAll(`[data-post="${CSS.escape(p.id)}"]`)) for (const b of box.querySelectorAll('[data-a]')) {
    const on = isOn(b.dataset.a, p); b.classList.toggle('on', on); if (b.dataset.a !== 'note') b.setAttribute('aria-pressed', on);
    if (b.dataset.a === 'save') b.lastElementChild.textContent = on ? 'Saved' : 'Save';
  }
}
const actions = (p) => ACTS.map(([a, t, label]) => el('button', { type: 'button', 'aria-label': label, data: { a }, on: { click: () => act(a, p) } }, icon(a), el('span', { textContent: t })));
const lessBtn = (p) => el('button', { type: 'button', className: 'less', 'aria-label': 'Not interested, show less of this', data: { a: 'less' }, on: { click: () => act('less', p) } }, icon('less'));

/* ---------- media ---------- */
const src = (m) => (m.type === 'svg' ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(m.src.includes('xmlns=') ? m.src : m.src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')) : m.src);
function picture(m, lazy) {
  const i = el('img', { alt: m.alt || '', decoding: 'async', draggable: false });
  if (lazy) i.loading = 'lazy';
  if (m.type === 'image' && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(m.src)) i.crossOrigin = 'anonymous';
  if (m.pos) i.style.objectPosition = m.pos;
  i.src = src(m); return i;
}
const cover = (p) => (p.form === 'reel' ? p.scenes.find((s) => s.type !== 'video') || (p.poster && { type: 'image', src: p.poster, alt: '' }) : p.media);
function sources(p) {
  const d = el('div', { className: 'src' });
  for (const s of p.sources || []) if (/^https:\/\//.test(s.url || '')) d.append(el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', textContent: s.title }), el('br'));
  const c = p.form === 'reel' ? '' : p.media.credit; if (c) d.append((p.media.type === 'svg' ? '' : 'Image: ') + c);
  return d;
}
const dateOf = (iso) => new Date(iso + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

// Say what is being taught: "Physics · Uncertainty".
const naming = (p) => p.path[0] + (p.path.length > 1 ? ' · ' + p.path[p.path.length - 1] : '');
// Topics the reader deleted (S.gone) disappear with everything inside them; History and Saved keep what was seen.
const isGone = (path) => path.some((_, i) => S.gone[Rank.key(path, i + 1)]);
const live = () => [...posts.values()].filter((p) => !isGone(p.path));
/* Equations. $…$ is set inside the line and $$…$$ on a line of its own, both in TeX. Lines like "$w$ :: the setting we change"
   right after an equation become its key. */
function math(tex, big) {
  const x = el(big ? 'div' : 'span', { className: big ? 'eq' : 'in-eq' });
  try { katex.render(tex, x, { displayMode: !!big, throwOnError: true, strict: false, trust: false }); } catch { x.textContent = tex; }
  if (big) { x.tabIndex = 0; requestAnimationFrame(() => fitEq(x)); }
  return x;
}
// A long equation gets smaller until it fits; only then does it scroll sideways.
function fitEq(x) { if (!x.clientWidth) return; for (let f = 1.32; f >= 0.84; f -= 0.08) { x.style.fontSize = f + 'em'; if (x.scrollWidth <= x.clientWidth + 1) break; } }
document.fonts?.addEventListener?.('loadingdone', () => document.querySelectorAll('.eq').forEach(fitEq));
const maths = (t) => String(t).split(/(\$[^$\n]+\$)/).filter(Boolean).map((x) => (x.length > 2 && x[0] === '$' && x.endsWith('$') ? math(x.slice(1, -1)) : x));
function prose(body) {
  const out = []; let key = null;
  for (const t of body.split(/\n+/).map((x) => x.trim()).filter(Boolean)) {
    const m = t.match(/^(\$[^$]+\$) :: (.+)$/);
    if (m) { if (!key) out.push(key = el('dl', { className: 'key' })); key.append(el('dt', {}, ...maths(m[1])), el('dd', {}, ...maths(m[2]))); continue; }
    key = null; out.push(/^\$\$.+\$\$$/.test(t) ? math(t.slice(2, -2), true) : el('p', {}, ...maths(t)));
  }
  return out;
}
const learning = () => live().filter((p) => p.path[0] !== 'News');
const classics = () => new Set(feedInfo.classics || []);
const isClassic = (p, set) => p.classic || !!p.follows || set.has(p.id);
// A question to check yourself, with the answer hidden until tapped.
function check(p) {
  if (!p.ask || !p.ask.q || !p.ask.a) return null;
  const a = el('p', { className: 'answer', hidden: true }, ...maths(p.ask.a));
  const b = el('button', { type: 'button', className: 'reveal', textContent: 'Show answer', on: { click: () => { a.hidden = !a.hidden; b.textContent = a.hidden ? 'Show answer' : 'Hide answer'; } } });
  return el('div', { className: 'ask' }, el('b', { textContent: 'Check yourself' }), el('p', {}, ...maths(p.ask.q)), a, b);
}
// A deeper part names the post it continues, and opens it.
function partOf(p) {
  const from = p.follows && posts.get(p.follows); if (!from) return null;
  return el('button', { type: 'button', className: 'part', 'aria-label': 'Continues: ' + from.title, on: { click: () => openDetail(from) } }, 'Continues “' + from.title + '”');
}

/* ---------- feed ---------- */
function card(p) {
  const m = cover(p), box = el('div', { className: 'media' + (m && m.fit === 'contain' ? ' contain' : '') });
  const ratio = m && m.w ? Math.max(0.8, Math.min(1.7, m.w / m.h)) : m && m.type === 'svg' ? 1.25 : 1;
  box.style.aspectRatio = p.form === 'reel' ? '4 / 5' : String(ratio);
  if (m) { const i = picture(m, true); if (p.form === 'reel' && m.type === 'svg') i.style.objectPosition = '50% 20%'; i.addEventListener('error', () => box.classList.add('broken')); box.append(i); }
  if (p.form === 'reel') box.append(el('button', { type: 'button', className: 'play', 'aria-label': 'Play reel: ' + p.title, on: { click: () => openReel(p) } }, el('span', {}, icon('play'))));
  const topic = el('span', { textContent: naming(p) });
  if (p.news) topic.append(el('i', { textContent: '  ' + dateOf(p.news) }));
  const text = el('div', { className: 'text' }, el('div', { className: 'topic' }, topic, lessBtn(p)), partOf(p), el('h2', { textContent: p.title }));
  text.append(...prose(p.form === 'reel' ? '' : p.body));
  const ask = check(p); if (ask) text.append(ask);
  text.append(sources(p));
  return el('article', { className: 'card', data: { post: p.id } }, box, el('div', { className: 'acts' }, ...actions(p)), text);
}
const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4) / 864e5);
let shown = [], ended = false, filling = false;
const watch = new IntersectionObserver((list) => {
  for (const e of list) {
    const c = e.target, p = posts.get(c.dataset.post); if (!p) continue;
    if (e.isIntersecting && !c._from) c._from = performance.now();
    else if (!e.isIntersecting && c._from) {
      const ms = performance.now() - c._from; c._from = 0;
      if (!S.seen[p.id]) { Rank.use(S, 'p'); S.seen[p.id] = today(); if (e.boundingClientRect.top < 0) Rank.passed(S, p, ms); changed(); }
    }
  }
}, { root: $('feed'), rootMargin: '-35% 0px -35% 0px' });
// Topics picked above the feed. Empty means everything; it starts empty each time the app opens.
const pick = new Set();
let drawnFor = -1, seenBefore = null;
const inPick = (p) => !pick.size || p.path.some((_, i) => pick.has(Rank.key(p.path, i + 1)));
function drawPick() {
  const sh = new Map(sharesNow().top); sh.set('News', 1); // news keeps the first place
  drawnFor = posts.size;
  const n = new Map(); for (const p of live()) { n.set(p.path[0], (n.get(p.path[0]) || 0) + 1); }
  for (const t of pick) if (!live().some((p) => Rank.key(p.path, t.split(' > ').length) === t)) pick.delete(t);
  // Topics you like most come first, then the ones with most to read.
  const names = [...n.keys()].sort((a, b) => sh.get(b) - sh.get(a) || n.get(b) - n.get(a) || a.localeCompare(b)), box = $('pick'), x = box.scrollLeft;
  const mark = () => { for (const b of box.children) b.setAttribute('aria-pressed', b.dataset.t ? pick.has(b.dataset.t) : !pick.size); };
  box.hidden = !n.size;
  box.replaceChildren(...['', ...[...pick].filter((t) => t.includes(' > ')), ...names].map((t) => el('button', { type: 'button', textContent: t.split(' > ').pop() || 'All', data: { t }, on: { click: () => { if (!t) { pick.clear(); box.scrollTo({ left: 0, behavior: 'smooth' }); } else if (!pick.delete(t)) pick.add(t); mark(); resetFeed(); } } })));
  mark(); box.scrollLeft = x;
}
/* News: what happened in Israel and the world. Its share of the feed comes from likes, like every topic's, and grows on
   heavy news days (see Rank.news). Stories are spaced out evenly, the biggest first, and leave the feed after a few days. */
const onlyNews = () => [...pick].some((t) => t.split(' > ')[0] === 'News');
const freshNews = () => live().filter((p) => p.path[0] === 'News' && !S.seen[p.id] && (Date.now() - Date.parse(p.news)) / 864e5 < 4);
const newsShare = () => { sharesNow(); return Rank.newsShare(S, taste.news.like, freshNews().length); };
function newsNext(done, form) {
  const had = new Set(done.map((p) => p.id)), only = onlyNews(), ok = (p) => !had.has(p.id) && (!form || p.form === form);
  if (only) { // chosen above the feed: the last two weeks, unread first
    if (pick.size > 1 && done.length % 2) return null;
    return live().filter((p) => p.path[0] === 'News' && ok(p) && inPick(p) && (Date.now() - Date.parse(p.news)) / 864e5 < 15).sort((a, b) => !!S.seen[a.id] - !!S.seen[b.id] || b.news.localeCompare(a.news))[0] || null;
  }
  const share = pick.size ? 0 : newsShare(); if (!share) return null;
  // How long ago was the last story, counting what was read on earlier visits?
  const past = [...Object.keys(S.seen).map((id) => posts.get(id)).filter((p) => p && !had.has(p.id)), ...done].filter((p) => !form || p.form === form);
  let since = 0; for (let i = past.length - 1; i >= 0 && past[i].path[0] !== 'News'; i--) since++;
  if (since < Math.round(1 / share) - 1) return null;
  const l = freshNews().filter(ok).sort((a, b) => b.news.localeCompare(a.news)); if (!l.length) return null;
  const where = Rank.draw([...new Set(l.map((p) => Rank.key(p.path, 2)))], (k) => taste.news.sub.get(k) || 0.1);
  return l.find((p) => Rank.key(p.path, 2) === where) || l[0]; // the sort keeps the writer's order within a day
}
function fill() {
  if (filling || $('feed').hidden) return; filling = true;
  if (drawnFor !== posts.size) drawPick();
  const f = $('feed');
  while (!ended && f.scrollHeight - f.scrollTop - f.clientHeight < f.clientHeight * 1.5) {
    // Three of every four are classics; the rest are news and other finds.
    const n = shown.length, set = classics(), form = (p) => (n % 6 === 4 ? p.form === 'reel' : p.form !== 'reel'), any = learning().filter(inPick), all = any.filter(form);
    const p = newsNext(shown) || choose(all.filter((x) => isClassic(x, set) === (n % 4 !== 3)), shown) || choose(all, shown) || choose(any, shown);
    if (!p && pick.size && !seenBefore) { // chosen topics go on with what was already read
      seenBefore = live().filter((x) => inPick(x) && S.seen[x.id] && !shown.includes(x)).sort((a, b) => S.seen[b.id] - S.seen[a.id]);
      if (seenBefore.length) $('cards').append(el('h2', { className: 'before', textContent: shown.length ? 'You’ve seen these before' : 'Nothing new here. You’ve seen these before' }));
    }
    const q = p || (seenBefore && seenBefore.shift());
    if (!q) { ended = true; break; }
    shown.push(q); const c = card(q); $('cards').append(c); paint(q); watch.observe(c);
  }
  filling = false;
  const end = $('feed-end'); end.hidden = !ended;
  end.textContent = posts.size && pick.size ? `That’s everything in ${new Intl.ListFormat('en').format([...pick].map((t) => t.split(' > ').pop()))}. Choose another topic, or tap All.` : posts.size ? 'That’s everything for now. New posts arrive with the next batch.' : syncError || 'Loading your posts…';
}
// After a reaction, cards further down that haven't been reached are chosen again.
function queueStale() {
  const f = $('feed'); if (f.hidden) return;
  if (seenBefore) return;
  const limit = f.scrollTop + f.clientHeight * 1.2;
  while (shown.length && $('cards').lastElementChild && $('cards').lastElementChild.offsetTop > limit) { const c = $('cards').lastElementChild; watch.unobserve(c); c.remove(); shown.pop(); }
  ended = false; fill();
}
$('feed').addEventListener('scroll', fill, { passive: true });

/* ---------- reels ---------- */
let sound = store.get('sound', false), current = null, reelShown = [];
const speech = window.speechSynthesis;
function reel(p) {
  const layers = el('div'), topic = el('b', { textContent: naming(p) }), line = el('p'), credit = el('small'), bar = el('i');
  const s0 = (p.sources || []).find((s) => /^https:\/\//.test(s.url || ''));
  const link = s0 ? el('small', {}, el('a', { href: s0.url, target: '_blank', rel: 'noopener noreferrer', textContent: s0.title })) : null;
  const r = el('section', { className: 'reel', data: { post: p.id }, 'aria-label': p.title }, layers, el('div', { className: 'shade' }),
    el('button', { type: 'button', className: 'tap', 'aria-label': 'Pause or play', on: { click: () => { if (r.held) { r.held = false; return; } toggle(r); }, pointerdown: (e) => press(r, e), pointermove: (e) => { if (r.down && Math.hypot(e.clientX - r.down[0], e.clientY - r.down[1]) > 12 && !r.fast) release(r); }, pointerup: () => release(r), pointercancel: () => release(r), pointerleave: () => release(r), contextmenu: (e) => e.preventDefault() } }, el('span', {}, icon('play'))),
    el('div', { className: 'cap' }, topic, partOf(p), line, credit, link), el('div', { className: 'rail' }, ...actions(p), lessRail(p)), el('div', { className: 'speed', 'aria-hidden': true, textContent: '2× speed' }), el('div', { className: 'prog' }, bar));
  Object.assign(r, { p, layers, line, credit, bar, at: 0, made: [] });
  return r;
}
const lessRail = (p) => { const b = lessBtn(p); b.className = ''; b.append(el('span', { textContent: 'Less' })); return b; };
// Drawings in reels live in the page, not in an <img>, so that they can be paused and sped up.
function drawing(s) {
  const d = new DOMParser().parseFromString(s.src, 'image/svg+xml').documentElement, box = el('div', { className: 'drawing', role: 'img', 'aria-label': s.alt || '' });
  if (d.nodeName !== 'svg') return picture(s);
  for (const x of [d, ...d.querySelectorAll('*')]) { if (/^(script|foreignObject)$/i.test(x.localName)) { x.remove(); continue; } for (const a of [...x.attributes]) if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !a.value.startsWith('#'))) x.removeAttribute(a.name); }
  d.setAttribute('width', '100%'); d.setAttribute('height', '100%'); d.setAttribute('preserveAspectRatio', 'xMidYMid slice'); d.style.display = 'block';
  const root = box.attachShadow({ mode: 'open' }); root.append(document.importNode(d, true)); box.svg = root.firstChild; return box;
}
// Sets how fast everything on screen moves: 0 is frozen, 1 is normal, 2 is double.
function pace(r, rate) {
  cancelAnimationFrame(r.frame);
  const l = r.made[r.at]; if (!l) return;
  const v = l.querySelector('video'), d = l.querySelector('.drawing');
  if (v) { v.playbackRate = rate || 1; if (rate) v.play().catch(() => {}); else v.pause(); }
  if (d && d.svg) {
    for (const a of d.shadowRoot.getAnimations ? d.shadowRoot.getAnimations() : []) a.playbackRate = rate;
    if (rate === 1) d.svg.unpauseAnimations(); else d.svg.pauseAnimations();
    if (rate > 1) { let t = performance.now(); const step = (n) => { if (!d.isConnected) return; d.svg.setCurrentTime(d.svg.getCurrentTime() + ((n - t) * rate) / 1000); t = n; r.frame = requestAnimationFrame(step); }; r.frame = requestAnimationFrame(step); }
  }
}
function layer(r, i) {
  const s = r.p.scenes[i];
  // A clip or photo that carries over to the next line keeps playing instead of restarting.
  for (let j = i; j > 0 && r.p.scenes[j - 1].src === s.src; j--) if (r.made[j - 1]) return (r.made[i] = r.made[j - 1]);
  if (r.made[i]) return r.made[i];
  const l = el('div', { className: 'layer' + (s.fit === 'contain' ? ' contain' : s.fit === 'top' ? ' top' : '') });
  if (s.type === 'video') { const v = el('video', { muted: true, loop: true, playsInline: true, preload: 'auto', src: s.src }); if (s.pos) v.style.objectPosition = s.pos; if (s.from) v.addEventListener('loadedmetadata', () => { v.currentTime = s.from; }, { once: true }); if (s.to) v.addEventListener('timeupdate', () => { if (v.currentTime > s.to) v.currentTime = s.from || 0; }); if (r.p.poster) v.poster = r.p.poster; l.append(v); }
  else if (s.type === 'svg') l.append(drawing(s));
  else { const im = picture(s); if (s.type === 'image' && s.fit !== 'contain') im.classList.add('move'); l.append(im); }
  r.layers.append(l); return (r.made[i] = l);
}
// Moves a photo so that one spot in it (focus, as shares of its width and height) sits above the caption.
function lookAt(l, s) {
  const im = l.querySelector('img'), w = l.clientWidth, h = im.clientHeight, [fx, fy] = s.focus || [0.5, 0.5], z = s.zoom || 1; if (!w || !h) return;
  const c = Math.max(w / s.w, h / s.h), W = s.w * c, H = s.h * c, put = (v, max) => Math.min(Math.max(v, 0), max);
  const ox = put(fx * W - w / 2, W - w), oy = put(fy * H - h / 2, H - h), from = (p, to, max) => (z > 1 ? put((z * p - to) / (z - 1), max) : max / 2);
  im.classList.remove('move'); im.classList.add('look');
  im.style.objectPosition = `${W - w > 1 ? (ox / (W - w)) * 100 : 50}% ${H - h > 1 ? (oy / (H - h)) * 100 : 50}%`;
  const a = from(fx * W - ox, w * 0.45, w), b = from(fy * H - oy, l.clientHeight * 0.32, h);
  im.style.transform = `translate(${a * (1 - z)}px, ${b * (1 - z)}px) scale(${z})`;
}
function scene(r, i) {
  stopTalk(); r.at = i; const s = r.p.scenes[i], n = r.p.scenes.length, l = layer(r, i);
  if (i + 1 < n && r.p.scenes[i + 1].type !== 'video') layer(r, i + 1);
  for (const x of new Set(r.made)) if (x) { const was = x.classList.contains('show'); x.classList.toggle('show', x === l); const v = x.querySelector('video'), d = x.querySelector('.drawing'); if (v && x !== l) v.pause(); if (d && d.svg && x === l && !was) d.svg.setCurrentTime(0); }
  if (s.type === 'image' && r.p.scenes.some((x) => x.focus)) lookAt(l, s);
  r.line.replaceChildren(...maths(s.text)); r.words = s.say || s.text; // say: how to read a line that has symbols in it r.credit.textContent = s.credit ? (s.type === 'svg' ? '' : s.type === 'video' ? 'Footage: ' : 'Image: ') + s.credit : '';
  r.ms = Math.max(3400, r.words.split(/\s+/).length * 370 + 900); r.done = 0; r.char = 0; r.talk = null; run(r);
}
// Plays the current line from wherever it was left.
function run(r) {
  const s = r.p.scenes[r.at], n = r.p.scenes.length, i = r.at, rate = r.fast ? 2 : 1, left = Math.max(0, r.ms - r.done) / rate, turn = (r.turn = {});
  r.from = performance.now(); pace(r, rate); clearTimeout(r.timer);
  const go = () => { if (r.turn !== turn || current !== r || r.classList.contains('paused')) return; scene(r, (i + 1) % n); };
  r.bar.style.transition = 'none'; r.bar.style.width = ((i + Math.min(1, r.done / r.ms)) / n) * 100 + '%'; void r.bar.offsetWidth; r.bar.style.transition = `width ${left}ms linear`; r.bar.style.width = ((i + 1) / n) * 100 + '%';
  const said = r.char, rest = r.words.slice(said);
  if (sound && speech && rest.trim()) {
    const u = new SpeechSynthesisUtterance(rest); u.lang = 'en-US'; u.rate = rate === 2 ? 1.8 : 1;
    const v = speech.getVoices().filter((x) => /^en/i.test(x.lang)); u.voice = v.find((x) => /natural|neural|enhanced/i.test(x.name)) || v.find((x) => /en[-_]US/i.test(x.lang)) || v[0] || null;
    // Many phones never report which word is being said, so the place is also worked out from the time spoken.
    r.talk = { said, rest, rate: u.rate, from: 0, told: false };
    u.onstart = () => { if (r.turn === turn) r.talk.from = performance.now(); };
    u.onboundary = (e) => { if (r.turn === turn && e.charIndex > 0) { r.char = said + e.charIndex; r.talk.told = true; } };
    u.onend = () => {
      const t = r.talk, sec = t && t.from ? (performance.now() - t.from) / 1000 : 0; // learn how fast this voice really speaks
      if (r.turn === turn && sec > 1.5 && rest.length > 40) { const v = rest.length / sec / u.rate; if (v > 6 && v < 40) store.set('voicePace', store.get('voicePace', 0) ? store.get('voicePace', 0) * 0.6 + v * 0.4 : v); }
      r.talk = null; r.char = r.words.length; clearTimeout(r.timer); r.timer = setTimeout(go, 350 / rate);
    }; r.voice = u;
    speech.speak(u); r.timer = setTimeout(go, Math.max(left, 1500) * 2.2); // in case the phone never says it has finished
  } else r.timer = setTimeout(go, left);
}
function stopTalk() { if (current && current.voice) { current.voice.onend = current.voice.onboundary = null; current.voice = null; } if (speech) speech.cancel(); }
// Stops the clock but remembers how far the line had got.
function place(r) {
  const t = r.talk; r.talk = null; if (!t || t.told || !t.from) return;
  const at = ((performance.now() - t.from) / 1000) * (store.get('voicePace', 0) || 14.5) * t.rate; if (at < 8) return;
  const cut = t.rest.slice(0, Math.min(t.rest.length - 1, Math.floor(at))).lastIndexOf(' '); if (cut > 0) r.char = t.said + cut + 1; // back to the start of the word
}
function hold(r) { place(r); stopTalk(); clearTimeout(r.timer); if (r.turn) r.done = Math.min(r.ms, r.done + (performance.now() - r.from) * (r.fast ? 2 : 1)); r.turn = null; }
function stop(r) { if (!r) return; hold(r); r.fast = false; r.classList.remove('fast'); pace(r, 0); r.bar.style.transition = 'none'; r.bar.style.width = ((r.at + r.done / r.ms) / r.p.scenes.length) * 100 + '%'; }
function press(r, e) {
  if (e.button) return; r.held = false; r.down = [e.clientX, e.clientY]; clearTimeout(r.press);
  r.press = setTimeout(() => { if (r !== current || !r.down) return; r.held = true; hold(r); r.classList.remove('paused'); r.fast = true; r.classList.add('fast'); tipSeen(); run(r); }, 280);
}
function release(r) { clearTimeout(r.press); r.down = null; if (r.fast) { hold(r); r.fast = false; r.classList.remove('fast'); if (r === current) run(r); } }
const tipSeen = () => { store.set('reelTip', (store.get('reelTip', 0) || 0) + 1); document.querySelectorAll('.tip').forEach((x) => x.remove()); };
function start(r) {
  if (current === r) return; stop(current); if (current) { drop(current); } current = r; if (!r) return;
  r.classList.remove('paused'); r._from = performance.now(); scene(r, 0); moreReels();
  if (store.get('reelTip', 0) < 3 && !r.querySelector('.tip')) { r.append(el('div', { className: 'tip', textContent: 'Tap to pause. Hold for double speed.' })); store.set('reelTip', store.get('reelTip', 0) + 1); }
}
function drop(r) { for (const x of new Set(r.made)) x && x.remove(); r.made = []; const p = r.p; Rank.use(S, 'r'); const again = S.seen[p.id]; delete S.seen[p.id]; S.seen[p.id] = today(); if (!again) Rank.passed(S, p, performance.now() - r._from); changed(); }
function toggle(r) { if (r !== current) return; if (r.classList.toggle('paused')) stop(r); else run(r); }
const reelWatch = new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting && !$('reels').hidden) start(e.target); }, { root: $('reel-list'), threshold: 0.7 });
function moreReels(first) {
  const box = $('reel-list'), pool = learning().filter((p) => p.form === 'reel');
  const add = (p) => { reelShown.push(p); const r = reel(p); box.append(r); paint(p); reelWatch.observe(r); };
  if (first) { reelWatch.disconnect(); stop(current); current = null; box.textContent = ''; reelShown = []; if (first.id) add(first); }
  const at = current ? [...box.children].indexOf(current) : 0;
  while (reelShown.length < at + 3) {
    // Once every reel has been watched, start again with the oldest watched.
    const p = newsNext(reelShown, 'reel') || choose(pool, reelShown) || pool.filter((x) => !reelShown.slice(-Math.max(1, pool.length - 1)).includes(x)).sort((a, b) => (S.seen[a.id] || 0) - (S.seen[b.id] || 0) || Rank.noise(a.id) - Rank.noise(b.id))[0];
    if (!p) break; add(p);
  }
  if (!pool.length && !box.children.length) box.append(el('section', { className: 'reel' }, el('p', { className: 'end', textContent: 'Reels arrive with the next batch.' })));
}
function openReel(p) { const d = $('detail'); if (d.open) d.close(); wantReel = p; show('reels'); }
let wantReel = null;
function paintSound() { const b = $('sound'); b.replaceChildren(icon(sound ? 'sound' : 'mute')); b.setAttribute('aria-label', sound ? 'Turn sound off' : 'Turn sound on'); b.hidden = !speech; }
$('sound').addEventListener('click', () => { sound = !sound; store.set('sound', sound); paintSound(); if (current && !current.classList.contains('paused')) scene(current, current.at); });

/* ---------- topics ---------- */
const open = new Set();
// Every topic with what is inside it, however deep.
function tree() {
  const root = new Map(), at = (path) => { let m = root, k = ''; for (const x of path) { k = k ? k + ' > ' + x : x; if (!m.has(x)) m.set(x, { key: k, name: x, n: 0, kids: new Map() }); const o = m.get(x); o.n++; m = o.kids; } };
  for (const p of learning()) at(p.path); for (const p of live()) if (p.path[0] === 'News') at(p.path.slice(0, 2));
  for (const k of [...Object.keys(S.weights), ...Object.keys(S.mine), 'News']) { const path = k.split(' > '); if (!isGone(path)) at(path); }
  return root;
}
const byName = (m) => [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
const plain = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '');
function drawTopics() {
  const box = $('topic-list'), sh = sharesNow(), find = plain($('find').value.trim()), pc = (v) => (v == null ? null : el('i', { textContent: v < 0.01 ? 'under 1%' : Math.round(v * 100) + '%' }));
  const often = (k) => { const v = Rank.stepOf(S, k), s = el('select', { 'aria-label': 'How often: ' + k.split(' > ').pop(), className: v === 'More often' ? 'up' : '' }, ...Rank.STEPS.slice().reverse().map(([n]) => el('option', { value: n, textContent: n, selected: n === v })));
    s.addEventListener('change', () => { Rank.setStep(S, k, s.value); changed(); freshTaste(); resetFeed(); drawTopics(); }); return s; };
  const ns = newsShare(), share = (o) => pc(o.key === 'News' ? ns || null : sh.top.has(o.key) ? sh.top.get(o.key) * (1 - ns) : sh.sub.get(o.key) ?? taste.news.sub.get(o.key)), out = [];
  const row = (o, d, flat) => {
    const kids = flat ? [] : byName(o.kids), up = o.key.split(' > ').slice(0, -1).join(' · ');
    const again = () => { drawTopics(); [...box.querySelectorAll('.name')].find((x) => x.dataset.k === o.key)?.focus({ preventScroll: true }); };
    const waiting = S.mine[o.key] && ![...posts.values()].some((p) => Rank.key(p.path, o.key.split(' > ').length) === o.key);
    const name = el('button', { type: 'button', className: 'name', 'aria-expanded': open.has(o.key), on: { click: () => { open.has(o.key) ? open.delete(o.key) : open.add(o.key); again(); } }, data: { k: o.key } }, el('span', {}, o.name, flat && up ? el('small', { textContent: up }) : waiting ? el('small', { textContent: 'First posts come with the next batch' }) : null), waiting ? null : share(o), icon('go'));
    const r = el('div', { className: 'row' + (d ? ' sub' : '') }, name, often(o.key)); r.style.setProperty('--d', d); out.push(r);
    if (!open.has(o.key)) return;
    for (const k of kids) row(k, d + 1);
    const deep = o.key.split(' > ').length, e = el('div', { className: 'edit' }, waiting ? null : el('button', { type: 'button', className: 'soft', textContent: 'Show in feed', on: { click: () => { pick.clear(); pick.add(o.key); drawPick(); $('pick').scrollLeft = 0; show('feed'); resetFeed(); } } }), deep < 4 ? el('button', { type: 'button', className: 'soft', textContent: 'Add subtopic', 'aria-label': 'Add a subtopic to ' + o.name, on: { click: () => askTopic(o.key) } }) : null, el('button', { type: 'button', className: 'soft', textContent: 'Delete', 'aria-label': 'Delete ' + o.name, on: { click: () => remove(o.key) } }));
    e.style.setProperty('--d', d + 1); out.push(e);
  };
  if (!find) for (const o of byName(tree())) row(o, 0);
  else {
    const hit = [], walk = (m) => { for (const o of m.values()) { if (plain(o.name).includes(find)) hit.push(o); walk(o.kids); } }; walk(tree());
    hit.sort((a, b) => plain(b.name).startsWith(find) - plain(a.name).startsWith(find) || a.key.split(' > ').length - b.key.split(' > ').length || a.name.localeCompare(b.name)).slice(0, 25).forEach((o) => row(o, 0, true));
    const near = (p) => (plain(p.title).includes(find) ? 3 : p.path.some((x) => plain(x).includes(find)) ? 2 : find.length > 3 && (' ' + plain(p.body || p.scenes.map((x) => x.text).join(' '))).includes(' ' + find) ? 1 : 0);
    const found = live().map((p) => [near(p), p]).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    if (found.length) out.push(el('h2', { className: 'found', textContent: found.length === 1 ? '1 post or reel' : found.length + ' posts and reels' }), ...found.slice(0, 40).map((p) => el('button', { type: 'button', className: 'hit', on: { click: () => openDetail(p) } }, p.form === 'reel' ? icon('play') : null, el('span', {}, p.title, el('small', { textContent: naming(p) })))));
    if (!out.length) out.push(el('p', { className: 'end', textContent: `Nothing on “${$('find').value.trim()}” yet. Add it as a topic below.` }));
  }
  const gone = find ? [] : Object.keys(S.gone).sort();
  if (gone.length) out.push(el('h2', { className: 'found', textContent: 'Deleted' }), ...gone.map((k) => el('div', { className: 'row' }, el('span', { className: 'name' }, el('span', {}, k.split(' > ').pop(), k.includes(' > ') ? el('small', { textContent: k.split(' > ').slice(0, -1).join(' · ') }) : null)), el('button', { type: 'button', className: 'restore', textContent: 'Restore', 'aria-label': 'Restore ' + k.split(' > ').pop(), on: { click: () => { delete S.gone[k]; retopic(); } } }))));
  box.replaceChildren(...out);
}
function retopic() { changed(); freshTaste(); drawnFor = -1; resetFeed(); drawTopics(); }
function remove(k) {
  const mine = Object.keys(S.mine).filter((x) => x === k || x.startsWith(k + ' > ')).map((x) => [x, S.mine[x]]), had = Object.keys(S.gone).filter((x) => x.startsWith(k + ' > ')).map((x) => [x, S.gone[x]]);
  // A topic that was only ever a name can simply go; one with posts is remembered as deleted, so that no new ones are written.
  const real = [...posts.values()].some((p) => Rank.key(p.path, k.split(' > ').length) === k) || k === 'News';
  for (const [x] of mine) delete S.mine[x]; for (const [x] of had) delete S.gone[x]; if (real) S.gone[k] = Date.now(); else { const w = Object.keys(S.weights).filter((x) => x === k || x.startsWith(k + ' > ')); for (const x of w) delete S.weights[x]; }
  open.delete(k); retopic();
  toast(k.split(' > ').pop() + ' deleted', () => { delete S.gone[k]; for (const [x, v] of mine) S.mine[x] = v; for (const [x, v] of had) S.gone[x] = v; retopic(); });
}
let parent = '';
function askTopic(k, start = '') {
  parent = k; $('topic-label').textContent = k ? 'Add a subtopic to ' + k.split(' > ').pop() : 'Add a topic'; $('topic-name').value = start; $('topic-error').textContent = '';
  $('new-topic').showModal(); $('topic-name').focus();
}
$('topic-cancel').addEventListener('click', () => $('new-topic').close());
$('topic-form').addEventListener('submit', (e) => {
  e.preventDefault();
  let name = $('topic-name').value.replace(/[>|]/g, ' ').replace(/\s+/g, ' ').trim(); if (!name) { $('topic-error').textContent = 'Type a name first.'; return; }
  name = name[0].toUpperCase() + name.slice(1);
  const up = parent ? parent.split(' > ') : [], same = (x) => plain(x) === plain(name), all = [...[...posts.values()].map((p) => p.path), ...Object.keys(S.mine).map((k) => k.split(' > '))];
  const known = all.find((p) => p.length > up.length && up.every((x, i) => p[i] === x) && same(p[up.length])); if (known) name = known[up.length];
  const k = [...up, name].join(' > '), was = S.gone[k]; delete S.gone[k];
  if (!known) S.mine[k] = Date.now();
  if (parent) up.forEach((_, i) => open.add(up.slice(0, i + 1).join(' > '))); $('find').value = '';
  $('new-topic').close(); retopic(); const el_ = [...$('topic-list').querySelectorAll('.name')].find((x) => x.dataset.k === k); if (el_) { el_.scrollIntoView({ block: 'center' }); el_.focus({ preventScroll: true }); }
  toast(!known ? name + ' added. Its first posts come with the next batch.' : was ? name + ' is back' : 'You already have ' + name);
});
$('find').addEventListener('input', drawTopics);
$('open-search').append(icon('search'));
$('open-search').addEventListener('click', () => { show('topics'); $('topics').scrollTop = 0; $('find').focus(); $('find').select(); });
function showSync() {
  const n = S.notes.filter((x) => !x.done).length;
  $('sync-state').textContent = syncError || (lastSync ? 'Last synced ' + new Date(lastSync).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' }) + '.' : 'Not synced yet.') + (n ? ` ${n} ${n === 1 ? 'note is' : 'notes are'} waiting for the next batch.` : '');
  if (!posts.size) $('feed-end').textContent = syncError || 'Loading your posts…';
}
$('add-topic').addEventListener('click', () => askTopic('', $('find').value.trim()));
$('sync-now').addEventListener('click', async (e) => { const b = e.target; b.disabled = true; $('sync-state').textContent = 'Syncing…'; dirty = true; try { await sync(); freshTaste(); drawTopics(); resetFeed(); } catch { /* shown in the line above */ } b.disabled = false; });
$('disconnect').addEventListener('click', async (e) => {
  const b = e.target; if (!b._sure) { b._sure = true; b.textContent = 'Tap again to disconnect'; setTimeout(() => { b._sure = false; b.textContent = 'Disconnect this phone'; }, 4000); return; }
  await push(); if (dirty) { toast('Reactions not synced yet. Try again when you are online.'); return; }
  for (const k of ['state', 'link', 'feed', 'dirty', 'lastSync', 'sound']) store.del(k);
  try { await caches.delete(cacheName); } catch { /* none */ } location.reload();
});

/* ---------- saved ---------- */
let keepView = 'saved', older = 60, sift = 'all';
const SIFT = [['all', 'All'], ['like', 'Liked'], ['know', 'Deeper'], ['hard', 'Too hard'], ['less', 'Not interested']];
const dayName = (d) => { const n = today() - d; return n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : new Date(d * 864e5).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); };
function drawSaved() {
  const g = $('saved-grid'), hist = keepView === 'history'; g.textContent = '';
  for (const b of $('keep').children) b.setAttribute('aria-pressed', b.dataset.view === keepView);
  // Seen posts are stored in the order they were seen, so the newest are last.
  // A post you reacted to but have not scrolled past yet counts as today's.
  const reacted = [...posts.values()].filter((p) => !S.seen[p.id] && SIFT.some(([a]) => isOn(a, p))).map((p) => p.id);
  const past = [...reacted, ...Object.keys(S.seen).reverse()].filter((id) => posts.has(id)), only = (a) => (a === 'all' ? past : past.filter((id) => isOn(a, posts.get(id))));
  $('sift').hidden = !hist;
  $('sift').replaceChildren(...SIFT.map(([a, name]) => { const n = only(a).length; return el('button', { type: 'button', 'aria-pressed': a === sift, on: { click: () => { sift = a; older = 60; drawSaved(); [...$('sift').children].find((x) => x.getAttribute('aria-pressed') === 'true').focus({ preventScroll: true }); } } }, a === 'all' ? null : icon(a), n && a !== 'all' ? `${name} ${n}` : name); }));
  const list = (hist ? only(sift) : Object.entries(S.saved).sort((a, b) => b[1].at - a[1].at).map(([id]) => id)).map((id) => posts.get(id)).filter(Boolean);
  let day = null;
  for (const p of hist ? list.slice(0, older) : list) {
    const seenOn = S.seen[p.id] || today();
    if (hist && seenOn !== day) { day = seenOn; g.append(el('h2', { textContent: dayName(day) })); }
    const m = cover(p), k = p.form === 'reel' ? icon('play') : null; if (k) k.classList.add('kind');
    g.append(el('button', { type: 'button', on: { click: () => openDetail(p) } }, m ? picture(m, true) : null, k, el('span', { textContent: p.title })));
  }
  if (hist && list.length > older) g.append(el('button', { type: 'button', className: 'soft more', textContent: 'Show older', on: { click: () => { older += 60; drawSaved(); } } }));
  $('saved-empty').hidden = !!list.length; $('saved-empty').textContent = hist ? { all: 'Posts and reels you have seen will show up here.', like: 'Nothing liked yet.', know: 'Tap Deeper on a post to ask for the next part.', hard: 'Nothing marked too hard.', less: 'Nothing marked not interested.' }[sift] : 'Posts you save will show up here.';
}
for (const [v, name] of [['saved', 'Saved'], ['history', 'History']]) $('keep').append(el('button', { type: 'button', textContent: name, data: { view: v }, on: { click: () => { keepView = v; older = 60; $('saved').scrollTop = 0; drawSaved(); } } }));
function openDetail(p) {
  if (p.form === 'reel') return openReel(p);
  if (current) { current.classList.add('paused'); stop(current); }
  $('detail-body').replaceChildren(card(p)); paint(p); if (!$('detail').open) $('detail').showModal(); $('detail').scrollTop = 0;
  if (!S.seen[p.id]) { S.seen[p.id] = today(); Rank.use(S, 'p'); changed(); }
}
$('detail-close').append(icon('back'));
$('detail-close').addEventListener('click', () => $('detail').close());
$('detail').addEventListener('close', () => { if (current && !$('reels').hidden && !$('note').open) { current.classList.remove('paused'); scene(current, current.at); } if (!$('saved').hidden) drawSaved(); });

/* ---------- writing a note ---------- */
let notePost = null;
function openNote(p, start = '') { notePost = p; const t = $('note-text'); t.value = start; if (current) { current.classList.add('paused'); stop(current); } $('note').returnValue = ''; $('note').showModal(); t.focus(); t.setSelectionRange(start.length, start.length); }
$('note').addEventListener('close', () => {
  const text = $('note-text').value.trim(), send = $('note').returnValue === 'send' && text;
  if (current && !$('reels').hidden) { current.classList.remove('paused'); scene(current, current.at); }
  if (!send) return;
  const all = [...new Set([...posts.values()].flatMap((p) => p.path.map((_, i) => Rank.key(p.path, i + 1))))];
  const guess = /^add a topic/i.test(text) ? null : Rank.read(text, all, notePost), before = JSON.stringify(S);
  if (guess) Rank.apply(S, guess);
  S.notes.push({ id: 'n' + Date.now().toString(36), at: new Date().toISOString(), text, post: notePost ? notePost.id : null, guess });
  if (S.notes.length > 80) S.notes = S.notes.filter((n) => !n.done).slice(-80);
  changed(); freshTaste(); queueStale(); showSync();
  toast(guess ? guess.say : 'Saved for your next posts', () => { S = JSON.parse(before); changed(); freshTaste(); queueStale(); showSync(); });
  if (!$('topics').hidden) drawTopics();
});

/* ---------- moving around ---------- */
const TABS = [['feed', 'Feed', '<path class="f" d="M4 11l8-7 8 7v9h-5.500v-5.500h-5V20H4z"/>'], ['reels', 'Reels', '<rect class="f" x="3.500" y="3.500" width="17" height="17" rx="4.500"/><path class="n" d="M10 8.500v7l5.500-3.500z"/>'], ['topics', 'Topics', '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle class="f" cx="15" cy="8" r="2"/><circle class="f" cx="9" cy="16" r="2"/>'], ['saved', 'Saved and history', '<path class="f" d="M6 4h12v16.500l-6-4.800-6 4.800z"/>']];
for (const [id, name, art] of TABS) { const b = el('button', { type: 'button', 'aria-label': name, data: { tab: id }, on: { click: () => { if (!$(id).hidden) { if (id === 'feed') $('feed').scrollTo({ top: 0, behavior: 'smooth' }); return; } show(id); } } }); b.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${art}</svg>`; $('nav').append(b); }
function show(id, fromBack) {
  for (const [t] of TABS) $(t).hidden = t !== id;
  $('setup').hidden = id !== 'setup'; $('nav').hidden = id === 'setup';
  document.body.classList.toggle('dark-ui', id === 'reels');
  for (const b of $('nav').children) b.dataset.tab === id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  if (id !== 'reels') { stop(current); if (current) { drop(current); current = null; } }
  if (id === 'feed') { drawPick(); fill(); } if (id === 'topics') { drawTopics(); showSync(); } if (id === 'saved') drawSaved();
  if (id === 'reels') { const p = wantReel; wantReel = null; $('reel-list').scrollTop = 0; moreReels(p || {}); }
  if (!fromBack && id !== 'setup') history[id === 'feed' ? 'replaceState' : history.state && history.state.tab !== 'feed' ? 'replaceState' : 'pushState']({ tab: id }, '');
}
addEventListener('popstate', (e) => { if (link) show((e.state && e.state.tab) || 'feed', true); });
function resetFeed() { seenBefore = null; watch.disconnect(); $('cards').textContent = ''; shown = []; ended = false; $('feed').scrollTop = 0; fill(); }

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault(); const b = $('connect'), err = $('setup-error'); b.disabled = true; b.textContent = 'Connecting…'; err.textContent = '';
  const l = { key: $('key').value.trim(), repo: $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '') };
  try {
    if (!l.repo.includes('/')) l.repo = (await (await api('user', {}, l)).json()).login + '/' + l.repo;
    const info = await (await api('repos/' + l.repo, {}, l)).json();
    if (!info.private) throw new Error('public');
    await readJSON('feed.json', l);
    link = l; store.set('link', l); $('key').value = ''; show('feed'); await sync(); freshTaste(); resetFeed();
  } catch (x) {
    err.textContent = link ? syncError : x.message === 'public' ? 'That repository is public. Make it private first, so nobody else can read your posts and reactions.' : x.status === 401 ? 'GitHub did not accept that key. Check that you copied all of it.' : x.status === 403 || x.status === 404 ? 'The key works, but it cannot open that repository. Check the repository name and the key’s access.' : x.status ? 'GitHub had a problem. Try again in a minute.' : 'No connection. Check your internet and try again.';
  }
  b.disabled = false; b.textContent = 'Connect';
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stop(current); if (current) current.classList.add('paused'); if (dirty) push(); }
  else if (link) freshTaste(), queueStale();
  if (!document.hidden && link && Date.now() - lastSync > 30 * 60e3) { const n = posts.size; sync().then(() => { if (posts.size !== n) { ended = false; fill(); } }).catch(() => {}); }
});
// Time counts only while the app is open and being used.
let touched = Date.now();
for (const n of ['pointerdown', 'scroll', 'keydown']) addEventListener(n, () => { touched = Date.now(); }, { capture: true, passive: true });
setInterval(() => { if (link && !document.hidden && Date.now() - touched < 90000) { Rank.use(S, 'm', 0.5); store.set('state', S); } }, 30000);
addEventListener('online', () => { if (dirty) push(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

(async () => {
  paintSound(); if (speech) speech.getVoices();
  if (!link) return show('setup');
  history.replaceState({ tab: 'feed' }, ''); $('feed-end').textContent = 'Loading your posts…';
  await loadPosts().catch(() => {}); show('feed', true);
  const n = posts.size; try { await sync(); } catch { /* shown on the page */ }
  freshTaste();
  if (posts.size !== n) { if (n) { ended = false; fill(); } else resetFeed(); } else fill();
})();
}
