const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const errors = [];
  for (const [name, opts] of [['phone', { viewport: { width: 360, height: 800 }, deviceScaleFactor: 2 }], ['short', { viewport: { width: 1280, height: 600 } }], ['reduce', { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }]]) {
    const page = await browser.newPage(opts);
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${name}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    await page.goto('file://' + __dirname + '/../site/index.html');
    await page.waitForTimeout(300);
    const info = await page.evaluate(() => ({ pinned: document.getElementById('film').classList.contains('pinned'), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    console.log(name, JSON.stringify(info));
    if (name === 'reduce') {
      const top = await page.evaluate(() => document.getElementById('film').getBoundingClientRect().top + scrollY);
      await page.evaluate((y) => scrollTo(0, y), top - 8 + 23.09 * 110);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `shots/${name}-add.png` });
      await page.evaluate((y) => scrollTo(0, y), top - 8 + 100.01 * 110);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `shots/${name}-halt.png` });
    } else {
      const fig = await page.$('#cpu-fig');
      await fig.scrollIntoViewIfNeeded();
      for (let k = 0; k < 4; k++) { await page.click('#b-next'); await page.waitForTimeout(1600); }
      await fig.screenshot({ path: `shots/${name}-fig.png` });
    }
    await page.close();
  }
  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await browser.close();
})();
