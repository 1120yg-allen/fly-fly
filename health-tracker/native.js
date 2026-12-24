'use strict';

/* ---------- 手機 App（Capacitor）原生功能 ----------
 * 在 Android／iOS App 裡執行時：
 *   - 服藥與每月回顧提醒改用系統通知預先排程，App 完全關閉、手機重新開機後也會提醒
 *   - 匯出與備份檔案改用系統分享選單（WebView 不支援網頁下載）
 *   - iOS 可以直接讀取 Apple「健康」，Android 可以讀取 Health Connect（只讀不寫）
 * 在一般瀏覽器中，這裡的功能都不會啟用。
 */
const Native = (() => {
  const cap = window.Capacitor;
  const enabled = !!cap?.isNativePlatform?.();
  const platform = enabled ? cap.getPlatform?.() || 'android' : 'web';
  const plugin = (name) => (enabled ? cap.Plugins?.[name] || cap.registerPlugin?.(name) : null);
  const LN = plugin('LocalNotifications');
  const FS = plugin('Filesystem');
  const SH = plugin('Share');
  const HK = platform === 'ios' ? plugin('HealthKit') : null;
  const HC = platform === 'android' ? plugin('HealthConnect') : null;
  const DOSE_ACTION = 'DOSE';

  // 通知 id 必須是正的 32 位元整數：用字串雜湊產生，同一個提醒每次都得到同一個 id
  const hashId = (s) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 1) || 1;
  };

  async function init({ onTake, onOpen }) {
    if (!enabled || !LN) return;
    try {
      await LN.registerActionTypes({ types: [{ id: DOSE_ACTION, actions: [{ id: 'take', title: '✓ 已服用' }] }] });
      await LN.addListener('localNotificationActionPerformed', (ev) => {
        const x = ev.notification?.extra || {};
        if (x.doseId && ev.actionId === 'take') onTake(x.doseId);
        else if (x.doseId) onOpen('meds');
        else if (x.view) onOpen(x.view, x.profileId);
      });
    } catch (e) {
      console.warn('通知初始化失敗', e);
    }
  }

  /** 'granted' | 'denied' | 'default' | 'unsupported' */
  async function permission(ask = false) {
    if (!enabled || !LN) return 'unsupported';
    try {
      let p = (await LN.checkPermissions()).display;
      if (p !== 'granted' && ask) p = (await LN.requestPermissions()).display;
      return p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'default';
    } catch {
      return 'unsupported';
    }
  }

  /**
   * Android 12 以上的「鬧鐘與提醒」（精確鬧鐘）權限：'granted' | 'denied'。
   * Android 14 新安裝的 App 預設沒有這個權限；通知外掛在沒有權限時排「準時」的通知，會直接跳到系統設定頁並停在那裡，
   * 所以沒有權限時改排「不精準」的通知（可能延遲幾分鐘），並在服藥頁讓使用者自己決定要不要開啟。
   */
  async function exactAlarm() {
    if (platform !== 'android' || !LN?.checkExactNotificationSetting) return 'granted';
    try { return (await LN.checkExactNotificationSetting()).exact_alarm === 'granted' ? 'granted' : 'denied'; } catch { return 'granted'; }
  }
  /** 打開「鬧鐘與提醒」設定（只在使用者按下按鈕時呼叫） */
  async function openExactAlarmSettings() {
    if (!LN?.changeExactNotificationSetting) return exactAlarm();
    try { return (await LN.changeExactNotificationSetting()).exact_alarm === 'granted' ? 'granted' : 'denied'; } catch { return exactAlarm(); }
  }

  let lastSignature = '';
  /**
   * 重新排程所有提醒。items：[{ key, at: Date, title, body, action?, extra? }]
   * 先取消這個 App 排過的通知，再全部重排，確保刪除藥物或已服用的時段不會再響。
   */
  async function schedule(items) {
    if (!enabled || !LN || (await permission(false)) !== 'granted') return false;
    const exact = (await exactAlarm()) === 'granted';
    const signature = JSON.stringify([exact, ...items.map((i) => [i.key, +i.at, i.title, i.body])]);
    if (signature === lastSignature) return true;
    const pending = (await LN.getPending()).notifications || [];
    const ours = pending.filter((n) => n.extra?.app === 'health-tracker');
    if (ours.length) await LN.cancel({ notifications: ours.map((n) => ({ id: n.id })) });
    if (items.length) {
      await LN.schedule({
        notifications: items.map((i) => ({
          id: hashId(i.key),
          title: i.title,
          body: i.body,
          schedule: { at: i.at, allowWhileIdle: true },
          isExactNotification: exact,
          actionTypeId: i.action,
          smallIcon: 'ic_stat_health',
          iconColor: '#0f766e',
          extra: { app: 'health-tracker', ...(i.extra || {}) },
        })),
      });
    }
    lastSignature = signature;
    return true;
  }

  /** 把文字檔寫到 App 暫存區，再開啟系統分享選單（存到雲端硬碟、傳 LINE、寄 Email…） */
  async function shareFile(filename, content) {
    const { uri } = await FS.writeFile({ path: filename, data: content, directory: 'CACHE', encoding: 'utf8' });
    try {
      await SH.share({ title: filename, files: [uri], dialogTitle: '儲存或分享' });
      return 'shared';
    } catch (e) {
      if (/cancel/i.test(e?.message || '')) return 'cancelled';
      throw e;
    }
  }

  /** 立刻跳一則通知（照顧家人的提醒）；不帶 app 標記，重新排程服藥提醒時不會被取消 */
  async function notifyNow(key, title, body, extra = {}) {
    if (!enabled || !LN || (await permission(false)) !== 'granted') return false;
    await LN.schedule({
      notifications: [{ id: hashId(key), title, body, schedule: { at: new Date(Date.now() + 1000), allowWhileIdle: true }, isExactNotification: false, smallIcon: 'ic_stat_health', iconColor: '#0f766e', extra: { care: true, ...extra } }],
    });
    return true;
  }

  /**
   * 自動備份檔（只有 iOS）：寫到「文件」資料夾（「檔案」App →「我的 iPhone」→「健康紀錄」→「自動備份」；不會自動上傳 iCloud）。
   * Android 的還原點已經在 App 資料裡、會隨系統備份，不另外寫檔（避免系統備份超過 25 MB 而停止）。只保留最新的 keep 份。
   */
  const BACKUP_DIR = { directory: 'DOCUMENTS', dir: '自動備份' };
  async function saveBackupFile(filename, content, keep = 7) {
    if (platform !== 'ios' || !FS) return null;
    const { directory, dir } = BACKUP_DIR;
    const { uri } = await FS.writeFile({ path: `${dir}/${filename}`, data: content, directory, encoding: 'utf8', recursive: true });
    try {
      const { files } = await FS.readdir({ path: dir, directory });
      const names = files.map((f) => (typeof f === 'string' ? f : f.name)).filter((n) => /^health-backup-.*\.json$/.test(n)).sort().reverse();
      for (const n of names.slice(keep)) await FS.deleteFile({ path: `${dir}/${n}`, directory });
    } catch (e) { console.warn('無法整理舊的備份檔', e); }
    return uri;
  }

  /** 刪除所有自動備份檔（清除全部資料、刪除全部還原點時） */
  async function clearBackupFiles() {
    if (!enabled || !FS) return 0;
    const legacy = { directory: 'DATA', dir: 'auto-backup' }; // 舊版 Android 寫過的位置
    let n = 0;
    for (const { directory, dir } of [BACKUP_DIR, legacy]) {
      try {
        const { files } = await FS.readdir({ path: dir, directory });
        for (const f of files) {
          const name = typeof f === 'string' ? f : f.name;
          if (/^health-backup-.*\.json$/.test(name)) { await FS.deleteFile({ path: `${dir}/${name}`, directory }); n++; }
        }
      } catch { /* 資料夾不存在 */ }
    }
    return n;
  }

  /** 用系統分享選單分享一段文字（LINE、訊息、Email…） */
  async function shareText(text) {
    try {
      await SH.share({ text, dialogTitle: '分享' });
      return 'shared';
    } catch (e) {
      if (/cancel/i.test(e?.message || '')) return 'cancelled';
      throw e;
    }
  }

  /**
   * 手機的健康資料：iOS 為 Apple 健康，Android 為 Health Connect。
   * status()：'available' | 'update'（需要安裝或更新 Health Connect）| 'unavailable'
   * read(days)：先跳出授權畫面（已授權時不會再問），再讀取最近 days 天的資料；兩邊回傳格式相同
   */
  const health = HK ? {
    name: 'Apple 健康', source: 'apple',
    async status() {
      try { return (await HK.isAvailable()).value ? 'available' : 'unavailable'; } catch { return 'unavailable'; }
    },
    async read(days) {
      await HK.requestAuthorization();
      return HK.readData({ days });
    },
  } : HC ? {
    name: 'Health Connect', source: 'hc',
    async status() {
      try { return (await HC.getStatus()).value; } catch { return 'unavailable'; }
    },
    async read(days) {
      await HC.requestAuthorization();
      return HC.readData({ days });
    },
    openStore: () => HC.openStore(),
  } : null;

  return { enabled, platform, init, permission, exactAlarm, openExactAlarmSettings, schedule, notifyNow, shareFile, saveBackupFile, clearBackupFiles, shareText, health };
})();
