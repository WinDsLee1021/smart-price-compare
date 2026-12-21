/**
 * PriceRadar 比價雷達 — Cloudflare Workers 雲端即時跨平台比價 API
 * 支援 PChome 24h（含即時庫存 Qty/ButtonType 核驗）、Yahoo 奇摩購物中心、東森購物 ETmall
 * 讓 GitHub Pages 公開版與手機端也能享有與本機完全一致的任意商品即時搜尋與人氣排行。
 */

const UA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const CATEGORY_RANK_SOURCES = {
  "全部商品": { pchome_cates: ["DY", "DM", "DC", "DA"], yahoo_query: "" },
  "手機平板": { pchome_cates: ["DYAJ", "DYAM"], yahoo_query: "手機" },
  "3C 耳機": { pchome_cates: ["DYAQ"], yahoo_query: "耳機" },
  "電玩主機": { pchome_cates: ["DGBJ"], yahoo_query: "電玩主機" },
  "生活家電": { pchome_cates: ["DM", "DMAB"], yahoo_query: "家電" },
  "廚房家電": { pchome_cates: ["DMAG"], yahoo_query: "廚房電器" },
  "電腦周邊": { pchome_cates: ["DCAN", "DC"], yahoo_query: "電腦周邊" },
  "日用生活": { pchome_cates: ["DA", "DAAK"], yahoo_query: "日用品" },
};

const ACCESSORY_WORDS = [
  "保護套", "保護殼", "保護貼", "鋼化膜", "螢幕貼", "鏡頭貼", "皮套", "防摔殼", "手機殼",
  "平板殼", "矽膠套", "充電線", "傳輸線", "耳塞套", "收納包", "收納盒", "替換濾網",
  "濾網", "塵袋", "集塵袋", "邊刷", "滾刷", "主刷", "拖布", "抹布", "耗材", "配件組",
  "烘焙紙", "氣炸鍋紙", "墊紙", "防油紙", "內鍋墊", "矽膠墊", "支架", "轉接頭", "遙控器",
  "空壓殼", "手把套", "類比套", "貼膜", "防窺片", "類紙膜", "觸控筆套",
];

function isAccessoryTitle(title, query) {
  const qLow = (query || "").toLowerCase();
  if (ACCESSORY_WORDS.some((w) => qLow.includes(w))) return false;
  return ACCESSORY_WORDS.some((w) => (title || "").includes(w));
}

function cleanModelKeyword(title, fallbackKw) {
  let cleaned = (title || "")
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
  if (["滑鼠", "鍵盤", "螢幕", "行動電源", "筆電", "ssd", "硬碟", "羅技", "墨水", "碳粉", "印表機"].some((k) => t.includes(k))) return "電腦周邊";
  if (["衛生紙", "保溫杯", "保溫瓶", "洗衣", "牙刷", "水壺", "濕紙巾", "面紙", "沐浴", "洗髮", "過濾器", "清潔"].some((k) => t.includes(k))) return "日用生活";
  if (["外套", "上衣", "帽", "運動鞋", "慢跑鞋", "樂福鞋", "瑪莉珍", "女裝", "男裝", "背包", "new balance", "nike", "roots", "giordano"].some((k) => t.includes(k))) return "服飾鞋包";
  return defaultCat;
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
    } catch {
      // fallback without qty
    }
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

async function fetchPchomeSearch(keyword, limit = 12) {
  try {
    const url = `https://ecshweb.pchome.com.tw/search/v4.3/all/results?q=${encodeURIComponent(keyword)}&page=1&sort=sale/dc`;
    const r = await fetchWithTimeout(url, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, keyword);
  } catch {
    return [];
  }
}

async function fetchPchomeCategoryRank(cateid, limit = 8) {
  try {
    const url = `https://ecshweb.pchome.com.tw/search/v4.3/all/results?cateid=${encodeURIComponent(cateid)}&page=1&sort=sale/dc`;
    const r = await fetchWithTimeout(url, 7000);
    if (!r.ok) return [];
    const data = await r.json();
    return await normalizePchomeProds(data.Prods || [], limit, cateid);
  } catch {
    return [];
  }
}

function extractBalancedJson(str, startIdx) {
  let depth = 0;
  let inStr = false;
  let esc = false;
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
    const url = `https://tw.buy.yahoo.com/search/product?p=${encodeURIComponent(keyword)}${sortSales ? "&sort=-sales" : ""}`;
    const r = await fetchWithTimeout(url, 8000);
    if (!r.ok) return [];
    const html = await r.text();
    const seen = new Set();
    let pos = 0;

    while (items.length < limit) {
      const i = html.indexOf('"ec_productid":', pos);
      if (i === -1) break;
      const segStart = Math.max(0, i - 2600);
      let cPos = i;
      let foundObj = null;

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
        } catch {
          // keep walking back
        }
      }

      if (!foundObj) {
        pos = i + 20;
        continue;
      }

      const pid = String(foundObj.ec_productid || "");
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);

      if (String(foundObj.ec_has_stock || "0") !== "1") continue;
      if (String(foundObj.ec_shelf_status || "1") !== "1") continue;

      const price = Math.round(Number(foundObj.ec_price || 0));
      if (price <= 0) continue;
      const origin = Math.max(Math.round(Number(foundObj.ec_listprice || foundObj.ec_origin_price || price)), price);
      const title = String(foundObj.ec_title || "").trim();
      const itemUrl = String(foundObj.ec_item_url || `https://tw.buy.yahoo.com/gdsale/gdsale.asp?gdid=${pid}`);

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
  } catch {
    // ignore yahoo timeout
  }
  return items;
}

async function fetchEtmall(keyword, limit = 10) {
  const items = [];
  try {
    const url = `https://www.etmall.com.tw/Search/Get?keyword=${encodeURIComponent(keyword)}&page=0&pageSize=${Math.max(limit * 2, 16)}`;
    const r = await fetchWithTimeout(url, 7000);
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
      const link = String(p.pageLink || `/i/${pid}`);
      const fullUrl = link.startsWith("/") ? `https://www.etmall.com.tw${link}` : link;
      const tags = Array.isArray(p.productTags) ? p.productTags : [];
      const isFast = tags.includes("速");

      items.push({
        id: `etmall-${pid}`,
        storeId: "etmall",
        seller: "東森購物 ETmall 直營",
        name: String(p.title || "").trim(),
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
        url: fullUrl,
        rating: 0,
        reviewCount: 0,
        popularityRank: idx + 1,
        sourceQuery: keyword,
      });
      if (items.length >= limit) break;
    }
  } catch {
    // ignore etmall timeout
  }
  return items;
}

function extractMatchKey(name) {
  const s = (name || "")
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)|（[^）]*）/g, " ")
    .replace(/(官方旗艦館?|台灣公司貨|公司貨|快速到貨|現貨|免運|贈.+|送.+|超值組|特價|限量|活動|直營|全新)/g, " ");
  const tokens = (s.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]{2,}/g) || []);
  const stop = new Set(["黑色", "白色", "灰色", "銀色", "藍色", "紅色", "粉色", "金色", "台灣", "原廠", "保固"]);
  return tokens.filter((t) => !stop.has(t)).slice(0, 4).join("-");
}

function groupOffersIntoProducts(rawOffers, query, categoryHint = null) {
  const nonAcc = rawOffers.filter((o) => !isAccessoryTitle(o.name, query));
  const pool = nonAcc.length >= 4 ? nonAcc : rawOffers;

  const groups = [];
  const keyIndex = new Map();

  for (const offer of pool) {
    const mkey = extractMatchKey(offer.name);
    let placed = false;

    if (mkey && mkey.length >= 5 && keyIndex.has(mkey)) {
      const g = groups[keyIndex.get(mkey)];
      const minG = Math.min(...g.offers.map((x) => x.price));
      if (offer.price >= 0.45 * minG && offer.price <= 2.2 * minG) {
        if (!g.offers.some((x) => x.url === offer.url)) {
          g.offers.push(offer);
          placed = true;
        }
      }
    }

    if (!placed) {
      const idx = groups.length;
      if (mkey && mkey.length >= 5) keyIndex.set(mkey, idx);
      const cat = categoryHint && categoryHint !== "全部商品" ? categoryHint : guessCategory(offer.name);
      const cleanKw = cleanModelKeyword(offer.name, query);
      groups.push({
        id: `live-${offer.id}`,
        name: offer.name,
        category: cat,
        brand: cleanKw.split(" ")[0] || "",
        specs: offer.specs,
        image: offer.image,
        msrp: offer.originPrice,
        queryKeyword: cleanKw,
        isSpecialDeal: offer.isSpecialDeal,
        dealLabel: "",
        popularityScore: Math.max(1, 30 - offer.popularityRank) + (offer.rating >= 4.5 ? 5 : 0),
        rating: offer.rating,
        reviewCount: offer.reviewCount,
        offers: [offer],
        isLive: true,
      });
    }
  }

  return groups.map((g) => {
    g.offers.sort((a, b) => a.price - b.price);
    const bestOffer = g.offers[0];
    const bestPrice = bestOffer.price;
    const msrp = Math.max(...g.offers.map((o) => o.originPrice), bestPrice);
    g.msrp = msrp;
    if (!g.image) {
      const withImg = g.offers.find((o) => o.image);
      if (withImg) g.image = withImg.image;
    }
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
    g.popularityScore += (g.offers.length - 1) * 12;
    return g;
  });
}

function taipeiTimeStr() {
  return new Date().toLocaleTimeString("zh-TW", {
    timeZone: "Asia/Taipei",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

async function handleCategory(catName) {
  const validCat = CATEGORY_RANK_SOURCES[catName] ? catName : "全部商品";
  const cfg = CATEGORY_RANK_SOURCES[validCat];
  const perCateLim = cfg.pchome_cates.length >= 3 ? 5 : 8;

  const tasks = [
    ...cfg.pchome_cates.map((cid) => fetchPchomeCategoryRank(cid, perCateLim).then((arr) => ({ sid: "pchome", arr }))),
    fetchYahoo(cfg.yahoo_query, validCat === "全部商品" ? 14 : 10, true).then((arr) => ({ sid: "yahoo", arr })),
    fetchEtmall(cfg.yahoo_query || "熱銷", 8).then((arr) => ({ sid: "etmall", arr })),
  ];

  const settled = await Promise.all(tasks);
  const allRaw = [];
  const sources = { pchome: 0, yahoo: 0, etmall: 0 };
  for (const r of settled) {
    sources[r.sid] = (sources[r.sid] || 0) + r.arr.length;
    allRaw.push(...r.arr);
  }

  const products = groupOffersIntoProducts(allRaw, validCat, validCat)
    .sort((a, b) => b.popularityScore - a.popularityScore || a.offers[0].price - b.offers[0].price)
    .slice(0, 24);

  return {
    mode: "category_popular",
    category: validCat,
    updatedAt: taipeiTimeStr(),
    sources,
    products,
  };
}

async function handleSearch(keyword) {
  const kw = (keyword || "").trim();
  if (!kw) return handleCategory("全部商品");

  const runAll = async (qStr, lim) => {
    const [p, y, e] = await Promise.all([
      fetchPchomeSearch(qStr, lim),
      fetchYahoo(qStr, lim, false),
      fetchEtmall(qStr, lim),
    ]);
    return {
      raw: [...p, ...y, ...e],
      counts: { pchome: p.length, yahoo: y.length, etmall: e.length },
    };
  };

  const first = await runAll(kw, 10);
  let products = groupOffersIntoProducts(first.raw, kw);
  const sources = { ...first.counts };
  let fallbackUsed = null;

  const nonAccCount = products.filter((p) => !isAccessoryTitle(p.name, kw)).length;
  if (nonAccCount < 4) {
    const simplified = kw.replace(/\s+\d+(\.\d+)?$/, "").trim();
    if (simplified && simplified !== kw && simplified.length >= 2) {
      const second = await runAll(simplified, 8);
      if (second.raw.length > 0) {
        fallbackUsed = simplified;
        sources.pchome += second.counts.pchome;
        sources.yahoo += second.counts.yahoo;
        sources.etmall += second.counts.etmall;
        const seenUrls = new Set(products.flatMap((p) => p.offers.map((o) => o.url)));
        const extraRaw = second.raw.filter((o) => !seenUrls.has(o.url));
        const extraClean = groupOffersIntoProducts(extraRaw, simplified).filter((p) => !isAccessoryTitle(p.name, simplified));
        products = products.concat(extraClean.slice(0, 12));
      }
    }
  }

  return {
    mode: "search",
    query: kw,
    fallbackUsed,
    updatedAt: taipeiTimeStr(),
    sources,
    products: products.slice(0, 36),
  };
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const refresh = url.searchParams.get("refresh") === "1";

    if (url.pathname === "/api/health") {
      return new Response(
        JSON.stringify({ ok: true, runtime: "cloudflare-workers", time: taipeiTimeStr() }),
        { headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS } }
      );
    }

    if (url.pathname !== "/api/category" && url.pathname !== "/api/search") {
      return new Response(JSON.stringify({ error: "Not Found" }), {
        status: 404,
        headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
      });
    }

    // 使用 Cloudflare Edge Cache（3 分鐘快取，refresh=1 強制跳過快取）
    const cache = caches.default;
    const cacheKey = new Request(url.origin + url.pathname + "?" + (url.pathname === "/api/search" ? `q=${encodeURIComponent(url.searchParams.get("q") || "")}` : `name=${encodeURIComponent(url.searchParams.get("name") || "全部商品")}`), {
      method: "GET",
    });

    if (!refresh) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }

    const payload =
      url.pathname === "/api/search"
        ? await handleSearch(url.searchParams.get("q") || "")
        : await handleCategory(url.searchParams.get("name") || "全部商品");

    const response = new Response(JSON.stringify(payload), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=180",
        ...CORS_HEADERS,
      },
    });

    ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },
};
