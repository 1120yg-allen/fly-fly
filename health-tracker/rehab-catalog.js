'use strict';

/* ---------- 物理治療／復健：項目與檢查清單 ----------
 * 評估項目只放「總分或數值」，不收錄有版權的量表題目；量表題目請向治療師索取。
 * 紅旗與黃旗是幫助患者「注意並說出來」的清單，不是診斷工具。
 */

const REHAB_SOURCES = {
  ifompt: { name: 'IFOMPT 2020：脊椎嚴重病變紅旗國際框架（Finucane LM et al., JOSPT 2020;50(7):350-372）', url: 'https://www.jospt.org/doi/10.2519/jospt.2020.9971' },
  ifomptNeck: { name: 'IFOMPT 頸部框架：治療前評估頸部血管病變的國際框架（Rushton A et al., JOSPT 2023）', url: 'https://www.ifompt.org/' },
  nice: { name: 'NICE NG59：16 歲以上下背痛與坐骨神經痛（2016，2020 更新）', url: 'https://www.nice.org.uk/guidance/ng59' },
  yellow: { name: 'Nicholas MK et al. 下背痛的心理社會風險因子（黃旗）再評估。Phys Ther 2011;91(5):737-753', url: 'https://doi.org/10.2522/ptj.20100224' },
  acc: { name: 'Kendall NAS, Linton SJ, Main CJ. 急性下背痛心理社會黃旗評估指引（紐西蘭 ACC，1997）', url: 'https://www.acc.co.nz/' },
  steadi: { name: '美國 CDC STEADI 跌倒風險評估（計時起走、30 秒坐站、四階段平衡測試）', url: 'https://www.cdc.gov/steadi/' },
  awgs: { name: '亞洲肌少症工作小組 AWGS 2019（Chen LK et al., JAMDA 2020;21(3):300-307）', url: 'https://doi.org/10.1016/j.jamda.2019.12.012' },
  aaos: { name: 'AAOS《The Clinical Measurement of Joint Motion》（1994）關節活動度參考值', url: 'https://www.aaos.org/' },
  stroke: { name: '中風警訊 FAST：臉歪、手無力、說話不清，記下時間並立即撥打 119' },
  mohw1925: { name: '衛生福利部 1925 安心專線（24 小時免付費）', url: 'https://www.mohw.gov.tw/' },
};

/* 疼痛部位與情境 */
const PAIN_REGIONS = ['頭', '頸', '肩', '上背', '下背', '肘', '腕／手', '髖', '臀', '大腿', '膝', '小腿', '踝／足', '其他'];
const PAIN_SIDES = ['左', '右', '兩側'];
const PAIN_CONTEXT = [['rest', '休息時'], ['move', '活動時'], ['exercise', '運動後'], ['night', '夜間'], ['morning', '起床時']];

/* 常見居家運動名稱（只當輸入建議，動作內容以治療師指導為準） */
const EXERCISE_SUGGESTIONS = [
  '橋式', '蚌殼式', '直膝抬腿', '股四頭肌等長收縮', '坐姿伸膝', '靠牆深蹲', '踮腳尖', '踝幫浦', '單腳站立',
  '貓牛式', '鳥狗式', '骨盆傾斜', '膝碰胸伸展', '腿後肌伸展', '小腿伸展', '髖屈肌伸展',
  '下巴後縮', '肩胛後收', '鐘擺運動', '爬牆運動', '毛巾伸展', '彈力帶外旋', '彈力帶划船', '握力球',
];

const SESSION_KINDS = [['clinic', '門診治療'], ['home', '居家治療'], ['tele', '遠距追蹤']];
const SESSION_ITEMS = ['運動治療', '徒手治療', '熱敷', '冷敷', '電療', '超音波', '牽引', '雷射', '貼紮', '衛教', '其他'];

/* ---------- 評估項目 ----------
 * dir：up = 數值越高越好；down = 越低越好
 * side：需要記錄左右；label：需要另外填寫名稱（肌群、活動、項目）
 */
function romTest(joint, motion, key, ref) {
  return { key: `rom.${key}`, group: `關節活動度：${joint}`, name: `${joint}${motion}`, unit: '°', min: -90, max: 200, step: 1, side: true, dir: 'up',
    ref: ref == null ? '' : `一般參考 0–${ref}°（AAOS），會隨年齡與個人差異不同`, source: ref == null ? null : 'aaos' };
}

/** STEADI 30 秒坐站：低於同年齡平均的切點（男, 女） */
const CHAIR30_BELOW = [[60, 14, 12], [65, 12, 11], [70, 12, 10], [75, 11, 10], [80, 10, 9], [85, 8, 8], [90, 7, 4]];

const REHAB_TESTS = [
  romTest('頸部', '前彎', 'neck.flex'), romTest('頸部', '後仰', 'neck.ext'), romTest('頸部', '旋轉', 'neck.rot'), romTest('頸部', '側彎', 'neck.lat'),
  romTest('肩', '屈曲（往前舉）', 'sh.flex', 180), romTest('肩', '伸展（往後）', 'sh.ext', 60), romTest('肩', '外展（側舉）', 'sh.abd', 180),
  romTest('肩', '內旋', 'sh.ir', 70), romTest('肩', '外旋', 'sh.er', 90),
  romTest('肘', '屈曲', 'el.flex', 150),
  romTest('腕', '屈曲', 'wr.flex', 80), romTest('腕', '伸展', 'wr.ext', 70),
  romTest('髖', '屈曲', 'hip.flex', 120), romTest('髖', '伸展', 'hip.ext', 30), romTest('髖', '外展', 'hip.abd', 45),
  romTest('髖', '內旋', 'hip.ir', 45), romTest('髖', '外旋', 'hip.er', 45),
  { ...romTest('膝', '屈曲（彎曲）', 'knee.flex', 135) },
  { ...romTest('膝', '伸直', 'knee.ext'), ref: '一般可伸直到 0°；伸不直時記為負值（例如 −10°）' },
  romTest('踝', '背屈（勾腳）', 'ank.df', 20), romTest('踝', '蹠屈（踩腳）', 'ank.pf', 50),

  { key: 'mmt', group: '肌力', name: '徒手肌力測試（MMT）', unit: '級', min: 0, max: 5, step: 0.5, side: true, label: 'muscle', dir: 'up',
    ref: '0 = 沒有收縮；3 = 可對抗重力完成動作；5 = 正常肌力' },
  { key: 'grip', group: '肌力', name: '握力', unit: 'kg', min: 0, max: 100, step: 0.1, side: true, dir: 'up', source: 'awgs',
    ref: 'AWGS 2019 肌少症切點：男性 < 28 kg、女性 < 18 kg（取較好的一手）',
    interp: (v, p) => (p.sex ? (v < (p.sex === 'M' ? 28 : 18) ? { level: 'warn', text: '握力偏低' } : { level: 'ok', text: '達標' }) : null) },

  { key: 'tug', group: '功能測試', name: '計時起走測試（TUG）', unit: '秒', min: 0, max: 120, step: 0.1, dir: 'down', source: 'steadi',
    ref: 'STEADI：≥ 12 秒表示跌倒風險較高',
    interp: (v) => (v >= 12 ? { level: 'warn', text: '跌倒風險較高' } : { level: 'ok', text: '< 12 秒' }) },
  { key: 'chair30', group: '功能測試', name: '30 秒坐站次數', unit: '次', min: 0, max: 60, step: 1, dir: 'up', source: 'steadi',
    ref: 'STEADI：依年齡與性別判斷是否低於平均（適用 60–94 歲）',
    interp: (v, p) => {
      const age = p.birthYear ? new Date().getFullYear() - p.birthYear : null;
      if (!p.sex || !age || age < 60 || age > 94) return null;
      const row = [...CHAIR30_BELOW].reverse().find(([a]) => age >= a);
      const cut = p.sex === 'M' ? row[1] : row[2];
      return v < cut ? { level: 'warn', text: `低於同齡平均（< ${cut}）` } : { level: 'ok', text: '達同齡平均' };
    } },
  { key: 'chair5', group: '功能測試', name: '5 次坐站時間', unit: '秒', min: 0, max: 120, step: 0.1, dir: 'down', source: 'awgs',
    ref: 'AWGS 2019：≥ 12 秒表示身體功能偏低',
    interp: (v) => (v >= 12 ? { level: 'warn', text: '身體功能偏低' } : { level: 'ok', text: '< 12 秒' }) },
  { key: 'gait', group: '功能測試', name: '步行速度', unit: 'm/s', min: 0, max: 3, step: 0.01, dir: 'up', source: 'awgs',
    ref: 'AWGS 2019（6 公尺步行）：< 1.0 m/s 表示身體功能偏低',
    interp: (v) => (v < 1 ? { level: 'warn', text: '步速偏慢' } : { level: 'ok', text: '≥ 1.0 m/s' }) },
  { key: 'tandem', group: '功能測試', name: '前後腳站立（一直線）', unit: '秒', min: 0, max: 120, step: 1, dir: 'up', source: 'steadi',
    ref: 'STEADI 四階段平衡測試：站不到 10 秒表示跌倒風險較高',
    interp: (v) => (v < 10 ? { level: 'warn', text: '跌倒風險較高' } : { level: 'ok', text: '≥ 10 秒' }) },
  { key: 'sls', group: '功能測試', name: '單腳站立', unit: '秒', min: 0, max: 300, step: 1, side: true, dir: 'up', ref: '' },
  { key: '6mwt', group: '功能測試', name: '6 分鐘步行距離', unit: '公尺', min: 0, max: 1500, step: 1, dir: 'up', ref: '' },
  { key: 'fft', group: '功能測試', name: '彎腰指尖到地距離', unit: 'cm', min: -40, max: 80, step: 1, dir: 'down', ref: '指尖碰到地面為 0；碰不到為正值' },

  { key: 'odi', group: '量表總分', name: 'ODI 下背失能指數', unit: '%', min: 0, max: 100, step: 1, dir: 'down', ref: '0–100%，越高代表日常生活受影響越多' },
  { key: 'ndi', group: '量表總分', name: 'NDI 頸部失能指數', unit: '%', min: 0, max: 100, step: 1, dir: 'down', ref: '0–100%，越高代表受影響越多（原始分數 ×2）' },
  { key: 'lefs', group: '量表總分', name: 'LEFS 下肢功能量表', unit: '分', min: 0, max: 80, step: 1, dir: 'up', ref: '0–80 分，越高代表功能越好' },
  { key: 'qdash', group: '量表總分', name: 'QuickDASH 上肢功能', unit: '分', min: 0, max: 100, step: 1, dir: 'down', ref: '0–100 分，越高代表受影響越多' },
  { key: 'spadi', group: '量表總分', name: 'SPADI 肩痛與失能指數', unit: '分', min: 0, max: 100, step: 1, dir: 'down', ref: '0–100 分，越高代表受影響越多' },
  { key: 'berg', group: '量表總分', name: 'Berg 平衡量表', unit: '分', min: 0, max: 56, step: 1, dir: 'up', ref: '0–56 分，越高代表平衡越好（由治療師施測）' },

  { key: 'psfs', group: '個人化功能', name: '想做到的活動（PSFS）', unit: '分', min: 0, max: 10, step: 1, label: 'activity', dir: 'up',
    ref: '寫下一件因為疼痛或受傷做不好的活動，0 = 完全做不到，10 = 和受傷前一樣' },
  { key: 'custom', group: '其他', name: '自訂項目', unit: '', min: -100000, max: 100000, step: 0.01, side: true, label: 'name', dir: 'up', ref: '' },
];
const REHAB_TEST = Object.fromEntries(REHAB_TESTS.map((t) => [t.key, t]));
const REHAB_LABEL_TEXT = { muscle: '肌群（例如：股四頭肌、肩外展肌）', activity: '活動（例如：上下樓梯、抱小孩）', name: '項目名稱' };

/* ---------- 紅旗：需要儘快就醫的警訊 ----------
 * tier：er = 立即撥打 119 或到急診；soon = 24 小時內就醫，不要等到下次復健；tell = 下次就診主動告訴治療師或醫師
 */
const RED_FLAG_TIERS = {
  er: { label: '請立即就醫', text: '請立刻撥打 119 或到急診，不要開車自行前往，也不要再做居家運動。', level: 'danger' },
  soon: { label: '請盡快就醫', text: '請在 24 小時內看醫師（家醫科、骨科或復健科），不要等到下次復健；就醫前先暫停會讓症狀加劇的運動。', level: 'warn' },
  tell: { label: '告訴治療師', text: '這些情況不一定危險，但下次就診時請主動告訴治療師或醫師。', level: 'info' },
};
const RED_FLAGS = [
  { key: 'saddle', tier: 'er', text: '肛門、會陰或大腿內側（騎腳踏車時碰到座墊的部位）麻木或感覺變差' },
  { key: 'bladder', tier: 'er', text: '新出現的解不出小便、大小便失禁，或排尿、排便的感覺改變' },
  { key: 'weakProg', tier: 'er', text: '手腳無力在幾小時到幾天內越來越嚴重，或走路越來越不穩' },
  { key: 'stroke', tier: 'er', text: '突然臉歪、一側手腳無力或麻木、說話不清楚，或突然劇烈頭痛' },
  { key: 'neckVasc', tier: 'er', text: '轉頭或抬頭時頭暈、看東西重疊、吞嚥或說話困難，或突然跌倒（頸部問題時特別注意）' },
  { key: 'chest', tier: 'er', text: '胸痛、胸悶、呼吸困難，或合併冒冷汗' },
  { key: 'calf', tier: 'soon', text: '單側小腿突然腫脹、發紅、發熱或壓痛（若同時呼吸喘，請立即撥 119）' },
  { key: 'trauma', tier: 'soon', text: '最近跌倒、車禍等外傷後，疼痛劇烈，或無法站立、無法承重' },
  { key: 'fever', tier: 'soon', text: '發燒或發冷，或疼痛的部位紅、腫、熱' },
  { key: 'cancer', tier: 'soon', text: '曾經罹患癌症，現在出現新的、找不到原因的疼痛' },
  { key: 'weight', tier: 'soon', text: '最近幾個月沒有刻意減重，體重卻明顯減輕' },
  { key: 'night', tier: 'soon', text: '疼痛持續且越來越嚴重，躺著休息、換姿勢都不會減輕，或夜裡痛到睡不著' },
  { key: 'osteo', tier: 'soon', text: '有骨質疏鬆或長期使用類固醇，輕微跌倒或用力後突然很痛' },
  { key: 'spread', tier: 'soon', text: '麻木、刺痛或無力的範圍越來越大，或兩側手腳都出現' },
  { key: 'immune', tier: 'tell', text: '免疫力較差（例如化療中、長期使用免疫抑制劑），或曾使用靜脈注射藥物' },
  { key: 'age', tier: 'tell', text: '50 歲以後第一次出現這種疼痛' },
  { key: 'unwell', tier: 'tell', text: '整體覺得很不舒服、很疲倦，和平常不一樣' },
  { key: 'exFlare', tier: 'tell', text: '做完居家運動後疼痛明顯加劇，而且超過 24 小時仍沒有緩解' },
];

/* ---------- 黃旗：可能讓疼痛拖久的心理社會因素 ----------
 * 不是標準化量表，用來幫助你和治療師討論；mood 項目若勾選，會另外提供心理支持資源。
 */
const YELLOW_FLAGS = [
  { key: 'harm', text: '我覺得會痛就代表身體正在受傷' },
  { key: 'fear', text: '我擔心活動或運動會讓傷更嚴重，所以盡量不動' },
  { key: 'catas', text: '我常常一直想著疼痛，覺得它很可怕、不會好' },
  { key: 'expect', text: '我覺得自己的狀況不太可能好起來' },
  { key: 'passive', text: '我主要靠休息、吃藥或按摩電療，很少自己運動' },
  { key: 'down', text: '最近兩週，常覺得心情低落、沮喪或沒有希望', mood: true },
  { key: 'anhedonia', text: '最近兩週，對做事情提不起興趣或樂趣', mood: true },
  { key: 'anxious', text: '最近常覺得緊張、焦慮或擔心' },
  { key: 'sleep', text: '疼痛讓我睡不好' },
  { key: 'work', text: '工作或家庭帶來壓力，或擔心無法回到原本的工作或活動' },
  { key: 'support', text: '身邊的人過度保護我，或我覺得沒有人支持我' },
];
const RED_FLAG = Object.fromEntries(RED_FLAGS.map((f) => [f.key, f]));
const YELLOW_FLAG = Object.fromEntries(YELLOW_FLAGS.map((f) => [f.key, f]));
