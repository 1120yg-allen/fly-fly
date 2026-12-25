'use strict';
/* 從紀錄發現：只在資料足夠、差距明顯時顯示 */
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async '睡眠與血壓、運動與血糖、步數與睡眠的關聯'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      const today = dateKey(new Date());
      const recs = [];
      for (let i = 1; i <= 20; i++) {
        const d = addDays(today, -i);
        const short = i % 2 === 0;
        recs.push({ id: 'sl' + i, profileId: pid, type: 'sleep', time: `${d}T07:00`, values: { hours: short ? 5 : 7.5 } });
        recs.push({ id: 'bp' + i, profileId: pid, type: 'bp', time: `${d}T07:30`, values: { sys: short ? 140 : 126, dia: 82 } });
        if (i % 2 === 1) recs.push({ id: 'ex' + i, profileId: pid, type: 'exercise', time: `${d}T18:00`, values: { minutes: 30 } });
        // 空腹血糖記在運動的隔天：i 為奇數的日子有運動 → i-1 那天（隔天）較低
        recs.push({ id: 'g' + i, profileId: pid, type: 'glucose', time: `${d}T07:10`, values: { value: i % 2 === 0 ? 96 : 110, context: 'fasting' } });
      }
      upsertMany('entries', recs);
    });
    await p.click('.tabbar [data-view=advice]');
    assert.ok(await p.isVisible('#advice-insights'));
    const t = await text(p, '#insight-list');
    assert.match(t, /睡不到 6 小時的早上，收縮壓高 14 mmHg/);
    assert.match(t, /運動 20 分鐘以上的隔天，空腹血糖低 1[34] mg\/dL/);
    assert.deepEqual(p.errors, []);
  },

  async '資料不足時不顯示'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      const d = addDays(dateKey(new Date()), -1);
      upsert('entries', { id: 's', profileId: pid, type: 'sleep', time: `${d}T07:00`, values: { hours: 5 } });
      upsert('entries', { id: 'b', profileId: pid, type: 'bp', time: `${d}T07:30`, values: { sys: 150, dia: 90 } });
    });
    await p.click('.tabbar [data-view=advice]');
    assert.ok(await p.isHidden('#advice-insights'));
  },

  async '藥都有吃與居家運動做完的關聯'({ browser, base }) {
    const p = await newPage(browser, base);
    const items = await p.evaluate(() => {
      const pid = local.currentProfileId;
      const today = dateKey(new Date());
      const all = [0, 1, 2, 3, 4, 5, 6];
      upsert('meds', { id: 'm', profileId: pid, name: 'A', times: ['08:00'], days: all, active: true, startDate: addDays(today, -30) });
      upsert('exercises', { id: 'x', profileId: pid, name: '橋式', perDay: 1, days: all, startDate: addDays(today, -30), active: true });
      const recs = [], doses = [], logs = [];
      for (let i = 1; i <= 16; i++) {
        const d = addDays(today, -i);
        const good = i % 2 === 0;
        if (good) doses.push({ id: `m@${d}T08:00`, profileId: pid, medId: 'm', date: d, time: '08:00', status: 'taken', at: Date.now() });
        recs.push({ id: 'bp' + i, profileId: pid, type: 'bp', time: `${d}T20:00`, values: { sys: good ? 124 : 138, dia: 80 } });
        logs.push({ id: `x@${d}`, profileId: pid, exerciseId: 'x', date: d, count: good ? 1 : 0 });
        recs.push({ id: 'pn' + i, profileId: pid, type: 'pain', time: `${addDays(d, 1)}T09:00`, values: { score: good ? 3 : 6 } });
      }
      upsertMany('entries', recs); upsertMany('doses', doses); upsertMany('exlogs', logs);
      return healthInsights(pid).map((x) => x.title);
    });
    assert.ok(items.some((t) => /藥都有吃的日子，收縮壓低 14 mmHg/.test(t)), items.join('｜'));
    assert.ok(items.some((t) => /居家運動做完的隔天，疼痛少 3 分/.test(t)), items.join('｜'));
  },
};
