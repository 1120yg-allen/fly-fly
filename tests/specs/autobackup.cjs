'use strict';
/* 自動還原點：每天一份、匯入與清除前各一份，可以找回誤刪的資料 */
const { assert, newPage, text } = require('../lib.cjs');

async function seed(p) {
  await p.evaluate(() => {
    const pid = local.currentProfileId;
    const today = dateKey(new Date());
    const recs = [];
    for (let i = 0; i < 5; i++) recs.push({ id: 'w' + i, profileId: pid, type: 'weight', time: `${addDays(today, -i)}T07:00`, values: { kg: 70 + i } });
    upsertMany('entries', recs);
    upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', dose: '1 顆', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true });
  });
}

module.exports = {
  async '每天自動保留一份，誤刪後可以找回，之後新增的紀錄不受影響'({ browser, base }) {
    const p = await newPage(browser, base);
    await seed(p);
    const snap = await p.evaluate(() => AutoBackup.maybeAuto());
    assert.ok(snap && snap.reason === 'auto' && snap.records === 5 && snap.meds === 1);
    // 同一天不會再建立第二份
    assert.equal(await p.evaluate(() => AutoBackup.maybeAuto()), null);

    await p.evaluate(() => {
      remove('entries', 'w0');
      upsert('entries', { ...getById('entries', 'w1'), values: { kg: 99 } });
      upsert('entries', { id: 'new1', profileId: local.currentProfileId, type: 'weight', time: `${dateKey(new Date())}T20:00`, values: { kg: 68 } });
    });
    await p.click('#btn-settings');
    await p.locator('#snap-section').scrollIntoViewIfNeeded();
    await p.waitForFunction(() => /每日自動.*5 筆紀錄 · 1 種藥/s.test($('#snap-list').textContent));
    await p.click('#snap-list [data-act=restore]');
    await p.waitForFunction(() => /已找回 2 筆資料/.test($('#toast').textContent));
    const state = await p.evaluate(() => ({
      w0: getById('entries', 'w0')?.values.kg, w1: getById('entries', 'w1')?.values.kg, n: !!getById('entries', 'new1'),
    }));
    assert.deepEqual(state, { w0: 70, w1: 71, n: true });
    // 找回前先保留了一份目前的資料（清單是非同步重新整理的，等它更新）
    await p.waitForFunction(() => /還原前/.test($('#snap-list').textContent));
    assert.deepEqual(p.errors, []);
  },

  async '清除全部資料前自動保留一份，可以完整找回'({ browser, base }) {
    const p = await newPage(browser, base);
    await seed(p);
    await p.click('#btn-settings');
    await p.click('#btn-clear');
    await p.waitForFunction(() => /清除前的資料保留在「自動還原點」/.test($('#toast').textContent));
    assert.equal(await p.evaluate(() => live('entries').length), 0);
    await p.waitForFunction(() => /清除全部前/.test($('#snap-list').textContent));
    await p.locator('#snap-list li', { hasText: '清除全部前' }).locator('[data-act=restore]').click();
    await p.waitForFunction(() => /已找回/.test($('#toast').textContent));
    assert.equal(await p.evaluate(() => live('entries').length), 5);
    assert.equal(await p.evaluate(() => live('meds').length), 1);
    assert.deepEqual(p.errors, []);
  },

  async '關閉自動還原點、調整備份提醒天數'({ browser, base }) {
    const p = await newPage(browser, base);
    await seed(p);
    await p.click('#btn-settings');
    await p.uncheck('#st-autobackup');
    assert.equal(await p.evaluate(() => AutoBackup.maybeAuto()), null);
    // 從沒備份、已使用超過 14 天 → 首頁提醒；選「不要提醒」後就不顯示
    await p.evaluate(() => { db.entries.forEach((e) => { e.updatedAt = Date.now() - 20 * 864e5; }); for (let i = 0; i < 20; i++) upsert('entries', { id: 'x' + i, profileId: local.currentProfileId, type: 'water', time: `${dateKey(new Date())}T10:00`, values: { ml: 200 } }); db.entries.forEach((e) => { e.updatedAt = Date.now() - 20 * 864e5; }); });
    assert.equal(await p.evaluate(() => needsBackupReminder()), true);
    await p.selectOption('#st-remind-days', '0');
    assert.equal(await p.evaluate(() => needsBackupReminder()), false);
    assert.equal(await p.evaluate(() => local.backupRemindDays), 0);
    assert.deepEqual(p.errors, []);
  },

  async 'iPhone App：自動備份檔寫到「檔案」App 看得到的資料夾，只留最新 7 份'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'ios' });
    await seed(p);
    await p.evaluate(() => {
      window.__files ||= {};
      for (let i = 1; i <= 8; i++) window.__files[`DOCUMENTS/自動備份/health-backup-2020-01-0${i}.json`] = '{}';
    });
    const snap = await p.evaluate(() => AutoBackup.maybeAuto());
    assert.ok(snap);
    const files = await p.evaluate(() => Object.keys(window.__files).filter((k) => k.includes('health-backup')).sort());
    assert.equal(files.length, 7);
    assert.ok(files.every((f) => f.startsWith('DOCUMENTS/自動備份/')));
    const today = await p.evaluate(() => `DOCUMENTS/自動備份/health-backup-${localDay(new Date())}.json`);
    assert.ok(files.includes(today), '今天的備份檔要保留');
    const saved = await p.evaluate((k) => JSON.parse(window.__files[k]), today);
    assert.equal(saved.app, 'health-tracker');
    assert.equal(saved.entries.length, 5);
    await p.click('#btn-settings');
    assert.match(await text(p, '#snap-note'), /「檔案」App/);
    assert.deepEqual(p.errors, []);
  },
};
