#!/usr/bin/env node
'use strict';
/*
 * 健康紀錄 App 的雲端同步伺服器（不需安裝任何套件，Node.js 18+）
 *
 *   node server.js
 *
 * 伺服器只保存「加密後的資料」與「存取權杖的雜湊」，無法得知內容或帳號名稱。
 * 同時也會提供 ../health-tracker 的網頁，讓手機直接連這台伺服器使用 App。
 *
 * 環境變數：
 *   PORT        監聽埠（預設 8787）
 *   HOST        監聽位址（預設 0.0.0.0）
 *   DATA_DIR    資料存放資料夾（預設 ./data）
 *   STATIC_DIR  App 網頁資料夾（預設 ../health-tracker；設為空字串則不提供網頁）
 *   MAX_BYTES   單一保險箱大小上限（預設 10 MB）
 *   PUSH_SUBJECT  即時通知（Web Push）的聯絡網址或 mailto:（預設為專案網址）
 *
 * 即時通知（照顧家人，選用）：手機把「已經加密好的通知內容」和預定時間交給伺服器，時間到由伺服器轉送給
 * 照顧者手機的推播服務（Google、Apple、Mozilla、Microsoft）。內容用照顧者瀏覽器的金鑰加密（RFC 8291），
 * 伺服器與推播服務都看不到；伺服器只負責在時間到時送出，並用 VAPID 金鑰（存在 DATA_DIR/vapid.json）簽章。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const STATIC_DIR = process.env.STATIC_DIR === '' ? null : path.resolve(process.env.STATIC_DIR || path.join(__dirname, '..', 'health-tracker'));
const MAX_BYTES = Number(process.env.MAX_BYTES) || 10 * 1024 * 1024;

const ID_RE = /^[a-f0-9]{64}$/;
const TOKEN_RE = /^Bearer ([a-f0-9]{64})$/;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

/* 簡單的暴力破解防護：每個 IP 10 分鐘內最多 20 次驗證失敗 */
const failures = new Map();
const FAIL_WINDOW = 10 * 60e3, FAIL_LIMIT = 20;
function tooManyFailures(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.since > FAIL_WINDOW) return false;
  return f.count >= FAIL_LIMIT;
}
function recordFailure(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.since > FAIL_WINDOW) failures.set(ip, { since: Date.now(), count: 1 });
  else f.count++;
}
setInterval(() => {
  for (const [ip, f] of failures) if (Date.now() - f.since > FAIL_WINDOW) failures.delete(ip);
}, FAIL_WINDOW).unref();

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const vaultPath = (id) => path.join(DATA_DIR, `${id}.json`);

function readVault(id) {
  try {
    return JSON.parse(fs.readFileSync(vaultPath(id), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function writeVault(id, vault) {
  const file = vaultPath(id);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(vault), { mode: 0o600 });
  fs.renameSync(tmp, file); // 原子性寫入，避免寫到一半的檔案
}

function authorized(vault, token) {
  const a = Buffer.from(vault.authHash, 'hex');
  const b = Buffer.from(sha256(token), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function send(res, status, body, headers = {}) {
  const data = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleVault(req, res, id) {
  const ip = req.socket.remoteAddress;
  if (tooManyFailures(ip)) return send(res, 429, { error: 'too many attempts' });
  const m = TOKEN_RE.exec(req.headers.authorization || '');
  if (!m) return send(res, 401, { error: 'missing token' });
  const token = m[1];
  const vault = readVault(id);

  if (vault && !authorized(vault, token)) {
    recordFailure(ip);
    return send(res, 401, { error: 'unauthorized' });
  }

  if (req.method === 'GET') {
    if (!vault) return send(res, 404, { error: 'not found' });
    return send(res, 200, { version: vault.version, updatedAt: vault.updatedAt, iv: vault.iv, ct: vault.ct });
  }

  if (req.method === 'PUT') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (e) {
      return send(res, e.status || 400, { error: e.status ? 'too large' : 'invalid json' });
    }
    if (typeof body.iv !== 'string' || typeof body.ct !== 'string' || body.iv.length > 64) {
      return send(res, 400, { error: 'invalid payload' });
    }
    const expected = Number(req.headers['if-match']);
    if (!Number.isInteger(expected)) return send(res, 428, { error: 'If-Match version required' });
    // 樂觀鎖：版本不符代表其他裝置剛更新過，請客戶端重新合併
    const current = vault ? vault.version : 0;
    if (expected !== current) return send(res, 409, { error: 'version conflict', version: current });
    const next = {
      authHash: vault ? vault.authHash : sha256(token),
      version: current + 1,
      updatedAt: new Date().toISOString(),
      iv: body.iv,
      ct: body.ct,
    };
    writeVault(id, next);
    return send(res, vault ? 200 : 201, { version: next.version, updatedAt: next.updatedAt });
  }

  if (req.method === 'DELETE') {
    if (!vault) return send(res, 404, { error: 'not found' });
    fs.unlinkSync(vaultPath(id));
    try { fs.unlinkSync(pushPath(id)); } catch { /* 沒有預定的通知 */ }
    return send(res, 204, null);
  }

  return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, PUT, DELETE' });
}

/* ---------- 即時通知（Web Push 轉送） ---------- */
const PUSH_SUBJECT = process.env.PUSH_SUBJECT || 'https://github.com/1120yg-allen/fly-fly';
// 只轉送到已知的推播服務，避免被拿來對任意網址發送請求（測試時可用 PUSH_ALLOW_HOSTS 加入本機）
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
const PUSH_EXTRA = (process.env.PUSH_ALLOW_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean);
const PUSH_MAX_JOBS = 500, PUSH_MAX_BODY = 4096, PUSH_SENT_TTL = 3 * 864e5;

function vapidKeys() {
  const file = path.join(DATA_DIR, 'vapid.json');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 第一次啟動：建立金鑰 */ }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const keys = { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey: b64url(publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)) };
  fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}
const VAPID = vapidKeys();

function allowedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    if (PUSH_EXTRA.includes(u.host)) return true;
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch { return false; }
}

/** VAPID 簽章（RFC 8292）：ES256 JWT，aud 是推播服務的來源 */
function vapidHeader(endpoint) {
  const aud = new URL(endpoint).origin;
  const head = b64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64url(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUBJECT }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: VAPID.privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64url(sig)}, k=${VAPID.publicKey}`;
}

async function deliver(job) {
  try {
    const res = await fetch(job.endpoint, {
      method: 'POST',
      headers: { Authorization: vapidHeader(job.endpoint), TTL: String(job.ttl || 86400), Urgency: job.urgency || 'high', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
      body: Buffer.from(job.body, 'base64url'),
    });
    return res.status;
  } catch { return 0; }
}

const pushPath = (id) => path.join(DATA_DIR, `${id}.push.json`);
function readPush(id) {
  try { return JSON.parse(fs.readFileSync(pushPath(id), 'utf8')); } catch { return { jobs: [], sent: {} }; }
}
function writePush(id, data) {
  const tmp = `${pushPath(id)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, pushPath(id));
}

function cleanJobs(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const j of list.slice(0, PUSH_MAX_JOBS)) {
    if (!j || typeof j.id !== 'string' || !/^[\w:.@#~-]{1,200}$/.test(j.id)) return null;
    if (typeof j.endpoint !== 'string' || !allowedEndpoint(j.endpoint)) return null;
    if (typeof j.body !== 'string' || !/^[\w-]+$/.test(j.body) || j.body.length > PUSH_MAX_BODY * 1.4) return null;
    out.push({ id: j.id, endpoint: j.endpoint, body: j.body, at: Number(j.at) || Date.now(), ttl: Math.min(Number(j.ttl) || 86400, 4 * 86400), urgency: j.urgency === 'normal' ? 'normal' : 'high' });
  }
  return out;
}

/**
 * PUT  /api/push/:id      以整份清單取代這個同步帳號的預定通知（各裝置算出同一份，誰最後同步就以誰為準）
 * POST /api/push/:id/now  立即送出（同一個 id 3 天內只送一次）
 * GET  /api/push/key      伺服器的 VAPID 公鑰（不需權杖）
 */
async function handlePush(req, res, id, now) {
  const ip = req.socket.remoteAddress;
  if (tooManyFailures(ip)) return send(res, 429, { error: 'too many attempts' });
  const m = TOKEN_RE.exec(req.headers.authorization || '');
  const vault = readVault(id);
  if (!m || !vault || !authorized(vault, m[1])) { recordFailure(ip); return send(res, 401, { error: 'unauthorized' }); }
  if (!(now ? req.method === 'POST' : req.method === 'PUT')) return send(res, 405, { error: 'method not allowed' });
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, { error: 'invalid json' }); }
  const jobs = cleanJobs(body.jobs);
  if (!jobs) return send(res, 400, { error: 'invalid jobs' });
  const data = readPush(id);
  const t = Date.now();
  data.sent = Object.fromEntries(Object.entries(data.sent || {}).filter(([, at]) => t - at < PUSH_SENT_TTL));
  if (now) {
    const results = {};
    for (const j of jobs) {
      if (data.sent[j.id]) { results[j.id] = 'duplicate'; continue; }
      results[j.id] = await deliver(j);
      data.sent[j.id] = t;
    }
    writePush(id, data);
    return send(res, 200, { results });
  }
  data.jobs = jobs.filter((j) => !data.sent[j.id]);
  writePush(id, data);
  return send(res, 200, { scheduled: data.jobs.length });
}

/** 每 30 秒送出到期的通知 */
async function pushTick() {
  let files;
  try { files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.push.json')); } catch { return; }
  for (const f of files) {
    const id = f.slice(0, -'.push.json'.length);
    const data = readPush(id);
    const due = data.jobs.filter((j) => j.at <= Date.now());
    if (!due.length) continue;
    for (const j of due) {
      if (!data.sent[j.id]) await deliver(j);
      data.sent[j.id] = Date.now();
    }
    data.jobs = data.jobs.filter((j) => !data.sent[j.id]);
    writePush(id, data);
  }
}
setInterval(pushTick, Number(process.env.PUSH_TICK_MS) || 30e3).unref();

function serveStatic(req, res, pathname) {
  if (!STATIC_DIR || (req.method !== 'GET' && req.method !== 'HEAD')) return send(res, 404, { error: 'not found' });
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, { error: 'bad path' }); }
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(STATIC_DIR, '.' + path.posix.normalize(rel));
  if (!file.startsWith(STATIC_DIR + path.sep)) return send(res, 403, { error: 'forbidden' });
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  // 允許 App 放在其他網域（例如 GitHub Pages）時跨網域同步；驗證靠 Bearer 權杖，不使用 cookie
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return send(res, 204, null);

  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { return send(res, 400, { error: 'bad url' }); }

  try {
    if (pathname === '/api/health') return send(res, 200, { ok: true, push: true });
    if (pathname === '/api/push/key') return send(res, 200, { publicKey: VAPID.publicKey });
    const pm = /^\/api\/push\/([^/]+)(\/now)?$/.exec(pathname);
    if (pm) {
      if (!ID_RE.test(pm[1])) return send(res, 400, { error: 'invalid id' });
      return await handlePush(req, res, pm[1], !!pm[2]);
    }
    const m = /^\/api\/vault\/([^/]+)$/.exec(pathname);
    if (m) {
      if (!ID_RE.test(m[1])) return send(res, 400, { error: 'invalid id' });
      return await handleVault(req, res, m[1]);
    }
    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    return serveStatic(req, res, pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`健康紀錄同步伺服器已啟動：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`資料夾：${DATA_DIR}`);
  if (STATIC_DIR) console.log(`App 網頁：${STATIC_DIR}`);
});
