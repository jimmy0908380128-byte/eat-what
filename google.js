// Google Places：搜尋店家、附近餐廳，抓營業時間 / 價位 / 座標
import { googleMapsApiKey } from './config.js';
import { hoursFromGoogle } from './hours.js';

export const hasGoogle = !!googleMapsApiKey;
const FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'regularOpeningHours',
  'priceLevel', 'primaryTypeDisplayName', 'googleMapsURI'];

let libP = null;
function loadPlaces() {
  if (!hasGoogle) return Promise.reject(new Error('還沒設定 Google API key'));
  if (libP) return libP;
  libP = new Promise((res, rej) => {
    if (window.google?.maps?.importLibrary) return res();
    window.__gmReady = () => res();
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(googleMapsApiKey) +
      '&v=weekly&loading=async&language=zh-TW&region=TW&callback=__gmReady';
    s.onerror = () => rej(new Error('載入 Google Maps 失敗（網路或 API key 有問題）'));
    document.head.appendChild(s);
  }).then(() => google.maps.importLibrary('places'));
  libP.catch(() => { libP = null; });
  return libP;
}

const num = v => (typeof v === 'function' ? v() : v);
function priceFromGoogle(v) {
  if (v == null || v === '') return null;
  const k = String(v).toUpperCase().replace(/[\s-]+/g, '_');
  return { FREE: 1, INEXPENSIVE: 1, MODERATE: 2, EXPENSIVE: 3, VERY_EXPENSIVE: 3 }[k] ?? null;
}
function toPlain(p) {
  const loc = p.location;
  return {
    placeId: p.id || '',
    name: p.displayName || '',
    address: p.formattedAddress || '',
    lat: loc ? num(loc.lat) : null,
    lng: loc ? num(loc.lng) : null,
    hours: hoursFromGoogle(p.regularOpeningHours),
    price: priceFromGoogle(p.priceLevel),
    gType: p.primaryTypeDisplayName || '',
    mapsUrl: p.googleMapsURI || ''
  };
}

export async function searchText(query, center) {
  const { Place } = await loadPlaces();
  const req = { textQuery: query, fields: FIELDS, language: 'zh-TW', region: 'tw', maxResultCount: 8 };
  if (center) req.locationBias = { center: { lat: center.lat, lng: center.lng }, radius: 5000 };
  const { places } = await Place.searchByText(req);
  return (places || []).map(toPlain);
}

export async function searchNearby(center, radius) {
  const { Place } = await loadPlaces();
  const { places } = await Place.searchNearby({
    fields: FIELDS,
    locationRestriction: { center: { lat: center.lat, lng: center.lng }, radius: Math.min(Math.max(radius, 100), 5000) },
    includedTypes: ['restaurant', 'cafe', 'bakery', 'meal_takeaway'],
    maxResultCount: 20, language: 'zh-TW', region: 'tw'
  });
  return (places || []).map(toPlain);
}

export async function fetchById(placeId) {
  const { Place } = await loadPlaces();
  const p = new Place({ id: placeId, requestedLanguage: 'zh-TW' });
  await p.fetchFields({ fields: FIELDS });
  return toPlain(p);
}

// 用 Google Maps 導航
export function navUrl(r) {
  if (r.lat != null && r.lng != null) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + r.lat + ',' + r.lng +
      (r.placeId ? '&destination_place_id=' + encodeURIComponent(r.placeId) : '');
  }
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(r.name + ' ' + (r.address || ''));
}
