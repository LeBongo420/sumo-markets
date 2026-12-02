// Local tests on an in-process LiteSVM (no validator, no network ports, no devnet).
import * as anchor from "@coral-xyz/anchor";
import { BN, Program } from "@coral-xyz/anchor";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  MINT_SIZE,
  createInitializeMint2Instruction,
  createAssociatedTokenAccountInstruction,
  createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction,
  createCloseAccountInstruction,
  NATIVE_MINT,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  AccountLayout,
} from "@solana/spl-token";
import { LiteSVM, Clock } from "litesvm";
import { LiteSVMProvider } from "anchor-litesvm";
import { expect } from "chai";
import idl from "../target/idl/sumo_markets.json";
import { SumoMarkets } from "../target/types/sumo_markets";

const PROGRAM_ID = new PublicKey((idl as any).address);
const SUMO = 1_000_000_000n; // 9 decimals, like $SUMO
const YES = 1, NO = 2, VOID = 3;

let svm: LiteSVM;
let provider: LiteSVMProvider;
let program: Program<SumoMarkets>;
let payer: Keypair;
let mint: PublicKey;
let nextId = 1;

// (BN.toString(10) misbehaves for some values here, so go through hex.)
function big(bn: BN): bigint {
  return BigInt("0x" + bn.toString(16));
}
function now(): number {
  return Number(svm.getClock().unixTimestamp);
}
function warpTo(ts: number) {
  const c = svm.getClock();
  svm.setClock(new Clock(c.slot + 10n, c.epochStartTimestamp, c.epoch, c.leaderScheduleEpoch, BigInt(ts)));
  svm.expireBlockhash();
}
async function send(ixs: anchor.web3.TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(...ixs);
  await provider.sendAndConfirm!(tx, signers);
}
function balance(ata: PublicKey): bigint {
  const acc = svm.getAccount(ata);
  if (!acc) return 0n;
  return AccountLayout.decode(Buffer.from(acc.data)).amount;
}
async function newUser(sumo: bigint): Promise<{ kp: Keypair; ata: PublicKey }> {
  const kp = Keypair.generate();
  svm.airdrop(kp.publicKey, BigInt(10 * LAMPORTS_PER_SOL));
  const ata = getAssociatedTokenAddressSync(mint, kp.publicKey);
  await send(
    [
      createAssociatedTokenAccountInstruction(payer.publicKey, ata, kp.publicKey, mint),
      ...(sumo > 0n ? [createMintToInstruction(mint, ata, payer.publicKey, sumo)] : []),
    ],
    [payer]
  );
  return { kp, ata };
}
function marketPda(creator: PublicKey, id: number): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("market"), creator.toBuffer(), new BN(id).toArrayLike(Buffer, "le", 8)],
    PROGRAM_ID
  )[0];
}
function vaultPda(market: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("vault"), market.toBuffer()], PROGRAM_ID)[0];
}
function positionPda(market: PublicKey, user: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), market.toBuffer(), user.toBuffer()],
    PROGRAM_ID
  )[0];
}

async function createMarket(opts: {
  creator: Keypair;
  resolver?: PublicKey;
  question?: string;
  closeIn?: number;
  window?: number;
  marketMint?: PublicKey;
}) {
  const id = nextId++;
  const market = marketPda(opts.creator.publicKey, id);
  const close = now() + (opts.closeIn ?? 3600);
  await program.methods
    .createMarket(
      new BN(id),
      opts.question ?? "Will the next $SUMO block be found within 60 seconds?",
      new BN(close),
      new BN(close + (opts.window ?? 86400)),
      opts.resolver ?? opts.creator.publicKey
    )
    .accountsPartial({
      creator: opts.creator.publicKey,
      market,
      mint: opts.marketMint ?? mint,
      vault: vaultPda(market),
    })
    .signers([opts.creator])
    .rpc();
  return { id, market, vault: vaultPda(market), close };
}
async function stake(market: PublicKey, u: { kp: Keypair; ata: PublicKey }, side: number, amount: bigint) {
  await program.methods
    .stake(side, new BN(amount.toString()))
    .accountsPartial({
      user: u.kp.publicKey,
      market,
      mint,
      vault: vaultPda(market),
      userToken: u.ata,
      position: positionPda(market, u.kp.publicKey),
    })
    .signers([u.kp])
    .rpc();
  svm.expireBlockhash();
}
async function resolve(market: PublicKey, resolver: Keypair, outcome: number) {
  await program.methods
    .resolve(outcome)
    .accountsPartial({ resolver: resolver.publicKey, market })
    .signers([resolver])
    .rpc();
  svm.expireBlockhash();
}
async function claim(market: PublicKey, u: { kp: Keypair; ata: PublicKey }, positionOwner?: PublicKey) {
  await program.methods
    .claim()
    .accountsPartial({
      user: u.kp.publicKey,
      market,
      mint,
      vault: vaultPda(market),
      userToken: u.ata,
      position: positionPda(market, positionOwner ?? u.kp.publicKey),
    })
    .signers([u.kp])
    .rpc();
  svm.expireBlockhash();
}
async function expectFail(p: Promise<unknown>, needle: string) {
  try {
    await p;
  } catch (e: any) {
    const text = String(e) + " " + JSON.stringify(e?.logs ?? e?.transactionLogs ?? "");
    expect(text, `expected error containing ${needle}`).to.include(needle);
    svm.expireBlockhash();
    return;
  }
  expect.fail(`expected failure: ${needle}`);
}

describe("sumo_markets", () => {
  let creator: Keypair;

  beforeEach(async () => {
    svm = new LiteSVM();
    svm.addProgramFromFile(PROGRAM_ID, "target/deploy/sumo_markets.so");
    payer = Keypair.generate();
    svm.airdrop(payer.publicKey, BigInt(100 * LAMPORTS_PER_SOL));
    provider = new LiteSVMProvider(svm, new anchor.Wallet(payer));
    anchor.setProvider(provider);
    program = new Program<SumoMarkets>(idl as any, provider);
    const mintKp = Keypair.generate();
    mint = mintKp.publicKey;
    await send(
      [
        SystemProgram.createAccount({
          fromPubkey: payer.publicKey,
          newAccountPubkey: mint,
          space: MINT_SIZE,
          lamports: Number(svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))),
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(mint, 9, payer.publicKey, null),
      ],
      [payer, mintKp]
    );
    creator = Keypair.generate();
    svm.airdrop(creator.publicKey, BigInt(10 * LAMPORTS_PER_SOL));
  });

  it("creates a market with the right fields", async () => {
    const { market, vault, close } = await createMarket({ creator, question: "  Will it rain in London tomorrow?  " });
    const m = await program.account.market.fetch(market);
    expect(m.question).to.equal("Will it rain in London tomorrow?");
    expect(m.creator.toBase58()).to.equal(creator.publicKey.toBase58());
    expect(m.resolver.toBase58()).to.equal(creator.publicKey.toBase58());
    expect(m.mint.toBase58()).to.equal(mint.toBase58());
    expect(m.vault.toBase58()).to.equal(vault.toBase58());
    expect(m.closeTs.toNumber()).to.equal(close);
    expect(m.outcome).to.equal(0);
    expect(balance(vault)).to.equal(0n);
  });

  it("rejects bad market settings", async () => {
    await expectFail(createMarket({ creator, question: "   " }), "EmptyQuestion");
    await expectFail(createMarket({ creator, question: "x".repeat(141) }), "QuestionTooLong");
    await expectFail(createMarket({ creator, closeIn: -5 }), "CloseInPast");
    await expectFail(createMarket({ creator, closeIn: 400 * 86400 }), "CloseTooFar");
    await expectFail(createMarket({ creator, window: 10 }), "BadResolveWindow");
    await expectFail(createMarket({ creator, window: 31 * 86400 }), "BadResolveWindow");
    await expectFail(createMarket({ creator, resolver: PublicKey.default }), "BadResolver");
  });

  it("full flow: stake, resolve YES, winners split the pot pro rata", async () => {
    const { market, vault, close } = await createMarket({ creator });
    const alice = await newUser(1000n * SUMO);
    const bob = await newUser(1000n * SUMO);
    const carol = await newUser(1000n * SUMO);
    await stake(market, alice, YES, 200n * SUMO);
    await stake(market, alice, YES, 100n * SUMO); // topping up works
    await stake(market, bob, NO, 100n * SUMO);
    await stake(market, carol, YES, 100n * SUMO);
    expect(balance(vault)).to.equal(500n * SUMO);
    const m = await program.account.market.fetch(market);
    expect(big(m.yesTotal)).to.equal(400n * SUMO);
    expect(big(m.noTotal)).to.equal(100n * SUMO);

    await expectFail(resolve(market, creator, YES), "StillOpen");
    await expectFail(claim(market, alice), "NotClaimableYet");
    warpTo(close);
    await expectFail(stake(market, bob, NO, 1n), "StakingClosed");
    const stranger = Keypair.generate();
    svm.airdrop(stranger.publicKey, BigInt(LAMPORTS_PER_SOL));
    await expectFail(resolve(market, stranger, NO), "NotResolver");
    await expectFail(resolve(market, creator, 7), "BadOutcome");
    await resolve(market, creator, YES);
    await expectFail(resolve(market, creator, NO), "AlreadyResolved");

    await claim(market, alice);
    await claim(market, carol);
    expect(balance(alice.ata)).to.equal(700n * SUMO + 375n * SUMO); // 300/400 of 500
    expect(balance(carol.ata)).to.equal(900n * SUMO + 125n * SUMO); // 100/400 of 500
    await expectFail(claim(market, bob), "NothingToClaim");
    await expectFail(claim(market, alice), "AlreadyClaimed");
    expect(balance(vault)).to.equal(0n);
  });

  it("rounds down so the vault is never short", async () => {
    const { market, vault, close } = await createMarket({ creator });
    const a = await newUser(10n), b = await newUser(10n), c = await newUser(10n), d = await newUser(10n);
    await stake(market, a, NO, 1n);
    await stake(market, b, NO, 1n);
    await stake(market, c, NO, 1n);
    await stake(market, d, YES, 7n);
    warpTo(close + 1);
    await resolve(market, creator, NO);
    for (const u of [a, b, c]) await claim(market, u); // each gets floor(1*10/3) = 3
    expect(balance(a.ata)).to.equal(12n);
    expect(balance(vault)).to.equal(1n); // 1 base unit of dust stays in the vault
  });

  it("refunds everyone if the resolver misses the deadline", async () => {
    const { market, vault, close } = await createMarket({ creator, window: 3600 });
    const alice = await newUser(50n * SUMO);
    const bob = await newUser(50n * SUMO);
    await stake(market, alice, YES, 20n * SUMO);
    await stake(market, alice, NO, 5n * SUMO);
    await stake(market, bob, NO, 30n * SUMO);
    warpTo(close + 3599);
    await expectFail(claim(market, alice), "NotClaimableYet");
    warpTo(close + 3600);
    await expectFail(resolve(market, creator, YES), "ResolveDeadlinePassed");
    await claim(market, alice);
    await claim(market, bob);
    expect(balance(alice.ata)).to.equal(50n * SUMO);
    expect(balance(bob.ata)).to.equal(50n * SUMO);
    expect(balance(vault)).to.equal(0n);
    await expectFail(claim(market, bob), "AlreadyClaimed");
  });

  it("a voided market refunds every stake", async () => {
    const { market, close } = await createMarket({ creator });
    const alice = await newUser(10n * SUMO);
    const bob = await newUser(10n * SUMO);
    await stake(market, alice, YES, 4n * SUMO);
    await stake(market, bob, NO, 6n * SUMO);
    warpTo(close);
    await resolve(market, creator, VOID);
    await claim(market, alice);
    await claim(market, bob);
    expect(balance(alice.ata)).to.equal(10n * SUMO);
    expect(balance(bob.ata)).to.equal(10n * SUMO);
  });

  it("a win for a side nobody backed becomes a refund", async () => {
    const { market, close } = await createMarket({ creator });
    const bob = await newUser(10n * SUMO);
    await stake(market, bob, NO, 6n * SUMO);
    warpTo(close);
    await resolve(market, creator, YES);
    const m = await program.account.market.fetch(market);
    expect(m.outcome).to.equal(VOID);
    await claim(market, bob);
    expect(balance(bob.ata)).to.equal(10n * SUMO);
  });

  it("a separate resolver can resolve, the creator then can't", async () => {
    const resolver = Keypair.generate();
    svm.airdrop(resolver.publicKey, BigInt(LAMPORTS_PER_SOL));
    const { market, close } = await createMarket({ creator, resolver: resolver.publicKey });
    const alice = await newUser(10n * SUMO);
    await stake(market, alice, NO, 1n * SUMO);
    warpTo(close);
    await expectFail(resolve(market, creator, NO), "NotResolver");
    await resolve(market, resolver, NO);
    await claim(market, alice);
    expect(balance(alice.ata)).to.equal(10n * SUMO);
  });

  it("rejects bad stakes", async () => {
    const { market } = await createMarket({ creator });
    const alice = await newUser(10n * SUMO);
    await expectFail(stake(market, alice, YES, 0n), "ZeroAmount");
    await expectFail(stake(market, alice, 3, 1n), "BadSide");
    await expectFail(stake(market, alice, YES, 11n * SUMO), "insufficient funds");
  });

  it("nobody can claim someone else's position", async () => {
    const { market, close } = await createMarket({ creator });
    const alice = await newUser(10n * SUMO);
    const mallory = await newUser(0n);
    await stake(market, alice, YES, 5n * SUMO);
    warpTo(close);
    await resolve(market, creator, YES);
    // Mallory points at Alice's position: the seeds don't match her key.
    await expectFail(claim(market, mallory, alice.kp.publicKey), "ConstraintSeeds");
    // Mallory tries to receive into Alice's token account: not hers.
    await expectFail(
      program.methods
        .claim()
        .accountsPartial({
          user: mallory.kp.publicKey,
          market,
          mint,
          vault: vaultPda(market),
          userToken: alice.ata,
          position: positionPda(market, alice.kp.publicKey),
        })
        .signers([mallory.kp])
        .rpc(),
      "ConstraintTokenOwner"
    );
    await claim(market, alice);
    expect(balance(alice.ata)).to.equal(10n * SUMO);
  });


  it("stakes real SOL (wrapped as wSOL): wrap, stake, resolve, claim, unwrap", async () => {
    // The program works with any SPL mint, so the native SOL mint needs no program change.
    // The page wraps the exact stake into wSOL in the same transaction, and unwraps on claim.
    if (!svm.getAccount(NATIVE_MINT)) {
      const data = Buffer.alloc(MINT_SIZE);
      data.writeUInt32LE(0, 0); // no mint authority
      data.writeUInt8(9, 44); // decimals
      data.writeUInt8(1, 45); // initialised
      svm.setAccount(NATIVE_MINT, { lamports: 1_461_600, data, owner: TOKEN_PROGRAM_ID, executable: false });
    }
    const id = nextId++;
    const market = marketPda(creator.publicKey, id);
    const vault = vaultPda(market);
    const close = now() + 3600;
    await program.methods
      .createMarket(new BN(id), "Will SOL stay above $100 this week?", new BN(close), new BN(close + 86400), creator.publicKey)
      .accountsPartial({ creator: creator.publicKey, market, mint: NATIVE_MINT, vault })
      .signers([creator])
      .rpc();

    const LAMPORTS = BigInt(LAMPORTS_PER_SOL);
    const wrapAndStake = async (u: Keypair, side: number, lamports: bigint) => {
      const ata = getAssociatedTokenAddressSync(NATIVE_MINT, u.publicKey);
      await program.methods
        .stake(side, new BN(lamports.toString()))
        .accountsPartial({
          user: u.publicKey, market, mint: NATIVE_MINT, vault, userToken: ata,
          position: positionPda(market, u.publicKey),
        })
        .preInstructions([
          createAssociatedTokenAccountIdempotentInstruction(u.publicKey, ata, u.publicKey, NATIVE_MINT),
          SystemProgram.transfer({ fromPubkey: u.publicKey, toPubkey: ata, lamports }),
          createSyncNativeInstruction(ata),
        ])
        .signers([u])
        .rpc();
      svm.expireBlockhash();
      return ata;
    };
    const alice = Keypair.generate(), bob = Keypair.generate();
    for (const k of [alice, bob]) svm.airdrop(k.publicKey, 10n * LAMPORTS);
    const aliceStart = svm.getBalance(alice.publicKey)!;
    const aliceAta = await wrapAndStake(alice, YES, 300_000_000n); // 0.3 SOL
    await wrapAndStake(bob, NO, 100_000_000n); // 0.1 SOL
    expect(balance(vault)).to.equal(400_000_000n);
    expect(svm.getBalance(vault)! >= 400_000_000n).to.equal(true);

    warpTo(close);
    await resolve(market, creator, YES);
    const bobAta = getAssociatedTokenAddressSync(NATIVE_MINT, bob.publicKey);
    await expectFail(
      program.methods.claim().accountsPartial({ user: bob.publicKey, market, mint: NATIVE_MINT, vault, userToken: bobAta, position: positionPda(market, bob.publicKey) })
        .postInstructions([createCloseAccountInstruction(bobAta, bob.publicKey, bob.publicKey)]).signers([bob]).rpc(),
      "NothingToClaim"
    );
    await program.methods
      .claim()
      .accountsPartial({ user: alice.publicKey, market, mint: NATIVE_MINT, vault, userToken: aliceAta, position: positionPda(market, alice.publicKey) })
      .postInstructions([createCloseAccountInstruction(aliceAta, alice.publicKey, alice.publicKey)])
      .signers([alice])
      .rpc();
    svm.expireBlockhash();
    // Alice put in 0.3 SOL and got the 0.4 SOL pot back as plain SOL (the wSOL account is gone).
    expect(svm.getAccount(aliceAta)).to.equal(null);
    const gained = svm.getBalance(alice.publicKey)! - aliceStart;
    expect(gained > 95_000_000n && gained < 100_000_000n, `alice net ${gained}`).to.equal(true); // +0.1 SOL less the small position rent
    expect(balance(vault)).to.equal(0n);
  });


  it("claiming SOL winnings into a throwaway account leaves existing wSOL in place", async () => {
    // Mirrors the page: claim into a fresh wSOL account, then close it so winnings
    // arrive as plain SOL, without closing the user's standard wSOL account.
    const { NATIVE_MINT, ACCOUNT_SIZE, createInitializeAccountInstruction, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction, createCloseAccountInstruction, getAssociatedTokenAddressSync } = require("@solana/spl-token");
    const { throwawayClaimPlan, wrapStakeIxs } = await import("../web/src/wsol.mjs");
    if (!svm.getAccount(NATIVE_MINT)) {
      const data = Buffer.alloc(MINT_SIZE);
      data.writeUInt8(9, 44);
      data.writeUInt8(1, 45);
      svm.setAccount(NATIVE_MINT, { lamports: 1_461_600, data, owner: TOKEN_PROGRAM_ID, executable: false });
    }
    const id = nextId++;
    const market = marketPda(creator.publicKey, id);
    const vault = vaultPda(market);
    const close = now() + 3600;
    await program.methods
      .createMarket(new BN(id), "Will this test leave existing wrapped SOL alone?", new BN(close), new BN(close + 86400), creator.publicKey)
      .accountsPartial({ creator: creator.publicKey, market, mint: NATIVE_MINT, vault })
      .signers([creator])
      .rpc();

    const alice = Keypair.generate();
    svm.airdrop(alice.publicKey, 20n * BigInt(LAMPORTS_PER_SOL));
    const preexisting = 1_000_000_000n; // 1 SOL already wrapped, as another app might leave it
    const stakeAmt = 300_000_000n;
    const { ata, ixs: wrapStake } = wrapStakeIxs(alice.publicKey, stakeAmt);
    // First put 1 SOL into the standard wSOL account and leave it there.
    const { ixs: wrapExisting } = wrapStakeIxs(alice.publicKey, preexisting);
    const preTx = new Transaction().add(...wrapExisting);
    await provider.sendAndConfirm!(preTx, [alice]);
    svm.expireBlockhash();
    expect(balance(ata)).to.equal(preexisting);

    await program.methods
      .stake(YES, new BN(stakeAmt.toString()))
      .accountsPartial({
        user: alice.publicKey, market, mint: NATIVE_MINT, vault, userToken: ata,
        position: positionPda(market, alice.publicKey),
      })
      .preInstructions(wrapStake)
      .signers([alice])
      .rpc();
    svm.expireBlockhash();
    // After wrapping the stake and sending it to the vault, the standard account still holds the original 1 SOL.
    expect(balance(ata)).to.equal(preexisting);

    warpTo(close);
    await resolve(market, creator, YES);

    const rent = Number(svm.minimumBalanceForRentExemption(BigInt(ACCOUNT_SIZE)));
    const plan = throwawayClaimPlan(alice.publicKey, NATIVE_MINT, rent);
    expect(plan.tokenAccount.equals(ata)).to.equal(false);
    const solBefore = svm.getBalance(alice.publicKey)!;
    await program.methods
      .claim()
      .accountsPartial({
        user: alice.publicKey, market, mint: NATIVE_MINT, vault,
        userToken: plan.tokenAccount, position: positionPda(market, alice.publicKey),
      })
      .preInstructions(plan.pre)
      .postInstructions(plan.post)
      .signers([alice, ...plan.signers])
      .rpc();
    svm.expireBlockhash();

    expect(balance(ata)).to.equal(preexisting, "standard wSOL account must keep its pre-existing balance");
    expect(svm.getAccount(plan.tokenAccount)).to.equal(null, "throwaway account is closed");
    const gained = svm.getBalance(alice.publicKey)! - solBefore;
    // Alice is the only YES staker, so she gets the whole pot (her 0.3 plus the empty NO side).
    // The throwaway rent is paid and returned in the same transaction, so the gain is the pot
    // minus a little for the already-paid position rent (none here — already paid at stake).
    // solBefore is after stake, so she should receive the 0.3 stake back as plain SOL (no one else was in the pot).
    expect(gained === stakeAmt || (gained > stakeAmt - 10_000n && gained < stakeAmt + rent + 10_000n), `alice gained ${gained}, expected about ${stakeAmt}`).to.equal(true);
    expect(balance(vault)).to.equal(0n);
  });

  it("stake rejects a vault or mint that isn't the market's", async () => {
    const { market } = await createMarket({ creator });
    const other = await createMarket({ creator });
    const alice = await newUser(10n * SUMO);
    await expectFail(
      program.methods
        .stake(YES, new BN(1))
        .accountsPartial({
          user: alice.kp.publicKey,
          market,
          mint,
          vault: other.vault,
          userToken: alice.ata,
          position: positionPda(market, alice.kp.publicKey),
        })
        .signers([alice.kp])
        .rpc(),
      "ConstraintHasOne"
    );
  });
});
