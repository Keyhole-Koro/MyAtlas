const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('file://' + __dirname + '/../site/index.html');
  const r = await page.evaluate(() => {
    const main = document.querySelector('main').cloneNode(true);
    main.querySelectorAll('svg, details, script, style').forEach((e) => e.remove());
    const all = main.textContent.replace(/\s+/g, '');
    const prose = [...main.querySelectorAll('h1, h2, p, figcaption, li, .legend')].map((e) => e.textContent).join('').replace(/\s+/g, '');
    const table = [...main.querySelectorAll('table')].map((e) => e.textContent).join('').replace(/\s+/g, '');
    return { all: all.length, tables: table.length, proseAndLists: prose.length };
  });
  console.log(JSON.stringify(r));
  await browser.close();
})();
