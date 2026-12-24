'use strict';

/* ---------- 匯入健保署「健康存摺」下載檔（JSON／XML） ----------
 * 健康存摺網站 →「下載服務」→ JSON 或 XML 下載，可以取得自己的檢驗（查）結果與成人預防保健資料。
 * 健保署的欄位代號可能改版，所以這裡不依賴欄位名稱，而是看「值」：
 *   - 每一筆紀錄（只含文字或數字的物件）裡，找出日期（民國或西元）、檢驗項目名稱（用拍照辨識的別名表比對）、
 *     名稱之後的第一個數值或陰性／陽性，以及醫事機構名稱
 *   - 紀錄本身沒有日期時，沿用上一層（例如一次就醫裡的多筆檢驗）
 *   - 欄位名稱本身就是檢驗項目時（例如 {"總膽固醇": "212"}）也能讀取
 * 同一天的結果合併成一份檢驗報告；重複匯入只會更新，不會重複。整個過程都在手機上進行，檔案不會上傳。
 */

/** 民國或西元日期 → 'YYYY-MM-DD'；不是合理的日期時回傳 null */
function nhiDate(v) {
  const s = String(v ?? '').trim();
  let y, m, d;
  let r = /^(\d{3})(\d{2})(\d{2})$/.exec(s) || /^(\d{2,3})[/.-](\d{1,2})[/.-](\d{1,2})(?:\s|$)/.exec(s);
  if (r) { [y, m, d] = [Number(r[1]) + 1911, Number(r[2]), Number(r[3])]; }
  else if ((r = /^((?:19|20)\d{2})[/.-]?(\d{1,2})[/.-]?(\d{1,2})(?:[\sT]|$)/.exec(s))) { [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])]; }
  else return null;
  if (y < 1950 || m < 1 || m > 12 || d < 1 || d > 31) return null;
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
  let unknown = 0;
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
        // 有「名稱 → 數值」的樣子、但名稱不在檢驗目錄裡
        if (!item) {
          const kinds = leaves.map(([, v]) => String(v ?? '')).map((s) => (nhiDate(s) || NHI_RANGE.test(s) || !s ? '' : NHI_NUM.test(s) ? 'n' : NHI_PLACE.test(s) ? '' : 't'));
          if (/t.*n/.test(kinds.join(''))) unknown++;
        }
      }
    }
    for (const [, v] of entries) if (v && typeof v === 'object') walk(v, down, depth + 1);
  };
  walk(root, { date: null, place: '' });

  const reports = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  return { reports, count: reports.reduce((n, r) => n + Object.keys(r.values).length, 0), unknown };
}

/** 寫入目前成員：每天一份檢驗報告（id 固定，重複匯入只更新），回傳 { added, updated } */
function importHealthBank(reports, pid = local.currentProfileId) {
  let added = 0, updated = 0;
  const recs = reports.map((r) => {
    const id = `nhi-${pid.slice(-8)}-${r.date}`;
    const old = getById('entries', id);
    if (old) updated++; else added++;
    return {
      ...(old || { createdAt: new Date().toISOString() }), id, profileId: pid, type: 'lab', time: `${r.date}T08:00`,
      values: { ...(old?.values || {}), ...r.values }, note: `健康存摺${r.place ? `：${r.place}` : ''}`, source: 'nhi',
    };
  });
  upsertMany('entries', recs);
  return { added, updated };
}

/* ---------- 畫面 ---------- */
let nhiPending = null;

async function onHealthBankFile(file) {
  if (!file) return;
  try {
    const parsed = parseHealthBank(await file.text());
    if (!parsed.count) {
      return openSheet('健康存摺', '沒有找到檢驗結果', `
        <p>這個檔案裡沒有可以辨認的檢驗（查）結果。請確認是從健康存摺「下載服務」下載的 <strong>JSON</strong> 或 <strong>XML</strong> 醫療類資料，並且有勾選「檢驗（查）結果」或「成人預防保健」。</p>
        <p class="muted small">就醫、用藥、手術等紀錄目前還不會匯入。</p>`);
    }
    nhiPending = parsed;
    const p = currentProfile();
    openSheet('健康存摺', `找到 ${parsed.reports.length} 份檢驗、${parsed.count} 個數值`, `
      <p>將匯入到「${escapeHTML(p.name)}」的檢驗報告，同一天的結果合併成一份。重複匯入只會更新，不會重複。</p>
      <ul class="nhi-list">${parsed.reports.slice(0, 30).map((r) => `
        <li><strong>${fmtDay(r.date)}</strong>${r.place ? `　<span class="muted small">${escapeHTML(r.place)}</span>` : ''}
        <div class="small muted">${Object.keys(r.values).slice(0, 6).map((k) => escapeHTML(LAB_ITEMS[k].name)).join('、')}${Object.keys(r.values).length > 6 ? ` 等 ${Object.keys(r.values).length} 項` : ''}</div></li>`).join('')}
      </ul>
      ${parsed.reports.length > 30 ? `<p class="muted small">另有 ${parsed.reports.length - 30} 份較早的報告也會一起匯入。</p>` : ''}
      ${parsed.unknown ? `<p class="muted small">有 ${parsed.unknown} 筆數值的項目不在 App 的檢驗目錄裡，沒有匯入。</p>` : ''}
      <p class="muted small">健康存摺的資料不是完整的就醫紀錄，也不是即時資料；就醫、用藥、手術等紀錄目前還不會匯入。</p>
      <div class="form-actions"><button type="button" class="btn primary" id="btn-nhi-import">匯入 ${parsed.count} 個數值</button></div>`, () => {
      $('#btn-nhi-import').addEventListener('click', () => {
        AutoBackup.take('before-import');
        const r = importHealthBank(nhiPending.reports);
        nhiPending = null;
        $('#info-sheet').close();
        toast(`已匯入健康存摺：新增 ${r.added} 份、更新 ${r.updated} 份檢驗報告`);
        renderView();
      });
    });
  } catch (e) {
    toast(e.message || '無法讀取這個檔案');
  }
}
