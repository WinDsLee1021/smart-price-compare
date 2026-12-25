# PriceRadar 比價雷達｜台灣跨平台現貨即時比價網

整合台灣 12 大知名購物網站之跨平台現貨比價與到價提醒網站，支援雲端即時搜尋任意商品、各分類即時真實人氣排行、嚴格型號／連結一致性核對、到價與特價提醒通知驗證，以及手機 PWA 主畫面一致 LOGO 圖示。

- **公開線上網址（HTTPS）**：https://windslee1021.github.io/smart-price-compare/
- **雲端即時比價 API**：https://priceradar-api.iamlee1021.workers.dev
- **完整修改紀錄**：見 [CHANGELOG.md](./CHANGELOG.md)

## 核心功能

- **5 大即時自動抓價與現貨庫存核驗**：
  - PChome 24h 購物（v4.3 API + 即時按鈕庫存 `ForSale` / `Qty` 驗證）
  - Yahoo 奇摩購物中心（`ec_has_stock` 核驗與商品連結 ID 一致性檢查）
  - 東森購物 ETmall（`online` / `haveStocks` / `purchasable` 驗證）
  - 誠品線上 Eslite（Athena v2 API，核驗可加入購物車之實體現貨）
  - 家樂福線上購物 Carrefour（核驗 `add-to-cart` 現貨）
- **7 大熱門電商一鍵精準直達比價**：
  - 每張商品卡均附 **`momo ↗`、`酷澎 ↗`、`蝦皮 ↗`** 快捷比價，詳情頁與搜尋頂部另涵蓋 **博客來、樂天市場、全國電子、神腦生活**，共 12 大購物網站。
- **嚴格商品歸戶防錯機制**：禁止合併同平台不同規格 SKU，跨站比價須型號、容量、入數一致，詳情頁逐筆顯示賣場原標題，杜絕名稱與連結不符。
- **真實到價提醒與特價通知驗證中心**：支援自訂任意整數目標價與特價降幅門檻，真實到價自動偵測並支援「模擬降價並驗證通知」與瀏覽器系統推播。
- **手機版專屬優化與一致 PWA 圖示**：底部抽屜彈窗、無溢出行動版排版、搜尋自動回頂部、統一 SVG 膠囊控制列，以及與網站完全一致的 iOS / Android 主畫面圖示。

## 本機開發啟動方式

雙擊 [啟動比價網站.bat](./啟動比價網站.bat) 或執行：

```powershell
python server.py
```

接著開啟 `http://localhost:8765`。
