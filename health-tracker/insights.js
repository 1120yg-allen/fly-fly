'use strict';

/* ---------- 從紀錄中找出關聯（只在裝置上計算，不會上傳） ----------
 * 比較兩組日子的平均，例如「睡不到 6 小時」和「睡滿 7 小時」隔天早上的血壓。
 * 每組至少 MIN_DAYS 天、差距超過門檻才顯示，並註明是相關、不是因果。
 */
const INSIGHT_MIN_DAYS = 3;

function healthInsights(pid, days = 90) {
  const today = dateKey(new Date());
  const from = addDays(today, -days);
  const entries = live('entries').filter((e) => e.profileId === pid && TYPES[e.type] && e.time.slice(0, 10) >= from && e.time.slice(0, 10) <= today);
  const dayOf = (e) => e.time.slice(0, 10);
  const hourOf = (e) => Number(e.time.slice(11, 13));

  /** date → 該日數值（平均或加總） */
  function perDay(type, value, { filter = () => true, agg = 'avg' } = {}) {
    const acc = new Map();
    for (const e of entries) {
      if (e.type !== type || !filter(e)) continue;
      const v = Number(value(e));
      if (!Number.isFinite(v)) continue;
      const a = acc.get(dayOf(e)) || { sum: 0, n: 0, max: -Infinity };
      a.sum += v; a.n++; a.max = Math.max(a.max, v);
      acc.set(dayOf(e), a);
    }
    return new Map([...acc].map(([d, a]) => [d, agg === 'sum' ? a.sum : agg === 'max' ? a.max : a.sum / a.n]));
  }

  /** 依 group(date) 把 outcome 分成兩組，回傳兩組平均與天數 */
  function compare(outcome, group, shift = 0) {
    const g = { a: [], b: [] };
    for (const [d, v] of outcome) {
      const k = group(addDays(d, -shift));
      if (k) g[k].push(v);
    }
    const avg = (l) => l.reduce((s, x) => s + x, 0) / l.length;
    if (g.a.length < INSIGHT_MIN_DAYS || g.b.length < INSIGHT_MIN_DAYS) return null;
    return { a: avg(g.a), b: avg(g.b), na: g.a.length, nb: g.b.length };
  }

  const out = [];
  const r0 = (n) => Math.round(n);
  const r1 = (n) => Math.round(n * 10) / 10;

  // 1. 睡眠 → 當天早上的血壓（睡眠紀錄記在起床那天）
  const sleep = perDay('sleep', (e) => e.values.hours, { agg: 'sum' });
  const amSys = perDay('bp', (e) => e.values.sys, { filter: (e) => hourOf(e) < 12 });
  let c = compare(amSys, (d) => (!sleep.has(d) ? null : sleep.get(d) < 6 ? 'a' : sleep.get(d) >= 7 ? 'b' : null));
  if (c && Math.abs(c.a - c.b) >= 5) {
    out.push({ icon: '😴', title: `睡不到 6 小時的早上，收縮壓${c.a > c.b ? '高' : '低'} ${r0(Math.abs(c.a - c.b))} mmHg`,
      detail: `睡不到 6 小時平均 ${r0(c.a)}（${c.na} 天），睡滿 7 小時平均 ${r0(c.b)}（${c.nb} 天）。` });
  }

  // 2. 有運動的隔天 → 空腹血糖
  const exercise = perDay('exercise', (e) => e.values.minutes, { agg: 'sum' });
  const fasting = perDay('glucose', (e) => e.values.value, { filter: (e) => e.values.context === 'fasting' });
  if (exercise.size) {
    c = compare(fasting, (d) => ((exercise.get(d) || 0) >= 20 ? 'a' : !exercise.has(d) ? 'b' : null), 1);
    if (c && Math.abs(c.a - c.b) >= 5) {
      out.push({ icon: '🏃', title: `運動 20 分鐘以上的隔天，空腹血糖${c.a < c.b ? '低' : '高'} ${r0(Math.abs(c.a - c.b))} mg/dL`,
        detail: `有運動的隔天平均 ${r0(c.a)}（${c.na} 天），沒運動的隔天平均 ${r0(c.b)}（${c.nb} 天）。` });
    }
  }

  // 3. 藥都有吃的日子 → 血壓
  const bpAll = perDay('bp', (e) => e.values.sys);
  const doseDay = (d) => {
    if (d >= today) return null;
    const slots = doseSlots(d, pid);
    if (!slots.length) return null;
    return slots.every((s) => s.log?.status === 'taken') ? 'a' : 'b';
  };
  c = compare(bpAll, doseDay);
  if (c && Math.abs(c.a - c.b) >= 5) {
    out.push({ icon: '💊', title: `藥都有吃的日子，收縮壓${c.a < c.b ? '低' : '高'} ${r0(Math.abs(c.a - c.b))} mmHg`,
      detail: `藥都有吃平均 ${r0(c.a)}（${c.na} 天），有漏吃的日子平均 ${r0(c.b)}（${c.nb} 天）。` });
  }

  // 4. 步數 → 當晚睡眠（記在隔天）
  const steps = perDay('steps', (e) => e.values.steps, { agg: 'sum' });
  c = compare(sleep, (d) => (!steps.has(d) ? null : steps.get(d) >= 7000 ? 'a' : steps.get(d) < 4000 ? 'b' : null), 1);
  if (c && Math.abs(c.a - c.b) >= 0.5) {
    out.push({ icon: '👟', title: `走 7000 步以上的晚上，睡眠${c.a > c.b ? '多' : '少'} ${r1(Math.abs(c.a - c.b))} 小時`,
      detail: `走 7000 步以上平均睡 ${r1(c.a)} 小時（${c.na} 天），不到 4000 步平均 ${r1(c.b)} 小時（${c.nb} 天）。` });
  }

  // 5. 居家運動做完 → 隔天疼痛
  const pain = perDay('pain', (e) => e.values.score, { agg: 'max' });
  if (activeExercises(pid).length || live('exlogs').some((l) => l.profileId === pid)) {
    const rehabGroup = (d) => {
      if (d >= today) return null;
      const items = rehabDay(pid, d);
      if (!items.length) return null;
      if (items.every((i) => i.done >= i.target)) return 'a';
      return items.every((i) => i.done === 0) ? 'b' : null;
    };
    c = compare(pain, rehabGroup, 1);
    if (c && Math.abs(c.a - c.b) >= 1) {
      out.push({ icon: '🧘', title: `居家運動做完的隔天，疼痛${c.a < c.b ? '少' : '多'} ${r1(Math.abs(c.a - c.b))} 分`,
        detail: `做完的隔天平均 ${r1(c.a)} 分（${c.na} 天），沒做的隔天平均 ${r1(c.b)} 分（${c.nb} 天）。` });
    }
  }
  return out;
}

function renderInsights() {
  const list = healthInsights(local.currentProfileId);
  $('#advice-insights').classList.toggle('hidden', !list.length);
  $('#insight-list').innerHTML = list.map((i) => `
    <li class="insight"><span class="insight-icon" aria-hidden="true">${i.icon}</span>
      <div><div class="insight-title">${escapeHTML(i.title)}</div><div class="meta">${escapeHTML(i.detail)}</div></div></li>`).join('');
}
