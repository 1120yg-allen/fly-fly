'use strict';
/* 照顧家人：漏藥、數值異常、多天沒紀錄時提醒照顧者 */
const { assert, newPage, text, clipboard } = require('../lib.cjs');

/** 建立「媽媽」：今天一早的藥沒吃、剛量到危急血壓 */
async function seedMom(p) {
  return p.evaluate(() => {
    const mom = { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() };
    upsert('profiles', mom);
    const now = new Date();
    const past = new Date(now.getTime() - 3 * 3600e3); // 3 小時前的時段
    const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    upsert('meds', { id: 'mm', profileId: 'mom', name: '降血壓藥', dose: '1 顆', times: [hhmm(past)], days: [0, 1, 2, 3, 4, 5, 6], active: true });
    const t = new Date(now.getTime() - 30 * 60e3);
    upsert('entries', { id: 'mbp', profileId: 'mom', type: 'bp', time: `${dateKey(t)}T${hhmm(t)}`, values: { sys: 186, dia: 112 } });
    upsert('entries', { id: 'mbp2', profileId: 'mom', type: 'bp', time: `${dateKey(t)}T${hhmm(t)}`, values: { sys: 128, dia: 80 } });
    return { dose: past.getDate() === now.getDate() };
  });
}

module.exports = {
  async '設定關心媽媽後，首頁顯示漏藥與危急血壓，可以傳訊息、知道了'({ browser, base }) {
    const p = await newPage(browser, base);
    const { dose } = await seedMom(p);
    await p.click('#btn-settings');
    assert.ok(await p.isVisible('#care-card'));
    await p.check('#care-watch input[value=mom]');
    assert.deepEqual(await p.evaluate(() => local.care.watch), ['mom']);
    await p.click('.tabbar [data-view=home]');
    const t = await text(p, '#home-care');
    assert.match(t, /媽媽：血壓 186\/112，已達危急範圍/);
    assert.match(t, /119/);
    assert.doesNotMatch(t, /128\/80/);
    if (dose) assert.match(t, /的降血壓藥還沒有記錄.*已經過了 3 小時/s);
    // 危急的排在前面
    assert.match(await p.textContent('#home-care .care-alert:first-of-type'), /186\/112/);

    await p.click('#home-care .care-alert:first-of-type [data-act=msg]');
    assert.match(await clipboard(p), /媽媽，看到你 \d\d:\d\d 的紀錄：血壓 186\/112/);

    await p.click('#home-care .care-alert:first-of-type [data-act=ok]');
    assert.doesNotMatch(await text(p, '#home-care'), /186\/112/);
    // 記錄已服用後，漏藥提醒消失
    // 3 小時前的時段在午夜後會落在昨天：昨天和今天的都記錄
    await p.evaluate(() => { for (const d of [addDays(dateKey(new Date()), -1), dateKey(new Date())]) for (const s of doseSlots(d, 'mom')) logDose(s, 'taken'); renderHomeCare(); });
    assert.ok(await p.isHidden('#home-care'));
    assert.deepEqual(p.errors, []);
  },

  async '「查看紀錄」切換到家人；被照顧的人自己的手機不會收到'({ browser, base }) {
    const p = await newPage(browser, base);
    const { dose } = await seedMom(p);
    if (!dose) return; // 剛過午夜時跳過
    await p.evaluate(() => { local.care = { watch: ['mom'] }; renderHomeCare(); });
    await p.click('#home-care [data-act=open] >> nth=-1');
    assert.equal(await p.evaluate(() => local.currentProfileId), 'mom');
    assert.equal(await p.evaluate(() => currentView), 'meds');
    // 沒有設定關心任何人時不判斷
    await p.evaluate(() => { local.care = { watch: [] }; });
    assert.deepEqual(await p.evaluate(() => careAlerts()), []);
    assert.deepEqual(p.errors, []);
  },

  async '多天沒有紀錄、復健紅旗；每個提醒只通知一次（App 版用系統通知）'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => {
      upsert('profiles', { id: 'dad', name: '爸爸', avatar: '👴', updatedAt: Date.now() });
      upsert('entries', { id: 'd1', profileId: 'dad', type: 'weight', time: `${addDays(dateKey(new Date()), -5)}T07:00`, values: { kg: 70 } });
      db.entries.find((e) => e.id === 'd1').updatedAt = Date.now() - 5 * 864e5;
      upsert('profiles', { id: 'kid', name: '小明', avatar: '👦', updatedAt: Date.now() });
      upsert('rehab', { id: 'rf', profileId: 'kid', kind: 'flags', time: `${dateKey(new Date())}T08:00`, values: { type: 'red', yes: ['stroke'] } });
      local.care = { watch: ['dad', 'kid'], idleDays: 3 };
    });
    const alerts = await p.evaluate(() => careAlerts().map((a) => `${a.name}|${a.level}|${a.title}`));
    assert.deepEqual(alerts, ['小明|red|復健自我檢查出現需要立即就醫的警訊', '爸爸|yellow|已經 5 天沒有任何紀錄']);
    const n1 = await p.evaluate(() => checkCareAlerts().length);
    assert.equal(n1, 2);
    await p.waitForFunction(() => window.__pending.filter((n) => n.extra?.care).length === 2);
    const titles = await p.evaluate(() => window.__pending.filter((n) => n.extra?.care).map((n) => n.title));
    assert.ok(titles.some((t) => /🚩 小明：/.test(t)));
    // 第二次檢查不會重複通知
    assert.equal(await p.evaluate(() => checkCareAlerts().length), 0);
    // 重新排程服藥提醒時，照顧通知不會被取消
    await p.evaluate(() => scheduleNativeReminders(0));
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__pending.filter((n) => n.extra?.care).length), 2);
    assert.deepEqual(p.errors, []);
  },

  async '藥物新增之前的時段不算漏吃；網頁通知點下去會開啟那位家人'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate(async () => {
      upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() });
      const past = new Date(Date.now() - 3 * 3600e3);
      const hhmm = `${String(past.getHours()).padStart(2, '0')}:${String(past.getMinutes()).padStart(2, '0')}`;
      // 剛剛才新增、時間是 3 小時前的藥
      upsert('meds', { id: 'mnew', profileId: 'mom', name: '新藥', times: [hhmm], days: [0, 1, 2, 3, 4, 5, 6], active: true, createdAt: new Date().toISOString() });
      local.care = { watch: ['mom'] };
      const missed = careAlerts().filter((a) => a.key.startsWith('dose:')).length;
      // 網頁通知：記錄 showNotification 的內容
      let opts = null;
      Object.defineProperty(window, 'Notification', { configurable: true, value: Object.assign(function () {}, { permission: 'granted' }) });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => ({ showNotification: (t, o) => { opts = o; } }) } });
      upsert('entries', { id: 'mbp', profileId: 'mom', type: 'bp', time: toLocalInput(new Date(Date.now() - 60e3)), values: { sys: 190, dia: 118 } });
      await notifyCare(careAlerts()[0]);
      return { missed, data: opts?.data };
    });
    assert.equal(r.missed, 0);
    assert.deepEqual(r.data, { view: 'home', profileId: 'mom' });
    // App 關閉時點通知：用 ?pid= 開啟，切換到那位家人
    await p.evaluate(() => flushWrites());
    await p.goto(`${base}?pid=mom#home`);
    await p.waitForFunction(() => typeof currentView !== 'undefined' && document.querySelector('.view.active'));
    assert.equal(await p.evaluate(() => local.currentProfileId), 'mom');
    assert.doesNotMatch(await p.evaluate(() => location.search), /pid/);
    assert.deepEqual(p.errors, []);
  },

  async '只有一位成員時不顯示照顧設定'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.click('#btn-settings');
    assert.ok(await p.isHidden('#care-card'));
    assert.ok(await p.isHidden('#home-care'));
  },
};
