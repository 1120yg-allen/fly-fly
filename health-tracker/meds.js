'use strict';

/* ---------- 服藥：排程、提醒、行事曆匯出 ---------- */
const WEEKDAYS = [[1, '一'], [2, '二'], [3, '三'], [4, '四'], [5, '五'], [6, '六'], [0, '日']];
const REMIND_WINDOW_MS = 2 * 3600e3; // 超過預定時間 2 小時就不再跳通知

const pad2 = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const doseId = (medId, date, time) => `${medId}@${date}T${time}`;
const slotDate = (date, time) => new Date(`${date}T${time}`);
const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
const tzFormatters = new Map();
/** 某個時區（IANA，例如 'Asia/Taipei'）某天幾點是哪一個時間點（毫秒）；沒有時區或時區無效時用這台裝置的時區 */
function zonedTime(date, time, tz) {
  if (!tz || tz === deviceTimeZone()) return slotDate(date, time).getTime();
  try {
    if (!tzFormatters.has(tz)) {
      tzFormatters.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    }
    const fmt = tzFormatters.get(tz);
    // 那個時區在時間點 t 和 UTC 差多少
    const offset = (t) => {
      const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, Number(x.value)]));
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
    };
    const wall = Date.parse(`${date}T${time}:00Z`);
    if (Number.isNaN(wall)) return slotDate(date, time).getTime();
    const guess = wall - offset(wall);
    return wall - offset(guess); // 第二次修正：處理日光節約時間切換前後
  } catch {
    return slotDate(date, time).getTime();
  }
}

/** 某位成員（或全部成員）在某一天的服藥時段 */
function doseSlots(date, profileId) {
  const day = slotDate(date, '00:00').getDay();
  const logs = new Map(live('doses').map((d) => [d.id, d]));
  const slots = [];
  for (const med of live('meds')) {
    if (profileId && med.profileId !== profileId) continue;
    if (med.active === false || !med.days.includes(day)) continue;
    if (med.startDate && date < med.startDate) continue;
    for (const time of med.times) {
      const id = doseId(med.id, date, time);
      slots.push({ id, med, date, time, log: logs.get(id) || null });
    }
  }
  return slots.sort((a, b) => a.time.localeCompare(b.time) || a.med.name.localeCompare(b.med.name));
}

function logDose(slot, status) {
  return upsert('doses', {
    id: slot.id, profileId: slot.med.profileId, medId: slot.med.id,
    date: slot.date, time: slot.time, status, at: Date.now(),
  });
}

function findSlot(id) {
  const m = /^(.+)@(\d{4}-\d\d-\d\d)T(\d\d:\d\d)$/.exec(id || '');
  if (!m) return null;
  return doseSlots(m[2]).find((s) => s.id === id) || null;
}

/** 近 N 天（不含尚未到的時段）的服藥率 */
function adherence(med, days = 7) {
  let due = 0, taken = 0;
  const now = Date.now();
  for (let i = 0; i < days; i++) {
    const d = new Date(); d.setDate(d.getDate() - i);
    for (const s of doseSlots(dateKey(d), med.profileId)) {
      if (s.med.id !== med.id || slotDate(s.date, s.time) > now) continue;
      due++;
      if (s.log?.status === 'taken') taken++;
    }
  }
  return { due, taken };
}

/* ---------- 提醒 ---------- */
function notificationsSupported() {
  return 'Notification' in window;
}

async function requestNotificationPermission() {
  if (!notificationsSupported()) return 'unsupported';
  return Notification.permission === 'default' ? Notification.requestPermission() : Notification.permission;
}

async function showReminder(slot) {
  const profile = getById('profiles', slot.med.profileId);
  const title = `💊 ${live('profiles').length > 1 && profile ? profile.name + '：' : ''}該吃藥了`;
  const body = `${slot.time} ${slot.med.name}${slot.med.dose ? '　' + slot.med.dose : ''}`;
  if (notificationsSupported() && Notification.permission === 'granted') {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    const options = { body, tag: slot.id, icon: 'icon.svg', badge: 'icon.svg', requireInteraction: true, data: { doseId: slot.id } };
    if (reg) {
      await reg.showNotification(title, { ...options, actions: [{ action: 'take', title: '✓ 已服用' }] });
    } else {
      new Notification(title, options);
    }
  }
  return { title, body };
}

/** 每 30 秒檢查一次；每個時段只提醒一次（記在這台裝置上） */
function checkReminders(onInAppReminder) {
  const now = Date.now();
  const today = dateKey(new Date());
  // 只保留今天與昨天的已通知紀錄
  const y = new Date(); y.setDate(y.getDate() - 1);
  const keep = [today, dateKey(y)];
  local.notified = Object.fromEntries(Object.entries(local.notified || {}).filter(([id]) => keep.some((k) => id.includes(`@${k}T`))));

  const due = [y, new Date()].flatMap((d) => doseSlots(dateKey(d))).filter((s) => {
    const t = slotDate(s.date, s.time).getTime();
    return !s.log && t <= now && now - t < REMIND_WINDOW_MS && !local.notified[s.id];
  });
  for (const slot of due) {
    local.notified[slot.id] = now;
    showReminder(slot).then((msg) => onInAppReminder?.(slot, msg)).catch((e) => console.warn(e));
  }
  if (due.length) persistLocal();
}

/* ---------- 匯出到手機行事曆（.ics） ----------
 * 網頁在背景被關掉後無法自行跳通知；匯入行事曆後由手機系統負責提醒，最可靠。
 */
function buildICS(meds, profileName) {
  const esc = (s) => String(s).replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const byday = { 0: 'SU', 1: 'MO', 2: 'TU', 3: 'WE', 4: 'TH', 5: 'FR', 6: 'SA' };
  const start = dateKey(new Date()).replace(/-/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//health-tracker//meds//ZH', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${esc('服藥提醒' + (profileName ? ' - ' + profileName : ''))}`];
  for (const med of meds) {
    if (med.active === false || !med.days.length) continue;
    const rule = med.days.length === 7 ? 'FREQ=DAILY' : `FREQ=WEEKLY;BYDAY=${med.days.map((d) => byday[d]).join(',')}`;
    const from = med.startDate && med.startDate.replace(/-/g, '') > start ? med.startDate.replace(/-/g, '') : start;
    for (const time of med.times) {
      const summary = `💊 ${profileName ? profileName + '：' : ''}${med.name}${med.dose ? ' ' + med.dose : ''}`;
      lines.push('BEGIN:VEVENT',
        `UID:${med.id}-${time.replace(':', '')}@health-tracker`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${from}T${time.replace(':', '')}00`,
        'DURATION:PT10M',
        `RRULE:${rule}`,
        `SUMMARY:${esc(summary)}`,
        ...(med.note ? [`DESCRIPTION:${esc(med.note)}`] : []),
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(summary)}`, 'TRIGGER:PT0M', 'END:VALARM',
        'END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/* ---------- 剩餘藥量與慢性處方箋 ----------
 * med.stock / stockDate / perDose：在 stockDate 那天剩 stock 顆，之後依「已服用」紀錄扣除
 * med.rx = { start, days, times, picked: [2, 3] }：第一次領藥日、每次天數、總共可領幾次、已領過第幾次
 * 慢箋第 2 次起，於前次給藥期間屆滿前 10 日內領藥。
 */
const dailyDoses = (med) => (med.times.length * med.days.length) / 7;

function medStock(med) {
  if (med.stock == null || med.stock === '') return null;
  const per = med.perDose || 1;
  const taken = live('doses').filter((d) => d.medId === med.id && d.status === 'taken' && d.date >= (med.stockDate || '')).length;
  const left = Math.max(0, Math.round((med.stock - taken * per) * 100) / 100);
  const perDay = dailyDoses(med) * per;
  const daysLeft = perDay ? Math.floor(left / perDay) : null;
  return { left, daysLeft, low: med.active !== false && daysLeft != null && daysLeft <= 7 };
}

function rxStatus(med, today = dateKey(new Date())) {
  const rx = med.rx;
  if (!rx?.start || !rx.days || !(rx.times >= 2)) return null;
  const picked = rx.picked || [];
  const refills = [];
  for (let k = 2; k <= rx.times; k++) {
    const end = addDays(rx.start, (k - 1) * rx.days - 1); // 前一次的藥最後一天
    refills.push({ n: k, from: addDays(end, -9), to: end, picked: picked.includes(k) });
  }
  const lastDay = addDays(rx.start, rx.times * rx.days - 1);
  const pending = refills.filter((r) => !r.picked);
  return {
    refills, lastDay,
    open: pending.find((r) => today >= r.from && today <= r.to) || null,
    next: pending.find((r) => today < r.from) || null,
    missed: pending.find((r) => today > r.to) || null,
    // 最後一次的藥快吃完：提醒回診開新的處方
    revisit: !pending.some((r) => today <= r.to) && today >= addDays(lastDay, -10) && today <= lastDay,
    finished: today > lastDay,
  };
}

/** 需要處理的領藥與補藥事項 */
function medSupplyAlerts(pid) {
  const out = [];
  for (const med of live('meds').filter((m) => m.profileId === pid && m.active !== false)) {
    const rx = rxStatus(med);
    if (rx?.open) out.push({ med, kind: 'rx', text: `${med.name}：慢箋第 ${rx.open.n} 次可以領藥了（${fmtMD(rx.open.to)} 前）`, refill: rx.open.n });
    else if (rx?.missed) out.push({ med, kind: 'missed', text: `${med.name}：慢箋第 ${rx.missed.n} 次的領藥期限已過（${fmtMD(rx.missed.to)}），請洽藥局或醫師` });
    else if (rx?.revisit) out.push({ med, kind: 'revisit', text: `${med.name}：慢箋的藥 ${fmtMD(rx.lastDay)} 吃完，記得回診開藥` });
    const st = medStock(med);
    if (st?.low && !rx?.open) out.push({ med, kind: 'stock', text: `${med.name}：剩 ${st.left} 顆，約 ${st.daysLeft} 天，記得補藥` });
  }
  return out;
}
const fmtMD = (date) => { const [, m, d] = date.split('-').map(Number); return `${m}/${d}`; };

/** 手機 App 預先排程：慢箋可領藥的第一天與藥量不足時，早上 9 點提醒 */
function medSupplyReminderItems(horizonDays) {
  const items = [];
  const now = Date.now();
  const today = dateKey(new Date());
  const multi = live('profiles').length > 1;
  for (const med of live('meds').filter((m) => m.active !== false)) {
    const p = getById('profiles', med.profileId);
    const who = multi && p ? p.name + '：' : '';
    const rx = rxStatus(med);
    for (const r of rx?.refills || []) {
      const at = slotDate(r.from, '09:00');
      if (r.picked || at <= now || at - now > horizonDays * 864e5) continue;
      items.push({ key: `rx:${med.id}@${r.from}T09:00`, at, extra: { view: 'meds', profileId: med.profileId },
        title: `💊 ${who}慢箋可以領藥了`, body: `${med.name}（第 ${r.n} 次，${fmtMD(r.to)} 前）` });
    }
    const st = medStock(med);
    if (st?.low) {
      const date = slotDate(today, '09:00') > now ? today : addDays(today, 1);
      items.push({ key: `stock:${med.id}@${date}T09:00`, at: slotDate(date, '09:00'), extra: { view: 'meds', profileId: med.profileId },
        title: `💊 ${who}藥快吃完了`, body: `${med.name} 剩約 ${st.daysLeft} 天，記得補藥或回診` });
    }
  }
  return items;
}

/** 記錄已領藥：有在追蹤藥量時，自動加上這次領到的數量 */
function markRefillPicked(med, n) {
  const rx = { ...med.rx, picked: [...new Set([...(med.rx.picked || []), n])] };
  const st = medStock(med);
  const add = st ? Math.round(med.rx.days * dailyDoses(med) * (med.perDose || 1)) : 0;
  return upsert('meds', { ...med, rx, ...(st ? { stock: st.left + add, stockDate: dateKey(new Date()) } : {}) });
}

/* ---------- 需要時才吃的藥（prn） ----------
 * med.prn = true：沒有固定時間，不會提醒；med.prnMax 一天最多幾次、med.prnGap 至少間隔幾小時（都可不填）
 * 每次服用記成一筆 dose（status: taken），剩餘藥量會一起扣除
 */
function prnStatus(med, now = new Date()) {
  const today = dateKey(now);
  const logs = live('doses').filter((d) => d.medId === med.id && d.status === 'taken').sort((a, b) => b.at - a.at);
  const todayCount = logs.filter((d) => d.date === today).length;
  const last = logs[0] || null;
  const hoursSince = last ? (now.getTime() - last.at) / 3600e3 : null;
  const weekFrom = dateKey(new Date(now.getTime() - 6 * 864e5));
  return {
    todayCount, last, hoursSince,
    week: logs.filter((d) => d.date >= weekFrom).length,
    overMax: !!med.prnMax && todayCount >= med.prnMax,
    tooSoon: !!med.prnGap && hoursSince != null && hoursSince < med.prnGap,
  };
}

/** 某段期間用了幾次 */
const prnCount = (med, fromDate) => live('doses').filter((d) => d.medId === med.id && d.status === 'taken' && d.date >= fromDate).length;

function logPrnDose(med, now = new Date()) {
  const date = dateKey(now);
  const time = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  return upsert('doses', { id: `${med.id}@${date}T${time}#${now.getTime() % 100000}`, profileId: med.profileId, medId: med.id, date, time, status: 'taken', at: now.getTime(), prn: true });
}

/** 藥名輸入建議：台灣常見慢性病與常備藥的學名（只當輸入建議，不代表用藥建議） */
const MED_SUGGESTIONS = [
  'Amlodipine（降血壓）', 'Losartan（降血壓）', 'Valsartan（降血壓）', 'Bisoprolol（降血壓、心跳）', 'Hydrochlorothiazide（利尿降壓）',
  'Metformin（降血糖）', 'Glimepiride（降血糖）', 'Linagliptin（降血糖）', 'Empagliflozin（降血糖）', 'Dapagliflozin（降血糖）', '胰島素',
  'Atorvastatin（降血脂）', 'Rosuvastatin（降血脂）', 'Ezetimibe（降血脂）', 'Aspirin（阿斯匹靈）', 'Clopidogrel（抗血小板）',
  'Allopurinol（降尿酸）', 'Febuxostat（降尿酸）', 'Levothyroxine（甲狀腺素）', 'Omeprazole（胃藥）', 'Esomeprazole（胃藥）',
  'Acetaminophen（普拿疼、止痛退燒）', 'Ibuprofen（止痛消炎）', 'Naproxen（止痛消炎）', 'Celecoxib（止痛消炎）',
  'Zolpidem（助眠）', 'Alprazolam（抗焦慮）', 'Cetirizine（抗過敏）', 'Loratadine（抗過敏）',
  '維生素 D', '鈣片', '魚油', '葉酸', '鐵劑', 'B 群',
];

/* ---------- 藥名建議：食藥署「未註銷藥品許可證」公開資料 ----------
 * drug-names.json 由 tests/drug-names.cjs 從食藥署開放資料產生：{ source, date, items: [[中文品名, 英文品名, 主成分, 劑型], …] }。
 * 第一次在藥名欄位打字時才下載（之後離線也能用）；沒有這個檔案時只用上面的常見名稱。
 */
let drugNames = null;
function loadDrugNames() {
  drugNames ||= fetch('drug-names.json').then((r) => (r.ok ? r.json() : null)).then((d) => d?.items || []).catch(() => []);
  return drugNames;
}

/** 依輸入的文字找藥名（中文品名、英文品名或主成分都可以），回傳 [{ value, label }]，最多 limit 筆 */
async function suggestDrugs(q, limit = 20) {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const items = await loadDrugNames();
  const out = [];
  const seen = new Set();
  const push = (value, label) => { if (!seen.has(value)) { seen.add(value); out.push({ value, label }); } };
  for (const name of MED_SUGGESTIONS) if (name.toLowerCase().includes(s)) push(name, '常見名稱');
  // 開頭符合的排前面
  const hits = items.filter(([zh, en, ing]) => zh.toLowerCase().includes(s) || en.toLowerCase().includes(s) || ing.toLowerCase().includes(s));
  hits.sort((a, b) => Number(!(a[0].toLowerCase().startsWith(s) || a[1].toLowerCase().startsWith(s))) - Number(!(b[0].toLowerCase().startsWith(s) || b[1].toLowerCase().startsWith(s))));
  for (const [zh, en, ing, form] of hits) {
    if (out.length >= limit) break;
    push(zh, [en, ing, form].filter(Boolean).join('・'));
  }
  return out.slice(0, limit);
}
