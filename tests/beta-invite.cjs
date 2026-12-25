'use strict';
/*
 * 產生試用邀請：health-mobile/beta/invite.pdf（A4 可列印，含 QR code）、invite.png（傳 LINE 用）與 invite-message.txt
 *   node beta-invite.cjs
 * QR code 指向固定網址（網頁版、Android 最新版安裝檔、試用指南），App 更新後不必重印。
 */
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const { loadPlaywright } = require('./lib.cjs');

const SITE = 'https://1120yg-allen.github.io/fly-fly/health-tracker/';
const LINKS = [
  { title: '網頁版', sub: '任何手機、電腦都能用。手機請「加入主畫面」', url: SITE },
  { title: 'Android 安裝檔', sub: '下載後開啟安裝（需允許安裝不明來源的 App）', url: 'https://github.com/1120yg-allen/fly-fly/releases/download/android-latest/health-tracker.apk' },
  { title: '試用指南', sub: '14 天試用清單與回報方式', url: `${SITE}beta.html` },
];
const OUT = path.resolve(__dirname, '..', 'health-mobile', 'beta');

const MESSAGE = `【邀請你試用「健康紀錄」App】
記錄血壓、血糖、體重，準時提醒吃藥，拍檢驗報告自動整理數值，也能幫家人一起記錄。不用註冊、沒有廣告，資料只存在你的手機。

想請你用 2 週，照平常的習慣使用，告訴我哪裡好用、哪裡不順。

📱 網頁版（iPhone、Android 都可以）：
${LINKS[0].url}
（iPhone 用 Safari 打開，按「分享 → 加入主畫面」）

🤖 Android 安裝檔：
${LINKS[1].url}

📋 試用指南（試用清單與回報方式）：
${LINKS[2].url}

有任何問題，在 App 的「設定 → 關於 → 意見回饋」傳給我就可以了，謝謝！`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const qrs = await Promise.all(LINKS.map((l) => QRCode.toString(l.url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f3d3a', light: '#ffffff' } })));
  const icon = fs.readFileSync(path.resolve(__dirname, '..', 'health-tracker', 'icon.svg'), 'utf8');
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", sans-serif; color: #1f2933; }
    .card { width: 182mm; margin: 0 auto; }
    header { display: flex; align-items: center; gap: 6mm; padding: 6mm; border-radius: 6mm; background: linear-gradient(135deg, #0f766e, #115e59); color: #fff; }
    header svg { width: 26mm; height: 26mm; flex: none; }
    h1 { margin: 0 0 2mm; font-size: 24pt; letter-spacing: 1pt; }
    header p { margin: 0; font-size: 12pt; line-height: 1.5; }
    .lead { font-size: 12.5pt; line-height: 1.7; margin: 6mm 1mm; }
    .qrs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5mm; }
    .qr { border: 0.4mm solid #d5dde3; border-radius: 4mm; padding: 4mm; text-align: center; }
    .qr svg { width: 44mm; height: 44mm; }
    .qr h2 { margin: 2mm 0 1mm; font-size: 14pt; color: #0f766e; }
    .qr p { margin: 0; font-size: 9.5pt; line-height: 1.45; color: #52606d; }
    .steps { margin: 6mm 1mm 0; font-size: 11pt; line-height: 1.7; }
    .steps li { margin-bottom: 1mm; }
    .note { margin: 5mm 1mm 0; font-size: 9pt; color: #616e7c; line-height: 1.6; }
  </style></head><body><div class="card">
    <header>${icon}<div><h1>健康紀錄　試用邀請</h1><p>血壓・血糖・服藥提醒・檢驗報告・復健<br>不用註冊、沒有廣告，資料只存在你的手機</p></div></header>
    <p class="lead">謝謝你幫忙試用！請用 <strong>2 週</strong>的時間，照平常的習慣使用，告訴我們哪裡好用、哪裡不順。用手機相機掃描下面的 QR code 就能開始。</p>
    <div class="qrs">${LINKS.map((l, i) => `<div class="qr">${qrs[i]}<h2>${l.title}</h2><p>${l.sub}</p></div>`).join('')}</div>
    <ol class="steps">
      <li><strong>iPhone</strong>：掃「網頁版」，用 Safari 打開後按「分享 → 加入主畫面」，之後從主畫面開啟。（收到 TestFlight 邀請的話，改用 TestFlight 安裝。）</li>
      <li><strong>Android</strong>：掃「Android 安裝檔」下載並安裝；或掃「網頁版」加入主畫面。</li>
      <li>第一次打開時選擇要用的功能；字太小可以開「大字模式」。</li>
      <li>遇到問題或有想法：<strong>設定 → 關於 → 意見回饋</strong>，用 LINE 傳給我們（不會附上任何健康資料）。</li>
    </ol>
    <p class="note">本 App 是個人健康紀錄工具，不是醫療器材，數值判讀與建議僅供參考，不能取代醫師的專業意見。身體不適請就醫，緊急狀況請撥打 119。試用版資料只存在你的手機，請定期在「設定 → 雲端備份」匯出備份。</p>
  </div></body></html>`;
  fs.writeFileSync(path.join(OUT, 'invite.html'), html);
  fs.writeFileSync(path.join(OUT, 'invite-message.txt'), MESSAGE);
  const browser = await loadPlaywright().chromium.launch();
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
  await page.setContent(html);
  await page.pdf({ path: path.join(OUT, 'invite.pdf'), format: 'A4', printBackground: true });
  // 傳 LINE 用的圖：只截卡片本身（加一點白邊）
  await page.addStyleTag({ content: 'body { padding: 8mm 0; }' });
  await page.locator('.card').screenshot({ path: path.join(OUT, 'invite.png') });
  await browser.close();
  console.log(`已產生 ${path.relative(process.cwd(), OUT)}/invite.pdf、invite.png、invite-message.txt`);
})().catch((e) => { console.error(e); process.exit(1); });
