// Shared limits used by the page (and tested).
export const QUESTION_LIMIT = 140; // UTF-8 bytes, same as the program
export const RESERVE = 10_000_000n; // 0.01 SOL kept back for fees and small accounts

export const utf8Bytes = (s) => new TextEncoder().encode(s).length;
export const spendable = (total) => (total > RESERVE ? total - RESERVE : 0n);

// null if the amount is within the fee reserve, otherwise a message for the page.
export function stakeOverReserve(amount, walletLamports) {
  const cap = spendable(walletLamports);
  if (amount > cap) {
    return { cap, reserve: RESERVE };
  }
  return null;
}
