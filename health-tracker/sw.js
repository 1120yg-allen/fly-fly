// 離線快取：先回應快取，同時在背景更新。版本號在 version.js，改版時只要改那裡
importScripts('version.js');
const CACHE = `health-tracker-${self.APP_VERSION}`;
const ASSETS = ['./', 'index.html', 'styles.css', 'version.js', 'feedback.js', 'native.js', 'store.js', 'sync.js', 'meds.js', 'lab-catalog.js', 'labs.js', 'nhi.js', 'ocr.js', 'advice.js', 'config.js', 'line.js', 'integrations.js', 'autobackup.js', 'prefs.js', 'rehab-catalog.js', 'rehab.js', 'rehab-ui.js', 'caseload.js', 'bp722.js', 'visit.js', 'ai.js', 'insights.js', 'care.js', 'carepush.js', 'app.js', 'manifest.json', 'icon.svg', 'privacy.html', 'support.html', 'beta.html', 'doc.css', 'handoff.html'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // 同步 API 永遠走網路，不快取
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then((res) => { if (res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// 即時通知（照顧家人）：內容在家人的手機上加密，只有這台裝置能解開
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '健康紀錄', {
    body: d.body || '', tag: d.tag, icon: 'icon.svg', badge: 'icon.svg', data: d.data || { view: 'home' },
  }));
});

// 點擊服藥通知：「已服用」直接記錄，其他則打開服藥頁
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const doseId = e.notification.data?.doseId;
  const take = e.action === 'take' && doseId;
  const view = e.notification.data?.view;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = all[0];
    if (view) {
      // 每月健康回顧
      if (client) { client.postMessage({ type: 'open-view', view, profileId: e.notification.data.profileId }); return client.focus(); }
      const pid = e.notification.data.profileId;
      return self.clients.openWindow(new URL(`./${pid ? `?pid=${encodeURIComponent(pid)}` : ''}#${view}`, self.registration.scope).href);
    }
    if (client) {
      client.postMessage(take ? { type: 'take-dose', doseId } : { type: 'open-meds' });
      return client.focus();
    }
    const url = new URL(take ? `./?take=${encodeURIComponent(doseId)}#meds` : './#meds', self.registration.scope);
    return self.clients.openWindow(url.href);
  })());
});
