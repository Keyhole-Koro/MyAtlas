// Checks a film page in a browser: no errors; the controls move the playhead (a step in the list, the arrow keys,
// play, the slider, the wheel) and leave a page scrolled to the bottom there; the last step, and only it, links the
// pages the flow's 学ぶ lines name; nothing overflows at 360px; reduced motion still shows the steps; and the
// visible text stays within the page budget. A film drawn by hand
// (films/<flow>/) has no list of steps: its 「進む」 button stands in for the list, and it must not warn that its
// run no longer tells its story.
//   npm install            (once, in MyAtlas: playwright-core)
//   node film/check.js build/atlas/film/key.html
// Playwright's own browser is used unless CHROME names one. Exits 1 when a check fails.
const path = require('path');
const { chromium } = require('playwright-core');

const file = 'file://' + path.resolve(process.argv[2] || '');
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  const errors = [];
  const open = async (options = {}) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...options });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(file);
    await page.waitForTimeout(400);
    return page;
  };
  const page = await open();
  const clock = () => page.$eval('#clock', (e) => e.textContent);
  const listed = !!(await page.$('#steps'));
  const total = Number(((await clock()).match(/\/\s*(\d+)/) || [])[1]);
  const steps = listed ? await page.$$eval('#steps li:not(.alt)', (l) => l.map((li) => Number(li.dataset.step))) : [...Array(total || 0).keys()];
  check(steps.length > 1, `${steps.length} steps ${listed ? 'listed' : 'in the film'}`);
  const warn = await page.$eval('#warn', (e) => (e.hidden ? '' : e.textContent)).catch(() => '');
  check(!warn, warn ? `the page warns: ${warn}` : 'the run still tells the story (no warning)');
  check(await page.$eval('#film', (e) => e.classList.contains('pinned')), 'the stage is pinned at 1440×900');
  const bottom = await page.evaluate(() => { scrollTo(0, document.body.scrollHeight); return scrollY; });
  await page.waitForTimeout(1200);
  check(await page.evaluate(() => scrollY) === bottom, 'a page scrolled to the bottom stays there');
  const mid = steps[Math.floor(steps.length / 2)];
  // Go to step mid + 1: by the list, or by 「進む」 from the start.
  const goTo = async (p, step) => {
    if (listed) { await p.click(`#steps li[data-step="${step}"]`); return; }
    // With the stage on the screen, as a reader presses them (clicking would first scroll the buttons into view).
    await p.evaluate(() => document.getElementById('film').scrollIntoView());
    await p.waitForTimeout(600);
    await p.click('#b-first');
    for (let i = 0; i < step; i++) { await p.click('#b-next'); await p.waitForTimeout(80); }
  };
  await goTo(page, mid);
  await page.waitForTimeout(1600);
  check((await clock()).includes(`手順 ${mid + 1} `), `${listed ? 'the list' : '「進む」'} sends the film to step ${mid + 1} (${await clock()})`);
  // The pages that teach the flow (学ぶ): what the last step should link, and what the page links now.
  const learned = () => page.evaluate(() => {
    const p = document.getElementById('learn'), d = document.getElementById('film-data');
    if (!p || !d) return null;   // a film drawn by hand shows them itself
    const film = JSON.parse(d.textContent), pages = film.pages || {};
    return { want: (film.flow.learn || []).filter((l) => pages[l.page]).map((l) => `${l.label} → ${pages[l.page]}`),
      shown: p.hidden ? [] : [...p.querySelectorAll('a')].map((a) => `${a.textContent} → ${a.getAttribute('href')}`) };
  });
  const atMid = await learned();
  if (atMid && atMid.want.length) check(!atMid.shown.length, `step ${mid + 1} links no page yet`);
  const before = await clock();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1200);
  check(await clock() !== before, `→ moves on (${before} → ${await clock()})`);
  const playing = await clock();
  await page.click('#b-play');
  await page.waitForTimeout(2000);
  check(await clock() !== playing && (await page.$eval('#b-play', (e) => e.textContent)) === '止める', 'play runs');
  await page.click('#b-play');
  await page.$eval('#slider', (s) => { s.value = s.max; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(1500);
  check((await clock()).includes(`手順 ${steps.length} `) || (await clock()).includes(`/ ${steps.length}`), `the slider reaches the end (${await clock()})`);
  const atEnd = await learned();
  if (atEnd && atEnd.want.length) check(atEnd.shown.join('、') === atEnd.want.join('、'), `the last step links the pages that teach the flow (${atEnd.shown.join('、') || 'none'})`);
  const end = await clock();
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -800);
  await page.waitForTimeout(1500);
  check(await clock() !== end, `the wheel plays it back (${await clock()})`);
  const chars = await page.evaluate(() => { const m = document.querySelector('main').cloneNode(true); m.querySelectorAll('details, svg, script, style').forEach((e) => e.remove()); return m.textContent.replace(/\s+/g, '').length; });
  check(chars <= 3000, `${chars} visible characters (at most 3,000)`);
  await page.close();
  for (const [name, options] of [['360×760', { viewport: { width: 360, height: 760 } }], ['1280×600', { viewport: { width: 1280, height: 600 } }]]) {
    const p = await open(options);
    const o = await p.evaluate(() => ({ pinned: document.getElementById('film').classList.contains('pinned'), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    check(!o.pinned && o.sw === o.cw, `${name}: not pinned, no sideways scroll (${o.sw} / ${o.cw})`);
    await p.close();
  }
  const r = await open({ reducedMotion: 'reduce' });
  await goTo(r, mid);
  await r.waitForTimeout(600);
  check((await r.$eval('#clock', (e) => e.textContent)).includes(`手順 ${mid + 1} `), 'reduced motion jumps to the step');
  await r.close();
  check(errors.length === 0, errors.length ? `errors: ${errors.join(' | ')}` : 'no errors in the page');
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})();
