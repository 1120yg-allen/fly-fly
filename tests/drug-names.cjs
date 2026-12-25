'use strict';
/*
 * 產生藥名建議清單 health-tracker/drug-names.json
 * 來源：衛生福利部食品藥物管理署「未註銷藥品許可證資料集」（政府資料開放授權條款第 1 版）
 *   node drug-names.cjs            下載最新資料（data.fda.gov.tw）後產生
 *   node drug-names.cjs 37_3.zip   用已下載的 JSON 壓縮檔產生
 * 只保留「製劑」且尚未過期的許可證；每個中文品名一筆：[中文品名, 英文品名, 主成分, 劑型]。
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const URL = 'https://data.fda.gov.tw/opendata/exportDataList.do?method=ExportData&InfoId=37&logType=3';
const OUT = path.resolve(__dirname, '..', 'health-tracker', 'drug-names.json');

/** 讀 zip 裡的第一個檔案（只支援 deflate／不壓縮，夠用了） */
function unzipFirst(buf) {
  const sig = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (sig < 0) throw new Error('不是 zip 檔');
  const method = buf.readUInt16LE(sig + 8);
  let size = buf.readUInt32LE(sig + 18);
  const nameLen = buf.readUInt16LE(sig + 26), extraLen = buf.readUInt16LE(sig + 28);
  const start = sig + 30 + nameLen + extraLen;
  if (!size) { // 大小寫在中央目錄（data descriptor）
    const cd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    size = buf.readUInt32LE(cd + 20);
  }
  const data = buf.subarray(start, start + size);
  return method === 8 ? zlib.inflateRawSync(data) : data;
}

const clean = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

(async () => {
  const src = process.argv[2];
  const zip = src ? fs.readFileSync(src) : Buffer.from(await (await fetch(URL)).arrayBuffer());
  const rows = JSON.parse(unzipFirst(zip).toString('utf8').replace(/^\uFEFF/, ''));
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '/');
  const seen = new Map();
  let total = 0;
  for (const r of rows) {
    const o = Array.isArray(r) ? Object.assign({}, ...r) : r;
    total++;
    if (o['註銷狀態'] || !/製\s*劑/.test(o['許可證種類'] || '')) continue;
    if (o['有效日期'] && o['有效日期'] < today) continue;
    const zh = clean(o['中文品名']);
    if (!zh || seen.has(zh)) continue;
    const ing = clean(o['主成分略述']).replace(/\s*\(\s*EQ TO[^)]*\)/gi, '').split(/\s*;;\s*/).filter(Boolean).join('、');
    seen.set(zh, [zh, clean(o['英文品名']), ing.length > 50 ? `${ing.slice(0, 48)}…` : ing, clean(o['劑型'])]);
  }
  const items = [...seen.values()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant'));
  const out = {
    source: '衛生福利部食品藥物管理署「未註銷藥品許可證資料集」（政府資料開放授權條款第 1 版）',
    date: new Date().toISOString().slice(0, 10),
    items,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  const gz = zlib.gzipSync(JSON.stringify(out)).length;
  console.log(`共 ${total} 張許可證，保留 ${items.length} 個藥名 → ${path.relative(process.cwd(), OUT)}（${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB，gzip 約 ${(gz / 1e3).toFixed(0)} KB）`);
})().catch((e) => { console.error(e); process.exit(1); });
