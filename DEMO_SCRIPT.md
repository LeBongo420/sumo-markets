# SUMO Markets: 3-minute demo script

Read the **Say** lines out loud while you screen-record. **Do** lines are what to click.
Before you start: Phantom on **Devnet** with a little devnet SOL and some test $SUMO, a second
wallet (or a friend's) with test $SUMO too, and the web app open.

Tip: create the market for step 3 about 5 minutes before you hit record, with staking closing
in a few minutes, so it's closed and ready to resolve when you reach step 5.

---

### 0:00 – 0:20 · What it is

**Do:** Show the home page.

**Say:** "This is SUMO Markets: simple YES or NO prediction markets on Solana. You back a side with
test SUMO tokens, and when the result's in, the winners split the whole pot. It runs on devnet,
and test SUMO has no monetary value, so no real money is involved."

### 0:20 – 0:40 · Connect

**Do:** Click **Connect wallet**, approve in Phantom. Point at the balance.

**Say:** "I connect Phantom, set to devnet. Here's my test SUMO balance. SUMO is a token people
mine on their own PC, and this gives it something to do."

### 0:40 – 1:10 · Create a market

**Do:** Type a question, for example *"Will the next SUMO block be found within 60 seconds?"*.
Set it to close in a few minutes. Click **Create market** and approve.

**Say:** "Anyone can create a market. I write the question, pick when staking closes and who
resolves it, which is me by default. If the resolver never posts a result, everyone gets their
stake back automatically, so nobody's funds can get stuck."

### 1:10 – 1:50 · Stake

**Do:** Type 30 and click **▲ Stake YES**, approve. Switch to the second wallet, stake 10 on
**▼ NO**. Point at the bar and the percentages.

**Say:** "I put 30 on YES. From a second wallet, 10 goes on NO. The bar shows the crowd's view:
75 percent YES. The tokens sit in a vault controlled by the program, not by me or anyone else,
and the page shows what each side would pay out right now."

### 1:50 – 2:25 · Resolve

**Do:** Switch back to the resolver wallet on the market that has already closed. Click
**▲ YES won**, confirm, approve.

**Say:** "Once staking closes, only the named resolver can post the result, and only before the
deadline. I'll resolve this one as YES. That's final and on-chain."

### 2:25 – 2:45 · Claim

**Do:** Click **Claim 40 SUMO**, approve. Point at the new balance and the Explorer link.

**Say:** "The winners claim their share of the whole pot. I staked 30 of the 30 on YES, so I get
all 40. If there were more winners, it would split in proportion to what each put in."

### 2:45 – 3:00 · Why it matters

**Do:** Show the "How it works" box or the Explorer page.

**Say:** "It's four instructions in one Anchor program, with tests for payouts, rounding, refunds
and who's allowed to do what. Next steps would be oracle results and a dispute window. Thanks
for watching."
