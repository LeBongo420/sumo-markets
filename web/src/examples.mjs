// EXAMPLE market questions for the demo. Nothing here is a news feed and none of it is live data.
// They are plausible YES/NO questions about world events, the US, and crypto/markets that are in the
// headlines, to prefill the Create tab so real devnet markets can be made from them.
//
// Each one stores its category as a leading tag in the on-chain question, e.g. "[US] Will ...", and
// the page shows that tag as a labelled chip. Price levels and dates are ILLUSTRATIVE: check today's
// facts and adjust them before creating a market. No question is about a private individual.
export const CATEGORIES = ["World", "US", "Crypto", "Markets", "Other"];

// closeAt: when staking should close (UTC). resolveHours: how long the resolver has after close.
// source: where the resolver should check the answer (shown in the Create tab, not stored on-chain).
export const EXAMPLES = [
  // ---- World ----
  { cat: "World", q: "Will 2026 be confirmed as one of the three warmest years on record?",
    closeAt: "2026-12-31T23:00:00Z", resolveHours: 720, source: "Copernicus / WMO annual climate report (published in January)" },
  { cat: "World", q: "Will the UN Security Council adopt a new Middle East resolution before 31 Dec 2026?",
    closeAt: "2026-12-30T23:00:00Z", resolveHours: 168, source: "UN Security Council resolutions list (un.org)" },
  { cat: "World", q: "Will the WHO declare a new global health emergency (PHEIC) before 31 Dec 2026?",
    closeAt: "2026-12-30T23:00:00Z", resolveHours: 168, source: "WHO emergency declarations (who.int)" },
  // ---- US politics and economy ----
  { cat: "US", q: "Will the US Federal Reserve cut interest rates at its 8-9 Dec 2026 meeting?",
    closeAt: "2026-12-08T14:00:00Z", resolveHours: 72, source: "Federal Reserve FOMC statement (federalreserve.gov)" },
  { cat: "US", q: "Will US annual CPI inflation for November 2026 be reported at or below 3.0%?",
    closeAt: "2026-12-09T12:00:00Z", resolveHours: 168, source: "US Bureau of Labor Statistics CPI release (bls.gov); check the release date first" },
  { cat: "US", q: "Will the US federal government enter a shutdown before 31 Dec 2026?",
    closeAt: "2026-12-30T23:00:00Z", resolveHours: 72, source: "Official US government / OMB announcements" },
  // ---- Crypto that's pumping ----
  { cat: "Crypto", q: "Will Bitcoin close above $100,000 on 31 Dec 2026 (UTC, CoinGecko)?",
    closeAt: "2026-12-31T23:00:00Z", resolveHours: 72, source: "CoinGecko BTC/USD daily close. Adjust the price level to today's market" },
  { cat: "Crypto", q: "Will Solana (SOL) close above $200 on 31 Dec 2026 (UTC, CoinGecko)?",
    closeAt: "2026-12-31T23:00:00Z", resolveHours: 72, source: "CoinGecko SOL/USD daily close. Adjust the price level to today's market" },
  // ---- Stocks and markets that are pumping ----
  { cat: "Markets", q: "Will the S&P 500 close above 7,000 on 31 Dec 2026?",
    closeAt: "2026-12-30T21:00:00Z", resolveHours: 72, source: "S&P Dow Jones Indices official close for 31 Dec 2026. Adjust the level to today's market" },
  { cat: "Markets", q: "Will Nvidia (NVDA) be the world's most valuable listed company on 31 Dec 2026?",
    closeAt: "2026-12-30T21:00:00Z", resolveHours: 72, source: "companiesmarketcap.com market-cap ranking at the 31 Dec close" },
  { cat: "Markets", q: "Will gold close above $4,500 per ounce on 31 Dec 2026?",
    closeAt: "2026-12-30T21:00:00Z", resolveHours: 72, source: "LBMA gold price / COMEX close. Adjust the price level to today's market" },
];

// The category tag lives at the front of the on-chain question text.
export const tagged = (cat, text) => `[${cat}] ${text.trim()}`;
export function parseQuestion(full) {
  const m = /^\[(World|US|Crypto|Markets|Other)\]\s*(.*)$/s.exec(full || "");
  return m ? { cat: m[1], text: m[2] } : { cat: "Other", text: full };
}
