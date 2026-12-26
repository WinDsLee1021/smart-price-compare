# PriceRadar 比價雷達 — 開發與修改記錄檔（CHANGELOG）

> **專案名稱**：PriceRadar 比價雷達（台灣跨平台現貨即時比價網）  
> **公開網址**：https://windslee1021.github.io/smart-price-compare/  
> **雲端即時 API**：https://priceradar-api.iamlee1021.workers.dev  
> **GitHub 倉庫**：https://github.com/WinDsLee1021/smart-price-compare  
> **本機路徑**：`C:\Users\李念臻\OneDrive\桌面\Antigravity\smart-price-compare`

---

## [v5.2] - 2026-12-26｜全新品牌 LOGO 視覺重設計（提案 A・極簡光學雷達）

- **全站與行動裝置主畫面圖示一致性升級**：
  - 採用「提案 A｜極簡光學雷達（深海午夜藍 `#0B2246` × 負空間幾何價格標籤 × 電光暖橘標靶光點）」1024×1024 滿版無邊距高清母檔，重新產製全套 5 種規格圖示：
    - `assets/favicon-32.png`（瀏覽器分頁圖示）
    - `assets/apple-touch-icon.png`（iOS Safari 加入主畫面 180×180）
    - `assets/icon-192.png`（網站導覽列／頁尾／通知圖示 192×192）
    - `assets/icon-512.png`（Android PWA 啟動圖示 512×512）
    - `assets/icon-maskable-512.png`（Android 自適應安全區 Maskable 圖示 512×512）
  - 同步更新 `index.html`、`manifest.json` 主題色為 `#0B2246`，並升級圖示防快取版號 `?v=20261226-19` 與 Service Worker `priceradar-v19`。

---

## [v5.1] - 2026-12-25｜全端安全加固、到手價口徑統一、精準過濾升級與行動端體驗全面修復

### 安全防護與 PWA 強健性（P0 / P1）
- **全面消除 DOM XSS 與危險 URL 協議風險**（`app.js`、`sw.js`）：
  - 新增 `safeHttpUrl()` 與 `safeImageUrl()` 嚴格校驗 `http:`/`https:` 協議（並攔截 Yahoo 相對圖片檔名以防止破圖），`escapeHtml()` 補齊單引號（`&#39;`）轉義，覆蓋互動通知卡、商品賣場連結與 SVG 歷史日期標籤。
  - `sw.js` 升級為 `priceradar-v17`：補齊核心靜態資源（`styles.css`、`data.js`、`app.js`、`favicon-32.png`）預快取，修正離線 `caches.match` 回傳 `undefined` 例外（導覽請求降級 `./index.html`、一般請求回傳 `503 Offline`），並以 `new URL()` 精準校驗 `notificationclick` 協議與同源比對（同源深層連結支援 `client.navigate()`）。
  - `manifest.json` 補上 `"id": "./"` 穩定 PWA 安裝識別。

### 網購神卡到手價口徑統一與追蹤／雲端推播完善（P0 / P1）
- **統一有效到手價排序與顯示口徑**（`app.js`）：
  - 價格區間篩選、排序、卡片主價、Top 3 賣場列、跨站直列「🏆 同品最低現貨」與詳細比價 Modal 全面統一以「售價＋運費－該通路實得回饋」為唯一基準，解決標價與賣場錯配、有運費但回饋為 0 隱藏到手價、以及跨站直列誤標最低現貨等問題。
  - 卡片與比價 Modal 依該賣場實際回饋率動態標示（如東森刷 CUBE 正確顯示 `CUBE 0.3%` 而非 `3%`）；修正自訂回饋 `0%` 重整遺失、超界輸入未回寫輸入框與移除神卡未持久化問題。
- **追蹤清單、目標價驗證與 Web Push 完整閉環**（`app.js`、`styles.css`）：
  - 取消追蹤同步清除本機 `alerts` 規則與雲端警報；`checkLivePriceAlerts()` 加入追蹤集合守衛並補齊「限時特價降幅」本地即時比對；拒絕 `<= 0` 或空白目標價（不再靜默存為 NT$ 1）。
  - 通知中心新增「🔕 停用／退訂雲端推播」（對齊 `POST /api/push/unsubscribe`）、瀏覽器權限遭封鎖（`denied`）復原引導，以及 `/api/push/test`、`/api/push/run-check`（帶裝置 `endpoint` 與冷卻倒數提示）、`/api/push/alerts` 全數 `resp.ok` 錯誤回饋。

### 精準過濾、輸入法互動與雙裝置版面優化（P1 / P2）
- **精準過濾與品牌快篩升級**（`app.js`）：
  - 修正配件白名單單字 `"線"` 誤讓「無線耳機／無線滑鼠」繞過排除開關，並排除「附濾網清淨機」誤判；補齊前端離線／快照配件與福利品 fallback 正則（含 HEPA、活性碳、玻璃貼、內鍋、數據線等且不誤殺主機）。
  - 品牌膠囊改依 `brandKey` 聚合並於多條件交集使選中品牌無結果時自動重設，左側商城件數同步對齊所有篩選條件。
- **IME 與行動端首屏排版優化**（`index.html`、`styles.css`、`app.js`、`data.js`）：
  - 修正中文 IME `compositionend` 關閉搜尋下拉與組字中阻擋誤送、清空搜尋紀錄不再誤關下拉面板。
  - 手機版（`<= 680px`）完整卡片價格框改為 `flex-wrap: wrap; overflow: hidden` 解決走勢圖右溢裁切；搜尋後「跨 12 站直達面板」預設改為精簡折疊列（momo／酷澎／蝦皮快捷鈕＋展開 12 站切換），讓首屏直接露出商品卡片；放大關閉鈕與分類頁籤觸控熱區（≥36px）、精簡桌機配送標籤（`⚡24h`/`⚡快配`）與搜尋 placeholder。
  - 調高 `.modal-backdrop` `z-index` 至 `140`（高於手機側邊欄 `120`）、視窗拉寬自動收合行動側邊欄、統一資源版號至 `?v=20261225-17`、清理死碼並修正 `data.js` 商品數註解。

---

## [v5.0] - 2026-12-25｜雲端 D1 真實歷史價庫、背景自動 Web Push、網購神卡試算與手機雙欄精簡模式

### 雲端基礎設施升級（Cloudflare D1 + Cron Trigger + VAPID Web Push）
- **建立 Cloudflare D1 資料庫（`priceradar-db`）**（`worker.js`）：
  - `price_history`：每日自動記錄各商品最低現貨價與平台，查詢時單次 SQL 批次附載真實累積歷史曲線與「🏆 創歷史新低」標記。
  - `push_subscriptions` & `cloud_alerts`：儲存使用者裝置加密 Web Push 訂閱與雲端降價追蹤規則（免註冊、免登入）。
- **真正背景自動到價推播（RFC 8292 VAPID + RFC 8291 `aes128gcm`）**（`worker.js`、`sw.js`、`app.js`）：
  - 設定 Cloudflare Workers Cron Trigger（`0 */3 * * *` 每 3 小時自動執行），即使關閉網頁仍會定時巡檢追蹤商品售價，達標即發送加密 Web Push 至手機／電腦，點擊通知直達低價賣場。
  - 通知中心支援「立即啟用背景推播」「發送真實背景推播測試」「立即雲端巡檢」。

### 體感與省錢功能全面升級
- **台灣網購神卡「真實到手價」試算器**（`data.js`、`index.html`、`app.js`、`styles.css`）：
  - 內建國泰 CUBE、台新 @GoGo、玉山 Unicard、富邦 momo／J 卡、星展 eco 與自訂回饋 %，即時結合「售價＋運費－信用卡回饋」計算真實到手淨價並連動價格排序。
- **首頁品質淨化與雙語高合併率跨站歸戶**（`worker.js`）：
  - 首頁自動排除書籍、碳粉墨水、防塵塞等冷門耗材，聚焦主流 3C、家電與日用品。
  - 建立 35+ 中英雙語品牌正規化與連字號型號正規化（如 `RD-14FR`＝`RD14FR`），實測跨站合併率提升一倍且維持零錯配。
- **精準搜尋過濾器**：新增「🚫 排除配件／耗材」「🚫 排除福利品／二手／展示品」開關與動態「品牌快速篩選膠囊」。
- **手機版「⊞ 雙欄精簡模式」與搜尋歷史紀錄**（`index.html`、`styles.css`、`app.js`）：
  - 手機端預設啟用緊湊雙欄卡片（可隨時與完整卡片／跨站直列切換），點擊搜尋欄自動展開最近搜尋紀錄（可單筆刪除／清空）與快速探索詞。

---

## [v4.0] - 2026-12-22｜精準商品連結核對、雲端即時 API 與 12 大購物網站擴充

### 核心修正
- **根治商品名稱與進入連結不匹配問題**（`worker.js`、`app.js`）：
  - 改寫跨平台歸戶演算法（`extractSpecsFingerprint` + `canStrictlyMerge`）：
    1. **禁止合併同一平台的不同規格 SKU**（徹底解決同平台不同入數如 1 入／2 入／4 入、或不同耗材型號誤合併在同一張卡片的問題）。
    2. **嚴格型號／容量／入數指紋比對**：跨平台僅在核心型號碼、儲存容量與入數完全一致、且價差落在合理範圍（`0.72× ~ 1.38×`）時才合併比價。
    3. **卡片主標題鎖定最低價賣場**：卡片主標題、規格與主圖永遠對齊最便宜那筆報價，並於 Yahoo 抓取時核對連結商品 ID 與資料 ID 一致。
    4. **詳情頁逐筆呈現賣場原標題**：於跨平台比價彈窗中，每筆報價皆顯示該購物網站原始完整品名（`offer.name`），點擊購買前即可一眼核對。
- **修正 GitHub Pages 手機搜尋商品數量過少問題**（`worker.js`、`app.js`）：
  - 部署專屬免費 **Cloudflare Workers 雲端即時 API**（`priceradar-api.iamlee1021.workers.dev`），支援完整 CORS 與 3 分鐘 Edge Cache，讓 GitHub Pages 公開版在手機與電腦端都能即時搜尋任意商品，搜尋結果數量與本機版完全一致。

### 功能擴充與介面精簡
- **新增更多台灣知名購物網站（擴充至 12 大平台）**（`worker.js`、`data.js`、`app.js`、`styles.css`）：
  - **5 大即時自動抓價並核驗現貨**：PChome 24h、Yahoo 奇摩購物中心、東森購物 ETmall，新增 **誠品線上 Eslite**（核驗可加入購物車之實體現貨）與 **家樂福線上購物 Carrefour**（核驗 `add-to-cart` 現貨）。
  - **7 大熱門電商快速精準直達**：將 **momo 購物網、酷澎 Coupang、蝦皮購物** 置頂於每張商品卡的「快速比價：momo ↗ 酷澎 ↗ 蝦皮 ↗」快捷列，並於搜尋結果頂部與詳情彈窗提供 **博客來、樂天市場、全國電子、神腦生活** 共 12 大平台精準型號直達比價。
- **刪除最上方深色系統狀態條與加入手機主畫面彈窗**（`index.html`、`app.js`）：
  - 移除 `.top-notice-bar`（即時人氣連線／加入手機主畫面列）與 `#installModal`、`#archModal`，開啟頁面直接從潔白品牌標頭與搜尋列開始，首屏空間更充裕（`<head>` 內 PWA 主畫面圖示設定完整保留）。

---

## [v3.2] - 2026-12-21｜到價提醒實測強化、預設人氣排序與控制列美化

### 新增與優化
- **真實即時到價自動偵測引擎**（`app.js`）：
  - 新增 `checkLivePriceAlerts()`，在每次即時抓價完成或儲存追蹤目標價時，自動比對目前即時最低現貨價是否 `≤ 目標價`；一旦真實命中即發送 **`🎯 真實到價提醒`**（支援瀏覽器系統推播 + 頁內橘框互動通知卡 + 防重複去重機制）。
  - 修正目標價輸入框原先 `step="50"` 阻擋精確金額提交的問題，改為 `min="1" step="1"`，可設定任意整數金額。
- **預設排序切換為「🔥 目前最有人氣（預設）」**（`index.html`、`app.js`）：
  - 初始載入與重設篩選均預設依人氣熱銷排序，並保留「價格：由低到高」「價格：由高到低」「價差省最多」「有貨通路最多」選項。
- **搜尋與刷新自動平滑回到頁面最上方**（`app.js`）：
  - 每次於搜尋欄輸入文字、提交、清除、切換分類或點擊更新鍵時，自動平滑捲動至頂部（`scrollToTop(true)`）。
- **美化上方控制列為統一 SVG 膠囊工具列**（`index.html`、`styles.css`）：
  - 移除樣式不一的系統 Emoji，全面升級為精緻一致的線條 SVG（更新旋轉箭頭、愛心追蹤、通知鈴鐺）搭配柔和膠囊底座與角標呼吸提示。

---

## [v3.0 - v3.1] - 2026-12-21｜即時跨平台抓價後端、真實熱銷榜與手機版排版優化

### 核心升級
- **升級為即時跨平台抓價與現貨庫存核驗引擎**（`server.py`、`app.js`、`build_snapshot.py`）：
  - 串接 PChome 24h v4.3 API ＋即時按鈕庫存 API（`ButtonType === "ForSale"` 且 `Qty > 0`）、Yahoo 奇摩購物中心（`ec_has_stock == 1`）與東森購物（`online && haveStocks && purchasable`），支援搜尋任意商品（如 iPad mini 8、掃地機器人、氣炸鍋、除濕機等）。
  - 各分類頁籤改接官方館別真實熱銷排行榜（PChome `cateid` + `sort=sale/dc`、Yahoo 全站與分類 `sort=-sales`），移除寫死的特定品項關鍵字與電子書干擾。
- **更新搜尋欄預設文字與手機版（`390×844`）全面排版優化**（`index.html`、`styles.css`）：
  - 搜尋欄預設文字改為通用簡潔的 `輸入商品名稱、品牌或型號，立即跨平台比價…`，移除硬寫的商品範例與熱門關鍵字列。
  - 手機版輸入字體設為 `16px` 避免 iOS Safari 自動縮放，實作雙列精簡工具列、單欄滿版商品卡、2 欄跨站直達網格與手機底部抽屜彈窗（Bottom Sheet），達成 `0` 水平溢出。
- **首次發布至 GitHub Pages**（`.gitignore`、`.nojekyll`、`live-snapshot.json`）：
  - 建立公開倉庫 `WinDsLee1021/smart-price-compare` 並啟用 HTTPS GitHub Pages。

---

## [v2.0] - 2026-12-21｜寬容搜尋、降價特價通知驗證、一致品牌 LOGO 與除錯

### 變更項目
- **修正搜尋與窄視窗輸入問題**（`styles.css`、`app.js`、`data.js`）：
  - 修正 1080px 以下視窗 `.search-form` 因 `flex: 1` 未換行導致輸入框被壓扁無法打字的排版 Bug（改為 `flex: 1 0 100%` 獨立佔滿整列），並補齊中文注音／倉頡 IME 組字支援（`compositionstart` / `compositionend`）。
  - 修正酷澎台灣站搜尋 URL（`/search?q=`）與蝦皮搜尋 URL，加入中英文別名同義詞比對。
- **隱藏現貨防雷過濾橫幅**（`index.html`、`app.js`）：
  - 移除大型綠色防雷條改於背景靜默自動過濾已售完賣場，讓首屏直接呈現商品卡片。
- **新增追蹤商品低價／特價提醒通知驗證中心**（`index.html`、`app.js`、`styles.css`）：
  - 支援設定低於目標價與特價降幅門檻（5%／10%／15%），提供「模擬降價並驗證通知」「批次驗證」「瀏覽器系統推播測試」與通知中心紀錄。
- **優化品牌 LOGO 與手機主畫面一致圖示（PWA）**（`manifest.json`、`sw.js`、`assets/`）：
  - 設計藍橘雷達標籤專屬 LOGO，統一生成 `favicon-32.png`、`apple-touch-icon.png`（180×180）、`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`，確保網站標頭與 iOS／Android 手機主畫面圖示 100% 一致。
- **介面與互動除錯**：新增手機篩選抽屜遮罩與關閉鈕、價格區間反填自動對調與 Enter 套用、彈窗阻擋提示、多視窗捲動鎖定統一管理。

---

## [v1.0] - 2026-12-21｜初始模擬案建置

- 建立 **PriceRadar 比價雷達** 初始比價網站模擬案（`index.html`、`styles.css`、`data.js`、`app.js`、`啟動比價網站.bat`）。
- 製作 8 款台灣熱門商品白底棚拍圖示、預設價格由低到高排序、90 天歷史價格 SVG 趨勢圖、含運扣回饋淨價估算、卡片牆與跨站直列雙檢視模式，以及真實電商導購連結。
