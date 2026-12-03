const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('file://' + __dirname + '/wrapper.html');
  await page.waitForTimeout(800);
  const f = page.frames().find((x) => x.url().endsWith('site/index.html'));
  const info = await f.evaluate(() => ({ pinned: document.getElementById('film').classList.contains('pinned'), ih: innerHeight, top: document.getElementById('film').getBoundingClientRect().top + scrollY }));
  console.log(JSON.stringify(info));
  await page.mouse.move(700, 500);
  for (let k = 0; k < 30; k++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(40); }
  await page.waitForTimeout(1200);
  console.log('after wheel:', await f.evaluate(() => [Math.round(scrollY), document.getElementById('clock').textContent]));
  await page.screenshot({ path: 'shots/iframe.png' });
  console.log(errors.length ? errors.join('\n') : 'no errors');
  await browser.close();
})();
