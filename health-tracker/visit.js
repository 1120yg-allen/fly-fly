'use strict';

/* ---------- 門診報告 ----------
 * 把一段期間的血壓、血糖、體重、用藥、檢驗與復健整理成一頁，回診時給醫師看（可列印或存成 PDF）。
 * 只在畫面上產生，不會上傳；「想問醫師的問題」存在成員資料中。
 */
function visitStats(p, days) {
  const today = dateKey(new Date());
  const from = addDays(today, -(days - 1));
  const inRange = (e) => e.time.slice(0, 10) >= from;
  const entries = live('entries').filter((e) => e.profileId === p.id && TYPES[e.type] && inRange(e));
  const of = (type) => entries.filter((e) => e.type === type).sort((a, b) => a.time.localeCompare(b.time));
  const avg = (list, f) => (list.length ? list.reduce((s, e) => s + f(e), 0) / list.length : null);
  const hour = (e) => Number(e.time.slice(11, 13));

  const bp = of('bp');
  const bpPart = (list) => (list.length ? { n: list.length, sys: Math.round(avg(list, (e) => e.values.sys)), dia: Math.round(avg(list, (e) => e.values.dia)) } : null);
  const bpStats = bp.length ? {
    all: bpPart(bp), am: bpPart(bp.filter((e) => hour(e) < 12)), pm: bpPart(bp.filter((e) => hour(e) >= 18)),
    max: bp.reduce((m, e) => (e.values.sys > m.values.sys ? e : m)),
    high: bp.filter((e) => e.values.sys >= 130 || e.values.dia >= 80).length,
  } : null;
  // 期間內完成的 722
  const b722 = [...bp722History(p), ...(bp722State(p)?.done ? [{ start: p.bp722.start, result: bp722State(p).result }] : [])]
    .filter((h) => h.result && addDays(h.start, 6) >= from).sort((a, b) => b.start.localeCompare(a.start))[0] || null;

  const glu = of('glucose');
  const gluStats = glu.length ? Object.entries(GLUCOSE_CONTEXT).map(([ctx, label]) => {
    const list = glu.filter((e) => (e.values.context || 'random') === ctx);
    return list.length ? { ctx, label, n: list.length, avg: Math.round(avg(list, (e) => e.values.value)),
      high: list.filter((e) => classifyGlucose(e.values.value, ctx)?.level === 'warn').length } : null;
  }).filter(Boolean) : null;

  const w = of('weight');
  const sum = (type, key) => of(type).reduce((s, e) => s + (Number(e.values[key]) || 0), 0);
  const daysWith = (type) => new Set(of(type).map((e) => e.time.slice(0, 10))).size;
  const pain = of('pain');
  return {
    from, to: today, days, bp: bpStats, b722, glucose: gluStats,
    weight: w.length ? { first: w[0], last: w[w.length - 1], bmi: calcBMI(w[w.length - 1].values.weight) } : null,
    heart: of('heart').length ? Math.round(avg(of('heart'), (e) => e.values.bpm)) : null,
    sleep: of('sleep').length ? avg(of('sleep'), (e) => e.values.hours) : null,
    exerciseWeek: of('exercise').length ? Math.round((sum('exercise', 'minutes') / days) * 7) : null,
    steps: daysWith('steps') ? Math.round(sum('steps', 'steps') / daysWith('steps')) : null,
    pain: pain.length ? { n: pain.length, avg: avg(pain, (e) => e.values.score), max: Math.max(...pain.map((e) => e.values.score)) } : null,
  };
}

function renderVisit() {
  const p = currentProfile();
  const days = Number($('#v-range').value) || 30;
  const s = visitStats(p, days);
  const age = p.birthYear ? new Date().getFullYear() - p.birthYear : null;
  const parts = [];
  const row = (label, value, badge) => `<tr><th>${label}</th><td>${value}${badge ? `<span class="badge ${badge.level}">${escapeHTML(badge.text)}</span>` : ''}</td></tr>`;

  parts.push(`<div class="card report-head">
    <h2>${escapeHTML(p.name)} 的門診報告</h2>
    <p class="meta">${escapeHTML([{ M: '男', F: '女' }[p.sex], age && `${age} 歲`, p.height && `身高 ${p.height} cm`].filter(Boolean).join(' · '))}</p>
    <p class="meta">${fmtShortDate(s.from)}–${fmtShortDate(s.to)}（${days} 天）· 產生於 ${fmtDate(Date.now())}</p>
  </div>`);

  const vital = [];
  if (s.bp) {
    const b = s.bp;
    vital.push(row('血壓平均', `<strong>${b.all.sys}/${b.all.dia}</strong> mmHg（${b.all.n} 筆）`, classifyBP(b.all.sys, b.all.dia)));
    if (b.am || b.pm) vital.push(row('早上／晚上', `${b.am ? `${b.am.sys}/${b.am.dia}` : '—'}　／　${b.pm ? `${b.pm.sys}/${b.pm.dia}` : '—'}`));
    vital.push(row('≥ 130/80 的次數', `${b.high}/${b.all.n} 次 · 最高 ${b.max.values.sys}/${b.max.values.dia}（${fmtShortDate(b.max.time.slice(0, 10))}）`));
  }
  if (s.b722) vital.push(row('722 居家血壓', `<strong>${s.b722.result.sys}/${s.b722.result.dia}</strong> mmHg（${fmtShortDate(s.b722.start)} 起，${s.b722.result.n} 筆）`,
    s.b722.result.high ? { level: 'warn', text: '≥ 130/80' } : { level: 'ok', text: '< 130/80' }));
  for (const g of s.glucose || []) vital.push(row(`血糖（${g.label}）`, `平均 <strong>${g.avg}</strong> mg/dL（${g.n} 筆${g.high ? `，${g.high} 筆偏高或偏低` : ''}）`));
  if (s.weight) {
    const { first, last, bmi } = s.weight;
    const diff = Math.round((last.values.weight - first.values.weight) * 10) / 10;
    vital.push(row('體重', `${fmtNum(first.values.weight)} → <strong>${fmtNum(last.values.weight)}</strong> kg（${diff > 0 ? '+' : ''}${diff}）${bmi ? ` · BMI ${bmi.toFixed(1)}` : ''}`, bmi ? classifyBMI(bmi) : null));
  }
  if (s.heart) vital.push(row('心率平均', `${s.heart} bpm`));
  if (s.sleep) vital.push(row('睡眠平均', `${s.sleep.toFixed(1)} 小時`));
  if (s.exerciseWeek != null) vital.push(row('運動', `每週約 ${s.exerciseWeek} 分鐘`));
  if (s.steps) vital.push(row('步數', `每天平均 ${s.steps.toLocaleString()} 步`));
  if (s.pain) vital.push(row('疼痛', `平均 ${s.pain.avg.toFixed(1)} 分，最高 ${s.pain.max} 分（${s.pain.n} 筆）`));
  parts.push(`<h3 class="section-title">身體數值</h3>${vital.length ? `<div class="card table-wrap"><table class="report-table visit-table">${vital.join('')}</table></div>` : '<p class="muted small">這段期間沒有紀錄。</p>'}`);

  const meds = live('meds').filter((m) => m.profileId === p.id && m.active !== false);
  if (meds.length) {
    const span = Math.min(days, 30);
    parts.push(`<h3 class="section-title">目前用藥　<span class="muted small">服藥率為近 ${span} 天</span></h3><div class="card table-wrap"><table class="report-table">
      <thead><tr><th>藥名</th><th>用法</th><th>服藥率／次數</th></tr></thead><tbody>${meds.map((m) => {
        const name = `<td>${escapeHTML(m.name)}${m.dose ? `<br><span class="muted small">${escapeHTML(m.dose)}</span>` : ''}</td>`;
        if (m.prn) return `<tr>${name}<td>需要時服用${m.prnMax ? `（一天最多 ${m.prnMax} 次）` : ''}</td><td>${prnCount(m, addDays(dateKey(new Date()), -(span - 1)))} 次</td></tr>`;
        const { due, taken } = adherence(m, span);
        return `<tr>${name}
          <td>${m.days.length === 7 ? '每天' : '每週 ' + m.days.length + ' 天'} ${m.times.join('、')}</td>
          <td class="${due && taken / due < 0.8 ? 'worse' : ''}">${due ? `${Math.round((taken / due) * 100)}%` : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>`);
  }

  const report = live('entries').filter((e) => e.profileId === p.id && e.type === 'lab').sort((a, b) => b.time.localeCompare(a.time))[0];
  if (report) {
    const flagged = Object.entries(report.values).filter(([k, v]) => LAB_ITEMS[k] && evalLab(LAB_ITEMS[k], v, p.sex)?.level === 'warn');
    parts.push(`<h3 class="section-title">最近一次檢驗（${fmtDate(report.time)}）</h3><div class="card">${flagged.length
      ? `<ul class="small">${flagged.map(([k, v]) => `<li>${escapeHTML(LAB_ITEMS[k].code)} ${escapeHTML(LAB_ITEMS[k].name)}：<strong>${escapeHTML(String(v))}</strong> ${escapeHTML(LAB_ITEMS[k].unit || '')}（${escapeHTML(evalLab(LAB_ITEMS[k], v, p.sex).text)}）</li>`).join('')}</ul>`
      : '<p class="small">記錄的項目都在參考範圍內。</p>'}</div>`);
  }

  // 健康存摺匯入的就醫與用藥：讓醫師知道其他院所開的藥（健保資料有延遲，至少看近 90 天）
  const nhiDays = Math.max(days, 90);
  const nhi = healthBankHistory(p.id, nhiDays);
  if (nhi.visits.length || nhi.meds.length) {
    parts.push(`<h3 class="section-title">健保就醫與用藥　<span class="muted small">健康存摺匯入，近 ${nhiDays} 天</span></h3><div class="card table-wrap">
      ${nhi.meds.length ? `<table class="report-table"><thead><tr><th>藥名</th><th>最近開立</th><th>院所</th></tr></thead><tbody>${nhi.meds.slice(0, 20).map((m) => `
        <tr><td>${escapeHTML(m.name)}</td><td>${fmtShortDate(m.last)}${m.n > 1 ? `<br><span class="muted small">${m.n} 次</span>` : ''}</td><td class="small">${escapeHTML([...m.places].join('、'))}</td></tr>`).join('')}</tbody></table>` : ''}
      ${nhi.visits.length ? `<table class="report-table"><thead><tr><th>就醫日期</th><th>院所</th><th>診斷</th></tr></thead><tbody>${nhi.visits.slice(0, 15).map((e) => `
        <tr><td>${fmtShortDate(e.time.slice(0, 10))}</td><td class="small">${escapeHTML(e.values.place || '')}</td><td class="small">${escapeHTML([e.values.code, e.values.dx].filter(Boolean).join(' '))}</td></tr>`).join('')}</tbody></table>` : ''}
      <p class="muted small">健康存摺的資料可能延遲 1–2 個月，也不是完整的就醫紀錄。</p></div>`);
  }

  if (activeExercises(p.id).length) {
    const today = dateKey(new Date());
    const adh = rehabAdherence(p.id, addDays(today, -Math.min(days, 28)), addDays(today, -1));
    parts.push(`<h3 class="section-title">復健</h3><div class="card"><p class="small">居家運動 ${activeExercises(p.id).length} 項${adh.rate != null ? `，完成率 ${Math.round(adh.rate * 100)}%` : ''}。詳細內容請看「復健」頁的報告。</p></div>`);
  }

  $('#v-body').innerHTML = parts.join('');
  if (document.activeElement !== $('#v-notes')) $('#v-notes').value = p.visitNotes || '';
  renderVisitAi();
}

function bindVisit() {
  $('#btn-visit').addEventListener('click', () => showView('visit'));
  $('#v-range').addEventListener('change', renderVisit);
  $('#v-notes').addEventListener('change', (e) => upsert('profiles', { ...currentProfile(), visitNotes: e.target.value.trim() }));
  $('#btn-v-print').addEventListener('click', () => window.print());
}
