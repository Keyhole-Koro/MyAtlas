const { chromium } = require('playwright-core');
const EXE = process.env.CHROME || undefined; // Playwright's own browser unless CHROME names one
(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + __dirname + '/../site/index.html');
  await page.waitForTimeout(300);
  const clock = () => page.evaluate(() => document.getElementById('clock').textContent);
  const y = () => page.evaluate(() => Math.round(scrollY));
  const top = await page.evaluate(() => document.getElementById('film').getBoundingClientRect().top + scrollY - 8);
  // 1. past the end: the page must stay where the reader scrolled
  const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await page.mouse.wheel(0, 0);
  await page.evaluate((e) => scrollTo(0, e), end);
  await page.waitForTimeout(1500);
  console.log('1 bottom kept:', await y(), '==', end);
  // 2. scroll into the film, then the arrow key steps one clock and the page follows
  await page.evaluate((v) => scrollTo(0, v), top + 15 * 110);
  await page.waitForTimeout(1200);
  const c0 = await clock(), y0 = await y();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1600);
  console.log('2 key:', c0, '->', await clock(), 'scroll', y0, '->', await y());
  // 3. a program row jumps to that instruction's EXECUTE clock
  await page.evaluate(() => scrollTo(0, document.querySelector('#prog').getBoundingClientRect().top + scrollY - 200));
  await page.waitForTimeout(800);
  await page.click('#prog tr:nth-child(15)');
  await page.waitForTimeout(1800);
  console.log('3 row 15 (cmp):', await clock(), 'scroll', await y(), 'film range', top, '..', top + 100.65 * 110);
  // 4. play moves time and the page
  const c1 = await clock(), y1 = await y();
  await page.click('#b-play');
  await page.waitForTimeout(2500);
  console.log('4 play:', c1, '->', await clock(), 'scroll', y1, '->', await y(), 'button', await page.textContent('#b-play'));
  await page.click('#b-play');
  await page.waitForTimeout(1200);
  console.log('  stopped at', await clock(), 'button', await page.textContent('#b-play'));
  // 5. the slider
  await page.evaluate(() => { const s = document.getElementById('slider'); s.value = 50; s.dispatchEvent(new Event('input')); });
  await page.waitForTimeout(1500);
  console.log('5 slider 50:', await clock(), 'scroll', await y(), 'expected about', Math.round(top + 50 * 110));
  // 6. wheel scrolling plays forward and back
  await page.mouse.move(700, 500);
  for (let k = 0; k < 5; k++) { await page.mouse.wheel(0, 110); await page.waitForTimeout(120); }
  await page.waitForTimeout(800);
  console.log('6 wheel +550px:', await clock());
  for (let k = 0; k < 5; k++) { await page.mouse.wheel(0, -110); await page.waitForTimeout(120); }
  await page.waitForTimeout(800);
  console.log('  wheel back:', await clock());
  console.log(errors.length ? errors.join('\n') : 'no page errors');
  await browser.close();
})();
