//! SUMO Markets: a minimal YES/NO prediction market where people stake test $SUMO.
//!
//! Devnet and localnet only. Test $SUMO has no monetary value.
//!
//! Flow: create_market -> stake (YES or NO, until close time) -> resolve (by the resolver,
//! between close time and the resolve-by deadline) -> claim (winners get a pro-rata share
//! of the whole pot). If the resolver never resolves by the deadline, or voids the market,
//! everyone can claim back exactly what they staked.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("3AEpQ2RBt1B9ZvvaLZWh28Lq1a9izfq5yjDJH7wypQUa");

pub const MAX_QUESTION_LEN: usize = 140;
/// Staking can stay open for at most a year.
pub const MAX_OPEN_SECS: i64 = 365 * 24 * 60 * 60;
/// The resolver gets between 1 minute and 30 days after close to resolve.
pub const MIN_RESOLVE_WINDOW_SECS: i64 = 60;
pub const MAX_RESOLVE_WINDOW_SECS: i64 = 30 * 24 * 60 * 60;

pub const OUTCOME_OPEN: u8 = 0;
pub const OUTCOME_YES: u8 = 1;
pub const OUTCOME_NO: u8 = 2;
/// Voided by the resolver, or a winning side nobody backed: everyone gets a refund.
pub const OUTCOME_VOID: u8 = 3;

pub const SIDE_YES: u8 = 1;
pub const SIDE_NO: u8 = 2;

#[program]
pub mod sumo_markets {
    use super::*;

    pub fn create_market(
        ctx: Context<CreateMarket>,
        market_id: u64,
        question: String,
        close_ts: i64,
        resolve_by_ts: i64,
        resolver: Pubkey,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let q = question.trim();
        require!(!q.is_empty(), MarketError::EmptyQuestion);
        require!(q.len() <= MAX_QUESTION_LEN, MarketError::QuestionTooLong);
        require!(close_ts > now, MarketError::CloseInPast);
        require!(close_ts - now <= MAX_OPEN_SECS, MarketError::CloseTooFar);
        let window = resolve_by_ts
            .checked_sub(close_ts)
            .ok_or(MarketError::BadResolveWindow)?;
        require!(
            (MIN_RESOLVE_WINDOW_SECS..=MAX_RESOLVE_WINDOW_SECS).contains(&window),
            MarketError::BadResolveWindow
        );
        require!(resolver != Pubkey::default(), MarketError::BadResolver);

        let m = &mut ctx.accounts.market;
        m.creator = ctx.accounts.creator.key();
        m.resolver = resolver;
        m.mint = ctx.accounts.mint.key();
        m.vault = ctx.accounts.vault.key();
        m.market_id = market_id;
        m.question = q.to_string();
        m.created_ts = now;
        m.close_ts = close_ts;
        m.resolve_by_ts = resolve_by_ts;
        m.yes_total = 0;
        m.no_total = 0;
        m.outcome = OUTCOME_OPEN;
        m.resolved_ts = 0;
        m.bump = ctx.bumps.market;
        m.vault_bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn stake(ctx: Context<Stake>, side: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(amount > 0, MarketError::ZeroAmount);
        require!(m.outcome == OUTCOME_OPEN, MarketError::AlreadyResolved);
        require!(now < m.close_ts, MarketError::StakingClosed);

        let p = &mut ctx.accounts.position;
        if p.owner == Pubkey::default() {
            p.market = m.key();
            p.owner = ctx.accounts.user.key();
            p.bump = ctx.bumps.position;
        }
        match side {
            SIDE_YES => {
                p.yes_amount = p
                    .yes_amount
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
                m.yes_total = m
                    .yes_total
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
            }
            SIDE_NO => {
                p.no_amount = p
                    .no_amount
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
                m.no_total = m
                    .no_total
                    .checked_add(amount)
                    .ok_or(MarketError::Overflow)?;
            }
            _ => return err!(MarketError::BadSide),
        }

        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            amount,
        )
    }

    pub fn resolve(ctx: Context<Resolve>, outcome: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.outcome == OUTCOME_OPEN, MarketError::AlreadyResolved);
        require!(now >= m.close_ts, MarketError::StillOpen);
        require!(now < m.resolve_by_ts, MarketError::ResolveDeadlinePassed);
        let final_outcome = match outcome {
            OUTCOME_YES if m.yes_total == 0 => OUTCOME_VOID,
            OUTCOME_NO if m.no_total == 0 => OUTCOME_VOID,
            OUTCOME_YES | OUTCOME_NO | OUTCOME_VOID => outcome,
            _ => return err!(MarketError::BadOutcome),
        };
        m.outcome = final_outcome;
        m.resolved_ts = now;
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        require!(!p.claimed, MarketError::AlreadyClaimed);

        let amount = payout(m, p, now)?;
        require!(amount > 0, MarketError::NothingToClaim);
        p.claimed = true;

        let creator = m.creator;
        let id_bytes = m.market_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"market", creator.as_ref(), &id_bytes, &[m.bump]];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.user_token.to_account_info(),
                    authority: ctx.accounts.market.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )
    }
}

/// What a position is owed right now. Winners split the whole pot pro rata to their winning
/// stake (rounded down, so the vault can never be short); a void or an expired, unresolved
/// market refunds each stake exactly.
pub fn payout(m: &Market, p: &Position, now: i64) -> Result<u64> {
    match m.outcome {
        OUTCOME_YES | OUTCOME_NO => {
            let (mine, side_total) = if m.outcome == OUTCOME_YES {
                (p.yes_amount, m.yes_total)
            } else {
                (p.no_amount, m.no_total)
            };
            if mine == 0 {
                return Ok(0);
            }
            let pot = (m.yes_total as u128) + (m.no_total as u128);
            let share = (mine as u128) * pot / (side_total as u128);
            u64::try_from(share).map_err(|_| error!(MarketError::Overflow))
        }
        OUTCOME_VOID => refund(p),
        OUTCOME_OPEN => {
            require!(now >= m.resolve_by_ts, MarketError::NotClaimableYet);
            refund(p)
        }
        _ => err!(MarketError::BadOutcome),
    }
}

fn refund(p: &Position) -> Result<u64> {
    p.yes_amount
        .checked_add(p.no_amount)
        .ok_or(error!(MarketError::Overflow))
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub creator: Pubkey,
    pub resolver: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub market_id: u64,
    pub created_ts: i64,
    pub close_ts: i64,
    pub resolve_by_ts: i64,
    pub resolved_ts: i64,
    pub yes_total: u64,
    pub no_total: u64,
    pub outcome: u8,
    pub bump: u8,
    pub vault_bump: u8,
    #[max_len(MAX_QUESTION_LEN)]
    pub question: String,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub yes_amount: u64,
    pub no_amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(Accounts)]
#[instruction(market_id: u64)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [b"market", creator.key().as_ref(), &market_id.to_le_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,
    pub mint: Account<'info, Mint>,
    #[account(
        init,
        payer = creator,
        seeds = [b"vault", market.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = market,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Stake<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, has_one = vault, has_one = mint)]
    pub market: Account<'info, Market>,
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = user,
    )]
    pub user_token: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    pub resolver: Signer<'info>,
    #[account(mut, has_one = resolver @ MarketError::NotResolver)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    pub user: Signer<'info>,
    #[account(has_one = vault, has_one = mint)]
    pub market: Account<'info, Market>,
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = mint,
        token::authority = user,
    )]
    pub user_token: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", market.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
        has_one = market,
        constraint = position.owner == user.key() @ MarketError::NotOwner,
    )]
    pub position: Account<'info, Position>,
    pub token_program: Program<'info, Token>,
}

#[error_code]
pub enum MarketError {
    #[msg("The question can't be empty")]
    EmptyQuestion,
    #[msg("The question is longer than 140 characters")]
    QuestionTooLong,
    #[msg("The close time must be in the future")]
    CloseInPast,
    #[msg("The close time can be at most a year away")]
    CloseTooFar,
    #[msg("The resolve-by time must be 1 minute to 30 days after close")]
    BadResolveWindow,
    #[msg("The resolver can't be the empty address")]
    BadResolver,
    #[msg("Stake must be more than zero")]
    ZeroAmount,
    #[msg("Side must be 1 (YES) or 2 (NO)")]
    BadSide,
    #[msg("Outcome must be 1 (YES), 2 (NO) or 3 (VOID)")]
    BadOutcome,
    #[msg("Staking has closed for this market")]
    StakingClosed,
    #[msg("This market has already been resolved")]
    AlreadyResolved,
    #[msg("The market can't be resolved until staking closes")]
    StillOpen,
    #[msg("The resolve-by time has passed; stakes can now be refunded")]
    ResolveDeadlinePassed,
    #[msg("Only this market's resolver can resolve it")]
    NotResolver,
    #[msg("Nothing to claim yet: the market isn't resolved and the resolve-by time hasn't passed")]
    NotClaimableYet,
    #[msg("This position has already been claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim for this position")]
    NothingToClaim,
    #[msg("This position belongs to someone else")]
    NotOwner,
    #[msg("Number too large")]
    Overflow,
}

#[cfg(test)]
mod payout_tests {
    use super::*;

    fn market(outcome: u8, yes: u64, no: u64) -> Market {
        Market {
            creator: Pubkey::default(),
            resolver: Pubkey::default(),
            mint: Pubkey::default(),
            vault: Pubkey::default(),
            market_id: 0,
            created_ts: 0,
            close_ts: 100,
            resolve_by_ts: 200,
            resolved_ts: 0,
            yes_total: yes,
            no_total: no,
            outcome,
            bump: 0,
            vault_bump: 0,
            question: String::new(),
        }
    }
    fn pos(yes: u64, no: u64) -> Position {
        Position {
            market: Pubkey::default(),
            owner: Pubkey::default(),
            yes_amount: yes,
            no_amount: no,
            claimed: false,
            bump: 0,
        }
    }

    #[test]
    fn winners_split_the_pot() {
        let m = market(OUTCOME_YES, 400, 100);
        assert_eq!(payout(&m, &pos(300, 0), 150).unwrap(), 375);
        assert_eq!(payout(&m, &pos(100, 0), 150).unwrap(), 125);
        assert_eq!(payout(&m, &pos(0, 100), 150).unwrap(), 0);
    }

    #[test]
    fn huge_stakes_dont_overflow() {
        let m = market(OUTCOME_NO, u64::MAX / 2, u64::MAX / 2);
        assert_eq!(
            payout(&m, &pos(0, u64::MAX / 2), 150).unwrap(),
            u64::MAX - 1
        );
    }

    #[test]
    fn total_payouts_never_exceed_the_pot() {
        for (no, stakes) in [
            (7u64, vec![1u64, 1, 1]),
            (1, vec![3, 3, 4]),
            (999, vec![1]),
            (10, vec![3, 3, 3]),
        ] {
            let m = market(OUTCOME_YES, stakes.iter().sum(), no);
            let paid: u64 = stakes
                .iter()
                .map(|s| payout(&m, &pos(*s, 0), 150).unwrap())
                .sum();
            assert!(paid <= m.yes_total + m.no_total);
        }
    }

    #[test]
    fn refunds_only_after_the_deadline() {
        let m = market(OUTCOME_OPEN, 5, 5);
        assert!(payout(&m, &pos(2, 3), 199).is_err());
        assert_eq!(payout(&m, &pos(2, 3), 200).unwrap(), 5);
        let v = market(OUTCOME_VOID, 5, 5);
        assert_eq!(payout(&v, &pos(2, 3), 0).unwrap(), 5);
    }
}
