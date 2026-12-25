'use strict';
/* AI 摘要：用真正的 SDK（vendor/），把 api.anthropic.com 換成模擬回應，不會真的呼叫或計費 */
const { assert, newPage, text } = require('../lib.cjs');
const KEY = 'sk-ant-api03-test-0000000000000000000000000000';

function sse(chunks, stopReason = 'end_turn') {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } })
    + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    + chunks.map((t) => ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } })).join('')
    + ev('content_block_stop', { index: 0 })
    + ev('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 50 } })
    + ev('message_stop', {});
}

async function setup(browser, base, respond) {
  const p = await newPage(browser, base, { blockSW: true });
  p.requests = [];
  p.logs = [];
  p.on('console', (m) => p.logs.push(`${m.type()}: ${m.text()}`));
  p.on('requestfailed', (r) => p.logs.push(`requestfailed ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  // 等待失敗時附上 toast 與主控台，方便在 CI 看出原因
  const wait = p.waitForFunction.bind(p);
  p.waitForFunction = async (...a) => {
    try { return await wait(...a); } catch (e) {
      const toast = await p.evaluate(() => $('#toast').textContent).catch(() => '?');
      throw new Error(`${e.message.split('\n')[0]}｜toast=${toast}｜requests=${p.requests.map((r) => r.url).join(',')}｜logs=${p.logs.slice(-8).join(' / ')}`);
    }
  };
  await p.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    // WebKit 會把 CORS 預檢（OPTIONS）也交給 route；真正的 API 會回 CORS 標頭，模擬也要
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const fulfill = route.fulfill.bind(route);
    route.fulfill = (o) => fulfill({ ...o, headers: { ...cors, ...(o.headers || {}) } });
    p.requests.push({ url: req.url(), headers: await req.allHeaders(), body: JSON.parse(req.postData() || '{}') });
    await respond(route);
  });
  await p.evaluate(() => {
    const pid = local.currentProfileId;
    const today = dateKey(new Date());
    upsert('profiles', { ...currentProfile(), name: '王大明', sex: 'M', birthYear: 1958, auto: false, visitNotes: '早上頭暈' });
    const recs = [];
    for (let i = 0; i < 6; i++) recs.push({ id: 'b' + i, profileId: pid, type: 'bp', time: `${addDays(today, -i)}T07:00`, values: { sys: 136, dia: 86 } });
    upsertMany('entries', recs);
    upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', dose: '1 顆', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true });
  });
  return p;
}

async function enableAi(p) {
  await p.click('#btn-settings');
  await p.check('#st-ai-on');
  await p.fill('#st-ai-key', 'abc');
  await p.click('#btn-ai-key-save');
  assert.match(await p.textContent('#toast'), /金鑰格式不正確/);
  await p.fill('#st-ai-key', KEY);
  await p.click('#btn-ai-key-save');
  assert.match(await text(p, '#st-ai-status'), /已設定金鑰（…0000）/);
}

module.exports = {
  async '沒有開啟時，門診報告只顯示設定入口'({ browser, base }) {
    const p = await setup(browser, base, (r) => r.abort());
    await p.click('#btn-visit');
    assert.match(await text(p, '#v-ai'), /需要你自己的 Claude API 金鑰/);
    await p.click('#btn-ai-setup');
    assert.equal(await p.evaluate(() => currentView), 'settings');
  },

  async '確認內容後串流產生摘要；送出的資料不含姓名'({ browser, base }) {
    const p = await setup(browser, base, (route) => route.fulfill({
      status: 200, headers: { 'content-type': 'text/event-stream' },
      body: sse(['## 重點\n', '- 血壓平均 **136/86**，偏高\n', '## 可以問醫師的問題\n- 早上頭暈和血壓有關嗎？<script>x</script>']),
    }));
    await enableAi(p);
    await p.evaluate(() => showView('visit'));
    await p.click('#btn-ai-run');
    const preview = await p.textContent('.ai-preview');
    assert.match(preview, /血壓：平均 136\/86 mmHg/);
    assert.match(preview, /降血壓藥 1 顆/);
    assert.match(preview, /使用者想問醫師的問題：早上頭暈/);
    assert.doesNotMatch(preview, /王大明/);
    assert.equal(p.requests.length, 0, '確認前不能送出');
    await p.click('#btn-ai-send');
    await p.waitForFunction(() => local.aiLast && Object.keys(local.aiLast).length);
    const req = p.requests[0];
    assert.equal(req.body.model, 'claude-opus-5-5');
    assert.equal(req.body.stream, true);
    assert.equal(req.body.fallbacks, 'default');
    assert.equal(req.headers.authorization, `Bearer ${KEY}`); // SDK 1.x 以 Authorization 傳送金鑰
    assert.equal(req.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.match(req.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.doesNotMatch(JSON.stringify(req.body), /王大明/);
    const out = await p.innerHTML('#v-ai-out');
    assert.match(out, /<h4>重點<\/h4>/);
    assert.match(out, /<strong>136\/86<\/strong>/);
    assert.doesNotMatch(out, /<script>/, 'AI 回覆要經過跳脫');
    assert.match(await text(p, '#v-ai'), /AI 產生的內容可能有誤/);
    // 金鑰不在備份檔裡
    assert.doesNotMatch(await p.evaluate(() => backupPayload()), /sk-ant-/);
    assert.deepEqual(p.errors, []);
  },

  async '金鑰無效時顯示清楚的訊息'({ browser, base }) {
    const p = await setup(browser, base, (route) => route.fulfill({
      status: 401, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }),
    }));
    await enableAi(p);
    await p.evaluate(() => showView('visit'));
    await p.click('#btn-ai-run');
    await p.click('#btn-ai-send');
    await p.waitForFunction(() => /API 金鑰無效/.test($('#toast').textContent));
    assert.ok(await p.isEnabled('#btn-ai-run'));
  },

  async '額度不足與拒絕回應'({ browser, base }) {
    let mode = 'billing';
    const p = await setup(browser, base, (route) => (mode === 'billing'
      ? route.fulfill({ status: 402, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'credit' } }) })
      : route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: sse([], 'refusal') })));
    await enableAi(p);
    await p.evaluate(() => showView('visit'));
    await p.click('#btn-ai-run');
    await p.click('#btn-ai-send');
    await p.waitForFunction(() => /額度不足/.test($('#toast').textContent));
    mode = 'refusal';
    await p.click('#btn-ai-run');
    await p.click('#btn-ai-send');
    await p.waitForFunction(() => /AI 無法處理/.test($('#toast').textContent));
  },
};
