'use strict';
/*
 * 產生 App Store／Google Play 的商店截圖（示範資料，不含真實個資）
 *   node store-screenshots.cjs ios       → health-mobile/store/screenshots/（1320 × 2868，iPhone 6.9 吋）
 *   node store-screenshots.cjs android   → health-mobile/store/google-play/screenshots/（1080 × 2160）
 *   node store-screenshots.cjs graphics  → Google Play 的 512 × 512 圖示與 1024 × 500 主題圖片
 *   node store-screenshots.cjs preview   → 合併的預覽圖（先跑 ios 與 android）
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadPlaywright } = require('./lib.cjs');

const ROOT = path.resolve(__dirname, '..', 'health-tracker');
const STORE = path.resolve(__dirname, '..', 'health-mobile', 'store');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const DEVICES = {
  ios: {
    out: path.join(STORE, 'screenshots'), viewport: { width: 440, height: 956 }, statusBar: 54,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  },
  android: {
    out: path.join(STORE, 'google-play', 'screenshots'), viewport: { width: 360, height: 720 }, statusBar: 24,
    ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36',
  },
};

/** 示範資料：爸爸（血壓、服藥、復健、檢驗）與媽媽（照顧家人的提醒用） */
function seed() {
  const pid = local.currentProfileId; const today = dateKey(new Date()); const all = [0, 1, 2, 3, 4, 5, 6];
  upsert('profiles', { ...currentProfile(), name: '爸爸', avatar: '👴', sex: 'M', birthYear: 1958, height: 168, auto: false, bp722: { start: addDays(today, -2) } });
  const recs = [];
  for (let i = 0; i < 30; i++) {
    const d = addDays(today, -i), w = Math.sin(i * 1.3), short = i % 3 === 1;
    recs.push({ id: 'b' + i, profileId: pid, type: 'bp', time: `${d}T07:30`, values: { sys: Math.round((short ? 135 : 125) + w * 3), dia: Math.round(80 + w * 3), pulse: 70 } });
    if (i % 2 === 0) recs.push({ id: 'w' + i, profileId: pid, type: 'weight', time: `${d}T07:10`, values: { weight: Math.round((71 + i * 0.04 + w * 0.2) * 10) / 10 } });
    recs.push({ id: 's' + i, profileId: pid, type: 'steps', time: `${d}T21:00`, values: { steps: i % 3 === 2 ? 3200 : Math.round(8200 + w * 1200) } });
    recs.push({ id: 'sl' + i, profileId: pid, type: 'sleep', time: `${d}T07:00`, values: { hours: short ? 5.5 : 7.5 } });
    if (i % 3 === 0) recs.push({ id: 'g' + i, profileId: pid, type: 'glucose', time: `${d}T07:20`, values: { value: 90 + (i % 7), context: 'fasting' } });
  }
  for (let i = 0; i < 3; i++) {
    for (const slot of ['am', 'pm']) {
      if (i === 2 && slot === 'pm') continue;
      for (const n of [0, 1]) recs.push({ id: `b7${i}${slot}${n}`, profileId: pid, type: 'bp', time: `${addDays(today, -2 + i)}T${slot === 'am' ? '06' : '22'}:0${n}`, values: { sys: 129 - n * 2 + i, dia: 81 - n }, bp722: { start: addDays(today, -2), slot } });
    }
  }
  recs.push({ id: 'lab', profileId: pid, type: 'lab', time: `${addDays(today, -12)}T08:00`, note: '年度健康檢查', values: { GLU_AC: 104, HBA1C: 5.8, TCHO: 212, TG: 138, HDL: 52, LDL: 134, AST: 24, ALT: 31, CRE: 0.9, UA: 6.4, WBC: 6.1, HGB: 14.8, PLT: 245 } });
  upsertMany('entries', recs);
  upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', dose: '1 顆', times: ['08:00'], days: all, active: true, startDate: addDays(today, -40), stock: 30, stockDate: today, perDose: 1, rx: { start: addDays(today, -21), days: 28, times: 3, picked: [] } });
  upsert('meds', { id: 'm2', profileId: pid, name: '維生素 D', dose: '1 顆', times: ['08:00', '20:00'], days: all, active: true, startDate: addDays(today, -40) });
  upsert('meds', { id: 'm3', profileId: pid, name: '止痛藥（普拿疼）', dose: '1 顆', times: [], days: [], prn: true, prnMax: 4, prnGap: 6, active: true, startDate: addDays(today, -40) });
  for (let i = 0; i < 30; i++) {
    const d = addDays(today, -i);
    for (const s of doseSlots(d, pid)) {
      if (i === 0 && s.time !== '08:00') continue;
      if (i % 9 === 4 && s.time === '20:00') continue;
      upsert('doses', { id: s.id, profileId: pid, medId: s.med.id, date: d, time: s.time, status: 'taken', at: new Date(`${d}T${s.time}`).getTime() + 300000 });
    }
  }
  upsert('doses', { id: `m3@${addDays(today, -1)}T13:10#1`, profileId: pid, medId: 'm3', date: addDays(today, -1), time: '13:10', status: 'taken', prn: true, at: Date.now() - 864e5 });
  upsert('exercises', { id: 'exA', profileId: pid, name: '坐姿伸膝', sets: 2, reps: 10, holdSec: 5, perDay: 1, days: all, startDate: addDays(today, -10), active: true, note: '膝蓋伸直後停 5 秒' });
  upsert('exercises', { id: 'exB', profileId: pid, name: '橋式', sets: 3, reps: 10, perDay: 2, days: all, startDate: addDays(today, -10), active: true });
  updateRehabMeta(pid, { therapist: '王治療師', nextVisit: addDays(today, 4), message: '這週在不痛的範圍內做' });
  for (let i = 1; i <= 10; i++) {
    const d = addDays(today, -i);
    upsert('exlogs', { id: `exA@${d}`, profileId: pid, exerciseId: 'exA', date: d, count: i % 4 ? 1 : 0 });
    upsert('entries', { id: 'pn' + i, profileId: pid, type: 'pain', time: `${d}T09:00`, values: { score: Math.max(2, 7 - Math.round(i / 2)), site: '右膝' } });
  }
  upsert('rehab', { id: 'f1', profileId: pid, kind: 'flags', time: `${addDays(today, -3)}T12:00`, values: { type: 'red', yes: [] } });
  upsert('rehab', { id: 'a1', profileId: pid, kind: 'assess', time: `${addDays(today, -10)}T12:00`, values: { test: 'tug', value: 13.2 } });
  upsert('rehab', { id: 'a2', profileId: pid, kind: 'assess', time: `${today}T12:00`, values: { test: 'tug', value: 10.8 } });

  // 媽媽：早上的藥還沒吃、剛量到偏高的血壓（照顧家人截圖用）
  upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', ...DEFAULT_PROFILE, updatedAt: Date.now() });
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const past = new Date(Date.now() - 3 * 3600e3);
  upsert('meds', { id: 'mm', profileId: 'mom', name: '降血壓藥', dose: '1 顆', times: [hhmm(past)], days: all, active: true });
  const t = new Date(Date.now() - 40 * 60e3);
  upsert('entries', { id: 'mbp', profileId: 'mom', type: 'bp', time: `${dateKey(t)}T${hhmm(t)}`, values: { sys: 168, dia: 102 } });
  for (let i = 1; i < 10; i++) upsert('entries', { id: 'mw' + i, profileId: 'mom', type: 'bp', time: `${addDays(today, -i)}T08:00`, values: { sys: 132, dia: 82 } });
  renderView();
}

async function shots(browser, base, platform) {
  const dev = DEVICES[platform];
  fs.mkdirSync(dev.out, { recursive: true });
  const ctx = await browser.newContext({
    viewport: dev.viewport, deviceScaleFactor: 3, timezoneId: 'Asia/Taipei', locale: 'zh-TW', isMobile: true, hasTouch: true, userAgent: dev.ua,
  });
  await ctx.addInitScript((plat) => {
    localStorage.setItem('health-tracker:local', JSON.stringify({ prefs: { onboarded: true } }));
    const ok = () => Promise.resolve({});
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => plat, Plugins: {
        LocalNotifications: { registerActionTypes: ok, addListener: () => Promise.resolve({ remove() {} }), checkPermissions: () => Promise.resolve({ display: 'granted' }), requestPermissions: () => Promise.resolve({ display: 'granted' }), getPending: () => Promise.resolve({ notifications: [] }), cancel: ok, schedule: ok },
        Filesystem: { writeFile: () => Promise.resolve({ uri: 'file:///x' }), readdir: () => Promise.resolve({ files: [] }), deleteFile: ok },
        Share: { share: ok },
        HealthKit: { isAvailable: () => Promise.resolve({ value: true }), requestAuthorization: ok, readData: () => Promise.resolve({ errors: [] }) },
        HealthConnect: { getStatus: () => Promise.resolve({ value: 'available' }), requestAuthorization: ok, readData: () => Promise.resolve({ errors: [] }), openStore: ok },
      },
    };
  }, platform);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base);
  await p.waitForTimeout(800);
  await p.evaluate(seed);
  await p.addStyleTag({ content: `body::before{content:"";display:block;height:${dev.statusBar}px;background:var(--primary);position:sticky;top:0;z-index:50} .topbar{top:${dev.statusBar}px} .toast{display:none!important}` });
  const shot = async (name, fn, scrollTo) => {
    await fn();
    await p.waitForTimeout(400);
    await p.evaluate(([sel, bar]) => {
      window.scrollTo(0, 0);
      if (!sel) return;
      const top = document.querySelector(sel).getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - bar - document.querySelector('.topbar').offsetHeight - 12); // 標題不要被頂端列蓋住
    }, [scrollTo || null, dev.statusBar]);
    await p.waitForTimeout(200);
    await p.screenshot({ path: path.join(dev.out, `${name}.png`) });
  };
  await shot('01-home', () => p.click('.tabbar [data-view=home]'));
  await shot('02-add', () => p.click('#quick-add [data-type=bp]'));
  await shot('03-meds', () => p.click('.tabbar [data-view=meds]'));
  await shot('04-rehab', () => p.click('.tabbar [data-view=rehab]'));
  await shot('05-bp722', () => p.evaluate(() => showView('bp722')));
  await shot('06-visit', () => p.evaluate(() => showView('visit')));
  await shot('07-labs', () => p.click('.tabbar [data-view=labs]'));
  await shot(platform === 'ios' ? '08-apple-health' : '08-health-connect', () => p.evaluate(() => showView('settings')), '#hi-section');
  await shot('09-family-care', () => p.evaluate(() => { local.care = { watch: ['mom'] }; showView('home'); }));
  await shot('10-insights', () => p.evaluate(() => { local.care = { watch: [] }; showView('advice'); }), '#advice-insights');
  await ctx.close();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`${platform}：已存到 ${path.relative(process.cwd(), dev.out)}`);
}

/** Google Play：512 × 512 圖示、1024 × 500 主題圖片 */
async function graphics(browser) {
  const out = path.join(STORE, 'google-play');
  fs.mkdirSync(out, { recursive: true });
  const svg = fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8').replace('rx="96"', 'rx="0"'); // Play 會自己裁切圓角
  const p = await browser.newPage({ viewport: { width: 512, height: 512 } });
  await p.setContent(`<style>html,body{margin:0}svg{display:block;width:512px;height:512px}</style>${svg}`);
  await p.screenshot({ path: path.join(out, 'icon-512.png') });
  await p.setViewportSize({ width: 1024, height: 500 });
  await p.setContent(`<style>
    html,body{margin:0;width:1024px;height:500px;font-family:"Noto Sans CJK TC","Noto Sans TC","PingFang TC",sans-serif}
    .g{box-sizing:border-box;width:1024px;height:500px;padding:0 80px;display:flex;align-items:center;gap:56px;background:linear-gradient(135deg,#0f766e,#115e59);color:#fff}
    .g svg{width:220px;height:220px;flex:none;filter:drop-shadow(0 12px 24px rgba(0,0,0,.25))}
    h1{margin:0 0 14px;font-size:68px;letter-spacing:4px} p{margin:0;font-size:30px;line-height:1.5;opacity:.95}
  </style><div class="g">${fs.readFileSync(path.join(ROOT, 'icon.svg'), 'utf8')}<div><h1>健康紀錄</h1><p>血壓・血糖・服藥提醒<br>復健與檢驗報告，資料只存在手機</p></div></div>`);
  await p.screenshot({ path: path.join(out, 'feature-graphic.png') });
  await p.close();
  console.log('graphics：已存到 health-mobile/store/google-play/');
}

/** 合併的預覽圖：每張 5 個畫面（README 與分享用） */
async function previews(browser) {
  const sets = [
    { dir: path.join(STORE, 'screenshots'), out: path.join(STORE, 'preview'), prefix: 'iphone' },
    { dir: path.join(STORE, 'google-play', 'screenshots'), out: path.join(STORE, 'google-play'), prefix: 'preview' },
  ];
  const p = await browser.newPage({ viewport: { width: 1800, height: 800 } });
  for (const set of sets) {
    const files = fs.readdirSync(set.dir).filter((f) => f.endsWith('.png')).sort();
    for (let k = 0; k * 5 < files.length; k++) {
      const imgs = files.slice(k * 5, k * 5 + 5).map((f) => `<img src="data:image/png;base64,${fs.readFileSync(path.join(set.dir, f)).toString('base64')}">`).join('');
      await p.setContent(`<style>html,body{margin:0;background:#e8eef0}.r{display:flex;gap:24px;padding:24px;width:max-content}img{width:340px;border-radius:28px;box-shadow:0 6px 18px rgba(0,0,0,.18)}</style><div class="r">${imgs}</div>`);
      await p.waitForTimeout(200);
      await p.locator('.r').screenshot({ path: path.join(set.out, `${set.prefix}-${k + 1}.png`) });
    }
  }
  await p.close();
  console.log('preview：已更新合併預覽圖');
}

(async () => {
  const what = process.argv[2] || 'ios';
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await loadPlaywright().chromium.launch();
  try {
    if (what === 'graphics') await graphics(browser);
    else if (what === 'preview') await previews(browser);
    else await shots(browser, base, what);
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
