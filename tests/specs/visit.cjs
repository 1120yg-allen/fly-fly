'use strict';
/* 門診報告 */
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async '整理血壓、血糖、體重、用藥與檢驗'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      upsert('profiles', { ...currentProfile(), name: '爸爸', sex: 'M', birthYear: 1960, height: 170, auto: false });
      const today = dateKey(new Date());
      const recs = [];
      for (let i = 0; i < 10; i++) {
        const d = addDays(today, -i);
        recs.push({ id: `bpa${i}`, profileId: pid, type: 'bp', time: `${d}T07:00`, values: { sys: 140, dia: 90 } });
        recs.push({ id: `bpp${i}`, profileId: pid, type: 'bp', time: `${d}T21:00`, values: { sys: 120, dia: 76 } });
        recs.push({ id: `g${i}`, profileId: pid, type: 'glucose', time: `${d}T07:30`, values: { value: i < 3 ? 130 : 95, context: 'fasting' } });
      }
      recs.push({ id: 'w1', profileId: pid, type: 'weight', time: `${addDays(today, -9)}T07:00`, values: { weight: 80 } });
      recs.push({ id: 'w2', profileId: pid, type: 'weight', time: `${today}T07:00`, values: { weight: 78.5 } });
      recs.push({ id: 'lab', profileId: pid, type: 'lab', time: `${addDays(today, -20)}T08:00`, values: { GLU_AC: 130, HBA1C: 6.8, TCHO: 180 } });
      recs.push({ id: 'old', profileId: pid, type: 'bp', time: `${addDays(today, -60)}T07:00`, values: { sys: 200, dia: 100 } });
      upsertMany('entries', recs);
      upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', dose: '1 顆', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true });
    });
    await p.click('#btn-visit');
    assert.equal(await p.evaluate(() => currentView), 'visit');
    const body = await text(p, '#v-body');
    assert.match(body, /爸爸 的門診報告/);
    assert.match(body, /男 · \d+ 歲 · 身高 170 cm/);
    assert.match(body, /血壓平均 ?130\/83 mmHg（20 筆）/);
    assert.match(body, /早上／晚上 ?140\/90 ／ 120\/76/);
    assert.match(body, /≥ 130\/80 的次數 ?10\/20 次/);
    assert.match(body, /血糖（空腹） ?平均 106 mg\/dL（10 筆，3 筆偏高或偏低）/);
    assert.match(body, /體重 ?80 → 78\.5 kg（-1\.5） · BMI 27\.2/);
    assert.match(body, /降血壓藥/);
    assert.match(body, /最近一次檢驗/);
    assert.match(body, /HbA1c/);
    // 期間外的資料不算
    assert.doesNotMatch(body, /200\/100/);
    await p.selectOption('#v-range', '90');
    assert.match(await text(p, '#v-body'), /21 筆/);
    // 想問醫師的問題會保存
    await p.fill('#v-notes', '早上頭暈');
    await p.press('#v-notes', 'Tab');
    assert.equal(await p.evaluate(() => currentProfile().visitNotes), '早上頭暈');
    assert.deepEqual(p.errors, []);
  },

  async '沒有資料時也能開啟'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('#btn-visit');
    assert.match(await text(p, '#v-body'), /這段期間沒有紀錄/);
    assert.deepEqual(p.errors, []);
  },
};
