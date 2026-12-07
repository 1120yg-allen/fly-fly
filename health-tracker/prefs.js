'use strict';

/* ---------- 顯示設定（只屬於這台裝置）----------
 * local.prefs = { large: 大字模式, modules: { meds, rehab, labs, advice }, onboarded }
 * 隱藏功能只會隱藏分頁與總覽卡片，資料與提醒都不受影響。
 */
const MODULES = [
  ['meds', '💊 服藥提醒', '藥物、服藥時間、慢性處方箋領藥'],
  ['rehab', '🧘 復健', '居家運動、疼痛、評估、與物理治療師分享'],
  ['labs', '🧪 檢驗報告', '拍照辨識健檢或抽血報告'],
  ['advice', '💡 健康建議', '每月回顧與飲食、睡眠、運動建議'],
];

const prefs = () => ({ large: false, onboarded: false, ...(local.prefs || {}), modules: { meds: true, rehab: true, labs: true, advice: true, ...(local.prefs?.modules || {}) } });

function setPrefs(patch) {
  local.prefs = { ...prefs(), ...patch };
  persistLocal();
  applyPrefs();
}

const moduleOn = (key) => prefs().modules[key] !== false;

function enableModule(key) {
  if (!moduleOn(key)) setPrefs({ modules: { ...prefs().modules, [key]: true } });
}

function applyPrefs() {
  const p = prefs();
  const root = document.documentElement;
  root.classList.toggle('large-text', p.large);
  for (const [key] of MODULES) root.classList.toggle(`hide-${key}`, p.modules[key] === false);
  // 目前所在的分頁被隱藏時，回到總覽
  const tab = document.querySelector('.tabbar button.active');
  if (tab && getComputedStyle(tab).display === 'none' && typeof showView === 'function') showView('home');
}

function renderPrefsSettings() {
  const p = prefs();
  $('#st-large').checked = p.large;
  for (const [key] of MODULES) $(`#st-mod-${key}`).checked = p.modules[key] !== false;
}

function moduleChecksHTML(prefix, values) {
  return MODULES.map(([key, label, desc]) => `
    <label class="check module-check"><input type="checkbox" id="${prefix}-${key}" ${values[key] !== false ? 'checked' : ''}>
      <span><strong>${label}</strong><br><span class="muted small">${desc}</span></span></label>`).join('');
}

/** 第一次使用：選擇要用的功能與字體大小 */
function showOnboarding() {
  const p = prefs();
  openSheet('歡迎使用', '健康紀錄', `
    <p class="small">記錄血壓、血糖、體重、睡眠與運動，資料只存在你的手機。先選擇你要用的功能，用不到的可以先隱藏，之後隨時能在「設定」打開。</p>
    <div class="form onboarding">
      ${moduleChecksHTML('ob', p.modules)}
      <label class="check module-check"><input type="checkbox" id="ob-large" ${p.large ? 'checked' : ''}>
        <span><strong>🔠 大字模式</strong><br><span class="muted small">放大文字與按鈕，看得更清楚</span></span></label>
    </div>
    <div class="form-actions"><button type="button" id="btn-ob-done" class="btn primary">開始使用</button></div>`, () => {
    $('#ob-large').addEventListener('change', (e) => setPrefs({ large: e.target.checked }));
    $('#btn-ob-done').addEventListener('click', () => {
      const modules = Object.fromEntries(MODULES.map(([key]) => [key, $(`#ob-${key}`).checked]));
      setPrefs({ modules, onboarded: true });
      $('#info-sheet').close();
    });
  });
  // 用其他方式關閉時也算完成，不會每次開啟都出現
  $('#info-sheet').addEventListener('close', () => { if (!prefs().onboarded) setPrefs({ onboarded: true }); }, { once: true });
}

function bindPrefs() {
  $('#st-modules').innerHTML = moduleChecksHTML('st-mod', prefs().modules);
  $('#st-large').addEventListener('change', (e) => setPrefs({ large: e.target.checked }));
  for (const [key] of MODULES) {
    $(`#st-mod-${key}`).addEventListener('change', (e) => setPrefs({ modules: { ...prefs().modules, [key]: e.target.checked } }));
  }
  applyPrefs();
  // 已經有資料的舊使用者不再詢問
  const hasData = COLLECTIONS.some((c) => c !== 'profiles' && live(c).length);
  if (!prefs().onboarded) {
    if (hasData) setPrefs({ onboarded: true });
    else showOnboarding();
  }
}
