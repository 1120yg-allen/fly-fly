'use strict';

/* ---------- 722 居家量血壓 ----------
 * 國健署與台灣高血壓學會推廣（2022 台灣高血壓指引）：連續「7」天、早上起床後與晚上睡前各量「2」次、每次量「2」遍取平均。
 * profile.bp722 = { start }：目前進行中的 7 天；每筆血壓紀錄以 entry.bp722 = { start, slot } 標記屬於哪一輪、早上或晚上。
 */
const BP722_DAYS = 7;
const BP722_TIMES = { am: '07:00', pm: '21:00' };
const BP722_SLOT_TEXT = { am: '早上', pm: '晚上' };
const BP722_SOURCES = [
  { name: '衛福部國健署：居家量血壓「722」原則', url: 'https://mohw.gov.tw/cp-16-73189-1.html' },
  { name: '衛福部國健署：2022 台灣高血壓指引與居家血壓', url: 'https://mohw.gov.tw/cp-16-81625-1.html' },
];

const bp722Slot = (d = new Date()) => (d.getHours() < 14 ? 'am' : 'pm');
const bp722Readings = (pid, start) => live('entries')
  .filter((e) => e.profileId === pid && e.type === 'bp' && e.bp722?.start === start)
  .sort((a, b) => a.time.localeCompare(b.time));

function bp722Result(readings) {
  if (!readings.length) return null;
  const avg = (list, k) => Math.round(list.reduce((s, r) => s + Number(r.values[k]), 0) / list.length);
  const res = { n: readings.length, sys: avg(readings, 'sys'), dia: avg(readings, 'dia') };
  for (const slot of ['am', 'pm']) {
    const list = readings.filter((r) => r.bp722.slot === slot);
    if (list.length) res[slot] = { n: list.length, sys: avg(list, 'sys'), dia: avg(list, 'dia') };
  }
  res.high = res.sys >= 130 || res.dia >= 80;
  return res;
}

/** 目前這一輪的進度；沒有進行中的量測時回傳 null */
function bp722State(p) {
  const start = p?.bp722?.start;
  if (!start) return null;
  const today = dateKey(new Date());
  const day = daysBetween(start, today);
  const readings = bp722Readings(p.id, start);
  const grid = Array.from({ length: BP722_DAYS }, () => ({ am: 0, pm: 0 }));
  for (const r of readings) {
    const i = daysBetween(start, r.time.slice(0, 10));
    if (i >= 0 && i < BP722_DAYS) grid[i][r.bp722.slot]++;
  }
  return { start, end: addDays(start, BP722_DAYS - 1), day, done: day >= BP722_DAYS, grid, readings, result: bp722Result(readings) };
}

/** 過去完成的每一輪（不含進行中） */
function bp722History(p) {
  const starts = [...new Set(live('entries').filter((e) => e.profileId === p.id && e.bp722?.start).map((e) => e.bp722.start))]
    .filter((s) => s !== p.bp722?.start).sort().reverse();
  return starts.map((start) => ({ start, result: bp722Result(bp722Readings(p.id, start)) }));
}

function bp722Message(res) {
  return res.high
    ? `7 天平均 ${res.sys}/${res.dia} mmHg，已達 130/80 以上。依 2022 台灣高血壓指引，居家血壓平均 ≥ 130/80 屬於高血壓，請帶這份結果給醫師，討論生活調整或治療。`
    : `7 天平均 ${res.sys}/${res.dia} mmHg，低於 130/80，在指引建議的範圍內。繼續保持，之後可以定期再量一次 722。`;
}

/* ---------- 提醒 ---------- */
function bp722ReminderItems(horizonDays) {
  const items = [];
  const now = Date.now();
  const multi = live('profiles').length > 1;
  for (const p of live('profiles')) {
    const st = bp722State(p);
    if (!st || st.done) continue;
    for (let i = Math.max(0, st.day); i < Math.min(BP722_DAYS, st.day + horizonDays); i++) {
      const date = addDays(st.start, i);
      for (const slot of ['am', 'pm']) {
        const at = slotDate(date, BP722_TIMES[slot]);
        if (at <= now || st.grid[i][slot] >= 2) continue;
        items.push({ key: `bp722:${p.id}@${date}T${BP722_TIMES[slot]}`, at, extra: { view: 'bp722', profileId: p.id },
          title: `🩺 ${multi ? p.name + '：' : ''}722 量血壓（第 ${i + 1} 天${BP722_SLOT_TEXT[slot]}）`,
          body: slot === 'am' ? '起床、上完廁所後，吃早餐和吃藥前量 2 次' : '睡前靜坐 5 分鐘後量 2 次' });
      }
    }
  }
  return items;
}

function checkBp722Reminders(onRemind) {
  const now = Date.now();
  const today = dateKey(new Date());
  let changed = false;
  for (const p of live('profiles')) {
    const st = bp722State(p);
    if (!st || st.done || st.day < 0) continue;
    for (const slot of ['am', 'pm']) {
      const key = `bp722:${p.id}@${today}T${BP722_TIMES[slot]}`;
      const t = slotDate(today, BP722_TIMES[slot]).getTime();
      if (t > now || now - t >= REMIND_WINDOW_MS || local.notified?.[key] || st.grid[st.day][slot] >= 2) continue;
      local.notified = { ...(local.notified || {}), [key]: now };
      changed = true;
      onRemind?.({ title: `🩺 722 量血壓：第 ${st.day + 1} 天${BP722_SLOT_TEXT[slot]}`, body: '量 2 次，記在「722 居家量血壓」' });
    }
  }
  if (changed) persistLocal();
}

/* ---------- 畫面 ---------- */
function renderBp722() {
  const p = currentProfile();
  const st = bp722State(p);
  const body = $('#b7-body');
  $('#b7-name').textContent = p.name;
  const tips = `
    <details class="howto" ${st ? '' : 'open'}>
      <summary>怎麼量才準？</summary>
      <ul class="small">
        <li><strong>7</strong>：連續量 7 天</li>
        <li><strong>2</strong>：早上起床、上完廁所後（吃早餐與吃藥前），以及晚上睡前，各量一次</li>
        <li><strong>2</strong>：每次量 2 遍，間隔約 1 分鐘，App 會自動平均</li>
        <li>量之前 30 分鐘不抽菸、不喝咖啡或茶、不運動、不洗澡，先上廁所，靜坐 5 分鐘</li>
        <li>坐在有靠背的椅子，雙腳平放，壓脈帶和心臟同高，量的時候不說話</li>
        <li>第一次左右手各量一次，之後固定量血壓較高的那一手</li>
      </ul>
      <ul class="small muted">${BP722_SOURCES.map((s) => `<li><a href="${s.url}" target="_blank" rel="noopener">${escapeHTML(s.name)}</a></li>`).join('')}</ul>
    </details>`;

  if (!st) {
    const past = bp722History(p);
    body.innerHTML = `
      <div class="card form">
        <p class="small">診間量的血壓常因緊張而偏高（白袍效應）。2022 台灣高血壓指引建議以<strong>居家血壓</strong>為準：連續 7 天、早晚各量 2 遍，平均 ≥ 130/80 mmHg 就是高血壓。</p>
        <div class="form-actions"><button type="button" id="btn-b7-start" class="btn primary">開始 7 天量測</button></div>
      </div>
      ${tips}
      ${past.length ? `<h3 class="section-title">過去的結果</h3><ul class="history">${past.map((h) => `
        <li class="entry"><div class="icon">🩺</div><div class="body">
          <div class="main">${h.result ? `${h.result.sys}/${h.result.dia} mmHg` : '沒有紀錄'}${h.result ? `<span class="badge ${h.result.high ? 'warn' : 'ok'}">${h.result.high ? '≥ 130/80' : '< 130/80'}</span>` : ''}</div>
          <div class="meta">${fmtShortDate(h.start)} 起 · ${h.result?.n || 0} 筆</div></div></li>`).join('')}</ul>` : ''}`;
    $('#btn-b7-start').addEventListener('click', () => {
      upsert('profiles', { ...p, bp722: { start: dateKey(new Date()) } });
      toast('開始 722 量血壓，今天是第 1 天');
      scheduleNativeReminders(0);
      renderBp722();
    });
    return;
  }

  const today = dateKey(new Date());
  const rows = st.grid.map((g, i) => {
    const date = addDays(st.start, i);
    const cell = (n) => `<td class="b7-cell ${n >= 2 ? 'full' : n ? 'part' : ''}">${n >= 2 ? '✓✓' : n ? '✓' : '—'}</td>`;
    return `<tr class="${date === today ? 'today' : ''}"><th>第 ${i + 1} 天 <span class="muted small">${fmtShortDate(date)}</span></th>${cell(g.am)}${cell(g.pm)}</tr>`;
  }).join('');
  const res = st.result;
  body.innerHTML = `
    <div class="card">
      <p class="small">${st.done ? '7 天量測已結束' : `第 ${Math.max(1, st.day + 1)} 天（${fmtShortDate(st.start)}–${fmtShortDate(st.end)}）`}</p>
      <table class="b7-table"><thead><tr><th scope="col">日期</th><th scope="col">早上</th><th scope="col">晚上</th></tr></thead><tbody>${rows}</tbody></table>
    </div>
    ${st.done ? '' : `<div class="form-actions wrap"><button type="button" id="btn-b7-add" class="btn primary">記錄這次量測</button></div>`}
    <form id="b7-form" class="card form hidden">
      <div class="row">
        <label>日期<input type="date" id="b7-date" min="${st.start}" max="${st.end < today ? st.end : today}" required></label>
        <label>時段<select id="b7-slot"><option value="am">早上</option><option value="pm">晚上</option></select></label>
      </div>
      ${[1, 2].map((n) => `
        <div class="field-label">第 ${n} 次</div>
        <div class="row3">
          <input type="number" id="b7-sys${n}" min="50" max="260" required inputmode="numeric" placeholder="收縮壓" aria-label="第 ${n} 次收縮壓">
          <input type="number" id="b7-dia${n}" min="30" max="180" required inputmode="numeric" placeholder="舒張壓" aria-label="第 ${n} 次舒張壓">
          <input type="number" id="b7-pul${n}" min="20" max="250" inputmode="numeric" placeholder="脈搏" aria-label="第 ${n} 次脈搏">
        </div>`).join('')}
      <div class="form-actions">
        <button type="button" id="btn-b7-cancel" class="btn ghost">取消</button>
        <button type="submit" class="btn primary">儲存</button>
      </div>
    </form>
    ${res ? `<div class="card ${st.done ? (res.high ? 'flag-result warn' : 'flag-result ok') : ''}">
      <p><strong>${st.done ? '結果' : '目前平均'}：${res.sys}/${res.dia} mmHg</strong> <span class="muted small">（${res.n} 筆${res.am ? ` · 早上 ${res.am.sys}/${res.am.dia}` : ''}${res.pm ? ` · 晚上 ${res.pm.sys}/${res.pm.dia}` : ''}）</span></p>
      <p class="small">${st.done ? escapeHTML(bp722Message(res)) : '完成 7 天後會依 2022 台灣高血壓指引判讀。'}</p>
      ${st.done && res.n < 20 ? '<p class="muted small">這次少於 20 筆，結果僅供參考；資料越完整越準確。</p>' : ''}
    </div>` : ''}
    <div class="form-actions wrap">
      <button type="button" id="btn-b7-end" class="btn ${st.done ? 'primary' : 'ghost'}">${st.done ? '完成，回到總覽' : '放棄這次量測'}</button>
    </div>
    ${tips}`;

  $('#btn-b7-add')?.addEventListener('click', () => {
    const f = $('#b7-form');
    f.reset();
    $('#b7-date').value = today > st.end ? st.end : today;
    $('#b7-slot').value = bp722Slot();
    f.classList.remove('hidden');
    $('#btn-b7-add').classList.add('hidden');
    $('#b7-sys1').focus();
  });
  $('#btn-b7-cancel').addEventListener('click', renderBp722);
  $('#b7-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (!ev.target.reportValidity()) return;
    const date = $('#b7-date').value;
    const slot = $('#b7-slot').value;
    const base = date === today ? toLocalInput(new Date()) : `${date}T${BP722_TIMES[slot]}`;
    const recs = [];
    for (const n of [1, 2]) {
      const sys = Number($(`#b7-sys${n}`).value), dia = Number($(`#b7-dia${n}`).value), pulse = Number($(`#b7-pul${n}`).value) || null;
      if (dia >= sys) return toast(`第 ${n} 次：舒張壓應低於收縮壓，請確認數值`);
      const d = new Date(base);
      d.setMinutes(d.getMinutes() + n - 1);
      recs.push({ id: uid(), profileId: p.id, type: 'bp', time: toLocalInput(d), values: { sys, dia, ...(pulse ? { pulse } : {}) },
        note: `722 量測（${BP722_SLOT_TEXT[slot]}）`, bp722: { start: st.start, slot }, createdAt: new Date().toISOString() });
    }
    upsertMany('entries', recs);
    const avg = bp722Result(recs);
    toast(`已記錄：這次平均 ${avg.sys}/${avg.dia} mmHg`);
    scheduleNativeReminders(0);
    renderBp722();
  });
  $('#btn-b7-end').addEventListener('click', () => {
    if (!st.done && !confirm('確定放棄這次 722 量測？已記錄的血壓會保留在紀錄中。')) return;
    upsert('profiles', { ...currentProfile(), bp722: null });
    scheduleNativeReminders(0);
    showView('home');
  });
}

/** 總覽卡片：進行中或最近 14 天內完成的 722 */
function renderHomeBp722() {
  const card = $('#home-bp722');
  const p = currentProfile();
  const st = bp722State(p);
  const show = st && (!st.done || daysBetween(st.end, dateKey(new Date())) <= 14);
  card.classList.toggle('hidden', !show);
  if (!show) return;
  let title, meta;
  if (st.done) {
    title = st.result ? `722 量血壓結果：${st.result.sys}/${st.result.dia} mmHg` : '722 量血壓已結束';
    meta = st.result ? (st.result.high ? '平均 ≥ 130/80，請帶結果給醫師' : '平均 < 130/80，在建議範圍內') : '這次沒有紀錄';
  } else {
    const g = st.day >= 0 ? st.grid[st.day] : null;
    title = `722 量血壓：第 ${Math.max(1, st.day + 1)}/7 天`;
    meta = g ? `今天早上 ${g.am >= 2 ? '✓' : '還沒量'} · 晚上 ${g.pm >= 2 ? '✓' : '還沒量'}` : '';
  }
  card.innerHTML = `<div class="icon">🩺</div><div class="body"><div class="title">${escapeHTML(title)}</div><div class="meta">${escapeHTML(meta)}</div></div><div class="chev">›</div>`;
}

/** 新增血壓時提示 722 */
function updateBp722Hint() {
  $('#f-722-hint').classList.toggle('hidden', $('#f-type').value !== 'bp' || !!editingId);
}

function bindBp722() {
  $('#home-bp722').addEventListener('click', () => showView('bp722'));
  $('#f-type').addEventListener('change', updateBp722Hint);
  $('#btn-f-722').addEventListener('click', () => showView('bp722'));
}
