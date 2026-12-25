'use strict';

/* ---------- 匯入健保署「健康存摺」下載檔（JSON／XML） ----------
 * 健康存摺網站 →「下載服務」→ JSON 或 XML 下載，可以取得自己的檢驗（查）結果與成人預防保健資料。
 * 健保署的欄位代號可能改版，所以這裡不依賴欄位名稱，而是看「值」：
 *   - 每一筆紀錄（只含文字或數字的物件）裡，找出日期（民國或西元）、檢驗項目名稱（用拍照辨識的別名表比對）、
 *     名稱之後的第一個數值或陰性／陽性，以及醫事機構名稱
 *   - 紀錄本身沒有日期時，沿用上一層（例如一次就醫裡的多筆檢驗）
 *   - 欄位名稱本身就是檢驗項目時（例如 {"總膽固醇": "212"}）也能讀取
 * 同一天的結果合併成一份檢驗報告；重複匯入只會更新，不會重複。整個過程都在手機上進行，檔案不會上傳。
 *
 * 就醫與用藥（實驗性，尚未用真實檔案驗證）：
 *   - 有 ICD-10 診斷代碼（例如 E11.9、I10）的紀錄 → 一次就醫（日期、醫事機構、診斷）
 *   - 有藥品劑型（錠、膠囊、注射…）或健保藥品代碼的紀錄 → 一筆用藥（日期、藥名、健保藥品代碼）；
 *     同一筆有診斷代碼、沒有藥品代碼時算就醫，「數字＋單位」只有在有藥品代碼時才算劑量（避免把檢驗結果當成藥）
 *   存成 'nhi-visit'、'nhi-med' 兩種紀錄（不會出現在圖表與歷史），在門診報告裡列出。
 * 讀不到時可以產生「檔案格式摘要」：只有欄位結構與值的種類，不含任何資料，方便傳給開發者調整。
 */

/** 民國或西元日期 → 'YYYY-MM-DD'；不是合理的日期時回傳 null */
function nhiDate(v) {
  // 全形數字轉半形；「民國113年5月15日」「2024年5月15日」也接受
  const s = String(v ?? '').normalize('NFKC').trim().replace(/^民國\s*/, '');
  let y, m, d;
  let r = /^(\d{3})(\d{2})(\d{2})$/.exec(s) || /^(\d{2,3})[/.-](\d{1,2})[/.-](\d{1,2})(?:\s|$)/.exec(s) || /^(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(s);
  if (r) { [y, m, d] = [Number(r[1]) + 1911, Number(r[2]), Number(r[3])]; }
  else if ((r = /^((?:19|20)\d{2})[/.-]?(\d{1,2})[/.-]?(\d{1,2})(?:[\sT]|$)/.exec(s) || /^((?:19|20)\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(s))) { [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])]; }
  else return null;
  // 要是真的存在的日期（2 月 30 日之類的不算），而且不能是未來
  const dt = new Date(y, m - 1, d);
  if (y < 1950 || dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  const key = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return key <= dateKey(new Date()) ? key : null;
}

const NHI_RANGE = /^\s*[<>≦≧≤≥]?\s*-?\d+(?:\.\d+)?\s*[-~～－]\s*-?\d+(?:\.\d+)?\s*\S*$|^\s*\[.*\]\s*$|參考/;
const NHI_NUM = /^\s*[<>≦≧≤≥]?=?\s*-?\d+(?:\.\d+)?\s*$/;
const NHI_PLACE = /(醫院|診所|醫學中心|衛生所|檢驗所|醫事檢驗|聯合門診|健康管理|醫療社團|醫療財團)/;
// 不是就醫或檢驗日期的欄位（出生日期、檔案下載日期等）
const NHI_NOT_VISIT_DATE = /出生|生日|birth|下載|列印|產製|查詢|download|print|export/i;
// 身分證號／居留證號：有這種值的那一層是個人基本資料，裡面的日期（出生日期）不能當成檢驗日期
const NHI_ID = /^[A-Z][1289]\d{8}$/;
const NHI_ICD = /^[A-TV-Z]\d[0-9AB](?:\.?[0-9A-TV-Z]{1,4})?$/;
const NHI_DRUG_CODE = /^[A-Z]{1,2}\d{8,9}$/;
// 藥品劑型的字（只看劑型，不看「數字＋單位」：檢驗結果也常寫成「<30 mg/g」）
const NHI_FORM = /錠|膠囊|膜衣|糖衣|腸溶|緩釋|持續性藥效|注射|口服液|內服液|懸液|糖漿|軟膏|乳膏|凝膠|貼片|吸入劑|吸入器|噴霧|點眼|眼藥水|栓劑|顆粒|tablet|capsule|injection|cream|ointment|syrup|inhaler|patch/i;
// 劑量（500 mg、5 毫克）：要同一筆紀錄裡有健保藥品代碼，才當成藥名
const NHI_STRENGTH = /\d+(?:\.\d+)?\s*(?:mg|mcg|µg|μg|g|ml|iu|毫克|公絲|微克|公克|毫升)(?![a-z])/i;
// 檢驗單位的樣子（mg/dL、mg/g、mmol/L、U/L、/HPF）：這種值不是藥名
const NHI_LAB_UNIT = /\/\s*(?:d?l|ml|μl|µl|ul|g|kg|hpf|lpf|min|1\.73)\b|mmol|meq|\bu\/l|%/i;
const NHI_DOSE = new RegExp(`${NHI_FORM.source}|${NHI_STRENGTH.source}`, 'i'); // 格式摘要用
const NHI_KIND = /^(西醫門診|中醫門診|牙醫門診|門診|住院|急診|西醫|中醫|牙醫)$/;
/** ICD-10 代碼補上小數點：E119 → E11.9 */
const nhiIcd = (s) => (s.includes('.') || s.length <= 3 ? s : `${s.slice(0, 3)}.${s.slice(3)}`);

/** 比對一段文字裡的檢驗項目：名稱越長越優先，其次看是不是尿液、糞便的項目（和拍照辨識相同的規則） */
function nhiMatchItem(text) {
  const line = normalizeOcr(String(text));
  const ctx = detectCtx(line);
  const c = ctx === 'blood' ? null : ctx;
  let best = null;
  for (const { item, re } of getAliasIndex()) {
    re.lastIndex = 0;
    const m = re.exec(line);
    if (!m || !m[0]) continue;
    const score = item.ctx ? (item.ctx === c ? 2 : -1) : (c ? 0 : 1);
    if (!best || m[0].length > best.len || (m[0].length === best.len && score > best.score)) best = { item, len: m[0].length, score };
  }
  return best?.item || null;
}

/** XML → 物件：只有文字的元素變成值，重複的元素變成陣列 */
function nhiXmlToObj(el) {
  const kids = [...el.children];
  if (!kids.length) return el.textContent.trim();
  const out = {};
  for (const k of kids) {
    const v = nhiXmlToObj(k);
    if (k.tagName in out) out[k.tagName] = [].concat(out[k.tagName], v); else out[k.tagName] = v;
  }
  return out;
}

/**
 * 解析健康存摺檔案的文字內容。
 * 回傳 { reports: [{ date, place, values: { 項目 key: 值 } }], count, unknown }，依日期新到舊排序。
 */
function parseHealthBank(text) {
  let root;
  const t = String(text).replace(/^\uFEFF/, '').trim();
  if (t.startsWith('<')) {
    const doc = new DOMParser().parseFromString(t, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('XML 檔案格式不正確');
    root = nhiXmlToObj(doc.documentElement);
  } else {
    try { root = JSON.parse(t); } catch { throw new Error('不是健康存摺的 JSON 或 XML 檔案'); }
  }

  const byDate = new Map(); // date → { date, place, values }
  const visits = new Map();
  const meds = new Map();
  let unknown = 0;
  const isText = (s) => !!s && !NHI_NUM.test(s) && !nhiDate(s) && !NHI_RANGE.test(s) && !NHI_PLACE.test(s);
  /** 一筆用藥或一次就醫（不是檢驗的紀錄才看） */
  const tryVisitOrMed = (leaves, here) => {
    const vals = leaves.map(([, v]) => String(v ?? '').trim());
    const drugCode = vals.find((s) => NHI_DRUG_CODE.test(s)) || '';
    const ci = vals.findIndex((s) => NHI_ICD.test(s));
    // 有藥品代碼 → 用藥；有診斷代碼、沒有藥品代碼 → 一次就醫（診斷名稱裡的「吸入性肺炎」「注射部位感染」不會被當成藥名）
    if (drugCode || ci < 0) {
      const candidate = (s) => isText(s) && s.length <= 80 && !NHI_ICD.test(s) && !NHI_KIND.test(s) && !NHI_LAB_UNIT.test(s) && !NHI_DRUG_CODE.test(s) && !NHI_ID.test(s);
      const name = vals.find((s) => candidate(s) && (NHI_FORM.test(s) || (drugCode && NHI_STRENGTH.test(s))))
        // 有藥品代碼但藥名沒有劑型字（例如只寫「Metformin」）：取第一個像名稱的文字
        || (drugCode && vals.find((s) => candidate(s) && s.length >= 2 && /[A-Za-z\u4e00-\u9fff]/.test(s))) || '';
      if (name) {
        const key = `${here.date}|${name}`;
        if (!meds.has(key)) meds.set(key, { date: here.date, place: here.place, name, code: drugCode });
        return true;
      }
    }
    if (ci < 0) return false;
    const code = nhiIcd(vals[ci]);
    const dx = vals.slice(ci + 1).find((s) => isText(s) && !NHI_ICD.test(s) && !NHI_KIND.test(s) && !NHI_DRUG_CODE.test(s) && s.length >= 2) || '';
    const key = `${here.date}|${here.place}|${code}`;
    if (!visits.has(key)) visits.set(key, { date: here.date, place: here.place, code, dx: dx.slice(0, 60), kind: vals.find((s) => NHI_KIND.test(s)) || '' });
    return true;
  };
  const put = (date, place, item, raw) => {
    const v = typeof raw === 'number' ? raw : extractValue(item, ` ${raw}`);
    if (v == null || v === '') return false;
    const rep = byDate.get(date) || { date, place: '', values: {} };
    if (!rep.place && place) rep.place = place;
    if (rep.values[item.key] == null) rep.values[item.key] = v;
    byDate.set(date, rep);
    return true;
  };

  const walk = (node, ctx, depth = 0) => {
    if (Array.isArray(node)) { node.forEach((n) => walk(n, ctx, Math.max(depth, 1))); return; } // 最外層是陣列時，每一筆都是紀錄
    if (!node || typeof node !== 'object') return;
    const entries = Object.entries(node);
    const leaves = entries.filter(([, v]) => v == null || typeof v !== 'object');
    // 這一層的日期與醫事機構（給這筆與下一層用）。最外層與個人基本資料的日期不往下傳，避免把出生日期當成檢驗日期
    const personal = leaves.some(([, v]) => NHI_ID.test(String(v ?? '').trim()));
    let date = null, place = '';
    for (const [k, v] of leaves) {
      if (!date && !personal && !NHI_NOT_VISIT_DATE.test(k)) date = nhiDate(v);
      if (!place && typeof v === 'string' && NHI_PLACE.test(v) && v.length <= 40) place = v.trim();
    }
    const here = { date: date || ctx.date, place: place || ctx.place };
    const down = depth === 0 ? { date: null, place: '' } : here;

    if (here.date && leaves.length) {
      // 1. 欄位名稱就是檢驗項目：{"總膽固醇": "212"}
      let byKey = 0;
      for (const [k, v] of leaves) {
        if (v == null || nhiDate(v) || !/\d|陰|陽|neg|pos/i.test(String(v))) continue;
        const item = nhiMatchItem(k);
        if (item && put(here.date, here.place, item, v)) byKey++;
      }
      // 2. 一筆紀錄是一個項目：名稱欄位之後的第一個數值（或陰性、陽性）就是結果
      if (!byKey) {
        let item = null;
        for (const [, v] of leaves) {
          if (v == null || v === '') continue;
          const s = String(v);
          if (!item) {
            if (typeof v === 'string' && !NHI_NUM.test(s) && !nhiDate(s) && !NHI_RANGE.test(s)) item = nhiMatchItem(s);
            continue;
          }
          if (nhiDate(s) || NHI_RANGE.test(s)) continue;
          if (item.kind === 'text') { if (!NHI_NUM.test(s) && put(here.date, here.place, item, s)) break; continue; }
          if (NHI_NUM.test(s) || detectQual(s)) { put(here.date, here.place, item, s); break; }
        }
        // 不是檢驗：看看是不是用藥或就醫；都不是但有「名稱 → 數值」的樣子，就是不在檢驗目錄裡的項目
        if (!item && !tryVisitOrMed(leaves, here)) {
          const kinds = leaves.map(([, v]) => String(v ?? '')).map((s) => (nhiDate(s) || NHI_RANGE.test(s) || !s ? '' : NHI_NUM.test(s) ? 'n' : NHI_PLACE.test(s) ? '' : 't'));
          if (/t.*n/.test(kinds.join(''))) unknown++;
        }
      }
    }
    for (const [, v] of entries) if (v && typeof v === 'object') walk(v, down, depth + 1);
  };
  walk(root, { date: null, place: '' });

  const reports = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  const newest = (a, b) => b.date.localeCompare(a.date);
  return {
    reports, count: reports.reduce((n, r) => n + Object.keys(r.values).length, 0), unknown,
    visits: [...visits.values()].sort(newest), meds: [...meds.values()].sort(newest), root,
  };
}

/**
 * 檔案格式摘要：每個欄位路徑與值的種類（日期、數字、中文幾個字…）和筆數，不含任何實際的值。
 * 匯入讀不到時，使用者可以把這份摘要傳給開發者，用來調整解析方式。
 */
function healthBankShape(root) {
  const shapes = new Map();
  const kind = (v) => {
    const s = String(v ?? '').trim();
    if (!s) return '空';
    if (NHI_ID.test(s)) return '身分證號格式';
    if (nhiDate(s)) return '日期';
    if (NHI_ICD.test(s)) return 'ICD 代碼';
    if (NHI_DRUG_CODE.test(s)) return '藥品代碼';
    if (NHI_NUM.test(s)) return '數字';
    if (NHI_RANGE.test(s)) return '範圍';
    if (NHI_PLACE.test(s)) return '院所名稱';
    if (NHI_DOSE.test(s)) return '藥名（含劑型）';
    if (nhiMatchItem(s)) return '檢驗項目名稱';
    const zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return zh ? `中文 ${zh <= 5 ? '1–5' : zh <= 20 ? '6–20' : '20+'} 字` : `英數 ${s.length <= 10 ? '1–10' : '10+'} 字`;
  };
  const walk = (node, path) => {
    if (Array.isArray(node)) { node.forEach((n) => walk(n, `${path}[]`)); return; }
    if (node && typeof node === 'object') { for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k); return; }
    const m = shapes.get(path) || new Map();
    const k = kind(node);
    m.set(k, (m.get(k) || 0) + 1);
    shapes.set(path, m);
  };
  walk(root, '');
  const lines = [...shapes.entries()].slice(0, 200).map(([p, m]) => `${p}：${[...m.entries()].map(([k, n]) => `${k}×${n}`).join('、')}`);
  return `健康存摺檔案格式摘要（不含任何資料）\n${lines.join('\n')}${shapes.size > 200 ? `\n…另有 ${shapes.size - 200} 個欄位` : ''}`;
}

/**
 * 寫入目前成員：每天一份檢驗報告（id 固定，重複匯入只更新），以及就醫、用藥紀錄。
 * 回傳 { added, updated, visits, meds }（added／updated 是檢驗報告的份數）
 */
function importHealthBank(parsed, pid = local.currentProfileId) {
  const { reports = [], visits = [], meds = [] } = Array.isArray(parsed) ? { reports: parsed } : parsed;
  const p8 = pid.slice(-8);
  let added = 0, updated = 0;
  const now = new Date().toISOString();
  const recs = reports.map((r) => {
    const id = `nhi-${p8}-${r.date}`;
    const old = getById('entries', id);
    if (old) updated++; else added++;
    return {
      ...(old || { createdAt: now }), id, profileId: pid, type: 'lab', time: `${r.date}T08:00`,
      values: { ...(old?.values || {}), ...r.values }, note: `健康存摺${r.place ? `：${r.place}` : ''}`, source: 'nhi',
    };
  });
  for (const v of visits) {
    recs.push({ id: `nhiv-${p8}-${v.date}-${hashStr(v.code + v.place)}`, profileId: pid, type: 'nhi-visit', time: `${v.date}T09:00`,
      values: { code: v.code, dx: v.dx, kind: v.kind, place: v.place }, source: 'nhi', createdAt: now });
  }
  for (const m of meds) {
    recs.push({ id: `nhim-${p8}-${m.date}-${hashStr(m.name)}`, profileId: pid, type: 'nhi-med', time: `${m.date}T09:00`,
      values: { name: m.name, code: m.code, place: m.place }, source: 'nhi', createdAt: now });
  }
  upsertMany('entries', recs);
  return { added, updated, visits: visits.length, meds: meds.length };
}

/** 門診報告用：最近 days 天從健康存摺匯入的就醫與用藥（用藥依藥名合併） */
function healthBankHistory(pid, days = 90) {
  const from = addDays(dateKey(new Date()), -(days - 1));
  const own = live('entries').filter((e) => e.profileId === pid && e.time.slice(0, 10) >= from);
  const visits = own.filter((e) => e.type === 'nhi-visit').sort((a, b) => b.time.localeCompare(a.time));
  const byName = new Map();
  for (const e of own.filter((x) => x.type === 'nhi-med')) {
    const m = byName.get(e.values.name) || { name: e.values.name, last: '', n: 0, places: new Set() };
    m.n++;
    if (e.time.slice(0, 10) > m.last) m.last = e.time.slice(0, 10);
    if (e.values.place) m.places.add(e.values.place);
    byName.set(e.values.name, m);
  }
  return { visits, meds: [...byName.values()].sort((a, b) => b.last.localeCompare(a.last)) };
}

/* ---------- 畫面 ---------- */
let nhiPending = null;

/** 「檔案格式摘要」區塊：讀不到或結果不對時，可以傳給開發者 */
function nhiShapeHTML() {
  return `<details class="howto"><summary>結果不對？傳檔案格式給開發者</summary>
    <p class="muted small">只會傳欄位名稱與值的種類（例如「日期」「數字」「中文 1–5 字」），<strong>不含任何姓名、身分證號或健康數值</strong>。可以先展開確認內容。</p>
    <pre class="fb-preview" id="nhi-shape"></pre>
    <div class="form-actions"><button type="button" class="btn" id="btn-nhi-shape">傳給開發者</button></div></details>`;
}
function bindNhiShape(root) {
  const text = healthBankShape(root);
  $('#nhi-shape').textContent = text;
  $('#btn-nhi-shape').addEventListener('click', async () => {
    const r = await Line.shareText(`${text}\n\nApp 版本：${self.APP_VERSION}`).catch(() => 'cancelled');
    if (r === 'copied') toast('已複製格式摘要，可以貼到 LINE 或 Email 傳給開發者');
  });
}

async function onHealthBankFile(file) {
  if (!file) return;
  try {
    const parsed = parseHealthBank(await file.text());
    if (!parsed.count && !parsed.visits.length && !parsed.meds.length) {
      return openSheet('健康存摺', '沒有找到檢驗、就醫或用藥紀錄', `
        <p>這個檔案裡沒有可以辨認的紀錄。請確認是從健康存摺「下載服務」下載的 <strong>JSON</strong> 或 <strong>XML</strong> 醫療類資料，並且有勾選「檢驗（查）結果」「成人預防保健」或「就醫、用藥」資料。</p>
        ${nhiShapeHTML()}`, () => bindNhiShape(parsed.root));
    }
    nhiPending = parsed;
    const p = currentProfile();
    const title = [parsed.reports.length && `${parsed.reports.length} 份檢驗`, parsed.visits.length && `${parsed.visits.length} 次就醫`, parsed.meds.length && `${parsed.meds.length} 筆用藥`].filter(Boolean).join('、');
    openSheet('健康存摺', `找到 ${title}`, `
      <p>將匯入到「${escapeHTML(p.name)}」。同一天的檢驗結果合併成一份報告；重複匯入只會更新，不會重複。</p>
      ${parsed.reports.length ? `<h4>檢驗（${parsed.count} 個數值）</h4><ul class="nhi-list">${parsed.reports.slice(0, 30).map((r) => `
        <li><strong>${fmtDay(r.date)}</strong>${r.place ? `　<span class="muted small">${escapeHTML(r.place)}</span>` : ''}
        <div class="small muted">${Object.keys(r.values).slice(0, 6).map((k) => escapeHTML(LAB_ITEMS[k].name)).join('、')}${Object.keys(r.values).length > 6 ? ` 等 ${Object.keys(r.values).length} 項` : ''}</div></li>`).join('')}
      </ul>${parsed.reports.length > 30 ? `<p class="muted small">另有 ${parsed.reports.length - 30} 份較早的報告也會一起匯入。</p>` : ''}` : ''}
      ${parsed.visits.length ? `<h4>就醫（${parsed.visits.length} 次）</h4><ul class="nhi-list">${parsed.visits.slice(0, 5).map((v) => `
        <li><strong>${fmtDay(v.date)}</strong>　<span class="muted small">${escapeHTML(v.place)}</span><div class="small muted">${escapeHTML(v.code)} ${escapeHTML(v.dx)}</div></li>`).join('')}</ul>` : ''}
      ${parsed.meds.length ? `<h4>用藥（${parsed.meds.length} 筆）</h4><ul class="nhi-list">${parsed.meds.slice(0, 5).map((m) => `
        <li><strong>${fmtDay(m.date)}</strong>　${escapeHTML(m.name)}<div class="small muted">${escapeHTML(m.place)}</div></li>`).join('')}</ul>` : ''}
      ${parsed.unknown ? `<p class="muted small">有 ${parsed.unknown} 筆數值的項目不在 App 的檢驗目錄裡，沒有匯入。</p>` : ''}
      <p class="muted small">就醫與用藥的辨認還在測試中，請對照健康存摺確認。就醫與用藥紀錄會列在「門診報告」，方便讓醫師知道其他院所開的藥。健康存摺的資料不是完整的就醫紀錄，也不是即時資料。</p>
      <div class="form-actions"><button type="button" class="btn primary" id="btn-nhi-import">全部匯入</button></div>
      ${nhiShapeHTML()}`, () => {
      bindNhiShape(parsed.root);
      $('#btn-nhi-import').addEventListener('click', () => {
        AutoBackup.take('before-import');
        const r = importHealthBank(nhiPending);
        nhiPending = null;
        $('#info-sheet').close();
        toast(`已匯入健康存摺：${[(r.added || r.updated) && `檢驗新增 ${r.added} 份、更新 ${r.updated} 份`, r.visits && `就醫 ${r.visits} 次`, r.meds && `用藥 ${r.meds} 筆`].filter(Boolean).join('，')}`);
        renderView();
      });
    });
  } catch (e) {
    toast(e.message || '無法讀取這個檔案');
  }
}
