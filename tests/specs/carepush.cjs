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

/** 模擬推播服務：記錄收到的每一個請求 */
async function mockPushService() {
  const got = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => { got.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(201); res.end(); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { got, port: srv.address().port, close: () => srv.close() };
}

/** 啟動同步伺服器（暫存資料夾，允許轉送到本機的模擬推播服務） */
async function startServer(pushPort, staticDir = '') {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-'));
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, STATIC_DIR: staticDir, PUSH_ALLOW_HOSTS: `127.0.0.1:${pushPort}`, PUSH_TICK_MS: '200' },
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
      assert.equal((await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs: [{ ...job('x'), endpoint: 'https://evil.example.com/hook' }] }) })).status, 400);
      assert.equal((await fetch(`${srv.base}/api/push/${id}`, { method: 'PUT', headers: auth, body: JSON.stringify({ jobs: [{ ...job('x'), endpoint: 'http://169.254.169.254/latest' }] }) })).status, 400);
      // 刪除同步帳號時，預定的通知一起刪除
      assert.equal((await fetch(`${srv.base}/api/vault/${id}`, { method: 'DELETE', headers: auth })).status, 204);
      assert.ok(!fs.existsSync(path.join(srv.dataDir, `${id}.push.json`)));
    } finally {
      srv.stop();
      push.close();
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

  async '手機 App 與不支援的瀏覽器顯示說明'({ browser, base }) {
    const p = await newPage(browser, base, { native: 'android' });
    await p.evaluate(() => { upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() }); });
    await p.click('#btn-settings');
    assert.match(await text(p, '#care-push-status'), /手機 App 版還不支援即時通知/);
    assert.ok(await p.isHidden('#btn-care-push'));
  },
};
