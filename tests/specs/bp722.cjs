'use strict';
/* 722 居家量血壓 */
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async '開始量測、記錄兩次、總覽與提醒'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=add]');
    await p.click('#f-type-grid [data-type=bp]');
    await p.click('#btn-f-722');
    assert.equal(await p.evaluate(() => currentView), 'bp722');
    await p.click('#btn-b7-start');
    assert.match(await text(p, '#b7-body'), /第 1 天/);
    await p.click('#btn-b7-add');
    await p.selectOption('#b7-slot', 'am');
    for (const [id, v] of [['sys1', 128], ['dia1', 82], ['pul1', 70], ['sys2', 124], ['dia2', 80]]) await p.fill(`#b7-${id}`, String(v));
    await p.click('#b7-form button[type=submit]');
    const st = await p.evaluate(() => { const s = bp722State(currentProfile()); return { grid: s.grid[0], res: s.result }; });
    assert.deepEqual(st.grid, { am: 2, pm: 0 });
    assert.equal(st.res.sys, 126);
    assert.equal(st.res.dia, 81);
    assert.match(await text(p, '#b7-body'), /目前平均：126\/81 mmHg/);
    // 兩筆血壓紀錄出現在歷史
    assert.equal(await p.evaluate(() => live('entries').filter((e) => e.type === 'bp' && e.bp722).length), 2);
    await p.click('#view-bp722 [data-back=home]');
    assert.match(await text(p, '#home-bp722'), /722 量血壓：第 1\/7 天/);
    // 提醒：還沒量的時段
    const items = await p.evaluate(() => bp722ReminderItems(14).map((i) => i.key));
    assert.ok(items.length >= 12 && items.length <= 13, `提醒數量 ${items.length}`);
    assert.deepEqual(p.errors, []);
  },

  async '舒張壓高於收縮壓時擋下'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => { upsert('profiles', { ...currentProfile(), bp722: { start: dateKey(new Date()) } }); showView('bp722'); });
    await p.click('#btn-b7-add');
    for (const [id, v] of [['sys1', 80], ['dia1', 90], ['sys2', 120], ['dia2', 80]]) await p.fill(`#b7-${id}`, String(v));
    await p.click('#b7-form button[type=submit]');
    assert.match(await p.textContent('#toast'), /舒張壓應低於收縮壓/);
    assert.equal(await p.evaluate(() => live('entries').length), 0);
  },

  async '完成 7 天後依 130/80 判讀並保留歷史'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      const start = addDays(dateKey(new Date()), -8);
      upsert('profiles', { ...currentProfile(), bp722: { start } });
      const recs = [];
      for (let i = 0; i < 7; i++) for (const slot of ['am', 'pm']) for (const n of [0, 1]) {
        recs.push({ id: `b${i}${slot}${n}`, profileId: pid, type: 'bp', time: `${addDays(start, i)}T${slot === 'am' ? '07' : '21'}:0${n}`,
          values: { sys: 134 + n, dia: 84 }, bp722: { start, slot } });
      }
      upsertMany('entries', recs);
      showView('bp722');
    });
    const body = await text(p, '#b7-body');
    assert.match(body, /7 天量測已結束/);
    assert.match(body, /結果：135\/84 mmHg/);
    assert.match(body, /已達 130\/80 以上/);
    await p.click('#view-bp722 [data-back=home]');
    assert.match(await text(p, '#home-bp722'), /722 量血壓結果：135\/84/);
    await p.evaluate(() => showView('bp722'));
    await p.click('#btn-b7-end');
    assert.equal(await p.evaluate(() => currentProfile().bp722), null);
    await p.evaluate(() => showView('bp722'));
    assert.match(await text(p, '#b7-body'), /過去的結果.*135\/84 mmHg/);
    assert.deepEqual(p.errors, []);
  },
};
