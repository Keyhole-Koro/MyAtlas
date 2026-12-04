// film.js: a playhead for figures that play like a film.
//
// The figure is drawn by render(time), a pure function of the time, so any
// moment can be shown and scrolling back plays it in reverse. Time runs over
// marks (steps); a step that is stopped at rests at restAt(mark). The
// playhead is moved by the page's scroll through a tall section whose stage
// stays pinned on the screen (when the screen is large enough), by the
// slider, the buttons, the arrow keys, the rail of marks and play. It eases
// to where it is sent instead of jumping; with reduced motion it jumps to
// the rest of each mark.
function createFilm(o) {
  const marks = o.marks;
  const total = marks[marks.length - 1].end;
  const restAt = o.restAt || ((m) => marks[m].end - 0.06 * (marks[m].end - marks[m].start));
  const PX = o.pxPerUnit || 110;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const pinQuery = matchMedia(o.pinQuery || '(min-width: 900px) and (min-height: 640px)');
  const make = (tag, cls, parent) => { const e = document.createElement(tag); if (cls) e.className = cls; parent.append(e); return e; };
  const clamp = (t) => Math.max(0, Math.min(total, t));
  const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

  let shown = 0, target = 0, mode = 'idle', tween = null, raf = 0, last = 0, mark = -1;
  let pinned = false, expectY = null, dragging = false, driver = 'scroll';

  function markAt(time) {
    const t = Math.min(time, total - 1e-9);
    let lo = 0, hi = marks.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (marks[mid].start <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }
  const view = () => (reduce.matches ? restAt(markAt(shown)) : shown);

  // ---- the rail: one tick per mark, the passed part filled ----
  let rail = null;
  function buildRail() {
    if (!o.rail) return;
    o.rail.replaceChildren();
    const track = make('div', 'rail-track', o.rail);
    const fill = make('div', 'rail-fill', track);
    for (const m of marks) make('div', 'rail-tick' + (m.major ? ' major' : ''), track).style.top = `${(m.start / total) * 100}%`;
    const dot = make('div', 'rail-dot', track);
    const now = make('div', 'rail-now', o.rail);
    const tip = make('div', 'rail-tip', o.rail);
    tip.hidden = true;
    const timeAt = (e) => { const r = track.getBoundingClientRect(); return clamp(((e.clientY - r.top) / r.height) * total); };
    const place = (e, time) => { e.style.top = `${track.offsetTop + (time / total) * track.offsetHeight}px`; };
    track.addEventListener('pointermove', (e) => { const m = markAt(timeAt(e)); tip.textContent = marks[m].label; place(tip, marks[m].start); tip.hidden = false; });
    track.addEventListener('pointerleave', () => { tip.hidden = true; });
    track.addEventListener('click', (e) => go(markAt(timeAt(e))));
    rail = { track, fill, dot, now, place };
  }
  function drawRail(time) {
    if (!rail) return;
    const f = `${(time / total) * 100}%`;
    rail.fill.style.height = f;
    rail.dot.style.top = f;
    rail.place(rail.now, time);
  }

  // ---- drawing ----
  function draw() {
    const t = view();
    o.render(t);
    const m = markAt(t);
    if (m !== mark) {
      mark = m;
      o.onMark?.(m);
      if (rail) rail.now.textContent = marks[m].short ?? '';
    }
    drawRail(t);
    if (o.slider && !dragging) o.slider.value = String(t);
    const c = o.controls || {};
    if (c.first) c.first.disabled = t <= 1e-6;
    if (c.prev) c.prev.disabled = t <= 1e-6;
    if (c.next) c.next.disabled = t >= restAt(marks.length - 1) - 1e-6;
    o.stage?.classList.toggle('at-start', t < 0.25);
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (mode === 'play') {
      shown = Math.min(total, shown + dt / Number(o.speed?.value || 0.6));
      target = shown;
      if (shown >= total) play(false);
    } else if (mode === 'tween') {
      const k = Math.min(1, (now - tween.at) / tween.ms);
      shown = tween.from + (tween.to - tween.from) * ease(k);
      if (k >= 1) mode = 'idle';
    } else if (mode === 'follow') {
      let d = target - shown;
      // A long way: start near the end of it instead of racing through.
      if (Math.abs(d) > 1.6) { shown = target - Math.sign(d) * 0.9; d = target - shown; }
      shown += d * (1 - Math.exp(-dt / 0.16));
      if (Math.abs(target - shown) < 0.002) { shown = target; mode = 'idle'; }
    }
    draw();
    if (driver === 'ui' && !dragging && mode !== 'follow') syncScroll();
    if (mode !== 'idle') { raf = requestAnimationFrame(frame); }
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  // ---- moving the playhead ----
  function go(m) {
    m = Math.max(0, Math.min(marks.length - 1, m));
    play(false);
    driver = 'ui';
    const to = restAt(m);
    target = to;
    if (reduce.matches) { shown = to; mode = 'idle'; draw(); syncScroll(); return; }
    let from = shown;
    if (Math.abs(to - from) > 2.4) from = to - Math.sign(to - from) * 1.2;
    tween = { from, to, at: performance.now(), ms: 1000 * Math.min(1.4, 0.35 + 0.55 * Math.abs(to - from)) };
    mode = 'tween';
    kick();
  }
  function seek(time, smooth) {
    driver = 'ui';
    target = clamp(time);
    if (!smooth || reduce.matches) { shown = target; mode = 'idle'; draw(); return; }
    mode = 'follow';
    kick();
  }
  // Steps count from where the playhead is going, so that pressing again while it moves goes one further.
  const heading = () => (mode === 'tween' || mode === 'follow' ? target : shown);
  const current = () => markAt(heading());
  function next() { const at = heading(), m = markAt(at); go(at < restAt(m) - 1e-3 ? m : m + 1); }
  function prev() { const at = heading(), m = markAt(at); go(at > restAt(m) + 1e-3 ? m : m - 1); }
  function play(on) {
    const b = o.controls?.play;
    if (on) {
      driver = 'ui';
      if (shown >= total - 1e-3) shown = 0;
      mode = 'play';
      kick();
    } else if (mode === 'play') {
      mode = 'idle';
      // Come to rest on the step being played.
      const m = current();
      if (!reduce.matches && shown < restAt(m)) { target = restAt(m); mode = 'follow'; kick(); }
    }
    if (b) b.textContent = on ? '止める' : '再生';
  }

  // ---- the page's scroll drives the playhead while the stage is pinned ----
  // The stage stays pinned while the section scrolls by total * PX, one PX per unit of time.
  function layout() {
    pinned = !!o.section && pinQuery.matches;
    o.section?.classList.toggle('pinned', pinned);
    if (!o.section) return;
    o.section.style.height = '';
    if (pinned) o.section.style.height = `${Math.round(o.stage.offsetHeight + total * PX)}px`;
  }
  const origin = () => o.section.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(o.stage).top) || 0);
  function syncScroll() {
    if (!pinned) return;
    const y = Math.round(origin() + shown * PX);
    if (Math.abs(scrollY - y) >= 1) { expectY = y; scrollTo(0, y); }
  }
  function fromScroll() { return clamp((scrollY - origin()) / PX); }
  addEventListener('scroll', () => {
    if (!pinned) return;
    if (expectY != null && Math.abs(scrollY - expectY) < 2) return;
    expectY = null;
    driver = 'scroll';
    if (mode === 'play') play(false);
    target = fromScroll();
    if (reduce.matches) { shown = target; draw(); return; }
    mode = 'follow';
    kick();
  }, { passive: true });
  addEventListener('resize', () => { layout(); if (pinned) { shown = target = fromScroll(); } draw(); });
  pinQuery.addEventListener('change', () => { layout(); draw(); });

  // ---- controls ----
  const c = o.controls || {};
  c.first?.addEventListener('click', () => go(0));
  c.prev?.addEventListener('click', prev);
  c.next?.addEventListener('click', next);
  c.play?.addEventListener('click', () => play(mode !== 'play'));
  if (o.slider) {
    const s = o.slider;
    s.min = '0'; s.max = String(total); s.step = 'any';
    s.addEventListener('pointerdown', () => { dragging = true; });
    addEventListener('pointerup', () => { if (dragging) { dragging = false; syncScroll(); } });
    s.addEventListener('input', () => { play(false); seek(Number(s.value), true); });
  }
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, select, textarea, [contenteditable]') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    // Only while the film is on the screen.
    const r = (o.stage || o.section).getBoundingClientRect();
    if (r.bottom < 80 || r.top > innerHeight - 80) return;
    e.preventDefault();
    if (e.key === 'ArrowRight') next(); else prev();
  });

  buildRail();
  layout();
  if (pinned) shown = target = fromScroll();
  draw();
  return { go, seek, play, next, prev, markAt, get time() { return shown; }, get total() { return total; } };
}
