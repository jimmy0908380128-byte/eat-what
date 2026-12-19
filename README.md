# 今天吃什麼 v2：安裝步驟

要填的設定只有一個檔案：`config.js`，裡面有兩個地方要貼。

| 設定 | 用途 | 沒填會怎樣 |
|---|---|---|
| ① Firebase | 兩支手機同步清單、評價、紀錄 | 「示範模式」：資料只存在一支手機 |
| ② Google Maps API key | 搜尋店家、自動抓營業時間/價位/位置、地圖上搜尋附近餐廳 | 新增店家要手動輸入，地圖照樣能看 |

建議順序：**1 → 2 → 3 → 4**，全部大約 30 分鐘。想先試玩，可以直接跳到第 3 步，什麼都不填也能打開。

---

## 1. Firebase（同步用）

### 1-1 建立專案
1. 到 https://console.firebase.google.com ，用 Google 帳號登入
2. **Create a project**，名稱例如 `eat-what`；**Google Analytics** 關掉
3. 按 **Create project**

### 1-2 建立 Firestore
1. 左側 **Build** → **Firestore Database** → **Create database**
2. Location 選 **asia-east1 (Taiwan)**
3. 選 **Start in production mode** → **Create**

### 1-3 安全規則
在 Firestore 的 **Rules** 分頁，整段換成下面這樣，按 **Publish**：

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /rooms/{room} {
      allow get, create, update: if room.size() >= 8;
      match /{sub=**} {
        allow read, write: if room.size() >= 8;
      }
    }
  }
}
```

意思是：只有知道配對代碼的人才能讀寫那份清單，別人也沒辦法列出有哪些代碼。**配對代碼就是你們的密碼**，取一組別人猜不到的。

### 1-4 把設定貼進 config.js
1. **Project Overview** 旁的齒輪 → **Project settings**
2. 往下到 **Your apps**，按 **`</>`**（Web）→ 取個名字 → **Register app**（不要勾 Hosting）
3. 把畫面上 `firebaseConfig = { ... }` 的內容，貼到 `config.js` 的 ① 區

---

## 2. Google Maps API key（自動抓資料用）

> 需要綁信用卡。Google 每個項目每月有免費額度，你們兩個人加店、搜尋的量遠低於額度，正常使用是 0 元。下面第 2-5 步會設定預算警示，保險起見一定要做。

Firebase 專案本身就是一個 Google Cloud 專案，直接沿用同一個。

### 2-1 開啟帳單
1. 到 https://console.cloud.google.com ，上方專案選單選剛剛的 `eat-what`
2. 左上 ☰ → **Billing** → 照指示 **Link a billing account**（建立帳單帳戶、輸入信用卡）

### 2-2 啟用兩個 API
1. ☰ → **APIs & Services** → **Library**
2. 搜尋 **Maps JavaScript API** → **Enable**
3. 搜尋 **Places API (New)** → **Enable**（注意是有 **(New)** 的那個）

### 2-3 建立 API key
1. ☰ → **APIs & Services** → **Credentials** → **+ Create credentials** → **API key**
2. 複製產生的 key，貼到 `config.js` 的 ② `googleMapsApiKey = "這裡"`

### 2-4 鎖定 key（很重要，避免被盜用）
在剛建立的 key 上按編輯（鉛筆）：
1. **Application restrictions** 選 **Websites**，**Add** 一筆：`https://你的GitHub帳號.github.io/*`
2. **API restrictions** 選 **Restrict key**，勾 **Maps JavaScript API** 和 **Places API (New)**
3. **Save**

這樣就算有人看到你網頁裡的 key，在別的網站也用不了。

### 2-5 設預算警示
1. ☰ → **Billing** → **Budgets & alerts** → **Create budget**
2. 金額設一個很小的數字（例如 US$1），**Alert threshold** 保留預設 → **Finish**

萬一有任何費用，你會馬上收到 Email。

---

## 3. 放上 GitHub Pages

1. https://github.com → **+** → **New repository**，名稱例如 `eat-what`，選 **Public** → **Create repository**
2. 按 **uploading an existing file**，把資料夾裡**所有檔案**拖進去（`index.html` 要在最外層，`icons` 資料夾也要），**Commit changes**
3. **Settings** → **Pages** → **Source** 選 **Deploy from a branch**，Branch 選 **main** / **(root)** → **Save**
4. 等 1～2 分鐘，上方會出現網址：`https://你的帳號.github.io/eat-what/`

之後改了 `config.js` 或其他檔案，在 GitHub 上重新上傳覆蓋就好。

---

## 4. 在 Android 手機安裝

1. 用 **Chrome** 打開網址，**允許定位**
2. **⋮** → **加到主畫面**（或 **安裝應用程式**）
3. 第一次打開：輸入配對代碼，選「我是 葉子槐」
4. 另一支手機：同一組代碼，選「我是 朱翊寧」

---

## 怎麼用

### 吃什麼（首頁）
- 上方 **📍 範圍**：點它可以選中心（目前位置／存的地點）和半徑；**$ / $$ / $$$** 可以複選價位
- 只會出現：**現在有營業**、在範圍內、符合價位、不在黑名單的店
- 一小時內打烊的店會標「快打烊」；不想看到可以到 **設定** 關掉
- **直接選**：點類型 → 點店家（👍 的排前面，其他由近到遠）→ **就吃這家** 或 **導航**
- **跳過，用轉盤抽**：點掉不想吃的類型 → **轉！** → **重抽**（剛抽到的那家先拿掉）／**導航**／**就吃這家**
  - 每格一樣大；最近吃過的店抽中機率比較低（當天約 10%，7 天後恢復），但格子不會變

### 清單
- 分 **想吃／吃過／黑名單** 三頁
- **＋ 新增**：輸入店名搜 Google → 點一家 → 自動帶入營業時間、價位、地址、位置 → 選類型 → 儲存
- 營業時間格式：`11:00-14:00, 17:00-21:00`、跨夜 `18:00-02:00`、沒開寫 `休`，也可以寫 `1130-1400`
- 按「就吃這家」後，店會自動從想吃移到吃過；之後打開 app 會問「上次那家好吃嗎？」
- 👎 = 進黑名單；黑名單頁按 **救回** 就回來了

### 地圖
- 🟢 吃過👍　⚪ 吃過（還沒評）　🟠 想吃　🔵 搜尋結果
- **🔍 搜尋這一帶的餐廳**：找地圖上這一帶的店，點藍點 → **加入想吃**
- **⭐ 存成地點**：把地圖中心存成「學校」「家」之類的地點，之後範圍可以選它當中心（長按地圖也可以）

### 紀錄
- 每一餐的紀錄、這個月最常吃，也可以在這裡補評價

---

## 常見問題

- **「同步失敗：permission-denied」**：Firestore 規則沒貼對，或配對代碼少於 8 個字
- **搜尋店家失敗**：檢查 2-2 兩個 API 都有啟用、2-4 的網址有沒有打對（結尾要有 `/*`）、帳單有沒有綁好。剛建立的 key 可能要等幾分鐘才生效
- **地圖空白**：需要網路；如果點位有出來但底圖沒有，通常是網路慢，等一下就好
- **一直顯示「示範模式」**：`config.js` 的 `projectId` 是空的，或 GitHub 還沒更新；把 app 完全關掉再開
- **定位不準或沒有定位**：Chrome 的網站權限要允許定位；不想用定位的話，可以在範圍裡選存好的地點當中心
- **想改「快打烊」的定義**（目前是 60 分鐘）：`app.js` 搜尋 `left <= 60`
- **想改機率恢復的天數**（目前 7 天）：`app.js` 搜尋 `weightOf`

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `config.js` | **你要填的**：Firebase 設定、Google API key |
| `app.js` | 主程式：畫面、選擇流程、轉盤、清單、地圖 |
| `hours.js` | 營業時間判斷（營業中、快打烊、跨夜） |
| `google.js` | Google 搜尋店家、附近餐廳 |
| `store.js` | 資料同步（Firebase／示範模式） |
| `index.html`、`style.css` | 頁面與外觀 |
| `manifest.json`、`sw.js`、`icons/` | 安裝到主畫面、離線開啟 |
