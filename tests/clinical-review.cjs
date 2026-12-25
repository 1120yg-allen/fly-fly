'use strict';
/*
 * 產生「臨床審閱清單」docs/clinical-review.md：給醫師、藥師、物理治療師逐條審閱 App 的判讀門檻、警示與衛教內容。
 * 檢驗目錄、紅旗／黃旗、功能測試等表格直接從 App 的程式資料讀出，內容改了重新執行即可同步：
 *   node clinical-review.cjs
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { loadPlaywright } = require('./lib.cjs');

const ROOT = path.resolve(__dirname, '..', 'health-tracker');
const OUT = path.resolve(__dirname, '..', 'docs', 'clinical-review.md');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const esc = (s) => String(s ?? '').replace(/\|/g, '｜').replace(/\n/g, ' ');
const CHECK = '☐ 同意　☐ 修改';

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await loadPlaywright().chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => typeof LAB_CATEGORIES !== 'undefined');
  const data = await page.evaluate(() => ({
    version: self.APP_VERSION,
    labs: LAB_CATEGORIES.map((c) => ({
      name: c.name, items: c.items.map((i) => ({
        code: i.code, name: i.name, unit: i.kind === 'qual' || i.kind === 'text' ? '' : i.unit || '',
        ref: labRefText(i), refM: labRefText(i, 'M'), refF: labRefText(i, 'F'), desc: i.desc,
      })),
    })),
    tiers: Object.fromEntries(Object.entries(RED_FLAG_TIERS).map(([k, t]) => [k, { label: t.label, text: t.text }])),
    red: RED_FLAGS.map((f) => ({ tier: f.tier, text: f.text })),
    yellow: YELLOW_FLAGS.map((f) => ({ text: f.text, mood: !!f.mood })),
    tests: REHAB_TESTS.filter((t) => t.ref || t.interp).map((t) => ({
      group: t.group, name: t.name, unit: t.unit, ref: t.ref || '',
      interp: t.interp ? t.interp.toString().replace(/\s+/g, ' ').replace(/^\(v(, p)?\) => /, '') : '',
    })),
    chair30: CHAIR30_BELOW,
    rehabSources: Object.values(REHAB_SOURCES).map((s) => s.name),
    adviceSources: Object.values(ADVICE_SOURCES).map((s) => `${s.region ? `【${s.region}】` : ''}${s.name}`),
  }));
  await browser.close();
  server.close();

  const L = [];
  L.push('# 健康紀錄 App 臨床審閱清單', '');
  L.push(`App 版本：${data.version}。這份清單由 \`tests/clinical-review.cjs\` 從程式產生，列出 App 裡所有會對使用者顯示的判讀門檻、警示訊息與衛教規則，請醫師、藥師或物理治療師逐條審閱。`, '');
  L.push('**審閱方式**：每一列勾選「同意」或「修改」，修改時寫下建議的數值或文字與依據。審閱完把這份文件（或照片）交回，開發者會依意見修改程式並重新產生本文件。', '');
  L.push('**App 的定位**：個人健康紀錄工具，不是醫療器材；所有判讀都標示「僅供參考」，危急數值會提醒撥打 119。審閱時請特別注意：門檻是否會造成不必要的恐慌（太嚴）或延誤就醫（太鬆）、用語是否正確易懂。', '');
  L.push('審閱者：＿＿＿＿＿＿＿　職稱：＿＿＿＿＿＿＿　日期：＿＿＿＿＿＿＿', '');

  L.push('## 1. 每次記錄後的數值判讀（`app.js`）', '');
  L.push('| 項目 | 規則（由上往下，符合第一條就停止） | 審閱 |', '| --- | --- | --- |');
  L.push(`| 血壓 | 收縮壓 > 180 或舒張壓 > 120：「危急，請立即就醫」；≥ 140/90：「高血壓第二期」；≥ 130/80：「高血壓第一期」；收縮壓 ≥ 120：「血壓偏高」；收縮壓 < 90 或舒張壓 < 60：「血壓偏低」；其餘「正常」 | ${CHECK} |`);
  L.push(`| 血糖 | < 70：「低血糖」。空腹／餐前：≥ 126「偏高」、≥ 100「略高」；餐後：≥ 200「偏高」、≥ 140「略高」；隨機：≥ 200「偏高」 | ${CHECK} |`);
  L.push(`| 體溫 | ≥ 38 °C「發燒」；≥ 37.5「微燒」；< 35「體溫過低」 | ${CHECK} |`);
  L.push(`| 心率 | > 100「偏快」；< 50「偏慢」 | ${CHECK} |`);
  L.push(`| BMI（國健署） | < 18.5 過輕；18.5–24 正常；24–27 過重；≥ 27 肥胖 | ${CHECK} |`, '');

  L.push('## 2. 722 居家量血壓（`bp722.js`）', '');
  L.push(`| 項目 | 規則 | 審閱 |`, '| --- | --- | --- |');
  L.push(`| 量測方式 | 連續 7 天、早晚各 1 回、每回量 2 次（台灣高血壓學會 2022） | ${CHECK} |`);
  L.push(`| 判讀 | 7 天平均 ≥ 130/80 mmHg：「依 2022 台灣高血壓指引屬於高血壓，請帶結果給醫師」；< 130/80：「在指引建議的範圍內」 | ${CHECK} |`, '');

  L.push('## 3. 照顧家人的提醒（`care.js`，通知照顧者）', '');
  L.push('只在明顯異常時提醒，門檻比第 1 節寬。紀錄須在 24 小時內。', '');
  L.push('| 項目 | 規則 | 等級 | 審閱 |', '| --- | --- | --- | --- |');
  L.push(`| 血壓 | > 180/120「已達危急範圍」（同時提示：胸痛、呼吸困難、意識不清、說話不清楚或一側無力請撥 119） | 紅 | ${CHECK} |`);
  L.push(`| 血壓 | ≥ 160/100「明顯偏高」；收縮壓 < 90「偏低」 | 黃 | ${CHECK} |`);
  L.push(`| 血糖 | < 70「低血糖」；≥ 300「非常高」 | 紅 | ${CHECK} |`);
  L.push(`| 體溫 | ≥ 38 °C「發燒」；< 35 °C「過低」 | 黃 | ${CHECK} |`);
  L.push(`| 心率 | > 120 或 < 45 | 黃 | ${CHECK} |`);
  L.push(`| 疼痛 | ≥ 8 分（0–10） | 黃 | ${CHECK} |`);
  L.push(`| 漏藥 | 預定時間過了 1／2／4 小時（使用者選擇）仍沒有記錄 | 黃 | ${CHECK} |`);
  L.push(`| 沒有紀錄 | 2／3／7 天沒有任何紀錄（30 天內曾有紀錄者） | 黃 | ${CHECK} |`);
  L.push(`| 復健紅旗 | 48 小時內的自我檢查出現「立即就醫」項目為紅、「盡快就醫」為黃 | 紅／黃 | ${CHECK} |`, '');

  L.push('## 4. 服藥（`meds.js`）', '');
  L.push('| 項目 | 規則 | 審閱 |', '| --- | --- | --- |');
  L.push(`| 需要時服用（PRN） | 使用者自訂「一天最多幾次」與「至少隔幾小時」；超過或間隔太近時先提醒確認，仍可記錄 | ${CHECK} |`);
  L.push(`| 服藥率 | 每月回顧：近一個月應服 ≥ 5 次、服藥率 < 80% 時提醒 | ${CHECK} |`);
  L.push(`| 慢性處方箋 | 依第一次領藥日、每次天數與可領次數推算下次可領藥日（實際以藥局為準） | ${CHECK} |`);
  L.push(`| 藥名提示 | 常見學名與保健品名稱，加上食藥署「未註銷藥品許可證」約 1.8 萬個藥名（中文品名、英文品名、主成分）的輸入建議；只幫忙輸入，不判斷交互作用、劑量或適應症 | ${CHECK} |`, '');

  L.push('## 5. 我的數據發現（`insights.js`）', '');
  L.push('比較近 90 天自己的紀錄；每組至少 3 天、差距達門檻才顯示，並註明「相關不等於因果」。', '');
  L.push('| 比較 | 顯示門檻 | 審閱 |', '| --- | --- | --- |');
  L.push(`| 睡不到 6 小時 vs 睡滿 7 小時 → 隔天早上收縮壓 | 差 ≥ 5 mmHg | ${CHECK} |`);
  L.push(`| 運動 ≥ 20 分鐘 → 隔天空腹血糖 | 差 ≥ 5 mg/dL | ${CHECK} |`);
  L.push(`| 當天藥都有吃 vs 有漏藥 → 血壓 | 差 ≥ 5 mmHg | ${CHECK} |`);
  L.push(`| 步數 ≥ 7000 vs < 4000 → 當晚睡眠 | 差 ≥ 0.5 小時 | ${CHECK} |`);
  L.push(`| 有做復健 vs 沒做 → 隔天疼痛 | 差 ≥ 1 分 | ${CHECK} |`, '');

  L.push('## 6. 每月健康建議的觸發條件（`advice.js`）', '');
  L.push('每則建議都附上具體做法與來源（見第 10 節）。', '');
  L.push('| 建議 | 觸發條件 | 審閱 |', '| --- | --- | --- |');
  const adv = [
    ['血壓偏高：減鹽與得舒飲食', '當月平均 ≥ 130/80，或檢驗報告血壓偏高；平均 ≥ 140/90 時加一句「請與醫師討論是否需要藥物治療」'],
    ['膽固醇偏高', '檢驗 LDL 或總膽固醇高於參考值'],
    ['好的膽固醇偏低', '檢驗 HDL 低於參考值'],
    ['三酸甘油酯偏高', '檢驗 TG 高於參考值'],
    ['血糖偏高', '檢驗空腹血糖、HbA1c 或飯後血糖偏高，或當月居家空腹／餐前血糖 ≥ 2 次且平均 ≥ 100；HbA1c ≥ 6.5、空腹 ≥ 126 時加註可能為糖尿病範圍'],
    ['尿酸偏高', '檢驗尿酸高於參考值'],
    ['肝功能指數偏高', '檢驗 ALT、AST 或 GGT 高於參考值'],
    ['體重', 'BMI ≥ 24（≥ 27 為警示）；BMI < 18.5 另有「體重過輕」建議'],
    ['可能貧血或缺鐵', '檢驗血色素、鐵蛋白或血清鐵低於參考值'],
    ['維生素 D 不足', '檢驗維生素 D 低於參考值'],
    ['腎功能需要留意', '檢驗肌酸酐、尿素氮偏高，或尿蛋白、尿白蛋白／肌酸酐比值、微量白蛋白異常'],
    ['喝水量偏少', '有 3 天以上飲水紀錄，達到目標（預設體重 × 30 ml）的天數不到一半'],
    ['睡眠時間不足／偏長', '有 3 晚以上紀錄；平均 < 7 小時為不足；平均超過 10 小時（65 歲以上超過 9 小時）為偏長'],
    ['睡眠品質不佳', '睡眠品質平均 ≤ 2.5（1–5 分）'],
    ['運動量未達每週 150 分鐘', '依當月運動紀錄推算每週分鐘數 < 150；65 歲以上加平衡訓練建議'],
    ['日常活動量偏低', '有 3 天以上步數紀錄，平均 < 5000 步'],
    ['檢驗結果需要追蹤', '最近一次檢驗有項目超出參考值'],
    ['超過 1 年沒有檢驗', '最近一次檢驗超過 365 天；依年齡顯示公費成人健檢資格（30–39 歲每 5 年、40–64 歲每 3 年、65 歲以上每年）'],
    ['公費癌症篩檢', '依性別與年齡：子宮頸抹片（女 ≥ 30 歲每 3 年）、乳房攝影（女 40–74 歲每 2 年）、糞便潛血（45–74 歲每 2 年）、口腔黏膜（≥ 30 歲吸菸或嚼檳榔者每 2 年）、低劑量電腦斷層（家族史男 50–74、女 45–74 歲，或 50–74 歲重度吸菸 30 包年以上）'],
    ['服藥率偏低', '當月應服 ≥ 5 次，服藥率 < 80%'],
    ['心情偏低落', '當月心情紀錄 ≥ 3 次且平均 ≤ 2.5，提供 1925 安心專線'],
    ['發燒紀錄', '當月 ≥ 2 次體溫 ≥ 38 °C'],
  ];
  for (const [t, c] of adv) L.push(`| ${t} | ${c} | ${CHECK} |`);
  L.push('');

  L.push('## 7. 檢驗項目參考值與臨床意義（`lab-catalog.js`）', '');
  L.push('參考值依各醫院檢驗方法可能不同，App 會提醒「以報告上的參考值為準」。男女不同時分開列出。', '');
  for (const c of data.labs) {
    L.push(`### ${c.name}`, '', '| 項目 | 單位 | 參考值 | 臨床意義（App 顯示的文字） | 審閱 |', '| --- | --- | --- | --- | --- |');
    for (const i of c.items) {
      const ref = i.refM !== i.refF ? `男 ${i.refM || '—'}／女 ${i.refF || '—'}` : (i.ref || '—');
      L.push(`| ${esc(i.code)} ${esc(i.name)} | ${esc(i.unit)} | ${esc(ref)} | ${esc(i.desc)} | ${CHECK} |`);
    }
    L.push('');
  }

  L.push('## 8. 復健：紅旗與黃旗（`rehab-catalog.js`）', '');
  L.push('紅旗分三級，勾選任一項時顯示該級的建議：', '');
  for (const [k, t] of Object.entries(data.tiers)) L.push(`- **${t.label}**（${k}）：${t.text}`);
  L.push('', '| 等級 | 紅旗項目（App 顯示的文字） | 審閱 |', '| --- | --- | --- |');
  for (const f of data.red) L.push(`| ${esc(data.tiers[f.tier]?.label || f.tier)} | ${esc(f.text)} | ${CHECK} |`);
  L.push('', '黃旗（心理社會因素，討論用，不是量表；勾選情緒項目時提供 1925 安心專線；勾選 4 項以上顯示為「較多」）：', '');
  L.push('| 黃旗項目 | 情緒項目 | 審閱 |', '| --- | --- | --- |');
  for (const f of data.yellow) L.push(`| ${esc(f.text)} | ${f.mood ? '是' : ''} | ${CHECK} |`);
  L.push('');

  L.push('## 9. 復健：評估與功能測試的參考值（`rehab-catalog.js`）', '');
  L.push('有判讀的項目會在數值旁標示「偏低／風險較高」等字樣，門檻與參考說明相同。', '');
  L.push('| 測試 | 單位 | App 顯示的參考說明 | 有自動判讀 | 審閱 |', '| --- | --- | --- | --- | --- |');
  for (const t of data.tests) L.push(`| ${esc(t.group)}：${esc(t.name)} | ${esc(t.unit)} | ${esc(t.ref)} | ${t.interp ? '是' : ''} | ${CHECK} |`);
  L.push('', '30 秒坐站：低於下列次數時標示「低於同齡平均」（STEADI）：', '', '| 年齡 | 男 | 女 | 審閱 |', '| --- | --- | --- | --- |');
  data.chair30.forEach(([age, m, f], i) => {
    const next = data.chair30[i + 1]?.[0];
    L.push(`| ${age}${next ? `–${next - 1}` : '–94'} 歲 | < ${m} 次 | < ${f} 次 | ${CHECK} |`);
  });
  L.push('');

  L.push('## 10. 引用的指引與來源', '');
  L.push('健康建議：', '');
  for (const s of data.adviceSources) L.push(`- ${s}`);
  L.push('', '復健：', '');
  for (const s of data.rehabSources) L.push(`- ${s}`);
  L.push('', '## 11. 其他意見', '', '（請寫下任何需要補充、刪除或改寫的內容）', '', '');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, L.join('\n'));

  // 交給醫師、藥師、物理治療師時可以直接貼上的說明（數字和清單同步產生）
  const labCount = data.labs.reduce((n, c) => n + c.items.length, 0);
  fs.writeFileSync(OUT.replace(/\.md$/, '-message.txt'), [
    '【想請您協助審閱「健康紀錄」App 的判讀與衛教內容】',
    '您好，我正在做一個給自己和家人用的健康紀錄 App（免費、沒有廣告，資料存在使用者自己的手機）。App 會依照記錄的數值顯示判讀、提醒與衛教，想請您從專業的角度看看門檻和用字是否恰當。',
    '',
    `附件是從 App 程式自動產生的審閱清單（v${data.version}），內容包括：`,
    '・血壓、血糖、體溫、心率等每次記錄後的判讀門檻，以及 722 居家量血壓',
    '・照顧家人的提醒條件（漏藥、危急數值、多天沒紀錄）與服藥提醒規則',
    '・每月健康建議的觸發條件與引用的指引',
    `・${labCount} 個檢驗項目的參考值與臨床意義`,
    `・復健的 ${data.red.length} 個紅旗、${data.yellow.length} 個黃旗，以及 ${data.tests.length} 項評估與功能測試的參考值（含關節活動度）`,
    '',
    '每一列勾「同意」或「修改」即可，修改時寫下建議的數值或文字與依據。不用全部看完，只看您專長的部分也非常有幫助；紙本勾選後拍照，或直接回覆文字都可以。',
    '',
    'App 網頁版（可以直接打開試用）：',
    'https://1120yg-allen.github.io/fly-fly/health-tracker/',
    '',
    '非常感謝您撥冗協助！',
    '',
  ].join('\n'));

  // 可列印的 PDF（A4，給審閱者紙本勾選）
  const { marked } = require('marked');
  const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 14mm 12mm; }
    body { font-family: "Noto Sans CJK TC", "Noto Sans TC", "PingFang TC", sans-serif; font-size: 9.5pt; line-height: 1.5; color: #1f2933; }
    h1 { font-size: 18pt; margin: 0 0 4mm; color: #0f766e; }
    h2 { font-size: 13pt; margin: 6mm 0 2mm; color: #0f766e; break-after: avoid; }
    h3 { font-size: 11pt; margin: 4mm 0 2mm; break-after: avoid; }
    table { width: 100%; border-collapse: collapse; margin: 2mm 0 3mm; }
    th, td { border: 0.3mm solid #cbd2d9; padding: 1.2mm 1.6mm; vertical-align: top; text-align: left; }
    th { background: #eef4f3; }
    tr { break-inside: avoid; }
    td:last-child, th:last-child { white-space: nowrap; width: 1%; }
    code { font-size: 8.5pt; background: #f1f3f5; padding: 0 1mm; border-radius: 1mm; }
    p, li { orphans: 3; widows: 3; }
  </style></head><body>${marked.parse(L.join('\n'))}</body></html>`;
  await (async () => {
    const b = await loadPlaywright().chromium.launch();
    const pg = await b.newPage();
    await pg.setContent(html);
    await pg.pdf({
      path: OUT.replace(/\.md$/, '.pdf'), format: 'A4', printBackground: true, displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="font-size:7pt;width:100%;text-align:center;color:#888">健康紀錄 App 臨床審閱清單（v${data.version}）　第 <span class="pageNumber"></span> / <span class="totalPages"></span> 頁</div>`,
      margin: { top: '14mm', bottom: '16mm', left: '12mm', right: '12mm' },
    });
    await b.close();
  })();
  console.log(`已產生 ${path.relative(process.cwd(), OUT)}（${data.labs.reduce((n, c) => n + c.items.length, 0)} 個檢驗項目、${data.red.length} 個紅旗、${data.yellow.length} 個黃旗、${data.tests.length} 個測試）`);
})().catch((e) => { console.error(e); process.exit(1); });
