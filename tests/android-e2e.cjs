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
fs.mkdirSync(OUT, { recursive: true });

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let step = 0;

async function shot(name) {
  const file = path.join(OUT, `${String(++step).padStart(2, '0')}-${name}.png`);
  fs.writeFileSync(file, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 << 20 }));
}

/** 開啟 App，用 Playwright 的 Android 功能接上 App 內的 WebView（偵錯版 APK 才會開放 WebView 偵錯） */
let device;
const t0 = Date.now();
const log = (msg) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${msg}`);
async function launch() {
  log('啟動 App');
  adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  log('等待 WebView');
  const webview = await device.webView({ pkg: PKG }, { timeout: 90e3 });
  log('已接上 WebView');
  const page = await webview.page();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(`console: ${m.text()}`); });
  await page.waitForFunction(() => typeof currentView !== 'undefined' && document.querySelector('.view.active'), null, { timeout: 60e3 });
  await sleep(1500);
  return { webview, page };
}

/** 模擬器的 WebView 不一定會重繪畫面，Playwright 的點擊會等不到「穩定」：直接在頁面上操作元素 */
const tap = (page, sel) => page.$eval(sel, (el) => { el.scrollIntoView({ block: 'center' }); el.click(); });
const fillAt = (page, sel, index, value) => page.$$eval(sel, (els, [i, v]) => {
  const el = els[i];
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [index, value]);
const PKG_RE = new RegExp(PKG.replace(/\./g, '\\.'));
async function foreground() {
  for (let i = 0; i < 5; i++) {
    if (PKG_RE.test(focusWindow())) return true;
    adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
    await sleep(1500);
  }
  return PKG_RE.test(focusWindow());
}
const focusWindow = () => (adb('shell', 'dumpsys', 'window').match(/mCurrentFocus=[^\n]*/) || ['?'])[0].trim();

async function check(name, fn, ms = 60e3) {
  log(`開始：${name}`);
  try {
    let timer;
    const detail = await Promise.race([fn(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`超過 ${ms / 1000} 秒`)), ms); })]).finally(() => clearTimeout(timer));
    results.push({ name, ok: true, detail: detail ?? '' });
    console.log(`✓ ${name}${detail ? `：${detail}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message });
    console.log(`✗ ${name}\n  ${e.message.split('\n').slice(0, 6).join('\n  ')}`);
  }
}

(async () => {
  const android = loadPlaywright()._android;
  // 只需要接上 WebView，不安裝 Playwright 的 UI 操作驅動程式（在新版模擬器上可能卡住）
  [device] = await android.devices({ omitDriverInstall: true });
  if (!device) throw new Error('找不到 Android 裝置（adb devices）');
  log(`已連上裝置 ${device.serial()}`);
  const sdk = Number(adb('shell', 'getprop', 'ro.build.version.sdk').trim());
  console.log(`裝置：Android API ${sdk}，${adb('shell', 'getprop', 'ro.product.model').trim()}`);
  if (APK) {
    try { adb('uninstall', PKG); } catch { /* 沒有安裝過 */ }
    log('安裝 APK');
    adb('install', '-r', '-g', APK); // -g：先給予執行期權限（含通知）
  }
  if (sdk >= 33) { try { adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS'); } catch { /* 已給予 */ } }
  // 螢幕關著或鎖定時，WebView 會暫停計時器與畫面更新（點擊會逾時、通知排不進去）：先喚醒、解鎖並保持開啟
  for (const cmd of [['input', 'keyevent', 'KEYCODE_WAKEUP'], ['wm', 'dismiss-keyguard'], ['svc', 'power', 'stayon', 'true'], ['settings', 'put', 'system', 'screen_off_timeout', '1800000'], ['input', 'keyevent', '82']]) {
    try { adb('shell', ...cmd); } catch { /* 舊版系統沒有這個指令 */ }
  }
  log(`螢幕狀態：${(adb('shell', 'dumpsys', 'power').match(/mWakefulness=\w+/) || ['?'])[0]}`);
  adb('logcat', '-c');

  let { page } = await launch();
  // 頁面被關閉（WebView 重建）時重新接上
  const ensurePage = async () => {
    if (!page.isClosed()) return;
    log(`頁面已關閉，重新接上（前景視窗：${focusWindow()}）`);
    const webview = await device.webView({ pkg: PKG }, { timeout: 60e3 });
    page = await webview.page();
    page.errors = [];
  };
  log(`App 在前景：${await foreground()}`);
  log(`診斷：${JSON.stringify(await page.evaluate(() => new Promise((r) => {
    const info = { visible: document.visibilityState, w: innerWidth, h: innerHeight, raf: false };
    requestAnimationFrame(() => { info.raf = true; r(info); });
    setTimeout(() => r(info), 3000);
  })))}，前景視窗：${focusWindow()}`);

  await check('App 開啟，第一次使用顯示歡迎畫面', async () => {
    await page.waitForSelector('#btn-ob-done', { state: 'attached', timeout: 15e3 });
    await shot('onboarding');
    await tap(page, '#btn-ob-done');
    await page.waitForFunction(() => prefs().onboarded && !$('#info-sheet').open);
    return page.evaluate(() => `${Native.platform}，WebView ${navigator.userAgent.match(/Chrome\/([\d.]+)/)?.[1] || '?'}`);
  });

  await check('原生 App 模式', async () => {
    const r = await page.evaluate(() => ({ enabled: Native.enabled, platform: Native.platform }));
    assert.deepEqual(r, { enabled: true, platform: 'android' });
  });

  await check('新增血壓紀錄', async () => {
    await ensurePage();
    await tap(page, '#quick-add [data-type=bp]');
    await fillAt(page, '#f-fields input', 0, '128');
    await fillAt(page, '#f-fields input', 1, '82');
    await page.$eval('#entry-form', (f) => f.requestSubmit());
    await page.waitForFunction(() => mine('entries').some((e) => e.type === 'bp' && e.values.sys === 128));
    await page.evaluate(() => showView('home'));
    await sleep(500);
    await shot('home');
  });

  await check('通知外掛診斷', async () => {
    await ensurePage();
    await foreground();
    const r = await page.evaluate(async () => {
      const LN = Capacitor.Plugins.LocalNotifications;
      const out = {};
      const limit = (p) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error('8 秒沒有回應')), 8000))]);
      try { out.perm = (await limit(LN.checkPermissions())).display; } catch (e) { out.permErr = e.message; }
      try { out.exact = (await limit(LN.checkExactNotificationSetting())).exact_alarm; } catch (e) { out.exactErr = e.message; }
      try { out.pending = (await limit(LN.getPending())).notifications.length; } catch (e) { out.pendingErr = e.message; }
      return out;
    });
    return JSON.stringify(r);
  });

  await check('系統通知：服藥提醒排進 Android 的通知排程', async () => {
    await ensurePage();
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
    // 沒有「鬧鐘與提醒」權限時不能把使用者丟到系統設定頁（模擬器偶爾會自己回到桌面，那不算）
    assert.doesNotMatch(focusWindow(), /com\.android\.settings/, `排程後跳到了設定頁：${focusWindow()}`);
    await foreground();
    await page.evaluate(() => showView('meds'));
    await sleep(800);
    const exact = await page.evaluate(() => Native.exactAlarm());
    const banner = await page.textContent('#notify-text');
    if (exact !== 'granted') assert.match(banner, /可能會晚幾分鐘/);
    await shot('meds');
    return `${pending.length} 則已排程，鬧鐘與提醒：${exact}`;
  });

  await check('照顧家人：立即通知', async () => {
    await ensurePage();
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
    await ensurePage();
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
    await ensurePage();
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
    await ensurePage();
    const snap = await page.evaluate(() => AutoBackup.take('auto'));
    assert.ok(snap && snap.records >= 1, JSON.stringify(snap));
    return `${snap.records} 筆紀錄`;
  });

  await check('沒有 JavaScript 錯誤', async () => {
    assert.deepEqual(page.errors, []);
  });

  await check('關掉 App 再打開，資料仍在', async () => {
    await page.evaluate(() => flushWrites());
    adb('shell', 'am', 'force-stop', PKG);
    await sleep(2000);
    ({ page } = await launch());
    const n = await page.evaluate(() => ({ bp: mine('entries').filter((e) => e.type === 'bp').length, meds: mine('meds').length, onboarded: prefs().onboarded }));
    await shot('after-restart');
    assert.deepEqual(n, { bp: 1, meds: 1, onboarded: true });
  });

  await check('大字模式在手機上的版面', async () => {
    await ensurePage();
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
  await device.close().catch(() => {});
  const failed = results.filter((r) => !r.ok);
  console.log(failed.length ? `\n${failed.length} 項失敗` : '\n全部通過');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  try { fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2)); shot('error'); } catch { /* 忽略 */ }
  process.exit(1);
});
