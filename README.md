# 六合彩紀錄 · HK Mark Six History & Schedule PWA

香港六合彩歷屆攪珠結果、未來賽程及號碼統計嘅手機 PWA（vanilla JS，無 build step）。

## 功能

- **最新**：最新一期攪珠結果（波色：紅／藍／綠波＋特別號）、總投注額、頭獎每注、金多寶結存、下期倒數計時、最近 5 期。
- **歷史**：4,422 期（1993-01-05 至最新）搜尋——期號／日期、年份、1–49 號碼多選篩選（全部命中）。
- **賽程**：下一期倒數 + 未來 14 期日期（官方公佈日期有 badge，其後按二／四／六慣例推算並標明）。
- **統計**：近 30／50／100／365／全部期數頻率、熱門／冷門、遺漏期數、單雙／大小／波色分佈。
- **獎金明細**：每期 1–7 獎每注獎金及中獎注數（早期攪珠未收錄獎金，頁面會註明）。
- **直播更新**：開 app 時經 HKJC 官方 GraphQL 拎過去 12 個月最新結果，存 localStorage 做離線 fallback；狀態列會顯示快照日期或直播更新時間，失敗唔會扮新鮮。

## 資料來源

- 歷史快照 `data/snapshot.json`：由官方 GraphQL `https://info.cld.hkjc.com/graphql/base/`（operation `marksixResult`，同官方 `bet.hkjc.com` 頁面同一個 query）逐季回填 1993 年至今。667 KB raw／197 KB gz，期號連續性已驗證（每年 001 開始無缺號）。
- API 注意事項：日期範圍上限約 3 個月，超長範圍會回空（唔報錯）；query 文字必須同官方一致，否則 `WHITELIST_ERROR`。
- 未來賽程官方日期：`scripts/schedule_seed.json`（2026-12-20 由 HKJC 六合彩頁面核實 26/135 起四期；頁面係 JS 渲染，curl 抓唔到）。過咗種子日期後 app 按二／四／六 21:15 慣例推算並標「按慣例推算」。
- 波色映射已同官方分組核對（紅 17／藍 16／綠 16；21、32 屬綠波）。

## 更新資料

```bash
python3 scripts/fetch.py          # 增量：重抓最近兩季 + 沿用 cache
python3 scripts/fetch.py --refresh  # 全部重抓（約 1–2 分鐘）
```

官方賽程有新公佈時，更新 `scripts/schedule_seed.json`（`nextIssue` + `dates`）再行 fetch。

## 本地預覽

```bash
python3 -m http.server 8901
# 開 http://localhost:8901/
```

自檢頁：`#/selftest`（9 項結構檢查，`window.__selfTest()` 可程式讀取）。

## 部署（未部署，需批准）

任何 static host 都得（GitHub Pages／Cloudflare Pages／Netlify）。注意：

- SW 用 network-first，snapshot 喺獨立 `hk6-data-v1` cache（stale-while-revalidate），唔會每次 deploy 重下載 667 KB。
- 直播 GraphQL 係 POST，繞過 SW（Cache API key 唔到 body）；最後一次成功結果存 `localStorage` `hk6.live.v1`。
- 版本號 `v1` 同步喺 `index.html`（meta + `?v=`）、`app.js`（`BUILD`）、`sw.js`（cache 名）；改版要四處一齊改。

## 已知限制

- 賽程種子日期之後係慣例推算，金多寶／賽馬日改期唔會自動知；頁面有連去馬會官方日程核實。
- 直播 overlay 只補過去 12 個月；如果快照本身好舊（超過一年冇更新），中間期數要靠重行 `fetch.py` 補。
- 1993 年前官方冇公開紀錄，本 app 由 1993-01-05 起。
