'use strict';
/* 手機 App（模擬 Capacitor）：系統通知排程、分享、Apple 健康 */
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async 'Android 沒有「鬧鐘與提醒」權限時：改排不精準的提醒、不跳到設定頁，使用者按按鈕才開啟'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => { window.__exact = 'denied'; });
    await p.evaluate(() => {
      upsert('meds', { id: 'm1', profileId: local.currentProfileId, name: '降血壓藥', dose: '1 顆', times: ['08:00', '20:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true });
      scheduleNativeReminders(0);
    });
    await p.waitForFunction(() => window.__pending.length > 0);
    assert.ok(await p.evaluate(() => window.__pending.every((n) => n.isExactNotification === false)));
    assert.equal(await p.evaluate(() => window.__exactOpened || 0), 0, '不能自動跳到設定頁');
    await p.click('.tabbar [data-view=meds]');
    await p.waitForSelector('#btn-exact:not(.hidden)');
    assert.match(await text(p, '#notify-text'), /可能會晚幾分鐘/);
    await p.click('#btn-exact');
    await p.waitForFunction(() => window.__exactOpened === 1 && window.__pending.length && window.__pending.every((n) => n.isExactNotification === true));
    await p.waitForSelector('#btn-exact.hidden', { state: 'attached' });
    assert.match(await text(p, '#notify-text'), /已開啟系統通知/);
    assert.deepEqual(p.errors, []);
  },

  async 'Android：服藥、居家運動、722、慢箋與回診都排進系統通知'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      const today = dateKey(new Date());
      const all = [0, 1, 2, 3, 4, 5, 6];
      upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', times: ['08:00', '20:00'], days: all, active: true,
        rx: { start: addDays(today, -15), days: 28, times: 2, picked: [] } });
      upsert('exercises', { id: 'exA', profileId: pid, name: '直膝抬腿', sets: 2, reps: 10, perDay: 2, days: all, startDate: today, active: true });
      updateRehabMeta(pid, { nextVisit: addDays(today, 3) });
      upsert('profiles', { ...currentProfile(), bp722: { start: today } });
    });
    await p.waitForTimeout(2500);
    const titles = await p.evaluate(() => window.__pending.map((n) => n.title));
    for (const kw of ['該吃藥了', '居家運動', '明天要回診', '722 量血壓', '慢箋可以領藥']) {
      assert.ok(titles.some((t) => t.includes(kw)), `缺少「${kw}」的通知`);
    }
    assert.ok(titles.length <= 120);
    // 分享回報用系統分享選單，連結用公開網址
    await p.click('.tabbar [data-view=rehab]');
    await p.click('#btn-rh-send-report');
    await p.waitForTimeout(400);
    assert.match(await p.evaluate(() => window.__shared?.text || ''), /https:\/\/1120yg-allen\.github\.io\/fly-fly\/health-tracker\/#r=/);
    assert.deepEqual(p.errors, []);
  },

  async 'iOS：通知最多 60 個，每月回顧一定保留'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'ios' });
    await p.evaluate(() => upsert('meds', { id: 'm1', profileId: local.currentProfileId, name: 'A', times: ['06:00', '09:00', '12:00', '15:00', '18:00', '22:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true }));
    await p.waitForTimeout(2500);
    const pend = await p.evaluate(() => window.__pending.map((n) => n.extra.view || 'dose'));
    assert.equal(pend.length, 60);
    assert.equal(pend.filter((x) => x === 'advice').length, 1);
  },

  async 'Android：從 Health Connect 讀取，需要時引導安裝'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => {
      const D = (s) => new Date(s).getTime();
      window.__hk = {
        steps: [[D('2026-10-15T00:00:00+08:00'), 8800]], exercise: [[D('2026-10-15T00:00:00+08:00'), 35]],
        bp: [[D('2026-10-15T07:30:00+08:00'), 131, 84]], glucose: [[D('2026-10-15T07:00:00+08:00'), 102]],
        sleep: [{ start: D('2026-10-14T23:00:00+08:00'), end: D('2026-10-15T06:00:00+08:00'), source: 'com.sec.android.app.shealth' }], errors: [],
      };
    });
    await p.click('#btn-settings');
    assert.equal((await p.textContent('#btn-hk')).trim(), '從 Health Connect 讀取');
    assert.match(await p.textContent('#hk-note'), /Health Connect/);
    await p.selectOption('#hi-range', '0');
    await p.click('#btn-hk');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__hcAuth), 1);
    assert.match(await text(p, '#hi-preview'), /Health Connect/);
    await p.click('#btn-hi-apply');
    await p.waitForTimeout(300);
    const recs = await p.evaluate(() => live('entries').map((e) => `${e.type}:${e.source}:${e.id.split('-')[2]}`).sort());
    assert.deepEqual(recs, ['bp:hc:hc', 'exercise:hc:hc', 'glucose:hc:hc', 'sleep:hc:hc', 'steps:hc:hc']);
    assert.match(await p.evaluate(() => live('entries').find((e) => e.type === 'exercise').values.kind), /Health Connect/);
    // 沒有安裝 Health Connect：按鈕改為引導安裝
    await p.addInitScript(() => { window.__hcStatus = 'update'; });
    await p.reload();
    await p.waitForTimeout(500);
    await p.click('#btn-settings');
    assert.equal((await p.textContent('#btn-hk')).trim(), '安裝 Health Connect');
    await p.click('#btn-hk');
    assert.equal(await p.evaluate(() => window.__hcStore), true);
    assert.deepEqual(p.errors, []);
  },

  async 'iOS：從 Apple 健康讀取'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'ios' });
    await p.evaluate(() => {
      const D = (s) => new Date(s).getTime();
      window.__hk = {
        steps: [[D('2026-10-15T00:00:00+08:00'), 10450.6]], heart: [[D('2026-10-15T00:00:00+08:00'), 61.4]],
        weight: [[D('2026-10-15T21:00:00+08:00'), 70.8]], bp: [[D('2026-10-15T08:00:00+08:00'), 128, 82]],
        sleep: [{ start: D('2026-10-14T23:30:00+08:00'), end: D('2026-10-15T06:30:00+08:00'), source: 'Watch' }], errors: [],
      };
    });
    await p.click('#btn-settings');
    assert.ok(await p.isVisible('#btn-hk'));
    await p.selectOption('#hi-range', '0');
    await p.click('#btn-hk');
    await p.waitForTimeout(300);
    assert.match(await text(p, '#hi-preview'), /Apple 健康/);
    await p.click('#btn-hi-apply');
    await p.waitForTimeout(300);
    const types = await p.evaluate(() => live('entries').map((e) => e.type).sort().join(','));
    assert.equal(types, 'bp,heart,sleep,steps,weight');
    assert.deepEqual(p.errors, []);
  },
};
