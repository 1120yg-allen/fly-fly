'use strict';

/* ---------- 自動還原點 ----------
 * 每天第一次打開 App（且資料有變動）時，自動在這台裝置保留一份完整備份，最多保留 KEEP_AUTO 份；
 * 匯入、還原、清除全部資料之前也會先留一份（最多 KEEP_SAFETY 份）。
 *   - 網頁版：存在 IndexedDB（和資料在同一個資料庫、不同的鍵）
 *   - iPhone App：另外寫一份到 App 的「文件」資料夾，可在「檔案」App 看到（App 不會自動上傳到 iCloud，由使用者自己決定要不要搬到別處）
 *   - Android App：還原點和資料都在 App 資料夾，Android 系統備份（Google 雲端硬碟）會一併備份；
 *     系統備份超過 25 MB 會整個停止，所以全部還原點加起來限制在 MAX_TOTAL 以內
 * 還原點只能救回誤刪、匯入錯誤等狀況；手機遺失或清除瀏覽器資料時會一起消失，所以仍要另外備份到雲端。
 */
const AutoBackup = (() => {
  const KEEP_AUTO = 7;
  const KEEP_SAFETY = 3;
  const MIN_GAP = 20 * 3600e3; // 兩份自動還原點至少間隔 20 小時
  const MAX_TOTAL = 12e6; // 全部還原點加起來的上限（字元數，約 12 MB）；超過時捨棄較舊的
  const INDEX_KEY = 'snaps';
  const REASONS = {
    auto: '每日自動', 'before-import': '匯入前', 'before-restore': '還原前', 'before-clear': '清除全部前',
  };

  // 還原點的索引是一整份清單：寫入要排隊，避免兩次同時建立時互相覆蓋
  let chain = Promise.resolve();
  const serial = (fn) => (chain = chain.then(fn, fn));

  const settings = () => ({ on: true, ...(local.autoBackup || {}) });
  const available = () => typeof useIdb !== 'undefined' && useIdb;

  async function list() {
    if (!available()) return [];
    try { return (await idbGet(INDEX_KEY)) || []; } catch { return []; }
  }

  function summarize(data) {
    const live = (c) => data[c].filter((r) => !r.deleted);
    return {
      profiles: live('profiles').map((p) => p.name).slice(0, 8),
      records: live('entries').length + live('rehab').length,
      meds: live('meds').length,
      doses: live('doses').length,
    };
  }

  /**
   * 建立還原點。會立刻複製目前的資料（之後的修改不影響這份還原點），寫入則在背景完成。
   * 回傳還原點的摘要；這個瀏覽器不能用 IndexedDB 時回傳 null。
   */
  async function take(reason = 'auto') {
    if (!available()) return null;
    const data = { version: 2 };
    for (const c of COLLECTIONS) data[c] = db[c].slice();
    const at = Date.now();
    const snap = { id: `snap-${at.toString(36)}`, at, reason, fp: fingerprint(data), size: JSON.stringify(data).length, ...summarize(data) };
    return serial(async () => { try {
      await idbPut(`snap:${snap.id}`, data);
      const all = [snap, ...(await list()).filter((s) => s.id !== snap.id)];
      const autos = all.filter((s) => s.reason === 'auto');
      const safety = all.filter((s) => s.reason !== 'auto');
      const kept = [...autos.slice(0, KEEP_AUTO), ...safety.slice(0, KEEP_SAFETY)].sort((a, b) => b.at - a.at);
      // 總大小超過上限時，從最舊的開始捨棄（至少保留剛建立的這份）
      let total = 0;
      const keep = new Set(kept.filter((s) => (total += s.size || 0) <= MAX_TOTAL || s.id === snap.id).map((s) => s.id));
      await idbPut(INDEX_KEY, all.filter((s) => keep.has(s.id)));
      await Promise.all(all.filter((s) => !keep.has(s.id)).map((s) => withStore('readwrite', (st) => st.delete(`snap:${s.id}`))));
      return snap;
    } catch (e) {
      console.warn('無法建立還原點', e);
      return null;
    } });
  }

  /** 每天一次：設定開啟、有資料、距離上一份超過 20 小時、而且資料有變動時才建立 */
  async function maybeAuto() {
    if (!settings().on || !available()) return null;
    if (!live('entries').length && !live('meds').length && !live('rehab').length) return null;
    const snaps = await list();
    const lastAuto = snaps.find((s) => s.reason === 'auto');
    if (lastAuto && Date.now() - lastAuto.at < MIN_GAP) return null;
    if (snaps[0] && snaps[0].fp === fingerprint(db)) return null;
    const snap = await take('auto');
    if (snap && Native.platform === 'ios') {
      try {
        await Native.saveBackupFile(`health-backup-${localDay(new Date(snap.at))}.json`, backupPayload(), KEEP_AUTO);
        local.autoBackup = { ...(local.autoBackup || {}), lastFileAt: snap.at };
        persistLocal();
      } catch (e) { console.warn('無法寫入備份檔', e); }
    }
    return snap;
  }

  async function load(id) {
    const data = await idbGet(`snap:${id}`);
    if (!data) throw new Error('找不到這個還原點');
    return sanitize(data);
  }

  const strip = ({ updatedAt, ...rest }) => JSON.stringify(rest);

  /**
   * 從還原點找回資料：還原點裡有、但現在被刪除或改過的紀錄，恢復成當時的內容；
   * 之後才新增的紀錄保留不動。恢復的紀錄會用現在的時間，雲端同步時才不會被舊的刪除覆蓋。
   * 回傳恢復的筆數。
   */
  async function restore(id) {
    const snap = await load(id);
    await take('before-restore');
    const t = Date.now();
    let restored = 0;
    for (const c of COLLECTIONS) {
      const index = new Map(db[c].map((r, i) => [r.id, i]));
      for (const r of snap[c]) {
        if (r.deleted) continue;
        const i = index.get(r.id);
        const cur = i == null ? null : db[c][i];
        if (cur && !cur.deleted && strip(cur) === strip(r)) continue;
        const rec = { ...r, updatedAt: t };
        if (i == null) { index.set(r.id, db[c].length); db[c].push(rec); } else db[c][i] = rec;
        restored++;
      }
    }
    if (restored) {
      // 清除全部資料後會自動建立一個空白的「我」：找回原本的成員後就不需要它，並切回原本的成員
      dropUnusedAutoProfiles(); // 只移除沒有任何紀錄的自動成員；原本有資料的成員都保留
      ensureProfile();
      persist();
    }
    return restored;
  }

  function removeSnap(id) {
    return serial(async () => {
      const all = await list();
      await idbPut(INDEX_KEY, all.filter((s) => s.id !== id));
      await withStore('readwrite', (st) => st.delete(`snap:${id}`));
    });
  }

  /** 刪除全部還原點（以及 iPhone「檔案」App 裡的自動備份檔） */
  function removeAll() {
    return serial(async () => {
      const all = await list();
      await idbPut(INDEX_KEY, []);
      await Promise.all(all.map((s) => withStore('readwrite', (st) => st.delete(`snap:${s.id}`))));
      await Native.clearBackupFiles().catch(() => {});
    });
  }

  return { REASONS, settings, available, list, take, maybeAuto, restore, remove: removeSnap, removeAll, KEEP_AUTO };
})();
