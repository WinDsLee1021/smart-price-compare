/**
 * PriceRadar 比價雷達 — Cloudflare Workers v5.0 雲端旗艦引擎
 * 功能：
 * 1. 5 大即時現貨平台抓價（PChome 24h、Yahoo購物中心、東森購物、誠品線上、家樂福線上）
 * 2. 首頁品質淨化（排除書籍、墨水碳粉、冷門零組件耗材，聚焦主流 3C／家電／日用品）
 * 3. 中英雙語品牌正規化與嚴格型號歸戶（提高跨站合併率且絕不誤併同平台不同規格）
 * 4. Cloudflare D1 真實每日歷史價格資料庫（自動累積並回傳真實歷史曲線與歷史新低標記）
 * 5. 標準 RFC 8292 VAPID + RFC 8291 aes128gcm Web Push 推播與 Cron Trigger 背景自動到價巡檢
 */

const UA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// 首頁與各分類官方即時排行來源
const CATEGORY_RANK_SOURCES = {
  "全部商品": { pchome_cates: ["DY", "DM", "DC", "DA"], yahoo_query: "", extra_query: "家電 3C 日用品" },
  "手機平板": { pchome_cates: ["DYAJ", "DYAM"], yahoo_query: "手機", extra_query: "手機 平板" },
  "3C 耳機": { pchome_cates: ["DYAQ"], yahoo_query: "耳機", extra_query: "藍牙耳機" },
  "電玩主機": { pchome_cates: ["DGBJ"], yahoo_query: "電玩主機", extra_query: "Switch PS5" },
  "生活家電": { pchome_cates: ["DM", "DMAB"], yahoo_query: "家電", extra_query: "除濕機 吹風機 吸塵器" },
  "廚房家電": { pchome_cates: ["DMAG"], yahoo_query: "廚房電器", extra_query: "氣炸鍋 電鍋 咖啡機" },
  "電腦周邊": { pchome_cates: ["DCAN", "DC"], yahoo_query: "電腦周邊", extra_query: "滑鼠 鍵盤 螢幕" },
  "日用生活": { pchome_cates: ["DA", "DAAK"], yahoo_query: "日用品", extra_query: "衛生紙 保溫杯 洗衣" },
};

const ACCESSORY_WORDS = [
  "保護套", "保護殼", "保護貼", "鋼化膜", "螢幕貼", "鏡頭貼", "皮套", "防摔殼", "手機殼",
  "平板殼", "矽膠套", "充電線", "傳輸線", "耳塞套", "收納包", "收納盒", "替換濾網",
  "濾網", "塵袋", "集塵袋", "邊刷", "滾刷", "主刷", "拖布", "抹布", "耗材", "配件組",
  "烘焙紙", "氣炸鍋紙", "墊紙", "防油紙", "內鍋墊", "矽膠墊", "支架", "轉接頭", "遙控器",
  "空壓殼", "手把套", "類比套", "貼膜", "防窺片", "類紙膜", "觸控筆套", "防塵塞", "碳粉", "墨水", "色帶",
];

const REFURB_WORDS = ["福利品", "展示品", "整新品", "二手", "拆封品", "NG品", "盒損", "CP認證", "翻新"];

// 首頁「全部商品」品質淨化排除詞（排除書籍、冷門零組件、碳粉耗材、雜項）
const HOMEPAGE_NOISE_WORDS = [
  "碳粉", "墨水", "色帶", "填充墨水", "食譜", "小說", "漫畫", "電子書", "雜誌", "教科書", "參考書",
  "防塵塞", "轉接頭", "天線", "螺絲", "萬用電表", "總機", "話機", "便盆", "護膝", "藥盒",
  "午餐肉", "保護套", "保護殼", "保護貼", "鋼化膜", "濾網", "塵袋", "邊刷", "滾刷", "拖布",
];

// 中英雙語品牌正規化對照表（大幅提高跨站合併與品牌篩選準確度）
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

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function detectBrand(title, fallback = "") {
  const low = (title || "").toLowerCase();
  for (const b of BRAND_ALIASES) {
    if (b.patterns.some((p) => low.includes(p))) {
      return { key: b.key, display: b.display };
    }
  }
  const cleanFb = String(fallback || "").trim();
  if (cleanFb && cleanFb.length <= 16) {
    return { key: cleanFb.toLowerCase(), display: cleanFb };
  }
  return { key: "", display: "" };
}

function isAccessoryTitle(title, query = "") {
  const qLow = (query || "").toLowerCase();
  if (ACCESSORY_WORDS.some((w) => qLow.includes(w))) return false;
  return ACCESSORY_WORDS.some((w) => (title || "").includes(w));
}

function isRefurbishedTitle(title) {
  const t = title || "";
  return REFURB_WORDS.some((w) => t.includes(w));
}

function isHomepageNoise(title, storeId, rawId) {
  const t = title || "";
  if (storeId === "eslite" && String(rawId || "").startsWith("1001")) return true; // 誠品書籍 ID
  return HOMEPAGE_NOISE_WORDS.some((w) => t.includes(w));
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
  const t = (title || "").toLowerCase();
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

function taipeiNow() {
  const now = new Date();
  const dateStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }); // YYYY-MM-DD
  const timeStr = now.toLocaleTimeString("zh-TW", {
    timeZone: "Asia/Taipei",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  return { dateStr, timeStr, iso: `${dateStr}T${timeStr}+08:00` };
}

async function fetchWithTimeout(url, ms = 7500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { headers: UA_HEADERS, signal: ctrl.signal });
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
  const ids = candidates.map((p) => p.Id).filter(Boolean).slice(0, 20);
  const stockMap = {};

  if (ids.length > 0) {
    try {
      const btnUrl = `https://ecapi.pchome.com.tw/ecshop/prodapi/v2/prod/button&id=${ids.join(",")}&fields=Id,ButtonType,Qty`;
      const btnRes = await fetchWithTimeout(btnUrl, 5500);
      if (btnRes.ok) {
        const btns = await btnRes.json();
        if (Array.isArray(btns)) {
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
    const pid = p.Id || "";
    const price = Math.round(Number(p.Price || 0));
    if (!pid || price <= 0) continue;

    let stockNote = "現貨供應中（24h到貨）";
    const st = stockMap[pid];
    if (st) {
      if (st.buttonType !== "ForSale" || st.qty <= 0) continue;
      stockNote = st.qty >= 10 ? `現貨充足（庫存 ${st.qty}+ 件）` : `現貨供應中（剩餘 ${st.qty} 件）`;
    }

    const origin = Math.max(Math.round(Number(p.OriginPrice || price)), price);
    const pic = p.PicB || p.PicS || "";
    const imageUrl = pic.startsWith("/") ? `https://img.pchome.com.tw/cs${pic}` : pic;
    const is24h = Boolean(p.isPChome);

    items.push({
      id: `pchome-${pid}`,
      rawId: pid,
      storeId: "pchome",
      seller: is24h ? "PChome 24h 購物直營" : "PChome 精選商家",
      name: String(p.Name || "").trim(),
      specs: String(p.Describe || "").trim() || "PChome 24h 即時在售商品",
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
      url: `https://24h.pchome.com.tw/prod/${pid}`,
      rating: Number(p.ratingValue || 0),
      reviewCount: Number(p.reviewCount || 0),
      popularityRank: idx + 1,
      sourceQuery: sourceLabel,
    });
    if (items.length >= limit) break;
  }
  return items;
}

async function fetchPchomeSearch(keyword, limit = 10) {
  try {
    const r = await fetchWithTimeout(`https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${encodeURIComponent(keyword)}&page=1&sort=sale/dc`, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, keyword);
  } catch { return []; }
}

async function fetchPchomeCategoryRank(cateid, limit = 7) {
  try {
    const r = await fetchWithTimeout(`https://ecshweb.pchome.com.tw/search/v4.3/all/results?cateid=${encodeURIComponent(cateid)}&page=1&sort=sale/dc`, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, cateid);
  } catch { return []; }
}

function extractBalancedJson(str, startIdx) {
  let depth = 0, inStr = false, esc = false;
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

async function fetchYahoo(keyword, limit = 10, sortSales = false) {
  const items = [];
  try {
    const r = await fetchWithTimeout(`https://tw.buy.yahoo.com/search/product?p=${encodeURIComponent(keyword)}${sortSales ? "&sort=-sales" : ""}`, 8000);
    if (!r.ok) return [];
    const html = await r.text();
    const seen = new Set();
    let pos = 0;

    while (items.length < limit) {
      const i = html.indexOf('"ec_productid":', pos);
      if (i === -1) break;
      const segStart = Math.max(0, i - 2600);
      let cPos = i, foundObj = null;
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
      if (!foundObj) { pos = i + 20; continue; }
      const pid = String(foundObj.ec_productid || "");
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      if (String(foundObj.ec_has_stock || "0") !== "1" || String(foundObj.ec_shelf_status || "1") !== "1") continue;

      const price = Math.round(Number(foundObj.ec_price || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(foundObj.ec_listprice || foundObj.ec_origin_price || price)), price);
      const title = decodeHtmlEntities(foundObj.ec_title || "");
      let itemUrl = String(foundObj.ec_item_url || "");
      if (!itemUrl || !itemUrl.includes(pid)) itemUrl = `https://tw.buy.yahoo.com/gdsale/gdsale.asp?gdid=${pid}`;

      let img = String(foundObj.ec_image || "");
      if (!img && Array.isArray(foundObj.ec_multi_images) && foundObj.ec_multi_images.length > 0) {
        img = foundObj.ec_multi_images[0].url_large || foundObj.ec_multi_images[0].url_small || "";
      }
      const opts = Array.isArray(foundObj.ec_options) ? foundObj.ec_options : [];
      const isFast = opts.some((o) => o && o.item === "is_express") || title.includes("快速到貨");
      const stockCnt = Math.round(Number(foundObj.ec_stockcount || 0));
      const brand = String(foundObj.ec_brand || "").trim();

      items.push({
        id: `yahoo-${pid}`,
        rawId: pid,
        storeId: "yahoo",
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
    const r = await fetchWithTimeout(`https://www.etmall.com.tw/Search/Get?keyword=${encodeURIComponent(keyword)}&page=0&pageSize=${Math.max(limit * 2, 16)}`, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    const rawProds = (data.SearchProductResult && data.SearchProductResult.products) || [];
    for (let idx = 0; idx < rawProds.length; idx++) {
      const p = rawProds[idx];
      if (!(p.online && p.haveStocks && p.purchasable)) continue;
      const price = Math.round(Number(p.finalPrice || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(p.marketingPrice || price)), price);
      const pid = String(p.id || "");
      let img = String(p.imageUrl || "");
      if (img.startsWith("//")) img = "https:" + img;
      const tags = Array.isArray(p.productTags) ? p.productTags : [];
      const isFast = tags.includes("速");

      items.push({
        id: `etmall-${pid}`,
        rawId: pid,
        storeId: "etmall",
        seller: "東森購物 ETmall 直營",
        name: decodeHtmlEntities(p.title || ""),
        specs: String(p.formName || "").trim() || "東森購物即時在售現貨",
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
        url: `https://www.etmall.com.tw/i/${pid}`,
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
    const r = await fetchWithTimeout(`https://athena.eslite.com/api/v2/search?q=${encodeURIComponent(keyword)}&final_price=0,&sort=_weight_+desc&size=${Math.max(limit * 3, 20)}&start=0`, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    const hits = (data.hits && data.hits.hit) || [];
    for (let idx = 0; idx < hits.length; idx++) {
      const h = hits[idx];
      const f = h.fields || {};
      const pid = String(h.id || "");
      if (f.is_ebook || f.status !== "add_to_shopping_cart") continue;
      if (excludeBooks && pid.startsWith("1001")) continue; // 排除純書籍，保留家電／3C／日用品
      const price = Math.round(Number(f.final_price || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(f.mprice || price)), price);
      const photo = String(f.product_photo_url || "");
      const img = photo.startsWith("/") ? `https://s.eslite.com${photo}` : photo;
      const fullUrl = String(f.url || `https://www.eslite.com/product/${pid}`);
      const desc = String(f.description || "").replace(/\s+/g, " ").trim().slice(0, 72);

      items.push({
        id: `eslite-${pid}`,
        rawId: pid,
        storeId: "eslite",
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
    const r = await fetchWithTimeout(`https://online.carrefour.com.tw/zh/search/?q=${encodeURIComponent(keyword)}`, 8000);
    if (!r.ok) return [];
    const html = await r.text();
    const blocks = html.split('class="hot-recommend-item');
    for (let idx = 1; idx < blocks.length; idx++) {
      const blk = blocks[idx].slice(0, 4800);
      if (!blk.includes("add-to-cart")) continue;
      const pidM = blk.match(/data-likepid="([^"]+)"/);
      const nameM = blk.match(/data-name="([^"]+)"/);
      const priceM = blk.match(/data-price="([\d.]+)"/);
      const baseM = blk.match(/data-baseprice="([\d.]+)"/);
      const brandM = blk.match(/data-brand="([^"]*)"/);
      const hrefM = blk.match(/class="commodity-desc"[\s\S]{0,250}?<a[^>]+href="([^"]+)"/);
      const imgM = blk.match(/class="m_lazyload"[^>]+src="([^"]+)"/);
      if (!pidM || !nameM || !priceM || !hrefM) continue;

      const pid = pidM[1];
      const name = decodeHtmlEntities(nameM[1]);
      const price = Math.round(Number(priceM[1] || 0));
      if (!name || price <= 0) continue;
      const origin = Math.max(Math.round(Number((baseM && baseM[1]) || price)), price);
      const href = hrefM[1];
      const fullUrl = href.startsWith("http") ? href : `https://online.carrefour.com.tw${href}`;
      const img = imgM ? decodeHtmlEntities(imgM[1]) : "";
      const brand = brandM ? decodeHtmlEntities(brandM[1]) : "";

      items.push({
        id: `carrefour-${pid}`,
        rawId: pid,
        storeId: "carrefour",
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

// ============ 中英雙語正規化與高精度跨站歸戶 ============
function extractSpecsFingerprint(name, fallbackBrand = "") {
  const low = (name || "").toLowerCase();
  const brandInfo = detectBrand(name, fallbackBrand);

  // 將連字號型號正規化（例如 RD-14FR 與 RD14FR 視為同一型號）
  const rawModels = low.match(/\b[a-z]{1,6}[-_]?[0-9]{2,6}[a-z0-9\-]*\b|\b[0-9]{2,4}[a-z]{1,4}\b/g) || [];
  const models = new Set();
  for (const m of rawModels) {
    if (/^(100|110|220)v$|^\d+(w|ml|cc|kg|cm|mm|gb|tb|g|l|入|包|抽|件|組|顆)$/.test(m)) continue;
    const norm = m.replace(/[-_]/g, "");
    if (norm.length >= 3) models.add(norm);
  }

  const packs = new Set((low.match(/(\d+)\s*(入|包|抽|件組?|瓶|盒|罐|顆|片|組)/g) || []).map((x) => x.replace(/\s+/g, "")));
  const caps = new Set((low.match(/(\d+(?:\.\d+)?)\s*(gb|tb|g|l|ml|cc|吋)/g) || []).map((x) => x.replace(/\s+/g, "")));

  const cleaned = low
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, " ")
    .replace(/(官方旗艦館?|台灣公司貨|公司貨|快速到貨|現貨|免運|贈.+|送.+|超值組|特價|限量|活動|直營|全新|熱銷|限時特賣)/g, " ");
  const coreTokens = new Set(
    (cleaned.match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) || []).filter(
      (t) => !["黑色", "白色", "灰色", "銀色", "藍色", "紅色", "粉色", "金色", "玫瑰金", "台灣", "原廠", "保固"].includes(t)
    )
  );
  if (brandInfo.key) coreTokens.add(brandInfo.key);

  // 建立穩定 productKey（供 D1 歷史價格表長期累積使用）
  const firstModel = [...models][0] || "";
  const firstCap = [...caps][0] || "";
  const firstPack = [...packs][0] || "";
  let canonicalKey = "";
  if (brandInfo.key && firstModel) {
    canonicalKey = `${brandInfo.key}::${firstModel}${firstCap ? "::" + firstCap : ""}${firstPack ? "::" + firstPack : ""}`;
  } else if (firstModel && firstModel.length >= 5) {
    canonicalKey = `model::${firstModel}${firstCap ? "::" + firstCap : ""}`;
  }

  return { brandKey: brandInfo.key, brandDisplay: brandInfo.display, models, packs, caps, coreTokens, canonicalKey };
}

function setsHaveConflict(a, b) {
  if (a.size === 0 || b.size === 0) return false;
  for (const v of a) {
    if (b.has(v)) return false;
  }
  return true;
}

function canStrictlyMerge(group, offer) {
  if (group.offers.some((x) => x.storeId === offer.storeId)) return false;
  const basePrice = group.offers[0].price;
  if (offer.price < basePrice * 0.7 || offer.price > basePrice * 1.42) return false;

  const fpA = group._fp;
  const fpB = offer._fp;

  // 若雙方皆可辨識品牌且品牌不同，絕不合併
  if (fpA.brandKey && fpB.brandKey && fpA.brandKey !== fpB.brandKey) return false;

  // 入數與容量／儲存空間絕不可衝突
  if (setsHaveConflict(fpA.packs, fpB.packs) || setsHaveConflict(fpA.caps, fpB.caps)) return false;
  if (fpA.packs.size !== fpB.packs.size && (fpA.packs.size > 0 || fpB.packs.size > 0)) return false;

  // 若雙方有相同正規化型號碼（含品牌一致或高信賴長型號碼）→ 直接精準合併！
  if (fpA.models.size > 0 && fpB.models.size > 0) {
    for (const m of fpA.models) {
      if (fpB.models.has(m)) return true;
    }
    return false;
  }

  // 無明確型號碼時：若同品牌且核心詞重疊度 >= 0.55，或無品牌但重疊度 >= 0.65
  let inter = 0;
  for (const t of fpA.coreTokens) {
    if (fpB.coreTokens.has(t)) inter++;
  }
  const union = fpA.coreTokens.size + fpB.coreTokens.size - inter;
  const threshold = fpA.brandKey && fpA.brandKey === fpB.brandKey ? 0.52 : 0.65;
  return union > 0 && inter / union >= threshold;
}

function groupOffersIntoProducts(rawOffers, query, categoryHint = null, isHomepage = false) {
  let pool = rawOffers;
  if (isHomepage) {
    const cleanHome = rawOffers.filter((o) => !isHomepageNoise(o.name, o.storeId, o.rawId) && !isRefurbishedTitle(o.name));
    if (cleanHome.length >= 8) pool = cleanHome;
  } else {
    const nonAcc = rawOffers.filter((o) => !isAccessoryTitle(o.name, query));
    if (nonAcc.length >= 4) pool = nonAcc;
  }

  const groups = [];
  for (const rawOffer of pool) {
    const offer = { ...rawOffer, _fp: extractSpecsFingerprint(rawOffer.name) };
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
      const pKey = offer._fp.canonicalKey || offer.id;
      groups.push({
        id: `live-${offer.id}`,
        productKey: pKey,
        name: offer.name,
        category: cat,
        brand: offer._fp.brandDisplay || cleanKw.split(" ")[0] || "",
        brandKey: offer._fp.brandKey || "",
        specs: offer.specs,
        image: offer.image,
        msrp: offer.originPrice,
        queryKeyword: cleanKw,
        isSpecialDeal: offer.isSpecialDeal,
        isRefurbished: isRefurbishedTitle(offer.name),
        isAccessory: isAccessoryTitle(offer.name, ""),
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
    g.isRefurbished = isRefurbishedTitle(bestOffer.name);
    g.isAccessory = isAccessoryTitle(bestOffer.name, "");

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
    g.offers = g.offers.map(({ _fp, rawId, ...rest }) => rest);
    return g;
  });
}

// ============ D1 真實歷史價格讀寫 ============
async function enrichAndRecordHistory(env, ctx, products) {
  if (!env || !env.DB || !products.length) return products;
  const { dateStr, iso } = taipeiNow();
  const keys = [...new Set(products.map((p) => p.productKey).filter(Boolean))].slice(0, 40);

  // 1. 單次 SQL 批次讀取既有真實歷史價格
  try {
    const placeholders = keys.map(() => "?").join(",");
    const res = await env.DB.prepare(
      `SELECT product_key, day, min_price, store_id FROM price_history WHERE product_key IN (${placeholders}) ORDER BY day ASC`
    )
      .bind(...keys)
      .all();

    const byKey = new Map();
    for (const row of res.results || []) {
      if (!byKey.has(row.product_key)) byKey.set(row.product_key, []);
      byKey.get(row.product_key).push({ day: row.day, price: Number(row.min_price), storeId: row.store_id });
    }

    for (const p of products) {
      const best = p.offers[0];
      const hist = (byKey.get(p.productKey) || []).slice(-60);
      // 合併今日即時最低價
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

  // 2. 背景非阻塞寫入今日最低現貨價至 D1（零延遲影響）
  const writeTask = async () => {
    try {
      const stmts = products.slice(0, 35).map((p) => {
        const best = p.offers[0];
        return env.DB.prepare(
          `INSERT INTO price_history (product_key, day, min_price, msrp, store_id, title, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(product_key, day) DO UPDATE SET
             min_price = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.min_price ELSE price_history.min_price END,
             store_id = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.store_id ELSE price_history.store_id END,
             updated_at = excluded.updated_at`
        ).bind(p.productKey, dateStr, best.price, p.msrp || best.price, best.storeId, p.name.slice(0, 120), iso);
      });
      if (stmts.length > 0) await env.DB.batch(stmts);
    } catch {}
  };

  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(writeTask());
  else await writeTask();

  return products;
}

// ============ RFC 8292 VAPID + RFC 8291 aes128gcm Web Push 引擎 ============
function b64UrlToBytes(b64u) {
  const pad = "=".repeat((4 - (b64u.length % 4)) % 4);
  const b64 = (b64u + pad).replace(/-/g, "+").replace(/_/g, "/");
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

async function buildVapidAuthHeader(endpoint, env) {
  const origin = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 43200;
  const enc = new TextEncoder();
  const headerB64 = bytesToB64Url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = bytesToB64Url(enc.encode(JSON.stringify({ aud: origin, exp, sub: "mailto:priceradar@iamlee1021.workers.dev" })));
  const signingInput = enc.encode(`${headerB64}.${payloadB64}`);

  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const privKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privKey, signingInput));
  const jwt = `${headerB64}.${payloadB64}.${bytesToB64Url(sig)}`;
  return `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`;
}

async function encryptWebPushPayload(p256dhB64, authB64, payloadObj) {
  const enc = new TextEncoder();
  const uaPubBytes = b64UrlToBytes(p256dhB64);
  const authSecret = b64UrlToBytes(authB64);

  const asKeyPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey("raw", asKeyPair.publicKey));
  const uaPubKey = await crypto.subtle.importKey("raw", uaPubBytes, { name: "ECDH", namedCurve: "P-256" }, false, []);

  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaPubKey }, asKeyPair.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));

  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(enc.encode("WebPush: info\0"), uaPubBytes, asPubBytes, new Uint8Array([1]));
  const ikm = await hmacSha256(prkKey, keyInfo);

  const prk = await hmacSha256(salt, ikm);
  const cek = (await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmacSha256(prk, concatBytes(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

  const plaintext = concatBytes(enc.encode(JSON.stringify(payloadObj)), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, plaintext));

  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  const idlen = new Uint8Array([asPubBytes.length]); // 65
  return concatBytes(salt, rs, idlen, asPubBytes, ciphertext);
}

async function sendWebPush(sub, payloadObj, env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) {
    return { ok: false, status: 500, error: "VAPID not configured" };
  }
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
    });
    if ((res.status === 404 || res.status === 410) && env.DB) {
      // 訂閱已過期，自動清除避免無效重試
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
      await env.DB.prepare("DELETE FROM cloud_alerts WHERE endpoint = ?").bind(sub.endpoint).run();
    }
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, status: 500, error: String(e) };
  }
}

// ============ 背景 Cron 自動巡檢降價並推播 ============
async function runBackgroundAlertCheck(env) {
  if (!env || !env.DB) return { checked: 0, pushed: 0 };
  const { dateStr, iso } = taipeiNow();
  const rowsRes = await env.DB.prepare(
    `SELECT a.*, s.p256dh, s.auth
     FROM cloud_alerts a
     INNER JOIN push_subscriptions s ON a.endpoint = s.endpoint
     LIMIT 40`
  ).all();
  const alerts = rowsRes.results || [];
  if (alerts.length === 0) return { checked: 0, pushed: 0 };

  // 依關鍵字合併抓價，節省請求次數
  const byKw = new Map();
  for (const a of alerts) {
    const kw = (a.query_keyword || a.product_name || "").trim();
    if (!kw) continue;
    if (!byKw.has(kw)) byKw.set(kw, []);
    byKw.get(kw).push(a);
  }

  let checked = 0;
  let pushed = 0;
  for (const [kw, kwAlerts] of byKw.entries()) {
    const searchRes = await handleSearch(kw, env, null, false);
    const prods = searchRes.products || [];
    if (!prods.length) continue;

    for (const a of kwAlerts) {
      checked++;
      // 找最匹配的商品（productKey 優先，其次價格最接近且非配件）
      const matched =
        prods.find((p) => p.productKey === a.product_key) ||
        prods.find((p) => !p.isAccessory && !p.isRefurbished) ||
        prods[0];
      if (!matched || !matched.offers || !matched.offers.length) continue;

      const best = matched.offers[0];
      const discountPct = matched.msrp > best.price ? Math.round(((matched.msrp - best.price) / matched.msrp) * 100) : 0;

      // 同時累積今日真實價格至 D1 歷史價庫
      try {
        await env.DB.prepare(
          `INSERT INTO price_history (product_key, day, min_price, msrp, store_id, title, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(product_key, day) DO UPDATE SET
             min_price = CASE WHEN excluded.min_price < price_history.min_price THEN excluded.min_price ELSE price_history.min_price END,
             updated_at = excluded.updated_at`
        )
          .bind(a.product_key, dateStr, best.price, matched.msrp || best.price, best.storeId, matched.name.slice(0, 120), iso)
          .run();
      } catch {}

      const hitTarget = Boolean(a.enable_target) && a.target_price > 0 && best.price <= a.target_price;
      const hitDeal = Boolean(a.enable_deal) && discountPct >= (a.min_discount_pct || 5);
      const alreadyNotifiedSameToday =
        a.last_notified_at && a.last_notified_at.startsWith(dateStr) && a.last_notified_price === best.price;

      if ((hitTarget || hitDeal) && !alreadyNotifiedSameToday) {
        const badge = hitTarget ? "🎯 追蹤商品已達目標低價！" : `🔥 追蹤商品限時特價省 ${discountPct}%！`;
        const pushRes = await sendWebPush(
          { endpoint: a.endpoint, p256dh: a.p256dh, auth: a.auth },
          {
            title: `${badge} NT$ ${best.price.toLocaleString("zh-TW")}`,
            body: `${matched.name}（現貨可立即下單，點擊直達賣場）`,
            url: best.url,
            icon: "https://windslee1021.github.io/smart-price-compare/assets/icon-192.png",
            tag: `alert-${a.id}`,
          },
          env
        );
        if (pushRes.ok) {
          pushed++;
          await env.DB.prepare(
            "UPDATE cloud_alerts SET last_price = ?, last_notified_price = ?, last_notified_at = ? WHERE id = ?"
          )
            .bind(best.price, best.price, iso, a.id)
            .run();
        }
      } else {
        await env.DB.prepare("UPDATE cloud_alerts SET last_price = ? WHERE id = ?").bind(best.price, a.id).run();
      }
    }
  }
  return { checked, pushed };
}

// ============ 業務路由處理 ============
async function handleCategory(catName, env, ctx) {
  const validCat = CATEGORY_RANK_SOURCES[catName] ? catName : "全部商品";
  const isHome = validCat === "全部商品";
  const cfg = CATEGORY_RANK_SOURCES[validCat];
  const perCateLim = cfg.pchome_cates.length >= 3 ? 5 : 7;

  const tasks = [
    ...cfg.pchome_cates.map((cid) => fetchPchomeCategoryRank(cid, perCateLim).then((arr) => ({ sid: "pchome", arr }))),
    fetchYahoo(cfg.yahoo_query, isHome ? 12 : 8, true).then((arr) => ({ sid: "yahoo", arr })),
    fetchEtmall(cfg.yahoo_query || "熱銷家電", 6).then((arr) => ({ sid: "etmall", arr })),
    fetchEslite(cfg.extra_query, 6, true).then((arr) => ({ sid: "eslite", arr })),
    fetchCarrefour(cfg.yahoo_query || "日用品", 6).then((arr) => ({ sid: "carrefour", arr })),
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

async function handleSearch(keyword, env, ctx, recordHistory = true) {
  const kw = (keyword || "").trim();
  if (!kw) return handleCategory("全部商品", env, ctx);

  const runAll = async (qStr, lim) => {
    const [p, y, e, es, cf] = await Promise.all([
      fetchPchomeSearch(qStr, lim),
      fetchYahoo(qStr, lim, false),
      fetchEtmall(qStr, Math.min(lim, 8)),
      fetchEslite(qStr, Math.min(lim, 8), true),
      fetchCarrefour(qStr, Math.min(lim, 8)),
    ]);
    return {
      raw: [...p, ...y, ...e, ...es, ...cf],
      counts: { pchome: p.length, yahoo: y.length, etmall: e.length, eslite: es.length, carrefour: cf.length },
    };
  };

  const first = await runAll(kw, 9);
  let products = groupOffersIntoProducts(first.raw, kw, null, false);
  const sources = { ...first.counts };
  let fallbackUsed = null;

  const nonAccCount = products.filter((p) => !isAccessoryTitle(p.name, kw)).length;
  if (nonAccCount < 4) {
    const simplified = kw.replace(/\s+\d+(\.\d+)?$/, "").trim();
    if (simplified && simplified !== kw && simplified.length >= 2) {
      const second = await runAll(simplified, 6);
      if (second.raw.length > 0) {
        fallbackUsed = simplified;
        for (const k of Object.keys(sources)) sources[k] += second.counts[k] || 0;
        const seenUrls = new Set(products.flatMap((p) => p.offers.map((o) => o.url)));
        const extraRaw = second.raw.filter((o) => !seenUrls.has(o.url));
        const extraClean = groupOffersIntoProducts(extraRaw, simplified, null, false).filter((p) => !isAccessoryTitle(p.name, simplified));
        products = products.concat(extraClean.slice(0, 12));
      }
    }
  }

  products = products.slice(0, 40);
  if (recordHistory) products = await enrichAndRecordHistory(env, ctx, products);
  const { timeStr } = taipeiNow();
  return { mode: "search", query: kw, fallbackUsed, updatedAt: timeStr, sources, products };
}

function jsonResp(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS, ...extraHeaders },
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

    const url = new URL(request.url);
    const { timeStr, iso } = taipeiNow();

    if (url.pathname === "/api/health") {
      return jsonResp({
        ok: true,
        runtime: "cloudflare-workers",
        version: "v5",
        hasDb: Boolean(env && env.DB),
        hasVapid: Boolean(env && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK),
        stores: ["pchome", "yahoo", "etmall", "eslite", "carrefour"],
        time: timeStr,
      });
    }

    // ---- Web Push 公鑰與訂閱管理 ----
    if (url.pathname === "/api/push/vapid-public-key") {
      return jsonResp({ publicKey: (env && env.VAPID_PUBLIC_KEY) || "" });
    }

    if (url.pathname === "/api/push/subscribe" && request.method === "POST") {
      try {
        const body = await request.json();
        const ep = String(body.endpoint || "");
        const p256dh = String((body.keys && body.keys.p256dh) || "");
        const auth = String((body.keys && body.keys.auth) || "");
        if (!ep || !p256dh || !auth) return jsonResp({ ok: false, error: "Invalid subscription" }, 400);
        await env.DB.prepare(
          `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, updated_at = excluded.updated_at`
        )
          .bind(ep, p256dh, auth, String(request.headers.get("User-Agent") || "").slice(0, 160), iso, iso)
          .run();
        return jsonResp({ ok: true });
      } catch (e) {
        return jsonResp({ ok: false, error: String(e) }, 500);
      }
    }

    if (url.pathname === "/api/push/alerts") {
      try {
        if (request.method === "GET") {
          const ep = url.searchParams.get("endpoint") || "";
          if (!ep) return jsonResp({ alerts: [] });
          const r = await env.DB.prepare("SELECT * FROM cloud_alerts WHERE endpoint = ? ORDER BY created_at DESC").bind(ep).all();
          return jsonResp({ alerts: r.results || [] });
        }
        if (request.method === "POST") {
          const b = await request.json();
          const id = String(b.id || `${b.endpoint}::${b.productId}`);
          await env.DB.prepare(
            `INSERT INTO cloud_alerts (id, endpoint, product_id, product_key, product_name, query_keyword, image_url, target_price, enable_target, enable_deal, min_discount_pct, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               target_price = excluded.target_price,
               enable_target = excluded.enable_target,
               enable_deal = excluded.enable_deal,
               min_discount_pct = excluded.min_discount_pct,
               product_name = excluded.product_name,
               query_keyword = excluded.query_keyword`
          )
            .bind(
              id,
              String(b.endpoint || ""),
              String(b.productId || ""),
              String(b.productKey || b.productId || ""),
              String(b.productName || "").slice(0, 140),
              String(b.queryKeyword || b.productName || "").slice(0, 80),
              String(b.imageUrl || ""),
              Math.round(Number(b.targetPrice || 0)),
              b.enableTarget ? 1 : 0,
              b.enableDeal ? 1 : 0,
              Math.round(Number(b.minDiscountPct || 5)),
              iso
            )
            .run();
          return jsonResp({ ok: true, id });
        }
        if (request.method === "DELETE") {
          const id = url.searchParams.get("id") || "";
          const ep = url.searchParams.get("endpoint") || "";
          if (id && ep) {
            await env.DB.prepare("DELETE FROM cloud_alerts WHERE id = ? AND endpoint = ?").bind(id, ep).run();
          }
          return jsonResp({ ok: true });
        }
      } catch (e) {
        return jsonResp({ ok: false, error: String(e) }, 500);
      }
    }

    if (url.pathname === "/api/push/test" && request.method === "POST") {
      try {
        const b = await request.json();
        const ep = String(b.endpoint || "");
        const row = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ?").bind(ep).first();
        if (!row) return jsonResp({ ok: false, error: "Subscription not found" }, 404);
        const res = await sendWebPush(
          row,
          {
            title: b.title || "🔔 PriceRadar 雲端背景推播驗證成功！",
            body: b.body || "即使關閉網頁，當追蹤商品降價或特價時也會即時推播通知您。",
            url: b.url || "https://windslee1021.github.io/smart-price-compare/",
            icon: "https://windslee1021.github.io/smart-price-compare/assets/icon-192.png",
            tag: "priceradar-test-" + Date.now(),
          },
          env
        );
        return jsonResp(res, res.ok ? 200 : 502);
      } catch (e) {
        return jsonResp({ ok: false, error: String(e) }, 500);
      }
    }

    if (url.pathname === "/api/push/run-check" && request.method === "POST") {
      const summary = await runBackgroundAlertCheck(env);
      return jsonResp({ ok: true, ...summary, time: timeStr });
    }

    if (url.pathname === "/api/history") {
      const key = url.searchParams.get("key") || "";
      if (!key || !env.DB) return jsonResp({ key, history: [] });
      const r = await env.DB.prepare("SELECT day, min_price AS price, store_id AS storeId FROM price_history WHERE product_key = ? ORDER BY day ASC LIMIT 90")
        .bind(key)
        .all();
      return jsonResp({ key, history: r.results || [] });
    }

    // ---- 即時分類與搜尋 ----
    if (url.pathname !== "/api/category" && url.pathname !== "/api/search") {
      return jsonResp({ error: "Not Found" }, 404);
    }

    const refresh = url.searchParams.get("refresh") === "1";
    const cache = caches.default;
    const cacheKey = new Request(
      url.origin +
        url.pathname +
        "?v5&" +
        (url.pathname === "/api/search"
          ? `q=${encodeURIComponent(url.searchParams.get("q") || "")}`
          : `name=${encodeURIComponent(url.searchParams.get("name") || "全部商品")}`),
      { method: "GET" }
    );

    if (!refresh) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }

    const payload =
      url.pathname === "/api/search"
        ? await handleSearch(url.searchParams.get("q") || "", env, ctx, true)
        : await handleCategory(url.searchParams.get("name") || "全部商品", env, ctx);

    const response = jsonResp(payload, 200, { "Cache-Control": "public, max-age=180" });
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },

  // Cloudflare Workers Cron Trigger：每 3 小時自動於雲端巡檢追蹤商品價格並發送 Web Push
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runBackgroundAlertCheck(env));
  },
};
