// The map's geometry, shared by the viewer (viewer.html) and the films (film/flow.html): bands by layer, where
// boxes go, where lines meet them and how a step's line runs. The page that includes it defines bandsOf(f),
// dsaInfo(id) and, for a box opened in place, expansion(f, id).
const W = 1100, LABEL_W = 128, LANE_H = 120, EMPTY_H = 48, TOP = 8, BOX_Y = 28, BOX_H = 68;
const boxById = (f, id) => f.boxes.find((b) => b.id === id);
const textW = (s, px, mono) => [...String(s)].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? px : px * (mono ? 0.6 : 0.56)), 0);
const isJa = (s) => /[぀-ヿ一-鿿]/.test(s);

// ---- Geometry of the map ----
function layout(f, openId) {
  const X = openId ? expansion(f, openId) : null, rows = [];
  let y = TOP;
  for (const l of bandsOf(f)) {
    const own = f.boxes.filter((b) => b.layer === l.id);
    const lanes = own.length ? Math.max(...own.map((b) => (b.lane || 0) + 1)) : 0;
    const laneH = Array.from({ length: lanes }, (_, k) => LANE_H + (X && X.layer === l.id && X.lane === k ? X.extra : 0));
    const h = lanes ? laneH.reduce((a, v) => a + v, 0) : EMPTY_H;
    rows.push({ layer: l, y, lanes, h, laneH });
    y += h;
  }
  return { rows, height: y + TOP, f, X };
}
// Lines meet a box at its top, its bottom or the middle of its name row, so they stay straight when a box opens downward.
function geom(L, b) {
  const r = L.rows.find((row) => row.layer.id === b.layer), lane = b.lane || 0;
  const top = r.y + r.laneH.slice(0, lane).reduce((a, v) => a + v, 0), y = top + BOX_Y;
  const X = L.X, open = !!X && X.id === b.id, x = X && X.xs.has(b.id) ? X.xs.get(b.id) : b.x, w = open ? X.w : b.w, h = open ? X.h : BOX_H;
  return { row: L.rows.indexOf(r), lane, top, bottom: top + (r.laneH[lane] || LANE_H), x, y, w, h, cx: x + w / 2, cy: y + BOX_H / 2, open };
}
function crosses(p, q, g) {
  const x0 = g.x - 2, x1 = g.x + g.w + 2, y0 = g.y - 2, y1 = g.y + g.h + 2;
  if (p[0] === q[0]) { const lo = Math.min(p[1], q[1]), hi = Math.max(p[1], q[1]); return p[0] > x0 && p[0] < x1 && hi > y0 && lo < y1; }
  const lo = Math.min(p[0], q[0]), hi = Math.max(p[0], q[0]);
  return p[1] > y0 && p[1] < y1 && hi > x0 && lo < x1;
}
// Orthogonal route; the horizontal run goes beside whichever end leaves the path clear of other boxes.
// Two segments lying on each other: the same direction, within a few pixels, overlapping by more than a little.
function onTop(p, q, r, t) {
  const v1 = Math.abs(p[0] - q[0]) < 0.5, v2 = Math.abs(r[0] - t[0]) < 0.5, h1 = Math.abs(p[1] - q[1]) < 0.5, h2 = Math.abs(r[1] - t[1]) < 0.5;
  if (v1 && v2 && Math.abs(p[0] - r[0]) < 4) return Math.min(Math.max(p[1], q[1]), Math.max(r[1], t[1])) - Math.max(Math.min(p[1], q[1]), Math.min(r[1], t[1])) > 8;
  if (h1 && h2 && Math.abs(p[1] - r[1]) < 4) return Math.min(Math.max(p[0], q[0]), Math.max(r[0], t[0])) - Math.max(Math.min(p[0], q[0]), Math.min(r[0], t[0])) > 8;
  return false;
}
function route(L, f, st, prior = []) {
  const A = boxById(f, st.from), B = boxById(f, st.to), a = geom(L, A), b = geom(L, B);
  const [dxa, dxb] = st.dx || [0, 0];
  let cands;
  if (a.row === b.row && a.lane === b.lane) {
    cands = [b.x > a.x ? [[a.x + a.w, a.cy], [b.x, b.cy]] : [[a.x, a.cy], [b.x + b.w, b.cy]]];
  } else {
    const up = b.y < a.y, sx = a.cx + dxa, ex = b.cx + dxb;
    const sy = up ? a.y : a.y + a.h, ey = up ? b.y + b.h : b.y;
    const l1 = (up ? a.top : a.bottom) + (st.ly || 0), l2 = (up ? b.bottom : b.top) + (st.ly || 0);
    cands = sx === ex ? [[[sx, sy], [ex, ey]]] : [];
    cands.push(...[l1, l2].map((ly) => [[sx, sy], [sx, ly], [ex, ly], [ex, ey]]));
    // When rows lie between, a way round: along the first band edge to a clear corridor, down it, then along the last edge.
    if (Math.abs(l1 - l2) > 1) {
      const xs = new Set([LABEL_W + 12]);
      for (const x of f.boxes) { const g = geom(L, x); xs.add(g.x - 16); xs.add(g.x + g.w + 16); }
      for (const cx of xs) if (cx > LABEL_W + 4 && cx < W - 4) cands.push([[sx, sy], [sx, l1], [cx, l1], [cx, l2], [ex, l2], [ex, ey]]);
    }
  }
  const others = f.boxes.filter((x) => x !== A && x !== B).map((x) => geom(L, x));
  // crossing a box is the worst; then the shorter, straighter way wins
  const cost = (pts) => {
    let n = 0, len = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      for (const g of others) if (crosses(pts[i], pts[i + 1], g)) n++;
      len += Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]);
    }
    let shared = 0;
    for (const r of prior) for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < r.pts.length - 1; k++) if (onTop(pts[i], pts[i + 1], r.pts[k], r.pts[k + 1])) shared++;
    return n * 1000 + shared * 300 + len + 30 * Math.max(0, pts.length - 2);
  };
  const pts = cands.reduce((best, c) => (cost(c) < cost(best) ? c : best));
  let at = 0, best = -1;
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]);
    if (len > best) { best = len; at = i; }
  }
  const p = pts[at], q = pts[at + 1];
  return { d: 'M' + pts.map((v) => v.join(',')).join('L'), pts, mid: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], horizontal: p[1] === q[1], segLen: best };
}

// ---- Where boxes go: the text names only boxes and steps. Bands are fixed by layer; inside a band, boxes keep the
// order the steps first reach them, lean toward the boxes they talk to, and take a second lane when one row is too narrow.
function autoLayout(f) {
  const bands = bandsOf(f), X0 = LABEL_W + 22, X1 = W - 12, GAP = 46;
  const first = new Map();
  f.steps.forEach((st, i) => { for (const id of [st.from, st.to]) if (!first.has(id)) first.set(id, st.alt ? 1000 + i : i); });
  f.boxes.forEach((b, k) => { if (!first.has(b.id)) first.set(b.id, 2000 + k); });
  for (const b of f.boxes) {
    if (b.w) continue;
    const parts = [textW(b.title, 14, !isJa(b.title)) + 30, b.ns ? textW(b.ns, 12, true) + 24 : 0, b.sub ? textW(b.sub, 12) + 24 : 0, 120,
      b.slots ? b.slots.reduce((a, t) => a + Math.max(40, textW(t, 12, true) + 14), 0) + 16 + 4 * (b.slots.length - 1) : 0, b.bits ? 200 : 0,
      dsaInfo(b.node) && dsaInfo(b.node).shape ? 220 : 0];
    b.w = Math.min(280, Math.ceil(Math.max(...parts) / 10) * 10);
  }
  const talk = (b) => f.steps.filter((st) => !st.alt && (st.from === b.id || st.to === b.id)).map((st) => boxById(f, st.from === b.id ? st.to : st.from));
  const bandAt = (b) => bands.findIndex((l) => l.id === b.layer);
  for (const band of bands) {
    const own = f.boxes.filter((b) => b.layer === band.id);
    if (!own.length) continue;
    if (own.some((b) => b.lane != null)) { for (const b of own) b.lane = b.lane || 0; continue; }
    const need = own.reduce((a, b) => a + b.w, 0) + GAP * (own.length - 1);
    for (const b of own) b.lane = 0;
    if (need <= X1 - X0) continue;
    // two lanes, only as many boxes down as it takes: first those only another way reaches, then those that talk most to the layers below
    const pull = (b) => talk(b).reduce((a, o) => a + Math.sign(bandAt(o) - bandAt(b)), 0);
    const side = (b) => (talk(b).length ? 0 : 1);
    const down = [...own].sort((a, b) => side(b) - side(a) || pull(b) - pull(a) || first.get(b.id) - first.get(a.id));
    let top = need;
    for (const b of down) {
      if (top <= X1 - X0) break;
      b.lane = 1; top -= b.w + GAP;
    }
  }
  const rows = new Map();
  for (const b of f.boxes) { const k = b.layer + '|' + b.lane; if (!rows.has(k)) rows.set(k, []); rows.get(k).push(b); }
  const order = [...f.boxes].sort((a, b) => first.get(a.id) - first.get(b.id));
  order.forEach((b, k) => { if (b.x == null) b.x = X0 + (X1 - X0 - b.w) * (order.length > 1 ? k / (order.length - 1) : 0.5); });
  const settle = () => {
    for (const row of rows.values()) {
      row.sort((a, b) => a.x - b.x);
      for (let i = 1; i < row.length; i++) row[i].x = Math.max(row[i].x, row[i - 1].x + row[i - 1].w + GAP);
      const over = row[row.length - 1].x + row[row.length - 1].w - X1;
      if (over > 0) {
        row[row.length - 1].x -= over;
        for (let i = row.length - 2; i >= 0; i--) row[i].x = Math.min(row[i].x, row[i + 1].x - GAP - row[i].w);
      }
      for (const b of row) b.x = Math.max(X0, b.x);
    }
  };
  settle();
  for (let it = 0; it < 14; it++) {
    for (const b of f.boxes) {
      const nb = talk(b).filter((o) => o.layer !== b.layer || o.lane !== b.lane);
      if (!nb.length) continue;
      const want = nb.reduce((a, o) => a + o.x + o.w / 2, 0) / nb.length - b.w / 2;
      b.x += (want - b.x) * 0.35;
    }
    settle();
  }
  for (const b of f.boxes) b.x = Math.round(b.x / 10) * 10;
}
// Where lines meet a box: several on one edge spread over it, ordered by where their other end is; runs that would
// lie on top of each other along a band edge move into the band's margin.
function autoPorts(f) {
  const L = layout(f), ends = new Map();
  const put = (key, item) => { if (!ends.has(key)) ends.set(key, []); ends.get(key).push(item); };
  for (const st of f.steps) {
    if (st.dx) continue;
    const A = boxById(f, st.from), B = boxById(f, st.to), a = geom(L, A), b = geom(L, B);
    if (a.row === b.row && a.lane === b.lane) continue;
    const down = b.y > a.y;
    put(A.id + (down ? '|b' : '|t'), { st, end: 0, other: b.cx });
    put(B.id + (down ? '|t' : '|b'), { st, end: 1, other: a.cx });
  }
  for (const [key, list] of ends) {
    const box = boxById(f, key.split('|')[0]);
    list.sort((p, q) => p.other - q.other);
    const step = list.length > 1 ? Math.min(30, (box.w - 40) / (list.length - 1)) : 0;
    list.forEach((it, j) => { (it.st.dx = it.st.dx || [0, 0])[it.end] = Math.round((j - (list.length - 1) / 2) * step); });
  }
  const runs = (st) => {
    const r = route(L, f, st), out = [];
    for (let k = 0; k < r.pts.length - 1; k++) {
      const p = r.pts[k], q = r.pts[k + 1];
      if (Math.abs(p[1] - q[1]) < 0.5 && Math.abs(p[0] - q[0]) > 4) out.push([p[1], Math.min(p[0], q[0]), Math.max(p[0], q[0])]);
    }
    return out;
  };
  const lifts = [12, -12, 24, -24];
  for (let j = 1; j < f.steps.length; j++) {
    for (let tries = 0; tries < lifts.length; tries++) {
      const mine = runs(f.steps[j]);
      const clash = f.steps.slice(0, j).some((o) => runs(o).some(([y, a, b]) => mine.some(([y2, a2, b2]) => Math.abs(y - y2) < 4 && Math.min(b, b2) - Math.max(a, a2) > 8)));
      if (!clash) break;
      f.steps[j].ly = lifts[tries];
    }
  }
}

