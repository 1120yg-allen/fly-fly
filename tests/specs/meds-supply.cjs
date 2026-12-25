'use strict';
/* 剩餘藥量與慢性處方箋 */
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async '剩餘藥量依服藥紀錄扣除，快吃完時提醒'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=meds]');
    await p.click('#btn-add-med');
    await p.fill('#m-name', '鈣片');
    await p.fill('#m-times input', '08:00');
    await p.click('#m-extra summary');
    await p.fill('#m-stock', '6');
    await p.fill('#m-per', '1');
    await p.click('#med-form button[type=submit]');
    assert.match(await text(p, '#med-list'), /剩 6 顆，約 6 天/);
    await p.evaluate(() => {
      const med = live('meds')[0];
      upsert('doses', { id: `${med.id}@${dateKey(new Date())}T08:00`, profileId: med.profileId, medId: med.id, date: dateKey(new Date()), time: '08:00', status: 'taken', at: Date.now() });
    });
    await p.click('.tabbar [data-view=home]');
    await p.click('.tabbar [data-view=meds]');
    assert.match(await text(p, '#med-list'), /剩 5 顆，約 5 天/);
    await p.click('.tabbar [data-view=home]');
    assert.match(await text(p, '#home-supply'), /鈣片：剩 5 顆，約 5 天，記得補藥/);
    // 編輯時沒改數字，不會重新起算
    await p.click('.tabbar [data-view=meds]');
    await p.click('#med-list [data-act=edit]');
    assert.equal(await p.inputValue('#m-stock'), '5');
    await p.click('#med-form button[type=submit]');
    assert.match(await text(p, '#med-list'), /剩 5 顆/);
    assert.deepEqual(p.errors, []);
  },

  async '慢性處方箋：可領藥期間、已領藥與補上藥量'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const today = dateKey(new Date());
      upsert('meds', { id: 'rx1', profileId: local.currentProfileId, name: '降血壓藥', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true,
        stock: 10, stockDate: today, perDose: 1, rx: { start: addDays(today, -20), days: 28, times: 3, picked: [] } });
      renderView();
    });
    const s = await p.evaluate(() => rxStatus(getById('meds', 'rx1')));
    // 第 2 次：前次藥量最後一天（第 27 天）前 10 天內
    assert.equal(s.open.n, 2);
    assert.equal(s.open.from, await p.evaluate(() => addDays(dateKey(new Date()), -2)));
    assert.equal(s.open.to, await p.evaluate(() => addDays(dateKey(new Date()), 7)));
    assert.match(await text(p, '#home-supply'), /慢箋第 2 次可以領藥了/);
    await p.click('.tabbar [data-view=meds]');
    await p.click('#med-list [data-act=picked]');
    const med = await p.evaluate(() => getById('meds', 'rx1'));
    assert.deepEqual(med.rx.picked, [2]);
    assert.equal(med.stock, 38);
    assert.match(await text(p, '#med-list'), /慢箋第 3 次：\d+\/\d+–\d+\/\d+ 可領/);
    await p.click('.tabbar [data-view=home]');
    assert.ok(await p.isHidden('#home-supply'));
  },

  async '需要時才吃的藥：不排提醒、記錄次數、超過上限或間隔太短時警告'({ browser, base }) {
    const p = await newPage(browser, base);
    let dialogs = 0;
    p.removeAllListeners('dialog');
    p.on('dialog', (d) => { dialogs++; d.message().includes('仍要記錄') ? d.dismiss() : d.accept(); });
    await p.click('.tabbar [data-view=meds]');
    await p.click('#btn-add-med');
    await p.fill('#m-name', 'Acetaminophen（普拿疼、止痛退燒）');
    assert.ok(await p.locator('#med-suggest option').count() > 20, '要有藥名建議');
    await p.check('#m-prn');
    assert.ok(await p.isHidden('#m-schedule'));
    await p.fill('#m-prn-max', '2');
    await p.fill('#m-prn-gap', '4');
    await p.click('#m-extra summary');
    await p.fill('#m-stock', '10');
    await p.click('#med-form button[type=submit]');
    const med = await p.evaluate(() => live('meds')[0]);
    assert.equal(med.prn, true);
    assert.deepEqual(med.times, []);
    assert.match(await text(p, '#med-list'), /需要時服用 · 一天最多 2 次、間隔 4 小時以上/);
    assert.equal(await p.evaluate(() => doseSlots(dateKey(new Date()), local.currentProfileId).length), 0, '不會出現在今日服藥');
    await p.click('#med-list [data-act=prn]');
    assert.match(await text(p, '#med-list'), /今天 1 次/);
    assert.match(await text(p, '#med-list'), /剩 9 顆/);
    // 間隔太短：跳出警告，按取消就不記錄
    await p.click('#med-list [data-act=prn]');
    assert.equal(dialogs, 1);
    assert.match(await text(p, '#med-list'), /今天 1 次 .*距離上次不到 4 小時/);
    // 模擬 5 小時前吃過兩次 → 已達上限
    await p.evaluate(() => {
      const m = live('meds')[0];
      for (const d of live('doses')) remove('doses', d.id);
      logPrnDose(m, new Date(Date.now() - 6 * 3600e3));
      logPrnDose(m, new Date(Date.now() - 5 * 3600e3));
      renderView();
    });
    if (await p.evaluate(() => new Date(Date.now() - 6 * 3600e3).toDateString() === new Date().toDateString())) {
      assert.match(await text(p, '#med-list'), /今日?天已達上限 2 次|今天已達上限 2 次/);
    }
    // 門診報告顯示次數
    await p.evaluate(() => showView('visit'));
    assert.match(await text(p, '#v-body'), /需要時服用（一天最多 2 次） ?\d+ 次/);
    assert.deepEqual(p.errors, []);
  },

  async '慢箋表單少填資料時提示'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=meds]');
    await p.click('#btn-add-med');
    await p.fill('#m-name', 'A');
    await p.fill('#m-times input', '08:00');
    await p.click('#m-extra summary');
    await p.selectOption('#m-rx-times', '3');
    await p.click('#med-form button[type=submit]');
    assert.match(await p.textContent('#toast'), /請填寫第一次領藥日與每次天數/);
    assert.equal(await p.evaluate(() => live('meds').length), 0);
  },
};
