'use strict';
/* 測試共用工具 */
const assert = require('node:assert/strict');

function loadPlaywright() {
  try { return require('playwright'); } catch { /* 沒有在 tests/ 安裝時，改用全域安裝的版本 */ }
  const root = require('node:child_process').execSync('npm root -g').toString().trim();
  return require(`${root}/playwright`);
}

/**
 * 開一個全新的頁面（獨立的儲存空間）。
 * options.native：模擬手機 App（Capacitor）；options.ua：自訂 User-Agent（例如 LINE）；
 * options.onboarding：保留第一次使用的歡迎畫面（預設直接略過）
 */
async function newPage(browser, base, options = {}) {
  const chromium = browser.browserType().name() === 'chromium';
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, timezoneId: process.env.TEST_TZ || 'Asia/Taipei', // TEST_TZ：用其他時區檢查跨午夜的問題 locale: 'zh-TW', acceptDownloads: true,
    // 只有 Chromium 能直接授權剪貼簿；其他瀏覽器改用下面的模擬剪貼簿
    ...(chromium ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}), ...(options.ua ? { userAgent: options.ua } : {}),
    // WebKit：頁面被 Service Worker 接管後 page.route 攔不到請求，要模擬網路的測試要關掉 SW
    ...(options.blockSW ? { serviceWorkers: 'block' } : {}),
  });
  if (!chromium) {
    await ctx.addInitScript(() => {
      let clip = '';
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { clip = String(t); }, readText: async () => clip } });
    });
  }
  if (!options.onboarding) {
    await ctx.addInitScript(() => {
      const k = 'health-tracker:local';
      if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ prefs: { onboarded: true } }));
    });
  }
  if (options.native) await ctx.addInitScript(mockCapacitor, options.native);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(base);
  await page.waitForFunction(() => typeof currentView !== 'undefined' && document.querySelector('.view.active'));
  await page.waitForTimeout(300);
  return page;
}

/** 模擬 Capacitor 原生外掛：通知排程記在 window.__pending，分享內容記在 window.__shared */
function mockCapacitor(platform) {
  window.__pending = [];
  const ok = () => Promise.resolve({});
  window.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => platform,
    Plugins: {
      LocalNotifications: {
        registerActionTypes: ok, addListener: () => Promise.resolve({ remove() {} }),
        checkPermissions: () => Promise.resolve({ display: 'granted' }), requestPermissions: () => Promise.resolve({ display: 'granted' }),
        getPending: () => Promise.resolve({ notifications: window.__pending.slice() }),
        cancel: ({ notifications }) => { window.__pending = window.__pending.filter((n) => !notifications.some((x) => x.id === n.id)); return ok(); },
        schedule: ({ notifications }) => { window.__pending.push(...notifications); return ok(); },
        // Android 12+ 的「鬧鐘與提醒」權限：window.__exact（預設 granted）
        checkExactNotificationSetting: () => Promise.resolve({ exact_alarm: window.__exact || 'granted' }),
        changeExactNotificationSetting: () => { window.__exactOpened = (window.__exactOpened || 0) + 1; window.__exact = 'granted'; return Promise.resolve({ exact_alarm: 'granted' }); },
      },
      Filesystem: {
        // 寫入的檔案記在 window.__files（key：目錄/路徑）
        writeFile: (o) => { (window.__files ||= {})[`${o.directory}/${o.path}`] = o.data; return Promise.resolve({ uri: `file:///${o.directory}/${o.path}` }); },
        readdir: (o) => Promise.resolve({ files: Object.keys(window.__files || {}).filter((k) => k.startsWith(`${o.directory}/${o.path}/`)).map((k) => ({ name: k.split('/').pop() })) }),
        deleteFile: (o) => { delete (window.__files || {})[`${o.directory}/${o.path}`]; return ok(); },
      },
      Share: { share: (o) => { window.__shared = o; return ok(); } },
      HealthKit: {
        isAvailable: () => Promise.resolve({ value: true }), requestAuthorization: ok,
        readData: () => Promise.resolve(window.__hk || { errors: [] }),
      },
      HealthConnect: {
        getStatus: () => Promise.resolve({ value: window.__hcStatus || 'available' }),
        requestAuthorization: () => { window.__hcAuth = (window.__hcAuth || 0) + 1; return ok(); },
        readData: () => Promise.resolve(window.__hk || { errors: [] }),
        openStore: () => { window.__hcStore = true; return ok(); },
      },
    },
  };
}

const text = async (page, sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());

module.exports = { assert, loadPlaywright, newPage, text, clipboard };
