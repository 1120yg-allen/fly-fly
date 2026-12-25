'use strict';
/* 照顧家人的即時通知：網頁推播加密（RFC 8291）、同步伺服器的 VAPID 轉送，以及從設定到送出的完整流程 */
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const ece = require('http_ece');
const { assert, newPage, text } = require('../lib.cjs');

const SERVER = path.resolve(__dirname, '..', '..', 'health-sync-server', 'server.js');
const WEB = path.resolve(__dirname, '..', '..', 'health-tracker');

/** 模擬推播服務：記錄收到的每一個請求；respond(url, 第幾次) 可以指定 { status, delay } */
async function mockPushService(respond = () => ({})) {
  const got = [];
  const count = {};
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      count[req.url] = (count[req.url] || 0) + 1;
      const { status = 201, delay = 0 } = respond(req.url, count[req.url]);
      got.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      setTimeout(() => { res.writeHead(status); res.end(); }, delay);
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { got, port: srv.address().port, close: () => srv.close() };
}

/** 啟動同步伺服器（暫存資料夾，允許轉送到本機的模擬推播服務） */
async function startServer(pushPort, staticDir = '', env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-'));
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, STATIC_DIR: staticDir, PUSH_ALLOW_HOSTS: `127.0.0.1:${pushPort}`, PUSH_TICK_MS: '200', ...env },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* 還在啟動 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, dataDir, stop: () => proc.kill() };
}

const waitFor = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error('等待逾時');
};

function receiver() {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ua, auth, sub: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
}
const decrypt = (r, body) => JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: r.ua, authSecret: r.auth }).toString('utf8'));

/** 驗證 VAPID 簽章（RFC 8292） */
function verifyVapid(header, publicKey, aud) {
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  assert.ok(m, header);
  assert.equal(m[4], publicKey);
  const raw = Buffer.from(publicKey, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')), 'VAPID 簽章錯誤');
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, aud);
  assert.ok(claims.exp > Date.now() / 1000);
}

module.exports = {
  async '推播內容加密可以被標準實作（http_ece）解開'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = receiver();
    const payload = { title: '💊 媽媽：08:00 的降血壓藥還沒有記錄', body: '測試', data: { view: 'home' } };
    const body = await p.evaluate(([sub, pl]) => CarePush.encrypt(sub, pl), [r.sub, payload]);
    assert.deepEqual(decrypt(r, Buffer.from(body, 'base64url')), payload);
    assert.deepEqual(p.errors, []);
  },

  async '同步伺服器：VAPID 簽章、預定與立即送出、不重複、只轉送到推播服務'() {
    const push = await mockPushService();
    const srv = await startServer(push.port);
    try {
      const id = 'a'.repeat(64), token = 'b'.repeat(64);
      const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      assert.equal((await fetch(`${srv.base}/api/vault/${id}`, { method: 'PUT', headers: { ...auth, 'If-Match': '0' }, body: JSON.stringify({ iv: 'x', ct: 'y' }) })).status, 201);
      const { publicKey } = await (await fetch(`${srv.base}/api/push/key`)).json();
      assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
      const endpoint = `http://127.0.0.1:${push.port}/push/abc`;
      const job = (jid, at) => ({ id: jid, endpoint, at, body: Buffer.from('hello').toString('base64url') });

      // 未來的不會送，到期的會送
      let res = await (await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs: [job('j1', Date.now() - 1000), job('j2', Date.now() + 3600e3)] }) })).json();
      assert.equal(res.scheduled, 2);
      const sent = await waitFor(() => push.got[0]);
      assert.equal(sent.url, '/push/abc');
      assert.equal(sent.headers['content-encoding'], 'aes128gcm');
      assert.equal(sent.headers.urgency, 'high');
      assert.equal(sent.body.toString(), 'hello');
      verifyVapid(sent.headers.authorization, publicKey, `http://127.0.0.1:${push.port}`);
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(push.got.length, 1, '未來的通知不能先送');
      // 已送過的不會再送
      res = await (await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs: [job('j1', Date.now() - 1000)] }) })).json();
      assert.equal(res.scheduled, 0);
      // 立即送出，同一個 id 只送一次
      res = await (await fetch(`${srv.base}/api/push/${id}/now`, { method: 'POST', headers: auth, body: JSON.stringify({ jobs: [job('n1')] }) })).json();
      assert.deepEqual(res.results, { n1: 201 });
      res = await (await fetch(`${srv.base}/api/push/${id}/now`, { method: 'POST', headers: auth, body: JSON.stringify({ jobs: [job('n1')] }) })).json();
      assert.deepEqual(res.results, { n1: 'duplicate' });
      // 權杖錯誤、推播服務以外的網址都拒絕
      assert.equal((await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: { ...auth, Authorization: `Bearer ${'c'.repeat(64)}` }, body: '{"jobs":[]}' })).status, 401);
      // 推播服務以外的網址那一筆略過（不讓一筆壞資料擋掉其他通知），並回報略過幾筆
      res = await (await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs: [{ ...job('x'), endpoint: 'https://evil.example.com/hook' }, { ...job('y'), endpoint: 'http://169.254.169.254/latest' }, job('ok1', Date.now() + 3600e3)] }) })).json();
      assert.deepEqual(res, { scheduled: 1, dropped: 2 });
      assert.equal((await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: '{"jobs":"x"}' })).status, 400);
      // 刪除同步帳號時，預定的通知一起刪除
      assert.equal((await fetch(`${srv.base}/api/vault/${id}`, { method: 'DELETE', headers: auth })).status, 204);
      assert.ok(!fs.existsSync(path.join(srv.dataDir, `${id}.push.json`)));
    } finally {
      srv.stop();
      push.close();
    }
  },

  async '同步伺服器：送不出去會重試、訂閱失效就停止、送出中收到新清單不會被蓋掉、不重複送出'() {
    const push = await mockPushService((url, n) => (url.startsWith('/flaky') && n === 1 ? { status: 500 } : url === '/gone' ? { status: 410 } : url === '/slow' ? { delay: 1500 } : {}));
    const srv = await startServer(push.port, '', { PUSH_RETRY_MS: '300' });
    try {
      const id = 'd'.repeat(64), token = 'e'.repeat(64);
      const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      await fetch(`${srv.base}/api/vault/${id}`, { method: 'PUT', headers: { ...auth, 'If-Match': '0' }, body: JSON.stringify({ iv: 'x', ct: 'y' }) });
      const ep = (p) => `http://127.0.0.1:${push.port}${p}`;
      const job = (jid, p, at = Date.now() - 1000) => ({ id: jid, endpoint: ep(p), at, body: 'aGk' });
      const put = async (jobs) => (await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs }) })).json();
      const file = () => JSON.parse(fs.readFileSync(path.join(srv.dataDir, `${id}.push.json`), 'utf8'));
      const hits = (p) => push.got.filter((g) => g.url === p).length;

      // 推播服務暫時錯誤（500）：留著重試，第二次成功後才算送出
      await put([job('f1', '/flaky')]);
      await waitFor(() => hits('/flaky') >= 2);
      await waitFor(() => file().sent.f1 && !file().jobs.length);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(hits('/flaky'), 2, '成功之後不能再送');

      // 訂閱失效（410）：這個位址的其他通知也不再排，之後同步上來的也略過
      await put([job('g1', '/gone'), job('g2', '/gone', Date.now() + 3600e3)]);
      await waitFor(() => hits('/gone') === 1 && file().gone[ep('/gone')]);
      assert.deepEqual(file().jobs, []);
      assert.equal((await put([job('g3', '/gone', Date.now() + 3600e3)])).scheduled, 0);

      // 送出要 1.5 秒：期間每 0.2 秒的排程不能重複送；期間收到的新清單不能被舊資料蓋掉
      await put([job('s1', '/slow'), job('old', '/ok', Date.now() + 3600e3)]);
      await waitFor(() => hits('/slow') === 1);
      assert.equal((await put([job('new', '/ok', Date.now() + 3600e3)])).scheduled, 1);
      await waitFor(() => file().sent.s1, 5000);
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(hits('/slow'), 1, '同一則不能送兩次');
      assert.deepEqual(file().jobs.map((j) => j.id), ['new']);

      // 立即送出遇到暫時錯誤：交給排程重試
      push.got.length = 0;
      const now = await (await fetch(`${srv.base}/api/push/${id}/now`, { method: 'POST', headers: auth, body: JSON.stringify({ jobs: [{ ...job('n1', '/flaky2') }] }) })).json();
      assert.deepEqual(now.results, { n1: 500 });
      await waitFor(() => hits('/flaky2') === 2 && file().sent.n1);
      const again = await (await fetch(`${srv.base}/api/push/${id}/now`, { method: 'POST', headers: auth, body: JSON.stringify({ jobs: [{ ...job('n1', '/flaky2') }] }) })).json();
      assert.deepEqual(again.results, { n1: 'duplicate' });
    } finally {
      srv.stop();
      push.close();
    }
  },

  async '同步伺服器：在反向代理後面（TRUST_PROXY）依真正來源計算密碼錯誤次數'() {
    const srv = await startServer(1, '', { TRUST_PROXY: '1' });
    try {
      const id = 'f'.repeat(64), token = '1'.repeat(64);
      const hdr = (ip, t = token) => ({ Authorization: `Bearer ${t}`, 'X-Forwarded-For': ip, 'Content-Type': 'application/json' });
      await fetch(`${srv.base}/api/vault/${id}`, { method: 'PUT', headers: { ...hdr('9.9.9.9'), 'If-Match': '0' }, body: JSON.stringify({ iv: 'x', ct: 'y' }) });
      for (let i = 0; i < 20; i++) await fetch(`${srv.base}/api/vault/${id}`, { headers: hdr('1.1.1.1', '2'.repeat(64)) });
      assert.equal((await fetch(`${srv.base}/api/vault/${id}`, { headers: hdr('1.1.1.1') })).status, 429, '輸錯太多次的來源要被擋');
      assert.equal((await fetch(`${srv.base}/api/vault/${id}`, { headers: hdr('5.5.5.5, 2.2.2.2') })).status, 200, '其他人不受影響');
    } finally {
      srv.stop();
    }
  },

  async '完整流程：照顧者開啟即時通知 → 家人漏藥、危急血壓時送出，記錄已服用後取消'({ browser }) {
    const push = await mockPushService();
    const srv = await startServer(push.port, WEB);
    const r = receiver();
    try {
      const p = await newPage(browser, `${srv.base}/`);
      // 模擬瀏覽器的推播註冊（真的註冊需要連到 Google 的推播服務）
      await p.evaluate(([sub, endpoint]) => {
        const subscription = { options: {}, toJSON: () => ({ endpoint, keys: sub }), unsubscribe: async () => true };
        let current = null;
        const pushManager = { getSubscription: async () => current, subscribe: async () => (current = subscription) };
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve({ pushManager }), getRegistration: async () => null, register: async () => ({}), addEventListener() {} } });
        window.PushManager = window.PushManager || function () {};
        Object.defineProperty(window, 'Notification', { configurable: true, value: Object.assign(function () {}, { permission: 'granted', requestPermission: async () => 'granted' }) });
      }, [r.sub, `http://127.0.0.1:${push.port}/push/caregiver`]);
      await p.evaluate((server) => Sync.connect(server, 'family', 'password123'), srv.base);

      // 媽媽：2.5 小時前該吃的藥還沒記錄（藥是昨天新增的）
      await p.evaluate(() => {
        upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() });
        const due = new Date(Date.now() - 2.5 * 3600e3);
        const hhmm = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
        upsert('meds', { id: 'mm', profileId: 'mom', name: '降血壓藥', times: [hhmm], days: [0, 1, 2, 3, 4, 5, 6], active: true, createdAt: new Date(Date.now() - 864e5).toISOString() });
      });
      await p.click('#btn-settings');
      await p.check('#care-watch input[value=mom]');
      assert.match(await text(p, '#care-push-status'), /App 沒開時也提醒/);
      await p.click('#btn-care-push');
      await p.waitForFunction(() => local.push?.on === true && getById('profiles', 'mom').careSubs?.length === 1);
      assert.match(await text(p, '#care-push-status'), /已開啟/);
      assert.equal(await p.evaluate(() => getById('profiles', 'mom').careSubs.length), 1);

      // 同步完成後排程；到期的漏藥通知由伺服器送出
      await p.evaluate(() => Sync.syncNow());
      const dose = await waitFor(() => push.got.find((g) => decrypt(r, g.body).tag?.startsWith('care:dose:')), 10e3);
      const msg = decrypt(r, dose.body);
      assert.match(msg.title, /💊 媽媽：\d\d:\d\d 的降血壓藥還沒有記錄/);
      assert.deepEqual(msg.data, { view: 'home', profileId: 'mom' });

      // 危急血壓：立即送出
      await p.evaluate(() => upsert('entries', { id: 'mbp', profileId: 'mom', type: 'bp', time: toLocalInput(new Date(Date.now() - 60e3)), values: { sys: 190, dia: 118 } }));
      await p.evaluate(() => Sync.syncNow());
      const red = await waitFor(() => push.got.map((g) => decrypt(r, g.body)).find((m) => m.tag === 'care:read:mbp'));
      assert.equal(red.title, '🚨 媽媽：血壓 190/118，已達危急範圍');

      // 未來的時段：記錄「已服用」後，預定的通知會被取消
      await p.evaluate(() => {
        const t = new Date(Date.now() + 3600e3);
        upsert('meds', { ...getById('meds', 'mm'), times: [...getById('meds', 'mm').times, `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`] });
      });
      await p.evaluate(() => Sync.syncNow());
      await p.waitForTimeout(300);
      const pending = () => JSON.parse(fs.readFileSync(path.join(srv.dataDir, fs.readdirSync(srv.dataDir).find((f) => f.endsWith('.push.json'))), 'utf8')).jobs;
      const before = pending().length;
      assert.ok(before >= 1, '要有預定的通知');
      await p.evaluate(() => { for (let n = -1; n <= 3; n++) for (const s of doseSlots(addDays(dateKey(new Date()), n), 'mom')) logDose(s, 'taken'); });
      await p.evaluate(() => Sync.syncNow());
      await p.waitForTimeout(300);
      // 只剩「多天沒紀錄」的保險通知（排在最後一次紀錄的 3 天後）
      assert.deepEqual(pending().map((j) => j.id.split(':')[0]), ['idle'], '已服用後不應再有漏藥通知');
      assert.ok(pending()[0].at > Date.now() + 2.9 * 864e5);

      // 關閉即時通知：從成員資料移除
      await p.click('#btn-care-push');
      await p.waitForFunction(() => local.push?.on === false);
      assert.equal(await p.evaluate(() => getById('profiles', 'mom').careSubs.length), 0);
      assert.deepEqual(p.errors, []);
    } finally {
      srv.stop();
      push.close();
    }
  },

  async '排程的邊界：不提醒漏藥、72 小時內的時段、多天沒紀錄的保險通知、缺金鑰的位址'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = receiver();
    const out = await p.evaluate(async (sub) => {
      const now = Date.now();
      const in2days = new Date(now + 50 * 3600e3);
      const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: now });
      upsert('meds', { id: 'mm', profileId: 'mom', name: '藥', times: [hhmm(in2days)], days: [0, 1, 2, 3, 4, 5, 6], active: true, createdAt: new Date(now - 864e5).toISOString() });
      upsert('entries', { id: 'w', profileId: 'mom', type: 'weight', time: toLocalInput(new Date(now - 864e5)), values: { weight: 60 } });
      const lastActive = getById('entries', 'w').updatedAt;
      const base = { id: 'c1', endpoint: 'https://fcm.googleapis.com/x', ...sub };
      const run = async (subs) => { upsert('profiles', { ...getById('profiles', 'mom'), careSubs: subs }); return (await CarePush.buildJobs(now)).scheduled.map((j) => ({ id: j.id.split(':')[0], at: j.at })); };
      return {
        normal: await run([{ ...base, missedHours: 2, idleDays: 3 }]),
        noMissed: await run([{ ...base, missedHours: 0, idleDays: 3 }]),
        noIdle: await run([{ ...base, missedHours: 2, idleDays: 0 }]),
        noKeys: await run([{ id: 'c2', endpoint: 'https://fcm.googleapis.com/y', missedHours: 2 }]),
        lastActive, now,
      };
    }, r.sub);
    const dose = out.normal.filter((j) => j.id === 'dose');
    assert.ok(dose.some((j) => j.at > out.now + 48 * 3600e3), '2 天後的時段也要預定（72 小時內）');
    const idle = out.normal.find((j) => j.id === 'idle');
    assert.equal(idle.at, out.lastActive + 3 * 864e5);
    assert.ok(!out.noMissed.some((j) => j.id === 'dose'), '選「不提醒漏藥」時不能排漏藥通知');
    assert.ok(!out.noIdle.some((j) => j.id === 'idle'));
    assert.deepEqual(out.noKeys, []);
    assert.deepEqual(p.errors, []);
  },

  async '服藥時間用藥物設定時的時區計算（日光節約時間也正確）'({ browser, base }) {
    const p = await newPage(browser, base);
    const r = receiver();
    const out = await p.evaluate(async (sub) => {
      const iso = (t) => new Date(t).toISOString();
      const now = Date.parse('2026-12-25T00:00:00Z');
      upsert('profiles', { id: 'dad', name: '爸爸', avatar: '👴', updatedAt: now, careSubs: [{ id: 'c1', endpoint: 'https://fcm.googleapis.com/x', ...sub, missedHours: 2, idleDays: 0 }] });
      upsert('meds', { id: 'ny', profileId: 'dad', name: '藥', times: ['08:00'], days: [0, 1, 2, 3, 4, 5, 6], active: true, tz: 'America/New_York', createdAt: '2026-01-01T00:00:00Z' });
      const jobs = (await CarePush.buildJobs(now)).scheduled;
      return {
        tw: iso(zonedTime('2026-03-10', '08:00', 'Asia/Taipei')),
        nyWinter: iso(zonedTime('2026-01-10', '08:00', 'America/New_York')),
        nyAfterDst: iso(zonedTime('2026-03-08', '03:30', 'America/New_York')),
        nySummer: iso(zonedTime('2026-07-01', '20:00', 'America/New_York')),
        bad: zonedTime('2026-03-10', '08:00', 'Mars/Base') === slotDate('2026-03-10', '08:00').getTime(),
        none: zonedTime('2026-03-10', '08:00', '') === slotDate('2026-03-10', '08:00').getTime(),
        hours: [...new Set(jobs.filter((j) => j.id.startsWith('dose:')).map((j) => new Date(j.at).getUTCHours()))],
        deviceTz: deviceTimeZone(),
      };
    }, r.sub);
    assert.equal(out.tw, '2026-03-10T00:00:00.000Z');
    assert.equal(out.nyWinter, '2026-01-10T13:00:00.000Z');
    assert.equal(out.nyAfterDst, '2026-03-08T07:30:00.000Z');
    assert.equal(out.nySummer, '2026-07-02T00:00:00.000Z');
    assert.ok(out.bad && out.none);
    assert.deepEqual(out.hours, [15], '紐約 08:00（UTC 13:00）+ 2 小時，不受這台裝置在台北影響');
    assert.equal(out.deviceTz, process.env.TEST_TZ || 'Asia/Taipei');
    assert.deepEqual(p.errors, []);
  },

  async '排程失敗時設定頁顯示警告（權杖被拒、位址不被接受）'({ browser, base }) {
    const p = await newPage(browser, base, { blockSW: true });
    let reply = { status: 401, body: '{"error":"unauthorized"}' };
    await p.route('**/api/push/**', (route) => route.fulfill({ status: reply.status, contentType: 'application/json', body: reply.body }));
    const r = receiver();
    const run = () => p.evaluate(async (sub) => {
      local.sync = { server: location.origin, vaultId: 'v'.repeat(64), token: 't'.repeat(64) };
      if (!getById('profiles', 'mom')) upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now(), careSubs: [{ id: 'c1', endpoint: 'https://fcm.googleapis.com/x', ...sub }] });
      await CarePush.syncJobs();
      return local.pushStatus;
    }, r.sub);
    let st = await run();
    assert.equal(st.ok, false);
    assert.match(st.error, /拒絕/);
    await p.evaluate(() => { local.push = { id: 'c1', on: true }; showView('settings'); renderCarePush(); });
    const en = await p.evaluate(() => CarePush.enabled());
    if (browser.browserType().name() === 'chromium') assert.ok(en, 'Chromium 支援網頁推播');
    if (en) assert.match(await text(p, '#care-push-status'), /⚠️.*排程失敗/);
    reply = { status: 200, body: '{"scheduled":0,"dropped":1}' };
    st = await run();
    assert.equal(st.ok, false);
    assert.match(st.error, /不被伺服器接受/);
    reply = { status: 200, body: '{"scheduled":0,"dropped":0}' };
    st = await run();
    assert.equal(st.ok, true);
    assert.deepEqual(p.errors, []);
  },

  async '手機 App 與不支援的瀏覽器顯示說明'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => { upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() }); });
    await p.click('#btn-settings');
    assert.match(await text(p, '#care-push-status'), /手機 App 版還不支援即時通知/);
    assert.ok(await p.isHidden('#btn-care-push'));
  },
};
