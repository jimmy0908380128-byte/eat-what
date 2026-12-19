// ① Firebase 設定（兩支手機同步用）：把 Firebase 主控台給你的 firebaseConfig 貼到這裡
//    還沒填之前會用「示範模式」：資料只存在這台手機。
export const firebaseConfig = {
  apiKey: "AIzaSyCntK3bOV0GJnUd-2pFzJ5eC1PrvJa-qmk",
  authDomain: "eat-what-4ef03.firebaseapp.com",
  projectId: "eat-what-4ef03",
  storageBucket: "eat-what-4ef03.firebasestorage.app",
  messagingSenderId: "1098361106360",
  appId: "1:1098361106360:web:fc55d38a23d318c314294d"
};

// ② Google Maps API key（自動抓營業時間、價位、座標，搜尋附近餐廳用）
//    還沒填之前，新增店家時改成手動輸入。
export const googleMapsApiKey = "AIzaSyB7SwuipQ8bn0WzfZ6s_a69h07UUGf84-8";
