/**
 * PriceRadar 比價雷達 — v5.1 旗艦版前端引擎
 * 完整功能：
 * 1. 5 大即時現貨平台抓價 + 12 大知名購物網站快速比價
 * 2. 網購神卡＋運費「真實到手價」統一計算與精準排序（含自訂回饋 %）
 * 3. 精準過濾（排除配件／耗材、排除福利品／二手、依 brandKey 聚合動態品牌膠囊）
 * 4. 手機「雙欄精簡」／「完整卡片」／「跨站直列」三模切換與精簡跨站直達條
 * 5. 搜尋歷史紀錄＋快捷建議彈層、完整中文 IME 支援、安全 XSS/URL 協議防護
 * 6. Cloudflare D1 真實累積歷史價格曲線（含真實日期與創歷史新低標記）
 * 7. 標準 RFC 8291/8292 Web Push 訂閱／退訂、權限降級引導與 D1 雲端警報同步
 */

(function () {
  "use strict";

  const WATCHLIST_KEY = "priceradar_watchlist_v3";
  const TRACKED_SNAPSHOTS_KEY = "priceradar_tracked_items_v3";
  const ALERTS_KEY = "priceradar_alerts_v3";
  const NOTIFS_KEY = "priceradar_notifs_v3";
  const KEYWORD_WATCH_KEY = "priceradar_kw_watch_v3";
  const SEARCH_HISTORY_KEY = "priceradar_search_hist_v5";
  const CARD_PREF_KEY = "priceradar_card_pref_v5";
  const VIEW_PREF_KEY = "priceradar_view_pref_v5";

  const CLOUD_API_BASE = "https://priceradar-api.iamlee1021.workers.dev";

  function sanitizeCustomRate(val, fallback = 5) {
    if (val === "" || val === null || val === undefined) return fallback;
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(0, Math.min(30, num));
  }

  const savedCardPref = loadJson(CARD_PREF_KEY, { cardId: "cube", customRate: 5 });
  const initialCardId =
    savedCardPref && typeof savedCardPref.cardId === "string" && CREDIT_CARDS[savedCardPref.cardId]
      ? savedCardPref.cardId
      : "cube";
  const initialCustomRate = sanitizeCustomRate(
    savedCardPref ? savedCardPref.customRate : undefined,
    5
  );
  const defaultView = loadJson(VIEW_PREF_KEY, window.innerWidth <= 680 ? "compact" : "cards");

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
    liveJumpExpanded: false,
    // 精準過濾條件
    excludeAccessories: true,
    excludeRefurbished: true,
    selectedBrand: "",
    selectedBrandLabel: "",
    specialDealOnly: false,
    fastShipOnly: false,
    freeShipOnly: false,
    officialOnly: false,
    selectedStores: new Set(Object.keys(STORES)),
    minPrice: null,
    maxPrice: null,
    sortBy: "popular_desc",
    viewMode: defaultView, // "compact" | "cards" | "offers"
    // 網購神卡試算
    creditCardId: initialCardId,
    customCardRate: initialCustomRate,
    // 追蹤、通知、搜尋歷史與背景 Web Push
    watchlist: new Set(loadJson(WATCHLIST_KEY, [])),
    trackedSnapshots: loadJson(TRACKED_SNAPSHOTS_KEY, {}),
    alerts: loadJson(ALERTS_KEY, {}),
    keywordAlerts: loadJson(KEYWORD_WATCH_KEY, []),
    notifications: loadJson(NOTIFS_KEY, []),
    searchHistory: loadJson(SEARCH_HISTORY_KEY, []),
    pushSubscription: null,
    activeModalProductId: null,
    modalPriceMode: "net"
  };

  const el = {
    searchShell: document.querySelector(".search-shell"),
    searchForm: document.getElementById("searchForm"),
    searchInput: document.getElementById("searchInput"),
    clearSearchBtn: document.getElementById("clearSearchBtn"),
    searchDropdown: document.getElementById("searchDropdown"),
    categoryTabs: document.getElementById("categoryTabs"),
    storeFilterList: document.getElementById("storeFilterList"),
    creditCardSelect: document.getElementById("creditCardSelect"),
    customRateRow: document.getElementById("customRateRow"),
    customRateInput: document.getElementById("customRateInput"),
    cardCalcHint: document.getElementById("cardCalcHint"),
    filterExcludeAcc: document.getElementById("filterExcludeAcc"),
    filterExcludeRefurb: document.getElementById("filterExcludeRefurb"),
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
    brandPillsBar: document.getElementById("brandPillsBar"),
    activeFiltersBar: document.getElementById("activeFiltersBar"),
    fallbackHintBanner: document.getElementById("fallbackHintBanner"),
    liveJumpPanel: document.getElementById("liveJumpPanel"),
    liveJumpKeyword: document.getElementById("liveJumpKeyword"),
    liveJumpGrid: document.getElementById("liveJumpGrid"),
    liveJumpMobilePills: document.getElementById("liveJumpMobilePills"),
    toggleLiveJumpBtn: document.getElementById("toggleLiveJumpBtn"),
    openTop3LiveBtn: document.getElementById("openTop3LiveBtn"),
    trackKeywordBtn: document.getElementById("trackKeywordBtn"),
    verifyStockBtn: document.getElementById("verifyStockBtn"),
    watchlistCount: document.getElementById("watchlistCount"),
    openWatchlistBtn: document.getElementById("openWatchlistBtn"),
    notifCount: document.getElementById("notifCount"),
    openNotifBtn: document.getElementById("openNotifBtn"),
    sidebarOpenNotifBtn: document.getElementById("sidebarOpenNotifBtn"),
    sidebarPushDesc: document.getElementById("sidebarPushDesc"),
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
    } catch {}
  }

  function formatNT(num) {
    return "NT$ " + Math.round(Number(num || 0)).toLocaleString("zh-TW");
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpUrl(rawUrl, fallback = "#") {
    if (!rawUrl || typeof rawUrl !== "string") return fallback;
    try {
      const parsed = new URL(rawUrl.trim(), location.href);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.href;
      }
    } catch {}
    return fallback;
  }

  function safeImageUrl(rawUrl, fallback = "./assets/icon-192.png") {
    if (!rawUrl || typeof rawUrl !== "string") return fallback;
    const trimmed = rawUrl.trim();
    if (/^\.\/assets\/[a-zA-Z0-9._-]+$/.test(trimmed)) return trimmed;
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          return parsed.href;
        }
      } catch {}
    }
    return fallback;
  }

  function scrollToTop(smooth = true) {
    if (window.scrollY > 20) {
      window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    }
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
    const imgSrc = escapeHtml(safeImageUrl(notif.image));
    const linkHref = escapeHtml(safeHttpUrl(notif.url));
    card.innerHTML = `
      <img src="${imgSrc}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="" />
      <div style="flex:1;min-width:0;">
        <div style="font-size:11.5px;font-weight:800;color:#ea580c;">${escapeHtml(notif.badge)}</div>
        <div style="font-size:13px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(notif.title)}</div>
        <div style="font-size:12px;color:#475569;">${escapeHtml(notif.summary)}</div>
        <div style="display:flex;gap:8px;margin-top:6px;">
          <a href="${linkHref}" target="_blank" rel="noopener noreferrer" style="font-size:12px;font-weight:700;color:#1d4ed8;">前往賣場 ↗</a>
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

  // ========= 網購神卡真實到手價試算 =========
  function getCardRateForStore(storeId) {
    const card = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;
    if (card.id === "none") return 0;
    if (card.id === "custom") return Math.max(0, Math.min(0.3, sanitizeCustomRate(state.customCardRate, 0) / 100));
    if (card.storeRates && typeof card.storeRates[storeId] === "number") return card.storeRates[storeId];
    return card.defaultRate || 0;
  }

  function computeOfferNet(offer) {
    const rawPrice = Number(offer.price || 0);
    const ship = Math.max(0, Number(offer.shipping || 0));
    const rate = getCardRateForStore(offer.storeId);
    const cardReward = Math.round(rawPrice * rate);
    const netPrice = rawPrice + ship - cardReward;
    return { rawPrice, shipping: ship, rate, cardReward, netPrice };
  }

  function formatRatePct(rate) {
    const pct = Number((Number(rate || 0) * 100).toFixed(1));
    return `${pct}%`;
  }

  function getCardBadgeLabel(cardCfg, netInfo) {
    if (!cardCfg || cardCfg.id === "none") return "";
    const rateStr = formatRatePct(netInfo ? netInfo.rate : 0);
    if (cardCfg.id === "custom") return `自訂 ${rateStr}`;
    const baseName = String(cardCfg.shortName || cardCfg.name)
      .replace(/\s*\d+(?:\.\d+)?%\s*$/, "")
      .trim();
    return `${baseName} ${rateStr}`;
  }

  function initCreditCardUI() {
    el.creditCardSelect.innerHTML = Object.values(CREDIT_CARDS)
      .map((c) => `<option value="${c.id}" ${c.id === state.creditCardId ? "selected" : ""}>${escapeHtml(c.name)}</option>`)
      .join("");
    el.customRateInput.value = String(state.customCardRate);
    el.customRateRow.classList.toggle("hidden", state.creditCardId !== "custom");
    updateCardHint();
  }

  function updateCardHint() {
    const card = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;
    if (card.id === "none") {
      el.cardCalcHint.textContent = "目前以原始標價比較；選擇常用信用卡可自動扣除刷卡回饋算出真實到手價。";
    } else if (card.id === "custom") {
      el.cardCalcHint.textContent = `已套用自訂 ${state.customCardRate}% 回饋：自動計入運費並扣除回饋，找出最划算賣場。`;
    } else {
      el.cardCalcHint.textContent = `已套用「${card.shortName}」回饋規則，價格與排序已即時標示真實到手淨價！`;
    }
  }

  // ========= 搜尋歷史紀錄與建議彈層 =========
  function addSearchHistory(kw) {
    const clean = (kw || "").trim();
    if (!clean || clean.length < 2) return;
    state.searchHistory = [clean, ...state.searchHistory.filter((x) => x !== clean)].slice(0, 8);
    saveJson(SEARCH_HISTORY_KEY, state.searchHistory);
  }

  function renderSearchDropdown() {
    const quickExplore = ["除濕機", "掃地機器人", "氣炸鍋", "藍牙耳機", "行動電源", "保溫杯", "衛生紙"];
    const hasHist = state.searchHistory.length > 0;

    el.searchDropdown.innerHTML = `
      ${
        hasHist
          ? `<div class="search-dd-section">
              <div class="search-dd-head">
                <span>🕘 最近搜尋紀錄</span>
                <button type="button" class="mini-link" id="clearAllHistBtn">清空紀錄</button>
              </div>
              <div class="search-dd-chips">
                ${state.searchHistory
                  .map(
                    (h) => `
                    <span class="search-hist-chip" data-pick-kw="${escapeHtml(h)}">
                      <span>${escapeHtml(h)}</span>
                      <button type="button" class="hist-del" data-del-hist="${escapeHtml(h)}" aria-label="移除紀錄">✕</button>
                    </span>
                  `
                  )
                  .join("")}
              </div>
            </div>`
          : ""
      }
      <div class="search-dd-section">
        <div class="search-dd-head"><span>✨ 快速分類與熱門探索</span></div>
        <div class="search-dd-chips">
          ${quickExplore
            .map((k) => `<span class="search-hist-chip" data-pick-kw="${escapeHtml(k)}">🔎 ${escapeHtml(k)}</span>`)
            .join("")}
        </div>
      </div>
    `;
  }

  function openSearchDropdown() {
    renderSearchDropdown();
    el.searchDropdown.classList.remove("hidden");
  }

  function closeSearchDropdown() {
    el.searchDropdown.classList.add("hidden");
  }

  // ========= Cloudflare Web Push 背景自動推播 =========
  function urlBase64ToUint8Array(base64String) {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
    return out;
  }

  function getNotificationPermissionState() {
    if (typeof Notification === "undefined") return "unsupported";
    return Notification.permission;
  }

  async function initExistingPushSubscription() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      state.pushSubscription = null;
      updateSidebarPushStatus();
      return;
    }
    if (getNotificationPermissionState() !== "granted") {
      state.pushSubscription = null;
      updateSidebarPushStatus();
      return;
    }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      state.pushSubscription = sub || null;
      updateSidebarPushStatus();
    } catch {
      state.pushSubscription = null;
      updateSidebarPushStatus();
    }
  }

  function updateSidebarPushStatus() {
    if (!el.sidebarPushDesc) return;
    const perm = getNotificationPermissionState();
    if (perm === "denied") {
      el.sidebarPushDesc.textContent = "⚠️ 瀏覽器已封鎖通知權限，請點擊下方前往通知中心查看重新開啟步驟。";
    } else if (state.pushSubscription && perm === "granted") {
      el.sidebarPushDesc.textContent = "✅ 已連線雲端背景推播！Cloudflare 每 3 小時自動巡檢追蹤商品，降價立即通知。";
    } else {
      el.sidebarPushDesc.textContent = "啟用瀏覽器 Web Push 後，即使關閉網頁也能每 3 小時由雲端自動巡檢降價並推播通知。";
    }
  }

  async function enableCloudWebPush() {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
      showToast("ℹ️ 此瀏覽器不支援背景 Web Push（iPhone 請先用 Safari 加入主畫面後開啟）。");
      return null;
    }
    if (Notification.permission === "denied") {
      showToast("⚠️ 通知權限已被瀏覽器封鎖，請點網址列左側鎖頭／設定重新允許通知後再試。");
      updateSidebarPushStatus();
      return null;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        state.pushSubscription = null;
        updateSidebarPushStatus();
        showToast(
          perm === "denied"
            ? "⚠️ 您已拒絕通知權限，如需啟用請至瀏覽器網站設定允許通知。"
            : "⚠️ 尚未授權瀏覽器通知權限，請允許通知以啟用背景推播。"
        );
        return null;
      }

      const keyResp = await fetch(`${CLOUD_API_BASE}/api/push/vapid-public-key`);
      if (!keyResp.ok) {
        const errData = await keyResp.json().catch(() => ({}));
        throw new Error(errData.error || `取得公鑰失敗（HTTP ${keyResp.status}）`);
      }
      const { publicKey } = await keyResp.json();
      if (!publicKey) throw new Error("VAPID 公鑰暫時無法取得");

      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey)
        });
      }

      const subJson = sub.toJSON();
      const saveResp = await fetch(`${CLOUD_API_BASE}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subJson)
      });
      if (!saveResp.ok) {
        const errData = await saveResp.json().catch(() => ({}));
        throw new Error(errData.error || `訂閱寫入失敗（HTTP ${saveResp.status}）`);
      }

      state.pushSubscription = sub;
      updateSidebarPushStatus();

      // 自動將既有全部追蹤商品規則同步至 Cloudflare D1 雲端資料庫
      let syncedCount = 0;
      let failedCount = 0;
      for (const pid of state.watchlist) {
        const p = findProductById(pid);
        const r = state.alerts[pid];
        if (p && r) {
          const ok = await syncAlertToCloud(p, r, { silent: true });
          if (ok) syncedCount++;
          else failedCount++;
        }
      }

      if (failedCount > 0) {
        showToast(`⚠️ 已啟用雲端推播，但有 ${failedCount} 筆追蹤同步失敗（成功 ${syncedCount} 筆），請稍後重新儲存。`);
      } else {
        showToast("✅ 已啟用雲端背景自動推播！追蹤規則已同步至 Cloudflare 資料庫。");
      }
      return sub;
    } catch (e) {
      showToast("⚠️ 背景推播連線失敗：" + (e.message || "請確認網路與通知權限"));
      return null;
    }
  }

  async function disableCloudWebPush() {
    const sub = state.pushSubscription;
    if (!sub) return false;
    const endpoint = sub.endpoint;
    let backendOk = true;
    let backendErr = "";
    try {
      const resp = await fetch(`${CLOUD_API_BASE}/api/push/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint })
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        backendOk = false;
        backendErr = errData.error || `HTTP ${resp.status}`;
      }
    } catch {
      backendOk = false;
      backendErr = "無法連線至雲端伺服器";
    }

    try {
      await sub.unsubscribe();
    } catch {}

    state.pushSubscription = null;
    updateSidebarPushStatus();
    if (backendOk) {
      showToast("🔕 已停用並退訂雲端背景推播，雲端警報已一併移除。");
    } else {
      showToast(`⚠️ 已取消本機推播訂閱，但雲端退訂失敗（${backendErr}）。`);
    }
    return true;
  }

  async function syncAlertToCloud(product, rule, { silent = false } = {}) {
    if (!state.pushSubscription || !product || !rule) return false;
    try {
      const endpoint = state.pushSubscription.endpoint;
      const resp = await fetch(`${CLOUD_API_BASE}/api/push/alerts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: `${endpoint}::${product.id}`,
          endpoint,
          productId: product.id,
          productKey: product.productKey || product.id,
          productName: product.name,
          queryKeyword: product.queryKeyword || product.name,
          imageUrl: safeImageUrl(product.image, ""),
          targetPrice: rule.targetPrice || 0,
          enableTarget: Boolean(rule.enableTarget),
          enableDeal: Boolean(rule.enableDeal),
          minDiscountPct: rule.minDiscountPct || 5
        })
      });
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        if (!silent) {
          showToast("⚠️ 雲端警報同步失敗：" + (errData.error || `HTTP ${resp.status}`));
        }
        return false;
      }
      return true;
    } catch {
      if (!silent) showToast("⚠️ 雲端警報同步失敗：網路連線異常，已先儲存於本機。");
      return false;
    }
  }

  async function deleteAlertFromCloud(productId, { silent = false } = {}) {
    if (!state.pushSubscription) return true;
    try {
      const ep = state.pushSubscription.endpoint;
      const id = `${ep}::${productId}`;
      const resp = await fetch(
        `${CLOUD_API_BASE}/api/push/alerts?id=${encodeURIComponent(id)}&endpoint=${encodeURIComponent(ep)}`,
        { method: "DELETE" }
      );
      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        if (!silent) {
          showToast("⚠️ 雲端警報移除失敗：" + (errData.error || `HTTP ${resp.status}`));
        }
        return false;
      }
      return true;
    } catch {
      if (!silent) showToast("⚠️ 無法連線刪除雲端警報，請恢復網路後重新檢查推播狀態。");
      return false;
    }
  }

  async function sendCloudPushTest() {
    let sub = state.pushSubscription;
    if (!sub) sub = await enableCloudWebPush();
    if (!sub) return false;
    try {
      const r = await fetch(`${CLOUD_API_BASE}/api/push/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint })
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        showToast("🚀 已由 Cloudflare 雲端送出真實加密背景推播通知！");
        return true;
      }
      if (r.status === 429) {
        showToast("⏳ " + (data.error || "推播測試過於頻繁，請稍候再試！"));
        return false;
      }
      showToast("⚠️ 推播測試失敗：" + (data.error || `HTTP ${r.status}`));
      return false;
    } catch {
      showToast("⚠️ 無法連線至雲端推播伺服器");
      return false;
    }
  }

  async function runCloudCheckNow() {
    let sub = state.pushSubscription;
    if (!sub) {
      showToast("ℹ️ 請先啟用雲端背景推播，再執行裝置巡檢。");
      return;
    }
    showToast("☁️ 正在請 Cloudflare 雲端巡檢本裝置追蹤商品即時售價…");
    try {
      const r = await fetch(`${CLOUD_API_BASE}/api/push/run-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        showToast("⚠️ 雲端巡檢失敗：" + (d.error || `HTTP ${r.status}`));
        return;
      }
      if (d.cooledDown) {
        const sec = Number(d.retryAfterSec || 60);
        showToast(`⏳ 雲端巡檢冷卻中，請於 ${sec} 秒後再試！`);
        return;
      }
      showToast(`✅ 雲端巡檢完成：已檢查 ${d.checked || 0} 項追蹤，發出 ${d.pushed || 0} 則真實背景推播。`);
    } catch {
      showToast("⚠️ 雲端巡檢請求失敗，請稍後再試");
    }
  }

  // ========= 即時 API 抓取 =========
  function renderLoadingSkeleton(labelText) {
    el.resultSummary.innerHTML = `<span style="color:#1d4ed8;font-weight:700;">⚡ ${escapeHtml(labelText)}…</span>`;
    el.resultsContainer.className = state.viewMode === "compact" ? "results-compact-grid" : "results-grid";
    el.resultsContainer.innerHTML = Array.from({ length: 6 })
      .map(
        () => `
        <div class="skeleton-card">
          <div class="skeleton-block" style="height:150px;"></div>
          <div class="skeleton-block" style="height:16px;width:80%;"></div>
          <div class="skeleton-block" style="height:14px;width:55%;"></div>
          <div class="skeleton-block" style="height:40px;"></div>
        </div>
      `
      )
      .join("");
  }

  async function loadStaticSnapshot() {
    if (state.snapshotData) return state.snapshotData;
    try {
      const r = await fetch("./live-snapshot.json?v=20261225-18", { cache: "no-cache" });
      if (r.ok) {
        state.snapshotData = await r.json();
        return state.snapshotData;
      }
    } catch {}
    return null;
  }

  function normalizeText(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[\s\-_／/（）()【】\[\]、,，.。]+/g, "");
  }

  function searchStaticSnapshot(snap, q, cat) {
    if (!q) {
      if (snap && snap.categories && Array.isArray(snap.categories[cat]) && snap.categories[cat].length) {
        return snap.categories[cat];
      }
      return PRODUCTS.map((p, idx) => ({
        ...p,
        popularityScore: 20 - idx,
        offers: p.offers.filter((o) => o.stockStatus === "in_stock")
      }));
    }
    const pool = [];
    const seen = new Set();
    if (snap && snap.categories) {
      for (const arr of Object.values(snap.categories)) {
        for (const p of arr || []) {
          if (!seen.has(p.id)) {
            seen.add(p.id);
            pool.push(p);
          }
        }
      }
    }
    const qC = normalizeText(q);
    return pool.filter((p) => normalizeText(`${p.name} ${p.brand} ${p.category} ${p.specs}`).includes(qC));
  }

  async function fetchLiveData({ refresh = false } = {}) {
    const seq = ++state.requestSeq;
    state.loading = true;
    state.fallbackUsed = null;
    state.selectedBrand = "";
    state.selectedBrandLabel = "";
    state.liveJumpExpanded = false;
    el.fallbackHintBanner.classList.add("hidden");

    const q = state.query.trim();
    const isSearch = Boolean(q);
    if (isSearch) addSearchHistory(q);
    renderLiveJumpPanel();

    const apiPath = isSearch
      ? `/api/search?q=${encodeURIComponent(q)}&refresh=${refresh ? 1 : 0}`
      : `/api/category?name=${encodeURIComponent(state.category)}&refresh=${refresh ? 1 : 0}`;

    // 一律優先使用部署於 Cloudflare Workers（含 D1 歷史價庫與 5 大平台）的 v5 雲端即時 API
    const primaryBase = CLOUD_API_BASE;

    renderLoadingSkeleton(
      isSearch
        ? `正在即時搜尋 5 大電商「${q}」現貨商品`
        : `正在更新「${state.category}」目前最有人氣商品`
    );

    try {
      const resp = await fetch(`${primaryBase}${apiPath}`, { cache: "no-store" });
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const data = await resp.json();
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
      const snap = await loadStaticSnapshot();
      state.liveMode = false;
      state.liveProducts = searchStaticSnapshot(snap, q, state.category);
      state.loading = false;
      renderResults();
      checkLivePriceAlerts(state.liveProducts);
    }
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

  const FALLBACK_ACCESSORY_RE = /(?:保護套|保護殼|手機殼|耳機殼|磁吸殼|防摔殼|保護貼|玻璃貼|鏡頭貼|鏡頭底座貼|保貼|螢幕貼|防塵塞|吊飾|掛繩|耳掛|替換耳塞|單耳|遺失替換|耳機套|充電線|傳輸線|數據線|轉接頭|轉接線|轉接器|音源線|集線器|墨水|碳粉|色帶|標籤帶|替換刷頭|刷頭|濾網|濾芯|濾心|hepa|活性碳|集塵袋|拖布|抹布|邊刷|滾刷|內鍋|烤盤|烘焙紙|除臭模組|清潔劑|副廠吹嘴|副廠風嘴|衛生紙架|衛生紙盒|衛生紙套|專用袋|收納包|收納盒|支架|底座|手寫筆|觸控筆|電容筆)/i;
  const ATTACHED_ACC_RE = /(?:附|含|贈|送|搭|加贈|配)\s*(?:濾網|hepa|活性碳|保護殼|保護套|保護貼|內鍋|烤盤|烘焙紙|支架|吹嘴|刷頭|收納包|充電線)/gi;
  const FALLBACK_REFURB_RE = /(?:福利品|拆封品|展示品|展示機|二手|整新機|整新品|良品|出清福利|開箱福利|ng品|瑕疵品|認證中古|cp認證)/i;

  function isUserAskingAccessory(q) {
    const qLow = String(q || "").trim().toLowerCase();
    if (!qLow) return false;
    const cleaned = qLow
      .replace(/(?:附|含|贈|送|搭|配)\s*(?:濾網|hepa|活性碳|保護殼|保護套|保護貼|內鍋|耳塞|刷頭)/gi, "")
      .replace(/(?:無線|有線|紫外線|紅外線|防線|無線電)/g, "");
    return [
      "保護套", "保護殼", "手機殼", "耳機殼", "磁吸殼", "保護貼", "玻璃貼",
      "濾網", "濾芯", "濾心", "hepa", "活性碳", "耗材",
      "充電線", "傳輸線", "電源線", "音源線", "數據線",
      "墨水", "碳粉", "刷頭", "集塵袋", "防塵塞", "內鍋", "衛生紙架", "衛生紙盒", "衛生紙套"
    ].some((w) => cleaned.includes(w));
  }

  function isProductAccessory(product) {
    if (product.isAccessory === true) return true;
    const title = String(product.name || "");
    const stripped = title.replace(ATTACHED_ACC_RE, "");
    if (!FALLBACK_ACCESSORY_RE.test(stripped)) return false;
    if (/(?:適用|專用|替換|副廠|相容|for\s)/i.test(stripped)) return true;
    const coreEnd = stripped.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, "").trim();
    if (!FALLBACK_ACCESSORY_RE.test(coreEnd)) return false;
    if (/(?:不鏽鋼內鍋電鍋|內鍋電鍋|陶瓷內鍋電子鍋|附濾網清淨機)/i.test(coreEnd)) return false;
    return true;
  }

  function isProductRefurbished(product) {
    if (product.isRefurbished === true) return true;
    return FALLBACK_REFURB_RE.test(String(product.name || ""));
  }

  function getBrandKey(product) {
    if (product.brandKey) return String(product.brandKey).trim().toLowerCase();
    const b = String(product.brand || "").trim();
    if (!b || b.length > 18) return "";
    return b.toLowerCase().replace(/\s+/g, "");
  }

  function matchesOfferFilters(offer, { ignoreStore = false } = {}) {
    if (offer.stockStatus !== "in_stock") return false;
    if (!ignoreStore && !state.selectedStores.has(offer.storeId)) return false;
    if (state.fastShipOnly && !offer.fastShip) return false;
    if (state.freeShipOnly && Number(offer.shipping || 0) > 0) return false;
    if (state.officialOnly && !offer.official) return false;
    const effPrice = computeOfferNet(offer).netPrice;
    if (state.minPrice !== null && effPrice < state.minPrice) return false;
    if (state.maxPrice !== null && effPrice > state.maxPrice) return false;
    return true;
  }

  function getProcessedProducts(ignoreBrand = false) {
    const list = [];
    const qLow = state.query.trim().toLowerCase();
    const userAskedAccessory = isUserAskingAccessory(qLow);
    const userAskedRefurb = ["福利品", "二手", "展示品", "展示機", "整新"].some((w) => qLow.includes(w));

    for (const product of state.liveProducts) {
      if (state.specialDealOnly && !product.isSpecialDeal) continue;
      if (state.excludeAccessories && !userAskedAccessory && isProductAccessory(product)) continue;
      if (state.excludeRefurbished && !userAskedRefurb && isProductRefurbished(product)) continue;
      if (!ignoreBrand && state.selectedBrand && getBrandKey(product) !== state.selectedBrand) continue;

      const filteredOffers = (product.offers || [])
        .filter((o) => matchesOfferFilters(o))
        .sort((a, b) => computeOfferNet(a).netPrice - computeOfferNet(b).netPrice || a.price - b.price);
      if (filteredOffers.length === 0) continue;

      const netInfos = filteredOffers.map((o) => computeOfferNet(o));
      const bestNet = netInfos[0];
      const primaryOffer = filteredOffers[0];
      const rawPrices = filteredOffers.map((o) => o.price);
      const minPrice = primaryOffer.price;
      const maxPrice = Math.max(...rawPrices);
      const sortPrice = bestNet.netPrice;
      const maxNetPrice = Math.max(...netInfos.map((n) => n.netPrice));
      const savings = Math.max((product.msrp || primaryOffer.price) - primaryOffer.price, maxPrice - primaryOffer.price, 0);

      list.push({
        product,
        offers: filteredOffers,
        bestNet,
        inStockCount: filteredOffers.length,
        minPrice,
        maxPrice,
        minNetPrice: bestNet.netPrice,
        maxNetPrice,
        sortPrice,
        savings,
        popularityScore: product.popularityScore || 10
      });
    }

    list.sort((a, b) => {
      switch (state.sortBy) {
        case "price_asc":
          return a.sortPrice - b.sortPrice || a.minPrice - b.minPrice;
        case "price_desc":
          return b.sortPrice - a.sortPrice || b.minPrice - a.minPrice;
        case "savings_desc":
          return b.savings - a.savings || a.sortPrice - b.sortPrice;
        case "stores_desc":
          return b.inStockCount - a.inStockCount || a.sortPrice - b.sortPrice;
        case "popular_desc":
        default:
          return b.popularityScore - a.popularityScore || a.sortPrice - b.sortPrice;
      }
    });

    return list;
  }

  function getFlattenedOffers(processedItems) {
    const flat = [];
    for (const item of processedItems) {
      for (const offer of item.offers) {
        const net = computeOfferNet(offer);
        flat.push({
          product: item.product,
          offer,
          net,
          isBestInProduct: net.netPrice === item.bestNet.netPrice,
          popularityScore: item.popularityScore
        });
      }
    }

    flat.sort((a, b) => {
      const pa = a.net.netPrice;
      const pb = b.net.netPrice;
      switch (state.sortBy) {
        case "price_asc":
          return pa - pb || a.offer.price - b.offer.price;
        case "price_desc":
          return pb - pa || b.offer.price - a.offer.price;
        case "savings_desc":
          return ((b.product.msrp || b.offer.price) - b.offer.price) - ((a.product.msrp || a.offer.price) - a.offer.price);
        case "stores_desc":
          return pa - pb;
        case "popular_desc":
        default:
          return b.popularityScore - a.popularityScore || pa - pb;
      }
    });

    return flat;
  }

  // ========= SVG 價格走勢圖（支援 D1 真實日期曲線） =========
  function renderSparklineSVG(points, width = 84, height = 26) {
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

  function renderFullHistoryChart(product) {
    const isReal = Boolean(product.isRealHistory && Array.isArray(product.realHistory) && product.realHistory.length >= 2);
    const pts = isReal
      ? product.realHistory.slice(-10).map((h) => ({ val: h.price, label: h.day.slice(5) }))
      : (product.history90d || []).map((val, idx, arr) => ({
          val,
          label: idx === arr.length - 1 ? "今日現貨" : idx === 0 ? "參考原價" : ""
        }));

    if (pts.length < 2) {
      return `<div style="font-size:12.5px;color:#475569;padding:12px 4px;">📊 已開始於 Cloudflare D1 記錄每日最低價（累積第 1 天），明日後將自動繪製真實歷史曲線！</div>`;
    }

    const width = 560;
    const height = 115;
    const padX = 32;
    const padY = 18;
    const vals = pts.map((p) => p.val);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;

    const coords = pts.map((p, idx) => {
      const x = padX + (idx / (pts.length - 1)) * (width - padX * 2);
      const y = height - padY - 14 - ((p.val - min) / span) * (height - padY * 2 - 14);
      return { x, y, val: p.val, label: p.label };
    });

    const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
    const areaPoints = `${coords[0].x.toFixed(1)},${height - 20} ${linePoints} ${coords[coords.length - 1].x.toFixed(1)},${height - 20}`;

    return `
      <svg viewBox="0 0 ${width} ${height}" width="100%" height="115" role="img" aria-label="歷史價格走勢">
        <defs>
          <linearGradient id="priceAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${isReal ? "#059669" : "#1d4ed8"}" stop-opacity="0.22" />
            <stop offset="100%" stop-color="${isReal ? "#059669" : "#1d4ed8"}" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <polygon points="${areaPoints}" fill="url(#priceAreaGrad)" />
        <polyline fill="none" stroke="${isReal ? "#059669" : "#1d4ed8"}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${linePoints}" />
        ${coords
          .map((c, idx) => {
            const isLast = idx === coords.length - 1;
            const showLabel = isLast || idx === 0 || coords.length <= 7 || idx % 2 === 0;
            return `
              <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${isLast ? 4.5 : 3}" fill="${isLast ? "#ea580c" : isReal ? "#059669" : "#1d4ed8"}" stroke="#ffffff" stroke-width="1.5" />
              ${showLabel ? `<text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="${isLast ? "800" : "600"}" fill="${isLast ? "#ea580c" : "#475569"}">$${c.val.toLocaleString("zh-TW")}</text>` : ""}
              ${c.label ? `<text x="${c.x.toFixed(1)}" y="${height - 4}" text-anchor="middle" font-size="10" fill="#64748b">${escapeHtml(c.label)}</text>` : ""}
            `;
          })
          .join("")}
      </svg>
    `;
  }

  // ========= UI 渲染 =========
  function renderCategories() {
    el.categoryTabs.innerHTML = CATEGORIES.map(
      (cat) => `
        <button type="button" class="cat-tab ${!state.query.trim() && state.category === cat ? "active" : ""}" data-cat="${escapeHtml(cat)}">
          ${escapeHtml(cat)}
        </button>
      `
    ).join("");
  }

  function renderBrandPills() {
    const itemsNoBrand = getProcessedProducts(true);
    const brandMap = new Map();
    for (const it of itemsNoBrand) {
      const key = getBrandKey(it.product);
      const label = String(it.product.brand || "").trim();
      if (!key || !label || label.length > 18) continue;
      const existing = brandMap.get(key);
      if (existing) {
        existing.count += 1;
        if (label.length < existing.label.length) existing.label = label;
      } else {
        brandMap.set(key, { key, label, count: 1 });
      }
    }
    const sortedBrands = [...brandMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    if (state.selectedBrand) {
      const matched = brandMap.get(state.selectedBrand);
      if (!matched) {
        state.selectedBrand = "";
        state.selectedBrandLabel = "";
      } else {
        state.selectedBrandLabel = matched.label;
        if (sortedBrands.length >= 2 && !sortedBrands.some((b) => b.key === matched.key)) {
          sortedBrands.pop();
          sortedBrands.push(matched);
        }
      }
    }

    if (sortedBrands.length < 2) {
      if (state.selectedBrand && !brandMap.has(state.selectedBrand)) {
        state.selectedBrand = "";
        state.selectedBrandLabel = "";
      }
      el.brandPillsBar.classList.add("hidden");
      el.brandPillsBar.innerHTML = "";
      return;
    }

    el.brandPillsBar.classList.remove("hidden");
    el.brandPillsBar.innerHTML = [
      `<button type="button" class="brand-pill ${!state.selectedBrand ? "active" : ""}" data-brand="" data-brand-label="">全部品牌</button>`,
      ...sortedBrands.map(
        (b) => `
          <button type="button" class="brand-pill ${state.selectedBrand === b.key ? "active" : ""}" data-brand="${escapeHtml(b.key)}" data-brand-label="${escapeHtml(b.label)}">
            ${escapeHtml(b.label)} <span style="opacity:0.7;font-size:11px;">(${b.count})</span>
          </button>
        `
      )
    ].join("");
  }

  function renderStoreFilters() {
    const counts = {};
    for (const sid of Object.keys(STORES)) counts[sid] = 0;
    const qLow = state.query.trim().toLowerCase();
    const userAskedAccessory = isUserAskingAccessory(qLow);
    const userAskedRefurb = ["福利品", "二手", "展示品", "展示機", "整新"].some((w) => qLow.includes(w));

    for (const product of state.liveProducts) {
      if (state.specialDealOnly && !product.isSpecialDeal) continue;
      if (state.excludeAccessories && !userAskedAccessory && isProductAccessory(product)) continue;
      if (state.excludeRefurbished && !userAskedRefurb && isProductRefurbished(product)) continue;
      if (state.selectedBrand && getBrandKey(product) !== state.selectedBrand) continue;
      for (const offer of product.offers || []) {
        if (matchesOfferFilters(offer, { ignoreStore: true })) {
          counts[offer.storeId] = (counts[offer.storeId] || 0) + 1;
        }
      }
    }

    const orderedStores = Object.values(STORES).sort((a, b) => {
      const ca = counts[a.id] || 0;
      const cb = counts[b.id] || 0;
      if ((cb > 0) !== (ca > 0)) return cb > 0 ? 1 : -1;
      return cb - ca;
    });

    el.storeFilterList.innerHTML = orderedStores
      .map(
        (store) => `
          <label class="check-row" style="${counts[store.id] === 0 && state.liveMode ? "opacity:0.68;" : ""}">
            <input type="checkbox" class="store-checkbox" value="${escapeHtml(store.id)}" ${state.selectedStores.has(store.id) ? "checked" : ""} />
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
    el.liveJumpPanel.classList.toggle("mobile-expanded", state.liveJumpExpanded);
    if (el.toggleLiveJumpBtn) {
      el.toggleLiveJumpBtn.setAttribute("aria-expanded", state.liveJumpExpanded ? "true" : "false");
      el.toggleLiveJumpBtn.textContent = state.liveJumpExpanded ? "收合 12 站 ▴" : "展開全部 12 站 ▾";
    }
    el.liveJumpKeyword.textContent = kw;

    if (el.liveJumpMobilePills) {
      const quickIds = ["momo", "coupang", "shopee"];
      el.liveJumpMobilePills.innerHTML = quickIds
        .map((id) => STORES[id])
        .filter(Boolean)
        .map(
          (store) => `
            <a class="live-jump-mobile-pill" href="${escapeHtml(safeHttpUrl(store.searchUrl(kw)))}" target="_blank" rel="noopener noreferrer">
              <span class="store-dot" style="background:${store.color}"></span>
              <span>${escapeHtml(store.id === "momo" ? "momo" : store.id === "coupang" ? "酷澎" : "蝦皮")} ↗</span>
            </a>
          `
        )
        .join("");
    }

    const jumpOrder = ["momo", "coupang", "shopee", "pchome", "yahoo", "etmall", "eslite", "carrefour", "books", "rakuten", "elife", "senao"];
    const orderedJump = jumpOrder.map((id) => STORES[id]).filter(Boolean);
    el.liveJumpGrid.innerHTML = orderedJump
      .map(
        (store) => `
          <a class="live-jump-card" href="${escapeHtml(safeHttpUrl(store.searchUrl(kw)))}" target="_blank" rel="noopener noreferrer">
            <span class="live-jump-store">
              <span class="store-dot" style="background:${store.color}"></span>
              <span class="live-jump-store-name">${escapeHtml(store.badgeText || store.name)}</span>
            </span>
            <span class="live-jump-go">查價 ↗</span>
          </a>
        `
      )
      .join("");
  }

  function renderActiveFilters() {
    const chips = [];
    if (state.query.trim()) chips.push({ label: `搜尋：${state.query.trim()}`, action: "clearQuery" });
    else if (state.category !== "全部商品") chips.push({ label: `分類：${state.category}`, action: "clearCategory" });
    if (state.selectedBrand) chips.push({ label: `品牌：${state.selectedBrandLabel || state.selectedBrand}`, action: "clearBrand" });
    if (state.creditCardId !== "none") {
      const c = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;
      if (c.id !== "none") {
        chips.push({ label: `💳 ${c.id === "custom" ? `自訂回饋 ${state.customCardRate}%` : c.shortName}`, action: "clearCard" });
      }
    }
    if (state.specialDealOnly) chips.push({ label: "🔥 限時特價中", action: "clearDeal" });
    if (state.fastShipOnly) chips.push({ label: "24h / 快速到貨", action: "clearFast" });
    if (state.freeShipOnly) chips.push({ label: "免運費", action: "clearFree" });
    if (state.officialOnly) chips.push({ label: "官方直營", action: "clearOfficial" });
    if (state.minPrice !== null || state.maxPrice !== null) {
      const minStr = state.minPrice !== null ? `$${state.minPrice.toLocaleString()}` : "$0";
      const maxStr = state.maxPrice !== null ? `$${state.maxPrice.toLocaleString()}` : "不限";
      chips.push({ label: `價格：${minStr} ~ ${maxStr}`, action: "clearPrice" });
    }
    if (state.selectedStores.size < Object.keys(STORES).length) {
      chips.push({ label: `已選 ${state.selectedStores.size} 間商城`, action: "resetStores" });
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

  function syncViewButtons() {
    document.querySelectorAll(".view-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-view") === state.viewMode);
    });
  }

  function renderResults() {
    syncViewButtons();
    renderCategories();
    renderLiveJumpPanel();
    renderBrandPills();
    renderStoreFilters();
    renderActiveFilters();

    if (state.fallbackUsed && state.query.trim()) {
      el.fallbackHintBanner.classList.remove("hidden");
      el.fallbackHintBanner.innerHTML = `💡 針對「<strong>${escapeHtml(state.query.trim())}</strong>」目前直接型號較少，系統已自動延伸搜尋相關人氣機型「<strong>${escapeHtml(state.fallbackUsed)}</strong>」現貨！`;
    } else {
      el.fallbackHintBanner.classList.add("hidden");
    }

    const items = getProcessedProducts();
    const totalOffers = items.reduce((sum, it) => sum + it.offers.length, 0);
    const scopeLabel = state.query.trim()
      ? `「${escapeHtml(state.query.trim())}」即時搜尋`
      : `「${escapeHtml(state.category)}」目前人氣熱銷`;

    el.resultSummary.innerHTML = `${scopeLabel}：共 <strong>${items.length}</strong> 款現貨（<strong>${totalOffers}</strong> 筆即時報價）`;

    if (items.length === 0) {
      el.resultsContainer.className = "results-grid";
      el.resultsContainer.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">🔎</div>
          <h3>目前篩選條件下無符合的現貨商品</h3>
          <p>建議放寬品牌、排除配件或價格條件，或直接使用上方跨站連結至 12 大購物網站查價。</p>
          <button type="button" class="btn-buy-cta" id="emptyResetBtn">重設篩選並重載</button>
        </div>
      `;
      const btn = document.getElementById("emptyResetBtn");
      if (btn) btn.addEventListener("click", resetAllFilters);
      return;
    }

    if (state.viewMode === "compact") {
      renderCompactView(items);
    } else if (state.viewMode === "cards") {
      renderCardsView(items);
    } else {
      renderFlatOffersView(items);
    }
  }

  // 模式 1：手機雙欄精簡卡片（快速滑動）
  function renderCompactView(items) {
    el.resultsContainer.className = "results-compact-grid";
    const cardCfg = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;

    el.resultsContainer.innerHTML = items
      .map((item) => {
        const { product, offers, bestNet, inStockCount, savings } = item;
        const isSaved = state.watchlist.has(product.id);
        const primaryOffer = offers[0];
        const primaryStore = STORES[primaryOffer.storeId] || STORES.pchome;
        const showNet = cardCfg.id !== "none" && (bestNet.cardReward > 0 || bestNet.shipping > 0);
        const cardLabel = getCardBadgeLabel(cardCfg, bestNet);
        const imgSrc = escapeHtml(safeImageUrl(product.image));
        const offerHref = escapeHtml(safeHttpUrl(primaryOffer.url));

        return `
          <article class="compact-card" data-pid="${escapeHtml(product.id)}">
            <div class="compact-media" data-open-modal="${escapeHtml(product.id)}">
              <img src="${imgSrc}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" loading="lazy" />
              ${product.isAtHistoricLow ? `<span class="badge-save" style="background:#059669;">🏆 歷史新低</span>` : savings > 0 ? `<span class="badge-save num">省$${savings.toLocaleString()}</span>` : ""}
              <button type="button" class="btn-heart ${isSaved ? "saved" : ""}" data-toggle-watch="${escapeHtml(product.id)}" title="${isSaved ? "取消追蹤" : "加入追蹤"}">${isSaved ? "♥" : "♡"}</button>
              <span class="badge-instock-count">${inStockCount > 1 ? `${inStockCount}站比價` : escapeHtml(primaryStore.badgeText)}</span>
            </div>
            <div class="compact-body">
              <h3 class="compact-title" data-open-modal="${escapeHtml(product.id)}">${escapeHtml(product.name)}</h3>
              <div class="compact-price-row">
                <span class="compact-price num">${formatNT(bestNet.netPrice)}</span>
              </div>
              ${
                showNet
                  ? `<span class="net-price-pill num">${escapeHtml(cardLabel)}${bestNet.shipping > 0 ? `+運$${bestNet.shipping}` : ""}・原$${Math.round(primaryOffer.price).toLocaleString("zh-TW")}</span>`
                  : bestNet.shipping > 0
                  ? `<span class="net-price-pill num">含運$${bestNet.shipping}・原$${Math.round(primaryOffer.price).toLocaleString("zh-TW")}</span>`
                  : ""
              }
              <div class="compact-footer">
                <span class="store-pill" style="background:${primaryStore.color};font-size:10.5px;padding:2px 6px;">${escapeHtml(primaryStore.badgeText)}</span>
                <a class="mini-go-link" href="${offerHref}" target="_blank" rel="noopener noreferrer" style="font-size:11px;padding:2px 6px;">購買 ↗</a>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // 模式 2：完整比價卡片牆
  function renderCardsView(items) {
    el.resultsContainer.className = "results-grid";
    const cardCfg = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;

    el.resultsContainer.innerHTML = items
      .map((item) => {
        const { product, offers, bestNet, inStockCount, minNetPrice, maxNetPrice, savings } = item;
        const isSaved = state.watchlist.has(product.id);
        const rule = state.alerts[product.id];
        const hasAlert = isSaved && Boolean(rule && (rule.enableTarget || rule.enableDeal));
        const topOffers = offers.slice(0, 3);
        const primaryOffer = offers[0];
        const primaryStore = STORES[primaryOffer.storeId] || STORES.pchome;
        const showNet = cardCfg.id !== "none" && (bestNet.cardReward > 0 || bestNet.shipping > 0);
        const cardLabel = getCardBadgeLabel(cardCfg, bestNet);
        const imgSrc = escapeHtml(safeImageUrl(product.image));
        const priceHeading = showNet
          ? `💳 刷 ${escapeHtml(cardLabel)} 最低到手價`
          : bestNet.shipping > 0
          ? "即時現貨最低價（含運）"
          : "即時現貨最低價";
        const netBreakdown = [
          `原$${Math.round(primaryOffer.price).toLocaleString("zh-TW")}`,
          bestNet.shipping > 0 ? `+運$${bestNet.shipping}` : "",
          bestNet.cardReward > 0 ? `-回饋$${bestNet.cardReward.toLocaleString("zh-TW")}` : ""
        ]
          .filter(Boolean)
          .join(" ");

        return `
          <article class="product-card" data-pid="${escapeHtml(product.id)}">
            <div class="card-media" data-open-modal="${escapeHtml(product.id)}">
              <img src="${imgSrc}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" loading="lazy" />
              ${product.isAtHistoricLow ? `<span class="badge-save" style="background:#059669;">🏆 創歷史新低</span>` : savings > 0 ? `<span class="badge-save num">省 ${formatNT(savings)}</span>` : `<span class="badge-save" style="background:linear-gradient(135deg,#0f3d73,#1d4ed8);">🔥 人氣熱銷</span>`}
              <button type="button" class="btn-heart ${isSaved ? "saved" : ""}" data-toggle-watch="${escapeHtml(product.id)}" title="${isSaved ? "取消追蹤" : "加入追蹤與降價提醒"}">${isSaved ? "♥" : "♡"}</button>
              <span class="badge-instock-count">● ${inStockCount > 1 ? `${inStockCount} 間現貨比價` : `${escapeHtml(primaryStore.name)} 現貨`}</span>
              ${hasAlert ? `<span class="badge-alert-active">🔔 提醒中</span>` : ""}
            </div>

            <div class="card-body">
              <div class="card-meta-row">
                <span class="card-cat">${escapeHtml(product.category)}</span>
                ${
                  product.isSpecialDeal && product.dealLabel
                    ? `<span class="card-deal-tag">🔥 ${escapeHtml(product.dealLabel)}</span>`
                    : product.isRealHistory
                    ? `<span style="font-size:11px;color:#059669;font-weight:700;">📈 D1 追蹤 ${product.realHistory.length} 天</span>`
                    : `<span style="font-size:11px;color:#047857;font-weight:700;">即時現貨核驗</span>`
                }
              </div>

              <h3 class="card-title" data-open-modal="${escapeHtml(product.id)}">${escapeHtml(product.name)}</h3>
              <p class="card-specs">${escapeHtml(product.specs)}</p>

              <div class="price-highlight-box">
                <div>
                  <span class="price-label">${priceHeading}</span>
                  <div class="price-main num"><small>NT$</small>${bestNet.netPrice.toLocaleString("zh-TW")}</div>
                  ${
                    showNet || bestNet.shipping > 0
                      ? `<span class="net-price-pill num">${escapeHtml(netBreakdown)}</span>`
                      : `<div class="price-range-sub num">${maxNetPrice > minNetPrice ? `即時價位 $${minNetPrice.toLocaleString()} ~ $${maxNetPrice.toLocaleString()}` : product.msrp > primaryOffer.price ? `原價 ${formatNT(product.msrp)}` : escapeHtml(primaryOffer.stockNote)}</div>`
                  }
                </div>
                <div class="sparkline-box">
                  ${renderSparklineSVG(product.history90d)}
                  <span class="sparkline-caption">${product.isRealHistory ? "真實走勢" : "今日追蹤"}</span>
                </div>
              </div>

              <div class="mini-offers">
                ${topOffers
                  .map((offer, idx) => {
                    const store = STORES[offer.storeId] || STORES.pchome;
                    const rowNet = computeOfferNet(offer);
                    const isBest = idx === 0;
                    const shipTag = offer.isSpecialDeal
                      ? "🔥特價"
                      : offer.fastShip
                      ? offer.storeId === "pchome"
                        ? "⚡24h"
                        : "⚡快配"
                      : "現貨";
                    return `
                      <div class="mini-offer-row ${isBest ? "is-best" : ""}" title="${escapeHtml(offer.name || product.name)}">
                        <div class="mini-offer-left">
                          <span class="store-pill" style="background:${store.color}">${escapeHtml(store.badgeText)}</span>
                          <span class="mini-offer-tag">${shipTag}</span>
                        </div>
                        <div class="mini-offer-right">
                          <span class="mini-offer-price num">${formatNT(rowNet.netPrice)}</span>
                          <a class="mini-go-link" href="${escapeHtml(safeHttpUrl(offer.url))}" target="_blank" rel="noopener noreferrer">前往 ↗</a>
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>

              <div class="card-quick-compare">
                <span class="quick-compare-label">快速比價：</span>
                <a class="quick-pill" href="${escapeHtml(safeHttpUrl(STORES.momo.searchUrl(product.queryKeyword || product.name)))}" target="_blank" rel="noopener noreferrer">momo ↗</a>
                <a class="quick-pill" href="${escapeHtml(safeHttpUrl(STORES.coupang.searchUrl(product.queryKeyword || product.name)))}" target="_blank" rel="noopener noreferrer">酷澎 ↗</a>
                <a class="quick-pill" href="${escapeHtml(safeHttpUrl(STORES.shopee.searchUrl(product.queryKeyword || product.name)))}" target="_blank" rel="noopener noreferrer">蝦皮 ↗</a>
              </div>

              <button type="button" class="card-footer-btn" data-open-modal="${escapeHtml(product.id)}">
                跨站比價、歷史走勢 & 雲端降價提醒 →
              </button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // 模式 3：跨站直列
  function renderFlatOffersView(items) {
    const flat = getFlattenedOffers(items);
    const cardCfg = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;
    el.resultsContainer.className = "results-list-mode";

    el.resultsContainer.innerHTML = flat
      .map(({ product, offer, net, isBestInProduct }) => {
        const store = STORES[offer.storeId] || STORES.pchome;
        const showNet = cardCfg.id !== "none" && (net.cardReward > 0 || net.shipping > 0);
        const cardLabel = getCardBadgeLabel(cardCfg, net);
        const imgSrc = escapeHtml(safeImageUrl(product.image));
        const offerHref = escapeHtml(safeHttpUrl(offer.url));
        return `
          <article class="flat-offer-card">
            <div class="flat-thumb" data-open-modal="${escapeHtml(product.id)}">
              <img src="${imgSrc}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" loading="lazy" />
            </div>
            <div>
              <div class="flat-info-top">
                <span class="store-pill" style="background:${store.color}">${escapeHtml(store.fullName)}</span>
                <span style="font-size:12.5px;color:#475569;font-weight:600;">${escapeHtml(offer.seller)}</span>
                ${isBestInProduct ? `<span class="perk-chip orange">🏆 同品最低現貨</span>` : ""}
              </div>
              <h3 class="flat-title" data-open-modal="${escapeHtml(product.id)}">${escapeHtml(offer.name || product.name)}</h3>
              <div class="flat-badges">
                <span class="perk-chip green">✅ ${escapeHtml(offer.stockNote)}</span>
                ${net.shipping === 0 ? `<span class="perk-chip">免運</span>` : `<span class="perk-chip">運費 $${net.shipping}</span>`}
                ${showNet ? `<span class="perk-chip green">💳 ${escapeHtml(cardLabel)}${net.cardReward > 0 ? ` 回饋 $${net.cardReward}` : ""}・到手 ${formatNT(net.netPrice)}</span>` : ""}
              </div>
            </div>
            <div class="flat-action-col">
              <div class="flat-price num">${formatNT(net.netPrice)}</div>
              <div class="flat-ship-note">${showNet ? `標價 ${formatNT(offer.price)}${net.shipping > 0 ? `＋運$${net.shipping}` : ""}` : net.shipping === 0 ? "免運費" : `標價 ${formatNT(offer.price)}＋運$${net.shipping}`}</div>
              <a class="btn-buy-cta" href="${offerHref}" target="_blank" rel="noopener noreferrer">前往購買 ↗</a>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ========= 到價／特價通知與驗證 =========
  function getDefaultRule(product) {
    const best = getBestInStockPrice(product);
    return {
      enableTarget: true,
      targetPrice: Math.max(50, Math.round((best * 0.95) / 10) * 10),
      enableDeal: true,
      minDiscountPct: 5
    };
  }

  function saveNotifications() {
    saveJson(NOTIFS_KEY, state.notifications);
    updateBadges();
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

  function checkLivePriceAlerts(productsPool) {
    if (!Array.isArray(productsPool) || productsPool.length === 0) return 0;
    let triggeredCount = 0;

    for (const product of productsPool) {
      if (!state.watchlist.has(product.id)) continue;
      const rule = state.alerts[product.id];
      if (!rule || (!rule.enableTarget && !rule.enableDeal)) continue;
      const inStockOffers = getInStockOffers(product);
      if (inStockOffers.length === 0) continue;

      const bestOffer = inStockOffers.reduce(
        (a, b) => (computeOfferNet(a).netPrice <= computeOfferNet(b).netPrice ? a : b),
        inStockOffers[0]
      );
      const targetHit = Boolean(rule.enableTarget && rule.targetPrice > 0 && bestOffer.price <= rule.targetPrice);
      const msrp = Number(product.msrp || 0);
      const discountPct = msrp > bestOffer.price ? Math.round(((msrp - bestOffer.price) / msrp) * 100) : 0;
      const minPct = Number(rule.minDiscountPct || 5);
      const dealHit = Boolean(rule.enableDeal && (discountPct >= minPct || (product.isSpecialDeal && bestOffer.isSpecialDeal)));

      if (!targetHit && !dealHit) continue;

      const hitTag = targetHit ? `target:${rule.targetPrice}` : `deal:${discountPct || minPct}`;
      const dedupeKey = `${product.id}::${bestOffer.price}::${hitTag}`;
      if (state.notifications.some((n) => n.dedupeKey === dedupeKey)) continue;

      const store = STORES[bestOffer.storeId] || STORES.pchome;
      const nowStr = new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const notif = {
        id: "nf_real_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
        dedupeKey,
        productId: product.id,
        title: product.name,
        image: safeImageUrl(product.image),
        storeName: store.fullName,
        storeColor: store.color,
        oldPrice: msrp || bestOffer.price,
        newPrice: bestOffer.price,
        badge: targetHit ? "🎯 真實到價提醒" : "🔥 真實特價降幅提醒",
        summary: targetHit
          ? `${store.name} 目前即時現貨價 ${formatNT(bestOffer.price)}，已達目標價 ${formatNT(rule.targetPrice)}！`
          : `${store.name} 限時特價 ${formatNT(bestOffer.price)}${discountPct > 0 ? `（降幅達 ${discountPct}%）` : ""}！`,
        reasonText: targetHit
          ? `📉 即時售價 ${formatNT(bestOffer.price)} ≤ 目標價 ${formatNT(rule.targetPrice)}（真實命中）`
          : `🔥 限時特價／降幅 ${discountPct || minPct}% ≥ ${minPct}%（真實命中）`,
        url: safeHttpUrl(bestOffer.url),
        verifiedAt: nowStr,
        deliveryChannel: state.pushSubscription ? "雲端 Web Push + 站內通知" : "站內即時通知",
        read: false
      };

      state.notifications.unshift(notif);
      if (state.notifications.length > 30) state.notifications.length = 30;
      saveNotifications();
      showRichAlertToast(notif);
      triggeredCount++;
    }
    return triggeredCount;
  }

  function triggerPriceAlertVerification(product, customRule) {
    const rule = customRule || state.alerts[product.id] || getDefaultRule(product);
    const inStockOffers = getInStockOffers(product);
    const bestOffer = inStockOffers.reduce((a, b) => (a.price <= b.price ? a : b), inStockOffers[0]);
    const currentPrice = bestOffer ? bestOffer.price : product.msrp;
    const store = STORES[bestOffer ? bestOffer.storeId : "pchome"] || STORES.pchome;

    let simulatedPrice = currentPrice;
    const triggerReasons = [];
    if (rule.enableTarget && rule.targetPrice > 0) {
      const dropBelow = Math.max(30, Math.round((rule.targetPrice * 0.03) / 10) * 10);
      simulatedPrice = Math.max(10, rule.targetPrice - dropBelow);
      triggerReasons.push(`📉 低於目標價 ${formatNT(rule.targetPrice)}`);
    } else {
      const pct = Math.max(rule.minDiscountPct || 5, 8);
      simulatedPrice = Math.max(10, Math.round((currentPrice * (1 - pct / 100)) / 10) * 10);
      triggerReasons.push(`🔥 限時特價降幅 ${pct}%`);
    }

    const nowStr = new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const notif = {
      id: "nf_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      productId: product.id,
      title: product.name,
      image: safeImageUrl(product.image),
      storeName: store.fullName,
      storeColor: store.color,
      oldPrice: currentPrice,
      newPrice: simulatedPrice,
      badge: triggerReasons[0].startsWith("📉") ? "📉 低於目標價提醒" : "🔥 限時特價提醒",
      summary: `${store.name} 偵測特價 ${formatNT(simulatedPrice)}（原現貨最低 ${formatNT(currentPrice)}）`,
      reasonText: triggerReasons.join(" ＋ "),
      url: safeHttpUrl(bestOffer ? bestOffer.url : store.searchUrl(product.queryKeyword || product.name)),
      verifiedAt: nowStr,
      deliveryChannel: state.pushSubscription ? "雲端 Web Push + 站內通知" : "站內即時通知",
      read: false
    };

    state.notifications.unshift(notif);
    if (state.notifications.length > 30) state.notifications.length = 30;
    saveNotifications();
    showRichAlertToast(notif);

    // 若已啟用雲端背景 Web Push，依前後端合約僅帶 endpoint 觸發後端鎖定之安全測試推播
    if (state.pushSubscription) {
      sendCloudPushTest();
    }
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

    const cardCfg = CREDIT_CARDS[state.creditCardId] || CREDIT_CARDS.none;
    const inStockOffers = getInStockOffers(product);
    const calcValue = (offer) =>
      state.modalPriceMode === "net" ? computeOfferNet(offer).netPrice : offer.price;

    const visibleOffers = [...inStockOffers].sort((a, b) => calcValue(a) - calcValue(b));
    const bestOffer = visibleOffers[0] || null;
    const bestOfferNet = bestOffer ? computeOfferNet(bestOffer) : null;
    const bestPrice = bestOffer ? calcValue(bestOffer) : product.msrp;
    const maxPrice = visibleOffers.length ? calcValue(visibleOffers[visibleOffers.length - 1]) : product.msrp;
    const histMin = product.allTimeLow || bestPrice;
    const bestCardLabel = bestOfferNet ? getCardBadgeLabel(cardCfg, bestOfferNet) : cardCfg.shortName;

    const rule = state.alerts[product.id] || getDefaultRule(product);
    const extKw = product.queryKeyword || product.name;

    el.compareModalBody.innerHTML = `
      <div class="detail-top-grid">
        <div class="detail-img-box">
          <img src="${escapeHtml(safeImageUrl(product.image))}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(product.name)}" />
        </div>
        <div>
          <p style="margin:0;font-size:13.5px;color:#475569;">${escapeHtml(product.specs)}</p>
          <div class="detail-stats-row">
            <div class="stat-tile highlight">
              <span>${state.modalPriceMode === "net" && cardCfg.id !== "none" ? `刷 ${escapeHtml(bestCardLabel)} 最低到手價` : state.modalPriceMode === "net" ? "即時現貨最低含運價" : "即時現貨最低標價"}</span>
              <strong class="num">${formatNT(bestPrice)}</strong>
            </div>
            <div class="stat-tile">
              <span>${product.isRealHistory ? `D1 歷史最低（${product.realHistory.length}天）` : "今日起納入 D1 追蹤"}</span>
              <strong class="num">${formatNT(histMin)}</strong>
            </div>
            <div class="stat-tile">
              <span>已核驗現貨賣場</span>
              <strong class="num" style="color:#059669;">${inStockOffers.length} 筆直達</strong>
            </div>
          </div>

          <div class="history-chart-card">
            <div class="history-chart-head">
              <span>${product.isRealHistory ? `📈 真實累積歷史價格（Cloudflare D1 紀錄 ${product.realHistory.length} 天）` : "📊 每日歷史價格追蹤（已寫入 Cloudflare D1）"}</span>
              <span class="advice-pill">${escapeHtml(product.buyAdvice || "✅ 已即時核驗現貨")}</span>
            </div>
            ${renderFullHistoryChart(product)}
          </div>
        </div>
      </div>

      <div class="detail-table-toolbar">
        <h3>跨平台現貨報價排行（由低到高）</h3>
        <select id="modalPriceModeSelect" style="padding:6px 10px;border:1px solid #cbd5e1;border-radius:8px;font-weight:700;font-size:12.5px;">
          <option value="net" ${state.modalPriceMode === "net" ? "selected" : ""}>💳 依神卡＋運費真實到手價排序</option>
          <option value="raw" ${state.modalPriceMode === "raw" ? "selected" : ""}>依賣場原始標價排序</option>
        </select>
      </div>

      <div class="offer-table">
        ${visibleOffers
          .map((offer, idx) => {
            const store = STORES[offer.storeId] || STORES.pchome;
            const net = computeOfferNet(offer);
            const displayPrice = state.modalPriceMode === "net" ? net.netPrice : offer.price;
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
                    <span>標價 ${formatNT(offer.price)}</span>
                    <span>・${net.shipping === 0 ? "免運" : `運費 $${net.shipping}`}</span>
                    ${net.cardReward > 0 ? `<span style="color:#059669;font-weight:700;">・${escapeHtml(getCardBadgeLabel(cardCfg, net))} -$${net.cardReward}</span>` : ""}
                  </div>
                </div>
                <div class="offer-price-col">
                  <div class="offer-price-main num">${formatNT(displayPrice)}</div>
                  <div class="offer-diff-tag ${diff === 0 ? "best" : ""}">
                    ${diff === 0 ? (maxPrice > bestPrice ? `🏆 最省（省 $${(maxPrice - bestPrice).toLocaleString()}）` : "🏆 現貨最划算") : `+NT$ ${diff.toLocaleString()}`}
                  </div>
                </div>
                <div>
                  <a class="btn-buy-cta" href="${escapeHtml(safeHttpUrl(offer.url))}" target="_blank" rel="noopener noreferrer">前往購買 ↗</a>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>

      <!-- 一鍵同步比對 12 大購物網站 -->
      <div class="modal-ext-stores">
        <h4>🔎 同時比對各大知名購物網站「${escapeHtml(extKw)}」即時售價：</h4>
        <div class="modal-ext-grid">
          ${["momo", "coupang", "shopee", "pchome", "yahoo", "etmall", "eslite", "carrefour", "books", "rakuten", "elife", "senao"]
            .map((id) => STORES[id])
            .filter(Boolean)
            .map(
              (st) => `
                <a class="ext-store-link" href="${escapeHtml(safeHttpUrl(st.searchUrl(extKw)))}" target="_blank" rel="noopener noreferrer">
                  <span class="store-dot" style="background:${st.color}"></span>
                  <span>${escapeHtml(st.name)} ↗</span>
                </a>
              `
            )
            .join("")}
        </div>
      </div>

      <!-- 雲端背景到價與特價提醒設定 -->
      <div class="alert-config-card">
        <div class="alert-config-head">
          <h4>🔔 雲端到價與特價提醒（支援背景自動推播）</h4>
          <button type="button" class="perm-pill ${state.pushSubscription ? "granted" : ""}" id="modalCloudPushBtn" style="cursor:pointer;">
            ${state.pushSubscription ? "☁️ 背景推播已連線" : "☁️ 點此開啟背景推播"}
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
            <span style="font-size:12px;color:#475569;">${state.pushSubscription ? "儲存後自動同步至 Cloudflare D1，每 3 小時背景巡檢並推播通知！" : "開啟右上角「背景推播」後，即使關閉網頁也能自動通知。"}</span>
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
              <strong>✅ 通知驗證通過（${escapeHtml(lastVerifyNotif.verifiedAt)}）</strong><br />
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

    document.getElementById("modalCloudPushBtn").addEventListener("click", async () => {
      await enableCloudWebPush();
      renderCompareModalContent(lastVerifyNotif);
    });

    const readFormRule = () => {
      const enableTarget = document.getElementById("ruleEnableTarget").checked;
      const enableDeal = document.getElementById("ruleEnableDeal").checked;
      const targetEl = document.getElementById("alertTargetInput");
      const rawTarget = targetEl.value.trim();
      const parsedTarget = rawTarget === "" ? NaN : Number(rawTarget);

      if (!enableTarget && !enableDeal) {
        showToast("⚠️ 請至少勾選一項提醒條件");
        return null;
      }
      if (enableTarget && (!Number.isFinite(parsedTarget) || parsedTarget <= 0)) {
        showToast("⚠️ 請輸入大於 0 的有效目標價格（NT$）");
        targetEl.focus();
        return null;
      }

      const safeTarget = Number.isFinite(parsedTarget) && parsedTarget > 0
        ? Math.round(parsedTarget)
        : Math.max(1, getDefaultRule(product).targetPrice);

      return {
        enableTarget,
        targetPrice: safeTarget,
        enableDeal,
        minDiscountPct: Number(document.getElementById("alertDiscountSelect").value) || 5
      };
    };

    const persistProductTrack = async (newRule) => {
      state.alerts[product.id] = newRule;
      state.watchlist.add(product.id);
      state.trackedSnapshots[product.id] = product;
      saveJson(ALERTS_KEY, state.alerts);
      saveWatchlist();
      if (state.pushSubscription) {
        return await syncAlertToCloud(product, newRule);
      }
      return true;
    };

    document.getElementById("priceAlertForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const newRule = readFormRule();
      if (!newRule) return;
      const cloudOk = await persistProductTrack(newRule);
      renderResults();
      const realHits = checkLivePriceAlerts([product]);
      if (realHits > 0) {
        renderCompareModalContent(state.notifications[0]);
      } else if (state.pushSubscription) {
        if (cloudOk) showToast("☁️ 已儲存並同步至雲端背景排程監控！");
      } else {
        showToast("✅ 已儲存追蹤規則！");
      }
    });

    document.getElementById("verifyAlertNowBtn").addEventListener("click", async () => {
      const newRule = readFormRule();
      if (!newRule) return;
      await persistProductTrack(newRule);
      const notif = triggerPriceAlertVerification(product, newRule);
      renderResults();
      renderCompareModalContent(notif);
    });
  }

  // ========= 追蹤清單與通知中心 Modal =========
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
      delete state.alerts[productId];
      saveJson(ALERTS_KEY, state.alerts);
      deleteAlertFromCloud(productId);
      showToast("已從追蹤清單與降價提醒移除");
    } else if (product) {
      state.watchlist.add(productId);
      state.trackedSnapshots[productId] = product;
      if (!state.alerts[productId]) {
        state.alerts[productId] = getDefaultRule(product);
        saveJson(ALERTS_KEY, state.alerts);
      }
      if (state.pushSubscription) syncAlertToCloud(product, state.alerts[productId]);
      showToast(state.pushSubscription ? "♥ 已加入追蹤並同步雲端背景監控" : "♥ 已加入追蹤並套用預設降價提醒規則");
    }
    saveWatchlist();
    renderResults();
  }

  function openWatchlistModal() {
    renderWatchlistModalContent();
    openModal(el.watchlistModal);
  }

  function renderWatchlistModalContent() {
    const savedProducts = Array.from(state.watchlist).map(findProductById).filter(Boolean);
    const hasAny = savedProducts.length > 0 || state.keywordAlerts.length > 0;

    if (!hasAny) {
      el.watchlistModalBody.innerHTML = `
        <div style="text-align:center;padding:30px 12px;color:#64748b;">
          <div style="font-size:36px;margin-bottom:8px;">♡</div>
          <p style="margin:0 0 14px;">目前尚未追蹤任何商品。點擊任一商品卡片上的「♡」，即可加入追蹤並開啟雲端背景到價推播！</p>
        </div>
      `;
      return;
    }

    el.watchlistModalBody.innerHTML = `
      <div class="watchlist-toolbar">
        <span style="font-size:13px;color:#475569;">共追蹤 <strong>${savedProducts.length}</strong> 款商品${state.keywordAlerts.length ? ` ＋ <strong>${state.keywordAlerts.length}</strong> 組關鍵字` : ""}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${savedProducts.length > 0 ? `<button type="button" class="btn-small-primary" id="batchVerifyWatchBtn">🧪 批次驗證全部通知</button>` : ""}
        </div>
      </div>

      ${savedProducts
        .map((p) => {
          const best = getBestInStockPrice(p);
          const rule = state.alerts[p.id] || getDefaultRule(p);
          const ruleSummary = [
            rule.enableTarget ? `低於 ${formatNT(rule.targetPrice)}` : "",
            rule.enableDeal ? `特價降幅 ≥${rule.minDiscountPct}%` : ""
          ].filter(Boolean).join(" ／ ");
          return `
            <div class="watchlist-item">
              <img src="${escapeHtml(safeImageUrl(p.image))}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="${escapeHtml(p.name)}" />
              <div class="watchlist-item-info">
                <h4>${escapeHtml(p.name)}</h4>
                <div style="font-size:13px;color:#ea580c;font-weight:800;">現貨最低：${formatNT(best)}</div>
                <div style="font-size:11.5px;color:#1d4ed8;font-weight:600;">🔔 提醒條件：${escapeHtml(ruleSummary || "未啟用")}</div>
              </div>
              <div class="watchlist-item-actions">
                <button type="button" class="btn-small-primary" data-watch-verify="${escapeHtml(p.id)}">🧪 驗證</button>
                <button type="button" class="btn-outline" data-watch-open="${escapeHtml(p.id)}" style="padding:6px 10px;">調整</button>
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
            <div style="width:54px;height:54px;border-radius:8px;background:#eff6ff;display:flex;align-items:center;justify-content:center;font-size:22px;">🔎</div>
            <div class="watchlist-item-info">
              <h4>關鍵字特價追蹤：「${escapeHtml(kw)}」</h4>
              <div style="font-size:12px;color:#475569;">跨 12 大購物網站快速查價追蹤</div>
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
        savedProducts.forEach((p, idx) => setTimeout(() => triggerPriceAlertVerification(p), idx * 350));
      });
    }
  }

  function openNotifModal() {
    let changed = false;
    state.notifications.forEach((n) => {
      if (!n.read) { n.read = true; changed = true; }
    });
    if (changed) saveNotifications();
    renderNotifModalContent();
    openModal(el.notifModal);
  }

  function renderNotifModalContent() {
    const perm = getNotificationPermissionState();
    const isSubscribed = Boolean(state.pushSubscription) && perm === "granted";
    el.notifModalBody.innerHTML = `
      <div class="cloud-push-banner">
        <div>
          <strong style="font-size:14.5px;">${isSubscribed ? "☁️ 雲端背景自動推播：運作中（每 3 小時巡檢）" : "☁️ 啟用真正的雲端背景自動到價推播"}</strong>
          <p>${isSubscribed ? "您的裝置已完成加密 Web Push 訂閱，關閉瀏覽器仍會自動收到降價通知！" : "使用 Cloudflare Workers Cron ＋ Web Push（免登入、免 LINE），沒開網頁也能自動通知降價！"}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            isSubscribed
              ? `<button type="button" class="btn-small-primary" id="sendRealCloudTestBtn">🚀 發送真實背景推播測試</button>
                 <button type="button" class="btn-outline" id="runCloudCheckBtn" style="color:#0f172a;">⚡ 立即雲端巡檢</button>
                 <button type="button" class="btn-danger-outline" id="disableCloudPushBtn">🔕 停用／退訂雲端推播</button>`
              : `<button type="button" class="btn-small-primary" id="enableCloudPushBtn">🔔 立即啟用背景推播</button>`
          }
        </div>
      </div>

      ${
        perm === "denied"
          ? `<div class="push-denied-guide">
              <strong>⚠️ 瀏覽器目前封鎖了本網站的通知權限</strong>
              您先前已拒絕通知權限，瀏覽器無法再次主動彈出授權視窗。請依下列方式重新開啟：<br />
              • <strong>Chrome / Edge</strong>：點擊網址列左側圖示 →「網站設定」→ 將「通知」改為<strong>允許</strong>，再重新整理頁面。<br />
              • <strong>Safari（iOS 主畫面 App）</strong>：前往 iPhone「設定」→「通知」→ 找到「比價雷達」開啟允許通知。
            </div>`
          : ""
      }

      <div class="notif-toolbar">
        <strong style="font-size:14.5px;">通知與驗證紀錄（${state.notifications.length} 筆）</strong>
        <div style="display:flex;gap:10px;align-items:center;">
          <button type="button" class="mini-link" id="notifQuickSimBtn">🧪 模擬一筆站內驗證</button>
          ${state.notifications.length > 0 ? `<button type="button" class="text-btn" id="clearNotifsBtn">清空紀錄</button>` : ""}
        </div>
      </div>

      ${
        state.notifications.length === 0
          ? `<div style="text-align:center;padding:28px 10px;color:#64748b;border:1px dashed #cbd5e1;border-radius:12px;">
              尚未有觸發紀錄。開啟上方「雲端背景推播」或點擊「模擬一筆站內驗證」即可立即測試完整流程！
            </div>`
          : state.notifications
              .map(
                (n) => `
                <div class="notif-card">
                  <img src="${escapeHtml(safeImageUrl(n.image))}" referrerpolicy="no-referrer" onerror="this.src='./assets/icon-192.png'" alt="" />
                  <div class="notif-card-body">
                    <div class="notif-card-head">
                      <span class="perk-chip orange">${escapeHtml(n.badge)}</span>
                      <span class="perk-chip green">✅ ${escapeHtml(n.deliveryChannel)}</span>
                      <span class="notif-time">${escapeHtml(n.verifiedAt)}</span>
                    </div>
                    <h4>${escapeHtml(n.title)}</h4>
                    <p>${escapeHtml(n.summary)}<br /><span style="color:#1d4ed8;font-weight:600;">命中條件：${escapeHtml(n.reasonText)}</span></p>
                    <div style="display:flex;gap:10px;align-items:center;">
                      <a href="${escapeHtml(safeHttpUrl(n.url))}" target="_blank" rel="noopener noreferrer" class="btn-small-primary" style="padding:5px 11px;font-size:12px;">立即前往購買 ↗</a>
                      <button type="button" class="text-btn" data-notif-open-prod="${escapeHtml(n.productId)}">查看比價詳情</button>
                    </div>
                  </div>
                </div>
              `
              )
              .join("")
      }
    `;

    const enableBtn = document.getElementById("enableCloudPushBtn");
    if (enableBtn) {
      enableBtn.addEventListener("click", async () => {
        await enableCloudWebPush();
        renderNotifModalContent();
      });
    }

    const disableBtn = document.getElementById("disableCloudPushBtn");
    if (disableBtn) {
      disableBtn.addEventListener("click", async () => {
        await disableCloudWebPush();
        renderNotifModalContent();
      });
    }

    const testPushBtn = document.getElementById("sendRealCloudTestBtn");
    if (testPushBtn) testPushBtn.addEventListener("click", () => sendCloudPushTest());

    const runBtn = document.getElementById("runCloudCheckBtn");
    if (runBtn) runBtn.addEventListener("click", runCloudCheckNow);

    document.getElementById("notifQuickSimBtn").addEventListener("click", () => {
      const pool = state.liveProducts.length ? state.liveProducts : PRODUCTS;
      const targetProd = Array.from(state.watchlist).map(findProductById).find(Boolean) || pool[0];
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

  // ========= 工具與事件 =========
  async function forceRefreshLiveStock() {
    if (el.verifyStockBtn.classList.contains("spinning")) return;
    scrollToTop(true);
    el.verifyStockBtn.classList.add("spinning");
    el.verifyStockBtn.disabled = true;
    showToast("🔄 正在重新同步 5 大電商最新人氣與即時庫存…");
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
    if (minV !== null && !Number.isFinite(minV)) {
      minV = null;
      el.minPriceInput.value = "";
    }
    if (maxV !== null && !Number.isFinite(maxV)) {
      maxV = null;
      el.maxPriceInput.value = "";
    }
    if (minV !== null && minV < 0) {
      minV = 0;
      el.minPriceInput.value = "0";
    }
    if (maxV !== null && maxV < 0) {
      maxV = 0;
      el.maxPriceInput.value = "0";
    }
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
    state.selectedBrand = "";
    state.selectedBrandLabel = "";
    state.excludeAccessories = true;
    state.excludeRefurbished = true;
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
    el.filterExcludeAcc.checked = true;
    el.filterExcludeRefurb.checked = true;
    el.filterSpecialDeal.checked = false;
    el.filterFastShip.checked = false;
    el.filterFreeShip.checked = false;
    el.filterOfficial.checked = false;
    el.minPriceInput.value = "";
    el.maxPriceInput.value = "";
    el.sortSelect.value = "popular_desc";

    if (needRefetch) fetchLiveData();
    else renderResults();
  }

  function bindEvents() {
    let isComposing = false;
    let searchTimer = null;

    const scheduleSearch = (immediate = false) => {
      if (searchTimer) clearTimeout(searchTimer);
      if (immediate) {
        closeSearchDropdown();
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
        if (e.target !== el.clearSearchBtn) {
          el.searchInput.focus();
          openSearchDropdown();
        }
      });
    }

    el.searchInput.addEventListener("focus", openSearchDropdown);

    document.addEventListener("click", (e) => {
      if (el.searchShell && !el.searchShell.contains(e.target)) {
        closeSearchDropdown();
      }
    });

    el.searchDropdown.addEventListener("click", (e) => {
      const clearAll = e.target.closest("#clearAllHistBtn");
      if (clearAll) {
        e.stopPropagation();
        state.searchHistory = [];
        saveJson(SEARCH_HISTORY_KEY, []);
        renderSearchDropdown();
        return;
      }
      const delBtn = e.target.closest("[data-del-hist]");
      if (delBtn) {
        e.stopPropagation();
        const kw = delBtn.getAttribute("data-del-hist");
        state.searchHistory = state.searchHistory.filter((x) => x !== kw);
        saveJson(SEARCH_HISTORY_KEY, state.searchHistory);
        renderSearchDropdown();
        return;
      }
      const pick = e.target.closest("[data-pick-kw]");
      if (pick) {
        const kw = pick.getAttribute("data-pick-kw");
        el.searchInput.value = kw;
        state.query = kw;
        el.clearSearchBtn.classList.remove("hidden");
        scheduleSearch(true);
      }
    });

    el.searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (isComposing) return;
      state.query = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.query.trim());
      scheduleSearch(true);
    });

    el.searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (isComposing || e.isComposing)) {
        e.preventDefault();
      }
    });

    el.searchInput.addEventListener("compositionstart", () => { isComposing = true; });
    el.searchInput.addEventListener("compositionend", () => {
      isComposing = false;
      state.query = el.searchInput.value;
      el.clearSearchBtn.classList.toggle("hidden", !state.query.trim());
      closeSearchDropdown();
      scrollToTop(true);
      scheduleSearch(false);
    });

    el.searchInput.addEventListener("input", () => {
      el.clearSearchBtn.classList.toggle("hidden", !el.searchInput.value.trim());
      if (isComposing) return;
      state.query = el.searchInput.value;
      closeSearchDropdown();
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

    // 分類頁籤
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

    // 品牌快速膠囊
    el.brandPillsBar.addEventListener("click", (e) => {
      const pill = e.target.closest(".brand-pill");
      if (!pill) return;
      state.selectedBrand = pill.getAttribute("data-brand") || "";
      state.selectedBrandLabel = pill.getAttribute("data-brand-label") || state.selectedBrand;
      renderResults();
    });

    // 手機跨站直達面板折疊／展開
    if (el.toggleLiveJumpBtn) {
      el.toggleLiveJumpBtn.addEventListener("click", () => {
        state.liveJumpExpanded = !state.liveJumpExpanded;
        el.liveJumpPanel.classList.toggle("mobile-expanded", state.liveJumpExpanded);
        el.toggleLiveJumpBtn.setAttribute("aria-expanded", state.liveJumpExpanded ? "true" : "false");
        el.toggleLiveJumpBtn.textContent = state.liveJumpExpanded ? "收合 12 站 ▴" : "展開全部 12 站 ▾";
      });
    }

    // 網購神卡試算切換
    el.creditCardSelect.addEventListener("change", (e) => {
      state.creditCardId = CREDIT_CARDS[e.target.value] ? e.target.value : "none";
      el.customRateRow.classList.toggle("hidden", state.creditCardId !== "custom");
      saveJson(CARD_PREF_KEY, { cardId: state.creditCardId, customRate: state.customCardRate });
      updateCardHint();
      renderResults();
    });

    el.customRateInput.addEventListener("input", (e) => {
      const rawStr = e.target.value.trim();
      const rawNum = rawStr === "" ? 0 : Number(rawStr);
      const clamped = sanitizeCustomRate(rawStr === "" ? 0 : rawNum, 0);
      if (rawStr !== "" && (!Number.isFinite(rawNum) || rawNum < 0 || rawNum > 30)) {
        e.target.value = String(clamped);
      }
      state.customCardRate = clamped;
      saveJson(CARD_PREF_KEY, { cardId: state.creditCardId, customRate: state.customCardRate });
      updateCardHint();
      renderResults();
    });

    el.customRateInput.addEventListener("blur", () => {
      el.customRateInput.value = String(state.customCardRate);
    });

    // 精準與配送篩選
    el.filterExcludeAcc.addEventListener("change", (e) => { state.excludeAccessories = e.target.checked; renderResults(); });
    el.filterExcludeRefurb.addEventListener("change", (e) => { state.excludeRefurbished = e.target.checked; renderResults(); });
    el.filterSpecialDeal.addEventListener("change", (e) => { state.specialDealOnly = e.target.checked; renderResults(); });
    el.filterFastShip.addEventListener("change", (e) => { state.fastShipOnly = e.target.checked; renderResults(); });
    el.filterFreeShip.addEventListener("change", (e) => { state.freeShipOnly = e.target.checked; renderResults(); });
    el.filterOfficial.addEventListener("change", (e) => { state.officialOnly = e.target.checked; renderResults(); });

    el.storeFilterList.addEventListener("change", (e) => {
      const cb = e.target.closest(".store-checkbox");
      if (!cb) return;
      if (cb.checked) state.selectedStores.add(cb.value);
      else state.selectedStores.delete(cb.value);
      renderResults();
    });

    el.toggleAllStoresBtn.addEventListener("click", () => {
      if (state.selectedStores.size === Object.keys(STORES).length) state.selectedStores.clear();
      else state.selectedStores = new Set(Object.keys(STORES));
      renderResults();
    });

    el.applyPriceBtn.addEventListener("click", applyPriceInputs);
    [el.minPriceInput, el.maxPriceInput].forEach((inp) => {
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyPriceInputs(); } });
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
        state.viewMode = btn.getAttribute("data-view");
        saveJson(VIEW_PREF_KEY, state.viewMode);
        renderResults();
      });
    });

    el.activeFiltersBar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-clear]");
      if (!btn) return;
      const act = btn.getAttribute("data-clear");
      if (act === "clearQuery") {
        state.query = ""; el.searchInput.value = ""; el.clearSearchBtn.classList.add("hidden"); fetchLiveData(); return;
      } else if (act === "clearCategory") {
        state.category = "全部商品"; fetchLiveData(); return;
      } else if (act === "clearBrand") {
        state.selectedBrand = "";
        state.selectedBrandLabel = "";
      } else if (act === "clearCard") {
        state.creditCardId = "none";
        saveJson(CARD_PREF_KEY, { cardId: state.creditCardId, customRate: state.customCardRate });
        initCreditCardUI();
      } else if (act === "clearDeal") {
        state.specialDealOnly = false; el.filterSpecialDeal.checked = false;
      } else if (act === "clearFast") {
        state.fastShipOnly = false; el.filterFastShip.checked = false;
      } else if (act === "clearFree") {
        state.freeShipOnly = false; el.filterFreeShip.checked = false;
      } else if (act === "clearOfficial") {
        state.officialOnly = false; el.filterOfficial.checked = false;
      } else if (act === "clearPrice") {
        state.minPrice = null; state.maxPrice = null; el.minPriceInput.value = ""; el.maxPriceInput.value = "";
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
      if (openEl) openCompareModal(openEl.getAttribute("data-open-modal"));
    });

    el.openTop3LiveBtn.addEventListener("click", () => {
      const kw = state.query.trim();
      if (!kw) return;
      let blocked = 0;
      ["momo", "coupang", "shopee"].forEach((sid) => {
        const w = window.open(STORES[sid].searchUrl(kw), "_blank", "noopener,noreferrer");
        if (!w) blocked++;
      });
      if (blocked > 0) showToast("ℹ️ 瀏覽器已攔截部分彈出分頁，您可直接點擊下方各平台按鈕！");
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

    document.querySelectorAll("[data-close-modal]").forEach((btn) => btn.addEventListener("click", closeAllModals));
    [el.compareModal, el.watchlistModal, el.notifModal].forEach((backdrop) => {
      if (backdrop) backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeAllModals(); });
    });

    el.watchlistModalBody.addEventListener("click", (e) => {
      const verifyBtn = e.target.closest("[data-watch-verify]");
      if (verifyBtn) {
        const p = findProductById(verifyBtn.getAttribute("data-watch-verify"));
        if (p) triggerPriceAlertVerification(p);
        return;
      }
      const openBtn = e.target.closest("[data-watch-open]");
      if (openBtn) { openCompareModal(openBtn.getAttribute("data-watch-open")); return; }
      const remBtn = e.target.closest("[data-watch-remove]");
      if (remBtn) {
        const pid = remBtn.getAttribute("data-watch-remove");
        state.watchlist.delete(pid);
        delete state.trackedSnapshots[pid];
        delete state.alerts[pid];
        saveJson(ALERTS_KEY, state.alerts);
        deleteAlertFromCloud(pid);
        saveWatchlist();
        renderWatchlistModalContent();
        renderResults();
        return;
      }
      const kwSearch = e.target.closest("[data-kw-search]");
      if (kwSearch) {
        const kw = kwSearch.getAttribute("data-kw-search");
        el.searchInput.value = kw; state.query = kw; el.clearSearchBtn.classList.remove("hidden");
        closeAllModals(); fetchLiveData(); return;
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

    window.addEventListener("resize", () => {
      if (window.innerWidth > 980 && el.filterSidebar.classList.contains("mobile-open")) {
        setMobileSidebar(false);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.isComposing) {
        if (e.target && e.target.tagName === "SELECT") return;
        closeAllModals();
        setMobileSidebar(false);
        closeSearchDropdown();
      }
    });
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").then(initExistingPushSubscription).catch(() => {});
    });
  }

  // 初始化
  initCreditCardUI();
  syncViewButtons();
  updateBadges();
  renderCategories();
  bindEvents();
  fetchLiveData();
})();
