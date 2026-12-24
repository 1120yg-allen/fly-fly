'use strict';
/* 治療師：個案總覽（完成率、疼痛變化、紅旗、運動感受、太久沒回報），依需要注意的程度排序 */
const fs = require('fs');
const { assert, newPage, text, clipboard } = require('../lib.cjs');

async function seedCases(p) {
  await p.evaluate(() => {
    local.therapist = { on: true, name: '王治療師' };
    const today = dateKey(new Date());
    const all = [0, 1, 2, 3, 4, 5, 6];
    const mk = (id, name, extra = {}) => upsert('profiles', { id, name, avatar: '🙂', ...DEFAULT_PROFILE, rehab: { caseId: id.toUpperCase(), ...extra }, updatedAt: Date.now() });
    // 陳先生：紅旗（需立即就醫）+ 本週幾乎沒做
    mk('chen', '陳先生');
    upsert('exercises', { id: 'cx', profileId: 'chen', name: '橋式', sets: 2, reps: 10, perDay: 1, days: all, active: true, startDate: addDays(today, -20) });
    upsertMany('exlogs', [1, 2].map((i) => ({ id: `cx@${addDays(today, -i)}`, profileId: 'chen', exerciseId: 'cx', date: addDays(today, -i), count: 1, at: Date.now() })));
    upsert('rehab', { id: 'cf', profileId: 'chen', kind: 'flags', time: `${addDays(today, -1)}T09:00`, values: { type: 'red', yes: ['bladder'] } });
    // 林小姐：每天都做，疼痛下降，3 天後回診
    mk('lin', '林小姐', { nextVisit: addDays(today, 3) });
    upsert('exercises', { id: 'lx', profileId: 'lin', name: '靠牆蹲', sets: 3, reps: 10, perDay: 1, days: all, active: true, startDate: addDays(today, -20) });
    const logs = [], pains = [];
    for (let i = 0; i < 14; i++) {
      logs.push({ id: `lx@${addDays(today, -i)}`, profileId: 'lin', exerciseId: 'lx', date: addDays(today, -i), count: 1, at: Date.now() });
      pains.push({ id: `lp${i}`, profileId: 'lin', type: 'pain', time: `${addDays(today, -i)}T08:00`, values: { score: i < 7 ? 2 : 4 } });
    }
    upsertMany('exlogs', logs);
    // 黃太太：疼痛上升、運動太難
    mk('huang', '黃太太');
    upsert('exercises', { id: 'hx', profileId: 'huang', name: '弓箭步', sets: 2, reps: 8, perDay: 1, days: all, active: true, startDate: addDays(today, -20) });
    const hlogs = [];
    for (let i = 0; i < 14; i++) {
      hlogs.push({ id: `hx@${addDays(today, -i)}`, profileId: 'huang', exerciseId: 'hx', date: addDays(today, -i), count: 1, at: Date.now(), ...(i < 3 ? { fb: [{ p: 6, d: 'hard', at: Date.now() }] } : {}) });
      pains.push({ id: `hp${i}`, profileId: 'huang', type: 'pain', time: `${addDays(today, -i)}T08:00`, values: { score: i < 7 ? 6 : 3 } });
    }
    upsertMany('exlogs', hlogs);
    upsertMany('entries', pains);
    // 不是復健個案的成員不列出
    upsert('profiles', { id: 'kid', name: '小明', avatar: '👦', updatedAt: Date.now() });
  });
}

module.exports = {
  async '依需要注意的程度排序，顯示完成率、疼痛變化與原因'({ browser, base }) {
    const p = await newPage(browser, base);
    await seedCases(p);
    await p.click('.tabbar [data-view=rehab]');
    await p.click('#btn-rh-caseload');
    assert.equal(await p.evaluate(() => currentView), 'rh-caseload');
    assert.match(await text(p, '#cl-summary'), /3 位個案 · 需要注意 2 位 · 本週平均完成率 \d+%/);
    const names = await p.$$eval('#cl-list .case-name', (els) => els.map((e) => e.textContent.trim()));
    assert.deepEqual(names.map((n) => n.replace(/\s+\S+$/, '').replace(/^\S+\s/, '')), ['陳先生', '黃太太', '林小姐']);
    const rows = await p.$$eval('#cl-list > li', (els) => els.map((e) => e.innerText));
    assert.match(rows[0], /紅旗：請立即就醫/);
    assert.match(rows[0], /本週完成率 29%/);
    assert.match(rows[1], /疼痛上升：3 → 6 分/);
    assert.match(rows[1], /運動太難或會痛：弓箭步/);
    assert.match(rows[2], /100%/);
    assert.match(rows[2], /3 天後回診/);
    assert.doesNotMatch(await text(p, '#cl-list'), /小明/);
    assert.deepEqual(p.errors, []);
  },

  async '請個案回報、打開個案、匯出 CSV'({ browser, base }) {
    const p = await newPage(browser, base);
    await seedCases(p);
    await p.evaluate(() => showView('rh-caseload'));
    await p.click('#cl-list > li:first-child [data-act=ask]');
    assert.match(await clipboard(p), /陳先生 您好，我是王治療師。.*「回報給治療師」/);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#btn-cl-csv')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert.match(csv, /"陳先生","CHEN","29%"/);
    assert.match(csv, /紅旗：請立即就醫/);
    // 個案名稱以 = 開頭時不會被 Excel 當成公式
    await p.evaluate(() => { upsert('profiles', { ...getById('profiles', 'lin'), name: '=HYPERLINK("http://x","點我")' }); renderCaseload(); });
    const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#btn-cl-csv')]);
    assert.match(fs.readFileSync(await dl2.path(), 'utf8'), /"'=HYPERLINK\(""http:\/\/x"",""點我""\)"/);
    await p.evaluate(() => { upsert('profiles', { ...getById('profiles', 'lin'), name: '林小姐' }); renderCaseload(); });
    await p.click('#cl-list > li:nth-child(3) [data-act=open]');
    assert.equal(await p.evaluate(() => [currentView, local.currentProfileId].join()), 'rehab,lin');
    assert.deepEqual(p.errors, []);
  },

  async '沒有個案時顯示說明；一般模式看不到入口'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('.tabbar [data-view=rehab]');
    assert.ok(await p.isHidden('#btn-rh-caseload'));
    await p.evaluate(() => { local.therapist = { on: true }; showView('rh-caseload'); });
    assert.ok(await p.isVisible('#cl-empty'));
    assert.ok(await p.isDisabled('#btn-cl-csv'));
  },
};
