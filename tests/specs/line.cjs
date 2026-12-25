'use strict';
/* 在 LINE 內建瀏覽器中使用 */
const fs = require('node:fs');
const { assert, newPage, text, clipboard } = require('../lib.cjs');
const LINE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.1.0 LIFF';

module.exports = {
  async 'LINE 裡的提示、匯出與大型備份'({ browser, base }) {
    const p = await newPage(browser, base, { ua: LINE_UA });
    assert.equal(await p.evaluate(() => Line.inClient), true);
    await p.evaluate(() => {
      upsert('entries', { id: 'e1', profileId: local.currentProfileId, type: 'weight', time: '2026-11-10T07:00', values: { weight: 70.5 }, note: '中文備註' });
      upsert('meds', { id: 'm1', profileId: local.currentProfileId, name: '降血壓藥', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true });
    });
    await p.click('.tabbar [data-view=meds]');
    assert.match(await text(p, '#notify-text'), /LINE 裡無法跳出通知/);
    await p.click('#btn-settings');
    assert.ok(await p.isVisible('#line-note'));
    assert.ok(await p.isHidden('.gdrive'));
    await p.click('#btn-share-app');
    assert.match(await clipboard(p), /健康紀錄：/);
    // 小備份：交給外部瀏覽器下載
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btn-share-backup')]);
    const saved = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    assert.equal(saved.entries[0].note, '中文備註');
    assert.equal(await p.evaluate(() => location.hash), '');
    // 大備份：複製文字，再貼上還原
    await p.goto(base);
    await p.waitForTimeout(500);
    await p.evaluate(() => {
      const r = [];
      for (let i = 0; i < 1500; i++) r.push({ id: 'big' + i, profileId: local.currentProfileId, type: 'steps', time: `2026-01-01T${String(i % 24).padStart(2, '0')}:00`, values: { steps: 1000 + i } });
      upsertMany('entries', r);
    });
    await p.click('#btn-settings');
    await p.click('#btn-share-backup');
    await p.waitForTimeout(300);
    const clip = await clipboard(p);
    assert.ok(clip.length > 100000);
    await p.evaluate(async () => { db.entries = []; persist(); await flushWrites(); });
    await p.click('#paste-restore summary');
    await p.fill('#paste-restore-text', clip);
    await p.click('#btn-paste-restore');
    assert.equal(await p.evaluate(() => live('entries').length), 1501);
    assert.deepEqual(p.errors, []);
  },

  async '一般瀏覽器不顯示 LINE 專用區塊'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('#btn-settings');
    assert.ok(await p.isHidden('#line-note'));
    assert.ok(await p.isHidden('#paste-restore'));
  },
};
