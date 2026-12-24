'use strict';

/* ---------- 照顧家人：漏藥、數值異常、多天沒有紀錄時提醒照顧者 ----------
 * 在照顧者自己的手機上設定要關心哪幾位成員（設定只存在這台裝置，不會同步，被照顧的人不會收到這些提醒）。
 * 家人用另一支手機記錄時，兩邊開啟同一個「雲端同步」帳號，資料同步過來後就會在照顧者的手機上判斷。
 * 判斷都在手機上進行，不會把資料傳給其他服務；App 完全關閉時無法即時判斷，下次打開或回到 App 時才會提醒。
 */
const CARE_DEFAULTS = { watch: [], missedHours: 2, idleDays: 3, abnormal: true };
const careSettings = () => ({ ...CARE_DEFAULTS, ...(local.care || {}) });

/** 需要照顧者注意的數值（比一般判讀的門檻寬，只在明顯異常時提醒） */
function careReading(e) {
  const v = e.values || {};
  switch (e.type) {
    case 'bp':
      if (v.sys > 180 || v.dia > 120) return { level: 'red', text: `血壓 ${v.sys}/${v.dia}，已達危急範圍` };
      if (v.sys >= 160 || v.dia >= 100) return { level: 'yellow', text: `血壓 ${v.sys}/${v.dia}，明顯偏高` };
      if (v.sys < 90) return { level: 'yellow', text: `血壓 ${v.sys}/${v.dia}，偏低` };
      return null;
    case 'glucose':
      if (v.value < 70) return { level: 'red', text: `血糖 ${v.value} mg/dL，低血糖` };
      if (v.value >= 300) return { level: 'red', text: `血糖 ${v.value} mg/dL，非常高` };
      return null;
    case 'temp':
      if (v.celsius >= 38) return { level: 'yellow', text: `體溫 ${v.celsius}°C，發燒` };
      if (v.celsius < 35) return { level: 'yellow', text: `體溫 ${v.celsius}°C，過低` };
      return null;
    case 'heart':
      if (v.bpm > 120 || v.bpm < 45) return { level: 'yellow', text: `心率 ${v.bpm} bpm，${v.bpm > 120 ? '偏快' : '偏慢'}` };
      return null;
    case 'pain':
      return v.score >= 8 ? { level: 'yellow', text: `疼痛 ${v.score} 分${v.site ? `（${v.site}）` : ''}` } : null;
    default:
      return null;
  }
}

const careHHMM = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/**
 * 目前需要照顧者注意的事：[{ key, pid, name, level: 'red'|'yellow', icon, title, detail, view }]
 * key 用來記錄「知道了」與避免重複通知。
 */
function careAlerts(now = new Date()) {
  const cfg = careSettings();
  const out = [];
  const t = now.getTime();
  const dismissed = local.careSeen || {};
  for (const pid of cfg.watch) {
    const p = getById('profiles', pid);
    if (!p) continue;
    const name = p.name;
    const push = (a) => { if (!dismissed[a.key]) out.push({ pid, name, ...a }); };

    // 1. 漏藥：預定時間過了 N 小時仍沒有記錄（24 小時內的時段）
    if (cfg.missedHours) {
      const y = new Date(now); y.setDate(y.getDate() - 1);
      const slots = [y, now].flatMap((d) => doseSlots(dateKey(d), pid)).filter((s) => {
        const at = slotDate(s.date, s.time).getTime();
        // 藥物新增之前的時段不算漏吃（例如下午才新增、早上 8 點的藥）
        const created = Date.parse(s.med.createdAt) || 0;
        return !s.log && at >= created && at <= t - cfg.missedHours * 3600e3 && at > t - 24 * 3600e3;
      });
      for (const s of slots) {
        const hours = Math.floor((t - slotDate(s.date, s.time).getTime()) / 3600e3);
        push({
          key: `dose:${s.id}`, level: 'yellow', icon: '💊', view: 'meds',
          title: `${s.date === dateKey(now) ? '' : '昨天 '}${s.time} 的${s.med.name}還沒有記錄`,
          detail: `已經過了 ${hours} 小時`,
        });
      }
    }

    // 2. 數值異常、復健紅旗（24 小時內記錄的）
    if (cfg.abnormal) {
      for (const e of live('entries')) {
        if (e.profileId !== pid) continue;
        const at = new Date(e.time).getTime();
        if (!(at > t - 24 * 3600e3 && at <= t + 60e3)) continue;
        const r = careReading(e);
        if (r) push({ key: `read:${e.id}`, level: r.level, icon: r.level === 'red' ? '🚨' : '⚠️', view: 'home', title: r.text, detail: `${careHHMM(at)} 記錄` });
      }
      for (const r of live('rehab')) {
        if (r.profileId !== pid || r.kind !== 'flags' || r.values?.type !== 'red') continue;
        const at = new Date(r.time).getTime();
        if (!(at > t - 48 * 3600e3)) continue;
        const flags = evalRedFlags(r.values.yes);
        if (!flags.tier) continue;
        push({
          key: `flag:${r.id}`, level: flags.tier === 'er' ? 'red' : 'yellow', icon: '🚩', view: 'rehab',
          title: flags.tier === 'er' ? '復健自我檢查出現需要立即就醫的警訊' : '復健自我檢查出現需要盡快就醫的警訊',
          detail: flags.items.map((i) => i.text).slice(0, 2).join('；'),
        });
      }
    }

    // 3. 多天沒有任何紀錄（之前 30 天內有在記錄的人才提醒）
    if (cfg.idleDays) {
      const own = ['entries', 'doses', 'rehab', 'exlogs'].flatMap((c) => live(c).filter((r) => r.profileId === pid));
      const last = own.reduce((m, r) => Math.max(m, r.updatedAt || 0), 0);
      if (last && t - last >= cfg.idleDays * 864e5 && t - last < 30 * 864e5) {
        const days = Math.floor((t - last) / 864e5);
        push({ key: `idle:${pid}:${days}`, level: 'yellow', icon: '🕒', view: 'home', title: `已經 ${days} 天沒有任何紀錄`, detail: '打個電話問候一下吧' });
      }
    }
  }
  const rank = { red: 0, yellow: 1 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

/** 傳給家人的關心訊息 */
function careMessage(a) {
  if (a.key.startsWith('dose:')) return `${a.name}，${a.title.replace('還沒有記錄', '')}吃了嗎？吃了記得在 App 按「已服用」喔！`;
  if (a.key.startsWith('idle:')) return `${a.name}，最近還好嗎？好幾天沒看到你的健康紀錄了。`;
  return `${a.name}，看到你 ${a.detail.replace(' 記錄', '')} 的紀錄：${a.title}。現在還好嗎？需要的話我陪你去看醫生。`;
}

/* ---------- 通知：每個提醒只通知一次 ---------- */
async function notifyCare(a) {
  const title = `${a.icon} ${a.name}：${a.title}`;
  if (Native.enabled) return Native.notifyNow(`care:${a.key}`, title, a.detail, { view: a.view, profileId: a.pid });
  if (notificationsSupported() && Notification.permission === 'granted') {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    // data：點通知時打開那位家人的頁面（sw.js 的 notificationclick 會讀取）
    const options = { body: a.detail, tag: `care:${a.key}`, icon: 'icon.svg', badge: 'icon.svg', data: { view: a.view, profileId: a.pid } };
    if (reg) await reg.showNotification(title, options); else new Notification(title, options);
  }
}

/** 定時檢查；有新的提醒時通知並回傳新的提醒 */
function checkCareAlerts(onNew) {
  if (!careSettings().watch.length) return [];
  const alerts = careAlerts();
  const notified = local.careNotified || {};
  const fresh = alerts.filter((a) => !notified[a.key]);
  if (!fresh.length) return [];
  const t = Date.now();
  for (const a of fresh) notified[a.key] = t;
  // 只保留 3 天內的紀錄
  local.careNotified = Object.fromEntries(Object.entries(notified).filter(([, v]) => t - v < 3 * 864e5));
  persistLocal();
  fresh.forEach((a) => notifyCare(a).catch((e) => console.warn(e)));
  onNew?.(fresh);
  return fresh;
}

function dismissCare(key) {
  const t = Date.now();
  local.careSeen = Object.fromEntries(Object.entries({ ...(local.careSeen || {}), [key]: t }).filter(([, v]) => t - v < 3 * 864e5));
  persistLocal();
}

/* ---------- 畫面 ---------- */
function renderHomeCare() {
  const box = $('#home-care');
  const alerts = careAlerts();
  box.classList.toggle('hidden', !alerts.length);
  if (!alerts.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h2 class="section-title">照顧家人</h2>` + alerts.map((a) => `
    <div class="card care-alert ${a.level}" data-key="${escapeHTML(a.key)}">
      <div class="care-head"><span class="icon" aria-hidden="true">${a.icon}</span>
        <div class="body"><div class="title">${escapeHTML(a.name)}：${escapeHTML(a.title)}</div>
        <div class="meta">${escapeHTML(a.detail)}</div></div></div>
      ${a.level === 'red' && a.key.startsWith('read:') ? '<p class="small care-urgent">若有胸痛、呼吸困難、意識不清、說話不清楚或一側無力，請立即撥打 119。</p>' : ''}
      <div class="form-actions wrap">
        <button type="button" class="btn small-btn primary" data-act="msg">傳訊息關心</button>
        <button type="button" class="btn small-btn" data-act="open">查看紀錄</button>
        <button type="button" class="btn small-btn ghost" data-act="ok">知道了</button>
      </div>
    </div>`).join('');
}

async function onCareAction(ev) {
  const btn = ev.target.closest('button[data-act]');
  const card = ev.target.closest('.care-alert');
  if (!btn || !card) return;
  const a = careAlerts().find((x) => x.key === card.dataset.key);
  if (!a) return renderHomeCare();
  if (btn.dataset.act === 'ok') { dismissCare(a.key); return renderHomeCare(); }
  if (btn.dataset.act === 'open') {
    if (a.pid !== local.currentProfileId) switchProfile(a.pid);
    renderProfileSwitch();
    return showView(a.view);
  }
  const r = await Line.shareText(careMessage(a)).catch(() => 'cancelled');
  if (r === 'copied') toast('已複製訊息，可以貼到 LINE 傳給家人');
}

function renderCareSettings() {
  const cfg = careSettings();
  const others = live('profiles');
  $('#care-section').classList.toggle('hidden', others.length < 2);
  $('#care-card').classList.toggle('hidden', others.length < 2);
  $('#care-watch').innerHTML = others.map((p) => `
    <label class="check"><input type="checkbox" value="${p.id}" ${cfg.watch.includes(p.id) ? 'checked' : ''}> ${escapeHTML(p.avatar || '')} ${escapeHTML(p.name)}</label>`).join('');
  $('#care-missed').value = String(cfg.missedHours);
  $('#care-idle').value = String(cfg.idleDays);
  $('#care-abnormal').checked = cfg.abnormal;
}

function saveCareSettings() {
  local.care = {
    watch: [...document.querySelectorAll('#care-watch input:checked')].map((i) => i.value),
    missedHours: Number($('#care-missed').value),
    idleDays: Number($('#care-idle').value),
    abnormal: $('#care-abnormal').checked,
  };
  persistLocal();
}
