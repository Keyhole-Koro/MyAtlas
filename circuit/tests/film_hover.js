const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  await page.goto('file://' + __dirname + '/../site/index.html');
  const top = await page.evaluate(() => document.getElementById('film').getBoundingClientRect().top + scrollY - 8);
  await page.evaluate((v) => scrollTo(0, v), top + 0.85 * 110);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'shots/intro-dark.png' });
  await page.evaluate((v) => scrollTo(0, v), top + 40 * 110);
  await page.waitForTimeout(900);
  const box = await page.$eval('.rail-track', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y, h: r.height }; });
  await page.mouse.move(box.x, box.y + box.h * 0.62);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'shots/rail-hover.png', clip: { x: 1100, y: 60, width: 340, height: 760 } });
  console.log(await page.$eval('.rail-tip', (e) => e.textContent + ' hidden=' + e.hidden));
  await browser.close();
})();
