// flow.js: one flow of the map played as a film. The boxes and lines are where the map puts them (layout.js);
// each step sends what it passes from one box to the other, and the context that runs it lights up.
const FILM = JSON.parse(document.getElementById('film-data').textContent);
const NODES = FILM.nodes, F = FILM.flow;
const LAYERS = FILM.layers.filter((l) => !l.cross);
// what layout.js asks of its page
function bandsOf(f) { return f.bands || LAYERS; }
function dsaInfo(id) { const n = NODES[id]; return n && n.shape ? { shape: n.shape } : null; }
function expansion() { return null; }

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, parent, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}
function h(tag, attrs, parent, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}
const fmt = new Intl.NumberFormat('ja-JP');
const smooth = (u) => u * u * (3 - 2 * u);
const setCls = (e, c, on) => { if (e && e.classList.contains(c) !== on) e.classList.toggle(c, on); };
const setAttr = (e, a, v) => { if (e && e.getAttribute(a) !== v) e.setAttribute(a, v); };
const plain = (s) => String(s || '').replace(/!?\[\[([\w.\-]+)\]\]/g, (m, id) => (NODES[id] ? NODES[id].title : id));

// ---- colours: layers as the map gives them; who runs as the map's lens does ----
const TONES = ['app', 'lib', 'os', 'kernel', 'emu'];
const SLOT = Object.fromEntries(LAYERS.slice(0, TONES.length).map((l, i) => [l.id, TONES[i]]));
const toneOf = (layer) => (layer ? SLOT[layer.tone || layer.id] || '' : '');
const RUN_SLOTS = ['app', 'svc', 'irq'];
const RUNS = [...new Set(Object.values(NODES).filter((n) => n.kind === 'context' && n.run).map((n) => n.run))].slice(0, RUN_SLOTS.length);
const CTX = Object.fromEntries(Object.entries(NODES).filter(([, n]) => n.kind === 'context' && RUNS.includes(n.run)).map(([id, n]) => [id, RUN_SLOTS[RUNS.indexOf(n.run)]]));
const EDGE_NAME = { call: '呼び出し', syscall: 'syscall', return: '戻り・返事', signal: '割り込み・通知', msg: '列を通す', data: '読み書き' };

// ---- the map's geometry ----
autoLayout(F);
autoPorts(F);
const L = layout(F);
const ROUTES = [];
for (const st of F.steps) ROUTES.push(route(L, F, st, ROUTES));
const ctxOf = new Map();
for (const rg of F.regions || []) for (const id of rg.boxes) ctxOf.set(id, rg.node);
{ let n = 0; for (const st of F.steps) if (st.alt) st.alt.no = 'ABCDEFGH'[n++]; }
const MAIN = F.steps.map((_, i) => i).filter((i) => !F.steps[i].alt);
const box = (id) => boxById(F, id);
const runOf = (ctx) => (ctx ? CTX[ctx] || '' : '');
// The context running at a moment of step i: the sender's until the value arrives, then the receiver's. A box outside
// every context (a device, a queue, a store) keeps the one before.
function runningAt(k, p) {
  const st = F.steps[MAIN[k]], from = ctxOf.get(st.from), to = ctxOf.get(st.to);
  if (p >= 0.62 && to) return to;
  if (from) return from;
  return k > 0 ? runningAt(k - 1, 1) : null;
}

// ---- drawing the map once; the film only changes classes and moves the values ----
const svg = document.getElementById('map');
svg.setAttribute('viewBox', `0 0 ${W} ${L.height}`);
svg.setAttribute('aria-label', `${F.tab}：${F.title || ''}。層に並べた関数と置き場、そのあいだの ${MAIN.length} の手順`);
const defs = el('defs', {}, svg);
for (const r of ['', 'app', 'svc', 'irq', 'ink']) {
  const c = r ? ` mk-${r}` : '', id = (k) => `${k}${r ? '-' + r : ''}`;
  el('path', { class: `mk-fill${c}`, d: 'M1,1L11,6L1,11z' }, el('marker', { id: id('h'), viewBox: '0 0 12 12', refX: 10, refY: 6, markerWidth: 12, markerHeight: 12, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs));
  el('path', { class: `mk-open mk-o${c}`, d: 'M1.5,1.5L10.5,6L1.5,10.5' }, el('marker', { id: id('o'), viewBox: '0 0 12 12', refX: 10, refY: 6, markerWidth: 12, markerHeight: 12, markerUnits: 'userSpaceOnUse', orient: 'auto' }, defs));
  el('circle', { class: `mk-dot mk-d${c}`, cx: 6, cy: 6, r: 4 }, el('marker', { id: id('dot'), viewBox: '0 0 12 12', refX: 6, refY: 6, markerWidth: 12, markerHeight: 12, markerUnits: 'userSpaceOnUse' }, defs));
  el('rect', { class: `mk-gate mk-g${c}`, x: 1.5, y: 1.5, width: 11, height: 11, rx: 2 }, el('marker', { id: id('gate'), viewBox: '0 0 14 14', refX: 7, refY: 7, markerWidth: 14, markerHeight: 14, markerUnits: 'userSpaceOnUse' }, defs));
}
// bands, one per layer
const shade = (() => { let prev = null, sh = 1; return L.rows.map((r, i) => { const t = toneOf(r.layer); sh = t ? (t === prev ? 1 - sh : 1) : i % 2; prev = t; return sh; }); })();
L.rows.forEach((r, i) => {
  const t = toneOf(r.layer);
  el('rect', { class: `band-${shade[i]}${t ? ' t-' + t : ''}`, x: 0, y: r.y, width: W, height: r.h }, svg);
  if (t) el('rect', { class: `s-${t}`, x: 0, y: r.y, width: 4, height: r.h }, svg);
  if (i > 0) el('line', { class: 'band-line', x1: 0, x2: W, y1: r.y, y2: r.y }, svg);
  for (let k = 1, ly = r.y; k < r.lanes; k++) { ly += r.laneH[k - 1]; el('line', { class: 'lane-line', x1: LABEL_W, x2: W, y1: ly, y2: ly }, svg); }
  el('text', { class: 'band-name', x: 12, y: r.y + r.h / 2 - 4 }, svg, r.layer.name);
  el('text', { class: 'band-sub', x: 12, y: r.y + r.h / 2 + 14 }, svg, r.layer.sub || '');
  if (!r.lanes) el('text', { class: 'band-empty', x: LABEL_W + 14, y: r.y + r.h / 2 + 4 }, svg, 'この流れは通らない');
});
el('line', { class: 'band-line', x1: LABEL_W, x2: LABEL_W, y1: TOP, y2: L.height - TOP }, svg);
// contexts: dashed frames in the colour of who runs them
const REGION = new Map();
for (const rg of F.regions || []) {
  const gs = rg.boxes.map((id) => geom(L, box(id)));
  const x0 = Math.max(LABEL_W + 6, Math.min(...gs.map((g) => g.x)) - 12), y0 = Math.min(...gs.map((g) => g.y)) - 18;
  const x1 = Math.min(W - 4, Math.max(...gs.map((g) => g.x + g.w)) + 12), y1 = Math.max(...gs.map((g) => g.y + g.h)) + 12;
  const at = rg.at || 'tl';
  let tx = x0 + 10, ty = y0 + 4, anchor = 'start';
  if (at === 'tr') { tx = x1 - 10; anchor = 'end'; }
  if (at === 'bl') ty = y1 + 4;
  if (at === 'br') { tx = x1 - 10; ty = y1 + 4; anchor = 'end'; }
  if (at === 'r') { tx = x1 + 8; ty = (y0 + y1) / 2 + 4; }
  const run = runOf(rg.node);
  const g = el('g', { class: `region spot${run ? ' r-' + run : ''}` }, svg);
  el('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 10 }, g);
  el('text', { x: tx, y: ty, 'text-anchor': anchor }, g, rg.label);
  REGION.set(rg.node, g);
}
// boxes
const BOX = new Map(), SLOTS = new Map();
for (const b of F.boxes) {
  const g0 = geom(L, b), n = NODES[b.node] || {}, t = toneOf(L.rows.find((rw) => rw.layer.id === b.layer)?.layer);
  const run = runOf(ctxOf.get(b.id));
  const g = el('g', { class: `box spot k-${n.kind || 'func'}${run ? ' r-' + run : ''}` }, svg);
  el('title', {}, g, n.title || b.title);
  if (n.kind === 'store') el('rect', { class: 'back', x: g0.x + 5, y: g0.y - 5, width: g0.w, height: g0.h, rx: 8 }, g);
  el('rect', { class: 'body', x: g0.x, y: g0.y, width: g0.w, height: g0.h, rx: n.kind === 'hw' ? 2 : 8 }, g);
  if (t) el('rect', { class: `s-${t}`, x: g0.x + 3.5, y: g0.y + 8, width: 3, height: g0.h - 16, rx: 1.5 }, g);
  el('text', { class: `title${isJa(b.title) ? ' ja' : ''}`, x: g0.x + 10, y: g0.y + 22 }, g, b.title);
  if (b.slots) {
    const sw = (g0.w - 20 - (b.slots.length - 1) * 4) / b.slots.length, cells = [];
    b.slots.forEach((s, k) => {
      const c = el('g', { class: 'slot' }, g), sx = g0.x + 10 + k * (sw + 4);
      el('rect', { x: sx, y: g0.y + 34, width: sw, height: 24, rx: 3 }, c);
      el('text', { x: sx + sw / 2, y: g0.y + 50, 'text-anchor': 'middle' }, c, s);
      cells.push(c);
    });
    SLOTS.set(b.id, cells);
  } else {
    if (b.ns) el('text', { class: 'ns', x: g0.x + 10, y: g0.y + 39 }, g, b.ns);
    if (b.sub) el('text', { class: 'sub', x: g0.x + 10, y: g0.y + 57 }, g, b.sub);
  }
  BOX.set(b.id, g);
}
// the steps' lines and their numbers
const EDGE = [], PILL = [];
F.steps.forEach((st, i) => {
  const d = ROUTES[i].d, g = el('g', { class: `edge spot k-${st.kind}${st.alt ? ' alt' : ''}` }, svg);
  const line = el('path', { class: 'line', d }, g);
  el('path', { class: 'run', d }, g);
  EDGE[i] = { g, line };
});
F.steps.forEach((st, i) => {
  if (st.alt) return;
  const [x, y] = ROUTES[i].mid, g = el('g', { class: 'pill spot' }, svg);
  el('circle', { cx: x, cy: y, r: 10 }, g);
  el('text', { x, y: y + 4, 'text-anchor': 'middle' }, g, String(i + 1));
  PILL[i] = g;
});
// markers follow the colour of the line they end
function markLine(i, run) {
  const st = F.steps[i], r = run ? '-' + run : '';
  setAttr(EDGE[i].line, 'marker-end', `url(#${st.kind === 'return' ? 'o' : 'h'}${r})`);
  if (st.kind === 'data') setAttr(EDGE[i].line, 'marker-start', `url(#dot${r})`);
  if (st.kind === 'syscall') setAttr(EDGE[i].line, 'marker-start', `url(#gate${r})`);
}
F.steps.forEach((_, i) => markLine(i, ''));
const movers = el('g', { class: 'movers', 'aria-hidden': 'true' }, svg);
const MV = (() => {
  const g = el('g', { class: 'mv' }, movers), r = el('rect', { x: 0, y: 0, height: 22, rx: 11 }, g);
  const t = el('text', { x: 10, y: 15 }, g), n = el('tspan', { class: 'mn' }, t), v = el('tspan', { class: 'mval', dx: 6 }, t);
  return { g, r, n, v, key: null, w: 0 };
})();

// ---- what the steps do to a queue drawn with slots: 入れる fills the next slot, 出す empties the oldest ----
function slotsAfter(boxId, k) {
  const b = box(boxId), cells = SLOTS.get(boxId);
  if (!cells) return null;
  let full = 0;
  for (let j = 0; j <= k; j++) for (const op of F.steps[MAIN[j]].ops || []) {
    if (!F.boxes.some((x) => x.id === boxId && x.node === op.node)) continue;
    if (op.kind === '入れる') full = Math.min(cells.length, full + 1);
    if (op.kind === '出す') full = Math.max(0, full - 1);
  }
  return full;
}

// ---- the film's marks: an overview, then each step of the main way ----
const routeLen = (i) => ROUTES[i].pts.reduce((a, p, k, ps) => (k ? a + Math.abs(p[0] - ps[k - 1][0]) + Math.abs(p[1] - ps[k - 1][1]) : 0), 0);
const MARKS = [];
const pushMark = (m) => { const start = MARKS.length ? MARKS[MARKS.length - 1].end : 0; MARKS.push({ ...m, start, end: start + m.w }); };
pushMark({ overview: true, w: 1.4, label: 'この流れの全体', short: '全体', major: true });
MAIN.forEach((i, k) => {
  const st = F.steps[i];
  pushMark({ k, w: 1 + Math.min(0.5, routeLen(i) / 1800), label: `${i + 1}. ${st.verb || EDGE_NAME[st.kind]}`, short: `手順 ${i + 1}`, major: k === 0 || runningAt(k, 1) !== runningAt(k - 1, 1) });
});
const REST = 0.94;
const restAt = (m) => MARKS[m].start + REST * MARKS[m].w;
const markOf = (time) => {
  const t = Math.min(time, MARKS[MARKS.length - 1].end - 1e-9);
  let lo = 0, hi = MARKS.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (MARKS[mid].start <= t) lo = mid; else hi = mid - 1; }
  return lo;
};

// ---- who is running: one pill per context the flow passes through ----
const runsBox = document.getElementById('runs');
h('span', { class: 'lbl' }, runsBox, 'いま CPU で走っている：');
const RUNPILL = new Map();
{
  const seen = [];
  for (let k = 0; k < MAIN.length; k++) for (const c of [ctxOf.get(F.steps[MAIN[k]].from), ctxOf.get(F.steps[MAIN[k]].to)]) if (c && !seen.includes(c)) seen.push(c);
  const none = h('span', { class: 'rp none' }, runsBox);
  h('i', {}, none); none.append('ほかのもの');
  RUNPILL.set(null, none);
  for (const c of seen) {
    const n = NODES[c] || {}, run = runOf(c);
    const p = h('span', { class: `rp${run ? ' r-' + run : ''}${n.kernel ? ' k' : ''}`, title: `${n.title || c}${n.run ? '：' + n.run : ''}${n.kernel ? '（カーネルの中）' : ''}` }, runsBox);
    h('i', {}, p);
    p.append((F.regions.find((r) => r.node === c) || {}).label || n.title || c);
    RUNPILL.set(c, p);
  }
}

// ---- drawing a moment ----
function drawStep(k, p) {
  const i = MAIN[k], st = F.steps[i];
  // the value goes out in the colour of what runs when it leaves (a device's signal leaves from none)
  const now = runningAt(k, p), run = runOf(runningAt(k, 0));
  for (const [c, pill] of RUNPILL) setCls(pill, 'on', c === now);
  for (const [c, g] of REGION) setCls(g, 'on', c === now);
  // boxes: the two ends of this step light, the boxes the flow has reached stay, the rest step back
  const reached = new Set();
  for (let j = 0; j <= k; j++) { reached.add(F.steps[MAIN[j]].from); if (j < k || p >= 0.62) reached.add(F.steps[MAIN[j]].to); }
  for (const [id, g] of BOX) {
    const lit = (id === st.from && p < 0.7) || (id === st.to && p >= 0.62);
    setCls(g, 'lit', lit);
    setCls(g, 'faded', !reached.has(id) && id !== st.to);
  }
  F.steps.forEach((s, j) => {
    const kk = MAIN.indexOf(j), e = EDGE[j];
    const isNow = j === i, done = kk >= 0 && kk < k;
    setCls(e.g, 'now', isNow);
    setCls(e.g, 'live', isNow && p >= 0.06 && p <= 0.72);
    setCls(e.g, 'done', done);
    setCls(e.g, 'todo', !isNow && !done);
    for (const r of RUN_SLOTS) setCls(e.g, 'r-' + r, isNow && run === r);
    markLine(j, isNow ? run || 'ink' : '');
    if (PILL[j]) {
      setCls(PILL[j], 'now', isNow);
      setCls(PILL[j], 'todo', !isNow && !done);
      for (const r of RUN_SLOTS) setCls(PILL[j], 'r-' + r, isNow && run === r);
    }
  });
  for (const [id, cells] of SLOTS) {
    const before = k > 0 ? slotsAfter(id, k - 1) : 0, after = slotsAfter(id, k);
    const full = p >= 0.62 ? after : before;
    cells.forEach((c, j) => { setCls(c, 'full', j < full); for (const r of RUN_SLOTS) setCls(c, 'r-' + r, j < full && run === r); });
  }
  // the value on its way: from the sender's box to the receiver's, along the step's line
  const t0 = 0.06, t1 = 0.72, u = Math.min(1, Math.max(0, (p - t0) / (t1 - t0)));
  const pts = ROUTES[i].pts, cum = [0];
  for (let j = 1; j < pts.length; j++) cum.push(cum[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
  const total = cum[cum.length - 1] || 1, s = smooth(u) * total;
  let j = 1;
  while (j < pts.length - 1 && cum[j] < s) j++;
  const a = pts[j - 1], b = pts[j], f = Math.min(1, Math.max(0, (s - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1)));
  const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
  const name = st.verb || EDGE_NAME[st.kind], value = st.data && st.data.label ? st.data.label + (st.data.fields ? `{${st.data.fields.join(', ')}}` : '') : '';
  const key = `${name}|${value}|${run}`;
  if (MV.key !== key) {
    MV.key = key;
    MV.g.setAttribute('class', `mv${run ? ' r-' + run : ''}`);
    MV.n.textContent = name;
    MV.v.textContent = value;
    MV.w = Math.round(10 + textW(name, 11) + (value ? 6 + textW(value, 12, true) : 0) + 10);
    MV.r.setAttribute('width', MV.w);
  }
  setAttr(MV.g, 'transform', `translate(${(x - MV.w / 2).toFixed(1)},${(y - 11).toFixed(1)})`);
  MV.g.style.opacity = (p < t0 ? 0 : p > 0.86 ? Math.max(0, 1 - (p - 0.86) / 0.08) : Math.min(1, (p - t0) / 0.05)).toFixed(2);
}
function drawOverview() {
  for (const [, pill] of RUNPILL) setCls(pill, 'on', false);
  for (const [, g] of REGION) setCls(g, 'on', false);
  for (const [, g] of BOX) { setCls(g, 'lit', false); setCls(g, 'faded', false); }
  F.steps.forEach((s, j) => {
    const e = EDGE[j];
    for (const c of ['now', 'live', 'done', 'todo', 'r-app', 'r-svc', 'r-irq']) setCls(e.g, c, false);
    setCls(e.g, 'todo', !!s.alt);
    markLine(j, '');
    if (PILL[j]) for (const c of ['now', 'todo', 'r-app', 'r-svc', 'r-irq']) setCls(PILL[j], c, false);
  });
  for (const [, cells] of SLOTS) cells.forEach((c) => setCls(c, 'full', false));
  MV.g.style.opacity = '0';
}
function render(time) {
  const M = MARKS[markOf(time)];
  if (M.overview) { drawOverview(); return; }
  drawStep(M.k, Math.min(1, (time - M.start) / M.w));
}

// ---- the words under the map ----
const TRACE = FILM.trace;
// The pages that teach the flow (its 学ぶ lines), linked on the last step: those the set has beside the film.
const LEARN = (F.learn || []).filter((l) => FILM.pages && FILM.pages[l.page]);
const learnLine = document.getElementById('learn');
if (LEARN.length) learnLine.parentElement.classList.add('has-learn');
function showLearn(on) {
  learnLine.replaceChildren();
  learnLine.hidden = !on;
  if (!on) return;
  learnLine.append('→ コードを読みながら学ぶ：');
  LEARN.forEach((l, j) => { if (j) learnLine.append('・'); h('a', { href: FILM.pages[l.page] }, learnLine, l.label); });
}
function caption(m) {
  const M = MARKS[m], head = document.getElementById('headline'), badges = document.getElementById('badges'), text = document.getElementById('now-text'), clock = document.getElementById('clock');
  head.replaceChildren(); badges.replaceChildren(); clock.replaceChildren();
  head.className = 'headline';
  document.querySelectorAll('#steps li').forEach((li) => li.classList.toggle('cur', !M.overview && Number(li.dataset.step) === MAIN[M.k]));
  showLearn(LEARN.length > 0 && !M.overview && M.k === MAIN.length - 1);
  if (M.overview) {
    h('span', {}, head, F.title || F.tab);
    h('span', { class: 'badge accent' }, badges, 'この流れ');
    const ctxs = [...RUNPILL.keys()].filter(Boolean).map((c) => (F.regions.find((r) => r.node === c) || {}).label || NODES[c].title);
    text.textContent = `${MAIN.length} の手順で、${ctxs.join('・')} を通ります。色は、そのとき CPU で走っているもの（上の列）です。` + (TRACE ? `数は記録「${TRACE.title}」から取りました。` : '');
    clock.append('はじめ：全体');
    return;
  }
  const i = MAIN[M.k], st = F.steps[i], c = runningAt(M.k, 0), run = runOf(c), A = box(st.from), B = box(st.to);
  if (run) head.classList.add('r-' + run);
  h('span', { class: 'no' }, head, String(i + 1));
  h('span', {}, head, st.verb || EDGE_NAME[st.kind]);
  h('span', { class: 'ends' }, head, `${A.short || A.title} → ${B.short || B.title}`);
  if (st.data && st.data.label && st.data.chip !== false) h('span', { class: 'data' }, head, st.data.label + (st.data.fields ? `{${st.data.fields.join(', ')}}` : ''));
  h('span', { class: 'badge' }, badges, EDGE_NAME[st.kind]);
  if (c) h('span', { class: `badge run r-${runOf(c)}` }, badges, (F.regions.find((r) => r.node === c) || {}).label || NODES[c].title);
  else h('span', { class: 'badge' }, badges, 'スレッドの外から');
  const tr = TRACE && TRACE.steps[i];
  if (tr) h('span', { class: 'badge', title: '記録で、キーが届いてからここまでに CPU が実行した命令の数' }, badges, `ここまで ${fmt.format(tr.instr)} 命令`);
  text.textContent = plain(st.label) + (st.data && st.data.note ? ` ${plain(st.data.note)}` : '');
  clock.append('手順 ');
  h('b', {}, clock, String(i + 1));
  clock.append(` / ${MAIN.length}`);
}

// ---- the page around the film ----
document.getElementById('title').textContent = F.tab;
{
  const lead = document.getElementById('lead');
  lead.textContent = `${F.title || ''}。${MAIN.length} の手順を、スクロールで 1 つずつ再生します。`;
  if (FILM.map) { lead.append(' '); h('a', { href: FILM.map }, lead, '地図で見る'); }
}
const stepsList = document.getElementById('steps');
F.steps.forEach((st, i) => {
  const li = h('li', { 'data-step': i, tabindex: st.alt ? null : 0, class: st.alt ? 'alt' : null }, stepsList);
  h('span', { class: 'n' }, li, st.alt ? `もし${st.alt.no || ''}` : String(i + 1));
  const d = h('div', {}, li);
  h('span', { class: 'v' }, d, st.alt ? `${st.alt.when}なら${st.verb ? '：' + st.verb : ''}` : st.verb || EDGE_NAME[st.kind]);
  d.append(' ');
  h('span', { class: 'e' }, d, `${box(st.from).short || box(st.from).title} → ${box(st.to).short || box(st.to).title}・${EDGE_NAME[st.kind]}`);
  h('p', {}, d, plain(st.label));
  if (st.alt) return;
  const go = () => film.go(MARKS.findIndex((m) => m.k === MAIN.indexOf(i)));
  li.addEventListener('click', go);
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
});
const sources = document.getElementById('sources');
for (const s of FILM.sources || []) h('li', {}, sources, s);

// ---- on a narrow screen the map scrolls sideways (the stage is not pinned): keep the step being shown in view ----
const mapWrap = svg.parentElement, stillMotion = matchMedia('(prefers-reduced-motion: reduce)');
function follow(m) {
  const M = MARKS[m], room = mapWrap.clientWidth, full = mapWrap.scrollWidth;
  if (!M || full <= room + 1 || document.getElementById('film').classList.contains('pinned')) return;
  const scale = svg.getBoundingClientRect().width / W;
  let left;
  if (M.overview) {   // the whole flow: from its leftmost box
    left = Math.min(...F.boxes.map((b) => geom(L, b).x)) * scale - 12;
  } else {            // one step: its two boxes and its line, or, wider than the window, where the value arrives
    const i = MAIN[M.k], a = geom(L, box(F.steps[i].from)), b = geom(L, box(F.steps[i].to));
    const xs = [a.x, a.x + a.w, b.x, b.x + b.w, ...ROUTES[i].pts.map((p) => p[0])];
    const lo = Math.min(...xs) * scale - 12, hi = Math.max(...xs) * scale + 12;
    left = hi - lo <= room ? (lo + hi - room) / 2 : b.cx * scale - room / 2;
  }
  mapWrap.scrollTo({ left: Math.max(0, Math.min(left, full - room)), behavior: stillMotion.matches ? 'auto' : 'smooth' });
}

const film = createFilm({
  marks: MARKS, restAt, render, onMark: (m) => { caption(m); follow(m); },
  section: document.getElementById('film'), stage: document.getElementById('stage'), rail: document.getElementById('rail'),
  slider: document.getElementById('slider'), speed: document.getElementById('speed'),
  controls: { first: document.getElementById('b-first'), prev: document.getElementById('b-prev'), next: document.getElementById('b-next'), play: document.getElementById('b-play') },
  pxPerUnit: 120,
});
if (location.hash === '#debug') Object.assign(window, { __film: film, __marks: MARKS, __restAt: restAt });
