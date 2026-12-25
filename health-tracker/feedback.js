'use strict';

/* ---------- 意見回饋與錯誤紀錄（給試用者回報問題用） ----------
 * 錯誤紀錄：App 發生 JavaScript 錯誤時，只記下錯誤訊息、檔案與行號（不含任何健康資料），最多 20 筆，存在這台裝置。
 * 回饋內容由使用者自己確認後，透過 LINE／系統分享、Email、回饋表單或 GitHub 送出；App 不會自動傳送任何東西。
 * 這個檔案最先載入，才能記到其他檔案載入時發生的錯誤。
 */
const Feedback = (() => {
  const KEY = 'health-tracker:errors';
  const MAX = 20;

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
  }

  function record(msg, src) {
    const text = String(msg || '未知錯誤').replace(/\s+/g, ' ').slice(0, 300);
    const where = src ? String(src).replace(/^.*\//, '').slice(0, 80) : '';
    try {
      const list = read();
      const last = list[list.length - 1];
      if (last && last.msg === text && last.src === where) { last.n = (last.n || 1) + 1; last.at = Date.now(); }
      else list.push({ at: Date.now(), msg: text, src: where });
      localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
    } catch { /* 空間不足時不記 */ }
  }

  window.addEventListener('error', (e) => {
    if (!e.message) return; // 圖片等資源載入失敗
    record(e.message, e.filename ? `${e.filename}:${e.lineno}` : '');
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    // 使用者取消分享、關閉視窗等不算錯誤
    if (r?.name === 'AbortError' || /cancel/i.test(r?.message || '')) return;
    record(r?.message || String(r), r?.stack?.split('\n')[1]?.trim() || '');
  });

  function clear() { try { localStorage.removeItem(KEY); } catch { /* 忽略 */ } }

  /** 裝置與 App 資訊（不含任何健康資料、姓名或帳號） */
  function deviceInfo() {
    const ua = navigator.userAgent;
    const os = /Android ([\d.]+)/.exec(ua)?.[0] || (/(iPhone|iPad); CPU (?:iPhone )?OS ([\d_]+)/.exec(ua) ? `iOS ${/OS ([\d_]+)/.exec(ua)[1].replace(/_/g, '.')}` : '')
      || (/Windows NT/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '其他');
    const browser = /Line\//.test(ua) ? 'LINE' : /EdgA?\//.test(ua) ? 'Edge' : /Chrome\/(\d+)/.test(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)[1]}`
      : /Version\/([\d.]+).*Safari/.test(ua) ? `Safari ${/Version\/([\d.]+)/.exec(ua)[1]}` : /Firefox\/(\d+)/.test(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)[1]}` : '';
    const where = typeof Native !== 'undefined' && Native.enabled ? (Native.platform === 'ios' ? 'iPhone App' : 'Android App')
      : typeof Line !== 'undefined' && Line.inClient ? 'LINE MINI App' : window.matchMedia?.('(display-mode: standalone)').matches ? '主畫面捷徑' : '瀏覽器';
    const p = typeof prefs === 'function' ? prefs() : {};
    const mods = typeof MODULES !== 'undefined' ? MODULES.filter(([k]) => p.modules?.[k]).map(([, label]) => label.replace(/^\S+\s/, '')).join('、') : '';
    return [
      `App 版本：${self.APP_VERSION || '?'}（${where}）`,
      `系統：${os}${browser ? `，${browser}` : ''}`,
      `螢幕：${screen.width}×${screen.height}，大字模式：${p.large ? '開' : '關'}`,
      mods && `使用中的功能：${mods}`,
      typeof storage !== 'undefined' && `儲存：${storage.backend}${storage.persisted === true ? '，已受保護' : ''}${storage.error ? `，最近儲存失敗（${storage.error}）` : ''}`,
    ].filter(Boolean).join('\n');
  }

  function errorText(n = 5) {
    const list = read().slice(-n);
    if (!list.length) return '最近沒有錯誤紀錄';
    return list.map((e) => {
      const d = new Date(e.at);
      return `・${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${e.msg}${e.src ? `（${e.src}）` : ''}${e.n > 1 ? ` ×${e.n}` : ''}`;
    }).join('\n');
  }

  return { record, read, clear, deviceInfo, errorText };
})();

/* ---------- 畫面 ---------- */
const FEEDBACK_KINDS = [['bug', '🐞 遇到問題'], ['idea', '💡 建議'], ['other', '💬 其他']];
const FEEDBACK_REPO = 'https://github.com/1120yg-allen/fly-fly/issues/new';

/**
 * GitHub「新增問題」網址：網址太長（約 8 KB 以上）GitHub 會回錯誤，中文每個字編碼後是 9 個字元，
 * 所以超過上限時只放開頭，並加註「已截斷」。回傳 { url, cut }
 */
const FEEDBACK_URL_MAX = 7000;
function githubIssueUrl(title, body) {
  const make = (b) => `${FEEDBACK_REPO}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(b)}`;
  if (make(body).length <= FEEDBACK_URL_MAX) return { url: make(body), cut: false };
  const note = '\n\n…（內容太長已截斷：完整內容已複製，請貼在這裡）';
  let lo = 0, hi = body.length;
  while (lo < hi) { // 找出放得下的最長開頭
    const mid = Math.ceil((lo + hi) / 2);
    if (make(body.slice(0, mid) + note).length <= FEEDBACK_URL_MAX) lo = mid; else hi = mid - 1;
  }
  return { url: make(body.slice(0, lo) + note), cut: true };
}

function feedbackText() {
  const kind = FEEDBACK_KINDS.find(([k]) => k === document.querySelector('#fb-kinds [aria-pressed="true"]')?.dataset.kind)?.[1] || '';
  const body = $('#fb-text').value.trim();
  const parts = [`【健康紀錄 意見回饋】${kind.replace(/^\S+\s/, '')}`, body || '（未填寫內容）'];
  if ($('#fb-diag').checked) parts.push('', '— 裝置資訊 —', Feedback.deviceInfo(), '', '— 最近的錯誤 —', Feedback.errorText());
  return parts.join('\n');
}

function openFeedback() {
  const formUrl = window.HEALTH_TRACKER_CONFIG?.feedbackUrl || '';
  openSheet('意見回饋', '告訴我們你的想法', `
    <div class="chips" id="fb-kinds" role="group" aria-label="回饋類別">${FEEDBACK_KINDS.map(([k, label], i) => `<button type="button" class="chip" data-kind="${k}" aria-pressed="${i === 0}">${label}</button>`).join('')}</div>
    <label>想說的話
      <textarea id="fb-text" rows="5" maxlength="2000" placeholder="例如：在哪個畫面、做了什麼、發生什麼事、希望怎麼改"></textarea>
    </label>
    <label class="check"><input type="checkbox" id="fb-diag" checked> 附上 App 版本、裝置與錯誤紀錄（不含任何健康資料或姓名）</label>
    <details class="howto"><summary>會附上的內容</summary><pre class="fb-preview" id="fb-preview"></pre></details>
    <p class="muted small">請不要在回饋中寫下身分證號、病歷或詳細的健康數值。</p>
    <div class="form-actions wrap">
      <button type="button" class="btn primary" id="btn-fb-share">用 LINE／分享傳送</button>
      ${formUrl ? '<button type="button" class="btn" id="btn-fb-form">開啟回饋表單</button>' : ''}
      <button type="button" class="btn" id="btn-fb-github">到 GitHub 回報（公開）</button>
    </div>`, () => {
    const preview = () => { $('#fb-preview').textContent = `${Feedback.deviceInfo()}\n\n${Feedback.errorText()}`; };
    preview();
    $('#fb-kinds').addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]');
      if (!b) return;
      $('#fb-kinds').querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    });
    $('#btn-fb-share').addEventListener('click', async () => {
      const r = await Line.shareText(feedbackText()).catch(() => 'cancelled');
      if (r === 'copied') toast('已複製回饋內容，可以貼到 LINE 或 Email 傳給開發者');
    });
    $('#btn-fb-form')?.addEventListener('click', async () => {
      await navigator.clipboard?.writeText(feedbackText()).catch(() => {});
      toast('已複製回饋內容，可以貼到表單裡');
      window.open(formUrl, '_blank', 'noopener');
    });
    $('#btn-fb-github').addEventListener('click', async () => {
      const title = ($('#fb-text').value.trim().split('\n')[0] || '意見回饋').slice(0, 60);
      const full = feedbackText();
      const { url, cut } = githubIssueUrl(title, full);
      if (cut) {
        // 網址太長 GitHub 會拒絕：完整內容先複製，網址裡只放開頭
        await navigator.clipboard?.writeText(full).catch(() => {});
        toast('內容較長，已複製完整內容；請在 GitHub 頁面貼上（取代被截斷的部分）');
      }
      window.open(url, '_blank', 'noopener');
    });
  });
}
