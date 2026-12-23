'use strict';
/* 啟動本機網站伺服器，依序執行 specs/ 裡的每個測試檔；任一失敗時以非 0 結束 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadPlaywright } = require('./lib.cjs');

const ROOT = path.resolve(__dirname, '..', 'health-tracker');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  // BROWSER=webkit 時用 Safari 的引擎（iPhone、iPad 與 iOS 版 LINE 用的就是它）
  const browserName = process.env.BROWSER || 'chromium';
  const browser = await loadPlaywright()[browserName].launch();
  console.log(`瀏覽器：${browserName} ${browser.version()}`);
  const only = process.argv[2];
  const files = fs.readdirSync(path.join(__dirname, 'specs')).filter((f) => f.endsWith('.cjs') && (!only || f.includes(only))).sort();
  let failed = 0;
  for (const f of files) {
    const tests = require(`./specs/${f}`);
    for (const [name, fn] of Object.entries(tests)) {
      const t0 = Date.now();
      try {
        await fn({ browser, base });
        console.log(`✓ ${f} › ${name} (${Date.now() - t0} ms)`);
      } catch (e) {
        failed++;
        console.log(`✗ ${f} › ${name}\n  ${(e.stack || e.message).split('\n').slice(0, 6).join('\n  ')}`);
      }
    }
  }
  await browser.close();
  server.close();
  console.log(failed ? `\n${failed} 個測試失敗` : '\n全部通過');
  process.exit(failed ? 1 : 0);
})();
