'use strict';

/* ---------- 復健頁（物理治療）畫面 ----------
 * 資料與連結格式在 rehab.js；這裡只負責畫面與表單。
 */
const isTherapist = () => !!local.therapist?.on;
const todayKey = () => dateKey(new Date());
const nowLocalTime = () => toLocalInput(new Date());
const fmtShortDate = (date) => { const [, m, d] = date.split('-').map(Number); return `${m}/${d}`; };

function chipButtons(container, items, { multi = true, onChange } = {}) {
  container.innerHTML = '';
  for (const [value, label] of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.value = value;
    b.textContent = label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      if (!multi) container.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', String(on));
      onChange?.();
    });
    container.appendChild(b);
  }
}
const chipValues = (container) => [...container.querySelectorAll('.chip[aria-pressed="true"]')].map((b) => b.dataset.value);
const setChips = (container, values) => container.querySelectorAll('.chip').forEach((b) => b.setAttribute('aria-pressed', String(values.includes(b.dataset.value))));

const painLevel = (s) => (s >= 7 ? 'high' : s >= 4 ? 'mid' : 'low');

/** 每日最高疼痛分數的折線圖（SVG） */
function painSparkSVG(values) {
  const w = 300, h = 64, n = values.length;
  const x = (i) => (n > 1 ? (i / (n - 1)) * (w - 8) + 4 : w / 2);
  const y = (v) => 4 + ((10 - v) / 10) * (h - 8);
  const pts = values.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
  if (!pts.length) return '';
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="疼痛趨勢">
    <line x1="0" x2="${w}" y1="${y(4)}" y2="${y(4)}" class="spark-grid"/><line x1="0" x2="${w}" y1="${y(7)}" y2="${y(7)}" class="spark-grid"/>
    <polyline points="${pts.map((p) => p.join(',')).join(' ')}" class="spark-line"/>
    ${pts.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="2.5" class="spark-dot"/>`).join('')}
  </svg>`;
}

/* ---------- 主畫面 ---------- */
let painScore = null;
let rehabSuggestCheck = false; // 剛記錄了強烈疼痛：提醒做安全檢查

function renderRehab() {
  const p = currentProfile();
  const today = todayKey();
  $('#rh-date').textContent = fmtDay(today);
  renderRehabTop(p);
  renderRehabToday(p, today);
  renderPainSummary(p);
  renderAssessList(p);
  renderFlagsCard(p);
  renderSessionList(p);
}

function renderRehabTop(p) {
  const rs = p.rehab || {};
  $('#rh-therapist').classList.toggle('hidden', !isTherapist());
  $('#rh-case-name').textContent = p.name;

  const info = $('#rh-plan-info');
  const lines = [
    rs.therapist && `治療師：${rs.therapist}`,
    rs.nextVisit && rs.nextVisit >= todayKey() && `下次回診：${fmtDay(rs.nextVisit)}`,
  ].filter(Boolean);
  info.classList.toggle('hidden', !lines.length && !rs.message);
  info.innerHTML = `
    <div class="icon">📋</div>
    <div class="body">
      <div class="title">${escapeHTML(lines.join(' · ') || '居家運動計畫')}</div>
      ${rs.message ? `<div class="meta">「${escapeHTML(rs.message)}」</div>` : ''}
    </div>
    <div class="chev">›</div>`;

  // 安全提醒：最近的紅旗結果、還沒檢查過、或剛記錄了強烈疼痛
  const box = $('#rh-safety');
  const red = latestFlags(p.id, 'red');
  const ev = red && evalRedFlags(red.values.yes);
  const age = red ? daysBetween(red.time.slice(0, 10), todayKey()) : null;
  const active = activeExercises(p.id).length || painEntries(p.id).length;
  let html = '';
  if (ev?.tier === 'er' || ev?.tier === 'soon') {
    if (age <= 14) html = `<p class="small"><strong>${ev.tier === 'er' ? '🚨' : '⚠️'} 上次安全檢查（${fmtDay(red.time.slice(0, 10))}）：${RED_FLAG_TIERS[ev.tier].label}</strong><br>${RED_FLAG_TIERS[ev.tier].text}</p>`;
  } else if (rehabSuggestCheck) {
    html = '<p class="small"><strong>疼痛很強烈。</strong>建議花 1 分鐘做安全檢查，確認有沒有需要盡快就醫的警訊。</p>';
  } else if (active && !red) {
    html = '<p class="small"><strong>開始居家運動前，建議先做一次安全檢查</strong>（約 1 分鐘），確認沒有需要先就醫的警訊。</p>';
  } else if (active && age > 30) {
    html = `<p class="small">距離上次安全檢查已經 ${age} 天，症狀有變化時建議再檢查一次。</p>`;
  }
  box.classList.toggle('hidden', !html);
  box.classList.toggle('alert', !!(ev && (ev.tier === 'er' || ev.tier === 'soon') && age <= 14));
  if (html) {
    box.innerHTML = `${html}<div class="form-actions wrap"><button type="button" class="btn primary" data-check="red">紅旗安全檢查</button></div>`;
    box.querySelector('[data-check]').addEventListener('click', () => openRehabCheck('red'));
  }
}

function renderRehabToday(p, today) {
  const list = $('#rh-today');
  list.innerHTML = '';
  const items = rehabDay(p.id, today);
  const hasPlan = activeExercises(p.id).length > 0;
  const empty = $('#rh-today-empty');
  empty.classList.toggle('hidden', items.length > 0);
  empty.textContent = hasPlan ? '今天沒有排定的居家運動，好好休息。' : '還沒有居家運動計畫。按「編輯運動計畫」新增，或請治療師傳計畫連結給你。';
  for (const { x, done, target } of items) {
    const li = document.createElement('li');
    li.className = 'dose rh-ex' + (done >= target ? ' done' : '');
    const video = safeUrl(x.video);
    li.innerHTML = `
      <div class="time">${done}/${target}</div>
      <div class="body">
        <div class="name">${escapeHTML(x.name)}</div>
        <div class="meta">${escapeHTML(exerciseDetail(x))}</div>
        ${x.note ? `<div class="meta">${escapeHTML(x.note)}</div>` : ''}
        ${video ? `<a class="meta" href="${escapeHTML(video)}" target="_blank" rel="noopener">▶ 示範影片</a>` : ''}
        ${lastFeedbackText(x)}
      </div>
      <div class="actions"></div>`;
    const actions = li.querySelector('.actions');
    const addBtn = (text, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = `btn small-btn ${cls}`; b.textContent = text;
      b.addEventListener('click', fn);
      actions.appendChild(b);
    };
    if (done < target) {
      addBtn('▶ 跟著做', 'primary', () => openExerciseTimer(x));
      addBtn('✓ 完成', '', () => { logExercise(x, today, 1); toast(`已記錄：${x.name}`); renderView(); });
    }
    if (done > 0) addBtn('復原', 'ghost', () => { logExercise(x, today, -1); renderView(); });
    list.appendChild(li);
  }
  const week = rehabAdherence(p.id, addDays(today, -7), addDays(today, -1));
  $('#rh-week').textContent = week.rate == null ? '' : `近 7 天完成率 ${Math.round(week.rate * 100)}%（${week.done}/${week.target} 回）`;
  $('#btn-rh-ics').classList.toggle('hidden', !hasPlan);
}

/* ---------- 疼痛 ---------- */
function renderPainSummary(p) {
  const box = $('#rh-pain-summary');
  const all = painEntries(p.id);
  if (!all.length) { box.innerHTML = ''; return; }
  const today = todayKey();
  const from = addDays(today, -29);
  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = addDays(from, i);
    const s = all.filter((e) => e.time.startsWith(d)).map((e) => e.values.score);
    return s.length ? Math.max(...s) : null;
  });
  const avg = (arr) => { const v = arr.filter((n) => n != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const last7 = avg(daily.slice(-7)), prev7 = avg(daily.slice(-14, -7));
  const latest = all[all.length - 1];
  const d = new Date(latest.time);
  box.innerHTML = `
    <p class="small">最近一次：<strong class="pain-${painLevel(latest.values.score)}">${latest.values.score} 分</strong>
      <span class="muted">（${fmtDay(dateKey(d))} ${fmtTime(d)}${latest.values.site ? ' · ' + escapeHTML(latest.values.site) : ''}）</span></p>
    ${last7 != null ? `<p class="small muted">近 7 天每日最高平均 ${last7.toFixed(1)} 分${prev7 != null ? `，前 7 天 ${prev7.toFixed(1)} 分` : ''}</p>` : ''}
    ${painSparkSVG(daily)}
    <p class="muted small">近 30 天每日最高分；虛線為 4 分與 7 分</p>`;
}

function savePain(ev) {
  ev.preventDefault();
  if (painScore == null) return toast('請先選擇疼痛分數');
  const regions = chipValues($('#rh-pain-regions'));
  const side = chipValues($('#rh-pain-sides'))[0] || '';
  const site = regions.map((r) => (side && !['頭', '頸', '上背', '下背', '其他'].includes(r) ? side + r : r)).join('、');
  const rec = upsert('entries', {
    id: uid(), profileId: local.currentProfileId, type: 'pain', time: nowLocalTime(),
    values: { score: painScore, site, context: $('#rh-pain-context').value }, note: $('#rh-pain-note').value.trim(),
    createdAt: new Date().toISOString(),
  });
  if (!rec) return;
  rehabSuggestCheck = painScore >= 8;
  painScore = null;
  $('#rh-pain-scale').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  setChips($('#rh-pain-regions'), []);
  setChips($('#rh-pain-sides'), []);
  $('#rh-pain-context').value = '';
  $('#rh-pain-note').value = '';
  toast(`已記錄疼痛 ${rec.values.score} 分`);
  renderView();
}

/* ---------- 評估 ---------- */
function renderAssessList(p) {
  const ul = $('#rh-assess-list');
  ul.innerHTML = '';
  const series = [...assessSeries(rehabRecords(p.id, 'assess')).values()]
    .sort((a, b) => b[b.length - 1].time.localeCompare(a[a.length - 1].time));
  $('#rh-assess-empty').classList.toggle('hidden', series.length > 0);
  for (const recs of series) {
    const first = recs[0], last = recs[recs.length - 1];
    const v = last.values;
    const st = assessInterp(v, p);
    const ch = recs.length > 1 ? assessChange(first.values, v) : null;
    const li = document.createElement('li');
    li.className = 'entry';
    li.innerHTML = `
      <div class="icon">📏</div>
      <div class="body">
        <div class="main">${escapeHTML(assessName(v))}　${fmtNum(Number(v.value))} ${escapeHTML(assessUnit(v))}${st ? `<span class="badge ${st.level}">${escapeHTML(st.text)}</span>` : ''}</div>
        <div class="meta">${fmtDate(last.time)}${ch ? ` · 比 ${fmtDate(first.time)} <span class="${ch.better == null ? '' : ch.better ? 'better' : 'worse'}">${escapeHTML(ch.text)}</span>` : ''} · 共 ${recs.length} 次</div>
      </div>
      <div class="actions"><button data-act="hist" aria-label="查看每次紀錄">📈</button></div>`;
    li.querySelector('[data-act="hist"]').addEventListener('click', () => showAssessHistory(recs));
    ul.appendChild(li);
  }
}

function showAssessHistory(recs) {
  const v = recs[recs.length - 1].values;
  const t = REHAB_TEST[v.test];
  const rows = [...recs].reverse().map((r) => `
    <li class="entry"><div class="body"><div class="main">${fmtNum(Number(r.values.value))} ${escapeHTML(assessUnit(r.values))}</div>
    <div class="meta">${fmtDate(r.time)}${r.source === 'report' ? ' · 個案回報' : ''}</div></div>
    <div class="actions"><button data-del="${escapeHTML(r.id)}" aria-label="刪除">🗑️</button></div></li>`).join('');
  openSheet('評估紀錄', assessName(v), `
    ${t?.ref ? `<p class="muted small">${escapeHTML(t.ref)}</p>` : ''}
    <ul class="history">${rows}</ul>`, () => {
    $('#sheet-body').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      if (!confirm('確定刪除這筆評估？')) return;
      remove('rehab', b.dataset.del);
      $('#info-sheet').close();
      renderView();
    }));
  });
}

function fillAssessTestSelect() {
  const sel = $('#ra-test');
  sel.innerHTML = '';
  let group = null, og = null;
  for (const t of REHAB_TESTS) {
    if (t.group !== group) { og = document.createElement('optgroup'); og.label = group = t.group; sel.appendChild(og); }
    og.appendChild(new Option(t.name, t.key));
  }
}

function onAssessTestChange() {
  const t = REHAB_TEST[$('#ra-test').value];
  const custom = t.key === 'custom';
  $('#ra-ref').textContent = t.ref || '';
  $('#ra-side-wrap').classList.toggle('invisible', !t.side);
  if (!t.side) $('#ra-side').value = '';
  $('#ra-label-wrap').classList.toggle('hidden', !t.label);
  $('#ra-label').required = !!t.label;
  $('#ra-label-text').textContent = REHAB_LABEL_TEXT[t.label] || '名稱';
  $('#ra-unit-wrap').classList.toggle('hidden', !custom);
  $('#ra-dir-wrap').classList.toggle('hidden', !custom);
  $('#ra-unit-text').textContent = custom ? '' : `（${t.unit}）`;
  Object.assign($('#ra-value'), { min: t.min, max: t.max, step: t.step });
}

function openAssessForm() {
  const f = $('#rh-assess-form');
  f.reset();
  $('#ra-date').value = todayKey();
  onAssessTestChange();
  f.classList.remove('hidden');
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function saveAssess(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const test = $('#ra-test').value;
  const t = REHAB_TEST[test];
  const values = { test, side: t.side ? $('#ra-side').value : '', value: Number($('#ra-value').value), label: t.label ? $('#ra-label').value.trim() : '' };
  if (test === 'custom') Object.assign(values, { unit: $('#ra-unit').value.trim(), dir: $('#ra-dir').value });
  const rec = upsert('rehab', { id: uid(), profileId: local.currentProfileId, kind: 'assess', time: `${$('#ra-date').value}T12:00`, values, createdAt: new Date().toISOString() });
  if (!rec) return;
  $('#rh-assess-form').classList.add('hidden');
  const st = assessInterp(values, currentProfile());
  toast(`已記錄 ${assessName(values)}${st ? `：${st.text}` : ''}`);
  renderView();
}

/* ---------- 紅旗／黃旗 ---------- */
function renderFlagsCard(p) {
  const row = (type) => {
    const r = latestFlags(p.id, type);
    let status = '<span class="muted">尚未檢查</span>';
    if (r && type === 'red') {
      const ev = evalRedFlags(r.values.yes);
      status = ev.tier ? `<span class="badge ${ev.tier === 'tell' ? 'info' : 'warn'}">${RED_FLAG_TIERS[ev.tier].label}</span>` : '<span class="badge ok">沒有警訊</span>';
    } else if (r) {
      const ev = evalYellowFlags(r.values.yes);
      status = ev.count ? `<span class="badge ${ev.level === 'high' ? 'warn' : 'info'}">${ev.count} 項需留意</span>` : '<span class="badge ok">沒有勾選</span>';
    }
    return `
      <div class="flag-row">
        <div class="body">
          <div class="main">${type === 'red' ? '🚩 紅旗：需要就醫的警訊' : '🟡 黃旗：可能影響恢復的因素'}</div>
          <div class="meta">${status}${r ? ` · ${fmtDay(r.time.slice(0, 10))}${r.source === 'report' ? '（個案回報）' : ''}` : ''}</div>
        </div>
        <button type="button" class="btn small-btn" data-check="${type}">${r ? '再檢查' : '開始'}</button>
      </div>`;
  };
  const card = $('#rh-flags');
  card.innerHTML = row('red') + row('yellow');
  card.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => openRehabCheck(b.dataset.check)));
}

let rehabCheckType = 'red';
function openRehabCheck(type) {
  rehabCheckType = type;
  showView('rh-check');
}

function sourceList(keys) {
  return `<details class="howto"><summary>參考資料</summary><ul class="small">${keys.map((k) => REHAB_SOURCES[k]).map((s) =>
    `<li>${s.url ? `<a href="${escapeHTML(s.url)}" target="_blank" rel="noopener">${escapeHTML(s.name)}</a>` : escapeHTML(s.name)}</li>`).join('')}</ul></details>`;
}

function renderRehabCheck() {
  const red = rehabCheckType === 'red';
  const items = red ? RED_FLAGS : YELLOW_FLAGS;
  const body = $('#rc-body');
  body.innerHTML = `
    <h2 class="section-title">${red ? '🚩 紅旗安全檢查' : '🟡 黃旗：影響恢復的因素'}</h2>
    <form id="rc-form" class="card form">
      <p class="small">${red
        ? '以下是需要盡快就醫的警訊。請勾選<strong>最近出現</strong>的情況；都沒有的話，直接按「完成檢查」。'
        : '疼痛不只和身體有關，想法、情緒、睡眠和生活壓力也會影響恢復。請勾選符合你最近狀況的敘述，和治療師一起討論。沒有對錯，也不是標準化量表。'}</p>
      ${items.map((f) => `<label class="check flag-item"><input type="checkbox" value="${f.key}"> <span>${escapeHTML(f.text)}</span></label>`).join('')}
      <div class="form-actions"><button type="submit" class="btn primary">完成檢查</button></div>
      <p class="muted small">這是幫助你注意警訊的清單，不是診斷。不確定時，請就醫或詢問治療師。</p>
    </form>
    <div id="rc-result"></div>
    ${sourceList(red ? ['ifompt', 'ifomptNeck', 'nice', 'stroke'] : ['yellow', 'acc', 'mohw1925'])}`;
  $('#rc-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const yes = [...ev.target.querySelectorAll('input:checked')].map((i) => i.value);
    upsert('rehab', { id: uid(), profileId: local.currentProfileId, kind: 'flags', time: nowLocalTime(), values: { type: rehabCheckType, yes }, createdAt: new Date().toISOString() });
    if (red) rehabSuggestCheck = false;
    $('#rc-form').classList.add('hidden');
    $('#rc-result').innerHTML = red ? redResultHTML(yes) : yellowResultHTML(yes);
    window.scrollTo(0, 0);
  });
}

function redResultHTML(yes) {
  const ev = evalRedFlags(yes);
  if (!ev.tier) {
    return `<div class="card flag-result ok"><p><strong>✅ 沒有勾選紅旗警訊</strong></p>
      <p class="small">可以依治療師的計畫繼續運動。症狀有變化、或出現新的麻木、無力時，請再檢查一次。</p>
      <div class="form-actions"><button type="button" class="btn primary" data-back="rehab">回到復健</button></div></div>`;
  }
  const t = RED_FLAG_TIERS[ev.tier];
  const groups = ['er', 'soon', 'tell'].map((tier) => [tier, ev.items.filter((i) => i.tier === tier)]).filter(([, l]) => l.length);
  return `<div class="card flag-result ${t.level}">
      <p><strong>${ev.tier === 'er' ? '🚨' : ev.tier === 'soon' ? '⚠️' : 'ℹ️'} ${t.label}</strong></p>
      <p>${t.text}</p>
      ${ev.tier === 'er' ? '<div class="form-actions"><a class="btn call" href="tel:119">撥打 119</a></div>' : ''}
    </div>
    ${groups.map(([tier, list]) => `<div class="card"><p class="small"><strong>${RED_FLAG_TIERS[tier].label}</strong></p>
      <ul class="small">${list.map((i) => `<li>${escapeHTML(i.text)}</li>`).join('')}</ul></div>`).join('')}
    <p class="muted small">檢查結果已記下，回報給治療師時會一起附上。</p>
    <div class="form-actions"><button type="button" class="btn" data-back="rehab">回到復健</button></div>`;
}

function yellowResultHTML(yes) {
  const ev = evalYellowFlags(yes);
  const msg = ev.level === 'none'
    ? '沒有勾選。保持規律運動與作息，對恢復很有幫助。'
    : ev.level === 'some'
      ? `有 ${ev.count} 項可能影響恢復的因素。建議把這些想法告訴治療師，他可以幫你調整運動方式與說明，讓你更有信心活動。`
      : `有 ${ev.count} 項可能影響恢復的因素，恢復可能需要更多支持。建議和治療師或醫師討論，必要時可以尋求身心科或心理師的協助。`;
  return `<div class="card flag-result ${ev.level === 'high' ? 'warn' : ev.level === 'some' ? 'info' : 'ok'}">
      <p><strong>${ev.level === 'none' ? '✅' : '🟡'} 黃旗：${ev.count} 項</strong></p><p class="small">${msg}</p>
      ${ev.items.length ? `<ul class="small">${ev.items.map((i) => `<li>${escapeHTML(i.text)}</li>`).join('')}</ul>` : ''}
    </div>
    ${ev.mood ? `<div class="card flag-result info"><p class="small"><strong>心情的部分</strong>：如果心情低落持續兩週以上，請告訴你的醫師。需要有人聊聊時，可以撥打 <a href="tel:1925">1925 安心專線</a>（24 小時免付費）；如果有傷害自己的念頭，請立即撥打 <a href="tel:1925">1925</a> 或 <a href="tel:119">119</a>。</p></div>` : ''}
    <div class="form-actions"><button type="button" class="btn primary" data-back="rehab">回到復健</button></div>`;
}

/* ---------- 治療紀錄 ---------- */
const SESSION_KIND_TEXT = Object.fromEntries(SESSION_KINDS);

function renderSessionList(p) {
  const ul = $('#rh-session-list');
  ul.innerHTML = '';
  const recs = rehabRecords(p.id, 'session').reverse().slice(0, 10);
  $('#rh-session-empty').classList.toggle('hidden', recs.length > 0);
  for (const r of recs) {
    const v = r.values;
    const li = document.createElement('li');
    li.className = 'entry';
    li.innerHTML = `
      <div class="icon">🩺</div>
      <div class="body">
        <div class="main">${escapeHTML(SESSION_KIND_TEXT[v.kind] || '治療')}${v.items?.length ? '　' + escapeHTML(v.items.join('、')) : ''}</div>
        <div class="meta">${escapeHTML([fmtDay(r.time.slice(0, 10)), v.before != null && v.after != null ? `疼痛 ${v.before} → ${v.after}` : '', v.note].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="actions"><button data-act="del" aria-label="刪除">🗑️</button></div>`;
    li.querySelector('[data-act="del"]').addEventListener('click', () => {
      if (!confirm('確定刪除這筆治療紀錄？')) return;
      remove('rehab', r.id);
      renderView();
    });
    ul.appendChild(li);
  }
}

function openSessionForm() {
  const f = $('#rh-session-form');
  f.reset();
  $('#rs-date').value = todayKey();
  setChips($('#rs-items'), []);
  $('#rs-next').value = currentProfile().rehab?.nextVisit || '';
  f.classList.remove('hidden');
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function saveSession(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const n = (id) => ($(id).value === '' ? null : Number($(id).value));
  const rec = upsert('rehab', {
    id: uid(), profileId: local.currentProfileId, kind: 'session', time: `${$('#rs-date').value}T12:00`,
    values: { kind: $('#rs-kind').value, items: chipValues($('#rs-items')), before: n('#rs-before'), after: n('#rs-after'), note: $('#rs-note').value.trim() },
    createdAt: new Date().toISOString(),
  });
  if (!rec) return;
  const next = $('#rs-next').value;
  if (next !== (currentProfile().rehab?.nextVisit || '')) updateRehabMeta(local.currentProfileId, { nextVisit: next });
  $('#rh-session-form').classList.add('hidden');
  toast('已儲存治療紀錄');
  renderView();
}

/* ---------- 運動計畫編輯 ---------- */
let editingExerciseId = null;

function renderRehabPlan() {
  const p = currentProfile();
  const rs = p.rehab || {};
  $('#rp-name').textContent = p.name;
  const ul = $('#rp-list');
  ul.innerHTML = '';
  const exs = rehabExercises(p.id).sort((a, b) => (b.active !== false) - (a.active !== false));
  $('#rp-empty').classList.toggle('hidden', exs.length > 0);
  const dayText = (days) => (days.length === 7 ? '每天' : WEEKDAYS.filter(([d]) => days.includes(d)).map(([, t]) => t).join('、'));
  for (const x of exs) {
    const li = document.createElement('li');
    li.className = 'entry' + (x.active === false ? ' inactive' : '');
    li.innerHTML = `
      <div class="icon">🧘</div>
      <div class="body">
        <div class="main">${escapeHTML(x.name)}${x.active === false ? '<span class="badge info">已停止</span>' : ''}${x.planCase ? '<span class="badge scan">治療師</span>' : ''}</div>
        <div class="meta">${escapeHTML([exerciseDetail(x), dayText(x.days || [])].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="actions">
        <button data-act="edit" aria-label="編輯">✏️</button>
        <button data-act="del" aria-label="刪除">🗑️</button>
      </div>`;
    li.querySelector('[data-act="edit"]').addEventListener('click', () => openExerciseForm(x));
    li.querySelector('[data-act="del"]').addEventListener('click', () => {
      if (!confirm(`確定刪除「${x.name}」？完成紀錄會一併保留在報告中。`)) return;
      remove('exercises', x.id);
      renderRehabPlan();
    });
    ul.appendChild(li);
  }
  const times = rehabTimes(p);
  ['#rp-t1', '#rp-t2', '#rp-t3'].forEach((id, i) => { if (document.activeElement !== $(id)) $(id).value = times[i] || ''; });
  $('#rp-remind').checked = rs.remind !== false;
  $('#rp-next').value = rs.nextVisit || '';
  $('#rp-msg-wrap').classList.toggle('hidden', !isTherapist());
  $('#rp-msg').value = rs.message || '';
  $('#rp-remind-note').textContent = Native.enabled
    ? '到了提醒時間手機會跳出通知（當天的運動都完成就不會再提醒），回診前一晚 8 點也會提醒。'
    : Line.inClient
      ? 'LINE 裡無法跳出通知，請在「復健」頁按「匯出提醒到行事曆」，由手機行事曆提醒你。'
      : '網頁開著時會在提醒時間通知你；網頁關閉時無法提醒，建議匯出到手機行事曆。';
}

function openExerciseForm(x = null) {
  editingExerciseId = x?.id || null;
  const f = $('#rp-form');
  f.reset();
  $('#rp-form-title').textContent = x ? '編輯運動' : '新增運動';
  $('#rp-ex-name').value = x?.name || '';
  $('#rp-sets').value = x?.sets || '';
  $('#rp-reps').value = x?.reps || '';
  $('#rp-hold').value = x?.holdSec || '';
  $('#rp-per').value = String(x?.perDay || 1);
  setChips($('#rp-days'), (x?.days || [0, 1, 2, 3, 4, 5, 6]).map(String));
  $('#rp-start').value = x?.startDate || todayKey();
  $('#rp-end').value = x?.endDate || '';
  $('#rp-note').value = x?.note || '';
  $('#rp-video').value = x?.video || '';
  $('#rp-active').checked = x ? x.active !== false : true;
  f.classList.remove('hidden');
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function saveExercise(ev) {
  ev.preventDefault();
  if (!ev.target.reportValidity()) return;
  const days = chipValues($('#rp-days')).map(Number);
  if (!days.length) return toast('請至少選擇一天');
  const video = $('#rp-video').value.trim();
  if (video && !safeUrl(video)) return toast('影片網址需以 https:// 開頭');
  const old = editingExerciseId && getById('exercises', editingExerciseId);
  const n = (id) => Number($(id).value) || 0;
  const rec = upsert('exercises', {
    ...(old || { id: uid(), profileId: local.currentProfileId, createdAt: new Date().toISOString() }),
    name: $('#rp-ex-name').value.trim(), sets: n('#rp-sets'), reps: n('#rp-reps'), holdSec: n('#rp-hold'), perDay: Number($('#rp-per').value),
    days, startDate: $('#rp-start').value || todayKey(), endDate: $('#rp-end').value || '', note: $('#rp-note').value.trim(), video,
    active: $('#rp-active').checked,
  });
  if (!rec) return;
  editingExerciseId = null;
  $('#rp-form').classList.add('hidden');
  toast(old ? '已更新' : `已新增：${rec.name}`);
  renderRehabPlan();
}

function saveRehabSettings(ev) {
  ev.preventDefault();
  const times = [...new Set(['#rp-t1', '#rp-t2', '#rp-t3'].map((id) => $(id).value).filter(Boolean))].sort();
  updateRehabMeta(local.currentProfileId, {
    remind: $('#rp-remind').checked, times, nextVisit: $('#rp-next').value || '',
    ...(isTherapist() ? { message: $('#rp-msg').value.trim() } : {}),
  });
  toast('已儲存提醒設定');
  renderRehabPlan();
}

/* ---------- 報告與分享連結 ---------- */
let rehabReportState = null; // { rep, mode: 'preview' | 'received' }

async function openRehabPreview() {
  try {
    rehabReportState = { rep: readReport(buildReport(local.currentProfileId, 28)), mode: 'preview' };
    showView('rh-report');
  } catch (e) {
    console.error(e);
    toast('無法產生報告');
  }
}

function reportHTML(rep) {
  const to = addDays(rep.from, rep.days - 1);
  const day = (i) => addDays(rep.from, i);
  const profile = { sex: rep.sex, birthYear: rep.birthYear };
  const parts = [];

  parts.push(`<div class="card report-head">
    <h2>${escapeHTML(rep.name)} 的復健報告</h2>
    <p class="meta">${fmtShortDate(rep.from)}–${fmtShortDate(to)}（${rep.days} 天）· 產生於 ${fmtDate(rep.at)} ${fmtTime(new Date(rep.at))}</p>
    ${rep.therapist || rep.nextVisit ? `<p class="meta">${escapeHTML([rep.therapist && `治療師：${rep.therapist}`, rep.nextVisit && `下次回診：${fmtDay(rep.nextVisit)}`].filter(Boolean).join(' · '))}</p>` : ''}
  </div>`);

  // 安全檢查
  const red = rep.flags.find((f) => f.type === 'red'), yellow = rep.flags.find((f) => f.type === 'yellow');
  const redEv = red && evalRedFlags(red.yes), yEv = yellow && evalYellowFlags(yellow.yes);
  parts.push(`<h3 class="section-title">安全檢查</h3><div class="card">
    <p class="small">🚩 紅旗：${red ? `${redEv.tier ? `<strong class="worse">${RED_FLAG_TIERS[redEv.tier].label}</strong>` : '沒有警訊'}（${fmtDay(day(red.i))}）` : '<span class="muted">尚未檢查</span>'}</p>
    ${redEv?.items.length ? `<ul class="small">${redEv.items.map((i) => `<li>${escapeHTML(i.text)}</li>`).join('')}</ul>` : ''}
    <p class="small">🟡 黃旗：${yellow ? `${yEv.count} 項（${fmtDay(day(yellow.i))}）` : '<span class="muted">尚未檢查</span>'}</p>
    ${yEv?.items.length ? `<ul class="small">${yEv.items.map((i) => `<li>${escapeHTML(i.text)}</li>`).join('')}</ul>` : ''}
  </div>`);

  // 居家運動完成率（不含今天）
  if (rep.exercises.length) {
    let done = 0, target = 0;
    const rows = rep.exercises.map((x) => {
      let d = 0, t = 0;
      const cells = [...x.counts].map((c, i) => {
        if (c === '-') return '<span class="cell off"></span>';
        const n = Number(c);
        if (i < rep.days - 1) { t += x.perDay; d += Math.min(n, x.perDay); }
        return `<span class="cell ${n >= x.perDay ? 'full' : n ? 'part' : 'miss'}${i === rep.days - 1 ? ' today' : ''}"></span>`;
      }).join('');
      done += d; target += t;
      const fb = x.fb && (x.fb.pain != null || x.fb.d.some(Boolean))
        ? `<div class="meta">${escapeHTML([x.fb.pain != null && `運動時疼痛平均 ${x.fb.pain} 分`, x.fb.d.some(Boolean) && '難度：' + DIFFICULTY.map(([, l], i) => x.fb.d[i] ? `${l} ${x.fb.d[i]}` : '').filter(Boolean).join('、')].filter(Boolean).join(' · '))}</div>` : '';
      return `<div class="ex-row"><div class="ex-name"><strong>${escapeHTML(x.name)}</strong> <span class="muted small">${escapeHTML(exerciseDetail(x))}</span>
        <span class="ex-rate">${t ? Math.round((d / t) * 100) + '%' : '—'}</span></div>${fb}<div class="strip">${cells}</div></div>`;
    });
    parts.push(`<h3 class="section-title">居家運動　<span class="muted small">完成率 ${target ? Math.round((done / target) * 100) + '%' : '—'}（${done}/${target} 回，不含今天）</span></h3>
      <div class="card">${rows.join('')}<p class="muted small legend"><span class="cell full"></span>完成 <span class="cell part"></span>部分 <span class="cell miss"></span>未做 <span class="cell off"></span>未排定</p></div>`);
  }

  // 疼痛
  if (rep.pain.length) {
    const daily = Array.from({ length: rep.days }, (_, i) => {
      const s = rep.pain.filter((p) => p.i === i).map((p) => p.score);
      return s.length ? Math.max(...s) : null;
    });
    const avg = (arr) => { const v = arr.filter((n) => n != null); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : '—'; };
    const firstDay = daily.findIndex((v) => v != null);
    const sites = {};
    for (const p of rep.pain) for (const s of p.site.split('、').filter(Boolean)) sites[s] = (sites[s] || 0) + 1;
    const top = Object.entries(sites).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, n]) => `${s}（${n}）`).join('、');
    const latest = rep.pain[rep.pain.length - 1];
    const ctxText = Object.fromEntries(PAIN_CONTEXT);
    const ctx = {};
    for (const p of rep.pain) if (p.context) ctx[p.context] = (ctx[p.context] || 0) + 1;
    parts.push(`<h3 class="section-title">疼痛（0–10 分）</h3><div class="card">
      <p class="small">最近：<strong class="pain-${painLevel(latest.score)}">${latest.score} 分</strong>（${fmtDay(day(latest.i))}）· 開始記錄的 7 天平均 ${avg(daily.slice(firstDay, firstDay + 7))} → 最後 7 天平均 ${avg(daily.slice(-7))}（每日最高分）</p>
      ${painSparkSVG(daily)}
      <p class="small muted">${rep.pain.length} 筆紀錄${top ? ` · 部位：${escapeHTML(top)}` : ''}${Object.keys(ctx).length ? ` · 情境：${Object.entries(ctx).map(([k, n]) => `${ctxText[k]}（${n}）`).join('、')}` : ''}</p>
    </div>`);
  }

  // 評估
  if (rep.assess.length) {
    const series = new Map();
    for (const a of rep.assess) {
      const k = [a.test, a.side, a.label].join('|');
      if (!series.has(k)) series.set(k, []);
      series.get(k).push(a);
    }
    const rows = [...series.values()].map((list) => {
      list.sort((a, b) => a.i - b.i);
      const first = list[0], last = list[list.length - 1];
      const ch = list.length > 1 ? assessChange(first, last) : null;
      const st = assessInterp(last, profile);
      return `<tr><td>${escapeHTML(assessName(last))}</td>
        <td>${list.length > 1 ? `${fmtNum(first.value)} → ` : ''}<strong>${fmtNum(last.value)}</strong> ${escapeHTML(assessUnit(last))}${st ? `<span class="badge ${st.level}">${escapeHTML(st.text)}</span>` : ''}</td>
        <td class="${ch?.better == null ? 'muted' : ch.better ? 'better' : 'worse'}">${ch ? escapeHTML(ch.text) : '—'}</td>
        <td class="muted">${fmtShortDate(day(last.i))}</td></tr>`;
    });
    parts.push(`<h3 class="section-title">評估</h3><div class="card table-wrap"><table class="report-table">
      <thead><tr><th>項目</th><th>數值</th><th>變化</th><th>日期</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`);
  }

  // 治療紀錄
  if (rep.sessions.length) {
    parts.push(`<h3 class="section-title">治療紀錄</h3><ul class="history">${[...rep.sessions].reverse().map((s) => `
      <li class="entry"><div class="icon">🩺</div><div class="body">
        <div class="main">${escapeHTML(SESSION_KIND_TEXT[s.kind] || '治療')}${s.items.length ? '　' + escapeHTML(s.items.join('、')) : ''}</div>
        <div class="meta">${escapeHTML([fmtDay(day(s.i)), s.before != null && s.after != null ? `疼痛 ${s.before} → ${s.after}` : '', s.note].filter(Boolean).join(' · '))}</div>
      </div></li>`).join('')}</ul>`);
  }
  if (!rep.exercises.length && !rep.pain.length && !rep.assess.length && !rep.sessions.length) {
    parts.push('<p class="muted">這段期間還沒有復健相關紀錄。</p>');
  }
  parts.push('<p class="muted small">本報告由個案在「健康紀錄」App 中自行記錄產生，僅供參考，不能取代專業評估。</p>');
  return parts.join('');
}

function renderRehabReport() {
  const st = rehabReportState;
  if (!st) { showView('rehab'); return; }
  $('#rr-body').innerHTML = reportHTML(st.rep);
  const box = $('#rr-import');
  box.classList.toggle('hidden', st.mode !== 'received');
  if (st.mode !== 'received') return;
  const owner = reportOwner(st.rep);
  if (owner) {
    box.innerHTML = `<p class="small">這是這台裝置上「${escapeHTML(owner.name)}」自己產生的報告。</p>`;
    return;
  }
  const profiles = live('profiles');
  const match = profiles.find((p) => p.id === st.rep.caseId) || profiles.find((p) => p.rehab?.caseKey && p.rehab.caseKey === st.rep.key);
  box.innerHTML = `
    <p class="small">${isTherapist() ? '把這份回報加入你的個案紀錄，之後收到新的回報會自動更新同一位個案。' : '這份報告是給治療師看的。如果你是治療師，可以把它加入個案紀錄（請先在「設定 → 物理治療」開啟治療師模式）。'}</p>
    <label>加入到
      <select id="rr-target">
        ${profiles.map((p) => `<option value="${escapeHTML(p.id)}" ${match?.id === p.id ? 'selected' : ''}>${escapeHTML(p.avatar || '🙂')} ${escapeHTML(p.name)}</option>`).join('')}
        <option value="__new" ${match ? '' : 'selected'}>＋ 新增個案「${escapeHTML(st.rep.name)}」</option>
      </select>
    </label>
    <div class="form-actions"><button type="button" id="btn-rr-import" class="btn primary">加入個案紀錄</button></div>`;
  $('#btn-rr-import').addEventListener('click', () => {
    const pid = importReport(st.rep, $('#rr-target').value);
    local.currentProfileId = pid;
    persistLocal();
    rehabReportState = null;
    enableModule('rehab');
    toast(`已更新「${getById('profiles', pid).name}」的復健紀錄`);
    showView('rehab');
  });
}

async function sendRehabReport() {
  const p = currentProfile();
  if (!confirm('連結裡會包含你最近的疼痛、居家運動、評估與安全檢查紀錄。請只傳給你的治療師。要繼續嗎？')) return;
  try {
    const { link, days } = await rehabReportLink(p.id);
    const r = await Line.shareText(`【健康紀錄】${p.name} 的復健回報（最近 ${days} 天）\n點開查看：${link}`);
    if (r === 'copied') toast('已複製回報連結，請貼給你的治療師');
  } catch (e) {
    toast(e.message || '無法產生連結');
  }
}

async function sendRehabPlan() {
  const p = currentProfile();
  const n = activeExercises(p.id).length;
  if (!n) return toast('請先在「編輯計畫與回診」新增運動項目');
  try {
    const link = await rehabPlanLink(p.id);
    const r = await Line.shareText(`【健康紀錄】${local.therapist?.name || '治療師'}給 ${p.name} 的居家運動計畫（${n} 項）\n點開就能加入你的 App，每天提醒你做運動：${link}`);
    if (r === 'copied') toast('已複製計畫連結，請貼給個案');
  } catch (e) {
    toast(e.message || '無法產生連結');
  }
}

function showPlanImport(plan) {
  const profiles = live('profiles');
  openSheet(plan.therapist ? `來自 ${plan.therapist}` : '治療師的居家運動計畫', `居家運動計畫（${plan.exercises.length} 項）`, `
    ${plan.message ? `<p class="small">「${escapeHTML(plan.message)}」</p>` : ''}
    ${plan.nextVisit ? `<p class="small">下次回診：${fmtDay(plan.nextVisit)}</p>` : ''}
    <ul class="history">${plan.exercises.map((x) => `<li class="entry"><div class="icon">🧘</div><div class="body">
      <div class="main">${escapeHTML(x.name)}</div><div class="meta">${escapeHTML(exerciseDetail(x))}</div>
      ${x.note ? `<div class="meta">${escapeHTML(x.note)}</div>` : ''}</div></li>`).join('')}</ul>
    <label class="field-label">加入到
      <select id="pi-target">${profiles.map((p) => `<option value="${escapeHTML(p.id)}" ${p.id === local.currentProfileId ? 'selected' : ''}>${escapeHTML(p.avatar || '🙂')} ${escapeHTML(p.name)}</option>`).join('')}</select>
    </label>
    <p class="muted small">同一位治療師的新計畫會取代舊計畫；你自己新增的運動不受影響。</p>
    <div class="form-actions"><button type="button" id="btn-pi-import" class="btn primary">加入我的居家運動</button></div>`, () => {
    $('#btn-pi-import').addEventListener('click', () => {
      const pid = $('#pi-target').value;
      enableModule('rehab');
      const n = importPlan(plan, pid);
      $('#info-sheet').close();
      local.currentProfileId = pid;
      persistLocal();
      showView('rehab');
      toast(`已加入 ${n} 項居家運動`);
      scheduleNativeReminders(0);
    });
  });
}

/** 開啟計畫或回報連結；不是復健連結時回傳 false */
async function handleRehabLink(text) {
  const link = parseRehabLink(text);
  if (!link) return false;
  try {
    const data = await unpackData(link.payload);
    if (link.kind === 'plan') {
      showPlanImport(readPlan(data));
    } else {
      rehabReportState = { rep: readReport(data), mode: 'received' };
      showView('rh-report');
    }
  } catch (e) {
    toast(e.message || '連結無法開啟');
  }
  return true;
}

/* ---------- 總覽頁的今日居家運動 ---------- */
function renderHomeRehab() {
  const card = $('#home-rehab');
  const p = currentProfile();
  const items = rehabDay(p.id, todayKey());
  const nv = p.rehab?.nextVisit;
  const showVisit = nv && nv >= todayKey() && daysBetween(todayKey(), nv) <= 7;
  card.classList.toggle('hidden', !items.length && !showVisit);
  if (!items.length && !showVisit) return;
  const left = items.filter((i) => i.done < i.target);
  card.innerHTML = `
    <div class="icon">🧘</div>
    <div class="body">
      <div class="title">${items.length ? (left.length ? `今日居家運動：還有 ${left.length} 項` : '今日居家運動都完成了 👍') : '復健'}</div>
      <div class="meta">${escapeHTML([left.length ? listNames(left.map((i) => i.x)) : '', showVisit ? `下次回診 ${fmtDay(nv)}` : ''].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="chev">›</div>`;
}

/* ---------- 設定：治療師模式 ---------- */
function renderTherapistSettings() {
  const t = local.therapist || {};
  $('#st-therapist').checked = !!t.on;
  $('#st-therapist-name-wrap').classList.toggle('hidden', !t.on);
  if (document.activeElement !== $('#st-therapist-name')) $('#st-therapist-name').value = t.name || '';
}

/* ---------- 事件綁定（init 時呼叫一次） ---------- */
function bindRehab() {
  const scale = $('#rh-pain-scale');
  for (let i = 0; i <= 10; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `pain-btn pain-${painLevel(i)}`;
    b.textContent = i;
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `${i} 分`);
    b.addEventListener('click', () => {
      painScore = i;
      scale.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    });
    scale.appendChild(b);
  }
  chipButtons($('#rh-pain-regions'), PAIN_REGIONS.map((r) => [r, r]));
  chipButtons($('#rh-pain-sides'), PAIN_SIDES.map((s) => [s, s]), { multi: false });
  for (const [k, t] of PAIN_CONTEXT) $('#rh-pain-context').add(new Option(t, k));
  $('#rh-pain-form').addEventListener('submit', savePain);

  fillAssessTestSelect();
  $('#ra-test').addEventListener('change', onAssessTestChange);
  $('#btn-rh-add-assess').addEventListener('click', openAssessForm);
  $('#btn-ra-cancel').addEventListener('click', () => $('#rh-assess-form').classList.add('hidden'));
  $('#rh-assess-form').addEventListener('submit', saveAssess);

  for (const [k, t] of SESSION_KINDS) $('#rs-kind').add(new Option(t, k));
  for (const id of ['#rs-before', '#rs-after']) {
    $(id).add(new Option('未記錄', ''));
    for (let i = 0; i <= 10; i++) $(id).add(new Option(`${i} 分`, i));
  }
  chipButtons($('#rs-items'), SESSION_ITEMS.map((s) => [s, s]));
  $('#btn-rh-add-session').addEventListener('click', openSessionForm);
  $('#btn-rs-cancel').addEventListener('click', () => $('#rh-session-form').classList.add('hidden'));
  $('#rh-session-form').addEventListener('submit', saveSession);

  for (const name of EXERCISE_SUGGESTIONS) $('#rp-suggest').appendChild(new Option(name));
  chipButtons($('#rp-days'), WEEKDAYS.map(([d, t]) => [String(d), t]));
  $('#btn-rh-plan').addEventListener('click', () => showView('rh-plan'));
  $('#btn-rh-plan2').addEventListener('click', () => showView('rh-plan'));
  $('#rh-plan-info').addEventListener('click', () => showView('rh-plan'));
  $('#btn-rp-add').addEventListener('click', () => openExerciseForm());
  $('#btn-rp-cancel').addEventListener('click', () => { editingExerciseId = null; $('#rp-form').classList.add('hidden'); });
  $('#rp-form').addEventListener('submit', saveExercise);
  $('#rp-settings').addEventListener('submit', saveRehabSettings);
  $('#btn-rh-ics').addEventListener('click', () => {
    const p = currentProfile();
    download(`居家運動提醒${live('profiles').length > 1 ? '-' + p.name : ''}.ics`, buildRehabICS(p), 'text/calendar');
    if (!Line.inClient) toast('已匯出，用手機開啟檔案即可加入行事曆');
  });

  $('#btn-rh-preview').addEventListener('click', openRehabPreview);
  $('#btn-rh-send-report').addEventListener('click', sendRehabReport);
  $('#btn-rh-send-plan').addEventListener('click', sendRehabPlan);
  $('#btn-rr-print').addEventListener('click', () => window.print());
  $('#btn-rh-open-link').addEventListener('click', async () => {
    if (await handleRehabLink($('#rh-link-input').value)) $('#rh-link-input').value = '';
    else toast('找不到計畫或回報連結，請確認貼上的是完整連結');
  });
  $('#home-rehab').addEventListener('click', () => showView('rehab'));

  // 「返回」按鈕（含檢查結果中的按鈕）
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-back]');
    if (b) showView(b.dataset.back);
  });

  $('#st-therapist').addEventListener('change', (e) => {
    local.therapist = { ...(local.therapist || {}), on: e.target.checked };
    persistLocal();
    if (e.target.checked) enableModule('rehab');
    renderTherapistSettings();
    toast(e.target.checked ? '已開啟治療師模式' : '已關閉治療師模式');
  });
  $('#st-therapist-name').addEventListener('change', (e) => {
    local.therapist = { ...(local.therapist || {}), name: e.target.value.trim() };
    persistLocal();
  });
}

/* ---------- 歷史頁 ---------- */
function rehabHistoryItem(r) {
  const v = r.values;
  let icon = '🧘', main = '', meta = '';
  if (r.kind === 'assess') {
    icon = '📏';
    main = `${assessName(v)}　${fmtNum(Number(v.value))} ${assessUnit(v)}`;
  } else if (r.kind === 'session') {
    icon = '🩺';
    main = `${SESSION_KIND_TEXT[v.kind] || '治療'}${v.items?.length ? '　' + v.items.join('、') : ''}`;
    meta = [v.before != null && v.after != null ? `疼痛 ${v.before} → ${v.after}` : '', v.note].filter(Boolean).join(' · ');
  } else if (r.kind === 'flags') {
    if (v.type === 'red') {
      const ev = evalRedFlags(v.yes);
      icon = '🚩';
      main = `紅旗安全檢查　${ev.tier ? RED_FLAG_TIERS[ev.tier].label : '沒有警訊'}`;
    } else {
      icon = '🟡';
      main = `黃旗檢查　${evalYellowFlags(v.yes).count} 項`;
    }
  }
  const li = document.createElement('li');
  li.className = 'entry';
  li.innerHTML = `
    <div class="icon">${icon}</div>
    <div class="body">
      <div class="main">${escapeHTML(main)}</div>
      <div class="meta">${escapeHTML([r.kind === 'assess' || r.kind === 'session' ? '' : fmtTime(new Date(r.time)), meta, r.source === 'report' ? '個案回報' : ''].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="actions"><button data-act="del" aria-label="刪除">🗑️</button></div>`;
  li.querySelector('[data-act="del"]').addEventListener('click', () => {
    if (!confirm('確定刪除這筆紀錄？')) return;
    remove('rehab', r.id);
    renderHistory();
  });
  return li;
}

/* ---------- 跟著做：計時、計次與做完後的感受 ---------- */
function lastFeedbackText(x) {
  const fb = exerciseFeedback(x, addDays(todayKey(), -13))?.last;
  if (!fb) return '';
  const d = Object.fromEntries(DIFFICULTY)[fb.d];
  return `<div class="meta">上次感受：${fb.p != null ? `疼痛 ${fb.p} 分` : ''}${fb.p != null && d ? ' · ' : ''}${d || ''}</div>`;
}

let audioCtx = null;
function beep(freq = 880, ms = 160) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.25, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + ms / 1000);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + ms / 1000);
  } catch { /* 不支援音效時略過 */ }
  navigator.vibrate?.(120);
}

const REST_SEC = 30;
let exTimer = null;

function openExerciseTimer(x) {
  const sets = Math.max(1, x.sets || 1), reps = Math.max(0, x.reps || 0), hold = x.holdSec || 0;
  const st = { set: 1, rep: 0, phase: 'ready', left: 0 };
  const stop = () => { clearInterval(exTimer); exTimer = null; };
  const tick = (fn) => { stop(); exTimer = setInterval(fn, 1000); };

  const finish = () => {
    stop();
    st.phase = 'done';
    beep(660, 300);
    draw();
  };
  const nextRep = () => {
    st.rep++;
    if (reps && st.rep < reps) {
      if (hold) startHold(); else draw();
      return;
    }
    if (st.set >= sets) return finish();
    st.phase = 'rest';
    st.left = REST_SEC;
    beep(520);
    tick(() => { if (--st.left <= 0) { stop(); nextSet(); } else draw(); });
    draw();
  };
  const startHold = () => {
    st.phase = 'hold';
    st.left = hold;
    draw();
    tick(() => {
      if (--st.left <= 0) { stop(); beep(); st.phase = 'relax'; draw(); setTimeout(() => { if (st.phase === 'relax') nextRep(); }, 1500); } else draw();
    });
  };
  const nextSet = () => { st.set++; st.rep = 0; st.phase = 'go'; beep(); if (hold) startHold(); else draw(); };

  function draw() {
    const body = $('#sheet-body');
    if (!body.querySelector('.ex-timer')) return;
    const big = body.querySelector('.ex-big'), label = body.querySelector('.ex-label'), btns = body.querySelector('.ex-btns');
    const progress = `第 ${st.set}/${sets} 組${reps ? ` · 第 ${Math.min(st.rep + 1, reps)}/${reps} 下` : ''}`;
    if (st.phase === 'ready') {
      big.textContent = '準備';
      label.textContent = `${sets} 組${reps ? ` × ${reps} 下` : ''}${hold ? `，每下停 ${hold} 秒` : ''}`;
      btns.innerHTML = '<button type="button" class="btn primary ex-main" data-a="start">開始</button>';
    } else if (st.phase === 'hold') {
      big.textContent = st.left;
      label.textContent = `${progress} · 停住`;
      btns.innerHTML = '<button type="button" class="btn ghost" data-a="skip">跳過這下</button>';
    } else if (st.phase === 'relax') {
      big.textContent = '放鬆';
      label.textContent = progress;
      btns.innerHTML = '';
    } else if (st.phase === 'go') {
      big.textContent = reps ? st.rep + 1 : '✓';
      label.textContent = progress;
      btns.innerHTML = `<button type="button" class="btn primary ex-main" data-a="rep">${reps ? '完成這一下' : '完成這一組'}</button>`;
    } else if (st.phase === 'rest') {
      big.textContent = st.left;
      label.textContent = `休息一下，接著做第 ${st.set + 1} 組`;
      btns.innerHTML = '<button type="button" class="btn ghost" data-a="skiprest">跳過休息</button>';
    } else if (st.phase === 'done') {
      big.textContent = '👏';
      label.textContent = '完成了！做的時候感覺如何？';
      btns.innerHTML = `
        <div class="field-label">運動時的疼痛（0 = 不痛）</div>
        <div class="pain-scale ex-pain">${Array.from({ length: 11 }, (_, i) => `<button type="button" class="pain-btn pain-${painLevel(i)}" data-p="${i}" aria-pressed="false">${i}</button>`).join('')}</div>
        <div class="field-label">難度</div>
        <div class="days ex-diff">${DIFFICULTY.map(([k, l]) => `<button type="button" class="chip" data-d="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
        <div class="form-actions"><button type="button" class="btn primary" data-a="save">記錄完成</button></div>`;
      btns.querySelectorAll('[data-p],[data-d]').forEach((b) => b.addEventListener('click', () => {
        const group = b.dataset.p != null ? '[data-p]' : '[data-d]';
        btns.querySelectorAll(group).forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
      }));
    }
  }

  openSheet('跟著做', x.name, `
    <div class="ex-timer">
      ${x.note ? `<p class="small muted">${escapeHTML(x.note)}</p>` : ''}
      <div class="ex-big" aria-live="polite"></div>
      <p class="ex-label"></p>
      <div class="ex-btns"></div>
      <p class="muted small">有任何不舒服或疼痛明顯加劇，請停止並告訴治療師。</p>
    </div>`, () => {
    $('#sheet-body').querySelector('.ex-btns').addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'start') { beep(); st.phase = 'go'; if (hold) startHold(); else draw(); }
      if (a === 'rep') { beep(990, 90); nextRep(); }
      if (a === 'skip') { stop(); nextRep(); }
      if (a === 'skiprest') { stop(); nextSet(); }
      if (a === 'save') {
        const p = $('#sheet-body').querySelector('[data-p][aria-pressed="true"]')?.dataset.p;
        const d = $('#sheet-body').querySelector('[data-d][aria-pressed="true"]')?.dataset.d || null;
        logExercise(x, todayKey(), 1, p != null || d ? { p: p != null ? Number(p) : null, d } : null);
        $('#info-sheet').close();
        toast(`已記錄：${x.name}`);
        renderView();
      }
    });
    draw();
  });
  $('#info-sheet').addEventListener('close', () => { stop(); st.phase = 'closed'; }, { once: true });
}
