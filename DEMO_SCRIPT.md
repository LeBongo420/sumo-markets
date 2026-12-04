# Hunch: 3-minute demo script

Read the **Say** lines out loud while you screen-record. **Do** lines are what to click or drag.
Before you start: create 3 or 4 markets from the example topics (Create tab) so the deck has cards, with
Phantom on **Devnet** with about 1 devnet SOL (free from faucet.solana.com), a
second wallet (or a friend's) with a little devnet SOL, and the live page open. If you can, record on
a phone-sized window, because the swipe feels best that way.

Tip: about 5 minutes before you hit record, create a market in the **Create** tab that closes in a few
minutes (and a second one that closes later). The first will be closed and ready to resolve at step 5.

---

### 0:00 - 0:20 · What it is

**Do:** Show the Swipe tab with a card on screen.

**Say:** "This is Hunch: prediction markets on Solana that work like a dating app. Each card
is a yes or no question about what's happening in the world, in the US, and in the markets. You swipe right for yes, left for no, and up to skip. It runs on devnet, and
devnet SOL has no monetary value, so no real money is involved."

### 0:20 - 0:40 · Connect

**Do:** Click **Connect wallet**, approve in Phantom. Point at the balance in the top right.

**Say:** "I connect Phantom, set to devnet. That's my balance of free test SOL."

### 0:40 - 1:00 · Create a market

**Do:** Open the **Create** tab. Under "Start from an example topic" pick one, for example the Fed
interest-rate question, so the category, question and close time fill in. (For the market you will
resolve on camera, instead type a short question and set it to close in a few minutes.) Click
**Create market**, approve.

**Say:** "Anyone can make a market. There's a list of example topics from the headlines, world
events, the US economy and what's moving in crypto and stocks, and each card gets a category label.
I pick when staking closes and who resolves it. If the resolver never posts a result, everyone gets
their stake back automatically, so funds can't get stuck."

### 1:00 - 1:50 · Swipe and stake

**Do:** Go back to **Swipe**. Slowly drag the card right a little to show the **✓** stamp, then
left to show the **✕** stamp, then up to show **↑**. Let go so it snaps back. Now drag it right all the
way. In the pop-up tap **0.05**, point at your balance, then **Confirm stake** and approve. Swipe the
next card **up** to skip it. On the next card press **←** (NO), then **Cancel** to show it returns to
the same card.

**Say:** "The card shows what I'm about to do: a tick for yes, a cross for no, or an arrow for skip, with a different border
for each, so it doesn't rely on colour. When I swipe right, a pop-up asks how much to stake. I can
tap a quick amount or type my own, and it shows my balance and what I'd win. I confirm, my wallet
signs on devnet, and the SOL goes into a vault that the program controls, not a person. Swipe up
skips. Cancel brings me straight back to the same card."

### 1:50 - 2:20 · Second wallet and the pot

**Do:** Switch to the second wallet, reload, swipe left on the same market and stake 0.05 on NO.
Open the **Markets** tab and point at the YES/NO bar and the pot.

**Say:** "From a second wallet I back NO. The bar shows the crowd's view and the pot, and the page
shows what each side would pay out right now."

### 2:20 - 2:50 · Resolve and claim

**Do:** In the **Markets** tab, find the market that has already closed. As the resolver, click
**✓ YES won**, confirm, approve. Switch back to the YES wallet and click **Claim**, approve. Point at
the new balance and the Explorer link.

**Say:** "Once staking closes, only the named resolver can post the result, and only before the
deadline. I'll call it YES. The winner claims the whole pot, split by how much each side put in, and
it pays out as plain SOL."

### 2:50 - 3:00 · Why it matters

**Do:** Tap the **i** button next to Hunch, or show the Explorer page.

**Say:** "It's four instructions in one Anchor program, with tests for payouts, rounding, refunds,
real SOL, and the swipe gestures. Next steps would be oracle results and a dispute window. Thanks for
watching."
