'use strict';
/* 藥名建議：常見名稱＋食藥署藥品許可證資料（drug-names.json），中文品名、英文品名、主成分都能找 */
const { assert, newPage } = require('../lib.cjs');

const SAMPLE = { source: '測試資料', date: '2026-12-01', items: [
  ['脈優錠５毫克', 'Norvasc Tablets 5mg', 'Amlodipine besylate', '錠劑'],
  ['伏格列波糖錠', 'Voglibose Tablets', 'Voglibose', '錠劑'],
  ['二甲雙胍膜衣錠', 'Metformin HCl F.C. Tablets 500mg', 'Metformin hydrochloride', '膜衣錠'],
  ['利尿錠', 'Furosemide Tablets', 'Furosemide', '錠劑'],
] };

module.exports = {
  async '輸入藥名、英文或主成分都會出現建議；第一次輸入才下載資料'({ browser, base }) {
    const p = await newPage(browser, base, { blockSW: true }); // Service Worker 會先處理同網域的請求，模擬回應會攔不到
    let fetched = 0;
    await p.route('**/drug-names.json', (r) => { fetched++; r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(SAMPLE) }); });
    await p.click('.tabbar [data-view=meds]');
    await p.click('#btn-add-med');
    assert.equal(fetched, 0, '還沒打字前不下載');
    await p.fill('#m-name', 'amlo');
    await p.waitForFunction(() => [...$('#med-suggest').options].some((o) => o.value === '脈優錠５毫克'));
    const opt = await p.evaluate(() => [...$('#med-suggest').options].map((o) => [o.value, o.label]));
    assert.deepEqual(opt[0], ['Amlodipine（降血壓）', '常見名稱']); // 常見名稱排最前面
    assert.deepEqual(opt.find(([v]) => v === '脈優錠５毫克'), ['脈優錠５毫克', 'Norvasc Tablets 5mg・Amlodipine besylate・錠劑']);
    await p.fill('#m-name', 'metformin');
    await p.waitForFunction(() => [...$('#med-suggest').options].some((o) => o.value === '二甲雙胍膜衣錠'));
    await p.fill('#m-name', '利尿');
    await p.waitForFunction(() => [...$('#med-suggest').options].map((o) => o.value).includes('利尿錠'));
    assert.equal(fetched, 1, '只下載一次');
    assert.deepEqual(p.errors, []);
  },

  async '沒有藥品資料檔時仍有常見名稱'({ browser, base }) {
    const p = await newPage(browser, base, { blockSW: true });
    await p.route('**/drug-names.json', (r) => r.fulfill({ status: 404, body: '' }));
    const r = await p.evaluate(() => suggestDrugs('維生素'));
    assert.ok(r.length >= 1 && r.every((o) => o.label === '常見名稱'));
    assert.deepEqual(p.errors.filter((e) => !/404/.test(e)), []);
  },
};
