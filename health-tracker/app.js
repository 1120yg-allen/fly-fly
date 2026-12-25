'use strict';

/* ---------- 指標定義 ---------- */
// aggregate: 'sum' 表示同一天的多筆紀錄會加總（飲水、步數、運動），其餘取最新一筆
const TYPES = {
  weight: {
    label: '體重', icon: '⚖️', unit: 'kg',
    fields: [
      { key: 'weight', label: '體重', unit: 'kg', min: 20, max: 300, step: 0.1, required: true },
      { key: 'bodyFat', label: '體脂率', unit: '%', min: 2, max: 70, step: 0.1 },
    ],
    series: [{ key: 'weight', label: '體重' }],
  },
  bp: {
    label: '血壓', icon: '🩺', unit: 'mmHg',
    fields: [
      { key: 'sys', label: '收縮壓', unit: 'mmHg', min: 50, max: 260, step: 1, required: true },
      { key: 'dia', label: '舒張壓', unit: 'mmHg', min: 30, max: 180, step: 1, required: true },
      { key: 'pulse', label: '脈搏', unit: 'bpm', min: 20, max: 250, step: 1 },
    ],
    series: [{ key: 'sys', label: '收縮壓' }, { key: 'dia', label: '舒張壓' }],
  },
  heart: {
    label: '心率', icon: '❤️', unit: 'bpm',
    fields: [{ key: 'bpm', label: '心率', unit: 'bpm', min: 20, max: 250, step: 1, required: true }],
    series: [{ key: 'bpm', label: '心率' }],
  },
  glucose: {
    label: '血糖', icon: '🩸', unit: 'mg/dL',
    fields: [
      { key: 'value', label: '血糖', unit: 'mg/dL', min: 20, max: 600, step: 1, required: true },
      { key: 'context', label: '量測時機', kind: 'select', options: [
        ['fasting', '空腹'], ['before', '餐前'], ['after', '餐後 2 小時'], ['random', '隨機'],
      ] },
    ],
    series: [{ key: 'value', label: '血糖' }],
  },
  temp: {
    label: '體溫', icon: '🌡️', unit: '°C',
    fields: [{ key: 'celsius', label: '體溫', unit: '°C', min: 33, max: 43, step: 0.1, required: true }],
    series: [{ key: 'celsius', label: '體溫' }],
  },
  sleep: {
    label: '睡眠', icon: '😴', unit: '小時',
    fields: [
      { key: 'hours', label: '睡眠時數', unit: '小時', min: 0, max: 24, step: 0.25, required: true },
      { key: 'quality', label: '睡眠品質', kind: 'select', options: [
        ['5', '★★★★★ 很好'], ['4', '★★★★ 好'], ['3', '★★★ 普通'], ['2', '★★ 差'], ['1', '★ 很差'],
      ] },
    ],
    series: [{ key: 'hours', label: '睡眠時數' }],
  },
  water: {
    label: '飲水', icon: '💧', unit: 'ml', aggregate: 'sum',
    fields: [{ key: 'ml', label: '飲水量', unit: 'ml', min: 1, max: 5000, step: 1, required: true, quick: [250, 350, 500] }],
    series: [{ key: 'ml', label: '飲水量' }],
  },
  steps: {
    label: '步數', icon: '👟', unit: '步', aggregate: 'sum',
    fields: [{ key: 'steps', label: '步數', unit: '步', min: 1, max: 100000, step: 1, required: true }],
    series: [{ key: 'steps', label: '步數' }],
  },
  exercise: {
    label: '運動', icon: '🏃', unit: '分鐘', aggregate: 'sum',
    fields: [
      { key: 'minutes', label: '運動時間', unit: '分鐘', min: 1, max: 1440, step: 1, required: true },
      { key: 'kind', label: '運動項目', kind: 'text', placeholder: '跑步、游泳、重訓…' },
    ],
    series: [{ key: 'minutes', label: '運動時間' }],
  },
  pain: {
    label: '疼痛', icon: '🩹', unit: '分',
    fields: [
      { key: 'score', label: '疼痛分數（0–10）', unit: '分', min: 0, max: 10, step: 1, required: true },
      { key: 'site', label: '部位', kind: 'text', placeholder: '例如：右膝、下背' },
      { key: 'context', label: '什麼時候痛', kind: 'select', options: PAIN_CONTEXT },
    ],
    series: [{ key: 'score', label: '疼痛分數' }],
  },
  mood: {
    label: '心情', icon: '🙂', unit: '分',
    fields: [{ key: 'score', label: '心情', kind: 'select', required: true, options: [
      ['5', '😄 很好'], ['4', '🙂 不錯'], ['3', '😐 普通'], ['2', '🙁 不好'], ['1', '😞 很差'],
    ] }],
    series: [{ key: 'score', label: '心情' }],
  },
};

const GLUCOSE_CONTEXT = Object.fromEntries(TYPES.glucose.fields[1].options);

/* ---------- 健康判讀（僅供參考，非醫療建議） ---------- */
function classifyBP(sys, dia) {
  if (sys > 180 || dia > 120) return { level: 'warn', text: '危急，請立即就醫' };
  if (sys >= 140 || dia >= 90) return { level: 'warn', text: '高血壓第二期' };
  if (sys >= 130 || dia >= 80) return { level: 'warn', text: '高血壓第一期' };
  if (sys >= 120) return { level: 'warn', text: '血壓偏高' };
  if (sys < 90 || dia < 60) return { level: 'warn', text: '血壓偏低' };
  return { level: 'ok', text: '正常' };
}

function classifyGlucose(v, ctx) {
  if (v < 70) return { level: 'warn', text: '低血糖' };
  if (ctx === 'fasting' || ctx === 'before') {
    if (v >= 126) return { level: 'warn', text: '偏高' };
    if (v >= 100) return { level: 'warn', text: '略高' };
    return { level: 'ok', text: '正常' };
  }
  if (ctx === 'after') {
    if (v >= 200) return { level: 'warn', text: '偏高' };
    if (v >= 140) return { level: 'warn', text: '略高' };
    return { level: 'ok', text: '正常' };
  }
  if (v >= 200) return { level: 'warn', text: '偏高' };
  return null;
}

function classifyTemp(c) {
  if (c >= 38) return { level: 'warn', text: '發燒' };
  if (c >= 37.5) return { level: 'warn', text: '微燒' };
  if (c < 35) return { level: 'warn', text: '體溫過低' };
  return { level: 'ok', text: '正常' };
}

function classifyHeart(bpm) {
  if (bpm > 100) return { level: 'warn', text: '偏快' };
  if (bpm < 50) return { level: 'warn', text: '偏慢' };
  return { level: 'ok', text: '正常' };
}

function classifyBMI(bmi) {
  // 台灣衛福部國健署標準
  if (bmi < 18.5) return { level: 'warn', text: '過輕' };
  if (bmi < 24) return { level: 'ok', text: '正常' };
  if (bmi < 27) return { level: 'warn', text: '過重' };
  return { level: 'warn', text: '肥胖' };
}

function assess(entry) {
  const v = entry.values;
  switch (entry.type) {
    case 'bp': return classifyBP(v.sys, v.dia);
    case 'glucose': return classifyGlucose(v.value, v.context);
    case 'temp': return classifyTemp(v.celsius);
    case 'heart': return classifyHeart(v.bpm);
    case 'pain': return v.score >= 7 ? { level: 'warn', text: '重度' } : v.score >= 4 ? { level: 'warn', text: '中度' } : { level: 'ok', text: v.score ? '輕度' : '不痛' };
    case 'weight': {
      const bmi = calcBMI(v.weight);
      return bmi ? { ...classifyBMI(bmi), text: `BMI ${bmi.toFixed(1)} ${classifyBMI(bmi).text}` } : null;
    }
    default: return null;
  }
}


/* ---------- 工具 ---------- */
const $ = (sel) => document.querySelector(sel);
const pad = (n) => String(n).padStart(2, '0');

function toLocalInput(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const dayKey = dateKey;
function fmtDay(key) {
  const today = dayKey(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (key === today) return '今天';
  if (key === dayKey(y)) return '昨天';
  const [yy, mm, dd] = key.split('-').map(Number);
  const wd = '日一二三四五六'[new Date(yy, mm - 1, dd).getDay()];
  return `${yy}/${mm}/${dd}（${wd}）`;
}
function fmtTime(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtNum(n) {
  if (n == null || n === '') return '';
  return Number.isInteger(n) ? n.toLocaleString('zh-TW') : Number(n.toFixed(2)).toLocaleString('zh-TW');
}
function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  return new Date(ts).toLocaleString('zh-TW');
}

function calcBMI(weight) {
  const h = Number(currentProfile()?.height);
  if (!h || !weight) return null;
  return weight / ((h / 100) ** 2);
}

function describe(entry) {
  const t = TYPES[entry.type];
  const v = entry.values;
  switch (entry.type) {
    case 'bp': return `${v.sys}/${v.dia} mmHg` + (v.pulse ? ` · 脈搏 ${v.pulse}` : '');
    case 'weight': return `${fmtNum(v.weight)} kg` + (v.bodyFat ? ` · 體脂 ${fmtNum(v.bodyFat)}%` : '');
    case 'glucose': return `${v.value} mg/dL` + (v.context ? ` · ${GLUCOSE_CONTEXT[v.context]}` : '');
    case 'sleep': return `${fmtNum(v.hours)} 小時` + (v.quality ? ` · ${'★'.repeat(v.quality)}` : '');
    case 'exercise': return `${v.minutes} 分鐘` + (v.kind ? ` · ${v.kind}` : '');
    case 'pain': return `${v.score} 分` + (v.site ? ` · ${v.site}` : '') + (v.context ? ` · ${Object.fromEntries(PAIN_CONTEXT)[v.context] || ''}` : '');
    case 'mood': return t.fields[0].options.find(([k]) => Number(k) === v.score)?.[1] ?? String(v.score);
    default: {
      const f = t.fields[0];
      return `${fmtNum(v[f.key])} ${f.unit}`;
    }
  }
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const myEntries = () => mine('entries').filter((e) => TYPES[e.type]);
function sortedEntries() {
  return myEntries().sort((a, b) => new Date(b.time) - new Date(a.time));
}

/* ---------- 導覽 ---------- */
let currentView = 'home';

function showView(name) {
  currentView = name;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  const tab = name === 'lab-edit' ? 'labs' : name.startsWith('rh-') ? 'rehab' : ['bp722', 'visit'].includes(name) ? 'home' : name;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === tab));
  window.scrollTo(0, 0);
  renderView();
}

function renderView() {
  renderProfileSwitch();
  if (currentView === 'add' && !editingId) {
    $('#form-title').textContent = `新增紀錄：${currentProfile().name}`;
    $('#btn-cancel-edit').classList.add('hidden');
  }
  if (currentView === 'home') renderHome();
  if (currentView === 'meds') renderMeds();
  if (currentView === 'labs') renderLabs();
  if (currentView === 'advice') renderAdvice();
  if (currentView === 'history') renderHistory();
  if (currentView === 'settings') renderSettings();
  if (currentView === 'rehab') renderRehab();
  if (currentView === 'rh-plan') renderRehabPlan();
  if (currentView === 'rh-report') renderRehabReport();
  if (currentView === 'rh-check') renderRehabCheck();
  if (currentView === 'rh-caseload') renderCaseload();
  if (currentView === 'bp722') renderBp722();
  if (currentView === 'visit') renderVisit();
  if (currentView === 'add') updateBp722Hint();
}

/** 從通知或其他頁面開啟某一頁（必要時切換成員） */
function openViewFor(view, profileId) {
  if (view === 'advice') return openAdvice(null, profileId);
  if (profileId && profileId !== local.currentProfileId && getById('profiles', profileId)) {
    local.currentProfileId = profileId;
    persistLocal();
  }
  showView(view);
}

/* ---------- 成員切換 ---------- */
function renderProfileSwitch() {
  const sel = $('#profile-switch');
  sel.innerHTML = '';
  for (const p of live('profiles')) sel.add(new Option(`${p.avatar || '🙂'} ${p.name}`, p.id));
  sel.add(new Option('＋ 新增成員…', '__new'));
  sel.value = local.currentProfileId;
}

function switchProfile(id) {
  local.currentProfileId = id;
  persistLocal();
  editingId = null;
  closeMedForm();
  pickDefaultChartMetric();
  if (currentView === 'lab-edit') { labEdit = null; currentView = 'labs'; showView('labs'); }
  pendingImports = null;
  $('#hi-preview').hidden = true;
  renderView();
  toast(`已切換到 ${currentProfile().name}`);
}

/* ---------- 總覽 ---------- */
/** 需要時才吃的藥：上限、今天用了幾次與「記錄服用」按鈕 */
function prnInfoHTML(med) {
  const st = prnStatus(med);
  const rule = [med.prnMax && `一天最多 ${med.prnMax} 次`, med.prnGap && `間隔 ${med.prnGap} 小時以上`].filter(Boolean).join('、');
  const last = st.last ? `上次 ${st.last.date === dayKey(new Date()) ? '' : fmtDay(st.last.date) + ' '}${st.last.time}` : '';
  const warn = st.overMax ? `今天已達上限 ${med.prnMax} 次` : st.tooSoon ? `距離上次不到 ${med.prnGap} 小時` : '';
  return `<div class="meta">需要時服用${rule ? ` · ${rule}` : ''}${med.note ? ' · ' + escapeHTML(med.note) : ''}</div>
    <div class="meta">今天 ${st.todayCount} 次${last ? ` · ${last}` : ''} · 近 7 天 ${st.week} 次${warn ? ` · <span class="worse">${warn}</span>` : ''}</div>
    ${med.active !== false ? '<div class="supply-actions"><button type="button" class="btn small-btn primary" data-act="prn">＋ 記錄服用</button></div>' : ''}`;
}

function takePrnDose(med) {
  const st = prnStatus(med);
  const warn = st.overMax ? `今天已經吃了 ${st.todayCount} 次（上限 ${med.prnMax} 次）。`
    : st.tooSoon ? `距離上次服用只有 ${Math.round(st.hoursSince * 10) / 10} 小時（建議間隔 ${med.prnGap} 小時以上）。` : '';
  if (warn && !confirm(`${warn}\n超過醫囑的用量可能有危險，不確定時請先詢問醫師或藥師。\n\n仍要記錄這次服用嗎？`)) return;
  logPrnDose(med);
  toast(`已記錄：${med.name}`);
  renderMeds();
}

/** 藥物清單中的剩餘藥量與慢箋狀態 */
function medSupplyHTML(med) {
  const parts = [];
  const st = medStock(med);
  if (st) parts.push(`<span class="${st.low ? 'worse' : ''}">剩 ${fmtNum(st.left)} 顆${st.daysLeft != null ? `，約 ${st.daysLeft} 天` : ''}</span>`);
  const rx = rxStatus(med);
  let btn = '';
  if (rx) {
    if (rx.open) {
      parts.push(`<span class="worse">慢箋第 ${rx.open.n} 次可以領藥（${fmtMD(rx.open.to)} 前）</span>`);
      btn = `<button type="button" class="btn small-btn primary" data-act="picked" data-n="${rx.open.n}">已領藥</button>`;
    } else if (rx.next) parts.push(`慢箋第 ${rx.next.n} 次：${fmtMD(rx.next.from)}–${fmtMD(rx.next.to)} 可領`);
    else if (rx.missed) parts.push(`<span class="worse">慢箋第 ${rx.missed.n} 次領藥期限已過（${fmtMD(rx.missed.to)}）</span>`);
    else if (rx.finished) parts.push('慢箋已用完');
    else parts.push(`慢箋的藥吃到 ${fmtMD(rx.lastDay)}${rx.revisit ? '，記得回診' : ''}`);
  }
  return parts.length ? `<div class="meta">${parts.join(' · ')}</div>${btn ? `<div class="supply-actions">${btn}</div>` : ''}` : '';
}

function renderHomeSupply() {
  const card = $('#home-supply');
  const alerts = medSupplyAlerts(local.currentProfileId);
  card.classList.toggle('hidden', !alerts.length);
  if (!alerts.length) return;
  card.innerHTML = `<div class="icon">📦</div><div class="body"><div class="title">${alerts.length === 1 ? '領藥提醒' : `${alerts.length} 項領藥提醒`}</div>
    <div class="meta">${alerts.slice(0, 3).map((a) => escapeHTML(a.text)).join('<br>')}</div></div><div class="chev">›</div>`;
}

function renderHome() {
  renderHomeCare();
  renderHomeSupply();
  renderHomeBp722();
  renderHomeRehab();
  renderHomeBackup();
  renderHomeAdvice();
  renderHomeLab();
  renderDoseList($('#home-dose-list'), { compact: true });
  $('#home-meds').classList.toggle('hidden', !doseSlots(dayKey(new Date()), local.currentProfileId).length);

  const wrap = $('#summary');
  wrap.innerHTML = '';
  const entries = sortedEntries();
  const today = dayKey(new Date());
  const profile = currentProfile();

  for (const [type, t] of Object.entries(TYPES)) {
    const btn = document.createElement('button');
    btn.className = 'stat';
    btn.type = 'button';
    let value = '', sub = '', status = null;

    if (t.aggregate === 'sum') {
      const key = t.fields[0].key;
      const total = entries
        .filter((e) => e.type === type && dayKey(new Date(e.time)) === today)
        .reduce((s, e) => s + (Number(e.values[key]) || 0), 0);
      value = total ? `${fmtNum(total)} <small>${t.unit}</small>` : '';
      sub = '今日累計';
      if (type === 'water' && profile.waterGoal) {
        const pct = Math.round((total / profile.waterGoal) * 100);
        sub = `今日 ${pct}% / 目標 ${fmtNum(Number(profile.waterGoal))} ml`;
      }
    } else {
      const latest = entries.find((e) => e.type === type);
      if (latest) {
        const d = new Date(latest.time);
        value = escapeHTML(describe(latest)).replace(/ · .*/, '');
        sub = `${fmtDay(dayKey(d))} ${fmtTime(d)}`;
        status = assess(latest);
        if (type === 'weight' && profile.goalWeight) {
          const diff = latest.values.weight - Number(profile.goalWeight);
          sub += ` · 距目標 ${diff > 0 ? '+' : ''}${diff.toFixed(1)} kg`;
        }
      }
    }

    if (!value) continue; // 只顯示有紀錄的項目，新增請用「快速記錄」
    if (status?.level === 'warn') btn.classList.add('warn');
    btn.innerHTML = `
      <div class="label">${t.icon} ${t.label}${status ? `<span class="badge ${status.level}">${escapeHTML(status.text)}</span>` : ''}</div>
      <div class="value">${value || '尚無紀錄'}</div>
      <div class="sub">${escapeHTML(sub)}</div>`;
    btn.addEventListener('click', () => {
      $('#chart-metric').value = type;
      drawChart();
      $('.chart-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    wrap.appendChild(btn);
  }
  $('#summary-empty').classList.toggle('hidden', wrap.children.length > 0);
  $('#home-trend').classList.toggle('hidden', !wrap.children.length);
  renderHomeHeader();
  drawChart();
}

/** 問候、今天待辦數量；沒有內容的區塊整個隱藏 */
function renderHomeHeader() {
  const p = currentProfile();
  const now = new Date();
  const greet = now.getHours() < 11 ? '早安' : now.getHours() < 18 ? '午安' : '晚安';
  $('#hello-title').textContent = p.name && p.name !== '我' ? `${greet}，${p.name}` : greet;
  const visible = (el) => getComputedStyle(el).display !== 'none' && !el.classList.contains('hidden');
  for (const id of ['#home-today', '#home-notices']) {
    const group = $(id);
    group.classList.toggle('hidden', ![...group.children].some((c) => c.tagName !== 'H2' && visible(c)));
  }
  // 今天還沒完成的事
  let todo = 0;
  if (moduleOn('meds')) todo += doseSlots(dayKey(now), p.id).filter((s) => !s.log).length + medSupplyAlerts(p.id).length;
  if (moduleOn('rehab')) todo += rehabDay(p.id, dayKey(now)).filter((i) => i.done < i.target).length;
  const b7 = bp722State(p);
  if (b7 && !b7.done && b7.day >= 0) todo += ['am', 'pm'].filter((s) => b7.grid[b7.day][s] < 2).length;
  const date = `${now.getMonth() + 1} 月 ${now.getDate()} 日 星期${'日一二三四五六'[now.getDay()]}`;
  $('#hello-sub').textContent = `${date} · ${todo ? `今天還有 ${todo} 件事` : '今天的事都完成了 👍'}`;
}

function renderQuickAdd() {
  const html = Object.entries(TYPES).map(([type, t]) =>
    `<button type="button" class="quick-btn" data-type="${type}"><span class="quick-icon">${t.icon}</span><span>${t.label}</span></button>`).join('');
  $('#quick-add').innerHTML = html;
  $('#f-type-grid').innerHTML = html.replace(/class="quick-btn"/g, 'class="quick-btn" role="radio" aria-checked="false"');
  $('#quick-add').addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) startAdd(b.dataset.type); });
  $('#f-type-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    $('#f-type').value = b.dataset.type;
    $('#f-type').dispatchEvent(new Event('change'));
    $('#f-fields input, #f-fields select')?.focus();
  });
}

/* ---------- 圖表 ---------- */
function chartData(type, days) {
  const t = TYPES[type];
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));
  const list = myEntries()
    .filter((e) => e.type === type && new Date(e.time) >= start)
    .sort((a, b) => new Date(a.time) - new Date(b.time));

  if (t.aggregate === 'sum') {
    const key = t.fields[0].key;
    const byDay = new Map();
    for (const e of list) {
      const d = new Date(e.time); d.setHours(12, 0, 0, 0);
      const k = d.getTime();
      byDay.set(k, (byDay.get(k) || 0) + (Number(e.values[key]) || 0));
    }
    return { start, series: [{ label: t.series[0].label, points: [...byDay].map(([x, y]) => ({ x, y })) }], bars: true };
  }
  return {
    start,
    series: t.series.map((s) => ({
      label: s.label,
      points: list.filter((e) => e.values[s.key] != null).map((e) => ({ x: new Date(e.time).getTime(), y: Number(e.values[s.key]) })),
    })),
    bars: false,
  };
}

function drawChart() {
  const canvas = $('#chart');
  const type = $('#chart-metric').value;
  const days = Number($('#chart-range').value);
  const t = TYPES[type];
  const profile = currentProfile();
  const goal = type === 'weight' ? Number(profile.goalWeight) || null : type === 'water' ? Number(profile.waterGoal) || null : null;
  const { start, series, bars } = chartData(type, days);
  const all = series.flatMap((s) => s.points);

  const empty = all.length === 0;
  $('#chart-empty').classList.toggle('hidden', !empty);
  canvas.classList.toggle('hidden', empty);

  const statsEl = $('#chart-stats');
  if (empty) { statsEl.textContent = ''; return; }
  const ys0 = series[0].points.map((p) => p.y);
  const avg = ys0.reduce((a, b) => a + b, 0) / ys0.length;
  statsEl.textContent = `${series[0].label}：平均 ${fmtNum(avg)}、最低 ${fmtNum(Math.min(...ys0))}、最高 ${fmtNum(Math.max(...ys0))} ${t.unit}（${ys0.length} ${bars ? '天' : '筆'}）`;

  const css = getComputedStyle(document.documentElement);
  const colors = [css.getPropertyValue('--primary').trim(), css.getPropertyValue('--danger').trim()];
  const muted = css.getPropertyValue('--muted').trim();
  const border = css.getPropertyValue('--border').trim();

  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = 220;
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.height = H + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const pad = { l: 44, r: 12, t: series.length > 1 ? 24 : 10, b: 26 };
  const x0 = start.getTime();
  const DAY = 86400e3;
  const x1 = bars ? x0 + days * DAY : Date.now();
  let yMin = Math.min(...all.map((p) => p.y));
  let yMax = Math.max(...all.map((p) => p.y));
  if (bars) yMin = 0;
  if (goal) { yMin = Math.min(yMin, goal); yMax = Math.max(yMax, goal); }
  const span = yMax - yMin || Math.abs(yMax) * 0.1 || 1;
  if (!bars) yMin -= span * 0.1;
  yMax += span * 0.1;

  const X = (x) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);

  // 格線與 Y 軸刻度
  ctx.font = `${prefs().large ? 13 : 11}px system-ui, sans-serif`;
  ctx.fillStyle = muted;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const v = yMin + ((yMax - yMin) * i) / 4;
    const y = Y(v);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillText(Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : (Math.round(v * 10) / 10).toString(), pad.l - 6, y);
  }

  // X 軸日期
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const ticks = Math.min(days - 1, Math.max(2, Math.floor((W - pad.l - pad.r) / 60)));
  for (let i = 0; i <= ticks; i++) {
    const x = x0 + Math.round((i * (days - 1)) / ticks) * DAY + DAY / 2; // 標在每一天的中午
    const d = new Date(x);
    ctx.fillText(`${d.getMonth() + 1}/${d.getDate()}`, X(Math.min(x, x1)), H - pad.b + 6);
  }

  // 目標線（體重 / 飲水）
  if (goal) {
    const gy = Y(goal);
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = muted;
    ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(W - pad.r, gy); ctx.stroke();
    ctx.restore();
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText('目標', pad.l + 4, gy - 2);
  }

  // 資料
  series.forEach((s, i) => {
    const color = colors[i % colors.length];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    if (bars) {
      const bw = Math.max(3, Math.min(24, ((W - pad.l - pad.r) / days) * 0.7));
      for (const p of s.points) ctx.fillRect(X(p.x) - bw / 2, Y(p.y), bw, Y(0) - Y(p.y));
    } else {
      ctx.lineWidth = 2;
      ctx.beginPath();
      s.points.forEach((p, j) => (j ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.stroke();
      for (const p of s.points) {
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 3, 0, Math.PI * 2); ctx.fill();
      }
    }
  });

  // 圖例
  if (series.length > 1) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    let lx = pad.l;
    series.forEach((s, i) => {
      ctx.fillStyle = colors[i % colors.length];
      ctx.fillRect(lx, 8, 10, 10);
      ctx.fillStyle = muted;
      ctx.fillText(s.label, lx + 14, 13);
      lx += ctx.measureText(s.label).width + 30;
    });
  }
}

function pickDefaultChartMetric() {
  const counts = {};
  myEntries().forEach((e) => (counts[e.type] = (counts[e.type] || 0) + 1));
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  $('#chart-metric').value = top ? top[0] : 'weight';
}

/* ---------- 新增 / 編輯健康紀錄 ---------- */
let editingId = null;

function renderFields(type, values = {}) {
  const t = TYPES[type];
  document.querySelectorAll('#f-type-grid [data-type]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.type === type)));
  const wrap = $('#f-fields');
  wrap.innerHTML = '';
  const numeric = t.fields.filter((f) => !f.kind);
  const others = t.fields.filter((f) => f.kind);

  const makeField = (f) => {
    const label = document.createElement('label');
    label.textContent = f.unit ? `${f.label} (${f.unit})` : f.label;
    let input;
    if (f.kind === 'select') {
      input = document.createElement('select');
      if (!f.required) input.add(new Option('—', ''));
      for (const [val, text] of f.options) input.add(new Option(text, val));
      if (f.required && values[f.key] == null) input.value = f.options[Math.floor(f.options.length / 2)][0];
    } else if (f.kind === 'text') {
      input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 100;
      if (f.placeholder) input.placeholder = f.placeholder;
    } else {
      input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'decimal';
      input.min = f.min; input.max = f.max; input.step = f.step;
    }
    input.name = f.key;
    input.required = !!f.required;
    if (values[f.key] != null) input.value = values[f.key];
    label.appendChild(input);

    if (f.quick) {
      const q = document.createElement('div');
      q.className = 'form-actions wrap';
      for (const amount of f.quick) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn'; b.textContent = `${amount} ${f.unit}`;
        b.addEventListener('click', () => { input.value = amount; updateHint(); });
        q.appendChild(b);
      }
      label.appendChild(q);
    }
    return label;
  };

  if (numeric.length > 1) {
    const row = document.createElement('div');
    row.className = 'row';
    numeric.forEach((f) => row.appendChild(makeField(f)));
    wrap.appendChild(row);
  } else {
    numeric.forEach((f) => wrap.appendChild(makeField(f)));
  }
  others.forEach((f) => wrap.appendChild(makeField(f)));
  updateHint();
}

function readForm() {
  const type = $('#f-type').value;
  const values = {};
  for (const f of TYPES[type].fields) {
    const el = $('#f-fields').querySelector(`[name="${f.key}"]`);
    const raw = el.value.trim();
    if (raw === '') continue;
    if (f.kind === 'text') values[f.key] = raw;
    else if (f.kind === 'select') values[f.key] = /^\d+$/.test(raw) ? Number(raw) : raw;
    else values[f.key] = Number(raw);
  }
  return { type, values };
}

function updateHint() {
  const hint = $('#form-hint');
  const { type, values } = readForm();
  const t = TYPES[type];
  const complete = t.fields.every((f) => !f.required || values[f.key] != null);
  const status = complete ? assess({ type, values }) : null;
  hint.textContent = status ? `判讀：${status.text}（僅供參考，非醫療建議）` : '';
  hint.classList.toggle('warn', status?.level === 'warn');
}

function startAdd(type) {
  editingId = null;
  $('#form-title').textContent = `新增紀錄：${currentProfile().name}`;
  $('#btn-cancel-edit').classList.add('hidden');
  $('#entry-form').reset();
  if (type) $('#f-type').value = type;
  $('#f-time').value = toLocalInput(new Date());
  renderFields($('#f-type').value);
  showView('add');
}

function startEdit(id) {
  const e = getById('entries', id);
  if (!e) return;
  editingId = id;
  $('#form-title').textContent = `編輯紀錄：${currentProfile().name}`;
  $('#btn-cancel-edit').classList.remove('hidden');
  $('#f-type').value = e.type;
  $('#f-time').value = e.time.slice(0, 16);
  $('#f-note').value = e.note || '';
  renderFields(e.type, e.values);
  showView('add');
}

function onSubmitEntry(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const { type, values } = readForm();
  const time = $('#f-time').value;
  const note = $('#f-note').value.trim();

  if (type === 'bp' && values.dia >= values.sys) {
    toast('舒張壓應低於收縮壓，請確認數值');
    return;
  }

  const existing = editingId && getById('entries', editingId);
  const rec = existing
    ? { ...existing, type, time, values, note }
    : { id: uid(), profileId: local.currentProfileId, type, time, values, note, createdAt: new Date().toISOString() };
  if (!upsert('entries', rec)) return;
  toast(existing ? '已更新' : '已儲存');
  editingId = null;
  if (existing) {
    showView('history');
  } else {
    // 保留類型，方便連續輸入
    $('#f-note').value = '';
    $('#f-time').value = toLocalInput(new Date());
    renderFields(type);
    $('#chart-metric').value = type;
    showView('home');
  }
}

/* ---------- 服藥 ---------- */
let editingMedId = null;

function renderDoseList(listEl, { compact = false } = {}) {
  const today = dayKey(new Date());
  const slots = doseSlots(today, local.currentProfileId);
  const now = Date.now();
  listEl.innerHTML = '';
  for (const s of slots) {
    const li = document.createElement('li');
    const due = slotDate(s.date, s.time).getTime() <= now;
    li.className = 'dose' + (s.log ? ' done' : due ? ' overdue' : '');
    const statusText = s.log
      ? (s.log.status === 'taken' ? `✓ 已服用 ${fmtTime(new Date(s.log.at))}` : '已略過')
      : due ? '尚未服用' : '';
    li.innerHTML = `
      <div class="time">${s.time}</div>
      <div class="body">
        <div class="name">${escapeHTML(s.med.name)}${s.med.dose ? `　<span class="muted">${escapeHTML(s.med.dose)}</span>` : ''}</div>
        <div class="meta">${escapeHTML([statusText, compact ? '' : s.med.note].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="actions"></div>`;
    const actions = li.querySelector('.actions');
    const addBtn = (text, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = `btn small-btn ${cls}`; b.textContent = text;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    if (s.log) {
      addBtn('復原', 'ghost', () => { remove('doses', s.id); renderView(); });
    } else {
      addBtn('✓ 服用', 'primary', () => { logDose(s, 'taken'); toast(`已記錄：${s.med.name}`); renderView(); });
      if (!compact) addBtn('略過', '', () => { logDose(s, 'skipped'); renderView(); });
    }
    listEl.appendChild(li);
  }
  return slots.length;
}

function renderNotifyBanner() {
  const banner = $('#notify-banner');
  const text = $('#notify-text');
  const btn = $('#btn-notify');
  const hasMeds = mine('meds').length > 0;
  banner.classList.toggle('hidden', !hasMeds);
  if (!hasMeds) return;
  if (Native.enabled) {
    // 手機 App：系統通知會預先排程，App 關閉也會提醒
    Promise.all([Native.permission(false), Native.exactAlarm()]).then(([perm, exact]) => {
      btn.classList.toggle('hidden', perm === 'granted');
      const needExact = perm === 'granted' && exact !== 'granted';
      $('#btn-exact').classList.toggle('hidden', !needExact);
      text.textContent = perm !== 'granted' ? '開啟通知後，到了服藥時間手機會提醒，App 關閉也會提醒。'
        : needExact ? '🔔 已開啟通知，但 Android 沒有允許「鬧鐘與提醒」，服藥提醒可能會晚幾分鐘。按「讓提醒更準時」，在設定頁打開「允許設定鬧鐘和提醒」。'
          : '🔔 已開啟系統通知：到了服藥時間會提醒，App 關閉或手機重新開機後也會提醒（可直接在通知上按「已服用」）。';
    });
    return;
  }
  if (Line.inClient) {
    btn.classList.add('hidden');
    text.textContent = 'LINE 裡無法跳出通知，只會在打開 App 時提醒。請按「匯出到行事曆」，讓手機的行事曆在服藥時間提醒你。';
    return;
  }
  const perm = notificationsSupported() ? Notification.permission : 'unsupported';
  btn.classList.toggle('hidden', perm !== 'default');
  text.textContent = {
    granted: '🔔 通知已開啟：App 開著（或在背景）時會在服藥時間跳出提醒。若完全關閉 App，建議匯出到手機行事曆，由系統提醒。',
    default: '開啟通知後，到了服藥時間會跳出提醒。也可以匯出到手機行事曆，即使 App 關閉也會提醒。',
    denied: '通知已被封鎖，只會在 App 畫面中提醒。可到瀏覽器設定開啟通知，或匯出到手機行事曆。',
    unsupported: '此瀏覽器不支援通知，只會在 App 畫面中提醒。建議匯出到手機行事曆。',
  }[perm];
}

function renderMeds() {
  $('#meds-date').textContent = fmtDay(dayKey(new Date()));
  const count = renderDoseList($('#dose-list'));
  $('#dose-empty').classList.toggle('hidden', count > 0);
  renderNotifyBanner();

  const list = $('#med-list');
  const meds = mine('meds').sort((a, b) => (a.active === false) - (b.active === false) || a.name.localeCompare(b.name));
  list.innerHTML = '';
  $('#med-empty').classList.toggle('hidden', meds.length > 0);
  for (const med of meds) {
    const { due, taken } = adherence(med);
    const days = med.days.length === 7 ? '每天' : '每週' + WEEKDAYS.filter(([d]) => med.days.includes(d)).map(([, l]) => l).join('、');
    const li = document.createElement('li');
    li.className = 'entry';
    li.innerHTML = `
      <div class="icon">💊</div>
      <div class="body">
        <div class="main">${escapeHTML(med.name)}${med.dose ? `　${escapeHTML(med.dose)}` : ''}${med.active === false ? '<span class="badge warn">已停用</span>' : ''}</div>
        ${med.prn ? prnInfoHTML(med) : `<div class="meta">${days} ${med.times.join('、')}${med.note ? ' · ' + escapeHTML(med.note) : ''}</div>
        <div class="meta">${due ? `近 7 天服藥率 ${Math.round((taken / due) * 100)}%（${taken}/${due}）` : '近 7 天尚無排程'}</div>`}
        ${medSupplyHTML(med)}
      </div>
      <div class="actions">
        <button data-act="edit" aria-label="編輯">✏️</button>
        <button data-act="del" aria-label="刪除">🗑️</button>
      </div>`;
    li.querySelector('[data-act="edit"]').addEventListener('click', () => openMedForm(med));
    li.querySelector('[data-act="prn"]')?.addEventListener('click', () => takePrnDose(med));
    li.querySelector('[data-act="picked"]')?.addEventListener('click', (e) => {
      markRefillPicked(med, Number(e.currentTarget.dataset.n));
      toast(`已記錄領藥：${med.name}`);
      renderMeds();
    });
    li.querySelector('[data-act="del"]').addEventListener('click', () => {
      if (!confirm(`確定刪除「${med.name}」？`)) return;
      remove('meds', med.id);
      renderMeds();
      toast('已刪除');
    });
    list.appendChild(li);
  }
}

function addTimeInput(value = '08:00') {
  const row = document.createElement('div');
  row.className = 'time-row';
  row.innerHTML = `<input type="time" required value="${value}"><button type="button" class="btn small-btn ghost" aria-label="移除時間">✕</button>`;
  row.querySelector('button').addEventListener('click', () => {
    if ($('#m-times').children.length > 1) row.remove();
  });
  $('#m-times').appendChild(row);
}

function openMedForm(med) {
  editingMedId = med?.id || null;
  $('#med-form-title').textContent = med ? '編輯藥物' : `新增藥物：${currentProfile().name}`;
  $('#m-name').value = med?.name || '';
  $('#m-dose').value = med?.dose || '';
  $('#m-note').value = med?.note || '';
  $('#m-start').value = med?.startDate || dayKey(new Date());
  $('#m-active').checked = med ? med.active !== false : true;
  const stock = med && medStock(med);
  $('#m-stock').value = stock ? stock.left : '';
  $('#m-per').value = med?.perDose || '';
  $('#m-rx-start').value = med?.rx?.start || '';
  $('#m-rx-days').value = med?.rx?.days || '';
  $('#m-rx-times').value = med?.rx?.times ? String(med.rx.times) : '';
  $('#m-extra').open = !!(stock || med?.rx);
  $('#m-prn').checked = !!med?.prn;
  $('#m-prn-max').value = med?.prnMax || '';
  $('#m-prn-gap').value = med?.prnGap || '';
  togglePrnFields();
  $('#m-times').innerHTML = '';
  (med?.times || ['08:00']).forEach((t) => addTimeInput(t));
  const days = med?.days || [0, 1, 2, 3, 4, 5, 6];
  $('#m-days').innerHTML = '';
  for (const [d, label] of WEEKDAYS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = label; b.dataset.day = d;
    b.setAttribute('aria-pressed', days.includes(d));
    b.addEventListener('click', () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'));
    $('#m-days').appendChild(b);
  }
  $('#med-form').classList.remove('hidden');
  $('#btn-add-med').classList.add('hidden');
  $('#med-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#m-name').focus({ preventScroll: true });
}

/** 需要時才吃：隱藏固定時間與服用日（時間欄位也不再必填） */
function togglePrnFields() {
  const prn = $('#m-prn').checked;
  $('#m-prn-fields').classList.toggle('hidden', !prn);
  $('#m-schedule').classList.toggle('hidden', prn);
  $('#m-times').querySelectorAll('input').forEach((i) => { i.required = !prn; });
}

function closeMedForm() {
  editingMedId = null;
  $('#med-form').classList.add('hidden');
  $('#btn-add-med').classList.remove('hidden');
}

function onSubmitMed(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const prn = $('#m-prn').checked;
  const times = prn ? [] : [...new Set([...$('#m-times').querySelectorAll('input')].map((i) => i.value).filter(Boolean))].sort();
  const days = prn ? [] : [...$('#m-days').querySelectorAll('.chip')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => Number(b.dataset.day));
  if (!prn && !times.length) return toast('請至少設定一個服用時間');
  if (!prn && !days.length) return toast('請至少選擇一天');
  const existing = editingMedId && getById('meds', editingMedId);
  // 剩餘藥量：數字有改才重新起算
  const stockVal = $('#m-stock').value;
  const oldStock = existing && medStock(existing);
  const stockFields = stockVal === '' ? { stock: null, stockDate: null }
    : oldStock && Number(stockVal) === oldStock.left ? {} : { stock: Number(stockVal), stockDate: dayKey(new Date()) };
  const rxTimes = Number($('#m-rx-times').value);
  const rxStart = $('#m-rx-start').value;
  if (rxTimes && (!rxStart || !Number($('#m-rx-days').value))) return toast('慢性處方箋請填寫第一次領藥日與每次天數');
  const rx = rxTimes ? { start: rxStart, days: Number($('#m-rx-days').value), times: rxTimes,
    picked: existing?.rx?.start === rxStart ? existing.rx.picked || [] : [] } : null;
  upsert('meds', {
    ...(existing || { id: uid(), profileId: local.currentProfileId, createdAt: new Date().toISOString() }),
    name: $('#m-name').value.trim(),
    dose: $('#m-dose').value.trim(),
    note: $('#m-note').value.trim(),
    startDate: $('#m-start').value || null,
    active: $('#m-active').checked,
    times, days, prn,
    prnMax: prn ? Number($('#m-prn-max').value) || null : null,
    prnGap: prn ? Number($('#m-prn-gap').value) || null : null,
    perDose: Number($('#m-per').value) || null,
    ...stockFields, rx,
    // 服藥時間是哪個時區的「幾點」：照顧家人的即時通知用（在別的時區同步的裝置也能算對時間）；沿用第一次設定時的時區
    tz: existing?.tz || deviceTimeZone(),
  });
  toast(existing ? '已更新藥物' : '已新增藥物');
  closeMedForm();
  renderMeds();
  if (notificationsSupported() && Notification.permission === 'default') {
    requestNotificationPermission().then(renderNotifyBanner);
  }
}

function exportICS() {
  const meds = mine('meds').filter((m) => m.active !== false);
  if (!meds.length) return toast('沒有啟用中的藥物');
  const profile = currentProfile();
  const name = live('profiles').length > 1 ? profile.name : '';
  download(`服藥提醒${name ? '-' + name : ''}.ics`, buildICS(meds, name), 'text/calendar');
  toast('已匯出，用手機開啟檔案即可加入行事曆');
}

function onInAppReminder(slot, msg) {
  toast(`${msg.title}　${msg.body}`);
  if (currentView === 'home' || currentView === 'meds') renderView();
}

function takeFromNotification(id) {
  const slot = findSlot(id);
  if (!slot) return;
  if (!slot.log) logDose(slot, 'taken');
  toast(`已記錄服用：${slot.med.name}`);
  renderView();
}

/* ---------- 檢驗報告 ---------- */
const myLabReports = () => mine('entries')
  .filter((e) => e.type === 'lab' && e.values && typeof e.values === 'object')
  .sort((a, b) => new Date(b.time) - new Date(a.time));

const fmtDate = (time) => { const d = new Date(time); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };

/** 每個項目最新一次的結果 */
function latestLabValues() {
  const out = {};
  for (const r of myLabReports()) {
    for (const [key, value] of Object.entries(r.values)) {
      if (LAB_ITEMS[key] && out[key] == null && value !== '' && value != null) out[key] = { value, time: r.time, reportId: r.id };
    }
  }
  return out;
}

function labHistory(key) {
  return myLabReports().filter((r) => r.values[key] != null && r.values[key] !== '').map((r) => ({ time: r.time, value: r.values[key] }));
}

function labMatches(item, cat, q) {
  return [item.code, item.name, item.key, cat.name, ...item.aliases].some((s) => s.toLowerCase().includes(q));
}

function fmtLabValue(item, value) {
  const v = typeof value === 'number' ? fmtNum(value) : escapeHTML(value);
  return `${v}${item.unit && item.kind !== 'qual' && item.kind !== 'text' ? `<small>${escapeHTML(item.unit)}</small>` : ''}`;
}

const badgeHTML = (st) => (st ? `<span class="badge ${st.level}">${escapeHTML(st.text)}</span>` : '');

function labNameButton(item) {
  return `<button type="button" class="lab-name" data-info="${item.key}"><span class="code">${escapeHTML(item.code)}</span><span class="cn">${escapeHTML(item.name)}</span><span class="info-dot" aria-hidden="true">ⓘ</span></button>`;
}

function renderHomeLab() {
  const card = $('#home-lab');
  const report = myLabReports()[0];
  card.classList.toggle('hidden', !report);
  if (!report) return;
  const sex = currentProfile().sex;
  const flagged = Object.entries(report.values)
    .filter(([k, v]) => LAB_ITEMS[k] && evalLab(LAB_ITEMS[k], v, sex)?.level === 'warn')
    .map(([k, v]) => `${LAB_ITEMS[k].code} ${evalLab(LAB_ITEMS[k], v, sex).text}`);
  const total = Object.keys(report.values).filter((k) => LAB_ITEMS[k]).length;
  card.innerHTML = `
    <div class="icon">🧪</div>
    <div class="body">
      <div class="title">最近檢驗 · ${fmtDate(report.time)}</div>
      <div class="meta">${flagged.length ? `${total} 項中有 ${flagged.length} 項需注意：${escapeHTML(flagged.slice(0, 3).join('、'))}${flagged.length > 3 ? '…' : ''}` : `${total} 項皆在參考範圍內`}</div>
    </div>
    <div class="chev">›</div>`;
}

function renderLabs() {
  const sex = currentProfile().sex;
  const latest = latestLabValues();
  const q = $('#lab-search').value.trim().toLowerCase();
  const showAll = $('#lab-show-all').checked;
  const wrap = $('#lab-summary');
  wrap.innerHTML = '';
  let shown = 0;

  for (const cat of LAB_CATEGORIES) {
    const items = cat.items.filter((it) => (showAll || q || latest[it.key]) && (!q || labMatches(it, cat, q)));
    if (!items.length) continue;
    shown += items.length;
    const statuses = items.map((it) => latest[it.key] && evalLab(it, latest[it.key].value, sex));
    const warn = statuses.filter((s) => s?.level === 'warn').length;
    const withData = items.filter((it) => latest[it.key]).length;

    const det = document.createElement('details');
    det.className = 'card lab-cat';
    det.open = !!q || !showAll || withData > 0;
    det.innerHTML = `
      <summary>
        <span class="lab-cat-name">${escapeHTML(cat.name)}</span>
        ${warn ? `<span class="badge warn">${warn} 項需注意</span>` : ''}
        <span class="lab-cat-count">${withData ? `${withData}/${items.length}` : `${items.length} 項`}</span>
      </summary>
      <button type="button" class="lab-cat-info" data-cat="${cat.key}">ⓘ 什麼是${escapeHTML(cat.name)}？</button>
      <ul class="lab-rows">${items.map((it, i) => {
        const cur = latest[it.key];
        const st = statuses[i];
        return `<li class="lab-row${st?.level === 'warn' ? ' warn' : ''}">
          ${labNameButton(it)}
          <div class="lab-value${cur ? '' : ' empty'}">${cur ? fmtLabValue(it, cur.value) : '—'}</div>
          <div class="lab-sub">${badgeHTML(st)}${labRefText(it, sex) ? `<span>參考 ${escapeHTML(labRefText(it, sex))}${!cur && it.unit && it.kind !== 'text' ? ' ' + escapeHTML(it.unit) : ''}</span>` : ''}${cur ? `<span>${fmtDate(cur.time)}</span>` : ''}</div>
        </li>`;
      }).join('')}</ul>`;
    wrap.appendChild(det);
  }
  $('#lab-empty').classList.toggle('hidden', shown > 0 || !!q);

  const list = $('#lab-reports');
  list.innerHTML = '';
  for (const r of myLabReports()) list.appendChild(labReportItem(r));
}

function labReportItem(r) {
  const sex = currentProfile().sex;
  const keys = Object.keys(r.values).filter((k) => LAB_ITEMS[k]);
  const warn = keys.filter((k) => evalLab(LAB_ITEMS[k], r.values[k], sex)?.level === 'warn').length;
  const li = document.createElement('li');
  li.className = 'entry';
  li.innerHTML = `
    <div class="icon">🧪</div>
    <div class="body">
      <div class="main">檢驗報告　${keys.length} 項${warn ? `<span class="badge warn">${warn} 項需注意</span>` : ''}</div>
      <div class="meta">${fmtDate(r.time)}${r.note ? ' · ' + escapeHTML(r.note) : ''}${r.source === 'photo' ? ' · 拍照辨識' : ''}</div>
    </div>
    <div class="actions">
      <button data-act="edit" aria-label="編輯">✏️</button>
      <button data-act="del" aria-label="刪除">🗑️</button>
    </div>`;
  li.querySelector('[data-act="edit"]').addEventListener('click', () => openLabEditor({ report: r }));
  li.querySelector('[data-act="del"]').addEventListener('click', () => {
    if (!confirm(`確定刪除 ${fmtDate(r.time)} 的檢驗報告？`)) return;
    remove('entries', r.id);
    renderView();
    toast('已刪除');
  });
  return li;
}

/* ---------- 檢驗報告：確認 / 編輯 ---------- */
let labEdit = null; // { reportId, values, recognized:Set }

function openLabEditor({ report = null, values = {}, recognized = new Set(), rawText = '', date = null, source = 'manual' } = {}) {
  labEdit = {
    reportId: report?.id || null,
    time: report?.time || null,
    values: report ? { ...report.values } : { ...values },
    recognized, source: report?.source || source,
  };
  $('#lab-edit-title').textContent = report ? '編輯檢驗報告' : recognized.size || rawText ? '確認辨識結果' : '手動輸入檢驗結果';
  $('#lab-date').value = report ? report.time.slice(0, 10) : (date || dayKey(new Date()));
  $('#lab-note').value = report?.note || '';
  $('#lab-edit-search').value = '';

  const banner = $('#lab-ocr-summary');
  banner.classList.toggle('hidden', !rawText);
  if (rawText) {
    const sex = currentProfile().sex;
    const suspicious = [...recognized].filter((k) => decimalSuggestion(LAB_ITEMS[k], labEdit.values[k], sex) != null).length;
    banner.innerHTML = recognized.size
      ? `<p class="small">辨識到 <strong>${recognized.size}</strong> 個項目，已標示「辨識」。請對照報告確認數值，辨識錯誤可直接修改。${suspicious ? `<br><strong>${suspicious}</strong> 個數值可能漏了小數點，請特別確認。` : ''}${date ? '' : '<br>報告日期沒有辨識到，請手動確認。'}</p>`
      : '<p class="small">沒有辨識到檢驗項目。請確認照片清楚、光線充足、報告平整且沒有反光，或改用手動輸入。</p>';
  }
  $('#lab-raw').classList.toggle('hidden', !rawText);
  $('#lab-raw').open = false;
  $('#lab-raw-text').textContent = rawText;
  renderLabEditor();
  showView('lab-edit');
}

function renderLabEditor() {
  const sex = currentProfile().sex;
  const q = $('#lab-edit-search').value.trim().toLowerCase();
  const wrap = $('#lab-edit-groups');
  wrap.innerHTML = '';
  for (const cat of LAB_CATEGORIES) {
    const items = cat.items.filter((it) => !q || labMatches(it, cat, q));
    if (!items.length) continue;
    const filled = items.filter((it) => labEdit.values[it.key] != null && labEdit.values[it.key] !== '').length;
    const det = document.createElement('details');
    det.className = 'card lab-cat';
    det.open = !!q || filled > 0;
    det.innerHTML = `
      <summary>
        <span class="lab-cat-name">${escapeHTML(cat.name)}</span>
        <span class="lab-cat-count">${filled ? `已填 ${filled}/${items.length}` : `${items.length} 項`}</span>
      </summary>
      <button type="button" class="lab-cat-info" data-cat="${cat.key}">ⓘ 什麼是${escapeHTML(cat.name)}？</button>
      <ul class="lab-rows">${items.map((it) => {
        const v = labEdit.values[it.key];
        const isText = it.kind === 'text';
        const numeric = !it.kind || it.kind === 'tier' || it.kind === 'sco';
        return `<li class="lab-row${isText ? ' text-item' : ''}" data-key="${it.key}">
          ${labNameButton(it)}
          <input type="text" id="lab-in-${it.key}" value="${v == null ? '' : escapeHTML(v)}" placeholder="${isText ? '例如：正常、輕度脂肪肝' : '—'}"
            ${numeric ? 'inputmode="decimal"' : ''} ${it.kind === 'qual' || it.kind === 'sco' ? 'list="qual-options"' : ''} autocomplete="off" aria-label="${escapeHTML(it.code + ' ' + it.name)}">
          <div class="lab-sub"></div>
        </li>`;
      }).join('')}</ul>`;
    wrap.appendChild(det);
  }
  if (!$('#qual-options')) {
    const dl = document.createElement('datalist');
    dl.id = 'qual-options';
    dl.innerHTML = ['陰性 (-)', '微量 (+/-)', '陽性 (+)', '1+', '2+', '3+', '4+'].map((o) => `<option value="${o}">`).join('');
    document.body.appendChild(dl);
  }
  wrap.querySelectorAll('.lab-row').forEach((row) => updateLabRowStatus(row));
}

function updateLabRowStatus(row) {
  const key = row.dataset.key;
  const item = LAB_ITEMS[key];
  const sex = currentProfile().sex;
  const value = normalizeLabValue(item, row.querySelector('input').value);
  const st = value == null ? null : evalLab(item, value, sex);
  const sug = value == null ? null : decimalSuggestion(item, value, sex);
  const unit = item.unit && item.kind !== 'qual' && item.kind !== 'text' ? item.unit : '';
  const ref = labRefText(item, sex);
  row.querySelector('.lab-sub').innerHTML = [
    labEdit.recognized.has(key) && value != null ? '<span class="badge scan">辨識</span>' : '',
    badgeHTML(st),
    sug != null ? `<button type="button" class="suggest" data-suggest="${sug}">可能是 ${sug}？</button>` : '',
    unit ? `<span>${escapeHTML(unit)}</span>` : '',
    ref ? `<span>參考 ${escapeHTML(ref)}</span>` : '',
  ].join('');
}

function onLabEditInput(ev) {
  const input = ev.target.closest('.lab-row input');
  if (!input) return;
  const row = input.closest('.lab-row');
  labEdit.values[row.dataset.key] = input.value;
  updateLabRowStatus(row);
}

function onLabEditClick(ev) {
  const sug = ev.target.closest('[data-suggest]');
  if (sug) {
    const row = sug.closest('.lab-row');
    row.querySelector('input').value = sug.dataset.suggest;
    labEdit.values[row.dataset.key] = sug.dataset.suggest;
    updateLabRowStatus(row);
  }
}

function collectLabValues() {
  const out = {};
  for (const [key, raw] of Object.entries(labEdit?.values || {})) {
    const item = LAB_ITEMS[key];
    if (!item) continue;
    const v = normalizeLabValue(item, raw);
    if (v != null) out[key] = v;
  }
  return out;
}

function onSubmitLab(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const values = collectLabValues();
  if (!Object.keys(values).length) return toast('請至少輸入一個檢驗項目');
  const existing = labEdit.reportId && getById('entries', labEdit.reportId);
  const timePart = existing ? existing.time.slice(10) : 'T08:00';
  const rec = upsert('entries', {
    ...(existing || { id: uid(), profileId: local.currentProfileId, createdAt: new Date().toISOString() }),
    type: 'lab', time: $('#lab-date').value + timePart, values,
    note: $('#lab-note').value.trim(), source: labEdit.source,
  });
  if (!rec) return;
  labEdit = null;
  toast(existing ? '已更新檢驗報告' : `已儲存 ${Object.keys(values).length} 個檢驗項目`);
  showView('labs');
}

function leaveLabEditor() {
  if (labEdit && Object.keys(collectLabValues()).length && !labEdit.reportId &&
    !confirm('檢驗結果尚未儲存，確定要離開？')) return false;
  labEdit = null;
  return true;
}

async function onLabPhotos(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  const prog = $('#ocr-progress');
  const buttons = document.querySelectorAll('#view-labs .lab-capture .btn');
  prog.hidden = false;
  buttons.forEach((b) => b.classList.add('disabled'));
  const values = {};
  const recognized = new Set();
  let raw = '';
  let date = null;
  try {
    for (const [i, file] of files.entries()) {
      const prefix = files.length > 1 ? `第 ${i + 1}/${files.length} 張　` : '';
      const text = await OCR.recognize(file, ({ text: status, progress }) => {
        $('#ocr-text').textContent = `${prefix}${status}…`;
        $('#ocr-bar-fill').style.width = `${Math.round((progress || 0) * 100)}%`;
      });
      raw += (files.length > 1 ? `── 第 ${i + 1} 張 ──\n` : '') + text.trim() + '\n';
      const parsed = parseLabText(text);
      for (const [k, v] of Object.entries(parsed.values)) {
        if (values[k] == null) { values[k] = v; recognized.add(k); }
      }
      date = date || parsed.date;
    }
    openLabEditor({ values, recognized, rawText: raw || '（沒有辨識到文字）', date: date ? dayKey(date) : null, source: 'photo' });
  } catch (e) {
    console.error(e);
    toast(e.message || '辨識失敗，請再試一次');
  } finally {
    prog.hidden = true;
    $('#ocr-bar-fill').style.width = '0';
    buttons.forEach((b) => b.classList.remove('disabled'));
  }
}

/* ---------- 臨床意義說明 ---------- */
function openSheet(eyebrow, title, html, after) {
  $('#sheet-eyebrow').textContent = eyebrow;
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = html;
  const dlg = $('#info-sheet');
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  after?.();
}

function showLabItemInfo(key) {
  const item = LAB_ITEMS[key];
  const cat = LAB_CAT_OF[key];
  const profile = currentProfile();
  const sex = profile.sex;
  const ref = labRefText(item, sex);
  const unit = item.kind === 'qual' || item.kind === 'text' ? '' : item.unit;
  const hist = labHistory(key);
  const sexNote = item.range?.M && !sex
    ? '<p class="muted small">此項目男女參考值不同。到「設定 → 家庭成員」設定生理性別，判讀會更準確。</p>' : '';
  const numericHist = hist.map((h) => ({ t: new Date(h.time).getTime(), v: labNumber(h.value) })).filter((h) => h.v != null && !Number.isNaN(h.v));
  const html = `
    <h4>臨床意義</h4>
    <p>${escapeHTML(item.desc)}</p>
    ${item.kind !== 'text' ? `<h4>參考值</h4><p class="ref">${escapeHTML(ref || '未提供')}${ref && unit ? ' ' + escapeHTML(unit) : ''}</p>${sexNote}` : ''}
    ${hist.length ? `<h4>${escapeHTML(profile.name)}的紀錄</h4>
      ${numericHist.length > 1 && isNumericItem(item) ? '<canvas class="spark" id="sheet-spark"></canvas>' : ''}
      <ul class="sheet-hist">${hist.map((h) => {
        const st = evalLab(item, h.value, sex);
        return `<li><span>${fmtDate(h.time)}</span><span>${escapeHTML(String(h.value))}${unit ? ' ' + escapeHTML(unit) : ''} ${badgeHTML(st)}</span></li>`;
      }).join('')}</ul>` : ''}
    <h4>${escapeHTML(cat.name)}</h4>
    <p>${escapeHTML(cat.desc)}</p>
    <p class="muted small" style="margin-top:12px">參考值依各醫院檢驗方法略有不同，請以報告上的參考值為準。判讀僅供參考，不能取代醫師診斷。</p>`;
  openSheet(cat.name, `${item.code}　${item.name}`, html, () => {
    if (numericHist.length > 1 && isNumericItem(item)) drawSpark($('#sheet-spark'), numericHist.reverse(), labRange(item, sex));
  });
}

function showLabCategoryInfo(catKey) {
  const cat = LAB_CATEGORIES.find((c) => c.key === catKey);
  const sex = currentProfile().sex;
  const html = `
    <h4>臨床意義</h4>
    <p>${escapeHTML(cat.desc)}</p>
    <h4>包含項目</h4>
    <ul class="sheet-items">${cat.items.map((it) => `<li><button type="button" data-info="${it.key}"><span><strong>${escapeHTML(it.code)}</strong> ${escapeHTML(it.name)}</span><span class="ref">${escapeHTML(labRefText(it, sex))}${labRefText(it, sex) && it.unit && it.kind !== 'qual' && it.kind !== 'text' && !it.ref ? ' ' + escapeHTML(it.unit) : ''}</span></button></li>`).join('')}</ul>`;
  openSheet('檢驗類別', cat.name, html);
}

/** 小型趨勢圖，淺色帶表示參考範圍 */
function drawSpark(canvas, points, range) {
  if (!canvas) return;
  const css = getComputedStyle(document.documentElement);
  const color = css.getPropertyValue('--primary').trim();
  const muted = css.getPropertyValue('--muted').trim();
  const border = css.getPropertyValue('--border').trim();
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth, H = 70;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vs = points.map((p) => p.v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (range?.low != null) lo = Math.min(lo, range.low);
  if (range?.high != null) hi = Math.max(hi, range.high);
  const pad = (hi - lo) * 0.15 || 1;
  lo -= pad; hi += pad;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const X = (t) => 8 + ((t - t0) / (t1 - t0 || 1)) * (W - 16);
  const Y = (v) => 6 + (1 - (v - lo) / (hi - lo)) * (H - 12);
  if (range && (range.low != null || range.high != null)) {
    ctx.fillStyle = border;
    const yTop = Y(range.high ?? hi), yBot = Y(range.low ?? lo);
    ctx.fillRect(0, yTop, W, yBot - yTop);
  }
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p.v)) : ctx.moveTo(X(p.t), Y(p.v))));
  ctx.stroke();
  ctx.fillStyle = color;
  for (const p of points) { ctx.beginPath(); ctx.arc(X(p.t), Y(p.v), 3, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = muted; ctx.font = '10px system-ui, sans-serif';
}

function onInfoClick(ev) {
  const itemBtn = ev.target.closest('[data-info]');
  if (itemBtn) { ev.preventDefault(); showLabItemInfo(itemBtn.dataset.info); return; }
  const catBtn = ev.target.closest('[data-cat]');
  if (catBtn) { ev.preventDefault(); showLabCategoryInfo(catBtn.dataset.cat); }
}

/* ---------- 健康建議（每月回顧） ---------- */
let adviceArea = '';

const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const parseMonthKey = (k) => { const [y, m] = k.split('-').map(Number); return { y, m: m - 1 }; };

function adviceSettings() {
  local.advice = { day: 1, enabled: true, reviewed: {}, notified: {}, ...(local.advice || {}) };
  return local.advice;
}

/** 某月月底時的最新檢驗結果 */
function labLatestAsOf(end) {
  const out = {};
  for (const r of myLabReports()) {
    if (new Date(r.time) >= end) continue;
    for (const [key, value] of Object.entries(r.values)) {
      if (LAB_ITEMS[key] && out[key] == null && value !== '' && value != null) out[key] = { value, time: r.time };
    }
  }
  return out;
}

function monthAdherence(y, m) {
  let due = 0, taken = 0;
  const now = Date.now();
  const end = new Date(y, m + 1, 1);
  for (let d = new Date(y, m, 1); d < end && d.getTime() <= now; d.setDate(d.getDate() + 1)) {
    for (const slot of doseSlots(dayKey(d), local.currentProfileId)) {
      if (slotDate(slot.date, slot.time) > now) continue;
      due++;
      if (slot.log?.status === 'taken') taken++;
    }
  }
  return { due, taken };
}

function adviceFor(key) {
  const { y, m } = parseMonthKey(key);
  const entries = myEntries();
  const now = new Date();
  const result = buildAdvice({
    profile: currentProfile(), entries, labLatest: labLatestAsOf(new Date(y, m + 1, 1)),
    adherence: monthAdherence(y, m), year: y, month: m, now,
  });
  const prev = monthStats(entries, m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1, now);
  return { ...result, prev, y, m };
}

function adviceMonths() {
  const keys = new Set([monthKey(new Date())]);
  for (const e of mine('entries')) keys.add(e.time.slice(0, 7));
  return [...keys].filter((k) => /^\d{4}-\d\d$/.test(k) && k <= monthKey(new Date())).sort().reverse();
}

/** 首頁卡片：到了每月提醒日，提示查看上個月的回顧 */
function pendingReviewMonth() {
  const st = adviceSettings();
  const now = new Date();
  const cur = monthKey(now);
  if (!st.enabled || now.getDate() < st.day || st.reviewed[local.currentProfileId] === cur) return null;
  const prevKey = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  return mine('entries').some((e) => e.time.startsWith(prevKey)) ? prevKey : cur;
}

function renderHomeAdvice() {
  const card = $('#home-advice');
  const key = myEntries().length ? pendingReviewMonth() : null; // 還沒有任何紀錄時不提醒回顧
  card.classList.toggle('hidden', !key);
  if (!key) return;
  const a = adviceFor(key);
  const warn = a.findings.filter((f) => f.level === 'warn');
  card.dataset.month = key;
  card.innerHTML = `
    <div class="icon">📅</div>
    <div class="body">
      <div class="title">${a.y} 年 ${a.m + 1} 月健康回顧已整理好</div>
      <div class="meta">${warn.length ? `${warn.length} 項需要注意：${escapeHTML(warn.slice(0, 2).map((f) => f.title.split('：')[0]).join('、'))}${warn.length > 2 ? '…' : ''}` : '查看本月的飲食、睡眠、運動建議'}</div>
    </div>
    <div class="chev">›</div>`;
}

function markReviewed() {
  const st = adviceSettings();
  const now = new Date();
  if (now.getDate() >= st.day) {
    st.reviewed[local.currentProfileId] = monthKey(now);
    persistLocal();
    scheduleNativeReminders();
  }
}

function renderAdvice() {
  const sel = $('#advice-month');
  const months = adviceMonths();
  const prevValue = sel.value;
  const curKey = monthKey(new Date());
  sel.innerHTML = months.map((k) => {
    const { y, m } = parseMonthKey(k);
    return `<option value="${k}">${y} 年 ${m + 1} 月${k === curKey ? '（本月）' : ''}</option>`;
  }).join('');
  sel.value = months.includes(prevValue) ? prevValue : months[0];

  const a = adviceFor(sel.value);
  const s = a.stats;
  const warn = a.findings.filter((f) => f.level === 'warn');
  const label = `${a.m + 1} 月`;
  const prevLabel = `${a.m === 0 ? 12 : a.m} 月`;

  const isCurrent = sel.value === curKey;
  $('#advice-overview-title').textContent = `${isCurrent ? '本月' : label}概況`;
  const noData = s.recordedDays === 0 && !Object.keys(labLatestAsOf(new Date(a.y, a.m + 1, 1))).length;
  $('#advice-highlight').innerHTML = noData
    ? `<p class="lead">${label}還沒有紀錄</p><p class="muted small">記錄體重、血壓、睡眠、運動，或在「檢驗」拍下報告後，這裡會依你的資料整理建議。下方先提供一般建議。</p>`
    : warn.length
    ? `<p class="lead">${label}有 ${warn.length} 項需要注意</p><ul>${warn.slice(0, 4).map((f) => `<li>${escapeHTML(f.title)}</li>`).join('')}</ul>
       <p class="muted small">點下方的建議可以看到具體做法與依據的指引。</p>`
    : `<p class="lead">${label}沒有需要特別注意的項目</p><p class="muted small">繼續保持，下方有維持健康的一般建議。</p>`;

  const rows = monthCompareRows(s, a.prev);
  $('#advice-compare-empty').classList.toggle('hidden', rows.length > 0);
  $('#advice-compare').innerHTML = rows.length ? `
    <thead><tr><th>項目</th><th>${label}</th><th>${prevLabel}</th></tr></thead>
    <tbody>${rows.map((r) => {
      const show = (v) => (v == null ? '—' : `${r.fmt(v)} <span class="muted small">${r.unit}</span>`);
      let delta = '';
      if (r.cur != null && r.prev != null) {
        const c = Array.isArray(r.cur) ? r.cur[0] : r.cur, p = Array.isArray(r.prev) ? r.prev[0] : r.prev;
        const diff = c - p;
        if (Math.abs(diff) >= Math.abs(p) * 0.02 && Math.abs(diff) > 0.05) {
          const cls = r.betterLow == null ? '' : (diff < 0) === r.betterLow ? ' better' : ' worse';
          delta = ` <span class="delta${cls}">${diff > 0 ? '▲' : '▼'}</span>`;
        }
      }
      return `<tr><td>${r.label}</td><td>${show(r.cur)}${delta}</td><td>${show(r.prev)}</td></tr>`;
    }).join('')}</tbody>` : '';
  const labDates = Object.values(labLatestAsOf(new Date(a.y, a.m + 1, 1))).map((v) => v.time).sort().reverse();
  $('#advice-coverage').textContent = [
    `${label}${s.days} 天中有 ${s.recordedDays} 天有紀錄`,
    a.bmi ? `BMI ${Math.round(a.bmi * 10) / 10}` : '',
    labDates.length ? `參考檢驗報告：${fmtDate(labDates[0])}` : '尚無檢驗報告',
  ].filter(Boolean).join(' · ');

  document.querySelectorAll('.advice-filter .chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.area === adviceArea)));
  const list = $('#advice-list');
  const items = a.findings.filter((f) => !adviceArea || f.area === adviceArea);
  list.innerHTML = items.map((f) => `
    <details class="card advice"${f.level === 'warn' ? ' open' : ''}>
      <summary>
        <span class="a-icon" aria-hidden="true">${AREA_ICON[f.area]}</span>
        <span class="a-title">${escapeHTML(f.title)}</span>
        ${f.level === 'warn' ? '<span class="badge warn">需注意</span>' : f.level === 'ok' ? '<span class="badge ok">良好</span>' : `<span class="a-area">${AREA_LABEL[f.area]}</span>`}
        ${f.detail ? `<span class="a-detail">${escapeHTML(f.detail)}</span>` : ''}
      </summary>
      <div class="a-body">
        <ul>${f.actions.map((t) => `<li>${escapeHTML(t)}</li>`).join('')}</ul>
        ${f.sources.length ? `<div class="a-src">依據：${f.sources.map((k) => `<span><span class="region">${ADVICE_SOURCES[k].region}</span>${escapeHTML(ADVICE_SOURCES[k].name)}</span>`).join('')}</div>` : ''}
      </div>
    </details>`).join('') || '<p class="muted small">這個分類目前沒有建議。</p>';

  const st = adviceSettings();
  $('#advice-day').value = String(st.day);
  $('#advice-enabled').checked = st.enabled;
  markReviewed();
  renderInsights();
}

function exportAdviceICS() {
  const st = adviceSettings();
  const name = live('profiles').length > 1 ? currentProfile().name : '';
  download(`每月健康回顧${name ? '-' + name : ''}.ics`, buildMonthlyICS(st.day, name), 'text/calendar');
  toast('已匯出，用手機開啟檔案即可加入行事曆');
}

/** 每月提醒日：App 開著時跳一次通知（每位成員每月一次） */
async function checkMonthlyReminder() {
  if (Native.enabled) return; // App 版由系統通知排程
  const st = adviceSettings();
  const now = new Date();
  const cur = monthKey(now);
  if (!st.enabled || now.getDate() < st.day) return;
  for (const p of live('profiles')) {
    if (st.notified[p.id] === cur || st.reviewed[p.id] === cur) continue;
    st.notified[p.id] = cur;
    persistLocal();
    if (!notificationsSupported() || Notification.permission !== 'granted') continue;
    const title = `📅 ${live('profiles').length > 1 ? p.name + '：' : ''}每月健康回顧`;
    const options = { body: '查看上個月的飲食、睡眠、運動建議與追蹤提醒。', tag: `advice-${p.id}-${cur}`, icon: 'icon.svg', data: { view: 'advice', profileId: p.id } };
    try {
      const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (reg) await reg.showNotification(title, options); else new Notification(title, options);
    } catch (e) { console.warn(e); }
  }
}

/* ---------- 手機 App：預先排程系統通知 ---------- */
const NATIVE_HORIZON_DAYS = 14;

function nativeReminderItems() {
  const items = [];
  const now = Date.now();
  const multi = live('profiles').length > 1;
  for (let i = 0; i < NATIVE_HORIZON_DAYS; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    for (const s of doseSlots(dayKey(d))) {
      const at = slotDate(s.date, s.time);
      if (s.log || at <= now) continue;
      const p = getById('profiles', s.med.profileId);
      items.push({
        key: `dose:${s.id}`, at, action: 'DOSE', extra: { doseId: s.id },
        title: `💊 ${multi && p ? p.name + '：' : ''}該吃藥了`,
        body: `${s.time} ${s.med.name}${s.med.dose ? '　' + s.med.dose : ''}`,
      });
    }
  }
  items.push(...rehabReminderItems(NATIVE_HORIZON_DAYS), ...bp722ReminderItems(NATIVE_HORIZON_DAYS), ...medSupplyReminderItems(NATIVE_HORIZON_DAYS));
  // 系統對每個 App 的預約通知數量有上限（iOS 只保留最近 64 個），只排最近的；每月回顧一定保留
  const limit = Native.platform === 'ios' ? 60 : 120;
  items.sort((a, b) => a.at - b.at);
  const monthly = [];
  const st = adviceSettings();
  if (st.enabled) {
    for (const p of live('profiles')) {
      const today = new Date();
      let at = new Date(today.getFullYear(), today.getMonth(), st.day, 9, 0);
      if (at <= today || st.reviewed[p.id] === monthKey(today)) at = new Date(today.getFullYear(), today.getMonth() + 1, st.day, 9, 0);
      monthly.push({
        key: `monthly:${p.id}:${monthKey(at)}`, at, extra: { view: 'advice', profileId: p.id },
        title: `📅 ${multi ? p.name + '：' : ''}每月健康回顧`,
        body: '查看上個月的飲食、睡眠、運動建議與追蹤提醒。',
      });
    }
  }
  return [...items.slice(0, Math.max(0, limit - monthly.length)), ...monthly].sort((a, b) => a.at - b.at);
}

let nativeTimer = null;
function scheduleNativeReminders(delay = 1500) {
  if (!Native.enabled) return;
  clearTimeout(nativeTimer);
  nativeTimer = setTimeout(() => Native.schedule(nativeReminderItems()).catch((e) => console.warn('排程通知失敗', e)), delay);
}

function openAdvice(month, profileId) {
  if (profileId && profileId !== local.currentProfileId && getById('profiles', profileId)) {
    local.currentProfileId = profileId;
    persistLocal();
  }
  showView('advice');
  if (month) { $('#advice-month').value = month; renderAdvice(); }
}

/* ---------- 歷史 ---------- */
function renderHistory() {
  const list = $('#history');
  const filter = $('#h-filter').value;
  const items = [];
  if (filter !== 'med' && filter !== 'lab' && filter !== 'rehab') {
    for (const e of myEntries()) if (!filter || e.type === filter) items.push({ kind: 'entry', at: new Date(e.time), e });
  }
  if (!filter || filter === 'lab') {
    for (const r of myLabReports()) items.push({ kind: 'lab', at: new Date(r.time), r });
  }
  if (!filter || filter === 'med') {
    const meds = new Map(db.meds.map((m) => [m.id, m]));
    for (const d of mine('doses')) items.push({ kind: 'dose', at: new Date(d.status === 'taken' ? d.at : `${d.date}T${d.time}`), d, med: meds.get(d.medId) });
  }
  if (!filter || filter === 'rehab') {
    for (const r of mine('rehab')) items.push({ kind: 'rehab', at: new Date(r.time), r });
  }
  items.sort((a, b) => b.at - a.at);

  list.innerHTML = '';
  $('#history-empty').classList.toggle('hidden', items.length > 0);

  let lastDay = null;
  for (const item of items) {
    const dk = dayKey(item.at);
    if (dk !== lastDay) {
      const li = document.createElement('li');
      li.className = 'day';
      li.textContent = fmtDay(dk);
      list.appendChild(li);
      lastDay = dk;
    }
    if (item.kind === 'lab') { list.appendChild(labReportItem(item.r)); continue; }
    if (item.kind === 'rehab') { list.appendChild(rehabHistoryItem(item.r)); continue; }
    const li = document.createElement('li');
    li.className = 'entry';
    if (item.kind === 'dose') {
      const { d, med } = item;
      const name = med && !med.deleted ? med.name : '（已刪除的藥物）';
      li.innerHTML = `
        <div class="icon">💊</div>
        <div class="body">
          <div class="main">${escapeHTML(name)}　${d.status === 'taken' ? '已服用' : '<span class="muted">略過</span>'}</div>
          <div class="meta">${fmtTime(item.at)} · 預定 ${d.time}</div>
        </div>
        <div class="actions"><button data-act="del" aria-label="刪除">🗑️</button></div>`;
      li.querySelector('[data-act="del"]').addEventListener('click', () => {
        if (!confirm('確定刪除這筆服藥紀錄？')) return;
        remove('doses', d.id);
        renderHistory();
      });
    } else {
      const { e } = item;
      const t = TYPES[e.type];
      const status = assess(e);
      li.innerHTML = `
        <div class="icon">${t.icon}</div>
        <div class="body">
          <div class="main">${t.label}　${escapeHTML(describe(e))}${status ? `<span class="badge ${status.level}">${escapeHTML(status.text)}</span>` : ''}</div>
          <div class="meta">${fmtTime(item.at)}${e.note ? ' · ' + escapeHTML(e.note) : ''}</div>
        </div>
        <div class="actions">
          <button data-act="edit" aria-label="編輯">✏️</button>
          <button data-act="del" aria-label="刪除">🗑️</button>
        </div>`;
      li.querySelector('[data-act="edit"]').addEventListener('click', () => startEdit(e.id));
      li.querySelector('[data-act="del"]').addEventListener('click', () => {
        if (!confirm(`確定刪除這筆${t.label}紀錄？`)) return;
        remove('entries', e.id);
        renderHistory();
        toast('已刪除');
      });
    }
    list.appendChild(li);
  }
}

/* ---------- 設定：成員 ---------- */
let editingProfileId = null;
let pickedAvatar = AVATARS[0];

function renderProfiles() {
  const list = $('#profile-list');
  list.innerHTML = '';
  const profiles = live('profiles');
  for (const p of profiles) {
    const count = live('entries').filter((e) => e.profileId === p.id).length;
    const medCount = live('meds').filter((m) => m.profileId === p.id).length;
    const li = document.createElement('li');
    li.className = 'entry' + (p.id === local.currentProfileId ? ' current' : '');
    li.innerHTML = `
      <div class="icon">${escapeHTML(p.avatar || '🙂')}</div>
      <div class="body">
        <div class="main">${escapeHTML(p.name)}${p.id === local.currentProfileId ? '<span class="badge ok">目前</span>' : ''}</div>
        <div class="meta">${[{ M: '男', F: '女' }[p.sex], p.birthYear && `${new Date().getFullYear() - p.birthYear} 歲`, p.height && `身高 ${p.height} cm`, p.goalWeight && `目標 ${p.goalWeight} kg`, `${count} 筆紀錄`, medCount && `${medCount} 種藥物`].filter(Boolean).join(' · ')}</div>
      </div>
      <div class="actions">
        <button data-act="edit" aria-label="編輯">✏️</button>
        <button data-act="del" aria-label="刪除">🗑️</button>
      </div>`;
    li.querySelector('.body').addEventListener('click', () => p.id !== local.currentProfileId && switchProfile(p.id));
    li.querySelector('[data-act="edit"]').addEventListener('click', () => openProfileForm(p));
    const del = li.querySelector('[data-act="del"]');
    del.disabled = profiles.length <= 1;
    del.title = profiles.length <= 1 ? '至少需要保留一位成員' : '';
    del.addEventListener('click', () => {
      if (!confirm(`確定刪除成員「${p.name}」以及他的所有紀錄與藥物？此動作無法復原。`)) return;
      removeProfile(p.id);
      closeProfileForm();
      renderView();
      toast('已刪除成員');
    });
    list.appendChild(li);
  }
}

function openProfileForm(p) {
  editingProfileId = p?.id || null;
  $('#profile-form-title').textContent = p ? '編輯成員' : '新增成員';
  $('#p-name').value = p?.name || '';
  $('#p-height').value = p?.height ?? '';
  $('#p-goal').value = p?.goalWeight ?? '';
  $('#p-water').value = p ? (p.waterGoal ?? '') : DEFAULT_PROFILE.waterGoal;
  $('#p-sex').value = p?.sex || '';
  $('#p-birth').value = p?.birthYear ?? '';
  pickedAvatar = p?.avatar || AVATARS[live('profiles').length % AVATARS.length];
  const wrap = $('#p-avatars');
  wrap.innerHTML = '';
  for (const a of AVATARS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = a;
    b.setAttribute('aria-pressed', a === pickedAvatar);
    b.addEventListener('click', () => {
      pickedAvatar = a;
      wrap.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', c === b));
    });
    wrap.appendChild(b);
  }
  $('#profile-form').classList.remove('hidden');
  $('#profile-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('#p-name').focus({ preventScroll: true });
}

function closeProfileForm() {
  editingProfileId = null;
  $('#profile-form').classList.add('hidden');
}

function onSubmitProfile(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const num = (sel) => ($(sel).value === '' ? null : Number($(sel).value));
  const existing = editingProfileId && getById('profiles', editingProfileId);
  const { auto, ...base } = existing || { id: uid() };
  const rec = upsert('profiles', {
    ...base,
    name: $('#p-name').value.trim(), avatar: pickedAvatar,
    height: num('#p-height'), goalWeight: num('#p-goal'), waterGoal: num('#p-water'),
    sex: $('#p-sex').value || null,
    birthYear: num('#p-birth'),
  });
  if (!rec) return;
  closeProfileForm();
  if (!existing) {
    switchProfile(rec.id);
  } else {
    renderView();
    toast('已儲存');
  }
}

/* ---------- 設定：雲端同步 ---------- */
const SYNC_TEXT = { off: '未啟用', idle: '已同步', syncing: '同步中…', error: '同步失敗', offline: '離線（恢復連線後會自動同步）' };

function renderSync() {
  const connected = Sync.enabled;
  const mode = connected || $('#sync-form').dataset.open === '1' ? 'cloud' : 'local';
  document.querySelectorAll('[name="storage-mode"]').forEach((r) => (r.checked = r.value === mode));
  $('#sync-form').classList.toggle('hidden', connected || mode !== 'cloud');
  $('#sync-connected').classList.toggle('hidden', !connected);
  if (!$('#s-server').value && /^https?:$/.test(location.protocol)) $('#s-server').value = location.origin;
  if (connected) {
    $('#s-account-label').textContent = local.sync.account;
    $('#s-server-label').textContent = local.sync.server;
  }
  renderSyncStatus();
}

function renderSyncStatus() {
  const st = Sync.status;
  const btn = $('#btn-sync');
  btn.classList.toggle('hidden', !Sync.enabled);
  btn.className = `icon-btn sync-indicator ${st.state}${Sync.enabled ? '' : ' hidden'}`;
  btn.textContent = st.state === 'error' || st.state === 'offline' ? '⚠︎' : '☁︎';
  btn.title = `雲端同步：${SYNC_TEXT[st.state]}${st.message ? '（' + st.message + '）' : ''}`;
  const label = $('#s-status');
  if (label) {
    label.textContent = SYNC_TEXT[st.state] + (st.state === 'idle' && st.lastSyncAt ? `（${fmtAgo(st.lastSyncAt)}）` : '');
  }
  $('#sync-error').textContent = st.state === 'error' ? st.message : '';
}

async function onConnectSync(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const btn = $('#btn-connect');
  btn.disabled = true;
  btn.textContent = '連線中…';
  $('#sync-error').textContent = '';
  try {
    await Sync.connect($('#s-server').value, $('#s-account').value, $('#s-password').value);
    $('#s-password').value = '';
    $('#sync-form').dataset.open = '';
    toast('已啟用雲端同步');
    renderView();
  } catch (e) {
    $('#sync-error').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '連線並同步';
  }
}

/* ---------- 設定：備份 ---------- */
function renderSettings() {
  renderProfiles();
  renderSync();
  renderCloudBackup();
  renderStorageStatus();
  renderSnapshots();
  renderCareSettings();
  renderCarePush();
  renderTherapistSettings();
  renderPrefsSettings();
  renderAiSettings();
}

/** 試算表公式注入防護：以 = + - @ 或 Tab 開頭的文字（例如個案傳來的名稱）前面加 '，Excel 才不會當成公式執行；數字不受影響 */
const csvSafe = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);

function download(filename, content, mime) {
  if (Native.enabled) {
    // App 內無法直接下載檔案：改用系統分享選單（可存到雲端硬碟、檔案、LINE…）
    return Native.shareFile(filename, content).catch((e) => toast(`無法分享檔案：${e.message || e}`));
  }
  if (Line.inClient) {
    // LINE 內建瀏覽器無法下載檔案：交給手機的預設瀏覽器
    if (Line.canSaveFile(content)) return Line.saveFile(filename, content, mime);
    return toast('檔案太大，LINE 裡無法匯出。請改用「備份」複製備份內容。');
  }
  const blob = new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportJSON() {
  const data = { app: 'health-tracker', exportedAt: new Date().toISOString(), ...db };
  download(`health-${dayKey(new Date())}.json`, JSON.stringify(data, null, 2), 'application/json');
  markBackedUp();
}

function markBackedUp() {
  local.lastBackupAt = Date.now();
  persistLocal();
  if (currentView === 'settings') renderStorageStatus();
}

/* ---------- 資料保存狀態 ---------- */
const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const remindDays = () => (local.backupRemindDays ?? 30);

function daysSinceBackup() {
  return local.lastBackupAt ? Math.floor((Date.now() - local.lastBackupAt) / 864e5) : null;
}

/** 有一定資料量、且超過 30 天沒備份（或從沒備份過且已使用 14 天以上）時提醒 */
function needsBackupReminder() {
  const records = live('entries').length;
  if (records < 20) return false;
  const d = daysSinceBackup();
  if (!remindDays()) return false;
  if (d != null) return d >= remindDays();
  const first = Math.min(...live('entries').map((e) => e.updatedAt || Date.now()));
  return Date.now() - first > 14 * 864e5;
}

function renderHomeBackup() {
  const card = $('#home-backup');
  const show = needsBackupReminder() && local.backupSnoozeUntil !== dayKey(new Date());
  card.classList.toggle('hidden', !show);
  if (!show) return;
  const d = daysSinceBackup();
  card.innerHTML = `
    <div class="icon">💾</div>
    <div class="body">
      <div class="title">${d == null ? '還沒有備份過資料' : `已經 ${d} 天沒有備份`}</div>
      <div class="meta">${Native.platform === 'ios' ? '資料只存在這支手機，建議定期匯出備份檔' : '資料只存在這台裝置，建議備份到 iCloud 或 Google 雲端硬碟'}</div>
    </div>
    <div class="chev">›</div>`;
}

async function renderStorageStatus() {
  const total = COLLECTIONS.reduce((n, c) => n + live(c).length, 0);
  $('#st-backend').textContent = Native.enabled ? '這支手機（App 內部資料庫）'
    : storage.backend === 'indexedDB' ? '這台裝置（IndexedDB 資料庫）' : '這台裝置（localStorage，容量較小）';
  // App 內的資料不會被瀏覽器清除，只有解除安裝或清除 App 資料時才會刪除
  const persisted = Native.enabled ? true : storage.persisted ?? await requestPersistentStorage(false);
  const pEl = $('#st-persist');
  pEl.textContent = persisted === true ? '已受保護' : persisted === false ? '未受保護' : '此瀏覽器不支援';
  pEl.className = persisted === true ? 'ok' : persisted === false ? 'warn' : '';
  $('#btn-persist').classList.toggle('hidden', persisted !== false);
  const est = await storageEstimate();
  $('#st-usage').textContent = `${total.toLocaleString()} 筆資料${est?.usage != null ? ` · ${fmtBytes(est.usage)}${est.quota ? `／可用約 ${fmtBytes(est.quota)}` : ''}` : ''}`;
  const d = daysSinceBackup();
  const bEl = $('#st-backup');
  bEl.textContent = d == null ? '從未備份' : d === 0 ? '今天' : `${d} 天前`;
  bEl.className = d == null || (remindDays() && d >= remindDays()) ? 'warn' : 'ok';
  const tips = [];
  if (storage.error) tips.push(`⚠️ 最近一次儲存失敗（${storage.error}），請立即備份。`);
  if (Native.enabled) tips.push('資料存在 App 內，不會被自動清除；Android 的系統備份（設定 → Google → 備份）也會一併備份 App 資料；iPhone 請定期用下方「匯出備份檔」存一份備份。解除安裝 App 會刪除資料，請先備份。');
  else if (isIOS() && !isStandalone()) tips.push('iPhone／iPad：在 Safari 中，網站若 7 天沒有使用，資料可能被系統清除。請點「分享 → 加入主畫面」，從主畫面開啟 App 就不受此限制。');
  else if (persisted === false) tips.push('瀏覽器空間不足時可能清除未受保護的網站資料。把 App 安裝到主畫面或桌面，並常常使用，瀏覽器較容易同意長期保存。');
  if (storage.backend !== 'indexedDB') tips.push('這個瀏覽器（或無痕模式）無法使用 IndexedDB，容量約 5 MB，請定期備份。');
  if (!Native.enabled) tips.push('清除瀏覽器的網站資料會一併刪除紀錄，換手機前請先備份。');
  $('#st-tip').textContent = tips.join(' ');
}

/* ---------- 自動還原點 ---------- */
const fmtStamp = (t) => { const d = new Date(t); return `${fmtDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

async function renderSnapshots() {
  const on = AutoBackup.settings().on;
  $('#st-autobackup').checked = on;
  $('#st-autobackup').disabled = !AutoBackup.available();
  $('#st-remind-days').value = String(remindDays());
  const notes = {
    ios: '也會在「檔案」App →「我的 iPhone」→「健康紀錄」→「自動備份」存一份備份檔；換手機前，請把最新的備份檔存到你選擇的地方。',
    android: 'Android 的系統備份（設定 → Google → 備份）會把 App 資料和這些還原點一起備份到 Google 雲端硬碟；還原點總大小限制在約 12 MB，避免超過系統備份的上限。',
  };
  $('#snap-note').textContent = !AutoBackup.available()
    ? '這個瀏覽器（或無痕模式）無法使用 IndexedDB，不能保留還原點，請定期匯出備份。'
    : `每天第一次打開時保留一份，最多 ${AutoBackup.KEEP_AUTO} 份；匯入、還原或清除全部資料前也會先留一份。誤刪或匯入錯誤時可以從這裡找回。${notes[Native.platform] || '還原點存在這個瀏覽器裡，清除瀏覽器資料或換手機時會一起消失，請另外備份到雲端。'}`;
  const snaps = await AutoBackup.list();
  $('#btn-snap-clear').classList.toggle('hidden', !snaps.length);
  $('#snap-list').innerHTML = snaps.length ? snaps.map((sn) => `
    <li>
      <div class="body">
        <div class="title">${fmtStamp(sn.at)}<span class="tag">${AutoBackup.REASONS[sn.reason] || ''}</span></div>
        <div class="meta">${escapeHTML(sn.profiles.join('、'))} · ${sn.records} 筆紀錄 · ${sn.meds} 種藥</div>
      </div>
      <button type="button" class="btn small-btn" data-act="restore" data-id="${sn.id}">找回</button>
      <button type="button" class="btn small-btn ghost" data-act="del" data-id="${sn.id}" aria-label="刪除 ${fmtStamp(sn.at)} 的還原點">刪除</button>
    </li>`).join('') : `<li class="muted small">${on && AutoBackup.available() ? '還沒有還原點，明天打開 App 時會自動建立。' : '目前沒有還原點。'}</li>`;
}

async function onSnapshotAction(ev) {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const snap = (await AutoBackup.list()).find((s) => s.id === btn.dataset.id);
  if (!snap) return;
  if (btn.dataset.act === 'del') {
    if (!confirm(`刪除 ${fmtStamp(snap.at)} 的還原點？`)) return;
    await AutoBackup.remove(snap.id);
    return renderSnapshots();
  }
  if (!confirm(`從 ${fmtStamp(snap.at)} 的還原點找回資料？\n\n當時有、但後來被刪除或修改的紀錄，會恢復成當時的內容；之後新增的紀錄會保留。找回前會先自動保留一份目前的資料。`)) return;
  try {
    const n = await withBusy(btn, '找回中…', () => AutoBackup.restore(snap.id));
    renderView();
    toast(n ? `已找回 ${n} 筆資料` : '目前的資料和還原點相同，不需要找回');
  } catch (e) {
    toast(e.message || '找回失敗');
  }
}

async function backupNow() {
  if (GDrive.clientId() && !Native.enabled) {
    try {
      const f = await GDrive.backup();
      local.gdrive = { ...(local.gdrive || {}), lastBackup: f.modifiedTime || new Date().toISOString() };
      markBackedUp();
      renderCloudBackup();
      return toast('已備份到 Google 雲端硬碟');
    } catch (e) {
      toast(`${e.message}，改用分享備份檔`);
    }
  }
  const r = await shareBackup();
  if (r !== 'cancelled') markBackedUp();
  if (r === 'downloaded' && !Line.inClient) toast('已下載備份檔，可存到 iCloud 雲端硬碟或 Google 雲端硬碟');
    if (r === 'copied') toast('備份檔太大無法下載，已複製備份內容：請貼到記事本，或用 LINE 傳給自己保存');
}

function exportCSV() {
  const keys = [...new Set(Object.values(TYPES).flatMap((t) => t.fields.map((f) => f.key)))];
  const q = (v) => {
    v = csvSafe(v);
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const names = new Map(live('profiles').map((p) => [p.id, p.name]));
  const rows = [['成員', '時間', '類型', '摘要', ...keys, '備註']];
  const entries = live('entries').filter((e) => TYPES[e.type] && names.has(e.profileId)).sort((a, b) => new Date(b.time) - new Date(a.time));
  for (const e of entries) {
    rows.push([names.get(e.profileId), e.time.replace('T', ' '), TYPES[e.type].label, describe(e), ...keys.map((k) => e.values[k]), e.note || '']);
  }
  const meds = new Map(db.meds.map((m) => [m.id, m]));
  for (const d of live('doses').filter((x) => names.has(x.profileId))) {
    rows.push([names.get(d.profileId), `${d.date} ${d.time}`, '服藥', `${meds.get(d.medId)?.name || ''} ${d.status === 'taken' ? '已服用' : '略過'}`, ...keys.map(() => ''), '']);
  }
  for (const r of live('entries').filter((e) => e.type === 'lab' && names.has(e.profileId) && e.values)) {
    const sex = getById('profiles', r.profileId)?.sex;
    for (const [k, v] of Object.entries(r.values)) {
      const it = LAB_ITEMS[k];
      if (!it) continue;
      const st = evalLab(it, v, sex);
      rows.push([names.get(r.profileId), r.time.replace('T', ' '), '檢驗', `${it.code} ${it.name} ${v}${it.unit && it.kind !== 'qual' && it.kind !== 'text' ? ' ' + it.unit : ''}${st ? `（${st.text}）` : ''}`, ...keys.map(() => ''), r.note || '']);
    }
  }
  // 加上 BOM 讓 Excel 正確顯示中文
  download(`health-${dayKey(new Date())}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\n'), 'text/csv');
}

/** 合併備份資料（JSON 檔或 Google 雲端硬碟），回傳新增筆數 */
function importBackupData(data) {
  AutoBackup.take('before-import');
  let incoming;
  if (Array.isArray(data?.profiles)) {
    incoming = sanitize(data);
  } else if (Array.isArray(data?.entries)) {
    // 舊版單人備份：匯入到目前的成員
    const { entries } = migrateLegacy(data, local.currentProfileId);
    incoming = sanitize({ entries });
  } else {
    throw new Error('format');
  }
  const before = new Set(COLLECTIONS.flatMap((c) => db[c].map((r) => r.id)));
  const added = COLLECTIONS.reduce((n, c) => n + incoming[c].filter((r) => !before.has(r.id) && !r.deleted).length, 0);
  db = mergeData(db, incoming);
  ensureProfile();
  persist();
  renderView();
  return added;
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      toast(`已匯入 ${importBackupData(JSON.parse(reader.result))} 筆新資料`);
    } catch {
      toast('匯入失敗：檔案格式不正確');
    }
  };
  reader.readAsText(file);
}

/* ---------- 匯入 Apple／Google 健康資料 ---------- */
let pendingImports = null;

async function onHealthFiles(fileList) {
  if (!fileList.length) return;
  const days = Number($('#hi-range').value);
  const since = days ? new Date(Date.now() - days * 864e5) : new Date(1970, 0, 1);
  since.setHours(0, 0, 0, 0);
  const prog = $('#hi-progress');
  prog.hidden = false;
  $('#hi-preview').hidden = true;
  try {
    const imports = await readHealthFiles(fileList, since, (text, p) => {
      $('#hi-text').textContent = text;
      $('#hi-bar-fill').style.width = `${Math.round((p || 0) * 100)}%`;
    });
    pendingImports = imports.filter((imp) => importSummary(imp).total > 0);
    renderImportPreview();
  } catch (e) {
    console.error(e);
    toast(e.message || '讀取失敗，請確認檔案');
  } finally {
    prog.hidden = true;
    $('#hi-bar-fill').style.width = '0';
  }
}

/** iOS App：直接讀取 Apple 健康，結果同樣顯示在預覽中，確認後才寫入 */
/** 手機 App：讀取 Apple 健康或 Health Connect，結果顯示在預覽中，確認後才寫入 */
async function onNativeHealthRead() {
  const h = Native.health;
  if (h.openStore && await h.status() === 'update') {
    if (confirm('需要先安裝或更新 Google 的「Health Connect」，要前往 Play 商店嗎？')) h.openStore();
    return;
  }
  const days = Number($('#hi-range').value) || 3650;
  const btn = $('#btn-hk');
  btn.disabled = true;
  $('#hi-preview').hidden = true;
  $('#hi-progress').hidden = false;
  $('#hi-text').textContent = `讀取${h.name}資料…`;
  try {
    const data = await h.read(days);
    if (data.errors?.length) console.warn(h.name, data.errors);
    const imp = nativeHealthToImport(data, h.source);
    pendingImports = importSummary(imp).total > 0 ? [imp] : [];
    renderImportPreview(true);
  } catch (e) {
    console.error(e);
    toast(e.message || `無法讀取${h.name}`);
  } finally {
    btn.disabled = false;
    $('#hi-progress').hidden = true;
  }
}

function renderImportPreview(fromNative = false) {
  const box = $('#hi-preview');
  box.hidden = false;
  if (!pendingImports?.length && fromNative) {
    box.innerHTML = Native.health?.source === 'hc'
      ? '<p class="small">沒有讀到這段期間的健康資料。請確認血壓計、手錶等的 App 有把資料同步到 Health Connect，並在 Health Connect 的「應用程式權限 → 健康紀錄」開啟要分享的項目，再按一次「從 Health Connect 讀取」。</p>'
      : '<p class="small">沒有讀到這段期間的健康資料。若剛才在授權畫面沒有開啟項目，請到 iPhone「設定 → 健康 → 資料取用權限與裝置 → 健康紀錄」開啟，再按一次「從 Apple 健康讀取」。</p>';
    return;
  }
  if (!pendingImports?.length) {
    box.innerHTML = '<p class="small">檔案裡沒有找到這段期間可匯入的健康資料。請確認選的是 Apple「健康」的 <code>export.zip</code>，或 Google Takeout 的 Fitbit／Fit 匯出檔，也可以把匯入期間改長一點。</p>';
    return;
  }
  const fmtD = (d) => (d ? d.replace(/-/g, '/') : '');
  box.innerHTML = pendingImports.map((imp, i) => {
    const sum = importSummary(imp);
    const lb = imp.source === 'google' && [...imp.weight.values()].some((w) => w.fitbit);
    return `<div>
      <h4>${IMPORT_TYPES_TEXT[imp.source]}　${fmtD(sum.from)} – ${fmtD(sum.to)}</h4>
      <ul>${sum.parts.map(([label, n, unit]) => `<li>${label}：${n.toLocaleString()} ${unit}</li>`).join('')}</ul>
      ${lb ? `<label class="check small"><input type="checkbox" id="hi-lb-${i}" ${fitbitWeightLooksLb(imp) ? 'checked' : ''}> Fitbit 體重單位是「磅」（勾選後換算成公斤）</label>` : ''}
    </div>`;
  }).join('') + `<div class="form-actions wrap">
      <button type="button" id="btn-hi-cancel" class="btn ghost">取消</button>
      <button type="button" id="btn-hi-apply" class="btn primary">匯入到「${escapeHTML(currentProfile().name)}」</button>
    </div>`;
  $('#btn-hi-cancel').addEventListener('click', () => { pendingImports = null; box.hidden = true; });
  $('#btn-hi-apply').addEventListener('click', applyHealthImport);
}

function applyHealthImport() {
  AutoBackup.take('before-import'); // 匯入可能取代同一天其他來源的紀錄，先留一份還原點
  // 依序處理每個來源，後處理的會和已寫入的其他來源比較
  const res = { added: 0, updated: 0 };
  for (const [i, imp] of pendingImports.entries()) {
    const all = importToEntries(imp, local.currentProfileId, { fitbitLb: !!$(`#hi-lb-${i}`)?.checked });
    const { records, replaced } = dedupeAcrossSources(all, db.entries);
    const r = upsertMany('entries', records, replaced);
    if (!r) return;
    res.added += r.added;
    res.updated += r.updated;
  }
  pendingImports = null;
  $('#hi-preview').hidden = true;
  pickDefaultChartMetric();
  toast(`已匯入 ${res.added.toLocaleString()} 筆新紀錄${res.updated ? `，更新 ${res.updated.toLocaleString()} 筆` : ''}`);
}

/* ---------- 雲端備份 ---------- */
function renderCloudBackup() {
  $('#hi-profile').textContent = currentProfile().name;
  // Google 不允許在 App 內嵌的網頁中登入，App 版改用分享選單存到雲端硬碟
  document.querySelector('.gdrive').classList.toggle('hidden', Native.enabled || Line.inClient);
  const g = local.gdrive || {};
  if (document.activeElement !== $('#gdrive-client')) $('#gdrive-client').value = g.clientId || '';
  const configured = !!GDrive.clientId();
  $('#btn-gdrive-backup').disabled = !configured;
  $('#btn-gdrive-restore').disabled = !configured;
  $('#gdrive-status').textContent = !configured
    ? '尚未設定 Google OAuth 用戶端 ID，請展開下方說明。也可以先用上面的備份按鈕。'
    : g.lastBackup ? `上次備份：${new Date(g.lastBackup).toLocaleString('zh-TW')}` : '已設定，尚未備份過。';
}

async function withBusy(btn, label, fn) {
  const text = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try { return await fn(); } finally { btn.textContent = text; btn.disabled = false; }
}

async function onGDriveBackup(ev) {
  try {
    const f = await withBusy(ev.currentTarget, '備份中…', () => GDrive.backup());
    local.gdrive = { ...(local.gdrive || {}), lastBackup: f.modifiedTime || new Date().toISOString() };
    markBackedUp();
    renderCloudBackup();
    toast('已備份到 Google 雲端硬碟');
  } catch (e) {
    toast(e.message);
  }
}

async function onGDriveRestore(ev) {
  try {
    const found = await withBusy(ev.currentTarget, '讀取中…', () => GDrive.restore());
    if (!found) return toast('Google 雲端硬碟中還沒有備份');
    if (!confirm(`找到 ${new Date(found.modifiedTime).toLocaleString('zh-TW')} 的備份，要合併到這台裝置嗎？（現有資料會保留，較新的版本為準）`)) return;
    toast(`已還原 ${importBackupData(found.data)} 筆新資料`);
  } catch (e) {
    toast(e.message === 'format' ? '備份檔格式不正確' : e.message);
  }
}

async function clearAll() {
  const msg = Sync.enabled
    ? '確定清除所有成員、紀錄與藥物？雲端與其他同步裝置上的資料也會一起刪除。'
    : '確定清除所有成員、紀錄與藥物？建議先匯出備份。';
  if (!confirm(msg)) return;
  const snap = await AutoBackup.take('before-clear');
  for (const c of COLLECTIONS) db[c] = db[c].map((r) => (r.deleted ? r : tombstone(c, r)));
  ensureProfile();
  persist();
  // 手機裡的自動備份檔也一起刪掉；清除前的資料只留在「自動還原點」，可以在那裡找回或刪除
  await Native.clearBackupFiles().catch(() => {});
  renderView();
  toast(snap ? '已清除全部資料。清除前的資料暫時保留在「自動還原點」，不需要時可以在那裡刪除' : '已清除全部資料');
}

/* ---------- 初始化 ---------- */
const IS_IOS_APP = Native.platform === 'ios';
async function init() {
  await loadAll();
  onExternalChange = () => { renderView(); };
  if (Native.enabled) {
    document.documentElement.classList.add('native-app');
    // App 內的說明文件改開公開網頁（WebView 無法在新視窗開啟 App 內的檔案）
    for (const el of document.querySelectorAll('a[href="privacy.html"], a[href="support.html"]')) {
      el.href = `https://1120yg-allen.github.io/fly-fly/health-tracker/${el.getAttribute('href')}`;
    }
    if (IS_IOS_APP) {
      // App Store 規範：健康資料不可存放在 iCloud，iPhone 版一律改稱「匯出備份檔」，由使用者自行決定存放位置
      for (const el of document.querySelectorAll('[data-ios]')) el.textContent = el.dataset.ios;
    }
    if (Native.platform === 'android') $('#hi-section').textContent = '匯入健康資料';
    Native.init({
      onTake: (id) => takeFromNotification(id),
      onOpen: openViewFor,
    });
    onDataChange(() => scheduleNativeReminders());
    scheduleNativeReminders(800);
  }
  // 已有資料時，請瀏覽器長期保存（Chrome、Edge、Safari 不會跳出詢問）
  if (live('entries').length) requestPersistentStorage(true);

  for (const [key, t] of Object.entries(TYPES)) {
    $('#f-type').add(new Option(`${t.icon} ${t.label}`, key));
    $('#chart-metric').add(new Option(`${t.icon} ${t.label}`, key));
    $('#h-filter').add(new Option(`${t.icon} ${t.label}`, key));
  }
  $('#h-filter').add(new Option('💊 服藥', 'med'));
  $('#h-filter').add(new Option('🧪 檢驗報告', 'lab'));
  $('#h-filter').add(new Option('🧘 復健（評估、治療、安全檢查）', 'rehab'));
  renderQuickAdd();
  bindRehab();
  bindBp722();
  bindVisit();
  bindAi();
  $('#home-supply').addEventListener('click', () => showView('meds'));
  bindPrefs();

  document.querySelectorAll('.tabbar button').forEach((b) =>
    b.addEventListener('click', () => {
      if (currentView === 'lab-edit' && !leaveLabEditor()) return;
      if (b.dataset.view === 'add') startAdd(); else showView(b.dataset.view);
    }));

  // 檢驗
  $('#lab-camera').addEventListener('change', (e) => { onLabPhotos(e.target.files); e.target.value = ''; });
  $('#lab-photo').addEventListener('change', (e) => { onLabPhotos(e.target.files); e.target.value = ''; });
  $('#btn-lab-manual').addEventListener('click', () => openLabEditor());
  $('#lab-search').addEventListener('input', renderLabs);
  $('#lab-show-all').addEventListener('change', renderLabs);
  $('#lab-edit-search').addEventListener('input', renderLabEditor);
  $('#lab-edit-groups').addEventListener('input', onLabEditInput);
  $('#lab-edit-groups').addEventListener('click', onLabEditClick);
  $('#lab-form').addEventListener('submit', onSubmitLab);
  $('#btn-lab-cancel').addEventListener('click', () => { if (leaveLabEditor()) showView('labs'); });
  $('#home-lab').addEventListener('click', () => showView('labs'));
  $('#home-advice').addEventListener('click', (e) => openAdvice(e.currentTarget.dataset.month));
  $('#advice-month').addEventListener('change', renderAdvice);
  document.querySelectorAll('.advice-filter .chip').forEach((c) => c.addEventListener('click', () => { adviceArea = c.dataset.area; renderAdvice(); }));
  const daySel = $('#advice-day');
  for (let d = 1; d <= 28; d++) daySel.add(new Option(`每月 ${d} 日`, String(d)));
  daySel.addEventListener('change', () => { adviceSettings().day = Number(daySel.value); persistLocal(); scheduleNativeReminders(); toast(`已設定每月 ${daySel.value} 日提醒`); });
  $('#advice-enabled').addEventListener('change', (e) => {
    adviceSettings().enabled = e.target.checked;
    persistLocal();
    scheduleNativeReminders();
    if (e.target.checked && notificationsSupported() && Notification.permission === 'default') requestNotificationPermission();
    toast(e.target.checked ? '已開啟每月提醒' : '已關閉每月提醒');
  });
  $('#btn-advice-ics').addEventListener('click', exportAdviceICS);
  document.addEventListener('click', onInfoClick);
  $('#sheet-close').addEventListener('click', () => $('#info-sheet').close());
  $('#info-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $('#btn-settings').addEventListener('click', () => showView('settings'));
  $('#btn-sync').addEventListener('click', () => showView('settings'));
  $('#profile-switch').addEventListener('change', (e) => {
    if (e.target.value === '__new') {
      e.target.value = local.currentProfileId;
      showView('settings');
      openProfileForm(null);
    } else {
      switchProfile(e.target.value);
    }
  });

  // 健康紀錄
  $('#f-type').addEventListener('change', (e) => renderFields(e.target.value));
  $('#f-fields').addEventListener('input', updateHint);
  $('#entry-form').addEventListener('submit', onSubmitEntry);
  $('#btn-cancel-edit').addEventListener('click', () => { editingId = null; showView('history'); });
  $('#chart-metric').addEventListener('change', drawChart);
  $('#chart-range').addEventListener('change', drawChart);
  $('#h-filter').addEventListener('change', renderHistory);

  // 服藥
  $('#btn-add-med').addEventListener('click', () => openMedForm(null));
  $('#m-prn').addEventListener('change', togglePrnFields);
  for (const name of MED_SUGGESTIONS) $('#med-suggest').appendChild(new Option(name));
  // 打字時從食藥署藥品資料找建議（第一次才下載）
  let drugQuery = 0;
  $('#m-name').addEventListener('input', async (e) => {
    const q = e.target.value;
    const n = ++drugQuery;
    const list = q.trim().length >= 2 ? await suggestDrugs(q) : MED_SUGGESTIONS.map((v) => ({ value: v, label: '' }));
    if (n !== drugQuery) return; // 已經有更新的輸入
    $('#med-suggest').replaceChildren(...list.map((o) => new Option(o.label, o.value)));
  });
  $('#btn-cancel-med').addEventListener('click', closeMedForm);
  $('#btn-add-time').addEventListener('click', () => addTimeInput('20:00'));
  $('#med-form').addEventListener('submit', onSubmitMed);
  $('#btn-notify').addEventListener('click', async () => {
    if (Native.enabled) {
      const perm = await Native.permission(true);
      if (perm === 'granted') scheduleNativeReminders(0);
      else toast('請到手機「設定 → 應用程式 → 健康紀錄 → 通知」開啟');
      return renderNotifyBanner();
    }
    requestNotificationPermission().then(renderNotifyBanner);
  });
  $('#btn-exact').addEventListener('click', async () => {
    const r = await Native.openExactAlarmSettings();
    scheduleNativeReminders(0);
    renderNotifyBanner();
    if (r === 'granted') toast('已開啟準時提醒');
  });
  $('#btn-ics').addEventListener('click', exportICS);

  // 成員
  $('#btn-add-profile').addEventListener('click', () => openProfileForm(null));
  $('#btn-cancel-profile').addEventListener('click', closeProfileForm);
  $('#profile-form').addEventListener('submit', onSubmitProfile);

  // 同步
  document.querySelectorAll('[name="storage-mode"]').forEach((r) => r.addEventListener('change', () => {
    if (r.value === 'local' && Sync.enabled) {
      if (!confirm('確定停止雲端同步？資料仍會保留在這台裝置上。')) return renderSync();
      Sync.disconnect();
      toast('已停止同步');
    }
    $('#sync-form').dataset.open = r.value === 'cloud' ? '1' : '';
    renderSync();
  }));
  $('#sync-form').addEventListener('submit', onConnectSync);
  $('#btn-sync-now').addEventListener('click', () =>
    Sync.syncNow().then(() => { renderView(); toast('同步完成'); }).catch(() => {}));
  $('#btn-sync-off').addEventListener('click', () => {
    if (!confirm('確定停止雲端同步？資料仍會保留在這台裝置上。')) return;
    Sync.disconnect();
    renderSync();
    toast('已停止同步');
  });
  Sync.onStatus(renderSyncStatus);
  // 同步完成後，把照顧家人的即時通知交給伺服器排程
  Sync.onStatus((st) => { if (st.state === 'idle') CarePush.syncJobs(); });
  Sync.onRemoteChange = () => { renderView(); toast('已從雲端更新資料'); checkCare(); };
  onDataChange(() => Sync.schedule());

  // 備份
  $('#btn-export-json').addEventListener('click', exportJSON);

  // Apple／Google
  $('#hi-file').addEventListener('change', (e) => { onHealthFiles(e.target.files); e.target.value = ''; });
  $('#btn-hk').addEventListener('click', onNativeHealthRead);
  $('#btn-feedback').addEventListener('click', openFeedback);
  $('#app-version').textContent = `版本 ${self.APP_VERSION}`;
  $('#btn-share-app').addEventListener('click', async () => {
    try {
      if (await Line.share() === 'copied') toast('已複製介紹與連結，可以貼給朋友');
    } catch { toast('無法分享，請直接複製網址給朋友'); }
  });
  if (Line.inClient) {
    Line.init();
    $('#line-note').hidden = false;
    $('#paste-restore').hidden = false;
    $('#btn-paste-restore').addEventListener('click', () => {
      try {
        toast(`已還原 ${importBackupData(JSON.parse($('#paste-restore-text').value))} 筆新資料`);
        $('#paste-restore-text').value = '';
      } catch { toast('備份內容不完整或格式不對，請重新複製整段文字'); }
    });
  }
  if (Native.health) {
    Native.health.status().then((st) => {
      const ok = st !== 'unavailable';
      $('#btn-hk').hidden = !ok;
      $('#hk-note').hidden = !ok;
      if (!ok) return;
      $('#btn-hk').textContent = st === 'update' ? '安裝 Health Connect' : `從 ${Native.health.name} 讀取`;
      if (Native.health.source === 'hc') {
        $('#hk-note').textContent = 'Android App 可以讀取 Health Connect：血壓計、血糖機、手錶等的 App 同步到 Health Connect 後，按一下就能匯入。第一次會跳出授權畫面，請選擇要分享的項目（App 只讀取、不會寫入）。第一次授權時，Health Connect 通常只提供最近 30 天的資料。';
      }
    });
  }
  $('#btn-share-backup').addEventListener('click', async () => {
    const r = await shareBackup();
    if (r !== 'cancelled') markBackedUp();
    if (r === 'downloaded' && !Line.inClient) toast('已下載備份檔，可存到 iCloud 雲端硬碟或 Google 雲端硬碟');
    if (r === 'copied') toast('備份檔太大無法下載，已複製備份內容：請貼到記事本，或用 LINE 傳給自己保存');
  });
  $('#btn-backup-now').addEventListener('click', backupNow);
  $('#btn-persist').addEventListener('click', async () => {
    const ok = await requestPersistentStorage(true);
    renderStorageStatus();
    toast(ok ? '已取得長期保存' : '瀏覽器暫時沒有同意，安裝到主畫面並常使用後再試一次');
  });
  $('#home-backup').addEventListener('click', () => {
    local.backupSnoozeUntil = dayKey(new Date());
    persistLocal();
    showView('settings');
    $('#storage-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#btn-gdrive-backup').addEventListener('click', onGDriveBackup);
  $('#btn-gdrive-restore').addEventListener('click', onGDriveRestore);
  $('#btn-gdrive-save').addEventListener('click', () => {
    local.gdrive = { ...(local.gdrive || {}), clientId: $('#gdrive-client').value.trim() };
    persistLocal();
    renderCloudBackup();
    toast(local.gdrive.clientId ? '已儲存用戶端 ID' : '已清除用戶端 ID');
  });
  $('#btn-export-csv').addEventListener('click', exportCSV);
  $('#snap-list').addEventListener('click', onSnapshotAction);
  $('#btn-snap-clear').addEventListener('click', async () => {
    if (!confirm('刪除全部還原點？刪除後就無法從還原點找回資料（目前的紀錄不受影響）。')) return;
    await AutoBackup.removeAll();
    renderSnapshots();
    toast('已刪除全部還原點');
  });
  $('#home-care').addEventListener('click', onCareAction);
  $('#btn-rh-caseload').addEventListener('click', () => showView('rh-caseload'));
  $('#nhi-file').addEventListener('change', (e) => { onHealthBankFile(e.target.files[0]); e.target.value = ''; });
  $('#cl-list').addEventListener('click', onCaseloadAction);
  $('#btn-cl-csv').addEventListener('click', () => {
    const name = `caseload-${dayKey(new Date())}.csv`;
    if (Native.enabled) Native.shareFile(name, caseloadCSV()); else download(name, caseloadCSV(), 'text/csv');
  });
  $('#care-card').addEventListener('change', () => { saveCareSettings(); checkCare(); CarePush.refreshWatch(); renderCarePush(); });
  $('#btn-care-push').addEventListener('click', onCarePushButton);
  $('#st-autobackup').addEventListener('change', (e) => {
    local.autoBackup = { ...(local.autoBackup || {}), on: e.target.checked };
    persistLocal();
    toast(e.target.checked ? '已開啟自動還原點' : '已關閉自動還原點（已保留的還原點不會刪除）');
    renderSnapshots();
  });
  $('#st-remind-days').addEventListener('change', (e) => {
    local.backupRemindDays = Number(e.target.value);
    persistLocal();
    renderStorageStatus();
    renderHomeBackup();
  });
  $('#import-file').addEventListener('change', (e) => {
    if (e.target.files[0]) importJSON(e.target.files[0]);
    e.target.value = '';
  });
  $('#btn-clear').addEventListener('click', clearAll);

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (currentView === 'home') drawChart(); }, 150);
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', drawChart);

  pickDefaultChartMetric();
  $('#f-type').value = 'weight';
  $('#f-time').value = toLocalInput(new Date());
  renderFields('weight');

  // 從通知點「已服用」開啟 App 時
  const params = new URLSearchParams(location.search);
  const initialView = { '#meds': 'meds', '#advice': 'advice', '#labs': 'labs', '#rehab': 'rehab', '#bp722': 'bp722' }[location.hash] || 'home';
  // 從家人的通知開啟（?pid=）：切換到那位成員
  if (params.get('pid') && getById('profiles', params.get('pid'))) {
    local.currentProfileId = params.get('pid');
    persistLocal();
    history.replaceState(null, '', location.pathname + location.hash);
  }
  showView(initialView);
  // 治療師的計畫或個案的回報連結（資料在 # 後面）：讀取後從網址列移除
  const openRehabHash = () => {
    if (!parseRehabLink(location.hash)) return;
    const hash = location.hash;
    history.replaceState(null, '', location.pathname + location.search);
    handleRehabLink(hash);
  };
  openRehabHash();
  window.addEventListener('hashchange', openRehabHash);
  if (params.get('take')) {
    takeFromNotification(params.get('take'));
    history.replaceState(null, '', location.pathname + location.hash);
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !Native.enabled) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW 註冊失敗', e));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'take-dose') takeFromNotification(e.data.doseId);
      if (e.data?.type === 'open-meds') showView('meds');
      if (e.data?.type === 'open-view') openViewFor(e.data.view, e.data.profileId);
    });
  }

  // 服藥提醒：每 30 秒檢查一次；回到 App 時立即檢查並同步
  const onRehabReminder = (msg) => { toast(`${msg.title}　${msg.body}`); if (currentView === 'home' || currentView === 'rehab') renderView(); };
  checkReminders(onInAppReminder);
  checkRehabReminders(onRehabReminder);
  checkBp722Reminders(onRehabReminder);
  setInterval(() => { checkReminders(onInAppReminder); checkRehabReminders(onRehabReminder); checkBp722Reminders(onRehabReminder); checkCare(); }, 30e3);
  checkCare();
  checkMonthlyReminder();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    scheduleNativeReminders(0); // 補上已響過的通知，維持未來 14 天的提醒
    checkReminders(onInAppReminder);
    checkRehabReminders(onRehabReminder);
    checkBp722Reminders(onRehabReminder);
    checkMonthlyReminder();
    checkCare();
    if (currentView === 'home' || currentView === 'meds' || currentView === 'rehab') renderView();
    Sync.schedule(0);
    runAutoBackup();
  });
  window.addEventListener('online', () => Sync.schedule(0));

  if (Sync.enabled) Sync.schedule(0);
  renderSyncStatus();
  setTimeout(runAutoBackup, 1500);
}

/** 照顧家人：有新的提醒時，在 App 裡也跳出提示並更新首頁 */
function checkCare() {
  const fresh = checkCareAlerts();
  if (!fresh.length) return;
  const a = fresh[0];
  toast(`${a.icon} ${a.name}：${a.title}${fresh.length > 1 ? `（另有 ${fresh.length - 1} 則）` : ''}`);
  if (currentView === 'home') renderHomeCare();
}

/** 每天一次的自動還原點（啟動稍後再做，不拖慢開啟速度） */
function runAutoBackup() {
  AutoBackup.maybeAuto().then((snap) => { if (snap && currentView === 'settings') renderSnapshots(); }).catch(() => {});
}

document.addEventListener('DOMContentLoaded', () => init().catch((e) => {
  console.error(e);
  toast('App 啟動失敗，請重新整理');
}));
