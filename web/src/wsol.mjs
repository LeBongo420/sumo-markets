// Build the wrap/unwrap instructions the page uses for native SOL stakes.
// Claims always go into a fresh throwaway wSOL account, which is then closed so the
// winnings land as plain SOL. That leaves the user's standard wSOL account (and
// anything already in it) untouched.
import { Keypair, SystemProgram } from "@solana/web3.js";
import {
  ACCOUNT_SIZE,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  createCloseAccountInstruction,
  createInitializeAccountInstruction,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
} from "@solana/spl-token";

export const WSOL_MINT = NATIVE_MINT;
export const isWsol = (mint) => mint.equals(NATIVE_MINT);

export function wrapStakeIxs(user, amount, mint = NATIVE_MINT) {
  const ata = getAssociatedTokenAddressSync(mint, user);
  return {
    ata,
    ixs: [
      createAssociatedTokenAccountIdempotentInstruction(user, ata, user, mint),
      SystemProgram.transfer({ fromPubkey: user, toPubkey: ata, lamports: amount }),
      createSyncNativeInstruction(ata),
    ],
  };
}

// rentLamports must be the rent-exempt minimum for a 165-byte token account.
export function throwawayClaimPlan(user, mint, rentLamports) {
  const throwaway = Keypair.generate();
  return {
    tokenAccount: throwaway.publicKey,
    signers: [throwaway],
    pre: [
      SystemProgram.createAccount({
        fromPubkey: user,
        newAccountPubkey: throwaway.publicKey,
        lamports: rentLamports,
        space: ACCOUNT_SIZE,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeAccountInstruction(throwaway.publicKey, mint, user),
    ],
    post: [createCloseAccountInstruction(throwaway.publicKey, user, user)],
  };
}
