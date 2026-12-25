'use strict';
/* 意見回饋：附上版本、裝置與錯誤紀錄（不含健康資料），經由分享、表單或 GitHub 送出 */
const { assert, newPage, text, clipboard } = require('../lib.cjs');

module.exports = {
  async '記錄錯誤、回饋內容不含健康資料或姓名、可以分享或到 GitHub'({ browser, base }) {
    const p = await newPage(browser, base);
    await p.evaluate(() => {
      upsert('profiles', { ...currentProfile(), name: '王大明', auto: false });
      upsert('entries', { id: 'b1', profileId: local.currentProfileId, type: 'bp', time: `${dateKey(new Date())}T07:00`, values: { sys: 187, dia: 111 } });
      // 製造一個錯誤（在事件處理裡丟出，不會讓測試失敗）
      setTimeout(() => { throw new Error('測試用的錯誤'); }, 0);
      Promise.reject(Object.assign(new Error('使用者取消分享'), { name: 'AbortError' }));
    });
    await p.waitForTimeout(200);
    const errs = await p.evaluate(() => Feedback.read());
    assert.equal(errs.length, 1, '取消分享不算錯誤');
    assert.match(errs[0].msg, /測試用的錯誤/);
    p.errors.length = 0;

    await p.click('#btn-settings');
    assert.match(await text(p, '#app-version'), /^版本 \d+\.\d+\.\d+$/);
    await p.click('#btn-feedback');
    await p.waitForSelector('#fb-text');
    await p.click('#fb-kinds [data-kind=idea]');
    await p.fill('#fb-text', '希望可以加上體脂率的趨勢圖');
    await p.click('#btn-fb-share');
    const sent = await clipboard(p);
    assert.match(sent, /【健康紀錄 意見回饋】建議\n希望可以加上體脂率的趨勢圖/);
    assert.match(sent, /App 版本：\d+\.\d+\.\d+（瀏覽器）/);
    assert.match(sent, /測試用的錯誤/);
    assert.doesNotMatch(sent, /王大明|187|111/);

    // 不附上裝置資訊時只有內容
    await p.uncheck('#fb-diag');
    await p.click('#btn-fb-share');
    assert.doesNotMatch(await clipboard(p), /App 版本|測試用的錯誤/);

    // GitHub：開新分頁，標題與內容帶入網址（測試時攔下，不真的連到 GitHub）
    await p.context().route('https://github.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));
    const [gh] = await Promise.all([p.context().waitForEvent('page'), p.click('#btn-fb-github')]);
    const url = decodeURIComponent(gh.url());
    assert.match(url, /github\.com\/1120yg-allen\/fly-fly\/issues\/new\?title=希望可以加上體脂率的趨勢圖&body=/);
    await gh.close();
    assert.deepEqual(p.errors, []);
  },

  async 'GitHub 回報網址太長時截斷並提示貼上完整內容'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = await p.evaluate(() => {
      const long = githubIssueUrl('標題', `開頭${'很長的中文內容'.repeat(300)}`);
      const short = githubIssueUrl('標題', '短短的回饋');
      return { longLen: long.url.length, longCut: long.cut, longBody: new URL(long.url).searchParams.get('body'), shortCut: short.cut, shortBody: new URL(short.url).searchParams.get('body') };
    });
    assert.ok(r.longLen <= 7000, `網址 ${r.longLen} 字元`);
    assert.equal(r.longCut, true);
    assert.match(r.longBody, /^開頭很長的中文內容/);
    assert.match(r.longBody, /內容太長已截斷/);
    assert.equal(r.shortCut, false);
    assert.equal(r.shortBody, '短短的回饋');
    assert.deepEqual(p.errors, []);
  },

  async '離線快取使用 version.js 的版本號'({ browser, base }) {
    const p = await newPage(browser, base);
    const v = await p.evaluate(() => self.APP_VERSION);
    const sw = await (await p.request.get(`${base}sw.js`)).text();
    assert.match(sw, /importScripts\('version\.js'\)/);
    assert.match(v, /^\d+\.\d+\.\d+$/);
    // 試用指南頁面存在
    const beta = await p.request.get(`${base}beta.html`);
    assert.equal(beta.status(), 200);
    assert.match(await beta.text(), /試用清單/);
  },
};
