// 7-day CoinGecko price charts for markets that name a coin. No API key.
// Failed fetches degrade quietly: the chart slot stays hidden. Never use Helius.

export const CHART_TTL_MS = 10 * 60 * 1000;
const LS_KEY = "hunch-charts-v1";

// Known coins only, so a question can never drive a request for an unknown id.
export const COINS = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin", re: /\b(btc|bitcoin)\b/i },
  { id: "ethereum", symbol: "ETH", name: "Ethereum", re: /\b(eth|ethereum)\b/i },
  { id: "solana", symbol: "SOL", name: "Solana", re: /\b(sol|solana)\b/i },
  { id: "ripple", symbol: "XRP", name: "XRP", re: /\b(xrp|ripple)\b/i },
  { id: "dogecoin", symbol: "DOGE", name: "Dogecoin", re: /\b(doge|dogecoin)\b/i },
  { id: "cardano", symbol: "ADA", name: "Cardano", re: /\b(ada|cardano)\b/i },
  { id: "avalanche-2", symbol: "AVAX", name: "Avalanche", re: /\b(avax|avalanche)\b/i },
  { id: "chainlink", symbol: "LINK", name: "Chainlink", re: /\b(chainlink|link)\b/i },
  { id: "litecoin", symbol: "LTC", name: "Litecoin", re: /\b(ltc|litecoin)\b/i },
  { id: "polkadot", symbol: "DOT", name: "Polkadot", re: /\b(polkadot|dot)\b/i },
];
const COIN_BY_ID = new Map(COINS.map((c) => [c.id, c]));

export function coinById(id) {
  return COIN_BY_ID.get(id) || null;
}

export function detectCoin(question) {
  const text = String(question || "");
  for (const c of COINS) {
    if (c.re.test(text)) return c;
  }
  return null;
}

export function parseChart(json) {
  const rows = json && Array.isArray(json.prices) ? json.prices : [];
  const points = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const t = Number(row[0]), p = Number(row[1]);
    if (!Number.isFinite(t) || !Number.isFinite(p) || p < 0) continue;
    points.push({ t, p });
  }
  if (points.length < 2) return null;
  const first = points[0].p, last = points[points.length - 1].p;
  const changePct = first === 0 ? 0 : ((last - first) / first) * 100;
  return { points, values: points.map((x) => x.p), first, last, changePct };
}

export function sparklinePath(values, w = 240, h = 64, pad = 3) {
  if (!values || values.length < 2) return "";
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const innerW = w - pad * 2, innerH = h - pad * 2;
  return values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * innerW;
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
  // Hydrate memory from storage once.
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
  const hit = cache.get(id);
  if (hit && now - hit.at < ttl) return hit.data;
  const key = id;
  if (inflight.has(key) && !opts.fetch) return inflight.get(key);
  const job = (async () => {
    try {
      if (typeof fetchFn !== "function") return hit ? hit.data : null;
      const res = await fetchFn(chartUrl(id));
      if (!res || !res.ok) return hit ? hit.data : null;
      const json = await res.json();
      const data = parseChart(json);
      if (!data) return hit ? hit.data : null;
      cache.set(id, { at: now, data });
      return data;
    } catch {
      return hit ? hit.data : null;
    } finally {
      inflight.delete(key);
    }
  })();
  if (!opts.fetch) inflight.set(key, job);
  return job;
}
