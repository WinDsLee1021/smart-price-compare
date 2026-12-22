/**
 * PriceRadar 比價雷達 — 即時跨平台人氣商品與任意搜尋引擎（v3 Live）
 * 功能：
 * 1. 各分類即時抓取台灣主流電商目前最有人氣的在售現貨商品（PChome 24h、Yahoo 購物中心、東森購物）
 * 2. 支援任意商品即時搜尋（如 iPad mini 8、掃地機器人、氣炸鍋、除濕機等），自動即時過濾已售完商品
 * 3. 預設依價格由低到高排序，亦可切換「目前最有人氣（熱銷排行）」等排序
 * 4. 完整追蹤清單、低於目標價／特價提醒通知驗證中心，以及跨 9 大電商直達查價
 */

(function () {
  "use strict";

  const WATCHLIST_KEY = "priceradar_watchlist_v3";
  const TRACKED_SNAPSHOTS_KEY = "priceradar_tracked_items_v3";
  const ALERTS_KEY = "priceradar_alerts_v3";
  const NOTIFS_KEY = "priceradar_notifs_v3";
  const KEYWORD_WATCH_KEY = "priceradar_kw_watch_v3";
  const CLOUD_API_BASE = "https://priceradar-api.iamlee1021.workers.dev";
  const IS_LOCALHOST =
    location.hostname === "localhost" || location.hostname === "127.0.0.1";

  const state = {
    query: "",
    category: "全部商品",
    liveMode: true,
    snapshotData: null,
    loading: false,
    liveProducts: [],
    fallbackUsed: null,
    lastSources: {},
    lastUpdatedAt: "",
    requestSeq: 0,
    specialDealOnly: false,
    fastShipOnly: false,
    freeShipOnly: false,
    officialOnly: false,
    selectedStores: new Set(Object.keys(STORES)),
    minPrice: null,
    maxPrice: null,
    sortBy: "popular_desc", // 預設：目前最有人氣
    viewMode: "cards",
    watchlist: new Set(loadJson(WATCHLIST_KEY, [])),
    trackedSnapshots: loadJson(TRACKED_SNAPSHOTS_KEY, {}),
    alerts: loadJson(ALERTS_KEY, {}),
    keywordAlerts: loadJson(KEYWORD_WATCH_KEY, []),
    notifications: loadJson(NOTIFS_KEY, []),
    activeModalProductId: null,
    modalPriceMode: "raw",
    deferredInstallPrompt: null
  };

  const el = {
    searchForm: document.getElementById("searchForm"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    categoryTabs: document.getElementById("categoryTabs"),
    storeFilterList: document.getElementById("storeFilterList"),
    filterSpecialDeal: document.getElementById("filterSpecialDeal"),
    filterFastShip: document.getElementById("filterFastShip"),
    filterFreeShip: document.getElementById("filterFreeShip"),
    filterOfficial: document.getElementById("filterOfficial"),
    minPriceInput: document.getElementById("minPriceInput"),
    maxPriceInput: document.getElementById("maxPriceInput"),
    applyPriceBtn: document.getElementById("applyPriceBtn"),
    resetFiltersBtn: document.getElementById("resetFiltersBtn"),
    toggleAllStoresBtn: document.getElementById("toggleAllStoresBtn"),
    sortSelect: document.getElementById("sortSelect"),
    resultsContainer: document.getElementById("resultsContainer"),
    resultSummary: document.getElementById("resultSummary"),
    activeFiltersBar: document.getElementById("activeFiltersBar"),
    fallbackHintBanner: document.getElementById("fallbackHintBanner"),
    liveJumpPanel: document.getElementById("liveJumpPanel"),
    liveJumpKeyword: document.getElementById("liveJumpKeyword"),
    liveJumpGrid: document.getElementById("liveJumpGrid"),
    openTop3LiveBtn: document.getElementById("openTop3LiveBtn"),
    trackKeywordBtn: document.getElementById("trackKeywordBtn"),
    verifyStockBtn: document.getElementById("verifyStockBtn"),
    watchlistCount: document.getElementById("watchlistCount"),
    openWatchlistBtn: document.getElementById("openWatchlistBtn"),
    notifCount: document.getElementById("notifCount"),
    openNotifBtn: document.getElementById("openNotifBtn"),
    sidebarOpenNotifBtn: document.getElementById("sidebarOpenNotifBtn"),
    compareModal: document.getElementById("compareModal"),
    compareModalBody: document.getElementById("compareModalBody"),
    modalProductTitle: document.getElementById("modalProductTitle"),
    modalCategoryBadge: document.getElementById("modalCategoryBadge"),
    watchlistModal: document.getElementById("watchlistModal"),
    watchlistModalBody: document.getElementById("watchlistModalBody"),
    notifModal: document.getElementById("notifModal"),
    notifModalBody: document.getElementById("notifModalBody"),
    filterSidebar: document.getElementById("filterSidebar"),
    sidebarBackdrop: document.getElementById("sidebarBackdrop"),
    mobileFilterBtn: document.getElementById("mobileFilterBtn"),
    closeSidebarBtn: document.getElementById("closeSidebarBtn"),
    resetHomeBtn: document.getElementById("resetHomeBtn"),
    toastContainer: document.getElementById("toastContainer")
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore storage quota errors
    }
  }

  function formatNT(num) {
    return "NT$ " + Number(num || 0).toLocaleString("zh-TW");
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 0.25s";
      setTimeout(() => toast.remove(), 260);
    }, 3400);
  }

  function showRichAlertToast(notif) {
    const card = document.createElement("div");
    card.className = "toast-alert-card";
    card.innerHTML = `
      <img src="${notif.image || "./assets/icon-192.png"}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="" />
      <div style="flex:1;min-width:0;">
        <div style="font-size:11.5px;font-weight:800;color:#ea580c;">${escapeHtml(notif.badge)}・通知驗證成功</div>
        <div style="font-size:13px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(notif.title)}</div>
        <div style="font-size:12px;color:#475569;">${escapeHtml(notif.summary)}</div>
        <div style="display:flex;gap:8px;margin-top:6px;">
          <a href="${notif.url}" target="_blank" rel="noopener noreferrer" style="font-size:12px;font-weight:700;color:#1d4ed8;">前往賣場 ↗</a>
          <button type="button" class="toast-open-notif" style="border:none;background:none;padding:0;font-size:12px;font-weight:700;color:#0f3d73;cursor:pointer;">查看紀錄</button>
        </div>
      </div>
    `;
    card.querySelector(".toast-open-notif").addEventListener("click", () => {
      card.remove();
      openNotifModal();
    });
    el.toastContainer.appendChild(card);
    setTimeout(() => {
      card.style.opacity = "0";
      card.style.transition = "opacity 0.3s";
      setTimeout(() => card.remove(), 320);
    }, 5600);
  }

  function openModal(modalEl) {
    [el.compareModal, el.watchlistModal, el.notifModal].forEach((m) => {
      if (m && m !== modalEl) m.classList.add("hidden");
    });
    if (modalEl) modalEl.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeAllModals() {
    [el.compareModal, el.watchlistModal, el.notifModal].forEach((m) => {
      if (m) m.classList.add("hidden");
    });
    document.body.style.overflow = "";
  }

  function setMobileSidebar(open) {
    el.filterSidebar.classList.toggle("mobile-open", open);
    el.sidebarBackdrop.classList.toggle("hidden", !open);
    document.body.style.overflow = open ? "hidden" : "";
  }

  // ========= 即時 API 呼叫（分類人氣 & 任意關鍵字搜尋） =========
  function renderLoadingSkeleton(labelText) {
    el.resultSummary.innerHTML = `<span style="color:#1d4ed8;font-weight:700;">⚡ ${escapeHtml(labelText)}…</span>`;
    el.resultsContainer.className = "results-grid";
    el.resultsContainer.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
        <div class="skeleton-card">
          <div class="skeleton-block" style="height:180px;"></div>
          <div class="skeleton-block" style="height:18px;width:75%;"></div>
          <div class="skeleton-block" style="height:14px;width:55%;"></div>
          <div class="skeleton-block" style="height:56px;"></div>
          <div class="skeleton-block" style="height:36px;"></div>
        </div>
      `
      )
      .join("");
  }

  async function loadStaticSnapshot() {
    if (state.snapshotData) return state.snapshotData;
    try {
      const r = await fetch("./live-snapshot.json?v=20261221-9", { cache: "no-cache" });
      if (r.ok) {
        state.snapshotData = await r.json();
        return state.snapshotData;
      }
    } catch {
      // ignore
    }
    return null;
  }

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[\s\-_／/（）()【】\[\]、,，.。]+/g, "");
  }

  async function fetchLiveData({ refresh = false } = {}) {
    const seq = ++state.requestSeq;
    state.loading = true;
    state.fallbackUsed = null;
    el.fallbackHintBanner.classList.add("hidden");

    const q = state.query.trim();
    const isSearch = Boolean(q);
    renderLiveJumpPanel();

    const apiPath = isSearch
      ? `/api/search?q=${encodeURIComponent(q)}&refresh=${refresh ? 1 : 0}`
      : `/api/category?name=${encodeURIComponent(state.category)}&refresh=${refresh ? 1 : 0}`;

    // 本機優先連 server.py，GitHub Pages / 手機公開網域直接連 Cloudflare Workers 雲端即時 API
    const apiBase = IS_LOCALHOST ? "" : CLOUD_API_BASE;

    renderLoadingSkeleton(
      isSearch
        ? `正在即時搜尋各大電商「${q}」現貨商品`
        : `正在更新「${state.category}」目前最有人氣商品`
    );

    const tryFetchApi = async (base) => {
      const resp = await fetch(`${base}${apiPath}`, { cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      return resp.json();
    };

    try {
      let data;
      try {
        data = await tryFetchApi(apiBase);
      } catch {
        // 若本機未跑 server.py，自動無縫切換至雲端 Workers 即時 API
        if (IS_LOCALHOST) {
          data = await tryFetchApi(CLOUD_API_BASE);
        } else {
          throw new Error("Cloud API failed");
        }
      }

      if (seq !== state.requestSeq) return;

      state.liveMode = true;
      state.liveProducts = Array.isArray(data.products) ? data.products : [];
      state.fallbackUsed = data.fallbackUsed || null;
      state.lastSources = data.sources || {};
      state.lastUpdatedAt = data.updatedAt || new Date().toLocaleTimeString("zh-TW");
      state.loading = false;

      renderResults();
      checkLivePriceAlerts(state.liveProducts);
    } catch {
      if (seq !== state.requestSeq) return;
      // 僅在完全離線時平滑降級為本機快照備援
      const snap = await loadStaticSnapshot();
      state.liveMode = false;
      state.liveProducts = searchStaticSnapshot(snap, q, state.category);
      state.loading = false;
      renderResults();
      checkLivePriceAlerts(state.liveProducts);
    }
  }

  function searchStaticSnapshot(snap, q, cat) {
    // 無關鍵字：直接呈現該分類的最新真實人氣榜
    if (!q) {
      if (snap && snap.categories && Array.isArray(snap.categories[cat]) && snap.categories[cat].length) {
        return snap.categories[cat];
      }
      return fallbackLocalSearch("", cat);
    }

    // 有關鍵字：合併快照內全部商品與本機精選商品，進行寬容中英文同義詞比對
    const pool = [];
    const seenIds = new Set();
    if (snap && snap.categories) {
      for (const arr of Object.values(snap.categories)) {
        for (const p of arr || []) {
          if (!seenIds.has(p.id)) {
            seenIds.add(p.id);
            pool.push(p);
          }
        }
      }
    }
    for (const p of PRODUCTS) {
      if (!seenIds.has(p.id)) {
        seenIds.add(p.id);
        pool.push({
          ...p,
          popularityScore: 22,
          offers: p.offers.filter((o) => o.stockStatus === "in_stock")
        });
      }
    }

    const qCompact = normalizeText(q);
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);

    return pool.filter((p) => {
      const hay = [p.name, p.brand, p.category, p.specs, p.queryKeyword, ...(p.aliases || [])]
        .join(" ")
        .toLowerCase();
      const hayCompact = normalizeText(hay);
      if (qCompact && hayCompact.includes(qCompact)) return true;
      if (tokens.length > 0 && tokens.every((tk) => hay.includes(tk) || hayCompact.includes(normalizeText(tk)))) {
        return true;
      }
      if (qCompact.length >= 2 && Array.isArray(p.aliases)) {
        return p.aliases.some((al) => {
          const alN = normalizeText(al);
          return alN.length >= 2 && qCompact.includes(alN);
        });
      }
      return false;
    });
  }

  function fallbackLocalSearch(q, cat) {
    const low = q.toLowerCase();
    return PRODUCTS.filter((p) => {
      if (!q && cat !== "全部商品" && p.category !== cat) return false;
      if (q) {
        const hay = `${p.name} ${p.brand} ${p.category} ${p.specs} ${(p.aliases || []).join(" ")}`.toLowerCase();
        if (!hay.includes(low)) return false;
      }
      return true;
    }).map((p, idx) => ({
      ...p,
      popularityScore: 20 - idx,
      offers: p.offers.filter((o) => o.stockStatus === "in_stock")
    }));
  }

  function findProductById(productId) {
    return (
      state.liveProducts.find((p) => p.id === productId) ||
      state.trackedSnapshots[productId] ||
      PRODUCTS.find((p) => p.id === productId)
    );
  }

  function getInStockOffers(product) {
    return (product.offers || []).filter((o) => o.stockStatus === "in_stock");
  }

  function getBestInStockPrice(product) {
    const offers = getInStockOffers(product);
    if (offers.length === 0) return product.msrp || 0;
    return Math.min(...offers.map((o) => o.price));
  }

  function matchesOfferFilters(offer) {
    if (offer.stockStatus !== "in_stock") return false;
    if (!state.selectedStores.has(offer.storeId)) return false;
    if (state.fastShipOnly && !offer.fastShip) return false;
    if (state.freeShipOnly && offer.shipping > 0) return false;
    if (state.officialOnly && !offer.official) return false;
    if (state.minPrice !== null && offer.price < state.minPrice) return false;
    if (state.maxPrice !== null && offer.price > state.maxPrice) return false;
    return true;
  }

  function getProcessedProducts() {
    const list = [];
    for (const product of state.liveProducts) {
      if (state.specialDealOnly && !product.isSpecialDeal) continue;
      const filteredOffers = (product.offers || [])
        .filter(matchesOfferFilters)
        .sort((a, b) => a.price - b.price);
      if (filteredOffers.length === 0) continue;

      const prices = filteredOffers.map((o) => o.price);
      const minPrice = Math.min(...prices);
      const maxPrice = Math.max(...prices);
      const savings = Math.max((product.msrp || minPrice) - minPrice, maxPrice - minPrice, 0);

      list.push({
        product,
        offers: filteredOffers,
        inStockCount: filteredOffers.length,
        minPrice,
        maxPrice,
        savings,
        popularityScore: product.popularityScore || 10
      });
    }

    list.sort((a, b) => {
      switch (state.sortBy) {
        case "price_asc":
          return a.minPrice - b.minPrice;
        case "price_desc":
          return b.minPrice - a.minPrice;
        case "savings_desc":
          return b.savings - a.savings || a.minPrice - b.minPrice;
        case "stores_desc":
          return b.inStockCount - a.inStockCount || a.minPrice - b.minPrice;
        case "popular_desc":
        default:
          return b.popularityScore - a.popularityScore || a.minPrice - b.minPrice;
      }
    });

    return list;
  }

  function getFlattenedOffers(processedItems) {
    const flat = [];
    for (const item of processedItems) {
      for (const offer of item.offers) {
        flat.push({
          product: item.product,
          offer,
          isBestInProduct: offer.price === item.minPrice,
          popularityScore: item.popularityScore
        });
      }
    }

    flat.sort((a, b) => {
      switch (state.sortBy) {
        case "price_asc":
          return a.offer.price - b.offer.price;
        case "price_desc":
          return b.offer.price - a.offer.price;
        case "savings_desc":
          return ((b.product.msrp || b.offer.price) - b.offer.price) - ((a.product.msrp || a.offer.price) - a.offer.price);
        case "stores_desc":
          return a.offer.price - b.offer.price;
        case "popular_desc":
        default:
          return b.popularityScore - a.popularityScore || a.offer.price - b.offer.price;
      }
    });

    return flat;
  }

  function renderSparklineSVG(points, width = 88, height = 28) {
    if (!points || points.length < 2) return "";
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const pad = 4;
    const coords = points.map((val, idx) => {
      const x = pad + (idx / (points.length - 1)) * (width - pad * 2);
      const y = height - pad - ((val - min) / span) * (height - pad * 2);
      return [x.toFixed(1), y.toFixed(1)];
    });
    const polyline = coords.map((c) => c.join(",")).join(" ");
    const last = coords[coords.length - 1];
    return `
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        <polyline fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${polyline}" />
        <circle cx="${last[0]}" cy="${last[1]}" r="3" fill="#ea580c" />
      </svg>
    `;
  }

  function renderFullHistoryChart(points) {
    if (!points || points.length < 2) return "";
    const width = 560;
    const height = 115;
    const padX = 28;
    const padY = 18;
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const labels = ["90天前", "75天前", "60天前", "45天前", "30天前", "15天前", "今日現貨"];

    const coords = points.map((val, idx) => {
      const x = padX + (idx / (points.length - 1)) * (width - padX * 2);
      const y = height - padY - 14 - ((val - min) / span) * (height - padY * 2 - 14);
      return { x, y, val, label: labels[idx] || "" };
    });

    const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
    const areaPoints = `${coords[0].x.toFixed(1)},${height - 20} ${linePoints} ${coords[coords.length - 1].x.toFixed(1)},${height - 20}`;

    return `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="115" role="img" aria-label="近期價格趨勢參考">
        <defs>
          <linearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#1d4ed8" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#1d4ed8" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <polygon points="${areaPoints}" fill="url(#priceAreaGrad)" />
        <polyline fill="none" stroke="#1d4ed8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${linePoints}" />
        ${coords
          .map((c, idx) => {
            const isLast = idx === coords.length - 1;
            return `
              <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${isLast ? 4.5 : 3}" fill="${isLast ? "#ea580c" : "#1d4ed8"}" stroke="#ffffff" stroke-width="1.5" />
              <text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="${isLast ? "800" : "600"}" fill="${isLast ? "#ea580c" : "#475569"}">$${c.val.toLocaleString("zh-TW")}</text>
              <text x="${c.x.toFixed(1)}" y="${height - 4}" text-anchor="middle" font-size="10" fill="#64748b">${c.label}</text>
            `;
          })
          .join("")}
      </svg>
    `;
  }

  function renderCategories() {
    el.categoryTabs.innerHTML = CATEGORIES.map(
      (cat) => `
        <button type="button" class="cat-tab ${!state.query.trim() && state.category === cat ? "active" : ""}" data-cat="${escapeHtml(cat)}">
          ${escapeHtml(cat)}
        </button>
      `
    ).join("");
  }

  function renderStoreFilters() {
    const counts = {};
    for (const sid of Object.keys(STORES)) counts[sid] = 0;

    for (const product of state.liveProducts) {
      if (state.specialDealOnly && !product.isSpecialDeal) continue;
      for (const offer of product.offers || []) {
        if (offer.stockStatus === "in_stock") {
          counts[offer.storeId] = (counts[offer.storeId] || 0) + 1;
        }
      }
    }

    // 即時連線平台排前面，方便勾選
    const orderedStores = Object.values(STORES).sort((a, b) => {
      const ca = counts[a.id] || 0;
      const cb = counts[b.id] || 0;
      if ((cb > 0) !== (ca > 0)) return cb > 0 ? 1 : -1;
      return cb - ca;
    });

    el.storeFilterList.innerHTML = orderedStores
      .map(
        (store) => `
          <label class="check-row" style="${counts[store.id] === 0 && state.liveMode ? "opacity:0.65;" : ""}">
            <input type="checkbox" class="store-checkbox" value="${store.id}" ${state.selectedStores.has(store.id) ? "checked" : ""} />
            <span class="store-dot" style="background:${store.color}"></span>
            <span>${escapeHtml(store.name)}</span>
            <span class="store-offer-count">${counts[store.id] > 0 ? counts[store.id] : "直達"}</span>
          </label>
        `
      )
      .join("");

    el.toggleAllStoresBtn.textContent =
      state.selectedStores.size === Object.keys(STORES).length ? "取消全選" : "全選";
  }

  function renderLiveJumpPanel() {
    const kw = state.query.trim();
    if (!kw) {
      el.liveJumpPanel.classList.add("hidden");
      return;
    }

    el.liveJumpPanel.classList.remove("hidden");
    el.liveJumpKeyword.textContent = kw;
    // 優先把 momo、酷澎、蝦皮、PChome、Yahoo 等熱門電商排在跨站直達前排
    const jumpOrder = ["momo", "coupang", "shopee", "pchome", "yahoo", "etmall", "eslite", "carrefour", "books", "rakuten", "elife", "senao"];
    const orderedJump = jumpOrder.map((id) => STORES[id]).filter(Boolean);
    el.liveJumpGrid.innerHTML = orderedJump
      .map(
        (store) => `
          <a class="live-jump-card" href="${store.searchUrl(kw)}" target="_blank" rel="noopener noreferrer">
            <span style="display:inline-flex;align-items:center;gap:7px;">
              <span class="store-dot" style="background:${store.color}"></span>
              <span>${escapeHtml(store.name)}</span>
            </span>
            <span style="font-size:12px;color:#1d4ed8;">前往查價 ↗</span>
          </a>
        `
      )
      .join("");
  }

  function renderActiveFilters() {
    const chips = [];
    if (state.query.trim()) chips.push({ label: `即時搜尋：${state.query.trim()}`, action: "clearQuery" });
    else if (state.category !== "全部商品") chips.push({ label: `人氣分類：${state.category}`, action: "clearCategory" });
    if (state.specialDealOnly) chips.push({ label: "🔥 限時特價中", action: "clearDeal" });
    if (state.fastShipOnly) chips.push({ label: "24h / 快速到貨", action: "clearFast" });
    if (state.freeShipOnly) chips.push({ label: "免運費", action: "clearFree" });
    if (state.officialOnly) chips.push({ label: "官方直營 / 旗艦館", action: "clearOfficial" });
    if (state.minPrice !== null || state.maxPrice !== null) {
      const minStr = state.minPrice !== null ? `$${state.minPrice.toLocaleString()}` : "$0";
      const maxStr = state.maxPrice !== null ? `$${state.maxPrice.toLocaleString()}` : "不限";
      chips.push({ label: `價格：${minStr} ~ ${maxStr}`, action: "clearPrice" });
    }
    if (state.selectedStores.size < Object.keys(STORES).length) {
      chips.push({ label: `已選 ${state.selectedStores.size} 間購物網站`, action: "resetStores" });
    }

    if (chips.length === 0) {
      el.activeFiltersBar.classList.add("hidden");
      el.activeFiltersBar.innerHTML = "";
      return;
    }

    el.activeFiltersBar.classList.remove("hidden");
    el.activeFiltersBar.innerHTML = chips
      .map(
        (c) => `
          <span class="active-chip">
            ${escapeHtml(c.label)}
            <button type="button" data-clear="${c.action}" aria-label="移除篩選">✕</button>
          </span>
        `
      )
      .join("");
  }

  function renderResults() {
    renderCategories();
    renderStoreFilters();
    renderLiveJumpPanel();
    renderActiveFilters();

    if (state.fallbackUsed && state.query.trim()) {
      el.fallbackHintBanner.classList.remove("hidden");
      el.fallbackHintBanner.innerHTML = `💡 針對「<strong>${escapeHtml(state.query.trim())}</strong>」目前市面上直接型號較少，系統已同步為您延伸搜尋相關人氣機型「<strong>${escapeHtml(state.fallbackUsed)}</strong>」之即時現貨！`;
    } else {
      el.fallbackHintBanner.classList.add("hidden");
    }

    const items = getProcessedProducts();
    const totalOffers = items.reduce((sum, it) => sum + it.offers.length, 0);
    const scopeLabel = state.query.trim()
      ? `「${escapeHtml(state.query.trim())}」即時搜尋`
      : `「${escapeHtml(state.category)}」目前人氣熱銷`;

    el.resultSummary.innerHTML = `${scopeLabel}：共 <strong>${items.length}</strong> 款現貨商品（<strong>${totalOffers}</strong> 筆即時報價）`;

    if (items.length === 0) {
      el.resultsContainer.className = "results-grid";
      el.resultsContainer.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">🔎</div>
          <h3>目前篩選條件下無符合的即時現貨商品</h3>
          <p>建議放寬左側價格或平台條件，或直接使用上方跨站連結到各大購物網站檢視更多賣場。</p>
          <button type="button" class="btn-buy-cta" id="emptyResetBtn">重設篩選並重載人氣商品</button>
        </div>
      `;
      const btn = document.getElementById("emptyResetBtn");
      if (btn) btn.addEventListener("click", resetAllFilters);
      return;
    }

    if (state.viewMode === "cards") {
      renderCardsView(items);
    } else {
      renderFlatOffersView(items);
    }
  }

  function renderCardsView(items) {
    el.resultsContainer.className = "results-grid";
    el.resultsContainer.innerHTML = items
      .map((item) => {
        const { product, offers, inStockCount, minPrice, maxPrice, savings } = item;
        const isSaved = state.watchlist.has(product.id);
        const rule = state.alerts[product.id];
        const hasAlert = rule && (rule.enableTarget || rule.enableDeal);
        const topOffers = offers.slice(0, 3);
        const primaryOffer = offers[0];
        const primaryStore = STORES[primaryOffer.storeId] || STORES.pchome;

        return `
          <article class="product-card" data-pid="${escapeHtml(product.id)}">
            <div class="card-media" data-open-modal="${escapeHtml(product.id)}">
              <img src="${escapeHtml(product.image || "./assets/icon-192.png")}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" loading="lazy" />
              ${savings > 0 ? `<span class="badge-save num">省 ${formatNT(savings)}</span>` : `<span class="badge-save" style="background:linear-gradient(135deg,#0f3d73,#1d4ed8);">🔥 人氣熱銷</span>`}
              <button type="button" class="btn-heart ${isSaved ? "saved" : ""}" data-toggle-watch="${escapeHtml(product.id)}" title="${isSaved ? "取消追蹤" : "加入追蹤與降價提醒"}">
                ${isSaved ? "♥" : "♡"}
              </button>
              <span class="badge-instock-count">● ${inStockCount > 1 ? `${inStockCount} 間現貨比價` : `${escapeHtml(primaryStore.name)} 現貨`}</span>
              ${hasAlert ? `<span class="badge-alert-active">🔔 提醒中</span>` : ""}
            </div>

            <div class="card-body">
              <div class="card-meta-row">
                <span class="card-cat">${escapeHtml(product.category)}</span>
                ${
                  product.isSpecialDeal && product.dealLabel
                    ? `<span class="card-deal-tag">🔥 ${escapeHtml(product.dealLabel)}</span>`
                    : product.rating > 0
                    ? `<span style="font-size:11px;color:#b45309;font-weight:700;">★ ${product.rating.toFixed(1)} 人氣好評</span>`
                    : `<span style="font-size:11px;color:#047857;font-weight:700;">即時現貨核驗</span>`
                }
              </div>

              <h3 class="card-title" data-open-modal="${escapeHtml(product.id)}">${escapeHtml(product.name)}</h3>
              <p class="card-specs">${escapeHtml(product.specs)}</p>

              <div class="price-highlight-box">
                <div>
                  <span class="price-label">即時現貨最低價</span>
                  <div class="price-main num"><small>NT$</small>${minPrice.toLocaleString("zh-TW")}</div>
                  <div class="price-range-sub num">
                    ${maxPrice > minPrice ? `即時價位 $${minPrice.toLocaleString()} ~ $${maxPrice.toLocaleString()}` : product.msrp > minPrice ? `原價 ${formatNT(product.msrp)}` : escapeHtml(primaryOffer.stockNote)}
                  </div>
                </div>
                <div class="sparkline-box">
                  ${renderSparklineSVG(product.history90d)}
                  <span class="sparkline-caption">近期走勢</span>
                </div>
              </div>

              <div class="mini-offers">
                ${topOffers
                  .map((offer, idx) => {
                    const store = STORES[offer.storeId] || STORES.pchome;
                    const isBest = idx === 0;
                    return `
                      <div class="mini-offer-row ${isBest ? "is-best" : ""}" title="${escapeHtml(offer.name || product.name)}">
                        <div class="mini-offer-left">
                          <span class="store-pill" style="background:${store.color}">${escapeHtml(store.badgeText)}</span>
                          <span class="mini-offer-tag">${offer.isSpecialDeal ? "🔥特價" : offer.fastShip ? "快速到貨" : "現貨"}</span>
                        </div>
                        <div class="mini-offer-right">
                          <span class="mini-offer-price num">${formatNT(offer.price)}</span>
                          <a class="mini-go-link" href="${escapeHtml(offer.url)}" target="_blank" rel="noopener noreferrer">前往 ↗</a>
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>

              <div class="card-quick-compare">
                <span class="quick-compare-label">快速比價：</span>
                <a class="quick-pill" href="${STORES.momo.searchUrl(product.queryKeyword || product.name)}" target="_blank" rel="noopener noreferrer">momo ↗</a>
                <a class="quick-pill" href="${STORES.coupang.searchUrl(product.queryKeyword || product.name)}" target="_blank" rel="noopener noreferrer">酷澎 ↗</a>
                <a class="quick-pill" href="${STORES.shopee.searchUrl(product.queryKeyword || product.name)}" target="_blank" rel="noopener noreferrer">蝦皮 ↗</a>
              </div>

              <button type="button" class="card-footer-btn" data-open-modal="${escapeHtml(product.id)}">
                跨站比價 & 設定降價通知 →
              </button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderFlatOffersView(items) {
    const flat = getFlattenedOffers(items);
    el.resultsContainer.className = "results-list-mode";

    el.resultsContainer.innerHTML = flat
      .map(({ product, offer, isBestInProduct }) => {
        const store = STORES[offer.storeId] || STORES.pchome;
        return `
          <article class="flat-offer-card">
            <div class="flat-thumb" data-open-modal="${escapeHtml(product.id)}">
              <img src="${escapeHtml(product.image || "./assets/icon-192.png")}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" loading="lazy" />
            </div>
            <div>
              <div class="flat-info-top">
                <span class="store-pill" style="background:${store.color}">${escapeHtml(store.fullName)}</span>
                <span style="font-size:12.5px;color:#475569;font-weight:600;">${escapeHtml(offer.seller)}</span>
                ${isBestInProduct ? `<span class="perk-chip orange">🏆 同品最低現貨</span>` : ""}
                ${offer.isSpecialDeal ? `<span class="perk-chip orange">🔥 特價</span>` : ""}
              </div>
              <h3 class="flat-title" data-open-modal="${escapeHtml(product.id)}">${escapeHtml(product.name)}</h3>
              <div class="flat-badges">
                <span class="perk-chip green">✅ ${escapeHtml(offer.stockNote)}</span>
                ${offer.shipping === 0 ? `<span class="perk-chip">免運</span>` : `<span class="perk-chip">運費 $${offer.shipping}</span>`}
                ${offer.fastShip ? `<span class="perk-chip">⚡ 快速到貨</span>` : ""}
                ${offer.official ? `<span class="perk-chip">🛡️ 官方直營</span>` : ""}
              </div>
            </div>
            <div class="flat-action-col">
              <div class="flat-price num">${formatNT(offer.price)}</div>
              <div class="flat-ship-note">
                ${offer.shipping === 0 ? "免運費" : `含運 ${formatNT(offer.price + offer.shipping)}`}
              </div>
              <a class="btn-buy-cta" href="${escapeHtml(offer.url)}" target="_blank" rel="noopener noreferrer">前往購買 ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ========= 降價／特價提醒通知與驗證引擎 =========
  function getDefaultRule(product) {
    const best = getBestInStockPrice(product);
    return {
      enableTarget: true,
      targetPrice: Math.max(100, Math.round((best * 0.95) / 50) * 50),
      enableDeal: true,
      minDiscountPct: 5
    };
  }

  function getNotifPermissionLabel() {
    if (typeof Notification === "undefined") return { text: "站內通知模式", granted: false };
    if (Notification.permission === "granted") return { text: "✅ 系統推播已授權", granted: true };
    if (Notification.permission === "denied") return { text: "站內通知（系統權限已封鎖）", granted: false };
    return { text: "尚未開啟系統推播（點擊啟用）", granted: false };
  }

  async function requestSystemNotificationPermission() {
    if (typeof Notification === "undefined") {
      showToast("此瀏覽器不支援系統推播，已自動改用站內即時通知驗證。");
      return "unsupported";
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm === "granted") {
        new Notification("PriceRadar 比價雷達｜通知驗證成功", {
          body: "已啟用降價與限時特價即時提醒，當追蹤商品降價時將立即通知您！",
          icon: "./assets/icon-192.png"
        });
        showToast("✅ 瀏覽器系統通知權限已開啟，並已送出測試通知！");
      } else {
        showToast("ℹ️ 未開啟系統推播，將以站內即時通知卡片為您驗證提醒。");
      }
      return perm;
    } catch {
      return "default";
    }
  }

  function saveNotifications() {
    saveJson(NOTIFS_KEY, state.notifications);
    updateBadges();
  }

  function scrollToTop(smooth = true) {
    if (window.scrollY > 20) {
      window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    }
  }

  function updateBadges() {
    const watchTotal = state.watchlist.size + state.keywordAlerts.length;
    el.watchlistCount.textContent = String(watchTotal);
    el.watchlistCount.classList.toggle("hidden", watchTotal === 0);
    el.openWatchlistBtn.classList.toggle("has-items", watchTotal > 0);

    const unread = state.notifications.filter((n) => !n.read).length;
    el.notifCount.textContent = String(unread);
    el.notifCount.classList.toggle("hidden", unread === 0);
    el.openNotifBtn.classList.toggle("has-unread", unread > 0);
  }

  // 檢查追蹤商品的「真實即時售價」是否已低於或等於使用者設定的目標價
  function checkLivePriceAlerts(productsPool) {
    if (!Array.isArray(productsPool) || productsPool.length === 0) return 0;
    let triggeredCount = 0;

    for (const product of productsPool) {
      const rule = state.alerts[product.id];
      if (!rule || !rule.enableTarget || !rule.targetPrice) continue;
      const inStockOffers = getInStockOffers(product);
      if (inStockOffers.length === 0) continue;

      const bestOffer = inStockOffers.reduce((a, b) => (a.price <= b.price ? a : b), inStockOffers[0]);
      if (bestOffer.price <= rule.targetPrice) {
        // 防重複洗版：同商品同目標價同即時價若已有紀錄則不重複發送
        const dedupeKey = `${product.id}::${bestOffer.price}::${rule.targetPrice}`;
        const alreadySent = state.notifications.some((n) => n.dedupeKey === dedupeKey);
        if (alreadySent) continue;

        const store = STORES[bestOffer.storeId] || STORES.pchome;
        const nowStr = new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        const notif = {
          id: "nf_real_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
          dedupeKey,
          productId: product.id,
          title: product.name,
          image: product.image || "./assets/icon-192.png",
          storeName: store.fullName,
          storeColor: store.color,
          oldPrice: product.msrp || bestOffer.price,
          newPrice: bestOffer.price,
          badge: "🎯 真實到價提醒",
          summary: `${store.name} 目前即時現貨價 ${formatNT(bestOffer.price)}，已達您設定的目標價 ${formatNT(rule.targetPrice)}！`,
          reasonText: `📉 即時售價 ${formatNT(bestOffer.price)} ≤ 目標價 ${formatNT(rule.targetPrice)}（真實命中）`,
          url: bestOffer.url,
          verifiedAt: nowStr,
          deliveryChannel:
            typeof Notification !== "undefined" && Notification.permission === "granted"
              ? "系統推播 + 站內通知"
              : "站內即時通知",
          read: false
        };

        state.notifications.unshift(notif);
        if (state.notifications.length > 30) state.notifications.length = 30;
        saveNotifications();

        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            new Notification(`🎯 真實到價提醒｜${store.name}`, {
              body: `${product.name} 現貨 ${formatNT(bestOffer.price)}（已達目標價 ${formatNT(rule.targetPrice)}）`,
              icon: "./assets/icon-192.png"
            });
          } catch {
            // ignore
          }
        }
        showRichAlertToast(notif);
        triggeredCount++;
      }
    }
    return triggeredCount;
  }

  function triggerPriceAlertVerification(product, customRule, mode = "auto") {
    const rule = customRule || state.alerts[product.id] || getDefaultRule(product);
    const inStockOffers = getInStockOffers(product);
    const bestOffer = inStockOffers.reduce((a, b) => (a.price <= b.price ? a : b), inStockOffers[0]);
    const currentPrice = bestOffer ? bestOffer.price : product.msrp;
    const store = STORES[bestOffer ? bestOffer.storeId : "pchome"] || STORES.pchome;

    let simulatedPrice = currentPrice;
    const triggerReasons = [];
    const wantTarget = rule.enableTarget && rule.targetPrice > 0;
    const wantDeal = rule.enableDeal;

    if (mode === "deal" || (!wantTarget && wantDeal)) {
      const pct = Math.max(rule.minDiscountPct || 5, 8);
      simulatedPrice = Math.max(99, Math.round((currentPrice * (1 - pct / 100)) / 10) * 10);
      triggerReasons.push(`🔥 限時特價降幅 ${pct}%（達 ≥${rule.minDiscountPct || 5}% 門檻）`);
    } else if (wantTarget) {
      const dropBelowTarget = Math.max(50, Math.round((rule.targetPrice * 0.03) / 10) * 10);
      simulatedPrice = Math.max(99, rule.targetPrice - dropBelowTarget);
      triggerReasons.push(`📉 低於目標價 ${formatNT(rule.targetPrice)}`);
      if (wantDeal) {
        const pct = Math.max(1, Math.round(((currentPrice - simulatedPrice) / Math.max(currentPrice, 1)) * 100));
        if (pct >= (rule.minDiscountPct || 5)) {
          triggerReasons.push(`🔥 同時符合特價降幅 ${pct}%`);
        }
      }
    } else {
      simulatedPrice = Math.max(99, Math.round((currentPrice * 0.92) / 10) * 10);
      triggerReasons.push("🔥 限時特價偵測");
    }

    const nowStr = new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const notif = {
      id: "nf_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      productId: product.id,
      title: product.name,
      image: product.image || "./assets/icon-192.png",
      storeName: store.fullName,
      storeColor: store.color,
      oldPrice: currentPrice,
      newPrice: simulatedPrice,
      badge: triggerReasons[0].startsWith("📉") ? "📉 低於目標價提醒" : "🔥 限時特價提醒",
      summary: `${store.name} 偵測特價 ${formatNT(simulatedPrice)}（原現貨最低 ${formatNT(currentPrice)}）`,
      reasonText: triggerReasons.join(" ＋ "),
      url: bestOffer ? bestOffer.url : store.searchUrl(product.queryKeyword || product.name),
      verifiedAt: nowStr,
      deliveryChannel:
        typeof Notification !== "undefined" && Notification.permission === "granted"
          ? "系統推播 + 站內通知"
          : "站內即時通知",
      read: false
    };

    state.notifications.unshift(notif);
    if (state.notifications.length > 30) state.notifications.length = 30;
    saveNotifications();

    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification(`${notif.badge}｜${product.brand || "比價雷達"}`, {
          body: `${notif.summary}｜${notif.reasonText}`,
          icon: "./assets/icon-192.png"
        });
      } catch {
        // fallback to in-app toast
      }
    }

    showRichAlertToast(notif);
    return notif;
  }

  // ========= 商品詳情比價 Modal =========
  function openCompareModal(productId) {
    const product = findProductById(productId);
    if (!product) return;
    state.activeModalProductId = productId;
    renderCompareModalContent();
    openModal(el.compareModal);
  }

  function renderCompareModalContent(lastVerifyNotif = null) {
    const product = findProductById(state.activeModalProductId);
    if (!product) return;

    el.modalCategoryBadge.textContent = product.category;
    el.modalProductTitle.textContent = product.name;

    const inStockOffers = getInStockOffers(product);
    const calcValue = (offer) =>
      state.modalPriceMode === "net" ? offer.price + (offer.shipping || 0) - (offer.cashback || 0) : offer.price;

    const visibleOffers = [...inStockOffers].sort((a, b) => calcValue(a) - calcValue(b));
    const bestPrice = visibleOffers.length ? calcValue(visibleOffers[0]) : product.msrp;
    const maxPrice = visibleOffers.length ? calcValue(visibleOffers[visibleOffers.length - 1]) : product.msrp;
    const histMin = product.history90d && product.history90d.length ? Math.min(...product.history90d) : bestPrice;

    const rule = state.alerts[product.id] || getDefaultRule(product);
    const perm = getNotifPermissionLabel();
    const extKw = product.queryKeyword || product.name;

    el.compareModalBody.innerHTML = `
      <div class="detail-top-grid">
        <div class="detail-img-box">
          <img src="${escapeHtml(product.image || "./assets/icon-192.png")}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" />
        </div>
        <div>
          <p style="margin:0;font-size:13.5px;color:#475569;">${escapeHtml(product.specs)}</p>
          <div class="detail-stats-row">
            <div class="stat-tile highlight">
              <span>${state.modalPriceMode === "net" ? "估算最低淨價（含運扣回饋）" : "即時現貨最低價"}</span>
              <strong class="num">${formatNT(bestPrice)}</strong>
            </div>
            <div class="stat-tile">
              <span>參考原價 / 近期低點</span>
              <strong class="num">${formatNT(histMin)}</strong>
            </div>
            <div class="stat-tile">
              <span>已即時核驗現貨</span>
              <strong class="num" style="color:#059669;">${inStockOffers.length} 筆直達賣場</strong>
            </div>
          </div>

          <div class="history-chart-card">
            <div class="history-chart-head">
              <span>📈 近期價格趨勢參考</span>
              <span class="advice-pill">${escapeHtml(product.buyAdvice || "✅ 已即時核驗有貨可下單")}</span>
            </div>
            ${renderFullHistoryChart(product.history90d || [bestPrice, bestPrice])}
          </div>
        </div>
      </div>

      <div class="detail-table-toolbar">
        <h3>即時現貨報價排行（由低到高）</h3>
        <select id="modalPriceModeSelect" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;font-weight:700;font-size:12.5px;">
          <option value="raw" ${state.modalPriceMode === "raw" ? "selected" : ""}>依商品標價由低到高</option>
          <option value="net" ${state.modalPriceMode === "net" ? "selected" : ""}>依含運扣回饋淨價由低到高</option>
        </select>
      </div>

      <div class="offer-table">
        ${visibleOffers
          .map((offer, idx) => {
            const store = STORES[offer.storeId] || STORES.pchome;
            const displayPrice = calcValue(offer);
            const diff = displayPrice - bestPrice;
            return `
              <div class="offer-row ${idx === 0 ? "rank-1" : ""}">
                <div class="rank-badge">${idx + 1}</div>
                <div class="offer-store-meta">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span class="store-pill" style="background:${store.color}">${escapeHtml(store.fullName)}</span>
                    ${offer.official ? `<span class="perk-chip">官方直營</span>` : ""}
                    ${offer.isSpecialDeal ? `<span class="perk-chip orange">🔥 特價</span>` : ""}
                  </div>
                  <span class="offer-seller-name" style="color:#0f172a;font-weight:700;">${escapeHtml(offer.name || product.name)}</span>
                  <span class="offer-seller-name">${escapeHtml(offer.seller)}</span>
                </div>
                <div class="offer-stock-col">
                  <span class="stock-status-text">✅ ${escapeHtml(offer.stockNote)}</span>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:11.5px;color:#64748b;">
                    <span>${offer.shipping === 0 ? "免運費" : `運費 $${offer.shipping}`}</span>
                    ${offer.fastShip ? `<span>・⚡快速到貨</span>` : ""}
                    ${offer.cashback > 0 ? `<span>・回饋約 $${offer.cashback}</span>` : ""}
                  </div>
                </div>
                <div class="offer-price-col">
                  <div class="offer-price-main num">${formatNT(displayPrice)}</div>
                  <div class="offer-diff-tag ${diff === 0 ? "best" : ""}">
                    ${diff === 0 ? (maxPrice > bestPrice ? `🏆 現貨最低（省 $${(maxPrice - bestPrice).toLocaleString()}）` : "🏆 即時現貨直達") : `+NT$ ${diff.toLocaleString()}`}
                  </div>
                </div>
                <div>
                  <a class="btn-buy-cta" href="${escapeHtml(offer.url)}" target="_blank" rel="noopener noreferrer">前往購買 ↗</a>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>

      <!-- 一鍵同步比對其餘知名購物網站（momo / 酷澎 / 蝦皮置頂） -->
      <div class="modal-ext-stores">
        <h4>🔎 同時比對各大知名購物網站「${escapeHtml(extKw)}」即時售價：</h4>
        <div class="modal-ext-grid">
          ${["momo", "coupang", "shopee", "pchome", "yahoo", "etmall", "eslite", "carrefour", "books", "rakuten", "elife", "senao"]
            .map((id) => STORES[id])
            .filter(Boolean)
            .map(
              (st) => `
                <a class="ext-store-link" href="${st.searchUrl(extKw)}" target="_blank" rel="noopener noreferrer">
                  <span class="store-dot" style="background:${st.color}"></span>
                  <span>${escapeHtml(st.name)} ↗</span>
                </a>
              `
            )
            .join("")}
        </div>
      </div>

      <!-- 降價與特價提醒規則 + 驗證測試區 -->
      <div class="alert-config-card">
        <div class="alert-config-head">
          <h4>🔔 追蹤低價與特價提醒設定（可立即驗證通知）</h4>
          <button type="button" class="perm-pill ${perm.granted ? "granted" : ""}" id="modalPermBtn" style="cursor:pointer;">
            ${perm.text}
          </button>
        </div>

        <form id="priceAlertForm">
          <div class="alert-rules-grid">
            <div class="alert-rule-item">
              <label>
                <input type="checkbox" id="ruleEnableTarget" ${rule.enableTarget ? "checked" : ""} />
                <span>📉 低於指定價格時通知</span>
              </label>
              <div class="alert-input-row">
                <span>低於 NT$</span>
                <input type="number" id="alertTargetInput" value="${rule.targetPrice}" min="1" step="1" />
              </div>
            </div>

            <div class="alert-rule-item">
              <label>
                <input type="checkbox" id="ruleEnableDeal" ${rule.enableDeal ? "checked" : ""} />
                <span>🔥 出現限時特價或降幅達標時通知</span>
              </label>
              <div class="alert-input-row">
                <span>降價達</span>
                <select id="alertDiscountSelect">
                  <option value="5" ${rule.minDiscountPct === 5 ? "selected" : ""}>5% 以上即通知</option>
                  <option value="10" ${rule.minDiscountPct === 10 ? "selected" : ""}>10% 以上（有感特價）</option>
                  <option value="15" ${rule.minDiscountPct === 15 ? "selected" : ""}>15% 以上（破盤下殺）</option>
                </select>
              </div>
            </div>
          </div>

          <div class="alert-actions-row">
            <span style="font-size:12px;color:#475569;">儲存後即保留商品快照於追蹤清單，隨時可模擬降價驗證通知是否正常送達。</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="submit" class="btn-small-blue">💾 儲存追蹤規則</button>
              <button type="button" class="btn-small-primary" id="verifyAlertNowBtn">🧪 模擬降價並驗證通知</button>
            </div>
          </div>
        </form>

        ${
          lastVerifyNotif
            ? `
            <div class="verify-result-box">
              <strong>✅ 通知驗證通過（${lastVerifyNotif.verifiedAt}）</strong><br />
              命中規則：${escapeHtml(lastVerifyNotif.reasonText)}<br />
              通知內容：${escapeHtml(lastVerifyNotif.summary)}（通道：${escapeHtml(lastVerifyNotif.deliveryChannel)}）
            </div>
          `
            : ""
        }
      </div>
    `;

    document.getElementById("modalPriceModeSelect").addEventListener("change", (e) => {
      state.modalPriceMode = e.target.value;
      renderCompareModalContent();
    });

    document.getElementById("modalPermBtn").addEventListener("click", async () => {
      await requestSystemNotificationPermission();
      renderCompareModalContent(lastVerifyNotif);
    });

    const readFormRule = () => ({
      enableTarget: document.getElementById("ruleEnableTarget").checked,
      targetPrice: Math.max(50, Number(document.getElementById("alertTargetInput").value) || 0),
      enableDeal: document.getElementById("ruleEnableDeal").checked,
      minDiscountPct: Number(document.getElementById("alertDiscountSelect").value) || 5
    });

    const persistProductTrack = (newRule) => {
      state.alerts[product.id] = newRule;
      state.watchlist.add(product.id);
      state.trackedSnapshots[product.id] = product;
      saveJson(ALERTS_KEY, state.alerts);
      saveWatchlist();
    };

    document.getElementById("priceAlertForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const newRule = readFormRule();
      if (!newRule.enableTarget && !newRule.enableDeal) {
        showToast("⚠️ 請至少勾選一項提醒條件（低於目標價或限時特價）");
        return;
      }
      persistProductTrack(newRule);
      renderResults();
      const realHits = checkLivePriceAlerts([product]);
      if (realHits > 0) {
        renderCompareModalContent(state.notifications[0]);
      } else {
        showToast("✅ 已儲存追蹤規則（可點擊「模擬降價並驗證通知」測試）");
      }
    });

    document.getElementById("verifyAlertNowBtn").addEventListener("click", () => {
      const newRule = readFormRule();
      if (!newRule.enableTarget && !newRule.enableDeal) {
        showToast("⚠️ 請至少勾選一項提醒條件才能進行驗證");
        return;
      }
      persistProductTrack(newRule);
      const notif = triggerPriceAlertVerification(product, newRule);
      renderResults();
      renderCompareModalContent(notif);
    });
  }

  // ========= 追蹤清單 Modal =========
  function saveWatchlist() {
    saveJson(WATCHLIST_KEY, Array.from(state.watchlist));
    saveJson(TRACKED_SNAPSHOTS_KEY, state.trackedSnapshots);
    saveJson(KEYWORD_WATCH_KEY, state.keywordAlerts);
    updateBadges();
  }

  function toggleWatchlist(productId) {
    const product = findProductById(productId);
    if (state.watchlist.has(productId)) {
      state.watchlist.delete(productId);
      delete state.trackedSnapshots[productId];
      showToast("已從追蹤清單移除");
    } else if (product) {
      state.watchlist.add(productId);
      state.trackedSnapshots[productId] = product;
      if (!state.alerts[productId]) {
        state.alerts[productId] = getDefaultRule(product);
        saveJson(ALERTS_KEY, state.alerts);
      }
      showToast("♥ 已加入追蹤並套用預設降價／特價提醒規則");
    }
    saveWatchlist();
    renderResults();
  }

  function openWatchlistModal() {
    renderWatchlistModalContent();
    openModal(el.watchlistModal);
  }

  function renderWatchlistModalContent() {
    const savedProducts = Array.from(state.watchlist)
      .map((pid) => findProductById(pid))
      .filter(Boolean);
    const hasAny = savedProducts.length > 0 || state.keywordAlerts.length > 0;

    if (!hasAny) {
      el.watchlistModalBody.innerHTML = `
        <div style="text-align:center;padding:30px 12px;color:#64748b;">
          <div style="font-size:36px;margin-bottom:8px;">♡</div>
          <p style="margin:0 0 14px;">目前尚未追蹤任何商品。點擊任一即時商品卡片右上角「♡」，即可加入追蹤並驗證低價與特價通知！</p>
          ${
            state.liveProducts.length > 0
              ? `<button type="button" class="btn-small-primary" id="quickAddSampleWatch">一鍵追蹤目前最熱門前 2 款商品</button>`
              : ""
          }
        </div>
      `;
      const qBtn = document.getElementById("quickAddSampleWatch");
      if (qBtn) {
        qBtn.addEventListener("click", () => {
          state.liveProducts.slice(0, 2).forEach((p) => {
            state.watchlist.add(p.id);
            state.trackedSnapshots[p.id] = p;
            state.alerts[p.id] = getDefaultRule(p);
          });
          saveJson(ALERTS_KEY, state.alerts);
          saveWatchlist();
          renderResults();
          renderWatchlistModalContent();
          showToast("♥ 已將目前熱門商品加入追蹤清單！");
        });
      }
      return;
    }

    el.watchlistModalBody.innerHTML = `
      <div class="watchlist-toolbar">
        <span style="font-size:13px;color:#475569;">共追蹤 <strong>${savedProducts.length}</strong> 款商品${state.keywordAlerts.length ? ` ＋ <strong>${state.keywordAlerts.length}</strong> 組關鍵字` : ""}</span>
        ${
          savedProducts.length > 0
            ? `<button type="button" class="btn-small-primary" id="batchVerifyWatchBtn">🧪 批次驗證全部商品降價通知</button>`
            : ""
        }
      </div>

      ${savedProducts
        .map((p) => {
          const best = getBestInStockPrice(p);
          const rule = state.alerts[p.id] || getDefaultRule(p);
          const ruleSummary = [
            rule.enableTarget ? `低於 ${formatNT(rule.targetPrice)}` : "",
            rule.enableDeal ? `特價降幅 ≥${rule.minDiscountPct}%` : ""
          ]
            .filter(Boolean)
            .join(" ／ ");

          return `
            <div class="watchlist-item">
              <img src="${escapeHtml(p.image || "./assets/icon-192.png")}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(p.name)}" />
              <div class="watchlist-item-info">
                <h4>${escapeHtml(p.name)}</h4>
                <div style="font-size:13px;color:#ea580c;font-weight:800;">現貨最低：${formatNT(best)}</div>
                <div style="font-size:11.5px;color:#1d4ed8;font-weight:600;">🔔 提醒條件：${escapeHtml(ruleSummary || "未啟用")}</div>
              </div>
              <div class="watchlist-item-actions">
                <button type="button" class="btn-small-primary" data-watch-verify="${escapeHtml(p.id)}">🧪 驗證通知</button>
                <button type="button" class="btn-outline" data-watch-open="${escapeHtml(p.id)}" style="padding:6px 10px;">調整規則</button>
                <button type="button" class="btn-outline" data-watch-remove="${escapeHtml(p.id)}" style="padding:6px 10px;">移除</button>
              </div>
            </div>
          `;
        })
        .join("")}

      ${state.keywordAlerts
        .map(
          (kw, idx) => `
          <div class="watchlist-item">
            <div style="width:56px;height:56px;border-radius:8px;background:#eff6ff;display:flex;align-items:center;justify-content:center;font-size:22px;">🔎</div>
            <div class="watchlist-item-info">
              <h4>關鍵字特價追蹤：「${escapeHtml(kw)}」</h4>
              <div style="font-size:12px;color:#475569;">即時監控跨平台限時特價與低價通知</div>
            </div>
            <div class="watchlist-item-actions">
              <button type="button" class="btn-small-blue" data-kw-search="${escapeHtml(kw)}">立即搜尋</button>
              <button type="button" class="btn-outline" data-kw-remove="${idx}" style="padding:6px 10px;">移除</button>
            </div>
          </div>
        `
        )
        .join("")}
    `;

    const batchBtn = document.getElementById("batchVerifyWatchBtn");
    if (batchBtn) {
      batchBtn.addEventListener("click", () => {
        savedProducts.forEach((p, idx) => {
          setTimeout(() => triggerPriceAlertVerification(p), idx * 350);
        });
        showToast(`🧪 已觸發 ${savedProducts.length} 款追蹤商品的降價／特價通知驗證！`);
      });
    }
  }

  // ========= 通知驗證中心 Modal =========
  function openNotifModal() {
    let changed = false;
    state.notifications.forEach((n) => {
      if (!n.read) {
        n.read = true;
        changed = true;
      }
    });
    if (changed) saveNotifications();

    renderNotifModalContent();
    openModal(el.notifModal);
  }

  function renderNotifModalContent() {
    const perm = getNotifPermissionLabel();
    el.notifModalBody.innerHTML = `
      <div class="notif-status-card">
        <div>
          <strong style="font-size:14px;">推播通知狀態：${perm.text}</strong>
          <div style="font-size:12.5px;color:#475569;">啟用瀏覽器推播後，即使切換分頁也能收到真實桌面／手機通知；未授權時仍會以站內通知即時驗證。</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-small-blue" id="notifEnablePermBtn">🔔 測試系統推播</button>
          <button type="button" class="btn-small-primary" id="notifQuickSimBtn">🧪 模擬一筆特價驗證</button>
        </div>
      </div>

      <div class="notif-toolbar">
        <strong style="font-size:14.5px;">已驗證通知紀錄（${state.notifications.length} 筆）</strong>
        ${state.notifications.length > 0 ? `<button type="button" class="text-btn" id="clearNotifsBtn">清空紀錄</button>` : ""}
      </div>

      ${
        state.notifications.length === 0
          ? `<div style="text-align:center;padding:28px 10px;color:#64748b;border:1px dashed #cbd5e1;border-radius:12px;">
              尚未有觸發紀錄。點擊上方「🧪 模擬一筆特價驗證」或在任一商品詳情頁按「模擬降價並驗證通知」，即可立即驗證提醒流程！
            </div>`
          : state.notifications
              .map(
                (n) => `
                <div class="notif-card">
                  <img src="${escapeHtml(n.image || "./assets/icon-192.png")}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="" />
                  <div class="notif-card-body">
                    <div class="notif-card-head">
                      <span class="perk-chip orange">${escapeHtml(n.badge)}</span>
                      <span class="perk-chip green">✅ 驗證通過・${escapeHtml(n.deliveryChannel)}</span>
                      <span class="notif-time">${escapeHtml(n.verifiedAt)}</span>
                    </div>
                    <h4>${escapeHtml(n.title)}</h4>
                    <p>${escapeHtml(n.summary)}<br /><span style="color:#1d4ed8;font-weight:600;">命中條件：${escapeHtml(n.reasonText)}</span></p>
                    <div style="display:flex;gap:10px;align-items:center;">
                      <a href="${escapeHtml(n.url)}" target="_blank" rel="noopener noreferrer" class="btn-small-primary" style="padding:5px 11px;font-size:12px;">立即前往購買 ↗</a>
                      <button type="button" class="text-btn" data-notif-open-prod="${escapeHtml(n.productId)}">查看比價詳情</button>
                    </div>
                  </div>
                </div>
              `
              )
              .join("")
      }
    `;

    document.getElementById("notifEnablePermBtn").addEventListener("click", async () => {
      await requestSystemNotificationPermission();
      renderNotifModalContent();
    });

    document.getElementById("notifQuickSimBtn").addEventListener("click", () => {
      const pool = state.liveProducts.length ? state.liveProducts : PRODUCTS;
      const targetProd =
        Array.from(state.watchlist).map(findProductById).find(Boolean) ||
        pool[Math.floor(Math.random() * pool.length)];
      if (targetProd) {
        triggerPriceAlertVerification(targetProd);
        if (state.notifications[0]) state.notifications[0].read = true;
        saveNotifications();
        renderNotifModalContent();
      }
    });

    const clearBtn = document.getElementById("clearNotifsBtn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        state.notifications = [];
        saveNotifications();
        renderNotifModalContent();
      });
    }
  }

  // ========= 手機加入主畫面 Modal =========
  function openInstallModal() {
    el.installModalBody.innerHTML = `
      <div class="install-preview-box">
        <div class="phone-icon-preview">
          <img src="./assets/apple-touch-icon.png" alt="比價雷達手機主畫面圖示" />
          <span>比價雷達</span>
        </div>
        <div>
          <h3 style="margin:0 0 6px;font-size:16.5px;">主畫面圖示與網站 LOGO 100% 一致</h3>
          <p style="margin:0;font-size:13px;color:#dbeafe;">已內建 iOS <code>apple-touch-icon (180×180)</code> 與 Android <code>manifest.json (192×192 / 512×512 Maskable)</code>，加入手機主畫面即顯示完全相同的專屬 LOGO！</p>
        </div>
      </div>

      ${
        state.deferredInstallPrompt
          ? `<button type="button" class="btn-buy-cta" id="triggerNativeInstallBtn" style="width:100%;margin-bottom:14px;">📲 一鍵安裝到主畫面（PWA）</button>`
          : ""
      }

      <div class="arch-step">
        <div class="arch-num">🍎</div>
        <div>
          <h4>iPhone / iPad（Safari）加入步驟</h4>
          <p>用 Safari 開啟本網站 → 點擊下方 <strong>「分享 ⬆️」</strong> → 選擇 <strong>「加入主畫面」</strong> → 點選「新增」。</p>
        </div>
      </div>
      <div class="arch-step">
        <div class="arch-num">🤖</div>
        <div>
          <h4>Android 手機（Chrome）加入步驟</h4>
          <p>用 Chrome 開啟本網站 → 點擊右上角 <strong>「⋮ 選單」</strong> → 選擇 <strong>「新增至主畫面 / 安裝應用程式」</strong>。</p>
        </div>
      </div>
    `;

    const nativeBtn = document.getElementById("triggerNativeInstallBtn");
    if (nativeBtn && state.deferredInstallPrompt) {
      nativeBtn.addEventListener("click", async () => {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        closeAllModals();
      });
    }

    openModal(el.installModal);
  }

  async function forceRefreshLiveStock() {
    if (el.verifyStockBtn.classList.contains("spinning")) return;
    scrollToTop(true);
    el.verifyStockBtn.classList.add("spinning");
    el.verifyStockBtn.disabled = true;
    showToast("🔄 正在重新連線各大電商同步最新人氣與即時庫存…");
    await fetchLiveData({ refresh: true });
    el.verifyStockBtn.classList.remove("spinning");
    el.verifyStockBtn.disabled = false;
    showToast("✅ 已更新為最新即時現貨商品與報價！");
  }

  function applyPriceInputs() {
    const minStr = el.minPriceInput.value.trim();
    const maxStr = el.maxPriceInput.value.trim();
    let minV = minStr !== "" ? Number(minStr) : null;
    let maxV = maxStr !== "" ? Number(maxStr) : null;

    if (minV !== null && minV < 0) minV = 0;
    if (maxV !== null && maxV < 0) maxV = 0;

    if (minV !== null && maxV !== null && minV > maxV) {
      [minV, maxV] = [maxV, minV];
      el.minPriceInput.value = String(minV);
      el.maxPriceInput.value = String(maxV);
      showToast(`ℹ️ 已自動調整價格區間為 $${minV.toLocaleString()} ～ $${maxV.toLocaleString()}`);
    }

    state.minPrice = minV;
    state.maxPrice = maxV;
    renderResults();
  }

  function resetAllFilters() {
    const needRefetch = Boolean(state.query.trim()) || state.category !== "全部商品";
    state.query = "";
    state.category = "全部商品";
    state.specialDealOnly = false;
    state.fastShipOnly = false;
    state.freeShipOnly = false;
    state.officialOnly = false;
    state.selectedStores = new Set(Object.keys(STORES));
    state.minPrice = null;
    state.maxPrice = null;
    state.sortBy = "popular_desc";

    el.searchInput.value = "";
    el.clearSearchBtn.classList.add("hidden");
    el.filterSpecialDeal.checked = false;
    el.filterFastShip.checked = false;
    el.filterFreeShip.checked = false;
    el.filterOfficial.checked = false;
    el.minPriceInput.value = "";
    el.maxPriceInput.value = "";
    el.sortSelect.value = "popular_desc";

    if (needRefetch) {
      fetchLiveData();
    } else {
      renderResults();
    }
  }

  function bindEvents() {
    let isComposing = false;
    let searchTimer = null;

    const scheduleSearch = (immediate = false) => {
      if (searchTimer) clearTimeout(searchTimer);
      if (immediate) {
        scrollToTop(true);
        fetchLiveData();
      } else {
        searchTimer = setTimeout(() => {
          scrollToTop(true);
          fetchLiveData();
        }, 450);
      }
    };

    const searchWrap = el.searchForm.querySelector(".search-input-wrap");
    if (searchWrap) {
      searchWrap.addEventListener("click", (e) => {
        if (e.target !== el.clearSearchBtn) el.searchInput.focus();
      });
    }

    el.searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      state.query = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.query.trim());
      scheduleSearch(true);
    });

    el.searchInput.addEventListener("compositionstart", () => {
      isComposing = true;
    });

    el.searchInput.addEventListener("compositionend", () => {
      isComposing = false;
      state.query = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.query.trim());
      scrollToTop(true);
      scheduleSearch(false);
    });

    el.searchInput.addEventListener("input", () => {
      el.clearSearchBtn.classList.toggle("hidden", !el.searchInput.value.trim());
      if (isComposing) return;
      state.query = el.searchInput.value;
      scrollToTop(true);
      scheduleSearch(false);
    });

    el.clearSearchBtn.addEventListener("click", () => {
      state.query = "";
      el.searchInput.value = "";
      el.clearSearchBtn.classList.add("hidden");
      scheduleSearch(true);
    });

    el.resetHomeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      scrollToTop(true);
      resetAllFilters();
    });

    // 熱門關鍵字即時搜尋
    document.querySelectorAll(".hot-tag").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kw = btn.getAttribute("data-kw") || "";
        el.searchInput.value = kw;
        state.query = kw;
        el.clearSearchBtn.classList.remove("hidden");
        scheduleSearch(true);
      });
    });

    // 分類頁籤 → 即時抓取該分類目前最有人氣的商品並回到最上方
    el.categoryTabs.addEventListener("click", (e) => {
      const btn = e.target.closest(".cat-tab");
      if (!btn) return;
      state.category = btn.getAttribute("data-cat");
      state.query = "";
      el.searchInput.value = "";
      el.clearSearchBtn.classList.add("hidden");
      scrollToTop(true);
      fetchLiveData();
    });

    // 側邊篩選
    el.filterSpecialDeal.addEventListener("change", (e) => {
      state.specialDealOnly = e.target.checked;
      renderResults();
    });
    el.filterFastShip.addEventListener("change", (e) => {
      state.fastShipOnly = e.target.checked;
      renderResults();
    });
    el.filterFreeShip.addEventListener("change", (e) => {
      state.freeShipOnly = e.target.checked;
      renderResults();
    });
    el.filterOfficial.addEventListener("change", (e) => {
      state.officialOnly = e.target.checked;
      renderResults();
    });

    el.storeFilterList.addEventListener("change", (e) => {
      const cb = e.target.closest(".store-checkbox");
      if (!cb) return;
      if (cb.checked) state.selectedStores.add(cb.value);
      else state.selectedStores.delete(cb.value);
      renderResults();
    });

    el.toggleAllStoresBtn.addEventListener("click", () => {
      if (state.selectedStores.size === Object.keys(STORES).length) {
        state.selectedStores.clear();
      } else {
        state.selectedStores = new Set(Object.keys(STORES));
      }
      renderResults();
    });

    el.applyPriceBtn.addEventListener("click", applyPriceInputs);
    [el.minPriceInput, el.maxPriceInput].forEach((inp) => {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyPriceInputs();
        }
      });
    });

    document.querySelectorAll(".price-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        el.minPriceInput.value = chip.getAttribute("data-min");
        el.maxPriceInput.value = chip.getAttribute("data-max");
        applyPriceInputs();
      });
    });

    el.resetFiltersBtn.addEventListener("click", resetAllFilters);

    el.sortSelect.addEventListener("change", (e) => {
      state.sortBy = e.target.value;
      renderResults();
    });

    document.querySelectorAll(".view-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".view-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.viewMode = btn.getAttribute("data-view");
        renderResults();
      });
    });

    el.activeFiltersBar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-clear]");
      if (!btn) return;
      const act = btn.getAttribute("data-clear");
      if (act === "clearQuery") {
        state.query = "";
        el.searchInput.value = "";
        el.clearSearchBtn.classList.add("hidden");
        fetchLiveData();
        return;
      } else if (act === "clearCategory") {
        state.category = "全部商品";
        fetchLiveData();
        return;
      } else if (act === "clearDeal") {
        state.specialDealOnly = false;
        el.filterSpecialDeal.checked = false;
      } else if (act === "clearFast") {
        state.fastShipOnly = false;
        el.filterFastShip.checked = false;
      } else if (act === "clearFree") {
        state.freeShipOnly = false;
        el.filterFreeShip.checked = false;
      } else if (act === "clearOfficial") {
        state.officialOnly = false;
        el.filterOfficial.checked = false;
      } else if (act === "clearPrice") {
        state.minPrice = null;
        state.maxPrice = null;
        el.minPriceInput.value = "";
        el.maxPriceInput.value = "";
      } else if (act === "resetStores") {
        state.selectedStores = new Set(Object.keys(STORES));
      }
      renderResults();
    });

    el.resultsContainer.addEventListener("click", (e) => {
      const watchBtn = e.target.closest("[data-toggle-watch]");
      if (watchBtn) {
        e.stopPropagation();
        toggleWatchlist(watchBtn.getAttribute("data-toggle-watch"));
        return;
      }
      const openEl = e.target.closest("[data-open-modal]");
      if (openEl) {
        openCompareModal(openEl.getAttribute("data-open-modal"));
      }
    });

    el.openTop3LiveBtn.addEventListener("click", () => {
      const kw = state.query.trim();
      if (!kw) return;
      let blocked = 0;
      ["momo", "coupang", "shopee"].forEach((sid) => {
        const w = window.open(STORES[sid].searchUrl(kw), "_blank", "noopener,noreferrer");
        if (!w) blocked++;
      });
      if (blocked > 0) {
        showToast("ℹ️ 瀏覽器已攔截部分彈出分頁，您可直接逐一點擊下方各平台按鈕前往查價！");
      }
    });

    el.trackKeywordBtn.addEventListener("click", () => {
      const kw = state.query.trim();
      if (!kw) return;
      if (!state.keywordAlerts.includes(kw)) {
        state.keywordAlerts.push(kw);
        saveWatchlist();
        showToast(`🔔 已將「${kw}」加入關鍵字特價追蹤清單！`);
      } else {
        showToast(`「${kw}」已在您的追蹤清單中`);
      }
    });

    el.verifyStockBtn.addEventListener("click", forceRefreshLiveStock);
    el.openWatchlistBtn.addEventListener("click", openWatchlistModal);
    el.openNotifBtn.addEventListener("click", openNotifModal);
    el.sidebarOpenNotifBtn.addEventListener("click", () => {
      setMobileSidebar(false);
      openNotifModal();
    });

    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", closeAllModals);
    });

    [el.compareModal, el.watchlistModal, el.notifModal].forEach((backdrop) => {
      if (backdrop) {
        backdrop.addEventListener("click", (e) => {
          if (e.target === backdrop) closeAllModals();
        });
      }
    });

    el.watchlistModalBody.addEventListener("click", (e) => {
      const verifyBtn = e.target.closest("[data-watch-verify]");
      if (verifyBtn) {
        const p = findProductById(verifyBtn.getAttribute("data-watch-verify"));
        if (p) triggerPriceAlertVerification(p);
        return;
      }
      const openBtn = e.target.closest("[data-watch-open]");
      if (openBtn) {
        openCompareModal(openBtn.getAttribute("data-watch-open"));
        return;
      }
      const remBtn = e.target.closest("[data-watch-remove]");
      if (remBtn) {
        const pid = remBtn.getAttribute("data-watch-remove");
        state.watchlist.delete(pid);
        delete state.trackedSnapshots[pid];
        saveWatchlist();
        renderWatchlistModalContent();
        renderResults();
        return;
      }
      const kwSearch = e.target.closest("[data-kw-search]");
      if (kwSearch) {
        const kw = kwSearch.getAttribute("data-kw-search");
        el.searchInput.value = kw;
        state.query = kw;
        el.clearSearchBtn.classList.remove("hidden");
        closeAllModals();
        fetchLiveData();
        return;
      }
      const kwRem = e.target.closest("[data-kw-remove]");
      if (kwRem) {
        state.keywordAlerts.splice(Number(kwRem.getAttribute("data-kw-remove")), 1);
        saveWatchlist();
        renderWatchlistModalContent();
      }
    });

    el.notifModalBody.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-notif-open-prod]");
      if (btn) openCompareModal(btn.getAttribute("data-notif-open-prod"));
    });

    el.mobileFilterBtn.addEventListener("click", () => setMobileSidebar(true));
    el.closeSidebarBtn.addEventListener("click", () => setMobileSidebar(false));
    el.sidebarBackdrop.addEventListener("click", () => setMobileSidebar(false));

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeAllModals();
        setMobileSidebar(false);
      }
    });

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
    });
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // 初始化並即時抓取全站最有人氣商品
  updateBadges();
  renderCategories();
  bindEvents();
  fetchLiveData();
})();
