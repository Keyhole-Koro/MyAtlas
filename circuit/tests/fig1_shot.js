const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + __dirname + '/../site/index.html');
    await page.waitForTimeout(300);
    await (await page.$('#machine-fig')).screenshot({ path: `shots/fig1-${scheme}.png` });
    console.log(scheme, errors.length ? errors.join('\n') : 'no errors');
    await page.close();
  }
  await browser.close();
})();
