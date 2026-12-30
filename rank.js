'use strict';
// How the feed decides what comes next, and how it reads a written note.
// No network and no page access here, so it can be tested on its own.
const Rank = (() => {
  const key = (path, n) => path.slice(0, n).join(' > ');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // Limits per depth: topic, subtopic, single subject.
  const LIM = [[-4, 3], [-2.5, 2], [-2, 1.5]];
  const SHARE = [0.3, 0.8, 1];
  const RARE = -1.1; // below this a post only gets an occasional slot

  const blank = () => ({ v: 1, updated: 0, weights: {}, levels: {}, seen: {}, liked: {}, saved: {}, lv: {}, less: {}, skips: {}, events: [], notes: [], tuned: {}, usage: {}, slot: 0 });

  function nudge(s, k, d) {
    const depth = k.split(' > ').length - 1, [a, b] = LIM[Math.min(depth, 2)];
    s.weights[k] = +clamp((s.weights[k] || 0) + d, a, b).toFixed(2);
    if (!s.weights[k]) delete s.weights[k];
  }
  const weight = (s, p) => [1, 2, 3].reduce((t, n) => t + (p.path.length >= n ? (s.weights[key(p.path, n)] || 0) * SHARE[n - 1] : 0), p.news ? (s.weights.News || 0) * 0.45 : 0);
  const level = (s, p) => clamp(2 + (s.levels[key(p.path, 1)] || 0) + (p.path.length > 1 ? s.levels[key(p.path, 2)] || 0 : 0), 1, 5);
  const days = (iso, now) => (now - Date.parse(iso)) / 864e5;
  const noise = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };

  function log(s, act, id, now) { s.events.push({ act, id, at: new Date(now).toISOString() }); if (s.events.length > 400) s.events.splice(0, s.events.length - 400); }

  // Reactions. Each returns the line to show, or ''.
  function react(s, act, p, now = Date.now()) {
    const sub = key(p.path, Math.min(2, p.path.length)), top = key(p.path, 1), leaf = key(p.path, 3), name = (k) => k.split(' > ').pop().toLowerCase();
    if (act === 'like') {
      const on = !s.liked[p.id], d = on ? 1 : -1;
      nudge(s, top, 0.3 * d); if (sub !== top) nudge(s, sub, 0.6 * d); if (p.path.length > 2) nudge(s, leaf, 0.3 * d);
      if (on) { s.liked[p.id] = now; delete s.skips[sub]; log(s, 'like', p.id, now); } else delete s.liked[p.id];
      return '';
    }
    if (act === 'save') {
      if (s.saved[p.id]) { delete s.saved[p.id]; return ''; }
      s.saved[p.id] = { at: now, file: p.file }; log(s, 'save', p.id, now); return '';
    }
    if (act === 'know' || act === 'hard') {
      const v = act === 'know' ? 1 : -1, was = s.lv[p.id] || 0, set = was === v ? 0 : v;
      const add = (k, d) => { s.levels[k] = +clamp((s.levels[k] || 0) + d, -2, 3).toFixed(2); };
      add(sub, 0.7 * (set - was)); if (sub !== top) add(top, 0.15 * (set - was));
      if (set) { s.lv[p.id] = set; log(s, act, p.id, now); return v > 0 ? 'A deeper part is coming in the next batch' : 'Keeping this simpler in later posts'; }
      delete s.lv[p.id]; return '';
    }
    if (act === 'less') {
      if (s.less[p.id]) return '';
      // Start with the one subject, then widen each time something close to it is turned down.
      const parts = Object.values(s.less);
      const sameSub = parts.some((k) => k !== sub && k.startsWith(sub + ' > ')) || parts.includes(sub);
      const otherSubs = new Set(parts.filter((k) => k.startsWith(top + ' > ')).map((k) => k.split(' > ').slice(0, 2).join(' > ')));
      let k = p.path.length > 2 ? leaf : sub;
      if (sameSub) k = sub;
      if (otherSubs.size >= 2 && !otherSubs.has(sub)) k = top;
      nudge(s, k, k === top ? -1.5 : -1.5); s.less[p.id] = k; log(s, 'less', p.id, now);
      return 'Fewer posts about ' + name(k);
    }
    return '';
  }
  // Passing a post quickly means nothing until it keeps happening.
  function passed(s, p, ms) {
    const sub = key(p.path, Math.min(2, p.path.length));
    if (ms > 4000) { delete s.skips[sub]; return; }
    if (ms > 1200) return;
    s.skips[sub] = (s.skips[sub] || 0) + 1;
    if (s.skips[sub] >= 3) { nudge(s, sub, -0.3); s.skips[sub] = 0; }
  }

  // How much is watched each day, so batches can be sized to match: {day: {p: posts, r: reels, m: minutes}}.
  function use(s, what, n = 1, now = new Date()) {
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const d = ((s.usage ||= {})[day] ||= { p: 0, r: 0, m: 0 }); d[what] = +(d[what] + n).toFixed(1);
    const all = Object.keys(s.usage).sort(); for (const k of all.slice(0, Math.max(0, all.length - 30))) delete s.usage[k];
  }

  const stale = (p, now) => p.news && days(p.news, now) > 21;
  function score(s, p, now) {
    let x = weight(s, p) - 0.55 * Math.abs((p.level || 2) - level(s, p)) + noise(p.id + s.slot) * 0.9;
    if (p.news) x += Math.max(0, 1.4 - days(p.news, now) * 0.25);
    if (p.follows && s.lv[p.follows]) x += 4; // asked for, so it comes first
    else if (p.follows && s.liked[p.follows]) x += 1.6;
    if (p.note) x += 2.5; // written because of a note
    x += Math.max(0, 0.6 - days(p.made || '2026-01-01', now) * 0.1);
    return x;
  }
  // recent = posts already placed, newest last.
  function next(s, pool, recent, now = Date.now()) {
    const placed = new Set(recent.map((p) => p.id));
    const open = pool.filter((p) => !s.seen[p.id] && !placed.has(p.id) && !stale(p, now));
    if (!open.length) return null;
    s.slot++;
    const rare = open.filter((p) => weight(s, p) <= RARE), usual = open.filter((p) => weight(s, p) > RARE);
    if (rare.length && (s.slot % 25 === 0)) return rare[Math.floor(noise('r' + s.slot) * rare.length)];
    const list = usual.length ? usual : rare;
    const last = recent.slice(-7).reverse();
    let best = null, top = -1e9;
    for (const p of list) {
      let x = score(s, p, now);
      last.forEach((q, i) => {
        if (q.path[0] === p.path[0]) x -= i < 2 ? 1.6 : 0.6;
        if (key(q.path, 2) === key(p.path, 2)) x -= 1.4;
        if (p.news && q.news && i < 3) x -= 0.9;
      });
      if (x > top) { top = x; best = p; }
    }
    return best;
  }

  // Words people use for topics, beyond the labels themselves.
  const ALSO = {
    Art: 'arts artist artists painting paintings painter painters sculpture sculptures drawing drawings', Physics: 'physicist quantum relativity',
    Psychology: 'psychological mind minds behaviour behavior', Ecology: 'ecosystem ecosystems nature environment', Archaeology: 'archaeological ruins excavation excavations',
    History: 'historical historic', Biology: 'animal animals wildlife', Space: 'astronomy planets planet stars galaxy galaxies universe', Math: 'maths mathematics mathematical geometry',
    'Computer science': 'computers computing programming algorithms coding cs', Music: 'musical songs instruments', Philosophy: 'philosophical ethics', Language: 'languages linguistics words',
    Architecture: 'buildings building architectural', 'Food science': 'food cooking', Economics: 'economy economic money', News: 'news headlines', Geography: 'maps map', Design: 'designs', Chemistry: 'chemical chemicals', Anthropology: 'cultures culture', Geopolitics: 'geopolitical diplomacy international politics', Strategy: 'strategies strategic military war tactics', Literature: 'books book novels novel literary writers poetry', 'Earth science': 'weather geology climate',
  };
  const LESS = /\b(less|fewer|no more|no|stop|without|hate|dislike|bored of|tired of|too many|too much|not interested in|don'?t (?:like|want|show)|do not (?:like|want|show))\b/;
  const MORE = /\b(more|love|like|want|add|show me|give me|interested in)\b/;
  const EASY = /\b(simpler|easier|simple|basic|too (?:hard|difficult|advanced|complicated))\b/;
  const DEEP = /\b(deeper|harder|advanced|detailed|in depth|too (?:easy|simple|basic))\b/;

  // Returns {changes:{key:delta}, levels:{key:delta}, say} or null when unsure.
  function read(text, labels, post) {
    const t = ' ' + text.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ') + ' ';
    // A sentence that likes one part and dislikes another part of the same thing needs a real reader.
    if (/\b(but|except|unless|only|rather than|instead of|not the)\b/.test(t)) return null;
    const terms = [];
    for (const k of labels) terms.push([k.split(' > ').pop().toLowerCase(), k]);
    for (const [k, v] of Object.entries(ALSO)) if (k === 'News' || labels.includes(k)) for (const w of v.split(' ')) terms.push([w, k]);
    terms.sort((a, b) => b[0].length - a[0].length);
    const changes = {}, levels = {}; let dir = null, missed = false;
    for (let part of t.split(/[,;.!\n]| and (?=(?:less|fewer|more|no|stop|simpler|deeper)\b)/)) {
      if (!part.trim()) continue;
      const lv = EASY.test(part) ? -1 : DEEP.test(part) ? 1 : 0;
      const d = LESS.test(part) ? -1 : MORE.test(part) ? 1 : 0;
      if (lv) dir = { lv }; else if (d) dir = { d };
      if (!dir) { missed = true; continue; }
      let hit = false, rest = part;
      for (const [w, k] of terms) {
        const re = new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
        if (!re.test(rest)) continue;
        rest = rest.replace(re, ' '); hit = true;
        if (dir.lv) levels[k] = dir.lv; else changes[k] = dir.d;
      }
      if (!hit && post && /\b(this|these|it)\b/.test(part)) {
        const k = key(post.path, Math.min(2, post.path.length)); hit = true;
        if (dir.lv) levels[k] = dir.lv; else changes[k] = dir.d;
      }
      if (!hit) missed = true;
    }
    if (missed || !(Object.keys(changes).length + Object.keys(levels).length)) return null;
    const nm = (k) => k.split(' > ').pop().toLowerCase();
    const say = [...Object.entries(changes).map(([k, d]) => (d > 0 ? 'more ' : 'less ') + nm(k)), ...Object.entries(levels).map(([k, d]) => (d > 0 ? 'deeper ' : 'simpler ') + nm(k))].join(', ');
    return { changes, levels, say: say[0].toUpperCase() + say.slice(1) };
  }
  function apply(s, r, sign = 1) {
    for (const [k, d] of Object.entries(r.changes || {})) nudge(s, k, sign * d * (k.includes(' > ') ? 1.2 : 2));
    for (const [k, d] of Object.entries(r.levels || {})) s.levels[k] = +clamp((s.levels[k] || 0) + sign * d, -2, 3).toFixed(2);
  }

  const STEPS = [['Rarely', -4, -2], ['Less often', -1.5, -0.8], ['Normal', 0, 0], ['More often', 2, 1.2]];
  const stepOf = (s, k) => { const i = k.includes(' > ') ? 2 : 1, w = s.weights[k] || 0; return STEPS.reduce((b, x) => (Math.abs(x[i] - w) < Math.abs(b[i] - w) ? x : b))[0]; };
  const setStep = (s, k, name) => { const v = STEPS.find((x) => x[0] === name)[k.includes(' > ') ? 2 : 1]; if (v) s.weights[k] = v; else delete s.weights[k]; };

  return { key, blank, react, passed, use, next, weight, level, read, apply, STEPS, stepOf, setStep, noise };
})();
if (typeof module !== 'undefined') module.exports = Rank;
