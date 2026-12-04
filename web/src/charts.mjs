// 7-day CoinGecko price charts for markets that name a coin. No API key.
// Failed fetches degrade quietly: the chart slot stays hidden. Never use Helius.

export const CHART_TTL_MS = 10 * 60 * 1000;
export const FETCH_TIMEOUT_MS = 8000;
export const MAX_CHART_POINTS = 400;
const LS_KEY = "hunch-charts-v1";

// Known coins only, so a question can never drive a request for an unknown id.
// Names are the full word only (not short English words such as link, dot, ada).
export const COINS = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin", names: ["Bitcoin"] },
  { id: "ethereum", symbol: "ETH", name: "Ethereum", names: ["Ethereum"] },
  { id: "solana", symbol: "SOL", name: "Solana", names: ["Solana"] },
  { id: "ripple", symbol: "XRP", name: "XRP", names: ["Ripple"], commonName: true },
  { id: "dogecoin", symbol: "DOGE", name: "Dogecoin", names: ["Dogecoin"] },
  { id: "cardano", symbol: "ADA", name: "Cardano", names: ["Cardano"] },
  { id: "avalanche-2", symbol: "AVAX", name: "Avalanche", names: ["Avalanche"], commonName: true },
  { id: "chainlink", symbol: "LINK", name: "Chainlink", names: ["Chainlink"] },
  { id: "litecoin", symbol: "LTC", name: "Litecoin", names: ["Litecoin"] },
  { id: "polkadot", symbol: "DOT", name: "Polkadot", names: ["Polkadot"] },
];
const COIN_BY_ID = new Map(COINS.map((c) => [c.id, c]));

export function coinById(id) {
  return COIN_BY_ID.get(id) || null;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pushAll(found, coin, re, text) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    found.push({ id: coin.id, index: m.index });
    if (!re.global) break;
  }
}

// A coin matches only if (a) its full name appears as a whole word, or (b) its
// ticker appears in UPPERCASE as a whole word or as $TICKER, and the question
// also has a dollar amount or the word "price". Never match lowercase tickers.
// Names that are also common words need the capitalised form plus a $ amount.
// Two different coins → no chart.
function hasDollarAmount(text) {
  return /\$\s*\d/.test(text);
}

function hasPriceWord(text) {
  return /\bprice\b/i.test(text);
}

export function collectMentions(question) {
  const text = String(question || "");
  if (!text) return [];
  const found = [];
  const tickerOk = hasDollarAmount(text) || hasPriceWord(text);
  for (const coin of COINS) {
    for (const name of coin.names) {
      if (coin.commonName) {
        if (!hasDollarAmount(text)) continue;
        pushAll(found, coin, new RegExp(`\\b${escapeRe(name)}\\b`), text);
      } else {
        pushAll(found, coin, new RegExp(`\\b${escapeRe(name)}\\b`, "ig"), text);
      }
    }
    if (!tickerOk) continue;
    const sym = escapeRe(coin.symbol);
    pushAll(found, coin, new RegExp(`\\$${sym}\\b`), text);
    pushAll(found, coin, new RegExp(`\\b${sym}\\b`), text);
  }
  return found;
}

export function detectCoin(question) {
  const ids = [...new Set(collectMentions(question).map((m) => m.id))];
  if (ids.length !== 1) return null;
  return coinById(ids[0]);
}

export function downsamplePoints(points, maxPoints = MAX_CHART_POINTS) {
  if (!points || points.length <= maxPoints) return points ? points.slice() : [];
  const out = [];
  const last = points.length - 1;
  const used = new Set();
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * last) / (maxPoints - 1));
    if (used.has(idx)) continue;
    used.add(idx);
    out.push(points[idx]);
  }
  if (out[out.length - 1] !== points[last]) out.push(points[last]);
  return out;
}

export function minMax(values) {
  if (!values || !values.length) return { min: 0, max: 0 };
  let min = values[0], max = values[0];
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

export function parseChart(json) {
  const rows = json && Array.isArray(json.prices) ? json.prices : [];
  const points = [];
  // Walk the array with a loop (no spread) and keep a capped, evenly spaced set.
  const limit = rows.length;
  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length < 2) continue;
    const t = Number(row[0]), p = Number(row[1]);
    if (!Number.isFinite(t) || !Number.isFinite(p) || p < 0) continue;
    points.push({ t, p });
  }
  if (points.length < 2) return null;
  const kept = downsamplePoints(points, MAX_CHART_POINTS);
  const values = kept.map((x) => x.p);
  const first = values[0], last = values[values.length - 1];
  const changePct = first === 0 ? 0 : ((last - first) / first) * 100;
  return { points: kept, values, first, last, changePct };
}

export function sparklinePath(values, w = 240, h = 64, pad = 3) {
  if (!values || values.length < 2) return "";
  const series = values.length > MAX_CHART_POINTS ? downsamplePoints(values, MAX_CHART_POINTS) : values;
  const { min, max } = minMax(series);
  const span = max - min || 1;
  const innerW = w - pad * 2, innerH = h - pad * 2;
  return series.map((v, i) => {
    const x = pad + (i / (series.length - 1)) * innerW;
    const y = pad + innerH - ((v - min) / span) * innerH;
    return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}

export function formatUsd(n) {
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 6;
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function formatChange(changePct) {
  if (!Number.isFinite(changePct)) return "";
  const abs = Math.abs(changePct).toFixed(1) + "%";
  if (Math.abs(changePct) < 0.05) return `unchanged over 7 days`;
  if (changePct > 0) return `up ${abs} over 7 days`;
  return `down ${abs} over 7 days`;
}

export function readout(coin, data) {
  if (!coin || !data) return "";
  return `${coin.symbol} ${formatUsd(data.last)} · ${formatChange(data.changePct)}`;
}

export function chartLabel(coin, data) {
  if (!coin || !data) return "";
  return `${coin.name} 7-day price chart, ${formatUsd(data.last)}, ${formatChange(data.changePct)}`;
}

export function chartHtml(coin, data, size) {
  if (!coin || !data) return "";
  const w = size === "lg" ? 320 : 240;
  const h = size === "lg" ? 112 : 48;
  const d = sparklinePath(data.values, w, h);
  if (!d) return "";
  const label = chartLabel(coin, data);
  const text = readout(coin, data);
  const sw = size === "lg" ? "2.5" : "2";
  return `<figure class="chart-block ${size === "lg" ? "lg" : "sm"}">
    <figcaption class="chart-readout">${escapeText(text)}</figcaption>
    <svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escapeAttr(label)}" preserveAspectRatio="none">
      <path d="${d}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </figure>`;
}

function escapeText(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(s) { return escapeText(s); }

function chartUrl(id) {
  return `https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=usd&days=7`;
}

function memoryCache() {
  const map = new Map();
  return {
    get(id) { return map.get(id) || null; },
    set(id, entry) { map.set(id, entry); },
  };
}

function storageCache(storage) {
  const mem = memoryCache();
  const readAll = () => {
    try {
      const raw = storage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };
  const writeAll = (all) => {
    try { storage.setItem(LS_KEY, JSON.stringify(all)); } catch { /* quota / private mode */ }
  };
  const all = readAll();
  for (const [id, entry] of Object.entries(all)) {
    if (entry && entry.at && entry.data) mem.set(id, entry);
  }
  return {
    get(id) { return mem.get(id); },
    set(id, entry) {
      mem.set(id, entry);
      const next = readAll();
      next[id] = entry;
      writeAll(next);
    },
  };
}

const defaultCache = typeof localStorage !== "undefined" ? storageCache(localStorage) : memoryCache();
const inflight = new Map();

export function makeCache(storage) {
  return storage ? storageCache(storage) : memoryCache();
}

export async function getChart(id, opts = {}) {
  const coin = coinById(id);
  if (!coin) return null;
  const now = opts.now || Date.now();
  const cache = opts.cache || defaultCache;
  const fetchFn = opts.fetch || globalThis.fetch;
  const ttl = opts.ttl ?? CHART_TTL_MS;
  const timeoutMs = opts.timeout ?? FETCH_TIMEOUT_MS;
  const hit = cache.get(id);
  if (hit && now - hit.at < ttl) return hit.data;
  const key = id;
  if (inflight.has(key) && !opts.fetch) return inflight.get(key);
  const job = (async () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      if (typeof fetchFn !== "function") return hit ? hit.data : null;
      const res = await fetchFn(chartUrl(id), { signal: ac.signal });
      if (!res || !res.ok) return hit ? hit.data : null;
      const json = await res.json();
      const data = parseChart(json);
      if (!data) return hit ? hit.data : null;
      cache.set(id, { at: now, data });
      return data;
    } catch {
      return hit ? hit.data : null;
    } finally {
      clearTimeout(timer);
      inflight.delete(key);
    }
  })();
  if (!opts.fetch) inflight.set(key, job);
  return job;
}
