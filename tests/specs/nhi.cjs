'use strict';
/* 匯入健保署「健康存摺」JSON／XML：不依賴欄位代號，依值辨認日期、項目、數值 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { assert, newPage, text } = require('../lib.cjs');

// 欄位用代號、一筆紀錄一個項目（民國日期、項目名稱含英文縮寫、單位與參考值在數值後面）
const CODED = {
  myhealthbank: {
    bdata: { 'b1.1': 'A123456789', 'b1.2': '王大明', 'b1.3': '0470315', 'b1.4': '1131201' },
    r7: [
      { 'r7.1': '1', 'r7.2': '1130515', 'r7.3': '臺大醫院', 'r7.4': '09005C', 'r7.5': '飯前血糖(Glucose AC)', 'r7.6': '126', 'r7.7': 'mg/dL', 'r7.8': '70-100' },
      { 'r7.1': '2', 'r7.2': '1130515', 'r7.3': '臺大醫院', 'r7.4': '09006C', 'r7.5': '醣化血色素(HbA1c)', 'r7.6': '6.8', 'r7.7': '%', 'r7.8': '4.0-5.6' },
      { 'r7.1': '3', 'r7.2': '1130515', 'r7.3': '臺大醫院', 'r7.4': '06013C', 'r7.5': '尿蛋白', 'r7.6': '陰性', 'r7.7': '', 'r7.8': '陰性' },
      { 'r7.1': '4', 'r7.2': '1121108', 'r7.3': '大安診所', 'r7.4': '09001C', 'r7.5': '總膽固醇', 'r7.6': '212', 'r7.7': 'mg/dL', 'r7.8': '<200' },
      { 'r7.1': '5', 'r7.2': '1121108', 'r7.3': '大安診所', 'r7.4': '99999C', 'r7.5': '某個未收錄的項目', 'r7.6': '3.3', 'r7.7': 'U', 'r7.8': '' },
    ],
  },
};

// 另一種結構：就醫紀錄裡包著檢驗陣列（檢驗本身沒有日期），以及欄位名稱就是項目的健檢結果
const NESTED = {
  visits: [
    { date: '2024/03/02', hospital: '馬偕紀念醫院', labs: [{ name: '肌酸酐 Creatinine', result: '1.1', unit: 'mg/dL', ref: '0.7~1.3' }, { name: '尿酸', result: '7.9', unit: 'mg/dL' }] },
  ],
  adultCheck: [{ 檢查日期: '112-09-20', 院所: '健康聯合診所', 收縮壓: '138', 舒張壓: '88', 總膽固醇: '205' }],
};

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<myhealthbank><r7><r7.1>1</r7.1><r7.2>1100105</r7.2><r7.3>國泰醫院</r7.3><r7.5>低密度脂蛋白膽固醇(LDL-C)</r7.5><r7.6>160</r7.6><r7.7>mg/dL</r7.7></r7>
<r7><r7.1>2</r7.1><r7.2>1100105</r7.2><r7.3>國泰醫院</r7.3><r7.5>白血球(WBC)</r7.5><r7.6>6.1</r7.6><r7.7>10^3/uL</r7.7></r7></myhealthbank>`;

module.exports = {
  async '代號欄位的 JSON：民國日期、同一天合併、跳過參考值與未收錄項目，重複匯入只更新'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate((d) => parseHealthBank(JSON.stringify(d)), CODED);
    assert.deepEqual(r.reports.map((x) => [x.date, x.place, x.values]), [
      ['2024-05-15', '臺大醫院', { GLU_AC: 126, HBA1C: 6.8, U_PRO: '陰性 (-)' }],
      ['2023-11-08', '大安診所', { TCHO: 212 }],
    ]);
    assert.equal(r.count, 4);
    assert.equal(r.unknown, 1);

    // 透過畫面匯入
    const file = path.join(os.tmpdir(), `nhi-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(CODED));
    await p.click('.tabbar [data-view=labs]');
    await p.setInputFiles('#nhi-file', file);
    await p.waitForSelector('#btn-nhi-import');
    assert.match(await text(p, '#sheet-title'), /找到 2 份檢驗$/);
    assert.match(await text(p, '#sheet-body'), /檢驗（4 個數值）/);
    assert.match(await text(p, '#sheet-body'), /臺大醫院/);
    assert.doesNotMatch(await text(p, '#sheet-body'), /A123456789|王大明/);
    await p.click('#btn-nhi-import');
    await p.waitForFunction(() => /新增 2 份、更新 0 份/.test($('#toast').textContent));
    const labs = await p.evaluate(() => mine('entries').filter((e) => e.type === 'lab').map((e) => [e.time, e.note, e.source]).sort());
    assert.deepEqual(labs, [['2023-11-08T08:00', '健康存摺：大安診所', 'nhi'], ['2024-05-15T08:00', '健康存摺：臺大醫院', 'nhi']]);
    // 個資（身分證、姓名、出生日期）不會存進 App
    assert.doesNotMatch(await p.evaluate(() => JSON.stringify(db)), /A123456789|0470315/);
    // 再匯入一次：只更新
    await p.setInputFiles('#nhi-file', file);
    await p.click('#btn-nhi-import');
    await p.waitForFunction(() => /新增 0 份、更新 2 份/.test($('#toast').textContent));
    assert.equal(await p.evaluate(() => mine('entries').filter((e) => e.type === 'lab').length), 2);
    // 匯入前自動留了還原點
    assert.ok((await p.evaluate(() => AutoBackup.list())).some((s) => s.reason === 'before-import'));
    assert.deepEqual(p.errors, []);
  },

  async '另一種結構（巢狀就醫紀錄、欄位名稱就是項目）與 XML 也能讀'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate((d) => parseHealthBank(JSON.stringify(d)), NESTED);
    assert.deepEqual(r.reports.map((x) => [x.date, x.place, x.values]), [
      ['2024-03-02', '馬偕紀念醫院', { CRE: 1.1, UA: 7.9 }],
      ['2023-09-20', '健康聯合診所', { SBP: 138, DBP: 88, TCHO: 205 }],
    ]);
    const x = await p.evaluate((s) => parseHealthBank(s), XML);
    assert.deepEqual(x.reports.map((r2) => [r2.date, r2.place, r2.values]), [['2021-01-05', '國泰醫院', { LDL: 160, WBC: 6.1 }]]);
    assert.deepEqual(p.errors, []);
  },

  async '出生日期、下載日期、最外層的日期不會被當成檢驗日期'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate(() => [
      parseHealthBank(JSON.stringify({ 姓名: '王', 出生日期: '0650101', 檢驗: [{ 項目: '總膽固醇', 結果: '212' }] })).count,
      parseHealthBank(JSON.stringify({ 下載日期: '1131201', 檢驗: [{ 項目: '總膽固醇', 結果: '212' }] })).count,
      parseHealthBank(JSON.stringify({ basic: { id: 'A123456789', d: '0650101', list: [{ 項目: '總膽固醇', 結果: '212' }] } })).count,
      // 最外層是陣列：每一筆的日期仍會傳給裡面的檢驗
      parseHealthBank(JSON.stringify([{ date: '1130102', labs: [{ 項目: '總膽固醇', 結果: '212' }] }])).reports.map((x) => x.date),
    ]);
    assert.deepEqual(r, [0, 0, 0, ['2024-01-02']]);
    assert.deepEqual(p.errors, []);
  },

  async '就醫與用藥的分辨：診斷名稱有劑型字、檢驗值有單位時不能當成藥'({ browser, base }) {
    const p = await newPage(browser, base);
    const d = await p.evaluate(() => addDays(dateKey(new Date()), -5));
    const roc = (x) => `${Number(x.slice(0, 4)) - 1911}${x.slice(5, 7)}${x.slice(8, 10)}`;
    const FILE = { r: [
      { 日期: roc(d), 院所: '馬偕紀念醫院', 診斷代碼: 'J690', 診斷: '吸入性肺炎' },
      { 日期: roc(d), 院所: '馬偕紀念醫院', 診斷代碼: 'T80.1', 診斷: '注射後血管併發症' },
      { 日期: roc(d), 院所: '大安診所', 項目: '尿微量白蛋白肌酸酐比值', 結果: '<30 mg/g' },
      { 日期: roc(d), 院所: '大安診所', 項目: 'Hb', 結果: '13.5 g/dL' },
      { 日期: roc(d), 院所: '大安診所', 藥品代碼: 'AC45678100', 藥名: 'Metformin' },
      { 日期: roc(d), 院所: '大安診所', 藥名: 'Ventolin 吸入劑', 用量: '1 支' },
      { 日期: roc(d), 院所: '大安診所', 藥品代碼: 'BC12345678', 藥名: 'Amlodipine 5 mg' },
      { 日期: roc(d), 院所: '大安診所', 藥品代碼: 'AB11111111', 藥名: '脈優錠', 診斷代碼: 'I10' },
    ] };
    const r = await p.evaluate((f) => { const x = parseHealthBank(JSON.stringify(f)); return { visits: x.visits.map((v) => [v.code, v.dx]), meds: x.meds.map((m) => [m.name, m.code]) }; }, FILE);
    assert.deepEqual(r.visits.sort(), [['J69.0', '吸入性肺炎'], ['T80.1', '注射後血管併發症']]);
    assert.deepEqual(r.meds.sort(), [['Amlodipine 5 mg', 'BC12345678'], ['Metformin', 'AC45678100'], ['Ventolin 吸入劑', ''], ['脈優錠', 'AB11111111']]);
    assert.deepEqual(p.errors, []);
  },

  async '就醫（ICD-10）與用藥（劑型）：匯入後列在門診報告，格式摘要不含任何值'({ browser, base }) {
    const p = await newPage(browser, base);
    const today = await p.evaluate(() => dateKey(new Date()));
    const roc = (d) => `${Number(d.slice(0, 4)) - 1911}${d.slice(5, 7)}${d.slice(8, 10)}`;
    const d1 = await p.evaluate(() => addDays(dateKey(new Date()), -10));
    const d2 = await p.evaluate(() => addDays(dateKey(new Date()), -40));
    const FILE = {
      myhealthbank: {
        bdata: { 'b1.1': 'A123456789', 'b1.2': '王大明', 'b1.3': '0470315' },
        r1: [
          { 'r1.1': '西醫門診', 'r1.2': '1', 'r1.3': '大安診所', 'r1.4': roc(d1), 'r1.5': 'E119', 'r1.6': '第二型糖尿病，無併發症', 'r1.7': '50',
            r1_1: [
              { 'r1_1.1': 'AC45678100', 'r1_1.2': 'Metformin 500mg 膜衣錠', 'r1_1.3': '28' },
              { 'r1_1.1': 'BC12345678', 'r1_1.2': '脈優錠 5 毫克', 'r1_1.3': '28' },
            ] },
          { 'r1.1': '西醫門診', 'r1.2': '2', 'r1.3': '臺大醫院', 'r1.4': roc(d2), 'r1.5': 'I10', 'r1.6': '本態性高血壓', 'r1.7': '420',
            r1_1: [{ 'r1_1.1': 'AC45678100', 'r1_1.2': 'Metformin 500mg 膜衣錠', 'r1_1.3': '28' }] },
        ],
      },
    };
    const r = await p.evaluate((d) => { const x = parseHealthBank(JSON.stringify(d)); delete x.root; return x; }, FILE);
    assert.equal(r.count, 0);
    assert.deepEqual(r.visits.map((v) => [v.date, v.place, v.code, v.dx, v.kind]), [
      [d1, '大安診所', 'E11.9', '第二型糖尿病，無併發症', '西醫門診'],
      [d2, '臺大醫院', 'I10', '本態性高血壓', '西醫門診'],
    ]);
    assert.deepEqual(r.meds.map((m) => [m.date, m.name, m.code, m.place]), [
      [d1, 'Metformin 500mg 膜衣錠', 'AC45678100', '大安診所'],
      [d1, '脈優錠 5 毫克', 'BC12345678', '大安診所'],
      [d2, 'Metformin 500mg 膜衣錠', 'AC45678100', '臺大醫院'],
    ]);

    const file = path.join(os.tmpdir(), `nhi-visits-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(FILE));
    await p.click('.tabbar [data-view=labs]');
    await p.setInputFiles('#nhi-file', file);
    await p.waitForSelector('#btn-nhi-import');
    assert.match(await text(p, '#sheet-title'), /找到 2 次就醫、3 筆用藥/);
    const shape = await text(p, '#nhi-shape');
    assert.match(shape, /myhealthbank\.r1\[\]\.r1\.5：ICD 代碼×2/);
    assert.match(shape, /身分證號格式×1/);
    assert.doesNotMatch(shape, /A123456789|王大明|E119|Metformin|大安診所/);
    await p.click('#btn-nhi-import');
    await p.waitForFunction(() => /就醫 2 次，用藥 3 筆/.test($('#toast').textContent));
    // 不會出現在歷史與圖表
    assert.equal(await p.evaluate(() => myEntries().length), 0);
    // 門診報告
    await p.evaluate(() => showView('visit'));
    const v = await text(p, '#v-body');
    assert.match(v, /健保就醫與用藥/);
    assert.match(v, /Metformin 500mg 膜衣錠.*2 次.*大安診所、臺大醫院/s);
    assert.match(v, /E11\.9 第二型糖尿病，無併發症/);
    // 再匯入一次不會重複
    await p.click('.tabbar [data-view=labs]');
    await p.setInputFiles('#nhi-file', file);
    await p.click('#btn-nhi-import');
    await p.waitForTimeout(200);
    assert.equal(await p.evaluate(() => mine('entries').filter((e) => e.type === 'nhi-med').length), 3);
    assert.deepEqual(p.errors, []);
  },

  async '極端的日期寫法：年月日、全形數字、不存在的日期、未來的日期'({ browser, base }) {
    const p = await newPage(browser, base);
    // 用陣列比較（物件裡像數字的鍵會被排到最前面，順序不可靠）
    const r = await p.evaluate(() => {
      const future = dateKey(new Date(Date.now() + 3 * 864e5)).replace(/-/g, '');
      return ['113年05月15日', '民國１１３年５月１５日', '2024年5月15日', '113/5/15', '0991231', '1130230', '20240231', '113/13/01',
        future, '1231', '', null, '2024-05-15T08:30:00', '99/2/29', '113/2/29'].map((v) => nhiDate(v));
    });
    assert.deepEqual(r, ['2024-05-15', '2024-05-15', '2024-05-15', '2024-05-15', '2010-12-31', null, null, null,
      null, null, null, null, '2024-05-15', null, '2024-02-29']);
    // 用年月日寫法的檔案也能匯入
    const x = await p.evaluate(() => parseHealthBank(JSON.stringify([{ 日期: '113年05月15日', 項目: '總膽固醇', 結果: '212' }])).reports);
    assert.deepEqual(x.map((y) => [y.date, y.values.TCHO]), [['2024-05-15', 212]]);
    assert.deepEqual(p.errors, []);
  },

  async '不是健康存摺的檔案時說明原因'({ browser, base }) {
    const p = await newPage(browser, base);
    const file = path.join(os.tmpdir(), `nhi-bad-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ hello: 'world', list: [1, 2, 3] }));
    await p.click('.tabbar [data-view=labs]');
    await p.setInputFiles('#nhi-file', file);
    await p.waitForFunction(() => $('#info-sheet').open);
    assert.match(await text(p, '#sheet-title'), /沒有找到檢驗、就醫或用藥紀錄/);
    // 格式摘要不含任何值
    assert.match(await text(p, '#nhi-shape'), /hello：英數 1–10 字×1/);
    assert.doesNotMatch(await text(p, '#nhi-shape'), /world/);
    fs.writeFileSync(file, 'not json');
    await p.evaluate(() => $('#info-sheet').close());
    await p.setInputFiles('#nhi-file', file);
    await p.waitForFunction(() => /不是健康存摺的 JSON 或 XML 檔案/.test($('#toast').textContent));
    assert.deepEqual(p.errors, []);
  },
};
