//! Reward points: a club or an event gives points to its members.
//!
//! Only the owner gives points. Members see their points and send their own
//! points to each other, never more than they have. Nobody can take points
//! back from a member: no call moves a member's points without that member's
//! own signature: there is no allowance, no burn, no ownership transfer and no
//! upgrade. The points work like a token, built on OpenZeppelin's fungible
//! token parts (`stellar-tokens`), so each give and each send is a token event
//! (`mint`, `transfer`) on the test network.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, panic_with_error, Address, Env, MuxedAddress, String};
use stellar_access::ownable::{self, OwnableError};
use stellar_macros::only_owner;
use stellar_tokens::fungible::Base;

#[cfg(test)]
mod test;

/// One day of ledgers, at five seconds each (OpenZeppelin's count).
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long the contract's own record stays alive after a change: 30 days.
const KEEP_ALIVE_FOR: u32 = 30 * DAY_IN_LEDGERS;
/// A change tops that lifetime up once 29 days or fewer are left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE_FOR - DAY_IN_LEDGERS;
/// Points are whole numbers: no decimals.
const POINTS_DECIMALS: u32 = 0;
/// The points' name, fixed: the owner is the only publish value, so Tellop's
/// Stellar page asks the person for one thing only.
const POINTS_NAME: &str = "Club points";
/// The points' short name, fixed.
const SHORT_NAME: &str = "POINTS";

/// Every refusal of this contract's own, numbered from 900 so that none reads
/// as the test money's (1 to 15) or OpenZeppelin's (100 and up). A send above
/// the sender's points is OpenZeppelin's `InsufficientBalance` (100).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A give or a send of zero points or fewer.
    AmountNotPositive = 900,
    // 901 and 902 (a bad points name or short name) are retired: the names are fixed.
    /// The owner given at publish is the contract itself, which could never sign a give.
    OwnerIsContract = 903,
    /// Points given or sent to the contract itself could never move again.
    PointsToContract = 904,
}

// This contract stores no record of its own. OpenZeppelin keeps the owner
// (`Owner`), the points' names (`Meta`), every balance (`Balance`) and the
// total (`TotalSupply`). A record added here must carry the app's own word and
// never share one of those names (`docs/stellar/contracts.md` lists them all).

#[contract]
pub struct RewardPoints;

#[contractimpl]
impl RewardPoints {
    /// Runs once, when the contract is published: checks and stores the owner, the one publish value.
    pub fn __constructor(e: &Env, owner: Address) {
        if owner == e.current_contract_address() {
            panic_with_error!(e, Error::OwnerIsContract);
        }
        ownable::set_owner(e, &owner);
        Base::set_metadata(e, POINTS_DECIMALS, String::from_str(e, POINTS_NAME), String::from_str(e, SHORT_NAME));
        keep_alive(e);
    }

    /// Owner only: gives `amount` new points to `to`.
    #[only_owner]
    pub fn give(e: &Env, to: Address, amount: i128) {
        refuse_points_to_contract_or_none(e, &to, amount);
        Base::mint(e, &to, amount);
        keep_alive(e);
    }

    /// The sender only, signing this call: sends `amount` of their own points to `to`, never more than they have.
    pub fn transfer(e: &Env, from: Address, to: MuxedAddress, amount: i128) {
        refuse_points_to_contract_or_none(e, &to.address(), amount);
        Base::transfer(e, &from, &to, amount);
        keep_alive(e);
    }

    /// Anyone: the owner's wallet, the only one that gives points.
    pub fn owner(e: &Env) -> Address {
        ownable::get_owner(e).unwrap_or_else(|| panic_with_error!(e, OwnableError::OwnerNotSet))
    }

    /// Anyone: how many points `id` has.
    pub fn balance(e: &Env, id: Address) -> i128 {
        Base::balance(e, &id)
    }

    /// Anyone: how many points have been given in all.
    pub fn total_supply(e: &Env) -> i128 {
        Base::total_supply(e)
    }

    /// Anyone: the points' decimals, always 0: points are whole numbers.
    pub fn decimals(e: &Env) -> u32 {
        Base::decimals(e)
    }

    /// Anyone: the points' name.
    pub fn name(e: &Env) -> String {
        Base::name(e)
    }

    /// Anyone: the points' short name.
    pub fn symbol(e: &Env) -> String {
        Base::symbol(e)
    }
}

/// Refuses a give or a send of zero points or fewer, and one to the contract itself.
fn refuse_points_to_contract_or_none(e: &Env, to: &Address, amount: i128) {
    if amount <= 0 {
        panic_with_error!(e, Error::AmountNotPositive);
    }
    if *to == e.current_contract_address() {
        panic_with_error!(e, Error::PointsToContract);
    }
}

/// Tops up the contract's own record (the owner, the names and the total) to 30 days.
fn keep_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
}
