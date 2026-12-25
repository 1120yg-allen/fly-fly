'use strict';
/* 復健：治療師傳計畫 → 個案記錄 → 回報 → 治療師加入個案紀錄 */
const { assert, newPage, text, clipboard } = require('../lib.cjs');

async function therapistWithPlan(browser, base) {
  const T = await newPage(browser, base);
  await T.evaluate(() => { const pr = currentProfile(); upsert('profiles', { ...pr, name: '個案 A', auto: false }); });
  await T.click('#btn-settings');
  await T.check('#st-therapist');
  await T.fill('#st-therapist-name', '王治療師');
  await T.press('#st-therapist-name', 'Tab');
  await T.click('.tabbar [data-view=rehab]');
  assert.ok(await T.isVisible('#rh-therapist'));
  await T.click('#btn-rh-plan2');
  const addEx = async (name, sets, reps, hold, per, note) => {
    await T.click('#btn-rp-add');
    await T.fill('#rp-ex-name', name);
    await T.fill('#rp-sets', String(sets));
    await T.fill('#rp-reps', String(reps));
    if (hold) await T.fill('#rp-hold', String(hold));
    await T.selectOption('#rp-per', String(per));
    if (note) await T.fill('#rp-note', note);
    await T.click('#rp-form button[type=submit]');
  };
  await addEx('橋式', 3, 10, 5, 2, '臀部夾緊，腰不要拱');
  await addEx('蚌殼式', 2, 15, 0, 1, '');
  await T.fill('#rp-next', await T.evaluate(() => addDays(dateKey(new Date()), 5)));
  await T.fill('#rp-msg', '這週在不痛的範圍內做');
  await T.click('#rp-settings button[type=submit]');
  await T.click('#view-rh-plan [data-back=rehab]');
  await T.click('#btn-rh-send-plan');
  await T.waitForTimeout(300);
  const msg = await clipboard(T);
  assert.match(msg, /王治療師給 個案 A 的居家運動計畫（2 項）/);
  return { T, planLink: msg.match(/https?:\S+/)[0] };
}

module.exports = {
  async '治療師與個案之間的計畫與回報'({ browser, base }) {
    const { T, planLink } = await therapistWithPlan(browser, base);
    assert.ok(planLink.length < 4000);

    const P = await newPage(browser, base);
    await P.evaluate(() => { const pr = currentProfile(); upsert('profiles', { ...pr, name: '小安', sex: 'F', birthYear: 1950, auto: false }); });
    await P.goto(planLink);
    await P.waitForTimeout(600);
    assert.equal(await P.textContent('#sheet-title'), '居家運動計畫（2 項）');
    assert.equal(await P.evaluate(() => location.hash), '', '讀取後要從網址列移除');
    await P.click('#btn-pi-import');
    assert.equal(await P.evaluate(() => currentView), 'rehab');
    assert.match(await text(P, '#rh-today'), /橋式.*蚌殼式/);
    assert.match(await text(P, '#rh-plan-info'), /王治療師.*「這週在不痛的範圍內做」/);
    assert.match(await text(P, '#rh-safety'), /建議先做一次安全檢查/);

    // 打卡（用「✓ 完成」）
    await P.click('#rh-today li:nth-child(1) button:has-text("✓ 完成")');
    await P.click('#rh-today li:nth-child(2) button:has-text("✓ 完成")');
    assert.match(await text(P, '#rh-today'), /1\/2 橋式.*1\/1 蚌殼式/);

    // 模擬過去 13 天的紀錄
    await P.evaluate(() => {
      const pid = local.currentProfileId;
      const today = dateKey(new Date());
      const exs = activeExercises(pid);
      upsertMany('exercises', exs.map((x) => ({ ...x, startDate: addDays(today, -20) })));
      const logs = [], pains = [];
      for (let i = 1; i <= 13; i++) {
        const d = addDays(today, -i);
        exs.forEach((x, j) => { const c = (i + j) % 3 === 0 ? 0 : x.perDay - (i % 2); if (c > 0) logs.push({ id: `${x.id}@${d}`, profileId: pid, exerciseId: x.id, date: d, count: c }); });
        pains.push({ id: 'pp' + i, profileId: pid, type: 'pain', time: `${d}T08:30`, values: { score: Math.min(10, 3 + Math.round(i / 2)), site: i % 2 ? '下背' : '右臀', context: 'move' } });
      }
      upsertMany('exlogs', logs);
      upsertMany('entries', pains);
      for (const [i, v] of [[12, 22], [5, 18], [0, 16]]) upsert('rehab', { id: 'as' + i, profileId: pid, kind: 'assess', time: `${addDays(today, -i)}T12:00`, values: { test: 'grip', side: 'R', value: v, label: '' } });
    });
    await P.click('.tabbar [data-view=home]');
    await P.click('.tabbar [data-view=rehab]');
    assert.match(await text(P, '#rh-week'), /近 7 天完成率 \d+%/);

    // 疼痛 8 分 → 建議安全檢查
    await P.click('#rh-pain-scale button:nth-child(9)');
    await P.click('#rh-pain-regions .chip:has-text("下背")');
    await P.click('#rh-pain-regions .chip:has-text("膝")');
    await P.click('#rh-pain-sides .chip:has-text("右")');
    await P.selectOption('#rh-pain-context', 'night');
    await P.click('#rh-pain-form button[type=submit]');
    assert.equal(await P.evaluate(() => JSON.stringify(painEntries(local.currentProfileId).pop().values)), '{"score":8,"site":"下背、右膝","context":"night"}');
    assert.match(await text(P, '#rh-safety'), /疼痛很強烈/);

    // 評估：握力有判讀與變化、MMT
    assert.match(await text(P, '#rh-assess-list'), /握力（右） 16 kg握力偏低.*-6 kg/);
    await P.click('#btn-rh-add-assess');
    await P.selectOption('#ra-test', 'mmt');
    await P.fill('#ra-label', '股四頭肌');
    await P.selectOption('#ra-side', 'R');
    await P.fill('#ra-value', '4');
    await P.click('#rh-assess-form button[type=submit]');
    assert.match(await text(P, '#rh-assess-list'), /徒手肌力測試（MMT）：股四頭肌（右） 4 級/);

    // 紅旗：夜間痛 → 盡快就醫
    await P.click('#rh-flags [data-check=red]');
    assert.equal(await P.locator('#rc-form input').count(), 18);
    await P.check('#rc-form input[value=night]');
    await P.click('#rc-form button[type=submit]');
    assert.match(await text(P, '#rc-result'), /請盡快就醫/);
    await P.click('#rc-result [data-back=rehab]');
    // 黃旗：勾選情緒項目 → 1925
    await P.click('#rh-flags [data-check=yellow]');
    for (const k of ['fear', 'down', 'sleep']) await P.check(`#rc-form input[value=${k}]`);
    await P.click('#rc-form button[type=submit]');
    assert.match(await text(P, '#rc-result'), /黃旗：3 項/);
    assert.ok(await P.locator('#rc-result a[href="tel:1925"]').count() > 0);
    await P.click('#rc-result [data-back=rehab]');
    assert.match(await text(P, '#rh-safety'), /請盡快就醫/);

    // 治療紀錄
    await P.click('#btn-rh-add-session');
    await P.click('#rs-items .chip:has-text("徒手治療")');
    await P.selectOption('#rs-before', '6');
    await P.selectOption('#rs-after', '3');
    await P.fill('#rs-note', '回家多做橋式');
    await P.click('#rh-session-form button[type=submit]');
    assert.match(await text(P, '#rh-session-list'), /門診治療 徒手治療 今天 · 疼痛 6 → 3 · 回家多做橋式/);

    // 預覽報告
    await P.click('#btn-rh-preview');
    const report = await text(P, '#rr-body');
    assert.match(report, /小安 的復健報告/);
    assert.match(report, /紅旗：請盡快就醫/);
    assert.match(report, /完成率 \d+%/);
    assert.match(report, /開始記錄的 7 天平均 [\d.]+ → 最後 7 天平均/);
    await P.click('#view-rh-report [data-back=rehab]');

    // 回報
    await P.click('#btn-rh-send-report');
    await P.waitForTimeout(400);
    const repLink = (await clipboard(P)).match(/https?:\S+/)[0];
    assert.ok(repLink.length < 4000);

    // 提醒與行事曆
    assert.ok(await P.evaluate(() => rehabReminderItems(7).some((i) => i.title.includes('居家運動'))));
    assert.match(await P.evaluate(() => buildRehabICS(currentProfile())), /RRULE:FREQ=DAILY[\s\S]*復健回診/);

    // 同一台裝置打開自己的回報：不能匯入
    await P.goto(repLink);
    await P.waitForTimeout(500);
    assert.match(await text(P, '#rr-import'), /自己產生的報告/);

    // 治療師加入個案紀錄；重複加入不會重複
    await T.goto(repLink);
    await T.waitForTimeout(600);
    assert.equal(await T.evaluate(() => currentView), 'rh-report');
    assert.match(await T.evaluate(() => $('#rr-target').selectedOptions[0].textContent), /個案 A/);
    await T.click('#btn-rr-import');
    const counts = () => T.evaluate(() => {
      const pid = local.currentProfileId;
      return JSON.stringify([live('profiles').length, painEntries(pid).length, live('exlogs').filter((l) => l.profileId === pid).length,
        rehabRecords(pid, 'assess').length, rehabRecords(pid, 'session').length, rehabRecords(pid, 'flags').length]);
    });
    const c1 = await counts();
    assert.equal(JSON.parse(c1)[0], 1);
    assert.equal(JSON.parse(c1)[1], 14);
    await T.goto(repLink);
    await T.waitForTimeout(500);
    await T.click('#btn-rr-import');
    assert.equal(await counts(), c1);
    assert.match(await text(T, '#rh-week'), /近 7 天完成率/);

    // 一般使用者打開回報
    const Q = await newPage(browser, base);
    await Q.goto(repLink);
    await Q.waitForTimeout(500);
    assert.match(await text(Q, '#rr-import'), /這份報告是給治療師看的/);

    for (const pg of [T, P, Q]) assert.deepEqual(pg.errors, []);
  },

  async '壞掉的連結會顯示錯誤訊息'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => handleRehabLink(location.origin + '/#r=zAAAA'));
    await p.waitForTimeout(200);
    assert.match(await p.textContent('#toast'), /連結不完整/);
  },

  async '跟著做：計次、組間休息、停留倒數與感受回報'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      const pid = local.currentProfileId;
      const all = [0, 1, 2, 3, 4, 5, 6];
      upsert('exercises', { id: 'exA', profileId: pid, name: '坐姿伸膝', sets: 2, reps: 2, holdSec: 0, perDay: 1, days: all, startDate: dateKey(new Date()), active: true });
      upsert('exercises', { id: 'exB', profileId: pid, name: '橋式', sets: 1, reps: 1, holdSec: 1, perDay: 1, days: all, startDate: dateKey(new Date()), active: true });
    });
    await p.click('.tabbar [data-view=rehab]');
    // 不停留：每下手動按
    await p.click('#rh-today li:has-text("坐姿伸膝") button:has-text("跟著做")');
    await p.click('.ex-btns [data-a=start]');
    await p.click('.ex-btns [data-a=rep]');
    await p.click('.ex-btns [data-a=rep]');
    assert.match(await p.textContent('.ex-label'), /休息一下/);
    await p.click('.ex-btns [data-a=skiprest]');
    assert.match(await p.textContent('.ex-label'), /第 2\/2 組/);
    await p.click('.ex-btns [data-a=rep]');
    await p.click('.ex-btns [data-a=rep]');
    assert.match(await p.textContent('.ex-label'), /完成了/);
    await p.click('.ex-pain [data-p="3"]');
    await p.click('.ex-diff [data-d=ok]');
    await p.click('.ex-btns [data-a=save]');
    const log = await p.evaluate(() => getById('exlogs', `exA@${dateKey(new Date())}`));
    assert.equal(log.count, 1);
    assert.equal(log.fb[0].p, 3);
    assert.equal(log.fb[0].d, 'ok');
    assert.match(await text(p, '#rh-today'), /上次感受：疼痛 3 分 · 剛好/);
    // 停留 1 秒：自動倒數後完成
    await p.click('#rh-today li:has-text("橋式") button:has-text("跟著做")');
    await p.click('.ex-btns [data-a=start]');
    await p.waitForSelector('.ex-btns [data-a=save]', { timeout: 6000 });
    await p.click('.ex-btns [data-a=save]');
    assert.equal(await p.evaluate(() => getById('exlogs', `exB@${dateKey(new Date())}`).count), 1);
    // 報告顯示感受
    const rep = await p.evaluate(() => readReport(buildReport(local.currentProfileId)));
    assert.deepEqual(rep.exercises.find((x) => x.id === 'exA').fb, { pain: 3, d: [0, 1, 0] });
    await p.click('#btn-rh-preview');
    assert.match(await text(p, '#rr-body'), /運動時疼痛平均 3 分 · 難度：剛好 1/);
    assert.deepEqual(p.errors, []);
  },
};
