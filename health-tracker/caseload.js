'use strict';

/* ---------- 治療師：個案總覽 ----------
 * 治療師模式下，把這台裝置上所有復健個案（自己建立的、或匯入個案回報的）整理成一張表：
 * 本週居家運動完成率、疼痛變化、紅旗／黃旗、運動感受、最後一次回報、下次回診，依需要注意的程度排序。
 * 只用這台裝置上的資料計算，不會傳到任何伺服器。
 */
const CASE_STALE_DAYS = 10; // 超過幾天沒有新資料，就提醒請個案回報

/** 每天疼痛最高分的平均（from～to，含）；沒有資料時回傳 null */
function painAvg(pid, from, to) {
  const byDay = new Map();
  for (const e of painEntries(pid)) {
    const d = e.time.slice(0, 10);
    if (d < from || d > to) continue;
    byDay.set(d, Math.max(byDay.get(d) ?? 0, Number(e.values.score) || 0));
  }
  if (!byDay.size) return null;
  return Math.round(([...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size) * 10) / 10;
}

const isRehabCase = (p) => !!(p.rehab?.caseKey || rehabExercises(p.id).length || live('rehab').some((r) => r.profileId === p.id));

/** 一位個案的狀況：{ p, rate, rate0, pain, pain0, issues: [{ level, text }], score, lastAt, nextVisit } */
function caseSummary(p, today = todayKey()) {
  const w1 = rehabAdherence(p.id, addDays(today, -6), today);
  const w0 = rehabAdherence(p.id, addDays(today, -13), addDays(today, -7));
  const pain = painAvg(p.id, addDays(today, -6), today);
  const pain0 = painAvg(p.id, addDays(today, -13), addDays(today, -7));
  const issues = [];
  let score = 0;
  const add = (level, text, pts) => { issues.push({ level, text }); score += pts; };

  const red = latestFlags(p.id, 'red');
  const redEv = red && evalRedFlags(red.values.yes);
  const redAge = red ? daysBetween(red.time.slice(0, 10), today) : null;
  if (redEv?.tier === 'er' && redAge <= 14) add('red', `紅旗：${RED_FLAG_TIERS.er.label}（${fmtShortDate(red.time.slice(0, 10))}）`, 100);
  else if (redEv?.tier === 'soon' && redAge <= 14) add('red', `紅旗：${RED_FLAG_TIERS.soon.label}（${fmtShortDate(red.time.slice(0, 10))}）`, 80);
  const yellow = latestFlags(p.id, 'yellow');
  const yEv = yellow && evalYellowFlags(yellow.values.yes);
  if (yEv?.level === 'high' && daysBetween(yellow.time.slice(0, 10), today) <= 30) add('yellow', `黃旗 ${yEv.count} 項（心理社會因素，恢復可能較慢）`, 30);
  if (pain != null && pain0 != null && pain - pain0 >= 2) add('yellow', `疼痛上升：${pain0} → ${pain} 分`, 50);
  else if (pain != null && pain >= 7) add('yellow', `疼痛偏高：平均 ${pain} 分`, 40);
  if (w1.rate != null && w1.rate < 0.5) add('yellow', `本週完成率 ${Math.round(w1.rate * 100)}%`, 40);
  const hard = activeExercises(p.id).map((x) => ({ x, fb: exerciseFeedback(x, addDays(today, -13)) }))
    .filter(({ fb }) => fb && ((fb.pain ?? 0) >= 5 || fb.d[2] > fb.d[0] + fb.d[1]));
  if (hard.length) add('yellow', `運動太難或會痛：${hard.map(({ x }) => x.name).slice(0, 2).join('、')}${hard.length > 2 ? ` 等 ${hard.length} 項` : ''}`, 25);

  // 個案最後一次有動作的日子：用紀錄本身的日期（不是匯入或同步的時間），以及最後一次回報的時間
  const dayStart = (d) => new Date(`${d}T00:00`).getTime();
  const days = [
    ...live('exlogs').filter((l) => l.profileId === p.id && l.count > 0).map((l) => dayStart(l.date)),
    ...painEntries(p.id).map((e) => new Date(e.time).getTime()),
    ...live('rehab').filter((r) => r.profileId === p.id).map((r) => new Date(r.time).getTime()),
  ].filter((x) => x <= Date.now());
  const lastAt = days.reduce((m, x) => Math.max(m, x), p.rehab?.lastReportAt || 0);
  const staleDays = lastAt ? Math.floor((Date.now() - lastAt) / 864e5) : null;
  if (staleDays != null && staleDays >= CASE_STALE_DAYS) add('info', `已 ${staleDays} 天沒有新資料`, 30);
  const nextVisit = p.rehab?.nextVisit || '';
  const visitIn = nextVisit ? daysBetween(today, nextVisit) : null;
  if (visitIn != null && visitIn >= 0 && visitIn <= 3) add('info', visitIn === 0 ? '今天回診' : `${visitIn} 天後回診`, 10);
  return { p, rate: w1.rate, rate0: w0.rate, pain, pain0, issues, score, lastAt, staleDays, nextVisit };
}

function caseloadRows(today = todayKey()) {
  return live('profiles').filter(isRehabCase).map((p) => caseSummary(p, today))
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'zh-Hant'));
}

const pct = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`);
function trendArrow(now, before, higherIsBetter) {
  if (now == null || before == null || Math.abs(now - before) < (higherIsBetter ? 0.1 : 1)) return '';
  const up = now > before;
  const good = up === higherIsBetter;
  return `<span class="trend ${good ? 'good' : 'bad'}" aria-label="${up ? '上升' : '下降'}">${up ? '▲' : '▼'}</span>`;
}

function renderCaseload() {
  const rows = caseloadRows();
  const attention = rows.filter((r) => r.issues.some((i) => i.level !== 'info')).length;
  const rates = rows.map((r) => r.rate).filter((r) => r != null);
  $('#cl-summary').textContent = rows.length
    ? `${rows.length} 位個案 · 需要注意 ${attention} 位${rates.length ? ` · 本週平均完成率 ${pct(rates.reduce((a, b) => a + b, 0) / rates.length)}` : ''}`
    : '';
  $('#cl-empty').classList.toggle('hidden', rows.length > 0);
  $('#btn-cl-csv').disabled = !rows.length;
  $('#cl-list').innerHTML = rows.map((r) => `
    <li class="card case-row ${r.issues.some((i) => i.level === 'red') ? 'red' : r.issues.some((i) => i.level === 'yellow') ? 'yellow' : ''}">
      <div class="case-head">
        <div class="case-name">${escapeHTML(r.p.avatar || '🙂')} ${escapeHTML(r.p.name)}${r.p.rehab?.caseId ? `<span class="muted small">　${escapeHTML(r.p.rehab.caseId)}</span>` : ''}</div>
        <div class="case-meta muted small">${r.lastAt ? `最後資料 ${fmtShortDate(dateKey(new Date(r.lastAt)))}` : '尚無資料'}${r.nextVisit ? ` · 回診 ${fmtShortDate(r.nextVisit)}` : ''}</div>
      </div>
      <div class="case-stats">
        <div><span class="muted small">本週完成率</span><strong>${pct(r.rate)} ${trendArrow(r.rate, r.rate0, true)}</strong></div>
        <div><span class="muted small">平均疼痛</span><strong>${r.pain == null ? '—' : `${r.pain} 分`} ${trendArrow(r.pain, r.pain0, false)}</strong></div>
      </div>
      ${r.issues.length ? `<ul class="case-issues">${r.issues.map((i) => `<li class="${i.level}">${escapeHTML(i.text)}</li>`).join('')}</ul>` : '<p class="small muted case-ok">目前沒有需要特別注意的地方</p>'}
      <div class="form-actions wrap">
        <button type="button" class="btn small-btn primary" data-act="open" data-id="${r.p.id}">打開個案</button>
        <button type="button" class="btn small-btn" data-act="ask" data-id="${r.p.id}">請個案回報</button>
      </div>
    </li>`).join('');
}

function caseloadCSV() {
  const q = (v) => `"${String(csvSafe(v) ?? '').replace(/"/g, '""')}"`;
  const rows = [['個案', '病歷號', '本週完成率', '上週完成率', '本週平均疼痛', '上週平均疼痛', '需要注意', '最後資料', '下次回診']];
  for (const r of caseloadRows()) {
    rows.push([r.p.name, r.p.rehab?.caseId || '', pct(r.rate), pct(r.rate0), r.pain ?? '', r.pain0 ?? '',
      r.issues.map((i) => i.text).join('；'), r.lastAt ? dateKey(new Date(r.lastAt)) : '', r.nextVisit]);
  }
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\n');
}

async function onCaseloadAction(ev) {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const p = getById('profiles', btn.dataset.id);
  if (!p) return;
  if (btn.dataset.act === 'open') {
    if (p.id !== local.currentProfileId) switchProfile(p.id);
    return showView('rehab');
  }
  const who = local.therapist?.name ? `${local.therapist.name}` : '治療師';
  const r = await Line.shareText(`${p.name} 您好，我是${who}。方便的話，請打開「健康紀錄」App 的「復健」頁，按「回報給治療師」，讓我看看這段時間的居家運動和疼痛狀況，謝謝！`).catch(() => 'cancelled');
  if (r === 'copied') toast('已複製訊息，可以貼到 LINE 傳給個案');
}
