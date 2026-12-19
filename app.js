import { createStore, isDemo } from './store.js';
import { DAYS, DAY_ORDER, openStatus, statusLabel, normalizeDay, fmtMin } from './hours.js';
import { hasGoogle, searchText, searchNearby, fetchById, navUrl } from './google.js';

// ───────── 常數 ─────────
const PRICES = [{ v: 1, l: '$', h: '100 內' }, { v: 2, l: '$$', h: '100–250' }, { v: 3, l: '$$$', h: '250 以上' }];
const DEFAULT_TYPES = ['飯', '麵', '火鍋', '小吃', '早午餐', '速食', '日式', '韓式', '異國料理', '甜點飲料'];
const DEFAULT_NAMES = { a: '葉子槐', b: '朱翊寧' };
const NO_TYPE = '未分類';
const COLORS = ['#FF8A5B', '#FFC857', '#7BC67E', '#5DADE2', '#A78BFA', '#F78FB3', '#4DD0C4', '#F5A65B'];
const SPIN_MS = 4200;
const LS = { code: 'eat.code', me: 'eat.me', tab: 'eat.tab', settings: 'eat.settings', asked: 'eat.asked' };
const DEFAULT_SETTINGS = { hideSoon: false, centerId: 'gps', radius: 1500, noRange: false, prices: [1, 2, 3] };

// ───────── 小工具 ─────────
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const priceLabel = v => (PRICES.find(p => p.v === v) || { l: '' }).l;
const typeOf = r => r.type || NO_TYPE;
const statusOf = r => r.status || 'want';

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2400);
}
function distM(a, b) {
  const R = 6371000, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = m => m == null ? '' : m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const hasLoc = r => r && r.lat != null && r.lng != null;

// ───────── 狀態 ─────────
let store = null, me = null, code = null;
let room = {}, restaurants = [], history = [];
let loaded = { rest: false, hist: false };
let tab = localStorage.getItem(LS.tab) || 'play';
let settings = { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(LS.settings) || '{}') };
let gps = null, gpsErr = null;
let listSeg = 'want';
const play = { view: 'types', type: null, cut: [], spinning: false, result: null, excluded: [] };

const saveSettings = () => localStorage.setItem(LS.settings, JSON.stringify(settings));
const names = () => ({ ...DEFAULT_NAMES, ...(room.names || {}) });
const byId = id => restaurants.find(r => r.id === id);
const places = () => room.places || [];
const allTypes = () => {
  const set = new Set(room.types || DEFAULT_TYPES);
  restaurants.forEach(r => r.type && set.add(r.type));
  return [...set];
};

function center() {
  if (settings.centerId === 'gps') return gps ? { ...gps, name: '目前位置' } : null;
  return places().find(p => p.id === settings.centerId) || null;
}
const centerName = () => settings.centerId === 'gps' ? '目前位置' : (center()?.name || '目前位置');
function distOf(r) { const c = center(); return c && hasLoc(r) ? distM(c, r) : null; }

// 最近吃過的機率降低：當天 ≈10%，7 天後回到 100%（轉盤格子大小不變，只影響抽中機率）
function weightOf(rid, now = Date.now()) {
  let t = 0;
  for (const h of history) if (h.rid === rid && h.at > t) t = h.at;
  if (!t) return 1;
  return Math.max(0.1, Math.min(1, 0.1 + 0.9 * ((now - t) / 864e5) / 7));
}

// 選擇前的共同過濾：黑名單、營業中、快打烊、價位、範圍
function candidates() {
  const c = center();
  return restaurants.filter(r => {
    if (r.rating === 'down') return false;
    const st = openStatus(r.hours);
    if (st.state === 'closed') return false;
    if (st.state === 'open' && st.left <= 60 && settings.hideSoon) return false;
    if (r.price && settings.prices.length && !settings.prices.includes(r.price)) return false;
    if (!settings.noRange && c && hasLoc(r) && distM(c, r) > settings.radius) return false;
    return true;
  });
}

function metaParts(r, withStatus = true) {
  const d = distOf(r);
  return [
    d != null ? fmtDist(d) : null,
    r.price ? priceLabel(r.price) : null,
    withStatus ? statusLabel(openStatus(r.hours)) : null
  ].filter(Boolean).join(' · ');
}
function badges(r) {
  const st = openStatus(r.hours);
  return [
    r.rating === 'up' ? '<span class="bd up">👍</span>' : '',
    statusOf(r) === 'want' ? '<span class="bd want">想吃</span>' : '',
    st.state === 'open' && st.left <= 60 && !st.allDay ? '<span class="bd soon">快打烊</span>' : ''
  ].join('');
}

// ───────── 啟動 ─────────
async function init() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  document.querySelectorAll('#tabbar button').forEach(b => {
    b.onclick = () => { tab = b.dataset.tab; localStorage.setItem(LS.tab, tab); render(); };
  });
  code = localStorage.getItem(LS.code);
  me = localStorage.getItem(LS.me);
  locate();
  setInterval(() => { if (tab === 'play' && !play.spinning) render(); }, 60000); // 每分鐘更新營業狀態
  if (!code || !me) return renderOnboarding();
  await connect();
}

function locate(force) {
  if (!navigator.geolocation) { gpsErr = '這支手機不支援定位'; return; }
  navigator.geolocation.getCurrentPosition(
    p => { gps = { lat: p.coords.latitude, lng: p.coords.longitude }; gpsErr = null; render(); if (force) toast('已更新位置'); },
    e => { gpsErr = e.code === 1 ? '沒有定位權限' : '定位失敗'; render(); },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: force ? 0 : 120000 }
  );
}

async function connect() {
  $('#main').innerHTML = '<div class="center muted">連線中…</div>';
  const onErr = e => { console.error(e); toast('同步失敗：' + (e.code || e.message)); };
  try {
    store = await createStore(code);
    await store.ensureRoom({ names: DEFAULT_NAMES, types: DEFAULT_TYPES, places: [], createdAt: Date.now() });
  } catch (e) {
    console.error(e);
    $('#main').innerHTML = `<div class="card"><h2>連不上資料庫</h2><p class="muted">${esc(e.code || e.message)}</p>
      <p class="muted">請檢查 config.js 和 Firestore 規則是否照 README 設定，或網路是否正常。</p>
      <button class="btn primary block" onclick="location.reload()">重試</button></div>`;
    return;
  }
  $('#tabbar').classList.remove('hidden');
  store.onRoom(d => { room = d; render(); }, onErr);
  store.onRestaurants(l => {
    restaurants = l.sort((x, y) => x.name.localeCompare(y.name, 'zh-Hant'));
    loaded.rest = true; render(); maybeAskRating();
  }, onErr);
  store.onHistory(l => { history = l; loaded.hist = true; render(); maybeAskRating(); }, onErr);
  render();
}

function renderOnboarding() {
  $('#tabbar').classList.add('hidden');
  $('#sync').textContent = '';
  $('#main').innerHTML = `
  <div class="card">
    <h2>第一次使用</h2>
    <p class="muted">兩支手機輸入<b>同一組配對代碼</b>，就會共用同一份餐廳清單、評價和紀錄。代碼至少 8 個字，自己約定一組別人猜不到的。</p>
    ${isDemo ? '<p class="note">還沒設定 Firebase，現在是<b>示範模式</b>：資料只存在這台手機，不會同步。</p>' : ''}
    <label class="field"><span>配對代碼</span><input id="ob-code" autocomplete="off" autocapitalize="off" placeholder="例如 jimmy-yining-1219"></label>
    <div class="field"><span>我是</span>
      <div class="seg" id="ob-me"><button data-v="a" class="on">${DEFAULT_NAMES.a}</button><button data-v="b">${DEFAULT_NAMES.b}</button></div></div>
    <button class="btn primary block" id="ob-go">開始使用</button>
  </div>`;
  let pick = 'a';
  $('#ob-me').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    pick = b.dataset.v; [...$('#ob-me').children].forEach(x => x.classList.toggle('on', x === b));
  };
  $('#ob-go').onclick = async () => {
    const c = $('#ob-code').value.trim();
    if (c.length < 8) return toast('配對代碼至少 8 個字');
    if (/[\/.]/.test(c)) return toast('代碼不能有 / 或 .');
    localStorage.setItem(LS.code, c); localStorage.setItem(LS.me, pick);
    code = c; me = pick;
    await connect();
  };
}

// ───────── 主畫面切換 ─────────
function render() {
  if (!store) return;
  document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('#sync').textContent = (isDemo ? '示範模式 · ' : '') + '我是 ' + names()[me];
  if (tab !== 'map') teardownMap();
  if (tab === 'map') return renderMap();
  if (tab === 'play') { if (!play.spinning) renderPlay(); return; }
  const ae = document.activeElement; // 正在打字時不要重畫
  if (ae && $('#main').contains(ae) && ae.tagName === 'INPUT') return;
  if (tab === 'list') renderList();
  else if (tab === 'history') renderHistory();
  else renderSettings();
}

// ───────── 吃什麼 ─────────
function contextBar() {
  const c = center();
  let range;
  if (settings.noRange) range = '不限範圍';
  else if (!c) range = settings.centerId === 'gps' ? (gpsErr ? `📍 ${gpsErr}（不限範圍）` : '📍 定位中…') : '不限範圍';
  else range = `📍 ${esc(centerName())} · ${fmtDist(settings.radius)}`;
  return `<div class="ctx">
    <button class="chip" id="range-btn">${range}</button>
    <div class="chips" id="price-chips">${PRICES.map(p => `<button class="chip ${settings.prices.includes(p.v) ? 'on' : ''}" data-v="${p.v}">${p.l}</button>`).join('')}</div>
  </div>`;
}
function bindContextBar() {
  $('#range-btn').onclick = openRangeSheet;
  $('#price-chips').onclick = e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const v = Number(b.dataset.v);
    settings.prices = settings.prices.includes(v) ? settings.prices.filter(x => x !== v) : [...settings.prices, v].sort();
    saveSettings(); render();
  };
}

function renderPlay() {
  if (!loaded.rest) { $('#main').innerHTML = '<div class="center muted">載入中…</div>'; return; }
  if (play.view === 'shops') return renderShops();
  if (play.view === 'draw') return renderDraw();
  renderTypes();
}

function groupByType(list) {
  const g = {};
  list.forEach(r => (g[typeOf(r)] ||= []).push(r));
  return g;
}

function renderTypes() {
  const cands = candidates();
  const g = groupByType(cands);
  const order = [...allTypes(), NO_TYPE].filter(t => g[t]);
  const now = new Date();
  $('#main').innerHTML = `${contextBar()}
  <div class="page-h2"><h2>想吃哪一類？</h2>
    <p class="muted">現在 ${fmtMin(now.getHours() * 60 + now.getMinutes())} · 營業中、符合條件的有 <b>${cands.length}</b> 家</p></div>
  ${restaurants.length === 0 ? '<div class="empty">清單是空的，先到「清單」或「地圖」加幾家店吧</div>' :
    cands.length === 0 ? '<div class="empty">現在沒有符合條件的店 😢<br><small>試試放寬範圍、價位，或到設定打開「顯示快打烊」</small></div>' : ''}
  <div class="type-grid">${order.map(t => `<button class="type-btn" data-t="${esc(t)}"><span>${esc(t)}</span><small>${g[t].length} 家</small></button>`).join('')}</div>
  ${cands.length >= 2 ? '<button class="btn ghost block skip" id="to-draw">跳過，用轉盤抽 🎡</button>' : ''}`;
  bindContextBar();
  $('.type-grid').onclick = e => {
    const b = e.target.closest('.type-btn'); if (!b) return;
    play.view = 'shops'; play.type = b.dataset.t; render();
  };
  const d = $('#to-draw');
  if (d) d.onclick = () => { play.view = 'draw'; play.cut = []; play.result = null; play.excluded = []; render(); };
}

function renderShops() {
  const list = candidates().filter(r => typeOf(r) === play.type).sort((a, b) => {
    const ua = a.rating === 'up' ? 0 : 1, ub = b.rating === 'up' ? 0 : 1;
    if (ua !== ub) return ua - ub;
    const da = distOf(a), db = distOf(b);
    if (da == null && db == null) return a.name.localeCompare(b.name, 'zh-Hant');
    if (da == null) return 1; if (db == null) return -1;
    return da - db;
  });
  $('#main').innerHTML = `${contextBar()}
  <div class="back-row"><button class="btn ghost sm" id="back">← 類型</button><h2>${esc(play.type)}</h2><span></span></div>
  ${list.length ? '' : '<div class="empty">這類現在沒有符合條件的店</div>'}
  <ul class="rest-list">${list.map(r => `<li data-id="${r.id}"><div class="grow">
      <div class="nm">${esc(r.name)} ${badges(r)}</div><div class="meta">${esc(metaParts(r))}</div></div><span class="chev">›</span></li>`).join('')}</ul>`;
  bindContextBar();
  $('#back').onclick = () => { play.view = 'types'; render(); };
  $('.rest-list').onclick = e => { const li = e.target.closest('li'); if (li) openShopSheet(byId(li.dataset.id)); };
}

// 轉盤抽
function drawPool() {
  return candidates().filter(r => !play.cut.includes(typeOf(r)) && !play.excluded.includes(r.id));
}
function renderDraw() {
  const all = candidates();
  const g = groupByType(all);
  const order = [...allTypes(), NO_TYPE].filter(t => g[t]);
  const pool = drawPool();
  const res = play.result && byId(play.result);
  $('#main').innerHTML = `${contextBar()}
  <div class="back-row"><button class="btn ghost sm" id="back">← 類型</button><h2>轉盤抽</h2><span></span></div>
  <div class="card slim col">
    <div class="label nomt">點掉現在不想吃的類型</div>
    <div class="chips" id="cut-chips">${order.map(t => `<button class="chip cut ${play.cut.includes(t) ? 'off' : 'on'}" data-t="${esc(t)}">${esc(t)} <small>${g[t].length}</small></button>`).join('')}</div>
    ${play.excluded.length ? `<div class="muted small">已重抽拿掉 ${play.excluded.length} 家 · <a href="#" id="reset-ex">放回來</a></div>` : ''}
  </div>
  <div class="wheel-wrap"><div class="pointer"></div><canvas id="wheel"></canvas></div>
  <div id="draw-bottom">${res ? `
    <div class="result"><div class="result-name">${esc(res.name)}</div><div class="muted">${badges(res)} ${esc(metaParts(res))}</div></div>
    <div class="actions three"><button class="btn" id="reroll">重抽</button><a class="btn" href="${esc(navUrl(res))}" target="_blank" rel="noopener">導航</a><button class="btn primary" id="eat">就吃這家！</button></div>`
    : `<p class="muted center-s">${pool.length < 2 ? '至少要剩 2 家才能抽' : `轉盤上有 ${pool.length} 家，每格一樣大`}</p>
    <div class="actions"><button class="btn primary big" id="spin" ${pool.length < 2 ? 'disabled' : ''}>轉！</button></div>`}</div>`;
  bindContextBar();
  const canvas = $('#wheel');
  drawWheel(canvas, res ? play.lastSegs : pool.map(r => ({ id: r.id, name: r.name })));
  if (res && play.lastRotation != null) setRotation(canvas, play.lastRotation, false);
  $('#back').onclick = () => { play.view = 'types'; play.result = null; render(); };
  $('#cut-chips').onclick = e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const t = b.dataset.t;
    play.cut = play.cut.includes(t) ? play.cut.filter(x => x !== t) : [...play.cut, t];
    play.result = null; render();
  };
  const rx = $('#reset-ex'); if (rx) rx.onclick = e => { e.preventDefault(); play.excluded = []; play.result = null; render(); };
  const sp = $('#spin'); if (sp) sp.onclick = doSpin;
  const rr = $('#reroll'); if (rr) rr.onclick = () => {
    play.excluded.push(play.result); play.result = null;
    if (drawPool().length < 1) { toast('沒有其他店可以抽了'); render(); return; }
    render(); doSpin();
  };
  const ea = $('#eat'); if (ea) ea.onclick = () => eatHere(res);
}

function doSpin() {
  const pool = drawPool();
  if (!pool.length) return;
  const segs = pool.map(r => ({ id: r.id, name: r.name }));
  // 按「最近吃過」的權重抽，但格子大小都一樣
  const ws = pool.map(r => weightOf(r.id));
  const total = ws.reduce((a, b) => a + b, 0);
  let x = Math.random() * total, idx = ws.length - 1;
  for (let i = 0; i < ws.length; i++) { x -= ws[i]; if (x <= 0) { idx = i; break; } }
  const n = segs.length, sweep = 360 / n;
  const theta = idx * sweep + sweep * (0.15 + 0.7 * Math.random());
  const rotation = 360 * 6 + (360 - theta);
  const canvas = $('#wheel');
  drawWheel(canvas, segs);
  play.spinning = true;
  $('#draw-bottom').innerHTML = '<p class="muted center-s">轉轉轉…</p>';
  if (navigator.vibrate) navigator.vibrate(30);
  setRotation(canvas, rotation, true);
  setTimeout(() => {
    play.spinning = false;
    play.result = segs[idx].id; play.lastSegs = segs; play.lastRotation = rotation;
    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
    render();
  }, SPIN_MS + 50);
}

async function eatHere(r) {
  if (!r) return;
  try {
    await store.addHistory({ rid: r.id, name: r.name, at: Date.now(), by: me });
    if (statusOf(r) === 'want') await store.updateRestaurant(r.id, { status: 'eaten' });
    closeSheet();
    play.view = 'types'; play.result = null; play.excluded = []; play.cut = [];
    toast(`記下來了：${r.name}，吃完再回來評價 🍽️`);
    render();
  } catch (e) { toast('失敗：' + e.message); }
}

// ───────── 轉盤繪製 ─────────
function setRotation(canvas, deg, animate) {
  canvas.style.transition = 'none';
  canvas.style.transform = 'rotate(0deg)';
  if (!animate) { canvas.style.transform = `rotate(${deg}deg)`; return; }
  void canvas.offsetWidth;
  canvas.style.transition = `transform ${SPIN_MS}ms cubic-bezier(.12,.68,.1,1)`;
  canvas.style.transform = `rotate(${deg}deg)`;
}
function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
function drawWheel(c, segs) {
  const size = Math.min(300, window.innerWidth - 56);
  const dpr = window.devicePixelRatio || 1;
  c.width = size * dpr; c.height = size * dpr;
  c.style.width = c.style.height = size + 'px';
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const r = size / 2; ctx.translate(r, r);
  if (!segs.length) {
    ctx.beginPath(); ctx.arc(0, 0, r - 2, 0, Math.PI * 2); ctx.fillStyle = '#20242c'; ctx.fill(); return;
  }
  const sweep = Math.PI * 2 / segs.length;
  const fs = segs.length > 24 ? 10 : segs.length > 14 ? 12 : 14;
  segs.forEach((sg, i) => {
    const a = -Math.PI / 2 + i * sweep;
    let color = COLORS[i % COLORS.length];
    if (i === segs.length - 1 && i > 0 && i % COLORS.length === 0) color = COLORS[2];
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r - 2, a, a + sweep); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#181b21'; ctx.lineWidth = 2; ctx.stroke();
    ctx.save(); ctx.rotate(a + sweep / 2);
    ctx.font = `600 ${fs}px system-ui, "Noto Sans TC", sans-serif`;
    ctx.fillStyle = '#1f2328'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(fitText(ctx, sg.name, r - 44), r - 12, 0);
    ctx.restore();
  });
  ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2);
  ctx.fillStyle = '#181b21'; ctx.fill(); ctx.strokeStyle = '#2c313a'; ctx.lineWidth = 2; ctx.stroke();
}

// ───────── 範圍設定 ─────────
function openRangeSheet() {
  const opts = [{ id: 'gps', name: '目前位置' + (gpsErr ? `（${gpsErr}）` : '') }, ...places()];
  openSheet(`<h3>範圍</h3>
    <div class="field"><span>以哪裡為中心</span>
      <div class="radio-list" id="r-center">${opts.map(p => `<button class="${settings.centerId === p.id ? 'on' : ''}" data-id="${p.id}">${p.id === 'gps' ? '📍' : '⭐'} ${esc(p.name)}</button>`).join('')}</div>
      <small class="muted">要新增地點（學校、家…）：到「地圖」把地圖移到那裡，按「存成地點」</small></div>
    <div class="field"><span>半徑：<b id="r-val">${fmtDist(settings.radius)}</b></span>
      <input type="range" id="r-rad" min="300" max="5000" step="100" value="${settings.radius}"></div>
    <label class="toggle"><input type="checkbox" id="r-no" ${settings.noRange ? 'checked' : ''}> 不限範圍</label>
    <div class="actions"><button class="btn ghost" id="r-gps">重新定位</button><button class="btn primary" id="r-ok">完成</button></div>`);
  let cid = settings.centerId;
  $('#r-center').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    cid = b.dataset.id; [...$('#r-center').children].forEach(x => x.classList.toggle('on', x === b));
  };
  $('#r-rad').oninput = e => { $('#r-val').textContent = fmtDist(+e.target.value); };
  $('#r-gps').onclick = () => locate(true);
  $('#r-ok').onclick = () => {
    settings.centerId = cid; settings.radius = +$('#r-rad').value; settings.noRange = $('#r-no').checked;
    saveSettings(); closeSheet(); render();
  };
}

// ───────── 底部面板 ─────────
function openSheet(html) {
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="sheet-card">${html}</div>`;
  sheet.classList.remove('hidden');
  sheet.onclick = e => { if (e.target === sheet) closeSheet(); };
}
function closeSheet() { const s = $('#sheet'); s.classList.add('hidden'); s.innerHTML = ''; }

function hoursTable(r) {
  if (!Array.isArray(r.hours)) return '<p class="muted small">營業時間未知</p>';
  const today = new Date().getDay();
  return `<table class="hours">${DAY_ORDER.map(d => `<tr class="${d === today ? 'today' : ''}"><td>週${DAYS[d]}</td><td>${esc(r.hours[d] || '休')}</td></tr>`).join('')}</table>`;
}

function openShopSheet(r) {
  if (!r) return;
  openSheet(`<h3>${esc(r.name)}</h3>
    <div class="muted small">${badges(r)} ${esc([typeOf(r), metaParts(r)].join(' · '))}</div>
    ${r.address ? `<p class="small">${esc(r.address)}</p>` : ''}
    ${hoursTable(r)}
    <div class="actions three"><button class="btn" id="s-edit">編輯</button>
      <a class="btn" href="${esc(navUrl(r))}" target="_blank" rel="noopener">導航</a>
      <button class="btn primary" id="s-eat">就吃這家！</button></div>`);
  $('#s-edit').onclick = () => openEditor(r);
  $('#s-eat').onclick = () => eatHere(r);
}

// ───────── 吃完問評價 ─────────
let askedThisLoad = false;
function maybeAskRating() {
  if (askedThisLoad || !loaded.rest || !loaded.hist) return;
  askedThisLoad = true;
  const asked = JSON.parse(localStorage.getItem(LS.asked) || '[]');
  const now = Date.now();
  const h = history.find(h => now - h.at > 30 * 60e3 && now - h.at < 3 * 864e5);
  if (!h || asked.includes(h.id)) return;
  const r = byId(h.rid);
  if (!r || r.rating) return;
  const mark = () => localStorage.setItem(LS.asked, JSON.stringify([...asked, h.id].slice(-50)));
  openSheet(`<div class="ask"><div class="muted">上次吃的</div><h3>${esc(r.name)}</h3><p>好吃嗎？</p>
    <div class="actions"><button class="btn big-emoji" data-v="up">👍</button><button class="btn big-emoji" data-v="down">👎</button></div>
    <p class="muted small">👎 的店會進黑名單，之後不會再被選到（可以從黑名單救回來）</p>
    <button class="btn ghost block" id="ask-later">先不評</button></div>`);
  $('.ask .actions').onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    await rate(r, b.dataset.v); mark(); closeSheet();
  };
  $('#ask-later').onclick = () => { mark(); closeSheet(); };
}
async function rate(r, v) {
  await store.updateRestaurant(r.id, { rating: v, ratedBy: me, status: 'eaten' });
  toast(v === 'down' ? `「${r.name}」進黑名單了` : v === 'up' ? '👍 記下來了' : '已清除評價');
}

// ───────── 清單 ─────────
function renderList() {
  const groups = {
    want: restaurants.filter(r => statusOf(r) === 'want' && r.rating !== 'down'),
    eaten: restaurants.filter(r => statusOf(r) === 'eaten' && r.rating !== 'down'),
    black: restaurants.filter(r => r.rating === 'down')
  };
  const list = groups[listSeg];
  const empty = { want: '還沒有想吃的店，按「＋ 新增」或到地圖找附近的店', eaten: '還沒有吃過的店', black: '黑名單是空的 🎉' }[listSeg];
  $('#main').innerHTML = `
  <div class="list-head"><h2>餐廳清單</h2><button class="btn primary sm" id="add">＋ 新增</button></div>
  <div class="seg tabs" id="list-seg">
    <button data-v="want" class="${listSeg === 'want' ? 'on' : ''}">想吃 ${groups.want.length}</button>
    <button data-v="eaten" class="${listSeg === 'eaten' ? 'on' : ''}">吃過 ${groups.eaten.length}</button>
    <button data-v="black" class="${listSeg === 'black' ? 'on' : ''}">黑名單 ${groups.black.length}</button></div>
  ${list.length ? '' : `<div class="empty">${empty}</div>`}
  <ul class="rest-list">${list.map(r => `<li data-id="${r.id}"><div class="grow">
      <div class="nm">${esc(r.name)} ${r.rating === 'up' ? '<span class="bd up">👍</span>' : ''}</div>
      <div class="meta">${esc([typeOf(r), metaParts(r)].join(' · '))}</div></div>
      ${listSeg === 'black' ? `<button class="btn sm" data-restore="${r.id}">救回</button>` : '<span class="chev">›</span>'}</li>`).join('')}</ul>`;
  $('#add').onclick = () => openAdd();
  $('#list-seg').onclick = e => { const b = e.target.closest('button'); if (b) { listSeg = b.dataset.v; render(); } };
  $('.rest-list').onclick = async e => {
    const rb = e.target.closest('[data-restore]');
    if (rb) { const r = byId(rb.dataset.restore); await store.updateRestaurant(r.id, { rating: null }); toast(`「${r.name}」救回來了`); return; }
    const li = e.target.closest('li'); if (li) openEditor(byId(li.dataset.id));
  };
}

// 新增：先搜尋 Google，再帶進表單
function openAdd(prefill) {
  if (prefill) return openEditor(null, prefill);
  if (!hasGoogle) return openEditor(null, null, '還沒設定 Google API key，先手動輸入。設定方式見 README。');
  openSheet(`<h3>新增餐廳</h3>
    <div class="search-row"><input id="g-q" placeholder="輸入店名，例如 巷口牛肉麵" enterkeyhint="search"><button class="btn primary" id="g-go">搜尋</button></div>
    <div id="g-res" class="g-res"><p class="muted small">會自動抓營業時間、價位、地址和位置，找不到再手動輸入</p></div>
    <button class="btn ghost block" id="g-manual">手動輸入</button>`);
  const go = async () => {
    const q = $('#g-q').value.trim(); if (!q) return;
    $('#g-res').innerHTML = '<p class="muted small">搜尋中…</p>';
    try {
      const res = await searchText(q, center() || gps);
      $('#g-res').innerHTML = res.length ? res.map((p, i) => {
        const dup = restaurants.find(r => r.placeId && r.placeId === p.placeId);
        return `<button class="g-item" data-i="${i}"><b>${esc(p.name)}</b>${dup ? ' <span class="bd">已在清單</span>' : ''}<small>${esc(p.address)}</small>
          <small>${esc([p.gType, p.price ? priceLabel(p.price) : '', statusLabel(openStatus(p.hours))].filter(Boolean).join(' · '))}</small></button>`;
      }).join('') : '<p class="muted small">找不到，換個關鍵字或手動輸入</p>';
      $('#g-res').onclick = e => { const b = e.target.closest('.g-item'); if (b) openEditor(null, res[+b.dataset.i]); };
    } catch (e) { $('#g-res').innerHTML = `<p class="warn small">搜尋失敗：${esc(e.message)}</p>`; }
  };
  $('#g-go').onclick = go;
  $('#g-q').onkeydown = e => { if (e.key === 'Enter') go(); };
  $('#g-manual').onclick = () => openEditor(null, null);
  setTimeout(() => $('#g-q')?.focus(), 50);
}

function guessType(gType, name) {
  const s = (gType || '') + ' ' + (name || '');
  const rules = [[/火鍋|鍋/, '火鍋'], [/拉麵|麵/, '麵'], [/早午餐|早餐/, '早午餐'], [/速食|麥當勞|肯德基|漢堡/, '速食'],
    [/日本|日式|壽司|丼/, '日式'], [/韓/, '韓式'], [/咖啡|甜點|飲料|茶|烘焙|麵包/, '甜點飲料'], [/飯|便當|自助餐/, '飯'],
    [/小吃|滷味|夜市/, '小吃'], [/泰|越|印度|義大利|美式|墨西哥|西班牙/, '異國料理']];
  for (const [re, t] of rules) if (re.test(s)) return t;
  return '';
}

function openEditor(r, pre = null, notice = '') {
  const src = r || pre || {};
  const st = {
    name: src.name || '', type: r ? (r.type || '') : guessType(pre?.gType, pre?.name),
    price: src.price ?? null, status: r ? statusOf(r) : 'want', rating: r?.rating ?? null,
    hours: Array.isArray(src.hours) ? [...src.hours] : null,
    address: src.address || '', lat: src.lat ?? null, lng: src.lng ?? null,
    placeId: src.placeId || '', mapsUrl: src.mapsUrl || ''
  };
  const hoursInputs = () => DAY_ORDER.map(d => `<label class="hrow"><span>週${DAYS[d]}</span>
    <input data-d="${d}" value="${esc(st.hours ? (st.hours[d] || '休') : '')}" placeholder="11:00-14:00, 17:00-21:00 或 休"></label>`).join('');
  openSheet(`<h3>${r ? '編輯餐廳' : '新增餐廳'}</h3>
    ${notice ? `<p class="note">${esc(notice)}</p>` : ''}
    ${pre && !r ? '<p class="ok small">✓ 已從 Google 帶入，可以再修改</p>' : ''}
    <label class="field"><span>店名</span><input id="f-name" value="${esc(st.name)}"></label>
    <div class="field"><span>清單</span><div class="seg" id="f-status">
      <button data-v="want" class="${st.status === 'want' ? 'on' : ''}">想吃</button><button data-v="eaten" class="${st.status === 'eaten' ? 'on' : ''}">吃過</button></div></div>
    <div class="field" id="f-rate-wrap"><span>評價</span><div class="seg" id="f-rate">
      <button data-v="up" class="${st.rating === 'up' ? 'on' : ''}">👍 好吃</button><button data-v="" class="${!st.rating ? 'on' : ''}">還沒評</button><button data-v="down" class="${st.rating === 'down' ? 'on' : ''}">👎 黑名單</button></div></div>
    <div class="field"><span>類型</span>
      <div class="chips" id="f-type">${allTypes().map(t => `<button class="chip ${t === st.type ? 'on' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <input id="f-newtype" placeholder="或輸入新類型"></div>
    <div class="field"><span>價位</span><div class="seg" id="f-price">
      ${PRICES.map(p => `<button data-v="${p.v}" class="${p.v === st.price ? 'on' : ''}">${p.l}<small>${p.h}</small></button>`).join('')}
      <button data-v="" class="${!st.price ? 'on' : ''}">不知道</button></div></div>
    <div class="field"><span>營業時間 <label class="toggle inline"><input type="checkbox" id="f-hknown" ${st.hours ? '' : 'checked'}> 不知道</label></span>
      <div id="f-hours" class="${st.hours ? '' : 'hidden'}">${hoursInputs()}
        <button class="btn ghost sm" id="f-copy">把週一套用到每天</button></div></div>
    <label class="field"><span>地址</span><input id="f-addr" value="${esc(st.address)}"></label>
    <div class="field"><span>位置</span><div class="loc-row"><span id="f-loc" class="muted small"></span>
      <button class="btn ghost sm" id="f-here">用目前位置</button><button class="btn ghost sm" id="f-noloc">清除</button></div></div>
    ${r?.placeId && hasGoogle ? '<button class="btn ghost block" id="f-refresh">從 Google 重新抓營業時間和價位</button>' : ''}
    <div class="actions">${r ? '<button class="btn danger" id="f-del">刪除</button>' : ''}
      <button class="btn ghost" id="f-cancel">取消</button><button class="btn primary" id="f-save">儲存</button></div>`);

  const showLoc = () => { $('#f-loc').textContent = st.lat != null ? `已有位置（${st.lat.toFixed(4)}, ${st.lng.toFixed(4)}）` : '沒有位置（地圖不會顯示、範圍不會過濾它）'; };
  const showRate = () => $('#f-rate-wrap').classList.toggle('hidden', st.status !== 'eaten');
  showLoc(); showRate();
  const segPick = (id, key, conv = v => v) => $(id).onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    st[key] = conv(b.dataset.v); [...$(id).children].forEach(x => x.classList.toggle('on', x === b));
    if (key === 'status') showRate();
  };
  segPick('#f-status', 'status');
  segPick('#f-rate', 'rating', v => v || null);
  segPick('#f-price', 'price', v => v ? Number(v) : null);
  $('#f-type').onclick = e => {
    const b = e.target.closest('.chip'); if (!b) return;
    st.type = st.type === b.dataset.v ? '' : b.dataset.v; $('#f-newtype').value = '';
    [...$('#f-type').children].forEach(x => x.classList.toggle('on', x.dataset.v === st.type));
  };
  $('#f-hknown').onchange = e => $('#f-hours').classList.toggle('hidden', e.target.checked);
  $('#f-copy').onclick = e => {
    e.preventDefault();
    const mon = $('#f-hours input[data-d="1"]').value;
    $('#f-hours').querySelectorAll('input').forEach(i => i.value = mon);
  };
  $('#f-here').onclick = () => {
    if (!navigator.geolocation) return toast('不支援定位');
    navigator.geolocation.getCurrentPosition(p => { st.lat = p.coords.latitude; st.lng = p.coords.longitude; showLoc(); },
      () => toast('定位失敗'), { enableHighAccuracy: true, timeout: 10000 });
  };
  $('#f-noloc').onclick = () => { st.lat = st.lng = null; showLoc(); };
  const rf = $('#f-refresh');
  if (rf) rf.onclick = async () => {
    rf.textContent = '抓取中…';
    try {
      const p = await fetchById(r.placeId);
      if (p.hours) { $('#f-hknown').checked = false; $('#f-hours').classList.remove('hidden');
        $('#f-hours').querySelectorAll('input').forEach(i => i.value = p.hours[+i.dataset.d]); }
      if (p.price) { st.price = p.price; [...$('#f-price').children].forEach(x => x.classList.toggle('on', Number(x.dataset.v) === p.price)); }
      if (p.lat != null) { st.lat = p.lat; st.lng = p.lng; showLoc(); }
      rf.textContent = '✓ 已更新（記得按儲存）';
    } catch (e) { rf.textContent = '抓取失敗：' + e.message; }
  };
  $('#f-cancel').onclick = () => { closeSheet(); render(); };
  if (r) $('#f-del').onclick = async () => {
    if (!confirm(`確定刪除「${r.name}」？`)) return;
    await store.deleteRestaurant(r.id); closeSheet(); toast('已刪除');
  };
  $('#f-save').onclick = async () => {
    const name = $('#f-name').value.trim();
    if (!name) return toast('請輸入店名');
    let hours = null;
    if (!$('#f-hknown').checked) {
      try {
        hours = Array(7).fill('休');
        $('#f-hours').querySelectorAll('input').forEach(i => { hours[+i.dataset.d] = normalizeDay(i.value); });
      } catch (e) { return toast('營業時間格式錯誤：' + e.message); }
    }
    const newType = $('#f-newtype').value.trim();
    const data = {
      name, type: newType || st.type || '', price: st.price, status: st.status,
      rating: st.status === 'eaten' ? st.rating : (st.rating === 'down' ? 'down' : null),
      hours, address: $('#f-addr').value.trim(), lat: st.lat, lng: st.lng,
      placeId: st.placeId, mapsUrl: st.mapsUrl
    };
    if (data.rating !== (r?.rating ?? null)) data.ratedBy = me;
    try {
      if (r) await store.updateRestaurant(r.id, data);
      else await store.addRestaurant({ ...data, createdAt: Date.now(), addedBy: me });
      if (newType && !(room.types || []).includes(newType)) {
        await store.transactRoom(d => ({ types: [...new Set([...(d.types || DEFAULT_TYPES), newType])] }));
      }
      closeSheet(); toast(r ? '已更新' : `已加入「${name}」`); render();
    } catch (e) { toast('儲存失敗：' + e.message); }
  };
}

// ───────── 地圖 ─────────
const mapState = { map: null, layer: null, gLayer: null, circle: null, filter: 'all', gResults: [] };
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  if (loadLeaflet.p) return loadLeaflet.p;
  loadLeaflet.p = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet';
    css.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'; document.head.appendChild(css);
    const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
    s.onload = res; s.onerror = () => { loadLeaflet.p = null; rej(new Error('地圖載入失敗（需要網路）')); };
    document.head.appendChild(s);
  });
  return loadLeaflet.p;
}
function teardownMap() {
  if (mapState.map) { mapState.map.remove(); mapState.map = null; mapState.gResults = []; }
}
async function renderMap() {
  if (!$('#map-root')) {
    $('#main').innerHTML = `<div id="map-root">
      <div class="chips map-filter" id="m-filter"></div>
      <div id="map"></div>
      <div class="map-actions">
        <button class="btn sm" id="m-center">📍 回中心</button>
        ${hasGoogle ? '<button class="btn sm primary" id="m-search">🔍 搜尋這一帶的餐廳</button>' : ''}
        <button class="btn sm" id="m-save">⭐ 存成地點</button></div>
      <div class="legend"><span><i style="background:#22a06b"></i>吃過👍</span><span><i style="background:#7c828c"></i>吃過</span><span><i style="background:#ff6b35"></i>想吃</span>${hasGoogle ? '<span><i style="background:#2f7de1"></i>搜尋結果</span>' : ''}</div></div>`;
    try { await loadLeaflet(); } catch (e) { $('#map').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    if (!$('#map-root') || mapState.map) return;
    const c = center() || gps || restaurants.find(hasLoc) || { lat: 25.0330, lng: 121.5654 };
    const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([c.lat, c.lng], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    mapState.map = map;
    mapState.layer = L.layerGroup().addTo(map);
    mapState.gLayer = L.layerGroup().addTo(map);
    $('#m-center').onclick = () => { const cc = center() || gps; if (cc) map.setView([cc.lat, cc.lng], 15); else { locate(true); toast('定位中…'); } };
    $('#m-save').onclick = saveMapPlace;
    map.on('contextmenu', e => saveMapPlace(e.latlng));
    const ms = $('#m-search'); if (ms) ms.onclick = searchHere;
    $('#m-filter').onclick = e => { const b = e.target.closest('.chip'); if (b) { mapState.filter = b.dataset.v; updateMap(); } };
  }
  updateMap();
}
function pinIcon(color) {
  return L.divIcon({ className: '', html: `<div class="pin" style="background:${color}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
}
function updateMap() {
  const m = mapState.map; if (!m) return;
  const f = mapState.filter;
  $('#m-filter').innerHTML = [['all', '全部'], ['eaten', '只看吃過'], ['want', '只看想吃']]
    .map(([v, l]) => `<button class="chip ${f === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('');
  mapState.layer.clearLayers();
  const c = center();
  if (c && !settings.noRange) L.circle([c.lat, c.lng], { radius: settings.radius, color: '#ff6b35', weight: 1.5, fillOpacity: 0.05 }).addTo(mapState.layer);
  if (gps) L.circleMarker([gps.lat, gps.lng], { radius: 7, color: '#fff', weight: 3, fillColor: '#2f7de1', fillOpacity: 1 }).addTo(mapState.layer).bindTooltip('你在這裡');
  places().forEach(p => L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: '<div class="star">⭐</div>', iconSize: [22, 22], iconAnchor: [11, 11] }) })
    .addTo(mapState.layer).bindTooltip(esc(p.name)));
  restaurants.filter(hasLoc).filter(r => r.rating !== 'down').filter(r => f === 'all' || statusOf(r) === f).forEach(r => {
    const color = statusOf(r) === 'want' ? '#ff6b35' : r.rating === 'up' ? '#22a06b' : '#7c828c';
    const el = document.createElement('div');
    el.className = 'pop';
    el.innerHTML = `<b>${esc(r.name)}</b><div class="muted small">${esc(typeOf(r))} · ${esc(statusLabel(openStatus(r.hours)))}</div><button class="btn sm">詳細</button>`;
    el.querySelector('button').onclick = () => openShopSheet(r);
    L.marker([r.lat, r.lng], { icon: pinIcon(color) }).addTo(mapState.layer).bindPopup(el);
  });
}
async function searchHere() {
  const m = mapState.map; if (!m) return;
  const ctr = m.getCenter(), b = m.getBounds();
  const radius = Math.min(5000, Math.max(300, ctr.distanceTo(b.getNorthEast()) * 0.8));
  const btn = $('#m-search'); btn.textContent = '搜尋中…'; btn.disabled = true;
  try {
    const res = await searchNearby({ lat: ctr.lat, lng: ctr.lng }, radius);
    mapState.gLayer.clearLayers();
    res.filter(p => p.lat != null).forEach(p => {
      const mine = restaurants.find(r => r.placeId && r.placeId === p.placeId);
      const el = document.createElement('div'); el.className = 'pop';
      el.innerHTML = `<b>${esc(p.name)}</b><div class="muted small">${esc([p.gType, p.price ? priceLabel(p.price) : '', statusLabel(openStatus(p.hours))].filter(Boolean).join(' · '))}</div>
        ${mine ? '<div class="small">已在清單</div>' : '<button class="btn sm primary">加入想吃</button>'}`;
      const bt = el.querySelector('button'); if (bt) bt.onclick = () => { m.closePopup(); openAdd(p); };
      L.marker([p.lat, p.lng], { icon: pinIcon('#2f7de1') }).addTo(mapState.gLayer).bindPopup(el);
    });
    toast(res.length ? `找到 ${res.length} 家，點藍點可以加入想吃` : '這一帶沒找到餐廳');
  } catch (e) { toast('搜尋失敗：' + e.message); }
  btn.textContent = '🔍 搜尋這一帶的餐廳'; btn.disabled = false;
}
async function saveMapPlace(latlng) {
  const m = mapState.map; if (!m) return;
  const ll = latlng && latlng.lat != null ? latlng : m.getCenter();
  const name = prompt('幫這個地點取個名字（例如 學校、家）\n之後可以在「範圍」選它當中心');
  if (!name || !name.trim()) return;
  const p = { id: uid(), name: name.trim(), lat: ll.lat, lng: ll.lng };
  await store.transactRoom(d => ({ places: [...(d.places || []), p] }));
  toast(`已存「${p.name}」`);
}

// ───────── 紀錄 ─────────
function fmtWhen(t) {
  const d = new Date(t), now = new Date();
  const hm = fmtMin(d.getHours() * 60 + d.getMinutes());
  const day = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (day === 0) return '今天 ' + hm;
  if (day === 1) return '昨天 ' + hm;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
function renderHistory() {
  const nm = names();
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const counts = {};
  history.filter(h => h.at >= monthStart).forEach(h => counts[h.name] = (counts[h.name] || 0) + 1);
  const top3 = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
  $('#main').innerHTML = `
  <h2 class="page-h">吃飯紀錄</h2>
  ${top3.length ? `<div class="card slim col"><span class="muted">這個月最常吃</span>${top3.map(([n, c], i) => `<div class="row-between"><span>${i + 1}. ${esc(n)}</span><b>${c} 次</b></div>`).join('')}</div>` : ''}
  ${history.length ? '' : '<div class="empty">還沒有紀錄，選好店按「就吃這家」就會記在這裡</div>'}
  <ul class="hist-list">${history.map(h => {
    const r = byId(h.rid);
    const rateBtns = r && r.rating !== 'down' ? `<button class="rt ${r.rating === 'up' ? 'on' : ''}" data-rid="${r.id}" data-v="up">👍</button><button class="rt" data-rid="${r.id}" data-v="down">👎</button>` : (r?.rating === 'down' ? '<span class="small muted">黑名單</span>' : '');
    return `<li><div class="grow"><div class="nm">${esc(h.name)}</div><div class="meta">${fmtWhen(h.at)} · ${esc(nm[h.by] || '')}</div></div>
      ${rateBtns}<button class="x" data-id="${h.id}" aria-label="刪除">✕</button></li>`;
  }).join('')}</ul>`;
  $('.hist-list').onclick = async e => {
    const rt = e.target.closest('.rt');
    if (rt) { const r = byId(rt.dataset.rid); await rate(r, r.rating === rt.dataset.v ? null : rt.dataset.v); return; }
    const b = e.target.closest('.x'); if (!b) return;
    if (!confirm('刪除這筆紀錄？')) return;
    await store.deleteHistory(b.dataset.id);
  };
}

// ───────── 設定 ─────────
function renderSettings() {
  const nm = names();
  $('#main').innerHTML = `
  <h2 class="page-h">設定</h2>
  <div class="card">
    <label class="toggle row-between"><span>顯示一小時內打烊的店<br><small class="muted">關掉的話，快打烊的店不會出現在選擇和轉盤裡</small></span>
      <input type="checkbox" id="s-soon" ${settings.hideSoon ? '' : 'checked'}></label>
  </div>
  <div class="card">
    <div class="label nomt">存的地點（範圍中心用）</div>
    ${places().length ? `<ul class="plain">${places().map(p => `<li class="row-between"><span>⭐ ${esc(p.name)}</span><button class="x" data-pid="${p.id}">✕</button></li>`).join('')}</ul>`
      : '<p class="muted small">還沒有。到「地圖」移到想要的地方，按「⭐ 存成地點」</p>'}
  </div>
  <div class="card">
    <div class="field"><span>我是</span>
      <div class="seg" id="s-me"><button data-v="a" class="${me === 'a' ? 'on' : ''}">${esc(nm.a)}</button><button data-v="b" class="${me === 'b' ? 'on' : ''}">${esc(nm.b)}</button></div></div>
    <label class="field"><span>第一個人的稱呼</span><input id="s-na" value="${esc(nm.a)}"></label>
    <label class="field"><span>第二個人的稱呼</span><input id="s-nb" value="${esc(nm.b)}"></label>
    <button class="btn primary block" id="s-save">儲存稱呼</button>
  </div>
  <div class="card">
    <div class="field"><span>配對代碼</span><div class="code">${esc(code)}</div></div>
    <p class="small">同步：${isDemo ? '<span class="warn">示範模式（還沒填 Firebase）</span>' : '✓ Firebase'}　·　Google 自動抓資料：${hasGoogle ? '✓ 已設定' : '<span class="warn">未設定</span>'}</p>
    <button class="btn ghost block" id="s-leave">換一組配對代碼</button>
  </div>`;
  $('#s-soon').onchange = e => { settings.hideSoon = !e.target.checked; saveSettings(); toast('已儲存'); };
  $('.card .plain')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-pid]'); if (!b) return;
    if (!confirm('刪除這個地點？')) return;
    const id = b.dataset.pid;
    await store.transactRoom(d => ({ places: (d.places || []).filter(p => p.id !== id) }));
    if (settings.centerId === id) { settings.centerId = 'gps'; saveSettings(); }
  });
  $('#s-me').onclick = e => { const b = e.target.closest('button'); if (!b) return; me = b.dataset.v; localStorage.setItem(LS.me, me); render(); };
  $('#s-save').onclick = async () => {
    const a = $('#s-na').value.trim() || DEFAULT_NAMES.a, b = $('#s-nb').value.trim() || DEFAULT_NAMES.b;
    document.activeElement?.blur();
    await store.updateRoom({ names: { a, b } }); toast('已儲存');
  };
  $('#s-leave').onclick = () => {
    if (!confirm('換代碼後會連到另一份清單（原本的資料還在，輸入原代碼就能回來）。確定？')) return;
    localStorage.removeItem(LS.code); location.reload();
  };
}

init();
