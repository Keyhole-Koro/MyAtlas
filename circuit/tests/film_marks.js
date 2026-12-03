const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
// node film_marks.js [scheme] [list|m1,m2,...] [phase-in-mark 0..1 or "rest"]
(async () => {
  const [scheme = 'light', which = 'list', at = 'rest'] = process.argv.slice(2);
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + __dirname + '/../site/index.html#debug');
  await page.waitForTimeout(300);
  const marks = await page.evaluate(() => __marks.map((m, k) => ({ k, label: m.label, start: +m.start.toFixed(2), w: m.w, sub: m.sub })));
  if (which === 'list') { for (const m of marks) console.log(m.k, m.start, m.label); }
  else {
    for (const k of which.split(',').map(Number)) {
      await page.evaluate(([k, at]) => { const m = __marks[k]; const t = at === 'rest' ? __restAt(k) : m.start + Number(at) * (m.end - m.start); const f = document.getElementById('film'); scrollTo(0, f.getBoundingClientRect().top + scrollY - 8 + t * 110); }, [k, at]);
      await page.waitForTimeout(1300);
      await page.screenshot({ path: `shots/m-${scheme}-${k}-${at}.png` });
    }
  }
  console.log(errors.length ? errors.join('\n') : 'no errors', 'marks', marks.length, 'total', marks[marks.length - 1].start + marks[marks.length - 1].w);
  await browser.close();
})();
