const { chromium } = require('@playwright/test');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto('http://localhost:5180/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(2500);
  await p.screenshot({ path: 'D:/hx-tmp/welcome-top.png' });
  await p.screenshot({ path: 'D:/hx-tmp/welcome-full.png', fullPage: true });
  console.log('page errors:', JSON.stringify(errors));
  await b.close();
})();
