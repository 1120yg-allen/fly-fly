'use strict';

/* ---------- AI 摘要（選用）----------
 * 用使用者自己的 Claude API 金鑰，把門診報告整理成回診前的重點。
 * - 金鑰只存在這台裝置（local.ai），不會同步，也不會放進備份檔
 * - 只傳送整理後的數值（年齡、性別、平均值、用藥、異常檢驗項目），不傳姓名；送出前先讓使用者看到內容
 * - SDK：官方 @anthropic-ai/sdk 打包成單一檔（vendor/），按下按鈕時才載入
 */
const AI_MODEL = 'claude-opus-5-5';
const AI_SDK_URL = './vendor/anthropic-sdk-1.18.0.min.js';
const AI_KEY_RE = /^sk-ant-[\w-]{20,}$/;

const AI_SYSTEM = `你是協助整理個人健康紀錄的助理，讀者是準備回診的一般民眾或家屬，很多是長輩。
請根據使用者提供的紀錄摘要，用繁體中文（台灣用語）寫一份回診前的重點整理：

## 重點
3 到 5 點，說明各項數值的整體狀況與變化，引用具體數字。

## 可以問醫師的問題
3 點，具體且和這些數值有關。

如果有需要盡快就醫的數值（例如血壓 ≥ 180/120 mmHg、血糖 < 70 或 ≥ 300 mg/dL），請在最前面先提醒盡快就醫。

限制：
- 不要診斷疾病，不要建議增加、減少或停用任何藥物。
- 不要推測摘要裡沒有的資料；資料太少時直接說明。
- 居家血壓以 130/80 mmHg 為界（2022 台灣高血壓指引）。
- 句子簡短，總長度 300 字以內。只用「## 」標題與「- 」條列，不要用表格。`;

const aiSettings = () => ({ on: false, key: '', ...(local.ai || {}) });
const aiReady = () => aiSettings().on && AI_KEY_RE.test(aiSettings().key);

let aiSdk = null;
const loadAiSdk = () => (aiSdk ||= import(AI_SDK_URL).then((m) => m.default).catch((e) => { aiSdk = null; throw e; }));

/** 要傳給 AI 的內容（純文字，不含姓名）；畫面上的預覽與實際送出的是同一份 */
function visitSummaryText(p, days) {
  const s = visitStats(p, days);
  const age = p.birthYear ? new Date().getFullYear() - p.birthYear : null;
  const lines = [`期間：近 ${days} 天（${s.from} 至 ${s.to}）`];
  const who = [{ M: '男性', F: '女性' }[p.sex], age && `${age} 歲`, p.height && `身高 ${p.height} cm`].filter(Boolean).join('，');
  if (who) lines.push(`基本資料：${who}`);
  if (s.bp) {
    const b = s.bp;
    lines.push(`血壓：平均 ${b.all.sys}/${b.all.dia} mmHg（${b.all.n} 筆）${b.am ? `；早上平均 ${b.am.sys}/${b.am.dia}` : ''}${b.pm ? `；晚上平均 ${b.pm.sys}/${b.pm.dia}` : ''}；≥ 130/80 有 ${b.high} 次；最高 ${b.max.values.sys}/${b.max.values.dia}`);
  }
  if (s.b722) lines.push(`722 居家量血壓（${s.b722.start} 起 7 天，${s.b722.result.n} 筆）：平均 ${s.b722.result.sys}/${s.b722.result.dia} mmHg`);
  for (const g of s.glucose || []) lines.push(`血糖（${g.label}）：平均 ${g.avg} mg/dL（${g.n} 筆，${g.high} 筆超出正常範圍）`);
  if (s.weight) {
    const { first, last, bmi } = s.weight;
    lines.push(`體重：${first.values.weight} → ${last.values.weight} kg${bmi ? `，BMI ${bmi.toFixed(1)}` : ''}`);
  }
  if (s.heart) lines.push(`心率：平均 ${s.heart} bpm`);
  if (s.sleep) lines.push(`睡眠：平均 ${s.sleep.toFixed(1)} 小時`);
  if (s.exerciseWeek != null) lines.push(`運動：每週約 ${s.exerciseWeek} 分鐘`);
  if (s.steps) lines.push(`步數：每天平均 ${s.steps} 步`);
  if (s.pain) lines.push(`疼痛：平均 ${s.pain.avg.toFixed(1)} 分，最高 ${s.pain.max} 分（0–10 分，${s.pain.n} 筆）`);

  const meds = live('meds').filter((m) => m.profileId === p.id && m.active !== false);
  if (meds.length) {
    lines.push('目前用藥：');
    for (const m of meds) {
      if (m.prn) {
        lines.push(`- ${m.name}${m.dose ? ` ${m.dose}` : ''}，需要時服用，近 ${Math.min(days, 30)} 天用了 ${prnCount(m, addDays(dateKey(new Date()), -(Math.min(days, 30) - 1)))} 次`);
        continue;
      }
      const { due, taken } = adherence(m, Math.min(days, 30));
      lines.push(`- ${m.name}${m.dose ? ` ${m.dose}` : ''}，${m.days.length === 7 ? '每天' : `每週 ${m.days.length} 天`} ${m.times.join('、')}${due ? `，近期服藥率 ${Math.round((taken / due) * 100)}%` : ''}`);
    }
  }
  const report = live('entries').filter((e) => e.profileId === p.id && e.type === 'lab').sort((a, b) => b.time.localeCompare(a.time))[0];
  if (report) {
    const flagged = Object.entries(report.values).filter(([k, v]) => LAB_ITEMS[k] && evalLab(LAB_ITEMS[k], v, p.sex)?.level === 'warn');
    lines.push(`最近一次檢驗（${report.time.slice(0, 10)}）：${flagged.length
      ? '超出參考範圍的項目 ' + flagged.map(([k, v]) => `${LAB_ITEMS[k].code} ${LAB_ITEMS[k].name} ${v}${LAB_ITEMS[k].unit ? ' ' + LAB_ITEMS[k].unit : ''}（${evalLab(LAB_ITEMS[k], v, p.sex).text}）`).join('、')
      : '記錄的項目都在參考範圍內'}`);
  }
  if (activeExercises(p.id).length) {
    const today = dateKey(new Date());
    const adh = rehabAdherence(p.id, addDays(today, -Math.min(days, 28)), addDays(today, -1));
    lines.push(`復健：居家運動 ${activeExercises(p.id).length} 項${adh.rate != null ? `，完成率 ${Math.round(adh.rate * 100)}%` : ''}`);
  }
  if (p.visitNotes) lines.push(`使用者想問醫師的問題：${p.visitNotes}`);
  return lines.join('\n');
}

/** 把 AI 回覆（## 標題、- 條列、**粗體**）轉成安全的 HTML */
function aiTextHTML(text) {
  const out = [];
  let list = false;
  for (const raw of text.split('\n')) {
    const line = escapeHTML(raw.trim()).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (/^[-•]\s+/.test(raw.trim())) {
      if (!list) { out.push('<ul>'); list = true; }
      out.push(`<li>${line.replace(/^[-•]\s+/, '')}</li>`);
      continue;
    }
    if (list) { out.push('</ul>'); list = false; }
    if (/^#{1,4}\s+/.test(raw.trim())) out.push(`<h4>${line.replace(/^#{1,4}\s+/, '')}</h4>`);
    else if (line) out.push(`<p>${line}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}

/** 錯誤訊息（依 SDK 的錯誤類別與 API 錯誤類型分辨，不比對訊息文字） */
function aiErrorText(e, Anthropic) {
  if (Anthropic && e instanceof Anthropic.AuthenticationError) return 'API 金鑰無效，請到「設定 → AI 摘要」重新輸入。';
  if (Anthropic && e instanceof Anthropic.PermissionDeniedError) return '這把金鑰沒有使用權限，請到 Claude Console 確認。';
  if (Anthropic && e instanceof Anthropic.RateLimitError) return '使用量暫時達到上限，請稍後再試。';
  if (Anthropic && e instanceof Anthropic.APIConnectionError) return '無法連線到 AI 服務，請確認網路後再試。';
  if (Anthropic && e instanceof Anthropic.APIError) {
    if (e.status === 402 || e.type === 'billing_error') return 'Claude 帳戶的額度不足，請到 Claude Console 儲值。';
    if (e.type === 'overloaded_error' || e.status === 529) return 'AI 服務目前忙碌，請稍後再試。';
    return `AI 服務發生錯誤（${e.status || e.type || '未知'}），請稍後再試。`;
  }
  return e?.message === 'refusal' ? 'AI 無法處理這次的內容。' : '無法產生摘要，請稍後再試。';
}

let aiRunning = false;

/** 串流產生摘要；onText 收到目前為止的全文 */
async function runAiSummary(payload, onText) {
  const Anthropic = await loadAiSdk();
  const client = new Anthropic({ apiKey: aiSettings().key, dangerouslyAllowBrowser: true, maxRetries: 1 });
  let text = '';
  try {
    const stream = client.beta.messages.stream({
      model: AI_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'medium' },
      // 安全分類器拒絕時，由 API 自動改用其他模型完成
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: AI_SYSTEM,
      messages: [{ role: 'user', content: `以下是我的健康紀錄摘要，請幫我整理回診前的重點：\n\n${payload}` }],
    });
    for await (const ev of stream) {
      if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
        text += ev.delta.text;
        onText(text);
      }
    }
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('refusal');
    return text.trim();
  } catch (e) {
    throw new Error(aiErrorText(e, Anthropic));
  }
}

/* ---------- 門診報告頁的 AI 摘要區塊 ---------- */
function renderVisitAi() {
  const box = $('#v-ai');
  const p = currentProfile();
  if (!aiReady()) {
    box.innerHTML = `<p class="small">✨ <strong>AI 摘要</strong>：用 Claude 把這份報告整理成回診重點和可以問醫師的問題。需要你自己的 Claude API 金鑰。</p>
      <div class="form-actions"><button type="button" class="btn" id="btn-ai-setup">到設定開啟</button></div>`;
    $('#btn-ai-setup').addEventListener('click', () => { showView('settings'); $('#ai-section').scrollIntoView({ block: 'start' }); });
    return;
  }
  const last = local.aiLast?.[p.id];
  box.innerHTML = `
    <div class="ai-head"><strong>✨ AI 摘要</strong>
      <button type="button" class="btn small-btn primary no-print" id="btn-ai-run" ${aiRunning ? 'disabled' : ''}>${last ? '重新產生' : '產生摘要'}</button></div>
    <div id="v-ai-out" class="ai-out">${last ? aiTextHTML(last.text) : '<p class="muted small">按「產生摘要」，看過要傳送的內容後再送出。</p>'}</div>
    ${last ? `<p class="muted small">${fmtDate(last.at)} ${fmtTime(new Date(last.at))} 產生（近 ${last.days} 天）· AI 產生的內容可能有誤，請以醫師判斷為準。</p>` : ''}`;
  $('#btn-ai-run').addEventListener('click', confirmAiSummary);
}

function confirmAiSummary() {
  const p = currentProfile();
  const days = Number($('#v-range').value) || 30;
  const payload = visitSummaryText(p, days);
  openSheet('AI 摘要', '確認要傳送的內容', `
    <p class="small">以下內容會傳送給 Anthropic 的 Claude 產生摘要，<strong>不包含姓名</strong>。費用會記在你的 Claude API 帳戶。</p>
    <pre class="ai-preview">${escapeHTML(payload)}</pre>
    <div class="form-actions">
      <button type="button" class="btn ghost" id="btn-ai-cancel">取消</button>
      <button type="button" class="btn primary" id="btn-ai-send">傳送並產生摘要</button>
    </div>`, () => {
    $('#btn-ai-cancel').addEventListener('click', () => $('#info-sheet').close());
    $('#btn-ai-send').addEventListener('click', async () => {
      $('#info-sheet').close();
      aiRunning = true;
      renderVisitAi();
      const out = $('#v-ai-out');
      out.innerHTML = '<p class="muted small">產生中…</p>';
      try {
        const text = await runAiSummary(payload, (t) => { if ($('#v-ai-out')) $('#v-ai-out').innerHTML = aiTextHTML(t); });
        local.aiLast = { ...(local.aiLast || {}), [p.id]: { text, at: Date.now(), days } };
        persistLocal();
      } catch (e) {
        toast(e.message);
      } finally {
        aiRunning = false;
        if (currentView === 'visit') renderVisitAi();
      }
    });
  });
}

/* ---------- 設定 ---------- */
function renderAiSettings() {
  const st = aiSettings();
  $('#st-ai-on').checked = st.on;
  $('#ai-key-wrap').classList.toggle('hidden', !st.on);
  $('#st-ai-status').textContent = !st.on ? '' : AI_KEY_RE.test(st.key) ? `已設定金鑰（…${st.key.slice(-4)}）` : '尚未設定金鑰';
}

function bindAi() {
  $('#st-ai-on').addEventListener('change', (e) => {
    local.ai = { ...aiSettings(), on: e.target.checked };
    persistLocal();
    renderAiSettings();
  });
  $('#btn-ai-key-save').addEventListener('click', () => {
    const key = $('#st-ai-key').value.trim();
    if (!AI_KEY_RE.test(key)) return toast('金鑰格式不正確，應以 sk-ant- 開頭');
    local.ai = { ...aiSettings(), key };
    persistLocal();
    $('#st-ai-key').value = '';
    renderAiSettings();
    toast('已儲存 API 金鑰（只存在這台裝置）');
  });
  $('#btn-ai-key-clear').addEventListener('click', () => {
    local.ai = { ...aiSettings(), key: '' };
    local.aiLast = {};
    persistLocal();
    renderAiSettings();
    toast('已刪除 API 金鑰與 AI 摘要');
  });
}
