const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: process.argv[2] || 'light' });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + '\n' + e.stack));
  await page.goto('file://' + __dirname + '/../site/index.html');
  await page.waitForTimeout(300);
  const info = await page.evaluate(() => {
    const f = document.getElementById('film');
    return { pinned: f.classList.contains('pinned'), height: f.offsetHeight, top: f.getBoundingClientRect().top + scrollY, doc: document.documentElement.scrollHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
  });
  console.log(JSON.stringify(info));
  const shots = (process.argv[3] || '0,0.5,1,2.2,3.0,3.9,4.6,5.5,6.6').split(',').map(Number);
  for (const t of shots) {
    await page.evaluate(([top, t]) => window.scrollTo(0, top - 8 + t * 110), [info.top, t]);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `shots/film-${process.argv[2] || 'light'}-${t}.png` });
  }
  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
})();
