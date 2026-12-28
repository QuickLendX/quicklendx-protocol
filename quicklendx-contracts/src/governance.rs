//! Governance trait abstraction for the QuickLendX protocol.
//!
//! Provides the [`Governable`] trait so that any contract module can plug in
//! a consistent proposal/voting/execution lifecycle without reimplementing
//! voting logic from scratch.
//!
//! # Design
//!
//! The trait is intentionally minimal: each method has a clear single
//! responsibility, and the storage keys are namespaced by `proposal_id` so
//! multiple active proposals can coexist.
//!
//! # `#![no_std]` discipline
//!
//! This module uses only `soroban_sdk` primitives; no `std::` types are
//! introduced.  All collections are `soroban_sdk::Vec` / `soroban_sdk::Map`.

use soroban_sdk::{contracttype, symbol_short, Address, BytesN, Env, Symbol, Vec};

use crate::errors::QuickLendXError;

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

/// On-chain status of a governance proposal.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalStatus {
    /// Proposal has been submitted and is open for voting.
    Active,
    /// Quorum reached and more votes in favour than against; ready to execute.
    Passed,
    /// Voting closed with insufficient support or quorum not met.
    Rejected,
    /// Proposal was executed on-chain after passing.
    Executed,
    /// Proposal was cancelled by its proposer or an admin before execution.
    Cancelled,
}

/// A single governance proposal stored on-chain.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Proposal {
    /// Unique 32-byte identifier (derived by the caller / SDK).
    pub id: BytesN<32>,
    /// Address that submitted the proposal.
    pub proposer: Address,
    /// Accumulated votes in favour.
    pub votes_for: u64,
    /// Accumulated votes against.
    pub votes_against: u64,
    /// Ledger sequence after which no more votes are accepted.
    pub voting_ends_at_ledger: u32,
    /// Current lifecycle status.
    pub status: ProposalStatus,
}

// ---------------------------------------------------------------------------
// Storage key helpers
// ---------------------------------------------------------------------------

fn proposal_key(proposal_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("gov_prop"), proposal_id.clone())
}

/// Returns the persistent-storage key for a voter's vote on a proposal.
fn vote_key(proposal_id: &BytesN<32>, voter: &Address) -> (Symbol, BytesN<32>, Address) {
    (symbol_short!("gov_vot"), proposal_id.clone(), voter.clone())
}

/// Returns the instance-storage key for the list of open proposal IDs.
fn open_proposals_list_key() -> Symbol {
    symbol_short!("gov_open")
}

/// Maximum number of concurrently open proposals.
const MAX_OPEN_PROPOSALS: u32 = 100;

fn get_open_proposal_ids(env: &Env) -> Vec<BytesN<32>> {
    env.storage()
        .instance()
        .get(&open_proposals_list_key())
        .unwrap_or_else(|| Vec::new(env))
}

fn set_open_proposal_ids(env: &Env, ids: &Vec<BytesN<32>>) {
    env.storage()
        .instance()
        .set(&open_proposals_list_key(), ids);
}

fn get_proposal_persistent(env: &Env, proposal_id: &BytesN<32>) -> Result<Proposal, QuickLendXError> {
    env.storage()
        .persistent()
        .get(&proposal_key(proposal_id))
        .ok_or(QuickLendXError::StorageKeyNotFound)
}

fn set_proposal_persistent(env: &Env, proposal: &Proposal) {
    env.storage()
        .persistent()
        .set(&proposal_key(&proposal.id), proposal);
    // Extend TTL so proposal storage persists through voting window
    env.storage()
        .persistent()
        .extend_ttl(&proposal_key(&proposal.id), 1_000_000, 1_000_000);
}

/// Enforces that no governance proposal is currently active.
/// Used to guard destructive operations against bypassing pending governance proposals.
/// Window-aware: only counts proposals whose voting_ends_at_ledger has not passed.
/// Expired proposals are pruned lazily.
pub fn require_no_open_governance_proposal(env: &Env) -> Result<(), QuickLendXError> {
    // Lazily prune expired proposals and count only active window ones
    let open_ids = get_open_proposal_ids(env);
    let current_ledger = env.ledger().sequence();
    let mut active_ids = Vec::new(env);
    let mut modified = false;

    for id in open_ids.iter() {
        let is_active = get_proposal_persistent(env, &id)
            .map(|proposal| current_ledger <= proposal.voting_ends_at_ledger)
            .unwrap_or(false);
        if is_active {
            active_ids.push_back(id);
        } else {
            modified = true;
        }
    }

    if modified {
        set_open_proposal_ids(env, &active_ids);
    }

    if active_ids.len() > 0 {
        return Err(QuickLendXError::PendingGovernanceProposal);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Governance trait
// ---------------------------------------------------------------------------

/// Pluggable governance interface.
///
/// Implement this trait on a unit struct (or directly in a contract module) to
/// give a contract a consistent proposal/vote/execute lifecycle without
/// duplicating vote-counting, quorum, or status-transition logic.
///
/// # Implementor responsibilities
///
/// - Provide `quorum()` and `voting_period_ledgers()` to express the protocol's
///   governance parameters in a single place.
/// - Provide `execute_proposal()` to perform the on-chain action once a
///   proposal has passed; the default methods guard against calling it on an
///   un-passed proposal.
///
/// # Default methods
///
/// `submit_proposal`, `cast_vote`, `finalize_proposal`, and `run_proposal` are
/// fully implemented here; implementors only need to supply the four required
/// methods below.
pub trait Governable {
    /// Minimum combined vote count (`votes_for + votes_against`) required for
    /// a proposal to be considered valid.
    fn quorum() -> u64;

    /// Number of ledgers the voting window stays open after `submit_proposal`.
    fn voting_period_ledgers() -> u32;

    /// Perform the on-chain action described by `proposal_id`.
    ///
    /// Called automatically by `run_proposal` after verifying the proposal
    /// status is `Passed`.  Implementations must be idempotent where possible.
    fn execute_proposal(env: &Env, proposal_id: &BytesN<32>) -> Result<(), QuickLendXError>;

    /// Check if an address is eligible to propose.
    ///
    /// Default: admin-only. Implementors must opt in to a wider electorate
    /// by overriding this method and checking governance rules.
    fn can_propose(env: &Env, _addr: &Address) -> bool {
        match crate::admin::AdminStorage::get_admin(env) {
            Some(admin) => admin == *_addr,
            None => true,
        }
    }

    /// Check if an address is eligible to vote.
    ///
    /// Default: deny-all. Implementors must override this method to define
    /// voting eligibility (e.g., KYC tier, stake, role membership).
    fn can_vote(env: &Env, _addr: &Address, _proposal_id: &BytesN<32>) -> bool {
        let _ = env; // silence unused warning
        let _ = _addr;
        let _ = _proposal_id;
        false
    }

    // ------------------------------------------------------------------
    // Default implementations — override only if the protocol requires it
    // ------------------------------------------------------------------

    /// Submit a new proposal.
    ///
    /// Stores the proposal in persistent storage keyed by `proposal_id`.
    /// Maintains a bounded list of open proposal IDs.
    /// Returns `OperationNotAllowed` if a proposal with the same id already
    /// exists (idempotency guard) or if the open-proposal cap is reached.
    fn submit_proposal(
        env: &Env,
        proposer: &Address,
        proposal_id: BytesN<32>,
    ) -> Result<Proposal, QuickLendXError> {
        proposer.require_auth();

        if !Self::can_propose(env, proposer) {
            return Err(QuickLendXError::Unauthorized);
        }

        if get_proposal_persistent(env, &proposal_id).is_ok() {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        // Check open proposals cap
        let mut open_ids = get_open_proposal_ids(env);
        if open_ids.len() >= MAX_OPEN_PROPOSALS {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        let voting_ends_at_ledger = env
            .ledger()
            .sequence()
            .saturating_add(Self::voting_period_ledgers());

        let proposal = Proposal {
            id: proposal_id.clone(),
            proposer: proposer.clone(),
            votes_for: 0,
            votes_against: 0,
            voting_ends_at_ledger,
            status: ProposalStatus::Active,
        };

        set_proposal_persistent(env, &proposal);

        // Add to open proposals list
        open_ids.push_back(proposal_id);
        set_open_proposal_ids(env, &open_ids);

        Ok(proposal)
    }

    /// Cast a vote on an active proposal.
    ///
    /// - `in_favour`: `true` → vote for, `false` → vote against.
    /// - Returns `InvalidStatus` if the proposal is not `Active`.
    /// - Returns `OperationNotAllowed` if the voting window has closed or the
    ///   caller has already voted.
    fn cast_vote(
        env: &Env,
        voter: &Address,
        proposal_id: &BytesN<32>,
        in_favour: bool,
    ) -> Result<(), QuickLendXError> {
        voter.require_auth();

        if !Self::can_vote(env, voter, proposal_id) {
            return Err(QuickLendXError::Unauthorized);
        }

        let mut proposal: Proposal = get_proposal_persistent(env, proposal_id)?;

        if proposal.status != ProposalStatus::Active {
            return Err(QuickLendXError::InvalidStatus);
        }
        if env.ledger().sequence() > proposal.voting_ends_at_ledger {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        // Double-vote guard: check persistent vote key for this voter
        let vote_key = vote_key(proposal_id, voter);
        if env.storage().persistent().has(&vote_key) {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        // Record the vote in persistent storage
        let vote_marker = ();
        env.storage().persistent().set(&vote_key, &vote_marker);
        env.storage()
            .persistent()
            .extend_ttl(&vote_key, 1_000_000, 1_000_000);

        if in_favour {
            proposal.votes_for = proposal.votes_for.saturating_add(1);
        } else {
            proposal.votes_against = proposal.votes_against.saturating_add(1);
        }
        set_proposal_persistent(env, &proposal);

        Ok(())
    }

    /// Close voting and set the final `Passed` / `Rejected` status.
    ///
    /// May be called by anyone after the voting window closes.  Returns
    /// `OperationNotAllowed` if the window is still open or the proposal is
    /// not `Active`.
    fn finalize_proposal(
        env: &Env,
        proposal_id: &BytesN<32>,
    ) -> Result<ProposalStatus, QuickLendXError> {
        let mut proposal: Proposal = get_proposal_persistent(env, proposal_id)?;

        if proposal.status != ProposalStatus::Active {
            return Err(QuickLendXError::InvalidStatus);
        }
        if env.ledger().sequence() <= proposal.voting_ends_at_ledger {
            return Err(QuickLendXError::OperationNotAllowed);
        }

        let total = proposal.votes_for.saturating_add(proposal.votes_against);
        let passed = total >= Self::quorum() && proposal.votes_for > proposal.votes_against;

        proposal.status = if passed {
            ProposalStatus::Passed
        } else {
            ProposalStatus::Rejected
        };

        set_proposal_persistent(env, &proposal);

        // Remove from open proposals list
        let open_ids = get_open_proposal_ids(env);
        let mut remaining = Vec::new(env);
        for id in open_ids.iter() {
            if id != *proposal_id {
                remaining.push_back(id);
            }
        }
        set_open_proposal_ids(env, &remaining);

        Ok(proposal.status)
    }

    /// Execute a passed proposal.
    ///
    /// Calls `finalize_proposal` if the status is still `Active`, then
    /// delegates to [`Self::execute_proposal`] and marks the proposal
    /// `Executed`.  Returns `InvalidStatus` if the proposal is not `Passed`.
    fn run_proposal(env: &Env, proposal_id: &BytesN<32>) -> Result<(), QuickLendXError> {
        let mut proposal: Proposal = get_proposal_persistent(env, proposal_id)?;

        // Auto-finalize if still active and window closed.
        if proposal.status == ProposalStatus::Active
            && env.ledger().sequence() > proposal.voting_ends_at_ledger
        {
            Self::finalize_proposal(env, proposal_id)?;
            proposal = get_proposal_persistent(env, proposal_id)?;
        }

        if proposal.status != ProposalStatus::Passed {
            return Err(QuickLendXError::InvalidStatus);
        }

        Self::execute_proposal(env, proposal_id)?;

        proposal.status = ProposalStatus::Executed;
        set_proposal_persistent(env, &proposal);

        Ok(())
    }

    /// Cancel a proposal before it has been executed.
    ///
    /// Only the proposer may cancel an Active or Passed proposal. Active
    /// proposals are removed from the open-proposal count; terminal proposals
    /// cannot be cancelled a second time.
    fn cancel_proposal(
        env: &Env,
        proposer: &Address,
        proposal_id: &BytesN<32>,
    ) -> Result<(), QuickLendXError> {
        proposer.require_auth();
        let mut proposal: Proposal = get_proposal_persistent(env, proposal_id)?;
        if proposal.proposer != *proposer {
            return Err(QuickLendXError::Unauthorized);
        }
        match proposal.status {
            ProposalStatus::Active => {
                // Remove from open proposals list
                let open_ids = get_open_proposal_ids(env);
                let mut remaining = Vec::new(env);
                for id in open_ids.iter() {
                    if id != *proposal_id {
                        remaining.push_back(id);
                    }
                }
                set_open_proposal_ids(env, &remaining);
            }
            ProposalStatus::Passed => {}
            _ => return Err(QuickLendXError::InvalidStatus),
        }
        proposal.status = ProposalStatus::Cancelled;
        set_proposal_persistent(env, &proposal);
        Ok(())
    }

    /// Read the current state of a proposal without mutating anything.
    fn get_proposal(env: &Env, proposal_id: &BytesN<32>) -> Result<Proposal, QuickLendXError> {
        get_proposal_persistent(env, proposal_id)
    }
}

/// Guard to reject stale governance-proposal references.
///
/// Compares a user-provided proposal reference (`gp`) against the on-chain proposal state (`current`).
/// Returns `QuickLendXError::InvalidStatus` if they do not match.
pub fn require_matching_governance_proposal(
    gp: &Proposal,
    current: &Proposal,
) -> Result<(), QuickLendXError> {
    if gp.id != current.id
        || gp.proposer != current.proposer
        || gp.votes_for != current.votes_for
        || gp.votes_against != current.votes_against
        || gp.voting_ends_at_ledger != current.voting_ends_at_ledger
        || gp.status != current.status
    {
        return Err(QuickLendXError::InvalidStatus);
    }
    Ok(())
}
