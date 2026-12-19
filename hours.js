// 營業時間：存成長度 7 的陣列，index 0 = 星期日（和 JS getDay()、Google 一樣）
// 每天是一段文字，例如 "11:00-14:00, 17:00-21:00"、"18:00-02:00"（跨夜）、"休"
// 整個陣列是 null 代表「營業時間未知」
export const DAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 顯示順序：一 → 日

const pad = n => String(n).padStart(2, '0');
export const fmtMin = m => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

export function parseRanges(s) {
  s = String(s || '').trim();
  if (!s || /^(休|公休|休息|closed|x|-)$/i.test(s)) return [];
  return s.split(/[,，、;；\s]+/).filter(Boolean).map(part => {
    const m = part.replace(/：/g, ':')
      .match(/^(\d{1,2})(?::?(\d{2}))?[-~～–—到](\d{1,2})(?::?(\d{2}))?$/);
    if (!m) throw new Error(`看不懂「${part}」`);
    const mm1 = +(m[2] || 0), mm2 = +(m[4] || 0);
    const o = +m[1] * 60 + mm1, c = +m[3] * 60 + mm2;
    if (o > 1440 || c > 1440 || mm1 > 59 || mm2 > 59) throw new Error(`時間不對「${part}」`);
    return [o, c];
  });
}
const safe = s => { try { return parseRanges(s); } catch { return []; } };

export function normalizeDay(s) {
  const r = parseRanges(s);
  return r.length ? r.map(([o, c]) => fmtMin(o) + '-' + fmtMin(c)).join(', ') : '休';
}

// 現在的營業狀態
// → {state:'open', left(分鐘), closeAt(分), allDay} | {state:'closed', nextOpen} | {state:'unknown'}
export function openStatus(hours, now = new Date()) {
  if (!Array.isArray(hours)) return { state: 'unknown' };
  const d = now.getDay(), t = now.getHours() * 60 + now.getMinutes();
  const iv = [];
  for (let off = -1; off <= 7; off++) {
    const day = ((d + off) % 7 + 7) % 7;
    for (const [o, c] of safe(hours[day])) {
      const cc = c <= o ? c + 1440 : c; // 跨夜（或 00:00-00:00 = 24 小時）
      iv.push([off * 1440 + o, off * 1440 + cc]);
    }
  }
  iv.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const x of iv) {
    const L = merged[merged.length - 1];
    if (L && x[0] <= L[1]) L[1] = Math.max(L[1], x[1]); else merged.push([...x]);
  }
  const cur = merged.find(([s, e]) => t >= s && t < e);
  if (cur) {
    const left = cur[1] - t;
    return { state: 'open', left, closeAt: ((cur[1] % 1440) + 1440) % 1440, allDay: left > 1440 };
  }
  const next = merged.find(([s]) => s > t);
  return {
    state: 'closed',
    nextOpen: next ? { inDays: Math.floor(next[0] / 1440), at: ((next[0] % 1440) + 1440) % 1440 } : null
  };
}

export function statusLabel(st) {
  if (st.state === 'unknown') return '營業時間未知';
  if (st.state === 'open') {
    if (st.allDay) return '24 小時營業';
    return (st.left <= 60 ? '快打烊 · ' : '營業到 ') + fmtMin(st.closeAt);
  }
  const n = st.nextOpen;
  if (!n) return '已打烊';
  const when = n.inDays === 0 ? '' : n.inDays === 1 ? '明天 ' : `${n.inDays} 天後 `;
  return `已打烊 · ${when}${fmtMin(n.at)} 開`;
}

// Google 的 regularOpeningHours → 我們的格式
export function hoursFromGoogle(oh) {
  const periods = oh && oh.periods;
  if (!periods || !periods.length) return null;
  const days = Array.from({ length: 7 }, () => []);
  for (const p of periods) {
    const o = p.open;
    if (!o) continue;
    if (!p.close) return Array(7).fill('00:00-24:00'); // Google 用「只有 open 沒有 close」表示 24 小時
    const c = p.close;
    const om = (o.hour || 0) * 60 + (o.minute || 0);
    let cm = (c.hour || 0) * 60 + (c.minute || 0);
    if (c.day !== o.day && cm === 0) cm = 1440;
    days[o.day].push(fmtMin(om) + '-' + fmtMin(cm));
  }
  return days.map(a => a.length ? a.join(', ') : '休');
}
