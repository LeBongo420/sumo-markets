import { expect } from "chai";

describe("7-day price charts", () => {
  let c: typeof import("../web/src/charts.mjs");
  before(async () => {
    c = await import("../web/src/charts.mjs");
  });

  it("detects named coins and leaves other questions alone", () => {
    expect(c.detectCoin("[Crypto] Will Bitcoin close above $100,000 on 31 Dec 2026 (UTC, CoinGecko)?")?.id).to.equal("bitcoin");
    expect(c.detectCoin("Will Solana (SOL) close above $200?")?.symbol).to.equal("SOL");
    expect(c.detectCoin("Will ETH stay above $3,000?")?.id).to.equal("ethereum");
    expect(c.detectCoin("Will the US Federal Reserve cut interest rates at its 8-9 Dec 2026 meeting?")).to.equal(null);
    expect(c.detectCoin("Will the S&P 500 close above 7,000 on 31 Dec 2026?")).to.equal(null);
    expect(c.detectCoin("Will gold close above $4,500 per ounce?")).to.equal(null);
    expect(c.detectCoin("Will the UN Security Council adopt a new Middle East resolution?")).to.equal(null);
    expect(c.detectCoin("")).to.equal(null);
    expect(c.detectCoin(null)).to.equal(null);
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
});
