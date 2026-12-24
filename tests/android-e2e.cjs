'use strict';
/*
 * Android 模擬器上的「實機」測試（GitHub Actions 的 android-e2e 工作會執行）
 * 安裝偵錯版 App 後，用 adb 接上 App 內 WebView 的偵錯連線，在真的 Android 系統上檢查：
 *   - App 能開啟、第一次使用的歡迎畫面、沒有 JavaScript 錯誤或閃退
 *   - 真的系統通知排程（LocalNotifications）、檔案存取（Filesystem）、Health Connect 狀態
 *   - 新增紀錄、自動還原點，以及關掉 App 再開資料仍在
 * 每一步都用 adb screencap 截下手機畫面，存到 E2E_OUT（預設 tests/android-e2e-out）。
 *
 * 用法：node android-e2e.cjs <apk 路徑>（需要 adb 已連上模擬器或手機）
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadPlaywright } = require('./lib.cjs');

const PKG = 'com.flyfly.healthtracker';
const APK = process.argv[2];
const OUT = process.env.E2E_OUT || path.join(__dirname, 'android-e2e-out');
const PORT = 9333;
fs.mkdirSync(OUT, { recursive: true });

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let step = 0;

async function shot(name) {
  const file = path.join(OUT, `${String(++step).padStart(2, '0')}-${name}.png`);
  fs.writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));
}

/** 等 App 的 WebView 開好偵錯連線，轉到本機的 PORT */
async function forwardWebView() {
  for (let i = 0; i < 90; i++) {
    const pid = adb('shell', 'pidof', PKG).trim();
    if (pid && adb('shell', 'cat', '/proc/net/unix').includes(`webview_devtools_remote_${pid}`)) {
      adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
      return pid;
    }
    await sleep(1000);
  }
  throw new Error('App 的 WebView 沒有開啟偵錯連線（需要偵錯版 APK）');
}

async function launch(chromium) {
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  await forwardWebView();
  // Android WebView 沒有 /json/version 的瀏覽器端點，直接連 /devtools/browser 這個 WebSocket
  let browser, lastErr;
  for (let i = 0; i < 30 && !browser; i++) {
    for (const ep of [`ws://127.0.0.1:${PORT}/devtools/browser`, `http://127.0.0.1:${PORT}`]) {
      try { browser = await chromium.connectOverCDP(ep, { timeout: 15e3 }); break; } catch (e) { lastErr = e; }
    }
    if (!browser) await sleep(1000);
  }
  if (!browser) {
    let info = '';
    try { info = execFileSync('curl', ['-s', `http://127.0.0.1:${PORT}/json/version`], { encoding: 'utf8' }); } catch { /* 忽略 */ }
    throw new Error(`無法連上 WebView：${lastErr?.message?.split('\n')[0]}｜/json/version：${info.slice(0, 300)}`);
  }
  let page;
  for (let i = 0; i < 30 && !page; i++) {
    page = browser.contexts().flatMap((c) => c.pages()).find((pg) => /localhost/.test(pg.url()));
    if (!page) await sleep(1000);
  }
  if (!page) throw new Error('找不到 App 的頁面');
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(`console: ${m.text()}`); });
  await page.waitForFunction(() => typeof currentView !== 'undefined' && document.querySelector('.view.active'), null, { timeout: 60e3 });
  await sleep(1500);
  return { browser, page };
}

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? '' });
    console.log(`✓ ${name}${detail ? `：${detail}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message });
    console.log(`✗ ${name}\n  ${e.message.split('\n').slice(0, 6).join('\n  ')}`);
  }
}

(async () => {
  const { chromium } = loadPlaywright();
  const sdk = Number(adb('shell', 'getprop', 'ro.build.version.sdk').trim());
  console.log(`裝置：Android API ${sdk}，${adb('shell', 'getprop', 'ro.product.model').trim()}`);
  if (APK) {
    try { adb('uninstall', PKG); } catch { /* 沒有安裝過 */ }
    adb('install', '-r', '-g', APK); // -g：先給予執行期權限（含通知）
  }
  if (sdk >= 33) { try { adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS'); } catch { /* 已給予 */ } }
  adb('logcat', '-c');

  let { browser, page } = await launch(chromium);

  await check('App 開啟，第一次使用顯示歡迎畫面', async () => {
    await page.waitForSelector('#btn-ob-done', { timeout: 15e3 });
    await shot('onboarding');
    await page.click('#btn-ob-done');
    return page.evaluate(() => `${Native.platform}，WebView ${navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || '?'}`);
  });

  await check('原生 App 模式', async () => {
    const r = await page.evaluate(() => ({ enabled: Native.enabled, platform: Native.platform }));
    assert.deepEqual(r, { enabled: true, platform: 'android' });
  });

  await check('新增血壓紀錄', async () => {
    await page.click('#quick-add [data-type=bp]');
    await page.fill('#f-fields input >> nth=0', '128');
    await page.fill('#f-fields input >> nth=1', '82');
    await page.click('#entry-form button[type=submit]');
    await page.waitForFunction(() => mine('entries').some((e) => e.type === 'bp' && e.values.sys === 128));
    await page.evaluate(() => showView('home'));
    await sleep(500);
    await shot('home');
  });

  await check('系統通知：服藥提醒排進 Android 的通知排程', async () => {
    assert.equal(await page.evaluate(() => Native.permission(false)), 'granted');
    const pending = await page.evaluate(async () => {
      const t = new Date(Date.now() + 10 * 60e3);
      const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      upsert('meds', { id: 'e2e-med', profileId: local.currentProfileId, name: '測試藥', dose: '1 顆', times: [hhmm], days: [0, 1, 2, 3, 4, 5, 6], active: true, createdAt: new Date().toISOString() });
      scheduleNativeReminders(0); // 內部用 setTimeout 排程，等它完成
      await new Promise((r) => setTimeout(r, 3000));
      return (await Capacitor.Plugins.LocalNotifications.getPending()).notifications.map((n) => n.title);
    });
    assert.ok(pending.some((t) => /該吃藥/.test(t)), `排程中的通知：${pending.join('、') || '（沒有）'}`);
    await page.evaluate(() => showView('meds'));
    await sleep(500);
    await shot('meds');
    return `${pending.length} 則已排程`;
  });

  await check('照顧家人：立即通知', async () => {
    const ok = await page.evaluate(() => Native.notifyNow('e2e-care', '🚨 測試：照顧家人通知', '這是自動測試', { view: 'home' }));
    assert.equal(ok, true);
    await sleep(2500);
    adb('shell', 'cmd', 'statusbar', 'expand-notifications');
    await sleep(1500);
    await shot('notification-shade');
    adb('shell', 'cmd', 'statusbar', 'collapse');
    const dump = adb('shell', 'dumpsys', 'notification', '--noredact');
    assert.match(dump, /測試：照顧家人通知/, '通知列找不到這則通知');
  });

  await check('Health Connect 狀態', async () => {
    const st = await page.evaluate(() => Native.health.status());
    assert.ok(['available', 'update'].includes(st), `狀態：${st}`);
    await page.evaluate(() => { showView('settings'); document.querySelector('#hi-section').scrollIntoView(); });
    await sleep(800);
    const label = await page.textContent('#btn-hk');
    await shot('health-connect');
    assert.match(label, st === 'available' ? /從 Health Connect 讀取/ : /Health Connect/);
    return st;
  });

  await check('檔案存取（Filesystem）', async () => {
    const r = await page.evaluate(async () => {
      const FS = Capacitor.Plugins.Filesystem;
      await FS.writeFile({ path: 'e2e.json', data: '{"ok":true}', directory: 'DATA', encoding: 'utf8' });
      const { data } = await FS.readFile({ path: 'e2e.json', directory: 'DATA', encoding: 'utf8' });
      await FS.deleteFile({ path: 'e2e.json', directory: 'DATA' });
      return data;
    });
    assert.equal(r, '{"ok":true}');
  });

  await check('自動還原點（IndexedDB）', async () => {
    const snap = await page.evaluate(() => AutoBackup.take('auto'));
    assert.ok(snap && snap.records >= 1, JSON.stringify(snap));
    return `${snap.records} 筆紀錄`;
  });

  await check('沒有 JavaScript 錯誤', async () => {
    assert.deepEqual(page.errors, []);
  });

  await check('關掉 App 再打開，資料仍在', async () => {
    await page.evaluate(() => flushWrites());
    await browser.close().catch(() => {});
    adb('shell', 'am', 'force-stop', PKG);
    await sleep(1500);
    ({ browser, page } = await launch(chromium));
    const n = await page.evaluate(() => ({ bp: mine('entries').filter((e) => e.type === 'bp').length, meds: mine('meds').length, onboarded: prefs().onboarded }));
    await shot('after-restart');
    assert.deepEqual(n, { bp: 1, meds: 1, onboarded: true });
  });

  await check('大字模式在手機上的版面', async () => {
    await page.evaluate(() => { setPrefs({ large: true }); showView('home'); });
    await sleep(800);
    await shot('large-text');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `畫面超出 ${overflow}px`);
    await page.evaluate(() => setPrefs({ large: false }));
  });

  await check('沒有閃退（logcat）', async () => {
    const log = adb('logcat', '-d', '-b', 'crash');
    assert.doesNotMatch(log, new RegExp(`FATAL EXCEPTION[\\s\\S]*${PKG.replace(/\./g, '\\.')}`));
  });

  fs.writeFileSync(path.join(OUT, 'logcat.txt'), adb('logcat', '-d', '-v', 'time', 'Capacitor:V', 'Capacitor/Console:V', 'AndroidRuntime:E', '*:S'));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close().catch(() => {});
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} 項失敗` : '\n全部通過');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  try { fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2)); shot('error'); } catch { /* 忽略 */ }
  process.exit(1);
});
