'use strict';
/* 基本功能：分頁、新增紀錄、服藥、備份與還原、資料保存 */
const fs = require('node:fs');
const { assert, newPage, text } = require('../lib.cjs');

module.exports = {
  async '所有分頁都能開啟'({ browser, base }) {
    const p = await newPage(browser, base);
    for (const v of ['home', 'add', 'meds', 'rehab', 'labs', 'advice', 'history']) {
      await p.click(`.tabbar [data-view=${v}]`);
      assert.equal(await p.evaluate(() => currentView), v);
    }
    await p.click('#btn-settings');
    assert.deepEqual(p.errors, []);
  },

  async '新增血壓與疼痛，總覽與歷史會顯示'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=add]');
    await p.click('#f-type-grid [data-type=bp]');
    assert.ok(await p.isVisible('#f-722-hint'), '新增血壓時要提示 722');
    await p.fill('#f-fields input >> nth=0', '132');
    await p.fill('#f-fields input >> nth=1', '85');
    await p.click('#entry-form button[type=submit]');
    await p.click('.tabbar [data-view=add]');
    await p.click('#f-type-grid [data-type=pain]');
    await p.fill('#f-fields input >> nth=0', '5');
    await p.fill('#f-fields input >> nth=1', '左肩');
    await p.click('#entry-form button[type=submit]');
    const summary = await text(p, '#summary');
    assert.match(summary, /132\/85/);
    assert.match(summary, /疼痛/);
    await p.click('.tabbar [data-view=history]');
    const hist = await text(p, '#history');
    assert.match(hist, /血壓 132\/85 mmHg/);
    assert.match(hist, /疼痛 5 分 · 左肩/);
    assert.deepEqual(p.errors, []);
  },

  async '總覽：沒有紀錄時顯示引導，快速記錄直接開啟該項目'({ browser, base }) {
    const p = await newPage(browser, base);
    assert.equal(await p.locator('#summary .stat').count(), 0);
    assert.ok(await p.isVisible('#summary-empty'));
    assert.ok(await p.isHidden('#home-today'), '沒有待辦時不顯示「今天要做的事」');
    assert.match(await text(p, '#hello-sub'), /今天的事都完成了/);
    await p.click('#quick-add [data-type=glucose]');
    assert.equal(await p.evaluate(() => currentView), 'add');
    assert.equal(await p.getAttribute('#f-type-grid [data-type=glucose]', 'aria-checked'), 'true');
    await p.fill('#f-fields input >> nth=0', '98');
    await p.click('#entry-form button[type=submit]');
    assert.equal(await p.locator('#summary .stat').count(), 1);
    assert.match(await text(p, '#summary'), /血糖 98 mg\/dL/);
    // 有藥要吃時，顯示待辦數量
    await p.evaluate(() => { upsert('meds', { id: 'm', profileId: local.currentProfileId, name: 'A', times: ['23:59'], days: [0, 1, 2, 3, 4, 5, 6], active: true }); renderView(); });
    assert.ok(await p.isVisible('#home-today'));
    assert.match(await text(p, '#hello-sub'), /今天還有 1 件事/);
  },

  async '檢驗分類可以展開，並能查看分類說明'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=labs]');
    await p.check('#lab-show-all');
    await p.click('.lab-cat >> nth=0 >> summary');
    await p.click('.lab-cat-info >> nth=0');
    assert.ok(await p.evaluate(() => $('#info-sheet').open));
    assert.ok((await p.textContent('#sheet-title')).length > 0);
    assert.deepEqual(p.errors, []);
  },

  async '新增藥物'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=meds]');
    await p.click('#btn-add-med');
    await p.fill('#m-name', '降血壓藥');
    await p.fill('#m-times input', '08:00');
    await p.click('#med-form button[type=submit]');
    assert.match(await text(p, '#med-list'), /降血壓藥 每天 08:00/);
  },

  async '備份檔包含所有資料，還原後完整、重新整理後仍在'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      upsert('entries', { id: 'e1', profileId: pid, type: 'weight', time: '2026-01-02T07:00', values: { weight: 70 }, note: '' });
      upsert('exercises', { id: 'ex1', profileId: pid, name: '橋式', sets: 3, reps: 10, perDay: 1, days: [0, 1, 2, 3, 4, 5, 6], startDate: dateKey(new Date()), active: true });
      upsert('rehab', { id: 'rs1', profileId: pid, kind: 'session', time: `${dateKey(new Date())}T12:00`, values: { kind: 'clinic', items: ['熱敷'] } });
      logExercise(getById('exercises', 'ex1'), dateKey(new Date()), 1);
    });
    await p.click('#btn-settings');
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btn-export-json')]);
    const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    for (const c of ['entries', 'exercises', 'exlogs', 'rehab']) assert.equal(backup[c].length, 1, c);
    await p.evaluate(async () => { db = emptyData(); ensureProfile(); persist(); await flushWrites(); });
    await p.evaluate((d) => importBackupData(d), backup);
    await p.evaluate(() => flushWrites());
    await p.reload();
    await p.waitForTimeout(500);
    assert.equal(await p.evaluate(() => [live('entries'), live('exercises'), live('exlogs'), live('rehab')].map((l) => l.length).join('/')), '1/1/1/1');
  },

  async '刪除成員會一併刪除他的復健資料'({ browser, base }) {
    const p = await newPage(browser, base);
    const left = await p.evaluate(() => {
      const pid = local.currentProfileId;
      upsert('exercises', { id: 'x', profileId: pid, name: 'a', days: [1] });
      upsert('rehab', { id: 'r', profileId: pid, kind: 'assess', time: '2026-01-01T12:00', values: { test: 'grip', value: 20 } });
      upsert('profiles', { id: 'p2', name: '爸爸' });
      removeProfile(pid);
      return live('exercises').length + live('rehab').length;
    });
    assert.equal(left, 0);
  },

  async '舊版備份（沒有復健資料）也能匯入'({ browser, base }) {
    const p = await newPage(browser, base);
    const n = await p.evaluate(() => importBackupData({ profiles: [{ id: 'old', name: '舊', updatedAt: 1 }], entries: [], meds: [], doses: [] }));
    assert.equal(n, 1);
    assert.deepEqual(p.errors, []);
  },
};
