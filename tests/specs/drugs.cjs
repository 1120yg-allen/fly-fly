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

  async '極端的輸入：特殊符號、很長的字串、只有空白、全形英文'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate(async () => {
      const t0 = performance.now();
      const res = {
        regex: (await suggestDrugs('(.*[')).length,
        long: (await suggestDrugs('a'.repeat(5000))).length,
        spaces: (await suggestDrugs('    ')).length,
        one: (await suggestDrugs('a')).length,
        fullwidth: (await suggestDrugs('ＡＳＰＩＲＩＮ'.normalize('NFKC'))).length,
      };
      res.ms = performance.now() - t0;
      return res;
    });
    assert.deepEqual({ ...r, ms: 0 }, { regex: 0, long: 0, spaces: 0, one: 0, fullwidth: r.fullwidth, ms: 0 });
    assert.ok(r.fullwidth >= 5);
    assert.ok(r.ms < 3000, `${r.ms} ms`);
    assert.deepEqual(p.errors, []);
  },

  async '沒有藥品資料檔時仍有常見名稱'({ browser, base }) {
    const p = await newPage(browser, base, { blockSW: true });
    await p.route('**/drug-names.json', (r) => r.fulfill({ status: 404, body: '' }));
    const r = await p.evaluate(() => suggestDrugs('維生素'));
    assert.ok(r.length >= 1 && r.every((o) => o.label === '常見名稱'));
    assert.deepEqual(p.errors.filter((e) => !/404/.test(e)), []);
  },

  async '真的食藥署藥品資料：常用藥都找得到，搜尋夠快'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate(async () => {
      const t0 = performance.now();
      const res = {};
      for (const q of ['amlodipine', 'metformin', '普拿疼', 'Panadol', 'aspirin', '降血壓']) res[q] = (await suggestDrugs(q)).map((o) => o.value);
      const first = performance.now() - t0;
      const t1 = performance.now();
      for (let i = 0; i < 20; i++) await suggestDrugs('atorvastatin');
      return { res, first, each: (performance.now() - t1) / 20, n: (await loadDrugNames()).length };
    });
    assert.ok(r.n > 10000, `藥名數量 ${r.n}`);
    for (const q of ['amlodipine', 'metformin', '普拿疼', 'Panadol', 'aspirin']) assert.ok(r.res[q].length >= 5, `${q}：${r.res[q].length}`);
    assert.ok(r.res['普拿疼'].some((v) => v.includes('普拿疼')));
    assert.ok(r.each < 50, `每次搜尋 ${r.each.toFixed(1)} ms`);
    assert.deepEqual(p.errors, []);
  },
};
