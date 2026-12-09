'use strict';

/* ---------- 物理治療／復健：資料、提醒與分享連結 ----------
 * 資料（都會同步、備份）：
 *   exercises：居家運動計畫 { name, sets, reps, holdSec, perDay, days[], startDate, endDate, note, video, active, planCase }
 *   exlogs：每項運動每天完成幾回 { exerciseId, date, count }，id = exerciseId@date
 *   rehab：評估（kind=assess）、治療紀錄（session）、紅黃旗檢查（flags）
 *   entries type=pain：疼痛紀錄
 *   profile.rehab：提醒時間、治療師、下次回診；key 是個案自己的回報代號，caseKey 是治療師端記住的個案代號
 * 治療師與個案之間不經過伺服器：計畫與回報壓縮後放在連結的 # 後面，網站伺服器收不到這段內容。
 */

const REHAB_PUBLIC_BASE = 'https://1120yg-allen.github.io/fly-fly/health-tracker/';
const REHAB_LINK_MAX = 4000; // LINE 訊息有字數上限，連結保持在 4000 字以內
const REHAB_DEFAULT_TIMES = { 1: ['09:00'], 2: ['09:00', '20:00'], 3: ['09:00', '14:00', '20:00'] };
const SIDE_TEXT = { L: '左', R: '右' };

const weekdayOf = (date) => new Date(`${date}T12:00`).getDay();
const addDays = (date, n) => { const d = new Date(`${date}T12:00`); d.setDate(d.getDate() + n); return dateKey(d); };
const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00`) - new Date(`${a}T12:00`)) / 864e5);
const daysMask = (days) => days.reduce((m, d) => m | (1 << d), 0);
const maskDays = (m) => [0, 1, 2, 3, 4, 5, 6].filter((d) => m & (1 << d));
const safeUrl = (u) => (/^https?:\/\/[^\s"'<>]+$/i.test(u || '') ? u : '');

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/* ---------- 居家運動 ---------- */
const rehabExercises = (pid) => live('exercises').filter((x) => x.profileId === pid);
const activeExercises = (pid) => rehabExercises(pid).filter((x) => x.active !== false);

function exerciseActiveOn(x, date) {
  return x.active !== false && (x.days || []).includes(weekdayOf(date))
    && (!x.startDate || date >= x.startDate) && (!x.endDate || date <= x.endDate);
}

/** exerciseId@date → 完成回數 */
function exlogMap(pid) {
  return new Map(live('exlogs').filter((l) => l.profileId === pid).map((l) => [l.id, l.count || 0]));
}

function rehabDay(pid, date) {
  const logs = exlogMap(pid);
  return rehabExercises(pid).filter((x) => exerciseActiveOn(x, date))
    .map((x) => ({ x, done: logs.get(`${x.id}@${date}`) || 0, target: x.perDay || 1 }));
}

/** 完成或取消一回；fb = { p: 運動時疼痛 0–10, d: 'easy' | 'ok' | 'hard' }（跟著做計時後填寫） */
function logExercise(x, date, delta, fb = null) {
  const id = `${x.id}@${date}`;
  const old = getById('exlogs', id);
  const count = Math.max(0, Math.min(x.perDay || 1, (old?.count || 0) + delta));
  const fbs = [...(old?.fb || []), ...(fb ? [{ ...fb, at: Date.now() }] : [])].slice(-5);
  return upsert('exlogs', { id, profileId: x.profileId, exerciseId: x.id, date, count, at: Date.now(), ...(fbs.length ? { fb: fbs } : {}) });
}

const DIFFICULTY = [['easy', '太簡單'], ['ok', '剛好'], ['hard', '太難']];

/** 某項運動在 from 之後的感受回報：{ pain: 平均疼痛, d: [太簡單, 剛好, 太難] 次數, last } */
function exerciseFeedback(x, from = '') {
  const fbs = live('exlogs').filter((l) => l.exerciseId === x.id && l.date >= from && l.fb).flatMap((l) => l.fb);
  if (!fbs.length) return x.fbReport && x.fbReport.at && from <= dateKey(new Date(x.fbReport.at)) ? { ...x.fbReport, last: null } : null;
  const pains = fbs.map((f) => f.p).filter((p) => p != null);
  return {
    pain: pains.length ? Math.round((pains.reduce((a, b) => a + b, 0) / pains.length) * 10) / 10 : null,
    d: DIFFICULTY.map(([k]) => fbs.filter((f) => f.d === k).length),
    last: fbs.sort((a, b) => a.at - b.at)[fbs.length - 1],
  };
}

/** from～to（含）有排定的日子裡，完成幾回／應做幾回 */
function rehabAdherence(pid, from, to) {
  const logs = exlogMap(pid);
  const per = new Map();
  let done = 0, target = 0;
  for (const x of rehabExercises(pid)) {
    let d = 0, t = 0;
    for (let k = from; k <= to; k = addDays(k, 1)) {
      if (!exerciseActiveOn(x, k)) continue;
      t += x.perDay || 1;
      d += Math.min(logs.get(`${x.id}@${k}`) || 0, x.perDay || 1);
    }
    if (t) per.set(x.id, { done: d, target: t });
    done += d;
    target += t;
  }
  return { done, target, rate: target ? done / target : null, per };
}

function exerciseDetail(x) {
  return [x.sets && `${x.sets} 組`, x.reps && `每組 ${x.reps} 下`, x.holdSec && `每下停 ${x.holdSec} 秒`,
    (x.perDay || 1) > 1 && `一天 ${x.perDay} 回`].filter(Boolean).join(' · ');
}

/* ---------- 疼痛、評估、檢查 ---------- */
const painEntries = (pid) => live('entries').filter((e) => e.profileId === pid && e.type === 'pain').sort((a, b) => a.time.localeCompare(b.time));
const rehabRecords = (pid, kind) => live('rehab').filter((r) => r.profileId === pid && r.kind === kind).sort((a, b) => a.time.localeCompare(b.time));
const latestFlags = (pid, type) => rehabRecords(pid, 'flags').filter((r) => r.values.type === type).pop() || null;

/** 依「項目｜左右｜名稱」分組的評估紀錄（由舊到新） */
function assessSeries(records) {
  const map = new Map();
  for (const r of records) {
    const v = r.values;
    const k = [v.test, v.side || '', v.label || ''].join('|');
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

function assessName(v) {
  const t = REHAB_TEST[v.test];
  const base = v.test === 'custom' || !t ? v.label || '自訂項目' : t.name + (v.label ? `：${v.label}` : '');
  return base + (v.side ? `（${SIDE_TEXT[v.side]}）` : '');
}
const assessUnit = (v) => (v.test === 'custom' ? v.unit || '' : REHAB_TEST[v.test]?.unit || '');
const assessDir = (v) => (v.test === 'custom' ? v.dir || 'up' : REHAB_TEST[v.test]?.dir || 'up');

function assessInterp(v, profile) {
  const t = REHAB_TEST[v.test];
  return t?.interp ? t.interp(Number(v.value), profile || {}) : null;
}

/** 和第一次相比：{ text, better: true | false | null } */
function assessChange(first, last) {
  const diff = Math.round((Number(last.value) - Number(first.value)) * 100) / 100;
  if (!diff) return { text: '持平', better: null };
  const better = assessDir(last) === 'up' ? diff > 0 : diff < 0;
  return { text: `${diff > 0 ? '+' : ''}${diff} ${assessUnit(last)}`.trim(), better };
}

function evalRedFlags(keys) {
  const items = (keys || []).map((k) => RED_FLAG[k]).filter(Boolean);
  const tier = ['er', 'soon', 'tell'].find((t) => items.some((i) => i.tier === t)) || null;
  return { tier, items };
}

function evalYellowFlags(keys) {
  const items = (keys || []).map((k) => YELLOW_FLAG[k]).filter(Boolean);
  return { count: items.length, mood: items.some((i) => i.mood), level: items.length >= 4 ? 'high' : items.length ? 'some' : 'none', items };
}

/* ---------- 成員的復健設定 ---------- */
function updateRehabMeta(pid, patch) {
  const p = getById('profiles', pid);
  return p ? upsert('profiles', { ...p, rehab: { ...(p.rehab || {}), ...patch } }) : null;
}

/** 個案自己的回報代號（第一次回報時產生） */
function rehabKey(pid) {
  const p = getById('profiles', pid);
  if (p.rehab?.key) return p.rehab.key;
  const key = uid().slice(-10);
  updateRehabMeta(pid, { key });
  return key;
}

function rehabTimes(p) {
  const rs = p.rehab || {};
  if (rs.times?.length) return rs.times;
  const maxPer = Math.max(1, ...activeExercises(p.id).map((x) => x.perDay || 1));
  return REHAB_DEFAULT_TIMES[Math.min(3, maxPer)];
}

/* ---------- 提醒 ---------- */
const listNames = (xs) => xs.slice(0, 3).map((x) => x.name).join('、') + (xs.length > 3 ? ` 等 ${xs.length} 項` : '');

/** 某天還沒做完的運動 */
function rehabDueOn(p, date, logs = exlogMap(p.id)) {
  return activeExercises(p.id).filter((x) => exerciseActiveOn(x, date) && (logs.get(`${x.id}@${date}`) || 0) < (x.perDay || 1));
}

/** 手機 App 預先排程用：未來 horizonDays 天的居家運動與回診提醒 */
function rehabReminderItems(horizonDays) {
  const items = [];
  const now = Date.now();
  const today = dateKey(new Date());
  const multi = live('profiles').length > 1;
  for (const p of live('profiles')) {
    const rs = p.rehab || {};
    if (rs.remind === false) continue;
    const who = multi ? p.name + '：' : '';
    const logs = exlogMap(p.id);
    for (let i = 0; i < horizonDays; i++) {
      const date = addDays(today, i);
      const due = rehabDueOn(p, date, logs);
      if (!due.length) continue;
      for (const time of rehabTimes(p)) {
        const at = slotDate(date, time);
        if (at <= now) continue;
        items.push({ key: `rehab:${p.id}@${date}T${time}`, at, extra: { view: 'rehab', profileId: p.id },
          title: `🧘 ${who}該做居家運動了`, body: listNames(due) });
      }
    }
    if (rs.nextVisit) {
      const at = slotDate(addDays(rs.nextVisit, -1), '20:00');
      if (at > now && at - now < horizonDays * 864e5) {
        items.push({ key: `visit:${p.id}@${rs.nextVisit}`, at, extra: { view: 'rehab', profileId: p.id },
          title: `📅 ${who}明天要回診`, body: '記得帶健保卡；可以先在「復健」頁預覽報告，給治療師看。' });
      }
    }
  }
  return items;
}

/** 網頁版：App 開著時，到了提醒時間跳出通知（每個時段只提醒一次） */
function checkRehabReminders(onRemind) {
  const now = Date.now();
  const today = dateKey(new Date());
  const multi = live('profiles').length > 1;
  let changed = false;
  for (const p of live('profiles')) {
    if (p.rehab?.remind === false) continue;
    for (const time of rehabTimes(p)) {
      const key = `rehab:${p.id}@${today}T${time}`;
      const t = slotDate(today, time).getTime();
      if (t > now || now - t >= REMIND_WINDOW_MS || local.notified?.[key]) continue;
      const due = rehabDueOn(p, today);
      if (!due.length) continue;
      local.notified = { ...(local.notified || {}), [key]: now };
      changed = true;
      const msg = { title: `🧘 ${multi ? p.name + '：' : ''}該做居家運動了`, body: listNames(due) };
      if (notificationsSupported() && Notification.permission === 'granted') {
        const opts = { body: msg.body, tag: key, icon: 'icon.svg', badge: 'icon.svg', data: { view: 'rehab', profileId: p.id } };
        (async () => {
          const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
          if (reg) await reg.showNotification(msg.title, opts); else new Notification(msg.title, opts);
        })().catch((e) => console.warn(e));
      }
      onRemind?.(msg);
    }
  }
  if (changed) persistLocal();
}

/** 匯出到手機行事曆：每個提醒時間一個重複事件 */
function buildRehabICS(p) {
  const esc = (s) => String(s).replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const byday = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const exs = activeExercises(p.id);
  const days = [...new Set(exs.flatMap((x) => x.days || []))].sort();
  const start = dateKey(new Date()).replace(/-/g, '');
  const name = live('profiles').length > 1 ? p.name : '';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//health-tracker//rehab//ZH', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${esc('居家運動' + (name ? ' - ' + name : ''))}`];
  if (days.length) {
    const rule = days.length === 7 ? 'FREQ=DAILY' : `FREQ=WEEKLY;BYDAY=${days.map((d) => byday[d]).join(',')}`;
    const summary = `🧘 ${name ? name + '：' : ''}居家運動`;
    const desc = exs.map((x) => `${x.name}${exerciseDetail(x) ? '（' + exerciseDetail(x) + '）' : ''}`).join('\n');
    for (const time of rehabTimes(p)) {
      lines.push('BEGIN:VEVENT', `UID:rehab-${p.id}-${time.replace(':', '')}@health-tracker`, `DTSTAMP:${stamp}`,
        `DTSTART:${start}T${time.replace(':', '')}00`, 'DURATION:PT20M', `RRULE:${rule}`,
        `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc(desc)}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(summary)}`, 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
    }
  }
  const nv = p.rehab?.nextVisit;
  if (nv && nv >= dateKey(new Date())) {
    lines.push('BEGIN:VEVENT', `UID:visit-${p.id}-${nv}@health-tracker`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${nv.replace(/-/g, '')}`, `SUMMARY:${esc(`📅 ${name ? name + '：' : ''}復健回診`)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc('明天要回診')}`, 'TRIGGER:-PT4H', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/* ---------- 分享連結：壓縮後放在 # 後面 ---------- */
const b64url = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function packData(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (typeof CompressionStream !== 'function') return 'j' + b64url(bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return 'z' + b64url(new Uint8Array(await new Response(stream).arrayBuffer()));
}

async function unpackData(s) {
  let bytes;
  try { bytes = unb64url(s.slice(1)); } catch { throw new Error('連結不完整，請確認複製了整段連結'); }
  if (s[0] === 'z') {
    if (typeof DecompressionStream !== 'function') throw new Error('這個瀏覽器太舊，無法開啟連結，請更新後再試');
    try {
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    } catch { throw new Error('連結不完整，請確認複製了整段連結'); }
  } else if (s[0] !== 'j') {
    throw new Error('連結格式不正確');
  }
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new Error('連結內容無法讀取'); }
}

/** 從網址或貼上的文字中找出計畫（#p=）或回報（#r=）連結 */
function parseRehabLink(text) {
  const m = /#([pr])=([A-Za-z0-9_-]+)/.exec(text || '');
  return m ? { kind: m[1] === 'p' ? 'plan' : 'report', payload: m[2] } : null;
}

/** 手機 App 內的網址是本機網址，分享時改用公開網址 */
function rehabLinkBase() {
  return Native.enabled || !/^https?:$/.test(location.protocol) ? REHAB_PUBLIC_BASE : new URL('.', location.href).href;
}

const cleanStr = (s, n) => String(s ?? '').slice(0, n);
const cleanNum = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : 0; };
const cleanId = (s) => cleanStr(s, 40).replace(/[^\w~-]/g, '');
const cleanDate = (s) => (/^\d{4}-\d\d-\d\d$/.test(s) ? s : '');
const cleanArr = (a, n) => (Array.isArray(a) ? a.filter(Array.isArray).slice(0, n) : []);

/* 計畫（治療師 → 個案） */
function buildPlan(pid) {
  const p = getById('profiles', pid);
  const rs = p.rehab || {};
  return {
    v: 1, c: pid, th: local.therapist?.name || '', n: p.name, t: Date.now(), nv: rs.nextVisit || '', m: rs.message || '', tm: rs.times || [],
    x: activeExercises(pid).map((x) => [x.id, x.name, x.sets || 0, x.reps || 0, x.holdSec || 0, x.perDay || 1, daysMask(x.days || []), x.note || '', x.video || '']),
  };
}

function readPlan(o) {
  if (!isObj(o) || o.v !== 1 || !Array.isArray(o.x)) throw new Error('連結內容不完整');
  return {
    caseId: cleanId(o.c), therapist: cleanStr(o.th, 40), name: cleanStr(o.n, 40), at: cleanNum(o.t, 0, 1e14),
    nextVisit: cleanDate(o.nv), message: cleanStr(o.m, 300),
    times: (Array.isArray(o.tm) ? o.tm : []).filter((t) => /^\d\d:\d\d$/.test(t)).slice(0, 3),
    exercises: cleanArr(o.x, 30).map(([id, name, sets, reps, hold, perDay, mask, note, video]) => ({
      id: cleanId(id), name: cleanStr(name, 40), sets: cleanNum(sets, 0, 99), reps: cleanNum(reps, 0, 999), holdSec: cleanNum(hold, 0, 3600),
      perDay: cleanNum(perDay, 1, 3) || 1, days: maskDays(cleanNum(mask, 0, 127)), note: cleanStr(note, 300), video: safeUrl(cleanStr(video, 300)),
    })).filter((x) => x.id && x.name),
  };
}

async function rehabPlanLink(pid) {
  const link = `${rehabLinkBase()}#p=${await packData(buildPlan(pid))}`;
  if (link.length > REHAB_LINK_MAX) throw new Error('運動項目或說明文字太多，無法放進一個連結，請縮短動作重點');
  return link;
}

/** 個案端：匯入治療師的計畫。同一位治療師的新計畫會取代舊計畫（舊項目改為停止） */
function importPlan(plan, pid) {
  const today = dateKey(new Date());
  const existing = rehabExercises(pid);
  const ids = new Set();
  const recs = [];
  for (const x of plan.exercises) {
    let id = x.id;
    // 治療師在同一台裝置上測試時，避免覆蓋到治療師自己的個案資料
    if (db.exercises.some((r) => r.id === id && r.profileId !== pid)) id = `${x.id}~${pid.slice(-6)}`;
    ids.add(id);
    const old = existing.find((r) => r.id === id);
    recs.push({ ...(old || { createdAt: new Date().toISOString(), startDate: today }), ...x, id, profileId: pid, active: true, planCase: plan.caseId });
  }
  for (const r of existing) {
    if (plan.caseId && r.planCase === plan.caseId && !ids.has(r.id) && r.active !== false) recs.push({ ...r, active: false });
  }
  upsertMany('exercises', recs);
  const p = getById('profiles', pid);
  const rs = p.rehab || {};
  const maxPer = Math.max(1, ...plan.exercises.map((x) => x.perDay));
  updateRehabMeta(pid, {
    therapist: plan.therapist, caseId: plan.caseId, message: plan.message, planAt: plan.at,
    nextVisit: plan.nextVisit || rs.nextVisit || '',
    times: rs.times?.length ? rs.times : plan.times.length ? plan.times : REHAB_DEFAULT_TIMES[Math.min(3, maxPer)],
  });
  return plan.exercises.length;
}

/* 回報（個案 → 治療師）：最近 days 天，日期以「第幾天」表示以縮短連結 */
function buildReport(pid, days = 28) {
  const p = getById('profiles', pid);
  const rs = p.rehab || {};
  const to = dateKey(new Date());
  const from = addDays(to, -(days - 1));
  const idx = (time) => daysBetween(from, time.slice(0, 10));
  const logs = exlogMap(pid);

  const x = [];
  for (const e of rehabExercises(pid)) {
    let counts = '', any = false;
    for (let i = 0; i < days; i++) {
      const d = addDays(from, i);
      const c = Math.min(9, logs.get(`${e.id}@${d}`) || 0);
      if (c) any = true;
      counts += exerciseActiveOn(e, d) || c ? String(c) : '-';
    }
    const fb = exerciseFeedback(e, from);
    if (e.active !== false || any) x.push([e.id, e.name, e.sets || 0, e.reps || 0, e.holdSec || 0, e.perDay || 1, counts, fb?.pain ?? -1, fb ? fb.d : 0]);
  }
  const pain = painEntries(pid).filter((e) => e.time.slice(0, 10) >= from).map((e) => {
    const [h, m] = e.time.slice(11, 16).split(':').map(Number);
    return [idx(e.time), h * 60 + m, e.values.score, e.values.site || '', e.values.context || ''];
  });
  const assess = [...assessSeries(rehabRecords(pid, 'assess')).values()].flatMap((recs) => recs.slice(-6)).map((r) => {
    const v = r.values;
    return [idx(r.time), v.test, v.side || '', v.value, v.label || '', v.test === 'custom' ? [v.unit || '', v.dir || 'up'] : 0];
  });
  const sessions = rehabRecords(pid, 'session').filter((r) => r.time.slice(0, 10) >= from).map((r) => {
    const v = r.values;
    return [idx(r.time), v.kind || '', (v.items || []).join('、'), v.before ?? '', v.after ?? '', v.note || ''];
  });
  const flags = ['red', 'yellow'].map((type) => latestFlags(pid, type)).filter(Boolean)
    .map((r) => [idx(r.time), r.values.type === 'red' ? 'r' : 'y', (r.values.yes || []).join(',')]);
  return {
    v: 1, k: rehabKey(pid), c: rs.caseId || '', n: p.name, sx: p.sex || '', by: p.birthYear || 0, t: Date.now(),
    d: from, w: days, nv: rs.nextVisit || '', th: rs.therapist || '', x, p: pain, a: assess, s: sessions, f: flags,
  };
}

function readReport(o) {
  if (!isObj(o) || o.v !== 1 || !cleanDate(o.d)) throw new Error('連結內容不完整');
  const days = cleanNum(o.w, 1, 60);
  const ctxKeys = new Set(PAIN_CONTEXT.map(([k]) => k));
  return {
    key: cleanStr(o.k, 20).replace(/\W/g, ''), caseId: cleanId(o.c), name: cleanStr(o.n, 40) || '個案',
    sex: o.sx === 'M' || o.sx === 'F' ? o.sx : '', birthYear: cleanNum(o.by, 0, 2100) || null,
    at: cleanNum(o.t, 0, 1e14), from: o.d, days, nextVisit: cleanDate(o.nv), therapist: cleanStr(o.th, 40),
    exercises: cleanArr(o.x, 30).map(([id, name, sets, reps, hold, perDay, counts, pain, diff]) => ({
      id: cleanId(id), name: cleanStr(name, 40), sets: cleanNum(sets, 0, 99), reps: cleanNum(reps, 0, 999), holdSec: cleanNum(hold, 0, 3600),
      perDay: cleanNum(perDay, 1, 3) || 1, counts: cleanStr(counts, days).replace(/[^0-9-]/g, '-'),
      fb: Array.isArray(diff) ? { pain: pain >= 0 ? cleanNum(pain, 0, 10) : null, d: [0, 1, 2].map((i) => cleanNum(diff[i], 0, 999)) } : null,
    })).filter((x) => x.id && x.name),
    pain: cleanArr(o.p, 600).map(([i, min, score, site, ctx]) => ({
      i: cleanNum(i, 0, days - 1), min: cleanNum(min, 0, 1439), score: cleanNum(score, 0, 10), site: cleanStr(site, 60), context: ctxKeys.has(ctx) ? ctx : '',
    })),
    assess: cleanArr(o.a, 400).map(([i, test, side, value, label, custom]) => ({
      i: cleanNum(i, -3650, days - 1), test: REHAB_TEST[test] ? test : 'custom', side: side === 'L' || side === 'R' ? side : '',
      value: Number(value), label: cleanStr(label, 40),
      ...(Array.isArray(custom) ? { unit: cleanStr(custom[0], 10), dir: custom[1] === 'down' ? 'down' : 'up' } : {}),
    })).filter((a) => Number.isFinite(a.value)),
    sessions: cleanArr(o.s, 100).map(([i, kind, items, before, after, note]) => ({
      i: cleanNum(i, 0, days - 1), kind: SESSION_KINDS.some(([k]) => k === kind) ? kind : '',
      items: cleanStr(items, 200).split('、').filter(Boolean), before: before === '' ? null : cleanNum(before, 0, 10),
      after: after === '' ? null : cleanNum(after, 0, 10), note: cleanStr(note, 300),
    })),
    flags: cleanArr(o.f, 4).map(([i, type, keys]) => {
      const t = type === 'r' ? 'red' : 'yellow';
      return { i: cleanNum(i, -3650, days - 1), type: t, yes: cleanStr(keys, 400).split(',').filter((k) => (t === 'red' ? RED_FLAG : YELLOW_FLAG)[k]) };
    }),
  };
}

/** 依連結長度自動縮短期間：28 → 14 → 7 天，必要時省略治療紀錄的備註 */
async function rehabReportLink(pid) {
  for (const days of [28, 14, 7]) {
    const rep = buildReport(pid, days);
    for (const strip of [false, true]) {
      if (strip) rep.s = rep.s.map((s) => [...s.slice(0, 5), '']);
      const link = `${rehabLinkBase()}#r=${await packData(rep)}`;
      if (link.length <= REHAB_LINK_MAX) return { link, days };
    }
  }
  throw new Error('紀錄太多，無法放進一個連結；請在回診時直接打開「預覽報告」給治療師看');
}

/** 這份回報是不是這台裝置上某位成員自己產生的 */
const reportOwner = (rep) => live('profiles').find((p) => p.rehab?.key && p.rehab.key === rep.key) || null;

/** 治療師端：匯入個案回報到指定成員（'__new' = 新增成員），重複匯入只會更新 */
function importReport(rep, target) {
  let pid = target;
  const nowIso = new Date().toISOString();
  if (pid === '__new') {
    pid = uid();
    upsert('profiles', { id: pid, name: rep.name, avatar: AVATARS[0], ...DEFAULT_PROFILE, sex: rep.sex || null, birthYear: rep.birthYear || null, rehab: {} });
  }
  updateRehabMeta(pid, { caseKey: rep.key, lastReportAt: rep.at, ...(rep.nextVisit ? { nextVisit: rep.nextVisit } : {}) });
  const k = rep.key || hashStr(rep.name);
  const day = (i) => addDays(rep.from, i);

  const exRecs = [], logRecs = [];
  for (const x of rep.exercises) {
    let exId = x.id;
    const found = db.exercises.find((r) => r.id === exId);
    if (found && found.profileId !== pid) exId = `${x.id}~${pid.slice(-6)}`;
    const firstIdx = x.counts.search(/\d/);
    const first = firstIdx >= 0 ? day(firstIdx) : rep.from;
    const own = getById('exercises', exId);
    const fbReport = x.fb ? { ...x.fb, at: rep.at } : undefined; // 個案的運動感受（治療師端沒有逐次紀錄，只存摘要）
    if (!own) {
      exRecs.push({ id: exId, profileId: pid, name: x.name, sets: x.sets, reps: x.reps, holdSec: x.holdSec, perDay: x.perDay,
        days: [0, 1, 2, 3, 4, 5, 6], note: '', video: '', active: true, startDate: first, createdAt: nowIso, ...(fbReport ? { fbReport } : {}) });
    } else if ((own.startDate && first < own.startDate) || fbReport) {
      // 讓完成率涵蓋個案開始做的日子
      exRecs.push({ ...own, startDate: own.startDate && first < own.startDate ? first : own.startDate, ...(fbReport ? { fbReport } : {}) });
    }
    [...x.counts].forEach((c, i) => {
      if (c === '-') return;
      const date = day(i);
      const id = `${exId}@${date}`;
      if (Number(c) > 0 || getById('exlogs', id)) logRecs.push({ id, profileId: pid, exerciseId: exId, date, count: Number(c), at: rep.at });
    });
  }
  const painRecs = rep.pain.map((p) => {
    const date = day(p.i);
    return { id: `rp-${k}-p-${date}-${p.min}`, profileId: pid, type: 'pain', time: `${date}T${pad2(Math.floor(p.min / 60))}:${pad2(p.min % 60)}`,
      values: { score: p.score, site: p.site, context: p.context }, note: '', source: 'report', createdAt: nowIso };
  });
  const seq = {};
  const nextId = (base) => { seq[base] = (seq[base] || 0) + 1; return `${base}-${seq[base]}`; };
  const rehabRecs = [
    ...rep.assess.map((a) => {
      const date = day(a.i);
      const { i, ...values } = a;
      return { id: nextId(`rp-${k}-a-${date}-${a.test}-${a.side}-${hashStr(a.label)}`), profileId: pid, kind: 'assess', time: `${date}T12:00`, values, source: 'report', createdAt: nowIso };
    }),
    ...rep.sessions.map((s) => {
      const date = day(s.i);
      const { i, ...values } = s;
      return { id: nextId(`rp-${k}-s-${date}`), profileId: pid, kind: 'session', time: `${date}T12:00`, values, source: 'report', createdAt: nowIso };
    }),
    ...rep.flags.map((f) => {
      const date = day(f.i);
      return { id: `rp-${k}-f-${date}-${f.type}`, profileId: pid, kind: 'flags', time: `${date}T12:00`, values: { type: f.type, yes: f.yes }, source: 'report', createdAt: nowIso };
    }),
  ];
  upsertMany('exercises', exRecs);
  upsertMany('exlogs', logRecs);
  upsertMany('entries', painRecs);
  upsertMany('rehab', rehabRecs);
  return pid;
}
