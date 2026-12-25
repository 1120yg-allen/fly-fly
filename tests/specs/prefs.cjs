'use strict';
/* 第一次使用、大字模式、隱藏功能 */
const { assert, newPage } = require('../lib.cjs');

module.exports = {
  async '第一次使用會詢問要用的功能，隱藏的分頁不顯示'({ browser, base }) {
    const p = await newPage(browser, base, { onboarding: true });
    assert.equal(await p.textContent('#sheet-title'), '健康紀錄');
    await p.uncheck('#ob-labs');
    await p.uncheck('#ob-rehab');
    await p.check('#ob-large');
    await p.click('#btn-ob-done');
    assert.equal(await p.evaluate(() => $('#info-sheet').open), false);
    assert.ok(await p.isHidden('.tabbar [data-view=labs]'));
    assert.ok(await p.isHidden('.tabbar [data-view=rehab]'));
    assert.ok(await p.isVisible('.tabbar [data-view=meds]'));
    assert.equal(await p.evaluate(() => getComputedStyle(document.body).fontSize), '19px');
    // 重新開啟不會再詢問
    await p.reload();
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => $('#info-sheet').open), false);
    assert.ok(await p.isHidden('.tabbar [data-view=labs]'));
  },

  async '設定頁可以切換大字模式與功能'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('#btn-settings');
    await p.check('#st-large');
    assert.ok(await p.evaluate(() => document.documentElement.classList.contains('large-text')));
    await p.uncheck('#st-mod-meds');
    assert.ok(await p.isHidden('.tabbar [data-view=meds]'));
    await p.check('#st-mod-meds');
    assert.ok(await p.isVisible('.tabbar [data-view=meds]'));
  },

  async '已有資料的使用者不會看到歡迎畫面'({ browser, base }) {
    const p = await newPage(browser, base, { onboarding: true });
    await p.click('#btn-ob-done');
    await p.evaluate(() => { local.prefs = {}; persistLocal(); upsert('entries', { id: 'e', profileId: local.currentProfileId, type: 'heart', time: '2026-01-01T08:00', values: { bpm: 70 } }); });
    await p.evaluate(() => flushWrites());
    await p.reload();
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => $('#info-sheet').open), false);
  },

  async '收到復健計畫時自動打開復健功能'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => setPrefs({ modules: { ...prefs().modules, rehab: false } }));
    assert.ok(await p.isHidden('.tabbar [data-view=rehab]'));
    const link = await p.evaluate(async () => {
      upsert('exercises', { id: 'pl1', profileId: 'therapist-case', name: '橋式', sets: 1, reps: 5, perDay: 1, days: [0, 1, 2, 3, 4, 5, 6], active: true });
      upsert('profiles', { id: 'therapist-case', name: '個案' });
      return rehabPlanLink('therapist-case');
    });
    await p.evaluate((l) => handleRehabLink(l), link);
    await p.click('#btn-pi-import');
    assert.ok(await p.isVisible('.tabbar [data-view=rehab]'));
  },
};
