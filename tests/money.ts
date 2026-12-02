import { expect } from "chai";

describe("question bytes and the fee reserve", () => {
  it("counts UTF-8 bytes, including the category tag, against the 140-byte limit", async () => {
    const { utf8Bytes, QUESTION_LIMIT } = await import("../web/src/money.mjs");
    const { tagged } = await import("../web/src/examples.mjs");
    expect(QUESTION_LIMIT).to.equal(140);
    expect(utf8Bytes(tagged("US", ""))).to.equal(5); // "[US] "
    const over = tagged("US", "é".repeat(70));
    expect(utf8Bytes(over)).to.equal(5 + 140);
    expect(utf8Bytes(over) > QUESTION_LIMIT).to.equal(true);
    const fits = tagged("US", "é".repeat(67));
    expect(utf8Bytes(fits)).to.equal(5 + 134);
    expect(utf8Bytes(fits) <= QUESTION_LIMIT).to.equal(true);
    const ascii = tagged("World", "Will 2026 be confirmed as one of the three warmest years on record?");
    expect(utf8Bytes(ascii)).to.equal(ascii.length);
    expect(utf8Bytes(ascii) <= QUESTION_LIMIT).to.equal(true);
  });

  it("keeps a 0.01 SOL fee reserve, the same cap the swipe pop-up and the Markets tab use", async () => {
    const { RESERVE, spendable, stakeOverReserve } = await import("../web/src/money.mjs");
    expect(RESERVE).to.equal(10_000_000n);
    expect(spendable(5n * 1_000_000_000n)).to.equal(4_990_000_000n);
    expect(spendable(RESERVE)).to.equal(0n);
    expect(spendable(RESERVE - 1n)).to.equal(0n);
    expect(stakeOverReserve(4_990_000_000n, 5n * 1_000_000_000n)).to.equal(null);
    const over = stakeOverReserve(4_990_000_001n, 5n * 1_000_000_000n);
    expect(over).to.deep.equal({ cap: 4_990_000_000n, reserve: 10_000_000n });
    const wallet = 5n * 1_000_000_000n;
    expect(stakeOverReserve(wallet - 4_500_000n, wallet)).to.not.equal(null);
  });
});
