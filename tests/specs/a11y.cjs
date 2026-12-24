'use strict';
/* 無障礙與版面：每個畫面在淺色、深色、大字窄螢幕下都要通過
 * - axe-core 的 WCAG 2 A／AA 檢查（文字對比、標籤、ARIA 等）
 * - 不會左右滑動（沒有超出螢幕寬度的元素）
 * - 按鈕與連結的可按範圍至少 24×24px（段落中的文字連結除外）
 */
const fs = require('node:fs');
const { assert, newPage } = require('../lib.cjs');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const VIEWS = ['home', 'add', 'meds', 'rehab', 'labs', 'advice', 'history', 'settings', 'visit', 'bp722', 'rh-plan', 'rh-report', 'rh-check', 'rh-caseload'];

async function seed(p) {
  await p.evaluate(() => {
    const pid = local.currentProfileId;
    const today = dateKey(new Date());
    const all = [0, 1, 2, 3, 4, 5, 6];
    upsert('profiles', { ...currentProfile(), name: '爸爸', sex: 'M', birthYear: 1958, height: 168, auto: false, bp722: { start: addDays(today, -1) } });
    const recs = [];
    for (let i = 0; i < 10; i++) {
      const d = addDays(today, -i);
      recs.push({ id: 'b' + i, profileId: pid, type: 'bp', time: `${d}T07:00`, values: { sys: 132, dia: 82 } },
        { id: 'p' + i, profileId: pid, type: 'pain', time: `${d}T09:00`, values: { score: 5, site: '下背' } });
    }
    recs.push({ id: 'lab', profileId: pid, type: 'lab', time: `${today}T08:00`, values: { GLU_AC: 130, HBA1C: 6.8 } });
    upsertMany('entries', recs);
    upsert('meds', { id: 'm1', profileId: pid, name: '降血壓藥', dose: '1 顆', times: ['08:00', '20:00'], days: all, active: true, stock: 5, stockDate: today, rx: { start: addDays(today, -20), days: 28, times: 3, picked: [] } });
    upsert('exercises', { id: 'exA', profileId: pid, name: '坐姿伸膝', sets: 2, reps: 10, holdSec: 5, perDay: 1, days: all, startDate: today, active: true, video: 'https://example.com/v', note: '慢慢做' });
    upsert('rehab', { id: 'a1', profileId: pid, kind: 'assess', time: `${today}T12:00`, values: { test: 'grip', side: 'R', value: 25 } });
    upsert('rehab', { id: 'f1', profileId: pid, kind: 'flags', time: `${today}T12:00`, values: { type: 'red', yes: [] } });
    rehabReportState = { rep: readReport(buildReport(pid)), mode: 'preview' };
    // 治療師模式、照顧家人的提醒、自動還原點都要顯示出來檢查
    local.therapist = { on: true, name: '王治療師' };
    upsert('profiles', { id: 'mom', name: '媽媽', avatar: '👵', updatedAt: Date.now() });
    upsert('entries', { id: 'mbp', profileId: 'mom', type: 'bp', time: toLocalInput(new Date(Date.now() - 600e3)), values: { sys: 190, dia: 118 } });
    local.care = { watch: ['mom'] };
  });
  await p.evaluate(() => AutoBackup.take('auto'));
}

async function check(p) {
  await p.addScriptTag({ content: AXE });
  return p.evaluate(async () => {
    const r = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'], resultTypes: ['violations'] });
    const vis = (el) => { const s = getComputedStyle(el); const b = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0; };
    const scope = '.view.active, .tabbar, .topbar';
    const overflow = document.documentElement.scrollWidth > innerWidth + 1
      ? [...document.querySelectorAll('.view.active *')].filter((el) => vis(el) && el.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((el) => el.outerHTML.slice(0, 80))
      : [];
    const inlineLink = (el) => el.tagName === 'A' && el.parentElement && el.parentElement.textContent.trim().length > el.textContent.trim().length + 4;
    const small = [...document.querySelectorAll(scope.split(', ').map((s) => `${s} button, ${s} a, ${s} select, ${s} summary`).join(', '))]
      .filter((el) => vis(el) && !inlineLink(el))
      .filter((el) => { const b = el.getBoundingClientRect(); return b.height < 24 || b.width < 24; })
      .map((el) => `${el.tagName.toLowerCase()}「${el.textContent.trim().slice(0, 12)}」${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)}`);
    return { violations: r.violations.map((v) => `${v.id}：${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join('、')}`), overflow, small };
  });
}

const MODES = [
  { name: '淺色', width: 390 },
  { name: '深色', width: 390, dark: true },
  { name: '大字、320px 窄螢幕', width: 320, large: true },
];

module.exports = Object.fromEntries(MODES.map((mode) => [`${mode.name}：每個畫面都通過無障礙與版面檢查`, async ({ browser, base }) => {
  const p = await newPage(browser, base);
  await p.setViewportSize({ width: mode.width, height: 800 });
  if (mode.dark) await p.emulateMedia({ colorScheme: 'dark' });
  await seed(p);
  if (mode.large) await p.evaluate(() => setPrefs({ large: true }));
  const problems = [];
  for (const v of VIEWS) {
    await p.evaluate((name) => showView(name), v);
    await p.waitForTimeout(100);
    const r = await check(p);
    for (const x of r.violations) problems.push(`${v} 無障礙 ${x}`);
    for (const x of r.overflow) problems.push(`${v} 超出螢幕 ${x}`);
    for (const x of r.small) problems.push(`${v} 按鈕太小 ${x}`);
  }
  assert.deepEqual(problems, []);
  assert.deepEqual(p.errors, []);
}]));
