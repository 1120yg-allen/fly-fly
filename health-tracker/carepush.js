'use strict';

/* ---------- 照顧家人：即時通知（選用，需要自架的同步伺服器） ----------
 * 一般的照顧提醒（care.js）要打開 App 才會判斷。開啟即時通知後：
 *   1. 照顧者的手機（瀏覽器或加入主畫面的網頁版）向推播服務註冊，把「推播位址與加密金鑰」存進要關心的成員資料
 *      （成員資料在雲端同步裡，是端對端加密的）
 *   2. 任何一台同步的裝置在同步完成後，算出接下來 72 小時「如果漏藥就要通知」的時間點、剛記錄的危急數值，
 *      以及「好幾天沒有任何紀錄」的保險通知（所有裝置都沒開 App、沒同步時，伺服器仍會在那個時間提醒照顧者），
 *      把通知內容用照顧者的金鑰加密（RFC 8291），交給同步伺服器在時間到時送出；記錄「已服用」後重新同步就會取消
 *   3. 伺服器與推播服務都看不到通知內容
 * 手機 App（Capacitor）沒有網頁推播，需要另外設定 Firebase／APNs，目前不支援；照顧者可以用網頁版開啟。
 */
const CarePush = (() => {
  const te = new TextEncoder();
  const b64u = {
    enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
    dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
  };
  const concat = (...arrs) => {
    const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of arrs) { out.set(a, o); o += a.length; }
    return out;
  };

  /** 'ok' | 'native' | 'ios-home' | 'unsupported' */
  function support() {
    if (Native.enabled) return 'native';
    const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
    if (ok) return 'ok';
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent);
    return ios && !(navigator.standalone || window.matchMedia?.('(display-mode: standalone)').matches) ? 'ios-home' : 'unsupported';
  }

  const api = (cfg, p) => `${cfg.server}/api/push${p}`;
  async function serverKey(cfg) {
    const res = await fetch(api(cfg, '/key'), { cache: 'no-store' });
    if (!res.ok) throw new Error('同步伺服器不支援即時通知，請更新伺服器（health-sync-server）');
    return (await res.json()).publicKey;
  }

  /** 加密一則推播內容（RFC 8291，aes128gcm）；回傳 base64url 字串 */
  async function encrypt(sub, payload, { asKeys, salt } = {}) {
    const uaPublic = b64u.dec(sub.p256dh);
    const authSecret = b64u.dec(sub.auth);
    const as = asKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
    const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
    const hkdf = async (saltBytes, ikm, info, len) => {
      const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
      return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info }, k, len * 8));
    };
    const ikm = await hkdf(authSecret, shared, concat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
    const s = salt || crypto.getRandomValues(new Uint8Array(16));
    const cek = await hkdf(s, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(s, ikm, te.encode('Content-Encoding: nonce\0'), 12);
    const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
    const plain = concat(te.encode(JSON.stringify(payload)), new Uint8Array([2])); // 0x02：最後一個（也是唯一一個）區塊
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
    const header = new Uint8Array(21);
    header.set(s, 0);
    new DataView(header.buffer).setUint32(16, 4096);
    header[20] = asPublic.length;
    return b64u.enc(concat(header, asPublic, ct));
  }

  const deviceLabel = () => {
    const ua = navigator.userAgent;
    const dev = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android 手機' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows 電腦' : '這台裝置';
    return `${dev}（${new Date().toLocaleDateString('zh-TW')} 開啟）`;
  };
  const enabled = () => !!local.push?.on && support() === 'ok';

  /** 把這台裝置的推播位址放進要關心的成員資料（不再關心的成員移除） */
  function applySubToProfiles(subJson) {
    const id = local.push?.id;
    const cfg = careSettings();
    for (const p of live('profiles')) {
      const others = (p.careSubs || []).filter((s) => s.id !== id);
      const next = subJson && cfg.watch.includes(p.id)
        ? [...others, { id, endpoint: subJson.endpoint, p256dh: subJson.keys.p256dh, auth: subJson.keys.auth, label: deviceLabel(), missedHours: cfg.missedHours, idleDays: cfg.idleDays }]
        : others;
      const sig = (list) => JSON.stringify(list.map((s) => [s.id, s.endpoint, s.missedHours, s.idleDays]));
      const same = sig(next) === sig(p.careSubs || []);
      if (!same) upsert('profiles', { ...p, careSubs: next });
    }
  }

  async function enable() {
    const cfg = local.sync;
    if (!cfg) throw new Error('需要先開啟「雲端同步」');
    if (support() !== 'ok') throw new Error('這個瀏覽器不支援推播通知');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('沒有允許通知');
    const key = await serverKey(cfg);
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const cur = sub?.options?.applicationServerKey && b64u.enc(sub.options.applicationServerKey);
    if (sub && cur && cur !== key) { await sub.unsubscribe(); sub = null; } // 換了伺服器
    sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u.dec(key) });
    local.push = { id: local.push?.id || uid(), on: true };
    persistLocal();
    applySubToProfiles(sub.toJSON());
    Sync.schedule(0);
  }

  async function disable() {
    applySubToProfiles(null);
    local.push = { ...(local.push || {}), on: false };
    persistLocal();
    try { await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe(); } catch { /* 忽略 */ }
    Sync.schedule(0);
  }

  /** 關心的成員改變時，更新成員資料裡的推播位址 */
  async function refreshWatch() {
    if (!enabled()) return;
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      if (sub) applySubToProfiles(sub.toJSON());
    } catch { /* 忽略 */ }
  }

  const HORIZON = 72 * 3600e3; // 預定未來 72 小時的漏藥通知：所有裝置都 3 天沒同步，才會漏掉
  /** 算出要預定的通知：每位有照顧者的成員、接下來 72 小時的服藥時段（還沒記錄）、30 分鐘內的危急數值，以及多天沒紀錄的保險通知 */
  async function buildJobs(now = Date.now()) {
    const scheduled = [], immediate = [];
    const today = dateKey(new Date(now));
    for (const p of live('profiles')) {
      const subs = (p.careSubs || []).filter((s) => s.endpoint && s.p256dh && s.auth);
      if (!subs.length) continue;
      const slots = [-1, 0, 1, 2, 3].flatMap((n) => doseSlots(addDays(today, n), p.id));
      // 最後一次有紀錄的時間（任何裝置記的都算；同步過來就會更新）
      const lastActive = ['entries', 'doses', 'rehab', 'exlogs'].reduce((m, c) => live(c).reduce((mm, r) => (r.profileId === p.id && r.updatedAt > mm ? r.updatedAt : mm), m), 0);
      for (const sub of subs) {
        const hours = sub.missedHours ?? 2;
        for (const s of slots) {
          if (s.log) continue;
          const due = zonedTime(s.date, s.time, s.med.tz); // 用設定這個藥的時區算，不受哪台裝置同步影響
          const at = due + hours * 3600e3;
          if (!hours || due < (Date.parse(s.med.createdAt) || 0) || at < now - 6 * 3600e3 || at > now + HORIZON) continue;
          scheduled.push({
            id: `dose:${s.id}:${sub.id}`, endpoint: sub.endpoint, at,
            body: await encrypt(sub, { title: `💊 ${p.name}：${s.time} 的${s.med.name}還沒有記錄`, body: `預定時間過了 ${hours} 小時，打個電話關心一下吧`, tag: `care:dose:${s.id}`, data: { view: 'home', profileId: p.id } }),
          });
        }
        // 保險通知：最後一次紀錄之後 N 天都沒有新紀錄（可能沒記，也可能手機沒開、沒網路）
        const idle = sub.idleDays ?? 3;
        if (idle && lastActive) {
          const at = Math.max(lastActive + idle * 864e5, now);
          if (at < now + 30 * 864e5) {
            scheduled.push({
              id: `idle:${p.id}:${lastActive}:${sub.id}`, endpoint: sub.endpoint, at, urgency: 'normal',
              body: await encrypt(sub, { title: `🕒 ${p.name}：已經 ${idle} 天沒有任何紀錄`, body: '可能忘了記錄，也可能手機沒開或沒有網路，打個電話問候一下吧', tag: `care:idle:${p.id}`, data: { view: 'home', profileId: p.id } }),
            });
          }
        }
        for (const e of live('entries')) {
          if (e.profileId !== p.id) continue;
          const t = new Date(e.time).getTime();
          if (t < now - 30 * 60e3 || t > now + 60e3) continue;
          const r = careReading(e);
          if (r?.level !== 'red') continue;
          immediate.push({
            id: `read:${e.id}:${sub.id}`, endpoint: sub.endpoint, at: now,
            body: await encrypt(sub, { title: `🚨 ${p.name}：${r.text}`, body: '若有胸痛、呼吸困難、意識不清或一側無力，請立即撥打 119', tag: `care:read:${e.id}`, data: { view: 'home', profileId: p.id } }),
          });
        }
      }
    }
    return { scheduled, immediate };
  }

  let running = null;
  /** 同步完成後呼叫：把預定的通知交給伺服器（整份取代），並立即送出危急數值 */
  function syncJobs() {
    const cfg = local.sync;
    if (!cfg) return Promise.resolve(null);
    const hasSubs = live('profiles').some((p) => p.careSubs?.length);
    if (!hasSubs && !local.pushJobs) return Promise.resolve(null);
    running = (running || Promise.resolve()).then(async () => {
      const { scheduled, immediate } = await buildJobs();
      const headers = { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' };
      const put = await fetch(api(cfg, `/${cfg.vaultId}`), { method: 'PUT', headers, body: JSON.stringify({ jobs: scheduled }) });
      if (!put.ok) {
        throw new Error(put.status === 404 ? '同步伺服器不支援即時通知，請更新伺服器（health-sync-server）'
          : put.status === 401 ? '同步伺服器拒絕了這台裝置（同步密碼可能在其他裝置變更過）'
            : put.status === 429 ? '同步伺服器暫時拒絕連線（密碼錯誤次數太多），10 分鐘後會再試'
              : `同步伺服器無法排程（錯誤 ${put.status}）`);
      }
      const res = await put.json().catch(() => ({}));
      let dropped = res.dropped || 0;
      if (immediate.length) {
        const now = await fetch(api(cfg, `/${cfg.vaultId}/now`), { method: 'POST', headers, body: JSON.stringify({ jobs: immediate }) });
        if (!now.ok) throw new Error(`危急數值通知送不出去（錯誤 ${now.status}）`);
        dropped += (await now.json().catch(() => ({}))).dropped || 0;
      }
      local.pushJobs = scheduled.length;
      local.pushStatus = { at: Date.now(), ok: !dropped, scheduled: scheduled.length, error: dropped ? `有 ${dropped} 則通知的推播位址不被伺服器接受，那些通知不會送出` : '' };
      persistLocal();
      return { scheduled: scheduled.length, immediate: immediate.length, dropped };
    }).catch((e) => {
      console.warn('即時通知排程失敗', e);
      local.pushStatus = { at: Date.now(), ok: false, error: e.message || '無法連線到同步伺服器' };
      persistLocal();
      if (typeof renderCarePush === 'function' && $('#view-settings')?.classList.contains('active')) renderCarePush();
      return null;
    });
    return running;
  }

  return { support, enable, disable, enabled, refreshWatch, syncJobs, buildJobs, encrypt, b64u };
})();

/* ---------- 設定頁 ---------- */
function renderCarePush() {
  const box = $('#care-push');
  if (!box) return;
  const sup = CarePush.support();
  const status = $('#care-push-status');
  const btn = $('#btn-care-push');
  const watched = careSettings().watch.length;
  btn.classList.add('hidden');
  if (sup === 'native') status.textContent = '手機 App 版還不支援即時通知（需要另外設定推播服務）。照顧者可以用瀏覽器打開網頁版（iPhone 請「加入主畫面」）來開啟。';
  else if (sup === 'ios-home') status.textContent = 'iPhone 需要先用 Safari 把網頁「加入主畫面」，從主畫面打開後才能開啟即時通知（iOS 16.4 以上）。';
  else if (sup !== 'ok') status.textContent = '這個瀏覽器不支援推播通知。';
  else if (!local.sync) status.textContent = '需要先開啟「雲端同步」：同步伺服器會在時間到時送出通知，通知內容在手機上加密，伺服器看不到。';
  else if (CarePush.enabled()) {
    const st = local.pushStatus;
    status.textContent = st && !st.ok
      ? `⚠️ 已開啟，但最近一次排程失敗：${st.error}。通知可能不會送出，請檢查同步設定。`
      : '已開啟：關心的家人漏藥或量到危急數值時，即使 App 沒開，這支手機也會收到通知。';
    btn.textContent = '關閉即時通知';
    btn.classList.remove('hidden');
  } else {
    status.textContent = watched ? 'App 沒開時也提醒：家人漏藥超過設定時間、量到危急數值時，透過你的同步伺服器即時通知這支手機。' : '先在上面勾選要關心的家人。';
    btn.textContent = '在這支手機開啟即時通知';
    btn.classList.toggle('hidden', !watched);
  }
}

async function onCarePushButton(ev) {
  try {
    if (CarePush.enabled()) { await CarePush.disable(); toast('已關閉即時通知'); }
    else { await withBusy(ev.currentTarget, '開啟中…', () => CarePush.enable()); toast('已開啟即時通知'); }
  } catch (e) {
    toast(e.message || '無法開啟即時通知');
  }
  renderCarePush();
}
