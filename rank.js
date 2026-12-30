'use strict';
// How the feed decides what comes next, and how it reads a written note.
// No network and no page access here, so it can be tested on its own.
const Rank = (() => {
  const key = (path, n) => path.slice(0, n).join(' > ');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // Limits per depth: topic, subtopic, single subject.
  const LIM = [[-4, 3], [-2.5, 2], [-2, 1.5]];
  const RARE = -1.1; // below this a post only gets an occasional slot

  const blank = () => ({ v: 1, updated: 0, weights: {}, levels: {}, seen: {}, liked: {}, saved: {}, lv: {}, less: {}, skips: {}, events: [], notes: [], tuned: {}, usage: {}, slot: 0, shares: {}, mine: {}, gone: {} });

  function nudge(s, k, d) {
    const depth = k.split(' > ').length - 1, [a, b] = LIM[Math.min(depth, 2)];
    s.weights[k] = +clamp((s.weights[k] || 0) + d, a, b).toFixed(2);
    if (!s.weights[k]) delete s.weights[k];
  }
  const level = (s, p) => clamp(2 + (s.levels[key(p.path, 1)] || 0) + (p.path.length > 1 ? s.levels[key(p.path, 2)] || 0 : 0), 1, 5);
  const days = (iso, now) => (now - Date.parse(iso)) / 864e5;
  const noise = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };

  function log(s, act, id, now) { s.events.push({ act, id, at: new Date(now).toISOString() }); if (s.events.length > 400) s.events.splice(0, s.events.length - 400); }

  // Reactions. Each returns the line to show, or ''.
  function react(s, act, p, now = Date.now()) {
    const sub = key(p.path, Math.min(2, p.path.length)), top = key(p.path, 1), leaf = key(p.path, p.path.length), name = (k) => k.split(' > ').pop().toLowerCase();
    if (act === 'like') {
      // Likes set the shares below; they never touch the settings on the Topics page.
      if (!s.liked[p.id]) { s.liked[p.id] = now; delete s.skips[sub]; log(s, 'like', p.id, now); } else delete s.liked[p.id];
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

  /* How much of the feed each topic gets.
     1. Per day: likes divided by posts shown, so a topic isn't rewarded just for being shown more.
     2. That day's rates are turned into shares that add up to 1.
     3. Days are averaged with a half-life of a week. A day with few likes counts for less.
     4. The result is turned into shares again, with a minimum for every topic.
     Subtopics work the same way inside their topic. Settings and "Not interested" then scale the result, and may go below the minimum. */
  const HALF = 7, LEAST = 0.01, DISCOVER = 5; // every fifth post is a discovery
  const scale = (w) => (w > 0 ? 1 + 0.75 * w : w <= -2.5 ? 0.04 : Math.exp(1.0 * w));
  function average(items, name, today, start) {
    const names = new Set(items.map((x) => name(x.p))), byDay = new Map(), sum = new Map([...names].map((n) => [n, start / names.size]));
    for (const x of items) if (x.day != null) { const d = byDay.get(x.day) || byDay.set(x.day, new Map()).get(x.day), n = name(x.p), c = d.get(n) || d.set(n, [0, 0]).get(n); c[0] += x.liked; c[1]++; }
    let all = start;
    for (const [day, d] of byDay) {
      const likes = [...d.values()].reduce((t, c) => t + c[0], 0); if (!likes) continue;
      const rates = [...d].map(([n, c]) => [n, c[0] / (c[1] + 1)]), total = rates.reduce((t, x) => t + x[1], 0);
      const w = 0.5 ** (Math.max(0, today - day) / HALF) * (likes / (likes + 2)); all += w;
      for (const [n, v] of rates) sum.set(n, sum.get(n) + (w * v) / total);
    }
    return new Map([...sum].map(([n, v]) => [n, v / all]));
  }
  const even = (m) => { const t = [...m.values()].reduce((a, b) => a + b, 0) || 1; return new Map([...m].map(([k, v]) => [k, v / t])); };
  function shares(s, posts, today) {
    const items = posts.map((p) => ({ p, day: s.seen[p.id] ?? (s.liked[p.id] ? today : null), liked: s.liked[p.id] ? 1 : 0 })), groups = new Map();
    for (const x of items) (groups.get(x.p.path[0]) || groups.set(x.p.path[0], []).get(x.p.path[0])).push(x);
    const least = Math.min(LEAST, 0.4 / (groups.size || 1)), out = { top: new Map(), sub: new Map() };
    for (const [t, v] of average(items, (p) => p.path[0], today, 1.5)) out.top.set(t, (least + (1 - least * groups.size) * v) * scale(s.weights[t] || 0));
    out.top = even(out.top);
    // The same split again inside each topic, inside each subtopic, and so on for as long as posts share a branch.
    const split = (list, n) => {
      const kids = new Map(), up = key(list[0].p.path, n - 1); for (const x of list) { const k = key(x.p.path, n); (kids.get(k) || kids.set(k, []).get(k)).push(x); }
      const a = average(list, (p) => key(p.path, n), today, 1), m = new Map();
      for (const [k, v] of a) m.set(k, (0.25 / a.size + 0.75 * v) * scale(k === up ? 0 : 1.2 * (s.weights[k] || 0)));
      for (const [k, v] of even(m)) out.sub.set(k, v);
      for (const [k, l] of kids) if (k !== up && l.length > new Set(l.map((x) => key(x.p.path, n + 1))).size && l.some((x) => x.p.path.length > n)) split(l, n + 1);
    };
    for (const list of groups.values()) split(list, 2);
    return out;
  }
  /* News is weighed against the topics by the same rule (likes divided by posts shown, averaged over days), but its share
     may also swing with how much is happening: each four fresh stories add the like share once more. Always between 4% and 25%. */
  const NEWS = [0.04, 0.25];
  function news(s, posts, today) {
    const items = posts.map((p) => ({ p, day: s.seen[p.id] ?? (s.liked[p.id] ? today : null), liked: s.liked[p.id] ? 1 : 0 })), own = items.filter((x) => x.p.path[0] === 'News');
    if (!own.length) return { like: 0, sub: new Map() };
    const m = new Map(); for (const [k, v] of average(own, (p) => key(p.path, 2), today, 1)) m.set(k, v * scale(1.2 * (s.weights[k] || 0)));
    return { like: average(items, (p) => p.path[0], today, 1.5).get('News'), sub: even(m) };
  }
  const newsShare = (s, like, fresh) => { const w = s.weights.News || 0; return !fresh || w <= -2.5 ? 0 : clamp(like * scale(w) * (1 + fresh / 4), w < 0 ? NEWS[0] / 2 : NEWS[0], w < 0 ? NEWS[1] / 2 : NEWS[1]); };
  function score(s, p, now) {
    let x = (p.path.length > 2 ? s.weights[key(p.path, 3)] || 0 : 0) + (p.news ? (s.weights.News || 0) * 0.45 : 0) - 0.55 * Math.abs((p.level || 2) - level(s, p)) + noise(p.id + s.slot) * 0.9;
    if (p.news) x += Math.max(0, 1.4 - days(p.news, now) * 0.25);
    if (p.follows && s.liked[p.follows]) x += 1.6;
    x += Math.max(0, 0.6 - days(p.made || '2026-01-01', now) * 0.1);
    return x;
  }
  function draw(list, weigh) {
    const w = list.map(weigh), t = w.reduce((a, b) => a + b, 0); if (!(t > 0)) return null;
    let x = Math.random() * t; for (let i = 0; i < list.length; i++) if ((x -= w[i]) <= 0) return list[i]; return list[list.length - 1];
  }
  // recent = posts already placed, newest last. sh = shares(). past = topics of the last posts seen.
  function next(s, pool, recent, sh, past = [], now = Date.now()) {
    const placed = new Set(recent.map((p) => p.id)), rare = (p) => p.path.length > 2 && (s.weights[key(p.path, 3)] || 0) <= RARE;
    let open = pool.filter((p) => !s.seen[p.id] && !placed.has(p.id) && !stale(p, now));
    if (!open.length) return null;
    s.slot++;
    if (s.slot % 25 && open.some((p) => !rare(p))) open = open.filter((p) => !rare(p));
    const last = recent.slice(-7), near = new Set(last.slice(-2).map((p) => p.path[0])), best = (l) => l.map((p) => [score(s, p, now), p]).sort((a, b) => b[0] - a[0])[0][1];
    // Things that were asked for come first: deeper parts, then posts written for a note.
    const asked = open.filter((p) => (p.follows && s.lv[p.follows]) || p.note || (s.fresh || []).some((k) => key(p.path, k.split(' > ').length) === k)).filter((p) => !last.length || last[last.length - 1].path[0] !== p.path[0]);
    if (asked.length) return best(asked);
    const tops = [...new Set(open.map((p) => p.path[0]))]; let t = null;
    if (s.slot % DISCOVER === 0 && tops.length > 3) { // the topics seen least lately, unless they were turned down
      const n = {}; for (const x of [...past, ...recent.map((p) => p.path[0])].slice(-60)) n[x] = (n[x] || 0) + 1;
      const few = tops.filter((x) => (s.weights[x] || 0) > -1 && !near.has(x)).sort((a, b) => (n[a] || 0) - (n[b] || 0) || Math.random() - 0.5).slice(0, 6);
      t = draw(few, () => 1);
    }
    // Never a topic from the last two posts, so no topic can pass a third of the feed.
    t = t || draw(tops, (x) => (near.has(x) ? 0 : sh.top.get(x) || LEAST)) || draw(tops, (x) => (last.length && last[last.length - 1].path[0] === x ? 0 : sh.top.get(x) || LEAST)) || draw(tops, () => 1);
    let mine = open.filter((p) => p.path[0] === t);
    for (let n = 2; n < 5; n++) {
      const g = new Map(); for (const p of mine) { const k = key(p.path, n); (g.get(k) || g.set(k, []).get(k)).push(p); }
      if (n > 2) { // single subjects are weighed together; only real branches get a draw of their own
        if (![...g].some(([k, l]) => l.length > 1 && l.some((p) => p.path.length > n))) break;
        const one = [...g].filter(([, l]) => l.length < 2); if (one.length > 1) { one.forEach(([k]) => g.delete(k)); g.set(one.map(([k]) => k).join('|'), one.flatMap(([, l]) => l)); }
      }
      const k = draw([...g.keys()], (x) => x.split('|').reduce((v, y) => v + (sh.sub.get(y) || 0.05), 0) * 0.2 ** last.filter((q) => key(q.path, n) === x).length) || [...g.keys()][0];
      mine = g.get(k); if (mine.length < 2) break;
    }
    return best(mine);
  }
  // Older versions stored each like in the settings. This takes them out again, once.
  function unlike(s, posts) {
    if (s.ema) return false; s.ema = 1; const add = {};
    for (const p of posts) if (s.liked[p.id]) p.path.forEach((_, i) => { const k = key(p.path, i + 1); add[k] = (add[k] || 0) + [0.3, 0.6, 0.3][i]; });
    for (const k in add) if (s.weights[k] > 0) { s.weights[k] = +Math.max(0, s.weights[k] - add[k]).toFixed(2); if (!s.weights[k]) delete s.weights[k]; }
    return true;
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

  return { key, blank, react, passed, use, next, shares, news, newsShare, draw, unlike, level, read, apply, STEPS, stepOf, setStep, noise };
})();
if (typeof module !== 'undefined') module.exports = Rank;
