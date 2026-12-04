import { expect } from "chai";

describe("7-day price charts", () => {
  let c: typeof import("../web/src/charts.mjs");
  before(async () => {
    c = await import("../web/src/charts.mjs");
  });

  it("detects a single named coin or uppercase ticker with a $ amount or the word price", () => {
    expect(c.detectCoin("Bitcoin close above $100,000")?.id).to.equal("bitcoin");
    expect(c.detectCoin("Solana (SOL) close above $200")?.symbol).to.equal("SOL");
    expect(c.detectCoin("Will SOL hit $300")?.id).to.equal("solana");
    expect(c.detectCoin("ETH price on Friday")?.id).to.equal("ethereum");
    expect(c.detectCoin("[Crypto] Will Bitcoin close above $100,000 on 31 Dec 2026 (UTC, CoinGecko)?")?.id).to.equal("bitcoin");
    expect(c.detectCoin("Will Solana (SOL) close above $200?")?.symbol).to.equal("SOL");
    expect(c.detectCoin("Will ETH stay above $3,000?")?.id).to.equal("ethereum");
    expect(c.detectCoin("Will $SOL close above $200?")).to.equal(c.coinById("solana"));
    expect(c.detectCoin("Will BTC/USD stay above $100,000?")).to.equal(c.coinById("bitcoin"));
    expect(c.detectCoin("Will Chainlink stay above $20?")).to.equal(c.coinById("chainlink"));
    expect(c.detectCoin("Will Cardano close above $1?")).to.equal(c.coinById("cardano"));
    expect(c.detectCoin("")).to.equal(null);
    expect(c.detectCoin(null)).to.equal(null);
  });

  it("gives no chart for every false-hit example in the 04c and 04d reviews", () => {
    const noChart = [
      // review-2026-12-04c
      "Will they publish the official link before Friday?",
      "Will the project reach one million on the dot?",
      "Will Ada Lovelace Day be a public holiday?",
      "Will the pot exceed 10 SOL?",
      "Will ETH flip BTC this year?",
      // review-2026-12-04d
      "Will they publish a link above 3 times?",
      "Please link above 10 sources",
      "Will the official link over 3 years expire?",
      "a link under 5 minutes",
      "Will Ada Lovelace Day have above 5 attendees?",
      "an ADA above 2% rise in wages",
      "the pot is 10 SOL above 2",
      "dot under 5 items",
      // extra 04d probes that must stay null
      "link up",
      "near term",
      "one of the best",
      "atom bomb",
      "sand castle",
      "gas price",
      "ton of",
      "op-ed",
      "apt",
      "sui generis",
      "will sol hit $300",
      "eth price on Friday",
      "btc/usd above $100,000",
    ];
    for (const q of noChart) {
      expect(c.detectCoin(q), q).to.equal(null);
    }
  });

  it("gives a chart only on the two coin-named live sample markets", () => {
    const samples: Array<[string, string | null]> = [
      ["[World] Will the UN Security Council adopt a new Middle East resolution before 31 Dec 2026?", null],
      ["[US] Will US annual CPI inflation for November 2026 be reported at or below 3.0%?", null],
      ["[US] Will the US federal government enter a shutdown before 31 Dec 2026?", null],
      ["[Crypto] Will Bitcoin close above $100,000 on 31 Dec 2026 (UTC, CoinGecko)?", "bitcoin"],
      ["[Crypto] Will Solana (SOL) close above $200 on 31 Dec 2026 (UTC, CoinGecko)?", "solana"],
      ["[Markets] Will the S&P 500 close above 7,000 on 31 Dec 2026?", null],
    ];
    for (const [q, id] of samples) {
      const got = c.detectCoin(q);
      if (id === null) expect(got, q).to.equal(null);
      else expect(got && got.id, q).to.equal(id);
    }
    expect(c.detectCoin("Will the US Federal Reserve cut interest rates at its 8-9 Dec 2026 meeting?")).to.equal(null);
    expect(c.detectCoin("Will gold close above $4,500 per ounce?")).to.equal(null);
  });

  it("builds a sparkline path, a worded readout, and HTML that uses currentColor", () => {
    const path = c.sparklinePath([10, 11, 9, 12], 100, 20, 0);
    expect(path.startsWith("M")).to.equal(true);
    expect(path.includes(" L")).to.equal(true);
    expect(c.sparklinePath([1], 100, 20)).to.equal("");
    const coin = c.detectCoin("Bitcoin");
    const data = c.parseChart({ prices: [[1, 100000], [2, 104000]] });
    expect(data.changePct).to.be.closeTo(4, 0.01);
    expect(c.readout(coin, data)).to.equal("BTC $104,000 · up 4.0% over 7 days");
    expect(c.formatChange(-1.25)).to.equal("down 1.3% over 7 days");
    expect(c.formatChange(0.01)).to.equal("unchanged over 7 days");
    expect(c.formatUsd(142.1)).to.equal("$142.10");
    const html = c.chartHtml(coin, data, "sm");
    expect(html).to.include('stroke="currentColor"');
    expect(html).to.include("up 4.0% over 7 days");
    expect(html).to.include('role="img"');
    expect(html).to.include("Bitcoin 7-day price chart");
    expect(c.parseChart({ prices: [[1, 1]] })).to.equal(null);
    expect(c.parseChart({})).to.equal(null);
  });

  it("caches a good result and degrades quietly on a failed fetch", async () => {
    const store: Record<string, string> = {};
    const cache = c.makeCache({
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
    });
    const ok = {
      ok: true,
      json: async () => ({ prices: [[1, 10], [2, 11], [3, 12]] }),
    };
    const data = await c.getChart("bitcoin", { fetch: async () => ok, cache, now: 1_000 });
    expect(data.last).to.equal(12);
    expect(c.readout(c.coinById("bitcoin"), data)).to.include("up");

    let calls = 0;
    const again = await c.getChart("bitcoin", {
      fetch: async () => { calls += 1; throw new Error("nope"); },
      cache,
      now: 1_000 + 1_000,
    });
    expect(calls).to.equal(0);
    expect(again.last).to.equal(12);

    const stale = await c.getChart("solana", {
      fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }),
      cache: c.makeCache({ getItem: () => null, setItem: () => {} }),
      now: 1,
    });
    expect(stale).to.equal(null);

    const unknown = await c.getChart("not-a-coin", { fetch: async () => { throw new Error("should not fetch"); }, cache, now: 1 });
    expect(unknown).to.equal(null);
  });

  it("aborts a hung fetch and caps huge price arrays without throwing", async () => {
    const cache = c.makeCache({ getItem: () => null, setItem: () => {} });
    const hung = (_url: string, init: { signal?: AbortSignal }) => new Promise((_resolve, reject) => {
      const signal = init && init.signal;
      if (signal) {
        if (signal.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
          return;
        }
        signal.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      }
    });
    const started = Date.now();
    const hungData = await c.getChart("bitcoin", { fetch: hung, cache, now: 1, timeout: 50 });
    expect(hungData).to.equal(null);
    expect(Date.now() - started).to.be.below(1000);

    const prices: [number, number][] = [];
    for (let i = 0; i < 200_000; i++) prices.push([i, 10 + (i % 7)]);
    const parsed = c.parseChart({ prices });
    expect(parsed).to.not.equal(null);
    expect(parsed.values.length).to.be.at.most(c.MAX_CHART_POINTS);
    expect(parsed.values.length).to.be.at.least(2);
    expect(() => c.sparklinePath(parsed.values)).to.not.throw();
    const huge = new Array(200_000).fill(0).map((_, i) => 5 + (i % 3));
    expect(() => c.sparklinePath(huge)).to.not.throw();
    const path = c.sparklinePath(huge);
    expect(path.startsWith("M")).to.equal(true);
  });
});
