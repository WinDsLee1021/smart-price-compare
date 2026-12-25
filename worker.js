/**
 * PriceRadar 比價雷達 — Cloudflare Workers v5.1 雲端旗艦引擎
 * 功能：
 * 1. 5 大即時現貨平台抓價（PChome 24h、Yahoo購物中心、東森購物、誠品線上、家樂福線上）
 * 2. 首頁品質淨化（排除書籍、墨水碳粉、配件耗材與雜項，聚焦主流 3C／家電／日用品）
 * 3. 中英雙語品牌正規化、嚴格變體／世代／同單位規格防誤併與穩定 productKey 歸戶
 * 4. Cloudflare D1 真實每日歷史價格資料庫（90 天視窗、歷史新低標記、Cron 輪替巡檢）
 * 5. 標準 RFC 8292 VAPID + RFC 8291 aes128gcm Web Push（含白名單、頻率限制與安全測試）
 */

const UA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
};

const SITE_ORIGIN = "https://windslee1021.github.io";
const SITE_URL = "https://windslee1021.github.io/smart-price-compare/";
const SITE_ICON = "https://windslee1021.github.io/smart-price-compare/assets/icon-192.png";
const VAPID_SUBJECT = SITE_URL;

// 單一 isolate 記憶體頻率限制（搭配 D1 欄位做跨 isolate 保護）
const TEST_PUSH_RATE_MAP = new Map();
const RUN_CHECK_RATE_MAP = new Map();

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (origin === SITE_ORIGIN) return true;
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

function getCorsHeaders(request) {
  const origin = request ? request.headers.get("Origin") || "" : "";
  const allowOrigin = isAllowedOrigin(origin) ? origin : SITE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== "string" || !endpoint || endpoint.length > 1024) return false;
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return (
    h === "fcm.googleapis.com" ||
    h === "android.googleapis.com" ||
    h === "web.push.apple.com" ||
    h.endsWith(".push.apple.com") ||
    h === "updates.push.services.mozilla.com" ||
    h.endsWith(".notify.windows.com") ||
    h.endsWith(".webpush.microsoft.com")
  );
}

// 首頁與各分類官方即時排行來源（誠品改單一精準詞，避免空白 AND 導致 0 筆）
const CATEGORY_RANK_SOURCES = {
  "全部商品": {
    pchome_cates: ["DY", "DM", "DC", "DA"],
    yahoo_query: "",
    etmall_query: "除濕機",
    eslite_query: "吹風機",
    carrefour_query: "除濕機",
  },
  "手機平板": {
    pchome_cates: ["DYAJ", "DYAM"],
    yahoo_query: "手機",
    etmall_query: "手機",
    eslite_query: "iPhone",
    carrefour_query: "手機",
  },
  "3C 耳機": {
    pchome_cates: ["DYAQ"],
    yahoo_query: "藍牙耳機",
    etmall_query: "藍牙耳機",
    eslite_query: "藍牙耳機",
    carrefour_query: "藍牙耳機",
  },
  "電玩主機": {
    pchome_cates: ["DGBJ"],
    yahoo_query: "Switch",
    etmall_query: "Switch",
    eslite_query: "Switch",
    carrefour_query: "Switch",
  },
  "生活家電": {
    pchome_cates: ["DM", "DMAB"],
    yahoo_query: "除濕機",
    etmall_query: "除濕機",
    eslite_query: "除濕機",
    carrefour_query: "除濕機",
  },
  "廚房家電": {
    pchome_cates: ["DMAG"],
    yahoo_query: "氣炸鍋",
    etmall_query: "氣炸鍋",
    eslite_query: "氣炸鍋",
    carrefour_query: "氣炸鍋",
  },
  "電腦周邊": {
    pchome_cates: ["DCAN", "DC"],
    yahoo_query: "滑鼠",
    etmall_query: "鍵盤",
    eslite_query: "鍵盤",
    carrefour_query: "滑鼠",
  },
  "日用生活": {
    pchome_cates: ["DA", "DAAK"],
    yahoo_query: "衛生紙",
    etmall_query: "衛生紙",
    eslite_query: "保溫杯",
    carrefour_query: "衛生紙",
  },
};

// 純配件／耗材詞（無條件命中）
const STRICT_ACCESSORY_WORDS = [
  "保護套", "保護殼", "保護貼", "鋼化膜", "玻璃貼", "螢幕貼", "鏡頭貼", "鏡頭底座貼",
  "皮套", "防摔殼", "手機殼", "平板殼", "磁吸殼", "耳機殼", "耳機套", "矽膠套", "耳掛",
  "充電線", "傳輸線", "數據線", "耳塞套", "收納包", "收納盒", "替換濾網", "塵盒濾網",
  "氣炸鍋內鍋", "塵袋", "集塵袋", "邊刷", "滾刷", "主刷", "拖布", "抹布", "耗材", "配件組",
  "烘焙紙", "氣炸鍋紙", "墊紙", "防油紙", "內鍋墊", "矽膠墊", "支架", "口罩支架",
  "轉接頭", "遙控器", "空壓殼", "手把套", "類比套", "貼膜", "防窺片", "類紙膜",
  "觸控筆套", "防塵塞", "碳粉", "墨水", "色帶", "衛生紙架", "衛生紙盒", "衛生紙套",
  "面紙盒", "面紙套", "單耳", "遺失替換", "遺失補配", "充電倉", "除臭模組",
  "清潔劑", "小鼓架", "隱形眼鏡盒", "拉旗", "油頭電推剪", "廠家", "副廠",
];

// 需搭配語境判斷的配件詞（避免誤殺「附濾網清淨機」「不沾內鍋氣炸鍋」「附五款吹嘴吹風機」）
const CONTEXT_ACCESSORY_WORDS = ["濾網", "hepa", "活性碳", "內鍋", "風嘴", "吹嘴"];
const MAIN_DEVICE_WORDS = [
  "清淨機", "除濕機", "吸塵器", "掃地機器人", "掃拖機器人", "氣炸鍋", "電鍋", "電子鍋", "吹風機", "水波爐", "咖啡機",
];
const ACCESSORY_CONTEXT_HINT = /適用|替換|專用|副廠|單售|配件|耗材|加購|補充|原廠耗材|濾心|濾芯/;

const REFURB_WORDS = ["福利品", "展示品", "整新品", "二手", "拆封品", "NG品", "盒損", "CP認證", "翻新"];

// 首頁「全部商品」品質淨化額外排除詞（另直接涵蓋 isAccessoryTitle）
const HOMEPAGE_NOISE_WORDS = [
  "碳粉", "墨水", "色帶", "填充墨水", "食譜", "小說", "漫畫", "電子書", "雜誌", "教科書", "參考書",
  "防塵塞", "轉接頭", "天線", "螺絲", "萬用電表", "總機", "話機", "便盆", "護膝", "藥盒",
  "午餐肉", "口罩支架", "小鼓架", "隱形眼鏡盒", "拉旗", "油頭電推剪", "廠家", "搬家滑輪", "檢修蛇管", "電器架",
];

// 非品牌之開頭促銷方括號詞
const PROMO_BRACKET_WORDS = [
  "官方直營", "官方旗艦", "限時特賣", "限時下殺", "超值福利品", "福利品", "cp認證",
  "台灣公司貨", "公司貨", "現貨", "免運", "快速到貨", "24h", "特價", "熱銷", "限量",
  "搶購", "獨家", "新品", "預購", "滿額", "全館", "活動", "破盤", "下殺", "贈", "送",
  "買一送一", "超值組", "組合", "出清", "登記", "回饋", "直降", "狂殺", "挑戰最低",
];

// 中英雙語品牌正規化對照表
const BRAND_ALIASES = [
  { key: "apple", display: "Apple", patterns: ["apple", "蘋果", "iphone", "ipad", "airpods", "macbook"] },
  { key: "xiaomi", display: "小米 Xiaomi", patterns: ["xiaomi", "小米", "米家", "紅米", "redmi"] },
  { key: "hitachi", display: "日立 HITACHI", patterns: ["hitachi", "日立"] },
  { key: "panasonic", display: "國際牌 Panasonic", patterns: ["panasonic", "國際牌", "松下"] },
  { key: "philips", display: "飛利浦 Philips", patterns: ["philips", "飛利浦"] },
  { key: "dyson", display: "戴森 Dyson", patterns: ["dyson", "戴森"] },
  { key: "sony", display: "Sony 索尼", patterns: ["sony", "索尼", "playstation", "ps5"] },
  { key: "lg", display: "LG 樂金", patterns: ["lg", "樂金", "puricare"] },
  { key: "samsung", display: "三星 Samsung", patterns: ["samsung", "三星", "galaxy"] },
  { key: "sampo", display: "聲寶 SAMPO", patterns: ["sampo", "聲寶"] },
  { key: "heran", display: "禾聯 HERAN", patterns: ["heran", "禾聯"] },
  { key: "logitech", display: "羅技 Logitech", patterns: ["logitech", "羅技"] },
  { key: "nintendo", display: "任天堂 Nintendo", patterns: ["nintendo", "任天堂", "switch"] },
  { key: "tatung", display: "大同 TATUNG", patterns: ["tatung", "大同"] },
  { key: "zojirushi", display: "象印 ZOJIRUSHI", patterns: ["zojirushi", "象印"] },
  { key: "asus", display: "華碩 ASUS", patterns: ["asus", "華碩", "rog"] },
  { key: "acer", display: "宏碁 ACER", patterns: ["acer", "宏碁"] },
  { key: "msi", display: "微星 MSI", patterns: ["msi", "微星"] },
  { key: "kinyo", display: "KINYO", patterns: ["kinyo"] },
  { key: "teco", display: "東元 TECO", patterns: ["teco", "東元"] },
  { key: "kolin", display: "歌林 Kolin", patterns: ["kolin", "歌林"] },
  { key: "sharp", display: "夏普 SHARP", patterns: ["sharp", "夏普"] },
  { key: "whirlpool", display: "惠而浦 Whirlpool", patterns: ["whirlpool", "惠而浦"] },
  { key: "electrolux", display: "伊萊克斯", patterns: ["electrolux", "伊萊克斯"] },
  { key: "roborock", display: "石頭 Roborock", patterns: ["roborock", "石頭"] },
  { key: "dreame", display: "追覓 Dreame", patterns: ["dreame", "追覓"] },
  { key: "ecovacs", display: "科沃斯 ECOVACS", patterns: ["ecovacs", "科沃斯"] },
  { key: "garmin", display: "Garmin", patterns: ["garmin"] },
  { key: "bose", display: "Bose", patterns: ["bose"] },
  { key: "jbl", display: "JBL", patterns: ["jbl"] },
  { key: "anker", display: "Anker", patterns: ["anker"] },
  { key: "mayflower", display: "五月花", patterns: ["五月花", "mayflower"] },
  { key: "andante", display: "春風", patterns: ["春風"] },
  { key: "kleenex", display: "舒潔", patterns: ["舒潔", "kleenex"] },
  { key: "glolux", display: "Glolux", patterns: ["glolux"] },
  { key: "newbalance", display: "New Balance", patterns: ["new balance", "newbalance"] },
  { key: "nike", display: "Nike", patterns: ["nike"] },
];

const GENERIC_NON_SUBSTANTIVE = new Set([
  "ns", "switch", "ps5", "ps4", "xbox", "中文版", "中文", "日文版", "英文版", "遊戲", "遊戲片",
  "台灣", "公司貨", "台灣公司貨", "原廠", "保固", "直營", "官方", "旗艦", "現貨", "免運",
  "黑色", "白色", "灰色", "銀色", "藍色", "紅色", "粉色", "金色", "玫瑰金", "綠色", "紫色", "棕色",
  "pro", "max", "plus", "ultra", "mini", "air", "lite", "fe", "se", "slim", "oled",
  "福利品", "全新", "熱銷", "特價", "限量", "活動", "快速到貨", "24h", "5g", "4g",
  ...BRAND_ALIASES.map((b) => b.key),
  ...BRAND_ALIASES.flatMap((b) => b.patterns),
]);

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
    })
    .trim();
}

function toHalfwidthLower(str) {
  return String(str || "")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .toLowerCase();
}

function detectBrand(title, fallback = "") {
  const low = toHalfwidthLower(title || "");
  for (const b of BRAND_ALIASES) {
    if (b.patterns.some((p) => low.includes(p))) {
      return { key: b.key, display: b.display };
    }
  }

  // 優先嘗試從標題開頭非促銷詞之【品牌】擷取
  const bracketM = String(title || "").trim().match(/^【([^】]{1,22})】/);
  if (bracketM) {
    const raw = bracketM[1].trim();
    const rawLow = toHalfwidthLower(raw);
    const isPromo =
      PROMO_BRACKET_WORDS.some((w) => rawLow.includes(w)) ||
      /^\d+[折入包抽顆片組件]|買\d|滿\d/.test(rawLow);
    if (!isPromo && raw.length >= 2 && raw.length <= 20) {
      const key = rawLow.replace(/[\s\-_/／]+/g, "");
      if (key.length >= 2) return { key, display: raw };
    }
  }

  // 其次使用上游平台回傳之 brand 欄位（排除台灣經銷商／公司法人名，防誠品供應商名阻礙同款比價）
  const cleanFb = String(fallback || "").trim();
  const isCorpEntity = /(?:股份有限公司|有限公司|企業社|實業|商行|貿易行|貿易社|工作室)$/.test(cleanFb);
  if (cleanFb && !isCorpEntity && cleanFb.length >= 2 && cleanFb.length <= 20) {
    const fbLow = toHalfwidthLower(cleanFb);
    for (const b of BRAND_ALIASES) {
      if (b.patterns.some((p) => fbLow.includes(p))) {
        return { key: b.key, display: b.display };
      }
    }
    const isPromo = PROMO_BRACKET_WORDS.some((w) => fbLow.includes(w));
    if (!isPromo) {
      return { key: fbLow.replace(/[\s\-_/／]+/g, ""), display: cleanFb };
    }
  }

  return { key: "", display: "" };
}

function isAccessoryTitle(title, query = "") {
  const qLow = toHalfwidthLower(query || "");
  const tLow = toHalfwidthLower(title || "");
  if (
    STRICT_ACCESSORY_WORDS.some((w) => qLow.includes(w.toLowerCase())) ||
    CONTEXT_ACCESSORY_WORDS.some((w) => qLow.includes(w))
  ) {
    return false;
  }

  if (STRICT_ACCESSORY_WORDS.some((w) => tLow.includes(w.toLowerCase()))) return true;

  if (CONTEXT_ACCESSORY_WORDS.some((w) => tLow.includes(w))) {
    const hasMainDevice = MAIN_DEVICE_WORDS.some((m) => tLow.includes(m));
    const hasAccHint = ACCESSORY_CONTEXT_HINT.test(tLow);
    if (!hasMainDevice || hasAccHint) return true;
  }

  return false;
}

function isRefurbishedTitle(title) {
  const tLow = toHalfwidthLower(title || "");
  return REFURB_WORDS.some((w) => tLow.includes(w.toLowerCase()));
}

function isBundleTitle(title) {
  const t = String(title || "");
  return /\+|＋|超值組|組合包|雙機組|同捆組|大全配|禮盒組|主機組|套組|雙入組|搭贈組/.test(t);
}

function isHomepageNoise(title, storeId, rawId) {
  const t = String(title || "");
  if (storeId === "eslite" && String(rawId || "").startsWith("1001")) return true; // 誠品書籍 ID
  if (isAccessoryTitle(t, "")) return true;
  const tLow = toHalfwidthLower(t);
  return HOMEPAGE_NOISE_WORDS.some((w) => tLow.includes(w.toLowerCase()));
}

function cleanModelKeyword(title, fallbackKw) {
  const cleaned = (title || "")
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, " ")
    .replace(/(官方旗艦館?|台灣公司貨|公司貨|快速到貨|現貨|免運|贈.+|送.+|超值組|特價|限量|活動)/g, " ");
  const parts = cleaned.split(/\s+/).filter((p) => p.length >= 2);
  const res = parts.slice(0, 4).join(" ").trim();
  return res.length >= 3 ? res : fallbackKw;
}

function guessCategory(title, defaultCat = "人氣熱銷") {
  const t = toHalfwidthLower(title || "");
  if (["iphone", "ipad", "手機", "平板", "galaxy", "pixel", "快充", "充電頭"].some((k) => t.includes(k))) return "手機平板";
  if (["airpods", "耳機", "降噪", "wh-1000", "藍牙耳機"].some((k) => t.includes(k))) return "3C 耳機";
  if (["switch", "ps5", "playstation", "xbox", "電玩", "遊戲機", "任天堂"].some((k) => t.includes(k))) return "電玩主機";
  if (["氣炸鍋", "電鍋", "咖啡機", "電子鍋", "微波爐", "烤箱", "快煮壺", "料理鍋", "煎鍋", "蒸籠"].some((k) => t.includes(k))) return "廚房家電";
  if (["掃地", "掃拖", "吸塵器", "除濕機", "吹風機", "空氣清淨", "dyson", "電風扇", "暖風機", "循環扇"].some((k) => t.includes(k))) return "生活家電";
  if (["滑鼠", "鍵盤", "螢幕", "行動電源", "筆電", "ssd", "硬碟", "羅技", "印表機"].some((k) => t.includes(k))) return "電腦周邊";
  if (["衛生紙", "保溫杯", "保溫瓶", "洗衣", "牙刷", "水壺", "濕紙巾", "面紙", "沐浴", "洗髮", "過濾器", "清潔"].some((k) => t.includes(k))) return "日用生活";
  if (["外套", "上衣", "帽", "運動鞋", "慢跑鞋", "樂福鞋", "瑪莉珍", "女裝", "男裝", "背包", "new balance", "nike", "roots", "giordano"].some((k) => t.includes(k))) return "服飾鞋包";
  return defaultCat;
}

function taipeiNow(offsetMs = 0) {
  const now = new Date(Date.now() + offsetMs);
  const dateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }); // YYYY-MM-DD
  const timeStr = now.toLocaleTimeString("zh-TW", {
    timeZone: "Asia/Taipei",
    hour12: false,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return { dateStr, timeStr, iso: `${dateStr}T${timeStr}+08:00` };
}

async function fetchWithTimeout(url, ms = 7500, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, {
      ...init,
      headers: { ...UA_HEADERS, ...(init.headers || {}) },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// ============ 5 大即時平台抓價函式 ============
async function normalizePchomeProds(rawProds, limit, sourceLabel) {
  const filtered = (rawProds || []).filter((p) => {
    const nm = String(p.Name || "");
    return !p.isBook && !nm.startsWith("Kobo ") && !nm.startsWith("HyRead ") && !nm.startsWith("Readmoo ") && !nm.startsWith("Pubu ");
  });
  const candidates = filtered.slice(0, Math.min(filtered.length, Math.max(limit * 2, 16)));
  const ids = candidates.map((p) => String(p.Id || "").trim()).filter(Boolean).slice(0, 20);
  const stockMap = {};
  let stockChecked = false;

  if (ids.length > 0) {
    try {
      const btnUrl = `https://ecapi.pchome.com.tw/ecshop/prodapi/v2/prod/button&id=${ids.map(encodeURIComponent).join(",")}&fields=Id,ButtonType,Qty`;
      const btnRes = await fetchWithTimeout(btnUrl, 5500);
      if (btnRes.ok) {
        const btns = await btnRes.json();
        if (Array.isArray(btns)) {
          stockChecked = true;
          for (const b of btns) {
            const pid = String(b.Id || "");
            const baseId = pid.endsWith("-000") ? pid.slice(0, -4) : pid;
            stockMap[baseId] = { buttonType: b.ButtonType || "", qty: Number(b.Qty || 0) };
          }
        }
      }
    } catch {}
  }

  const items = [];
  for (let idx = 0; idx < candidates.length; idx++) {
    const p = candidates[idx];
    const pid = String(p.Id || "").trim();
    const price = Math.round(Number(p.Price || 0));
    if (!pid || price <= 0) continue;

    let stockNote = stockChecked ? "現貨供應中（24h到貨）" : "PChome 24h 在售中（庫存待重驗）";
    const st = stockMap[pid];
    if (st) {
      if (st.buttonType !== "ForSale" || st.qty <= 0) continue;
      stockNote = st.qty >= 10 ? `現貨充足（庫存 ${st.qty}+ 件）` : `現貨供應中（剩餘 ${st.qty} 件）`;
    } else if (stockChecked) {
      // 庫存 API 成功回傳但缺少此商品 ID（常為下架或不可售），略過以防誤放無貨商品
      continue;
    }

    const origin = Math.max(Math.round(Number(p.OriginPrice || price)), price);
    const pic = String(p.PicB || p.PicS || "").trim();
    const imageUrl = pic.startsWith("/") ? `https://img.pchome.com.tw/cs${pic}` : pic;
    const is24h = Boolean(p.isPChome);

    items.push({
      id: `pchome-${pid}`,
      rawId: pid,
      storeId: "pchome",
      brand: "",
      seller: is24h ? "PChome 24h 購物直營" : "PChome 精選商家",
      name: decodeHtmlEntities(p.Name || ""),
      specs: decodeHtmlEntities(p.Describe || "") || "PChome 24h 即時在售商品",
      price,
      originPrice: origin,
      shipping: price >= 490 ? 0 : 80,
      cashback: Math.round(price * 0.02),
      fastShip: is24h,
      official: is24h,
      isSpecialDeal: origin > price && (origin - price) / Math.max(origin, 1) >= 0.05,
      stockStatus: "in_stock",
      stockNote,
      verifiedMinutesAgo: 0,
      image: imageUrl,
      url: `https://24h.pchome.com.tw/prod/${encodeURIComponent(pid)}`,
      rating: Number(p.ratingValue || 0),
      reviewCount: Number(p.reviewCount || 0),
      popularityRank: idx + 1,
      sourceQuery: sourceLabel,
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function fetchPchomeSearch(keyword, limit = 10, sort = "sale/dc") {
  try {
    const r = await fetchWithTimeout(
      `https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${encodeURIComponent(keyword)}&page=1&sort=${encodeURIComponent(sort)}`,
      7000
    );
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, keyword);
  } catch {
    return [];
  }
}

async function fetchPchomeCategoryRank(cateid, limit = 7) {
  try {
    const r = await fetchWithTimeout(
      `https://ecshweb.pchome.com.tw/search/v4.3/all/results?cateid=${encodeURIComponent(cateid)}&page=1&sort=sale/dc`,
      7000
    );
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, cateid);
  } catch {
    return [];
  }
}

function extractBalancedJson(str, startIdx) {
  let depth = 0,
    inStr = false,
    esc = false;
  const maxEnd = Math.min(str.length, startIdx + 9000);
  for (let i = startIdx; i < maxEnd; i++) {
    const ch = str[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return { text: str.slice(startIdx, i + 1), end: i + 1 };
      }
    }
  }
  return null;
}

function resolveYahooImageUrl(foundObj) {
  let img = String(foundObj.ec_image || "").trim();
  if (/^https?:\/\//i.test(img)) return img;

  if (Array.isArray(foundObj.ec_multi_images) && foundObj.ec_multi_images.length > 0) {
    for (const m of foundObj.ec_multi_images) {
      const candidate = String((m && (m.url_large || m.url_small)) || "").trim();
      if (/^https?:\/\//i.test(candidate)) return candidate;
    }
  }

  if (img.startsWith("//")) return "https:" + img;
  if (img) return `https://s.yimg.com/zp/MerchandiseImages/${img.replace(/^\/+/, "")}`;
  return "";
}

async function fetchYahoo(keyword, limit = 10, sortSales = false) {
  const items = [];
  try {
    const r = await fetchWithTimeout(
      `https://tw.buy.yahoo.com/search/product?p=${encodeURIComponent(keyword)}${sortSales ? "&sort=-sales" : ""}`,
      8000
    );
    if (!r.ok) return [];
    const html = await r.text();
    const seen = new Set();
    let pos = 0;

    while (items.length < limit) {
      const i = html.indexOf('"ec_productid":', pos);
      if (i === -1) break;
      const segStart = Math.max(0, i - 2600);
      let cPos = i,
        foundObj = null;
      for (let attempt = 0; attempt < 35; attempt++) {
        cPos = html.lastIndexOf("{", cPos - 1);
        if (cPos < segStart) break;
        const extracted = extractBalancedJson(html, cPos);
        if (!extracted) continue;
        try {
          const obj = JSON.parse(extracted.text);
          if (obj && typeof obj === "object" && obj.ec_productid && obj.ec_title) {
            foundObj = obj;
            pos = extracted.end;
            break;
          }
        } catch {}
      }
      if (!foundObj) {
        pos = i + 20;
        continue;
      }
      const pid = String(foundObj.ec_productid || "").trim();
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      if (String(foundObj.ec_has_stock || "0") !== "1" || String(foundObj.ec_shelf_status || "1") !== "1") continue;

      const price = Math.round(Number(foundObj.ec_price || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(foundObj.ec_listprice || foundObj.ec_origin_price || price)), price);
      const title = decodeHtmlEntities(foundObj.ec_title || "");
      let itemUrl = String(foundObj.ec_item_url || "").trim();
      if (!/^https?:\/\//i.test(itemUrl) || !itemUrl.includes(pid)) {
        itemUrl = `https://tw.buy.yahoo.com/gdsale/gdsale.asp?gdid=${encodeURIComponent(pid)}`;
      }

      const img = resolveYahooImageUrl(foundObj);
      const opts = Array.isArray(foundObj.ec_options) ? foundObj.ec_options : [];
      const isFast = opts.some((o) => o && o.item === "is_express") || title.includes("快速到貨");
      const stockCnt = Math.round(Number(foundObj.ec_stockcount || 0));
      const brand = decodeHtmlEntities(foundObj.ec_brand || "");

      items.push({
        id: `yahoo-${pid}`,
        rawId: pid,
        storeId: "yahoo",
        brand,
        seller: brand ? `Yahoo 購物中心｜${brand}` : "Yahoo 奇摩購物中心直營",
        name: title,
        specs: brand ? `${brand}｜Yahoo 奇摩購物中心即時現貨` : "Yahoo 奇摩購物中心即時現貨",
        price,
        originPrice: origin,
        shipping: price >= 490 ? 0 : 80,
        cashback: Math.round(price * 0.02),
        fastShip: isFast,
        official: true,
        isSpecialDeal: origin > price && (origin - price) / Math.max(origin, 1) >= 0.05,
        stockStatus: "in_stock",
        stockNote: stockCnt > 0 ? `現貨供應中（庫存 ${stockCnt} 件）` : "Yahoo 購物中心現貨供應",
        verifiedMinutesAgo: 0,
        image: img,
        url: itemUrl,
        rating: Number(foundObj.ec_global_rating || 0),
        reviewCount: Math.round(Number(foundObj.ec_rating_count || 0)),
        popularityRank: items.length + 1,
        sourceQuery: keyword,
      });
    }
  } catch {}
  return items;
}

async function fetchEtmall(keyword, limit = 8) {
  const items = [];
  try {
    const r = await fetchWithTimeout(
      `https://www.etmall.com.tw/Search/Get?keyword=${encodeURIComponent(keyword)}&page=0&pageSize=${Math.max(limit * 2, 16)}`,
      7000
    );
    if (!r.ok) return [];
    const data = await r.json();
    const rawProds = (data.SearchProductResult && data.SearchProductResult.products) || [];
    for (let idx = 0; idx < rawProds.length; idx++) {
      const p = rawProds[idx];
      if (!(p.online && p.haveStocks && p.purchasable)) continue;
      const pid = String(p.id || "").trim();
      const price = Math.round(Number(p.finalPrice || 0));
      if (!pid || price <= 0) continue;
      const origin = Math.max(Math.round(Number(p.marketingPrice || price)), price);
      let img = String(p.imageUrl || "").trim();
      if (img.startsWith("//")) img = "https:" + img;
      const tags = Array.isArray(p.productTags) ? p.productTags : [];
      const isFast = tags.includes("速");

      items.push({
        id: `etmall-${pid}`,
        rawId: pid,
        storeId: "etmall",
        brand: "",
        seller: "東森購物 ETmall 直營",
        name: decodeHtmlEntities(p.title || ""),
        specs: decodeHtmlEntities(p.formName || "") || "東森購物即時在售現貨",
        price,
        originPrice: origin,
        shipping: 0,
        cashback: Math.round(price * 0.01),
        fastShip: isFast,
        official: true,
        isSpecialDeal: origin > price && (origin - price) / Math.max(origin, 1) >= 0.05,
        stockStatus: "in_stock",
        stockNote: "東森購物現貨（可立即下單）" + (isFast ? "・速達" : ""),
        verifiedMinutesAgo: 0,
        image: img,
        url: `https://www.etmall.com.tw/i/${encodeURIComponent(pid)}`,
        rating: 0,
        reviewCount: 0,
        popularityRank: idx + 1,
        sourceQuery: keyword,
      });
      if (items.length >= limit) break;
    }
  } catch {}
  return items;
}

async function fetchEslite(keyword, limit = 8, excludeBooks = true) {
  const items = [];
  try {
    const r = await fetchWithTimeout(
      `https://athena.eslite.com/api/v2/search?q=${encodeURIComponent(keyword)}&final_price=0,&sort=_weight_+desc&size=${Math.max(limit * 3, 20)}&start=0`,
      7000
    );
    if (!r.ok) return [];
    const data = await r.json();
    const hits = (data.hits && data.hits.hit) || [];
    for (let idx = 0; idx < hits.length; idx++) {
      const h = hits[idx];
      const f = h.fields || {};
      const pid = String(h.id || "").trim();
      if (!pid || f.is_ebook || f.status !== "add_to_shopping_cart") continue;
      if (excludeBooks && pid.startsWith("1001")) continue;
      const price = Math.round(Number(f.final_price || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(f.mprice || price)), price);
      const photo = String(f.product_photo_url || "").trim();
      const img = photo.startsWith("/") ? `https://s.eslite.com${photo}` : photo;
      const fullUrl = String(f.url || `https://www.eslite.com/product/${encodeURIComponent(pid)}`);
      const desc = decodeHtmlEntities(String(f.description || "").replace(/\s+/g, " ")).slice(0, 72);
      const brand = decodeHtmlEntities(f.manufacturer || f.brand || "");

      items.push({
        id: `eslite-${pid}`,
        rawId: pid,
        storeId: "eslite",
        brand,
        seller: "誠品線上 Eslite 直營",
        name: decodeHtmlEntities(f.name || ""),
        specs: desc || "誠品線上即時現貨供應",
        price,
        originPrice: origin,
        shipping: price >= 1000 ? 0 : 60,
        cashback: Math.round(price * 0.01),
        fastShip: false,
        official: true,
        isSpecialDeal: origin > price && (origin - price) / Math.max(origin, 1) >= 0.05,
        stockStatus: "in_stock",
        stockNote: "誠品線上現貨（可立即加入購物車）",
        verifiedMinutesAgo: 0,
        image: img,
        url: fullUrl,
        rating: 0,
        reviewCount: 0,
        popularityRank: idx + 1,
        sourceQuery: keyword,
      });
      if (items.length >= limit) break;
    }
  } catch {}
  return items;
}

async function fetchCarrefour(keyword, limit = 8) {
  const items = [];
  try {
    const r = await fetchWithTimeout(
      `https://online.carrefour.com.tw/zh/search/?q=${encodeURIComponent(keyword)}`,
      8000
    );
    if (!r.ok) return [];
    const html = await r.text();
    const blocks = html.split('class="hot-recommend-item');
    for (let idx = 1; idx < blocks.length; idx++) {
      const blk = blocks[idx].slice(0, 4800);
      if (
        !blk.includes("add-to-cart") ||
        /add-to-cart[^"']*(disabled|sold-out|out-of-stock)|已售完|補貨中/.test(blk)
      ) {
        continue;
      }
      const pidM = blk.match(/data-likepid="([^"]+)"/);
      const nameM = blk.match(/data-name="([^"]+)"/);
      const priceM = blk.match(/data-price="([\d.]+)"/);
      const baseM = blk.match(/data-baseprice="([\d.]+)"/);
      const brandM = blk.match(/data-brand="([^"]*)"/);
      const hrefM = blk.match(/class="commodity-desc"[\s\S]{0,250}?<a[^>]+href="([^"]+)"/);
      const imgM = blk.match(/class="m_lazyload"[^>]+src="([^"]+)"/);
      if (!pidM || !nameM || !priceM || !hrefM) continue;

      const pid = String(pidM[1] || "").trim();
      const name = decodeHtmlEntities(nameM[1]);
      const price = Math.round(Number(priceM[1] || 0));
      if (!pid || !name || price <= 0) continue;
      const origin = Math.max(Math.round(Number((baseM && baseM[1]) || price)), price);
      const href = hrefM[1];
      const fullUrl = href.startsWith("http") ? href : `https://online.carrefour.com.tw${href}`;
      const img = imgM ? decodeHtmlEntities(imgM[1]) : "";
      const brand = brandM ? decodeHtmlEntities(brandM[1]) : "";

      items.push({
        id: `carrefour-${pid}`,
        rawId: pid,
        storeId: "carrefour",
        brand,
        seller: brand ? `家樂福線上｜${brand}` : "家樂福線上購物直營",
        name,
        specs: brand ? `${brand}｜家樂福線上現貨直出` : "家樂福線上購物即時現貨",
        price,
        originPrice: origin,
        shipping: price >= 800 ? 0 : 100,
        cashback: Math.round(price * 0.01),
        fastShip: true,
        official: true,
        isSpecialDeal: origin > price && (origin - price) / Math.max(origin, 1) >= 0.05,
        stockStatus: "in_stock",
        stockNote: "家樂福現貨（可立即加入購物車）",
        verifiedMinutesAgo: 0,
        image: img,
        url: fullUrl,
        rating: 0,
        reviewCount: 0,
        popularityRank: idx,
        sourceQuery: keyword,
      });
      if (items.length >= limit) break;
    }
  } catch {}
  return items;
}

// ============ 中英雙語正規化與高精度防誤併跨站歸戶 ============
const VARIANT_REGEX = /\b(pro|max|plus|ultra|mini|air|lite|fe|se|slim|oled|digital|neo|gt|turbo|edge|fold|flip)\b/g;
const CONSOLE_LINES = new Set(["switch", "ps", "xbox"]);
const GAME_SOFTWARE_RE = /中文版|日文版|亞中版|中日文版|英文版|遊戲片|遊戲軟體|卡匣|\bedition\b|特別版|限定版|特典版/i;
const GAME_PERIPHERAL_RE = /手把|控制器|joy-?con|充電器|連接器|方向盤|搖桿|散熱座|充電座|底座|amiibo/i;
const CONSOLE_HARDWARE_RE = /主機|同捆|電力加強版|光碟版|數位版主機|主機組/i;
const NON_MODEL_SPEC_RE =
  /^(?:100|110|220|5|12|24|48)v$|^\d+(?:w|kw|v|a|ma|mah|wh|hz|khz|mhz|ghz|db|rpm|lm|btu|dpi|fps|p|k|h|hr|hrs|d|m|cm|mm|km|g|kg|mg|l|ml|cc|gb|tb|mb|kb|oz|lb|in|ft)$|^x\d+$|^(?:24h|24hr|5g|4g|3g|3c|4k|8k|2k|1080p|720p|1440p|2160p)$|^(?:iphone|ipad|airpods|galaxy|pixel|switch|ps|xbox|macbook|imac|watch|pro|max|plus|ultra|mini|air|gen|usb|typec|wifi|bt|hdr|uhd|fhd|qhd|led|lcd|oled|ips|nvme|pcie|ddr|sata|hepa|uv|dc|ac|pd|qc)\d+$/;
const STORAGE_G_VALUES = new Set(["16", "32", "64", "128", "256", "512"]);
const MULTIPLIER_PACK_UNITS = new Set(["袋", "串", "箱", "盒", "組", "入"]);

function addUnitVal(map, unit, val) {
  if (!map.has(unit)) map.set(unit, new Set());
  map.get(unit).add(val);
}

function serializeUnitMap(map) {
  const parts = [];
  for (const unit of [...map.keys()].sort()) {
    const vals = [...map.get(unit)].sort((a, b) => Number(a) - Number(b));
    parts.push(`${vals.join("+")}${unit}`);
  }
  return parts;
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

function unitMapsHaveConflict(mapA, mapB, checkStorageCrossUnit = false, checkMultiplierMissing = false) {
  if (checkStorageCrossUnit) {
    const aHasGb = mapA.has("gb");
    const bHasGb = mapB.has("gb");
    const aHasTb = mapA.has("tb");
    const bHasTb = mapB.has("tb");
    if ((aHasGb && bHasTb && !aHasTb && !bHasGb) || (aHasTb && bHasGb && !aHasGb && !bHasTb)) {
      return true;
    }
  }

  for (const [unit, valsA] of mapA.entries()) {
    const valsB = mapB.get(unit);
    if (valsB) {
      let hasCommon = false;
      for (const v of valsA) {
        if (valsB.has(v)) {
          hasCommon = true;
          break;
        }
      }
      if (!hasCommon) return true;
    } else if (checkMultiplierMissing && MULTIPLIER_PACK_UNITS.has(unit)) {
      // 若一方有「6袋 / 3串 / 2入」等 >= 2 的乘數單位，而另一方完全無此單位則視為不同包裝規格
      const maxA = Math.max(...[...valsA].map(Number));
      if (Number.isFinite(maxA) && maxA >= 2) return true;
    }
  }

  if (checkMultiplierMissing) {
    for (const [unit, valsB] of mapB.entries()) {
      if (!mapA.has(unit) && MULTIPLIER_PACK_UNITS.has(unit)) {
        const maxB = Math.max(...[...valsB].map(Number));
        if (Number.isFinite(maxB) && maxB >= 2) return true;
      }
    }
  }

  return false;
}

function extractSpecsFingerprint(name, fallbackBrand = "") {
  const rawTitle = String(name || "");
  const isRefurb = isRefurbishedTitle(rawTitle);
  const isAcc = isAccessoryTitle(rawTitle, "");
  const isBundle = isBundleTitle(rawTitle);
  const brandInfo = detectBrand(rawTitle, fallbackBrand);

  // 正規化全形、空白、連體變體詞（pro3 → pro 3）與公升單位（6公升 → 6l）
  const norm = toHalfwidthLower(rawTitle)
    .replace(/\b(pro|max|plus|ultra|mini|air|lite|gen|se|fe)\s*([1-9])\b/g, "$1 $2")
    .replace(/(\d+(?:\.\d+)?)\s*公升/g, "$1l")
    .replace(/(\d+(?:\.\d+)?)\s*毫升/g, "$1ml")
    .replace(/(\d+(?:\.\d+)?)\s*公分/g, "$1cm");

  // 1. 抽取規格變體詞（pro/max/plus/ultra/mini/air/lite/fe/se/slim/oled + 無線充電盒/主動降噪）
  const variants = new Set(norm.match(VARIANT_REGEX) || []);
  if (/無線充電盒|magsafe充電盒|magsafe\s*版/.test(norm)) variants.add("wireless_case");
  if (/主動降噪|降噪版|\banc\b/.test(norm)) variants.add("anc");

  // 1b. 遊戲主機 vs 遊戲軟體 vs 遊戲周邊區分（防 Switch 2 遊戲片/手把與主機碰撞）
  const isGameSoftware = GAME_SOFTWARE_RE.test(rawTitle);
  const isGamePeripheral = GAME_PERIPHERAL_RE.test(rawTitle);
  const hasConsoleWord = CONSOLE_HARDWARE_RE.test(rawTitle);

  // 2. 抽取世代號與產品線世代（防 iPhone 16 vs 17 vs 18、掃拖機器人 5 Pro vs 6 Pro、Pro 2 vs Pro 3 誤併）
  const generations = new Set();
  const productLines = new Set();
  const lineRe = /\b(iphone|ipad|airpods|watch|galaxy|pixel|switch|ps|playstation|xbox|macbook)\s*([1-9]\d?)?\b/g;
  for (const m of norm.matchAll(lineRe)) {
    const line = m[1] === "playstation" ? "ps" : m[1];
    productLines.add(line);
    if (m[2]) generations.add(`${line}:${m[2]}`);
  }
  // 詞後接數字（如 pro 3、air 6、mini 7、gen 2、s 24）
  for (const m of norm.matchAll(/\b(pro|max|plus|ultra|mini|air|gen)\s+([1-9])\b/g)) {
    generations.add(`${m[1]}:${m[2]}`);
  }
  // 數字後接變體詞或「代」（如 5 pro、6 pro、第5代）
  for (const m of norm.matchAll(/(?:^|[\s\u4e00-\u9fff/（(【\[])([1-9]\d?)\s*(pro|max|plus|ultra|mini|air|代)\b/g)) {
    const num = Number(m[1]);
    if (num >= 1 && num <= 29) {
      generations.add(`gen:${num}`);
    }
  }

  // 3. 抽取精確型號碼（排除 24h/mah/hz/1080p/5g/x10/iphone16 等非型號詞）
  const rawModels = norm.match(/\b[a-z]{1,6}[-_]?[0-9]{2,6}[a-z0-9\-]*\b|\b[0-9]{2,4}[a-z]{1,4}\b/g) || [];
  const models = new Set();
  for (const m of rawModels) {
    const normM = m.replace(/[-_]/g, "");
    if (normM.length < 3) continue;
    if (NON_MODEL_SPEC_RE.test(m) || NON_MODEL_SPEC_RE.test(normM)) continue;
    models.add(normM);
  }

  // 4. 分單位抽取容量（capMap）與包裝規格（packMap）
  const capMap = new Map();
  // 先處理儲存容量（含 128G → 128gb，嚴格排除 5G / 4G / 3G 通訊詞）
  for (const m of norm.matchAll(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*(gb|tb|g|l|ml|cc|吋|kg)(?![a-z])/g)) {
    const numStr = m[1];
    let unit = m[2];
    if (unit === "g") {
      if (numStr === "5" || numStr === "4" || numStr === "3") continue; // 排除 5G/4G/3G
      if (STORAGE_G_VALUES.has(numStr)) unit = "gb";
    }
    const cleanNum = String(Number(numStr));
    if (cleanNum === "NaN" || Number(cleanNum) <= 0) continue;
    addUnitVal(capMap, unit, cleanNum);
  }

  const packMap = new Map();
  for (const m of norm.matchAll(/(\d+)\s*(抽|包|串|袋|入|件|瓶|盒|罐|顆|片|組|箱|條|支|張|捲)/g)) {
    const cleanNum = String(Number(m[1]));
    if (cleanNum === "NaN" || Number(cleanNum) <= 0) continue;
    addUnitVal(packMap, m[2], cleanNum);
  }

  // 5. 核心詞與獨有實詞（用於無型號時的高精度比對）
  const cleaned = norm
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, " ")
    .replace(/(官方旗艦館?|台灣公司貨|公司貨|快速到貨|現貨|免運|贈.+|送.+|超值組|特價|限量|活動|直營|全新|熱銷|限時特賣|福利品|展示品|整新品|二手|拆封品)/g, " ");
  const coreTokens = new Set(
    (cleaned.match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) || []).filter(
      (t) =>
        !["黑色", "白色", "灰色", "銀色", "藍色", "紅色", "粉色", "金色", "玫瑰金", "台灣", "原廠", "保固"].includes(t)
    )
  );
  if (brandInfo.key) coreTokens.add(brandInfo.key);

  const substantiveTokens = new Set(
    [...coreTokens].filter((t) => !GENERIC_NON_SUBSTANTIVE.has(t) && !/^\d+$/.test(t))
  );

  // 6. 建立穩定且抗碰撞之 canonicalKey（配件絕不生成主機型號鍵）
  const sortedModels = [...models].sort();
  const sortedVariants = [...variants].sort();
  const sortedGens = [...generations].sort();
  const sortedCaps = serializeUnitMap(capMap);
  const sortedPacks = serializeUnitMap(packMap);

  const suffixParts = [];
  if (sortedVariants.length > 0) suffixParts.push(`v:${sortedVariants.join("+")}`);
  if (sortedGens.length > 0) suffixParts.push(`g:${sortedGens.join("+")}`);
  if (sortedCaps.length > 0) suffixParts.push(`c:${sortedCaps.join("+")}`);
  if (sortedPacks.length > 0) suffixParts.push(`p:${sortedPacks.join("+")}`);
  if (isRefurb) suffixParts.push("refurb");
  if (isBundle) suffixParts.push("bundle");
  const suffix = suffixParts.length > 0 ? "::" + suffixParts.join("::") : "";

  const isConsoleLine = [...productLines].some((l) => CONSOLE_LINES.has(l));
  const isConsoleHardware = isConsoleLine && hasConsoleWord && !isGameSoftware && !isGamePeripheral && !isAcc;
  // 非主機本體之遊戲片／手把不得使用結構化主機產品線規則（避免不同遊戲互併或汙染主機 D1 key）
  const allowStructuredLine =
    productLines.size > 0 &&
    !isGameSoftware &&
    !isGamePeripheral &&
    (!isConsoleLine || isConsoleHardware);

  let canonicalKey = "";
  if (!isAcc && !isGameSoftware && !isGamePeripheral) {
    if (brandInfo.key && sortedModels.length > 0) {
      canonicalKey = `${brandInfo.key}::${sortedModels.join("+")}${suffix}`;
    } else if (sortedModels.length > 0 && sortedModels[0].length >= 5) {
      canonicalKey = `model::${sortedModels.join("+")}${suffix}`;
    } else if (brandInfo.key && allowStructuredLine && sortedGens.length > 0) {
      const linesPart = [...productLines].sort().join("+");
      canonicalKey = `${brandInfo.key}::${linesPart}${suffix}`;
    }
  }

  return {
    brandKey: brandInfo.key,
    brandDisplay: brandInfo.display,
    isRefurb,
    isAcc,
    isBundle,
    isGameSoftware,
    isGamePeripheral,
    isConsoleHardware,
    allowStructuredLine,
    variants,
    generations,
    productLines,
    models,
    capMap,
    packMap,
    coreTokens,
    substantiveTokens,
    canonicalKey,
  };
}

function canStrictlyMerge(group, offer) {
  if (group.offers.some((x) => x.storeId === offer.storeId)) return false;
  const basePrice = group.offers[0].price;
  if (offer.price < basePrice * 0.72 || offer.price > basePrice * 1.38) return false;

  const fpA = group._fp;
  const fpB = offer._fp;

  // 硬性屬性一致：福利品/配件/組合包/遊戲軟體/遊戲周邊/主機本體絕不混併
  if (fpA.isRefurb !== fpB.isRefurb) return false;
  if (fpA.isAcc !== fpB.isAcc) return false;
  if (fpA.isBundle !== fpB.isBundle) return false;
  if (fpA.isGameSoftware !== fpB.isGameSoftware) return false;
  if (fpA.isGamePeripheral !== fpB.isGamePeripheral) return false;
  if (fpA.isConsoleHardware !== fpB.isConsoleHardware) return false;

  // 若雙方皆可辨識品牌且品牌不同，絕不合併
  if (fpA.brandKey && fpB.brandKey && fpA.brandKey !== fpB.brandKey) return false;

  // 規格變體詞集合必須完全一致（防 Pro vs Pro Max、Plus vs 標準、Mini vs Air 誤併）
  if (!setsEqual(fpA.variants, fpB.variants)) return false;

  // 世代號必須完全一致（防 iPhone 16/17/18、5 Pro vs 6 Pro、Pro 2 vs Pro 3 誤併）
  if (!setsEqual(fpA.generations, fpB.generations)) return false;

  // 產品線必須無衝突（如 iPhone vs iPad）
  if (fpA.productLines.size > 0 && fpB.productLines.size > 0) {
    if (!setsEqual(fpA.productLines, fpB.productLines)) return false;
  }

  // 同單位規格與容量絕不可衝突（100抽 vs 90抽拒併；128G=128GB、130抽x8包x8串 vs 共64包放行）
  if (unitMapsHaveConflict(fpA.capMap, fpB.capMap, true, false)) return false;
  if (unitMapsHaveConflict(fpA.packMap, fpB.packMap, false, true)) return false;

  // 若雙方均有明確型號碼：必須至少有一個完全相同的正規化型號碼
  if (fpA.models.size > 0 && fpB.models.size > 0) {
    for (const m of fpA.models) {
      if (fpB.models.has(m)) return true;
    }
    return false;
  }

  // 結構化產品線（如 Apple iPhone 16 Pro 256GB vs 256G、AirPods Pro 3 vs Pro3、Switch 2 主機）
  // 遊戲軟體與周邊已由 allowStructuredLine=false 排除，須走下方高門檻 Jaccard 實詞比對
  if (
    fpA.allowStructuredLine &&
    fpB.allowStructuredLine &&
    fpA.brandKey &&
    fpA.brandKey === fpB.brandKey &&
    setsEqual(fpA.productLines, fpB.productLines) &&
    fpA.generations.size > 0
  ) {
    // 若為手機/平板等有儲存容量品項，須雙方容量一致（或皆無容量如 AirPods/主機）
    const aHasStorage = fpA.capMap.has("gb") || fpA.capMap.has("tb");
    const bHasStorage = fpB.capMap.has("gb") || fpB.capMap.has("tb");
    if (aHasStorage === bHasStorage) return true;
  }

  // 無共同型號碼時：嚴格要求高重疊度 Jaccard ≥ 0.75 且至少 2 個獨有實詞重疊（防 Switch 不同遊戲誤併）
  let inter = 0;
  for (const t of fpA.coreTokens) {
    if (fpB.coreTokens.has(t)) inter++;
  }
  const union = fpA.coreTokens.size + fpB.coreTokens.size - inter;
  const jaccard = union > 0 ? inter / union : 0;

  let subOverlap = 0;
  let matchedSubChars = 0;
  for (const t of fpA.substantiveTokens) {
    if (fpB.substantiveTokens.has(t)) {
      subOverlap++;
      matchedSubChars += t.length;
    }
  }
  const hasStrongSubMatch = subOverlap >= 2 || (subOverlap >= 1 && matchedSubChars >= 4);

  // 同品牌且同容量（如 Glolux 6.2L 一方帶 AF-6201 另一方未寫型號）允許 ≥ 0.58 且實詞重疊達標
  if (
    fpA.brandKey &&
    fpA.brandKey === fpB.brandKey &&
    fpA.capMap.size > 0 &&
    fpB.capMap.size > 0 &&
    jaccard >= 0.58 &&
    hasStrongSubMatch
  ) {
    return true;
  }

  return jaccard >= 0.75 && hasStrongSubMatch;
}

function groupOffersIntoProducts(rawOffers, query, categoryHint = null, isHomepage = false) {
  let pool = rawOffers;
  if (isHomepage) {
    const cleanHome = rawOffers.filter((o) => !isHomepageNoise(o.name, o.storeId, o.rawId) && !isRefurbishedTitle(o.name));
    if (cleanHome.length >= 6) pool = cleanHome;
  } else {
    const nonAcc = rawOffers.filter((o) => !isAccessoryTitle(o.name, query));
    if (nonAcc.length >= 4) pool = nonAcc;
  }

  const groups = [];
  for (const rawOffer of pool) {
    const offer = { ...rawOffer, _fp: extractSpecsFingerprint(rawOffer.name, rawOffer.brand || "") };
    let placed = false;

    for (const g of groups) {
      if (canStrictlyMerge(g, offer)) {
        g.offers.push(offer);
        placed = true;
        break;
      }
    }

    if (!placed) {
      const cat = categoryHint && categoryHint !== "全部商品" ? categoryHint : guessCategory(offer.name);
      const cleanKw = cleanModelKeyword(offer.name, query);
      groups.push({
        id: `live-${offer.id}`,
        productKey: offer._fp.canonicalKey || offer.id,
        name: offer.name,
        category: cat,
        brand: offer._fp.brandDisplay || "",
        brandKey: offer._fp.brandKey || "",
        specs: offer.specs,
        image: offer.image,
        msrp: offer.originPrice,
        queryKeyword: cleanKw,
        isSpecialDeal: offer.isSpecialDeal,
        isRefurbished: offer._fp.isRefurb,
        isAccessory: offer._fp.isAcc,
        dealLabel: "",
        popularityScore: Math.max(1, 30 - offer.popularityRank) + (offer.rating >= 4.5 ? 5 : 0),
        rating: offer.rating,
        reviewCount: offer.reviewCount,
        offers: [offer],
        _fp: offer._fp,
        isLive: true,
      });
    }
  }

  return groups.map((g) => {
    g.offers.sort((a, b) => a.price - b.price);
    const bestOffer = g.offers[0];
    g.name = bestOffer.name;
    g.specs = bestOffer.specs;
    if (bestOffer.image) g.image = bestOffer.image;
    g.isRefurbished = bestOffer._fp.isRefurb;
    g.isAccessory = bestOffer._fp.isAcc;

    // 優先使用群組內最穩定的 canonicalKey（按字母排序保證跨次抓取一致）
    const canonKeys = g.offers.map((o) => o._fp.canonicalKey).filter(Boolean).sort();
    g.productKey = canonKeys[0] || bestOffer.id;
    if (!g.brand) {
      const withBrand = g.offers.find((o) => o._fp.brandDisplay);
      if (withBrand) {
        g.brand = withBrand._fp.brandDisplay;
        g.brandKey = withBrand._fp.brandKey;
      }
    }

    const bestPrice = bestOffer.price;
    const msrp = Math.max(...g.offers.map((o) => o.originPrice), bestPrice);
    g.msrp = msrp;
    if (msrp > bestPrice) {
      g.isSpecialDeal = true;
      const pct = Math.round(((msrp - bestPrice) / msrp) * 100);
      g.dealLabel = pct < 15 ? `特價省 $${(msrp - bestPrice).toLocaleString()}` : `下殺 ${100 - pct} 折`;
      g.buyAdvice = `🔥 即時優惠比原價省 NT$ ${(msrp - bestPrice).toLocaleString()}，目前現貨可直接下單`;
    } else {
      g.buyAdvice = `✅ 已即時驗證現貨（${bestOffer.stockNote}）`;
    }

    const baseHigh = Math.max(msrp, Math.round(bestPrice * 1.06));
    const step = (baseHigh - bestPrice) / 6;
    g.history90d = [0, 1, 2, 3, 4, 5].map((i) => Math.round((baseHigh - step * i) / 10) * 10).concat([bestPrice]);
    g.realHistory = [];
    g.isRealHistory = false;
    g.popularityScore += (g.offers.length - 1) * 16;

    delete g._fp;
    g.offers = g.offers.map(({ _fp, rawId, brand, ...rest }) => rest);
    return g;
  });
}

// ============ D1 真實歷史價格讀寫 ============
async function enrichAndRecordHistory(env, ctx, products) {
  if (!env || !env.DB || !products.length) return products;
  const { dateStr, iso } = taipeiNow();
  const { dateStr: cutoffDay } = taipeiNow(-90 * 86400 * 1000);
  const keys = [...new Set(products.map((p) => p.productKey).filter(Boolean))].slice(0, 40);
  if (!keys.length) return products;

  // 1. 單次 SQL 批次讀取近 90 天真實歷史價格（加上台北日期視窗避免全表掃描）
  try {
    const placeholders = keys.map(() => "?").join(",");
    const res = await env.DB.prepare(
      `SELECT product_key, day, min_price, store_id
       FROM price_history
       WHERE product_key IN (${placeholders}) AND day >= ?
       ORDER BY day ASC`
    )
      .bind(...keys, cutoffDay)
      .all();

    const byKey = new Map();
    for (const row of res.results || []) {
      if (!byKey.has(row.product_key)) byKey.set(row.product_key, []);
      byKey.get(row.product_key).push({ day: row.day, price: Number(row.min_price), storeId: row.store_id });
    }

    for (const p of products) {
      const best = p.offers[0];
      const hist = (byKey.get(p.productKey) || []).slice(-60);
      const existingToday = hist.find((h) => h.day === dateStr);
      if (existingToday) {
        if (best.price < existingToday.price) {
          existingToday.price = best.price;
          existingToday.storeId = best.storeId;
        }
      } else {
        hist.push({ day: dateStr, price: best.price, storeId: best.storeId });
      }
      p.realHistory = hist;
      p.isRealHistory = hist.length >= 2;
      p.allTimeLow = Math.min(...hist.map((h) => h.price));
      p.isAtHistoricLow = hist.length >= 2 && best.price <= p.allTimeLow;
      if (p.isRealHistory) {
        p.history90d = hist.map((h) => h.price);
        if (p.isAtHistoricLow) {
          p.buyAdvice = `🏆 創 D1 紀錄以來歷史最低價（追蹤 ${hist.length} 天）`;
        }
      }
    }
  } catch {}

  // 2. 背景非阻塞寫入今日最低現貨價至 D1（依 productKey 去重）
  const writeTask = async () => {
    try {
      const dedup = new Map();
      for (const p of products.slice(0, 35)) {
        const best = p.offers[0];
        const prev = dedup.get(p.productKey);
        if (!prev || best.price < prev.price) {
          dedup.set(p.productKey, {
            productKey: p.productKey,
            price: best.price,
            msrp: p.msrp || best.price,
            storeId: best.storeId,
            title: p.name.slice(0, 120),
          });
        }
      }
      const stmts = [...dedup.values()].map((item) =>
        env.DB.prepare(
          `INSERT INTO price_history (product_key, day, min_price, msrp, store_id, title, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(product_key, day) DO UPDATE SET
             min_price = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.min_price ELSE price_history.min_price END,
             store_id = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.store_id ELSE price_history.store_id END,
             updated_at = excluded.updated_at`
        ).bind(item.productKey, dateStr, item.price, item.msrp, item.storeId, item.title, iso)
      );
      if (stmts.length > 0) await env.DB.batch(stmts);
    } catch {}
  };

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(writeTask());
  else await writeTask();

  return products;
}

// ============ RFC 8292 VAPID + RFC 8291 aes128gcm Web Push 引擎 ============
function b64UrlToBytes(b64u) {
  const clean = String(b64u || "").trim();
  const pad = "=".repeat((4 - (clean.length % 4)) % 4);
  const b64 = (clean + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function isValidP256dh(b64u) {
  try {
    const bytes = b64UrlToBytes(b64u);
    return bytes.length === 65 && bytes[0] === 0x04;
  } catch {
    return false;
  }
}

function isValidAuthSecret(b64u) {
  try {
    const bytes = b64UrlToBytes(b64u);
    return bytes.length === 16;
  } catch {
    return false;
  }
}

function concatBytes(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const res = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    res.set(a, offset);
    offset += a.length;
  }
  return res;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}

function truncatePushPayload(payloadObj, maxBytes = 3600) {
  const enc = new TextEncoder();
  const safe = {
    title: String(payloadObj.title || "🔔 PriceRadar 到價提醒").slice(0, 120),
    body: String(payloadObj.body || "").slice(0, 320),
    url: String(payloadObj.url || SITE_URL).slice(0, 600),
    icon: String(payloadObj.icon || SITE_ICON).slice(0, 300),
    tag: String(payloadObj.tag || "priceradar-alert").slice(0, 80),
  };
  let encoded = enc.encode(JSON.stringify(safe));
  if (encoded.length <= maxBytes) return encoded;

  safe.body = safe.body.slice(0, 100);
  safe.url = SITE_URL;
  encoded = enc.encode(JSON.stringify(safe));
  if (encoded.length <= maxBytes) return encoded;

  safe.title = safe.title.slice(0, 60);
  safe.body = safe.body.slice(0, 60);
  return enc.encode(JSON.stringify(safe));
}

async function buildVapidAuthHeader(endpoint, env) {
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 43200;
  const enc = new TextEncoder();
  const headerB64 = bytesToB64Url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = bytesToB64Url(enc.encode(JSON.stringify({ aud: origin, exp, sub: VAPID_SUBJECT })));
  const signingInput = enc.encode(`${headerB64}.${payloadB64}`);

  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const privKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privKey, signingInput));
  const jwt = `${headerB64}.${payloadB64}.${bytesToB64Url(sig)}`;
  return `vapid t=${jwt}, k=${String(env.VAPID_PUBLIC_KEY).trim()}`;
}

async function encryptWebPushPayload(p256dhB64, authB64, payloadObj) {
  const enc = new TextEncoder();
  const uaPubBytes = b64UrlToBytes(p256dhB64);
  const authSecret = b64UrlToBytes(authB64);

  const asKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, asKeyPair.privateKey, 256)
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(enc.encode("WebPush: info\0"), uaPubBytes, asPubBytes, new Uint8Array([1]));
  const ikm = await hmacSha256(prkKey, keyInfo);

  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))
  ).slice(0, 12);

  const jsonBytes = truncatePushPayload(payloadObj, 3600);
  const plaintext = concatBytes(jsonBytes, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  const idlen = new Uint8Array([asPubBytes.length]); // 65
  return concatBytes(salt, rs, idlen, asPubBytes, ciphertext);
}

async function sendWebPush(sub, payloadObj, env, deadEndpoints = null) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
    return { ok: false, status: 500, error: "Push service not configured" };
  }
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    return { ok: false, status: 400, error: "Invalid push endpoint" };
  }
  if (deadEndpoints && deadEndpoints.has(sub.endpoint)) {
    return { ok: false, status: 410, dead: true };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const authHeader = await buildVapidAuthHeader(sub.endpoint, env);
    const body = await encryptWebPushPayload(sub.p256dh, sub.auth, payloadObj);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        TTL: "86400",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        Urgency: "high",
      },
      body,
      signal: ctrl.signal,
    });
    if (res.status === 404 || res.status === 410) {
      if (deadEndpoints) deadEndpoints.add(sub.endpoint);
      if (env.DB) {
        try {
          await env.DB.batch([
            env.DB.prepare("DELETE FROM cloud_alerts WHERE endpoint = ?").bind(sub.endpoint),
            env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint),
          ]);
        } catch {}
      }
      return { ok: false, status: res.status, dead: true };
    }
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 502, error: "Push delivery failed" };
  } finally {
    clearTimeout(timer);
  }
}

// ============ 背景 Cron 與單裝置巡檢降價推播 ============
async function queryAlertsForCheck(env, endpoint, maxAlerts) {
  if (endpoint) {
    try {
      const r = await env.DB.prepare(
        `SELECT a.*, s.p256dh, s.auth
         FROM cloud_alerts a
         INNER JOIN push_subscriptions s ON a.endpoint = s.endpoint
         WHERE a.endpoint = ?
         ORDER BY COALESCE(a.last_checked_at, '') ASC
         LIMIT ?`
      )
        .bind(endpoint, maxAlerts)
        .all();
      return { rows: r.results || [], hasLastCheckedCol: true };
    } catch {
      const r = await env.DB.prepare(
        `SELECT a.*, s.p256dh, s.auth
         FROM cloud_alerts a
         INNER JOIN push_subscriptions s ON a.endpoint = s.endpoint
         WHERE a.endpoint = ?
         ORDER BY a.created_at ASC
         LIMIT ?`
      )
        .bind(endpoint, maxAlerts)
        .all();
      return { rows: r.results || [], hasLastCheckedCol: false };
    }
  }

  try {
    const r = await env.DB.prepare(
      `SELECT a.*, s.p256dh, s.auth
       FROM cloud_alerts a
       INNER JOIN push_subscriptions s ON a.endpoint = s.endpoint
       ORDER BY COALESCE(a.last_checked_at, '') ASC
       LIMIT ?`
    )
      .bind(maxAlerts)
      .all();
    return { rows: r.results || [], hasLastCheckedCol: true };
  } catch {
    const r = await env.DB.prepare(
      `SELECT a.*, s.p256dh, s.auth
       FROM cloud_alerts a
       INNER JOIN push_subscriptions s ON a.endpoint = s.endpoint
       ORDER BY a.created_at ASC
       LIMIT ?`
    )
      .bind(maxAlerts)
      .all();
    return { rows: r.results || [], hasLastCheckedCol: false };
  }
}

function shouldSkipDuplicatePush(alertRow, bestPrice, hitTarget, hitDeal) {
  const prevPrice = Number(alertRow.last_notified_price || 0);
  const hasPrevPrice = Number.isFinite(prevPrice) && prevPrice > 0;
  const lastMs = alertRow.last_notified_at ? Date.parse(alertRow.last_notified_at) : 0;
  const within24h = Number.isFinite(lastMs) && lastMs > 0 && Date.now() - lastMs < 86400 * 1000;

  // 24 小時內且價格未比上次通知更低 → 跳過（防同日反彈或微調重複推播）
  if (within24h && hasPrevPrice && bestPrice >= prevPrice) return true;
  // 純特價降幅通知（未達自訂目標價）須嚴格低於上次通知價才再推（防每天 00:00 轟炸）
  if (!hitTarget && hitDeal && hasPrevPrice && bestPrice >= prevPrice) return true;
  return false;
}

async function runBackgroundAlertCheck(env, opts = {}) {
  if (!env || !env.DB) return { checked: 0, pushed: 0 };
  const endpoint = opts.endpoint || null;
  const maxAlerts = opts.maxAlerts || (endpoint ? 5 : 24);
  const maxKeywords = opts.maxKeywords || (endpoint ? 3 : 5);
  const { dateStr, iso } = taipeiNow();

  const { rows: alerts, hasLastCheckedCol } = await queryAlertsForCheck(env, endpoint, maxAlerts);
  if (alerts.length === 0) return { checked: 0, pushed: 0 };

  // 依關鍵字合併抓價並硬性限制單次最多處理 maxKeywords 個關鍵字（免費版嚴格 ≤50 subrequests）
  const byKw = new Map();
  for (const a of alerts) {
    const kw = String(a.query_keyword || a.product_name || "").trim().slice(0, 80);
    if (!kw) continue;
    if (!byKw.has(kw)) {
      if (byKw.size >= maxKeywords) continue;
      byKw.set(kw, []);
    }
    byKw.get(kw).push(a);
  }

  let checked = 0;
  let pushed = 0;
  const deadEndpoints = new Set();
  const priceHistoryMap = new Map();
  const alertUpdates = [];

  for (const [kw, kwAlerts] of byKw.entries()) {
    // 關閉 Cron / 巡檢模式的二次簡化降級與 PChome 重試，穩定控制每個關鍵字最多 6 subrequests
    const searchRes = await handleSearch(kw, env, null, false, { allowFallback: false });
    const prods = searchRes.products || [];
    const pushJobs = [];

    for (const a of kwAlerts) {
      checked++;
      const cleanAlertKey = String(a.product_key || "").trim().replace(/^live-/, "");
      const cleanAlertProdId = String(a.product_id || "").trim().replace(/^live-/, "");

      // 僅允許精準 productKey 或剝除 live- 之 product_id 匹配，絕不無條件 fallback 至其他商品
      const matched =
        (cleanAlertKey && prods.find((p) => p.productKey === cleanAlertKey)) ||
        (cleanAlertProdId && prods.find((p) => String(p.id || "").replace(/^live-/, "") === cleanAlertProdId)) ||
        (cleanAlertProdId && prods.find((p) => Array.isArray(p.offers) && p.offers.some((o) => o.id === cleanAlertProdId))) ||
        null;

      if (!matched || !matched.offers || !matched.offers.length) {
        if (hasLastCheckedCol) {
          alertUpdates.push(
            env.DB.prepare("UPDATE cloud_alerts SET last_checked_at = ? WHERE id = ?").bind(iso, a.id)
          );
        }
        continue;
      }

      const best = matched.offers[0];
      const discountPct =
        matched.msrp > best.price ? Math.round(((matched.msrp - best.price) / matched.msrp) * 100) : 0;

      // 同商品去重收集今日真實最低價（最後批次寫入 D1，同步更新 store_id）
      const histKey = matched.productKey || cleanAlertKey;
      if (histKey) {
        const prev = priceHistoryMap.get(histKey);
        if (!prev || best.price < prev.price) {
          priceHistoryMap.set(histKey, {
            productKey: histKey,
            price: best.price,
            msrp: matched.msrp || best.price,
            storeId: best.storeId,
            title: matched.name.slice(0, 120),
          });
        }
      }

      const hitTarget = Boolean(a.enable_target) && Number(a.target_price) > 0 && best.price <= Number(a.target_price);
      const hitDeal = Boolean(a.enable_deal) && discountPct >= (Number(a.min_discount_pct) || 5);

      if ((hitTarget || hitDeal) && !shouldSkipDuplicatePush(a, best.price, hitTarget, hitDeal)) {
        const badge = hitTarget ? "🎯 追蹤商品已達目標低價！" : `🔥 追蹤商品限時特價省 ${discountPct}%！`;
        pushJobs.push({
          alert: a,
          bestPrice: best.price,
          payload: {
            title: `${badge} NT$ ${best.price.toLocaleString("zh-TW")}`,
            body: `${matched.name}（現貨可立即下單，點擊直達賣場）`,
            url: best.url,
            icon: SITE_ICON,
            tag: `alert-${a.id}`,
          },
        });
      } else {
        if (hasLastCheckedCol) {
          alertUpdates.push(
            env.DB.prepare("UPDATE cloud_alerts SET last_price = ?, last_checked_at = ? WHERE id = ?").bind(
              best.price,
              iso,
              a.id
            )
          );
        } else {
          alertUpdates.push(env.DB.prepare("UPDATE cloud_alerts SET last_price = ? WHERE id = ?").bind(best.price, a.id));
        }
      }
    }

    // 同關鍵字多筆推播改以 Promise.allSettled 並行，並跳過 deadEndpoints
    if (pushJobs.length > 0) {
      const results = await Promise.allSettled(
        pushJobs.map((job) =>
          sendWebPush(
            { endpoint: job.alert.endpoint, p256dh: job.alert.p256dh, auth: job.alert.auth },
            job.payload,
            env,
            deadEndpoints
          ).then((res) => ({ job, res }))
        )
      );
      for (const settled of results) {
        if (settled.status !== "fulfilled") continue;
        const { job, res } = settled.value;
        if (res.dead) continue;
        if (res.ok) {
          pushed++;
          if (hasLastCheckedCol) {
            alertUpdates.push(
              env.DB.prepare(
                "UPDATE cloud_alerts SET last_price = ?, last_notified_price = ?, last_notified_at = ?, last_checked_at = ? WHERE id = ?"
              ).bind(job.bestPrice, job.bestPrice, iso, iso, job.alert.id)
            );
          } else {
            alertUpdates.push(
              env.DB.prepare(
                "UPDATE cloud_alerts SET last_price = ?, last_notified_price = ?, last_notified_at = ? WHERE id = ?"
              ).bind(job.bestPrice, job.bestPrice, iso, job.alert.id)
            );
          }
        } else if (hasLastCheckedCol) {
          alertUpdates.push(
            env.DB.prepare("UPDATE cloud_alerts SET last_price = ?, last_checked_at = ? WHERE id = ?").bind(
              job.bestPrice,
              iso,
              job.alert.id
            )
          );
        }
      }
    }
  }

  // 批次寫入 price_history（含 store_id 更新）與 cloud_alerts 狀態
  try {
    const historyStmts = [...priceHistoryMap.values()].map((item) =>
      env.DB.prepare(
        `INSERT INTO price_history (product_key, day, min_price, msrp, store_id, title, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(product_key, day) DO UPDATE SET
           min_price = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.min_price ELSE price_history.min_price END,
           store_id = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.store_id ELSE price_history.store_id END,
           updated_at = excluded.updated_at`
      ).bind(item.productKey, dateStr, item.price, item.msrp, item.storeId, item.title, iso)
    );
    const allBatch = [...historyStmts, ...alertUpdates];
    if (allBatch.length > 0) await env.DB.batch(allBatch);
  } catch {}

  return { checked, pushed };
}

// ============ 業務路由處理 ============
function sanitizeSearchKeyword(raw) {
  const kw = String(raw || "").trim().slice(0, 80);
  if (!kw) return { kw: "", invalid: false };
  // 攔截純符號無效查詢與常見注入試探字串，避免浪費上遊爬蟲與快取
  const hasWord = /[a-zA-Z0-9\u4e00-\u9fff]/.test(kw);
  const looksLikeInjection = /<script|<\/|javascript:|--|\bor\s+\d+\s*=\s*\d+/i.test(kw);
  if (!hasWord || looksLikeInjection) return { kw, invalid: true };
  return { kw, invalid: false };
}

async function handleCategory(catName, env, ctx) {
  const validCat = CATEGORY_RANK_SOURCES[catName] ? catName : "全部商品";
  const isHome = validCat === "全部商品";
  const cfg = CATEGORY_RANK_SOURCES[validCat];
  const perCateLim = cfg.pchome_cates.length >= 3 ? 5 : 7;

  const tasks = [
    ...cfg.pchome_cates.map((cid) => fetchPchomeCategoryRank(cid, perCateLim).then((arr) => ({ sid: "pchome", arr }))),
    fetchYahoo(cfg.yahoo_query, isHome ? 12 : 8, true).then((arr) => ({ sid: "yahoo", arr })),
    fetchEtmall(cfg.etmall_query, 6).then((arr) => ({ sid: "etmall", arr })),
    fetchEslite(cfg.eslite_query, 6, true).then((arr) => ({ sid: "eslite", arr })),
    fetchCarrefour(cfg.carrefour_query, 6).then((arr) => ({ sid: "carrefour", arr })),
  ];

  const settled = await Promise.all(tasks);
  const allRaw = [];
  const sources = { pchome: 0, yahoo: 0, etmall: 0, eslite: 0, carrefour: 0 };
  for (const r of settled) {
    sources[r.sid] = (sources[r.sid] || 0) + r.arr.length;
    allRaw.push(...r.arr);
  }

  let products = groupOffersIntoProducts(allRaw, validCat, validCat, isHome)
    .sort((a, b) => b.popularityScore - a.popularityScore || a.offers[0].price - b.offers[0].price)
    .slice(0, 30);

  products = await enrichAndRecordHistory(env, ctx, products);
  const { timeStr } = taipeiNow();
  return { mode: "category_popular", category: validCat, updatedAt: timeStr, sources, products };
}

async function handleSearch(keyword, env, ctx, recordHistory = true, opts = {}) {
  const allowFallback = opts.allowFallback !== false;
  const { kw, invalid } = sanitizeSearchKeyword(keyword);
  const { timeStr } = taipeiNow();
  if (!kw) return handleCategory("全部商品", env, ctx);
  if (invalid) {
    return {
      mode: "search",
      query: kw,
      fallbackUsed: null,
      updatedAt: timeStr,
      sources: { pchome: 0, yahoo: 0, etmall: 0, eslite: 0, carrefour: 0 },
      products: [],
    };
  }

  const runAll = async (qStr, lim) => {
    const [p, y, e, es, cf] = await Promise.all([
      fetchPchomeSearch(qStr, lim, "sale/dc"),
      fetchYahoo(qStr, lim, false),
      fetchEtmall(qStr, Math.min(lim, 8)),
      fetchEslite(qStr, Math.min(lim, 8), true),
      fetchCarrefour(qStr, Math.min(lim, 8)),
    ]);
    return {
      pchome: p,
      raw: [...p, ...y, ...e, ...es, ...cf],
      counts: { pchome: p.length, yahoo: y.length, etmall: e.length, eslite: es.length, carrefour: cf.length },
    };
  };

  const first = await runAll(kw, 9);
  const sources = { ...first.counts };
  let combinedRaw = first.raw;

  // 若 PChome 搜尋結果全被配件洗版（如 AirPods Pro），補抓高價排序主機（僅互動搜尋啟用）
  if (allowFallback) {
    const pchomeNonAcc = first.pchome.filter((o) => !isAccessoryTitle(o.name, kw));
    if (pchomeNonAcc.length === 0) {
      const pHigh = await fetchPchomeSearch(kw, 10, "prc/dc");
      const seenP = new Set(first.pchome.map((o) => o.id));
      const extraP = pHigh.filter((o) => !seenP.has(o.id) && !isAccessoryTitle(o.name, kw));
      if (extraP.length > 0) {
        combinedRaw = [...extraP, ...combinedRaw];
        sources.pchome += extraP.length;
      }
    }
  }

  let products = groupOffersIntoProducts(combinedRaw, kw, null, false);
  let fallbackUsed = null;

  const nonAccCount = products.filter((p) => !isAccessoryTitle(p.name, kw)).length;
  if (allowFallback && nonAccCount < 4) {
    const simplified = kw.replace(/\s+\d+(\.\d+)?$/, "").trim();
    if (simplified && simplified !== kw && simplified.length >= 2) {
      const second = await runAll(simplified, 6);
      if (second.raw.length > 0) {
        fallbackUsed = simplified;
        for (const k of Object.keys(sources)) sources[k] += second.counts[k] || 0;
        const seenUrls = new Set(products.flatMap((p) => p.offers.map((o) => o.url)));
        const extraRaw = second.raw.filter((o) => !seenUrls.has(o.url));
        const extraClean = groupOffersIntoProducts(extraRaw, simplified, null, false).filter(
          (p) => !isAccessoryTitle(p.name, simplified)
        );
        products = products.concat(extraClean.slice(0, 12));
      }
    }
  }

  products = products.slice(0, 40);
  if (recordHistory) products = await enrichAndRecordHistory(env, ctx, products);
  return { mode: "search", query: kw, fallbackUsed, updatedAt: timeStr, sources, products };
}

function jsonResp(obj, status = 200, request = null, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

async function checkEndpointCooldown(env, map, ep, colName, windowSec) {
  const now = Date.now();
  const memTs = map.get(ep) || 0;
  let lastTs = memTs;

  if (env && env.DB && colName) {
    try {
      const row = await env.DB.prepare(`SELECT ${colName} AS ts FROM push_subscriptions WHERE endpoint = ?`)
        .bind(ep)
        .first();
      if (row && row.ts) {
        const parsed = Date.parse(row.ts);
        if (Number.isFinite(parsed) && parsed > lastTs) lastTs = parsed;
      }
    } catch {}
  }

  const elapsedMs = now - lastTs;
  if (lastTs > 0 && elapsedMs < windowSec * 1000) {
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((windowSec * 1000 - elapsedMs) / 1000)) };
  }
  return { blocked: false, retryAfterSec: 0 };
}

async function recordEndpointCooldown(env, map, ep, colName, iso) {
  map.set(ep, Date.now());
  if (map.size > 500) {
    const firstKey = map.keys().next().value;
    if (firstKey) map.delete(firstKey);
  }
  if (env && env.DB && colName) {
    try {
      await env.DB.prepare(`UPDATE push_subscriptions SET ${colName} = ? WHERE endpoint = ?`).bind(iso, ep).run();
    } catch {}
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: getCorsHeaders(request) });
    }

    const url = new URL(request.url);
    const { timeStr, iso } = taipeiNow();

    if (url.pathname === "/api/health") {
      return jsonResp(
        {
          ok: true,
          runtime: "cloudflare-workers",
          version: "v5.1",
          hasDb: Boolean(env && env.DB),
          hasVapid: Boolean(env && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK),
          stores: ["pchome", "yahoo", "etmall", "eslite", "carrefour"],
          time: timeStr,
        },
        200,
        request
      );
    }

    // ---- Web Push 公鑰與訂閱管理 ----
    if (url.pathname === "/api/push/vapid-public-key") {
      return jsonResp({ publicKey: String((env && env.VAPID_PUBLIC_KEY) || "").trim() }, 200, request);
    }

    if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
      try {
        if (!env || !env.DB) return jsonResp({ ok: false, error: "雲端資料庫未啟用" }, 503, request);
        const body = await request.json();
        const ep = String(body.endpoint || "").trim();
        const p256dh = String((body.keys && body.keys.p256dh) || "").trim();
        const auth = String((body.keys && body.keys.auth) || "").trim();
        if (!isAllowedPushEndpoint(ep)) {
          return jsonResp({ ok: false, error: "不支援或無效的推播端點網址" }, 400, request);
        }
        if (!isValidP256dh(p256dh) || !isValidAuthSecret(auth)) {
          return jsonResp({ ok: false, error: "無效的 Web Push 金鑰格式" }, 400, request);
        }
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, updated_at = excluded.updated_at`
        )
          .bind(ep, p256dh, auth, String(request.headers.get("User-Agent") || "").slice(0, 160), iso, iso)
          .run();
        return jsonResp({ ok: true }, 200, request);
      } catch {
        return jsonResp({ ok: false, error: "訂閱儲存失敗，請稍後再試" }, 500, request);
      }
    }

    if (url.pathname === "/api/push/unsubscribe" && request.method === "POST") {
      try {
        if (!env || !env.DB) return jsonResp({ ok: false, error: "雲端資料庫未啟用" }, 503, request);
        const body = await request.json();
        const ep = String(body.endpoint || "").trim();
        if (!ep) return jsonResp({ ok: false, error: "缺少 endpoint 參數" }, 400, request);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM cloud_alerts WHERE endpoint = ?").bind(ep),
          env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(ep),
        ]);
        return jsonResp({ ok: true }, 200, request);
      } catch {
        return jsonResp({ ok: false, error: "退訂處理失敗，請稍後再試" }, 500, request);
      }
    }

    if (url.pathname === "/api/push/alerts") {
      try {
        if (!env || !env.DB) return jsonResp({ ok: false, error: "雲端資料庫未啟用" }, 503, request);
        if (request.method === "GET") {
          const ep = String(url.searchParams.get("endpoint") || "").trim();
          if (!ep) return jsonResp({ alerts: [] }, 200, request);
          const r = await env.DB.prepare("SELECT * FROM cloud_alerts WHERE endpoint = ? ORDER BY created_at DESC")
            .bind(ep)
            .all();
          return jsonResp({ alerts: r.results || [] }, 200, request);
        }
        if (request.method === "POST") {
          const b = await request.json();
          const ep = String(b.endpoint || "").trim();
          const productId = String(b.productId || "").trim().slice(0, 140);
          const rawKey = String(b.productKey || productId || "").trim();
          const normalizedKey = rawKey.replace(/^live-/, "").slice(0, 140);
          const targetPrice = Math.round(Number(b.targetPrice));
          const minDiscountPct = Math.round(Number(b.minDiscountPct ?? 5));

          if (!ep || !isAllowedPushEndpoint(ep)) {
            return jsonResp({ ok: false, error: "無效的推播端點" }, 400, request);
          }
          const subExists = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE endpoint = ?")
            .bind(ep)
            .first();
          if (!subExists) {
            return jsonResp({ ok: false, error: "此裝置尚未完成雲端推播訂閱" }, 403, request);
          }
          if (!productId || !normalizedKey) {
            return jsonResp({ ok: false, error: "缺少商品識別碼" }, 400, request);
          }
          if (!Number.isFinite(targetPrice) || targetPrice < 1 || targetPrice > 9999999) {
            return jsonResp({ ok: false, error: "目標價格必須介於 1 至 9,999,999 元之間" }, 400, request);
          }
          if (!Number.isFinite(minDiscountPct) || minDiscountPct < 1 || minDiscountPct > 90) {
            return jsonResp({ ok: false, error: "特價降幅門檻必須介於 1% 至 90% 之間" }, 400, request);
          }

          const id = `${ep}::${productId}`;
          const existing = await env.DB.prepare("SELECT id FROM cloud_alerts WHERE id = ? AND endpoint = ?")
            .bind(id, ep)
            .first();
          if (!existing) {
            const cntRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM cloud_alerts WHERE endpoint = ?")
              .bind(ep)
              .first();
            if (Number((cntRow && cntRow.cnt) || 0) >= 30) {
              return jsonResp({ ok: false, error: "單一裝置最多可追蹤 30 項雲端商品提醒" }, 400, request);
            }
          }

          await env.DB.prepare(
            `INSERT INTO cloud_alerts (id, endpoint, product_id, product_key, product_name, query_keyword, image_url, target_price, enable_target, enable_deal, min_discount_pct, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               product_key = excluded.product_key,
               target_price = excluded.target_price,
               enable_target = excluded.enable_target,
               enable_deal = excluded.enable_deal,
               min_discount_pct = excluded.min_discount_pct,
               product_name = excluded.product_name,
               query_keyword = excluded.query_keyword`
          )
            .bind(
              id,
              ep,
              productId,
              normalizedKey,
              String(b.productName || "").slice(0, 140),
              String(b.queryKeyword || b.productName || "").slice(0, 80),
              String(b.imageUrl || "").slice(0, 500),
              targetPrice,
              b.enableTarget ? 1 : 0,
              b.enableDeal ? 1 : 0,
              minDiscountPct,
              iso
            )
            .run();
          return jsonResp({ ok: true, id }, 200, request);
        }
        if (request.method === "DELETE") {
          const id = String(url.searchParams.get("id") || "").trim();
          const ep = String(url.searchParams.get("endpoint") || "").trim();
          if (!id || !ep) {
            return jsonResp({ ok: false, error: "缺少 id 或 endpoint 參數" }, 400, request);
          }
          await env.DB.prepare("DELETE FROM cloud_alerts WHERE id = ? AND endpoint = ?").bind(id, ep).run();
          return jsonResp({ ok: true }, 200, request);
        }
        return jsonResp({ ok: false, error: "Method Not Allowed" }, 405, request);
      } catch {
        return jsonResp({ ok: false, error: "追蹤規則同步失敗，請稍後再試" }, 500, request);
      }
    }

    if (url.pathname === "/api/push/test" && request.method === "POST") {
      try {
        if (!env || !env.DB) return jsonResp({ ok: false, error: "雲端資料庫未啟用" }, 503, request);
        const b = await request.json();
        const ep = String(b.endpoint || "").trim();
        if (!ep || !isAllowedPushEndpoint(ep)) {
          return jsonResp({ ok: false, error: "無效的推播端點" }, 400, request);
        }
        const row = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ?")
          .bind(ep)
          .first();
        if (!row) return jsonResp({ ok: false, error: "尚未找到此裝置的推播訂閱" }, 404, request);

        const cd = await checkEndpointCooldown(env, TEST_PUSH_RATE_MAP, ep, "last_test_at", 30);
        if (cd.blocked) {
          return jsonResp(
            { ok: false, error: `測試推播過於頻繁，請於 ${cd.retryAfterSec} 秒後再試`, retryAfterSec: cd.retryAfterSec },
            429,
            request
          );
        }
        await recordEndpointCooldown(env, TEST_PUSH_RATE_MAP, ep, "last_test_at", iso);

        // 忽略客戶端任意 title/body/url，固定發送安全測試通知
        const res = await sendWebPush(
          row,
          {
            title: "🔔 PriceRadar 雲端背景推播驗證成功！",
            body: "即使關閉網頁，當追蹤商品降價或特價時也會即時推播通知您。",
            url: SITE_URL,
            icon: SITE_ICON,
            tag: "priceradar-test-" + Date.now(),
          },
          env
        );
        return jsonResp(
          res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: "推播發送失敗，請重新訂閱" },
          res.ok ? 200 : 502,
          request
        );
      } catch {
        return jsonResp({ ok: false, error: "推播測試失敗，請稍後再試" }, 500, request);
      }
    }

    if (url.pathname === "/api/push/run-check" && request.method === "POST") {
      try {
        if (!env || !env.DB) return jsonResp({ ok: false, error: "雲端資料庫未啟用" }, 503, request);
        let b = {};
        try {
          b = await request.json();
        } catch {
          return jsonResp({ ok: false, error: "請提供有效的裝置推播端點" }, 400, request);
        }
        const ep = String(b.endpoint || "").trim();
        if (!ep || !isAllowedPushEndpoint(ep)) {
          return jsonResp({ ok: false, error: "請先啟用雲端推播後再執行巡檢" }, 400, request);
        }
        const subRow = await env.DB.prepare("SELECT endpoint FROM push_subscriptions WHERE endpoint = ?")
          .bind(ep)
          .first();
        if (!subRow) {
          return jsonResp({ ok: false, error: "此裝置尚未註冊雲端推播訂閱" }, 403, request);
        }

        const cd = await checkEndpointCooldown(env, RUN_CHECK_RATE_MAP, ep, "last_check_at", 180);
        if (cd.blocked) {
          return jsonResp(
            {
              ok: true,
              cooledDown: true,
              retryAfterSec: cd.retryAfterSec,
              checked: 0,
              triggered: 0,
              pushed: 0,
              time: timeStr,
            },
            200,
            request
          );
        }
        await recordEndpointCooldown(env, RUN_CHECK_RATE_MAP, ep, "last_check_at", iso);

        const summary = await runBackgroundAlertCheck(env, { endpoint: ep, maxAlerts: 5, maxKeywords: 3 });
        return jsonResp(
          {
            ok: true,
            cooledDown: false,
            checked: summary.checked,
            triggered: summary.pushed,
            pushed: summary.pushed,
            time: timeStr,
          },
          200,
          request
        );
      } catch {
        return jsonResp({ ok: false, error: "雲端巡檢暫時無法完成，請稍後再試" }, 500, request);
      }
    }

    if (url.pathname === "/api/history") {
      if (request.method !== "GET") return jsonResp({ error: "Method Not Allowed" }, 405, request);
      const key = String(url.searchParams.get("key") || "").trim().replace(/^live-/, "");
      if (!key || !env || !env.DB) return jsonResp({ key, history: [] }, 200, request);
      try {
        const r = await env.DB.prepare(
          "SELECT day, min_price AS price, store_id AS storeId FROM price_history WHERE product_key = ? ORDER BY day DESC LIMIT 90"
        )
          .bind(key)
          .all();
        const history = (r.results || []).reverse();
        return jsonResp({ key, history }, 200, request);
      } catch {
        return jsonResp({ key, history: [] }, 200, request);
      }
    }

    // ---- 即時分類與搜尋（僅限 GET）----
    if (url.pathname !== "/api/category" && url.pathname !== "/api/search") {
      return jsonResp({ error: "Not Found" }, 404, request);
    }
    if (request.method !== "GET") {
      return jsonResp({ error: "Method Not Allowed" }, 405, request);
    }

    const refresh = url.searchParams.get("refresh") === "1";
    const isSearch = url.pathname === "/api/search";
    const rawQ = isSearch ? String(url.searchParams.get("q") || "").trim().slice(0, 80) : "";
    const isEmptySearch = isSearch && !rawQ;
    const rawCat = String(url.searchParams.get("name") || "全部商品").trim();
    const validCat = CATEGORY_RANK_SOURCES[rawCat] ? rawCat : "全部商品";

    const cache = caches.default;
    const cacheKey = new Request(
      url.origin +
        (isSearch && !isEmptySearch
          ? `/api/search?v51&q=${encodeURIComponent(rawQ.toLowerCase())}`
          : `/api/category?v51&name=${encodeURIComponent(isEmptySearch ? "全部商品" : validCat)}`),
      { method: "GET" }
    );

    if (!refresh) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        // 動態覆寫允許來源標頭，避免不同 Origin 快取互相衝突
        const res = new Response(cached.body, cached);
        const cors = getCorsHeaders(request);
        for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
        return res;
      }
    }

    const payload =
      isSearch && !isEmptySearch
        ? await handleSearch(rawQ, env, ctx, true)
        : await handleCategory(isEmptySearch ? "全部商品" : validCat, env, ctx);

    const hasProducts = Array.isArray(payload.products) && payload.products.length > 0;
    const response = jsonResp(
      payload,
      200,
      request,
      hasProducts ? { "Cache-Control": "public, max-age=180" } : { "Cache-Control": "no-store" }
    );
    if (hasProducts) {
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }
    return response;
  },

  // Cloudflare Workers Cron Trigger：每 3 小時自動於雲端巡檢追蹤商品價格並發送 Web Push
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runBackgroundAlertCheck(env, { maxAlerts: 24, maxKeywords: 5 }));
  },
};
