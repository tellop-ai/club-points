//! One test for each promise of the reward points contract: the publish,
//! the owner's give, a member's send, and every refusal, each limit exactly
//! on it and one on each side. No test reaches the network or reads a file.
//! Review round 1 (2026-12-01) shaped t01, t10, t12, t15, t17 and t18. The
//! name-limit tests t02-t04 went when the names stopped being publish values
//! (the owner is the only one, 2026-12-01).
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{storage::Instance as _, Address as _, EnvTestConfig, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
    vec, Env, Event as _, IntoVal, Symbol, Val,
};
use stellar_tokens::fungible::{Mint, Transfer};

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

/// The contract's own refusal `code`, as a call answers it.
fn refusal(code: u32) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(code)
}

/// OpenZeppelin's refusals that these tests meet.
const INSUFFICIENT_BALANCE: u32 = 100;
const MATH_OVERFLOW: u32 = 104;

/// Ledger counts written out here, not taken from the contract, so a change to its constants fails a test.
const ONE_DAY: u32 = 17_280;
const THIRTY_DAYS: u32 = 30 * ONE_DAY;

fn text(e: &Env, value: &str) -> String {
    String::from_str(e, value)
}

/// Publishes the contract with its one value, as Tellop's publish does: no signature is mocked yet.
fn publish(e: &Env, owner: &Address) -> Address {
    e.register(RewardPoints, RewardPointsArgs::__constructor(owner))
}

/// One published contract. No signature is mocked unless a test asks for it.
struct Fixture {
    e: Env,
    owner: Address,
    id: Address,
    points: RewardPointsClient<'static>,
}

impl Fixture {
    fn new() -> Self {
        let e = new_env();
        let owner = Address::generate(&e);
        // Registered first: a constructor that asked for a signature fails here, as at publish.
        let id = publish(&e, &owner);
        let points = RewardPointsClient::new(&e, &id);
        Fixture { e, owner, id, points }
    }

    /// A new member whom the owner gave `amount` points, the owner's signature mocked for that give.
    fn member_with(&self, amount: i128) -> Address {
        let member = Address::generate(&self.e);
        assert!(self.give_signed_by(&self.owner.clone(), &member, amount));
        member
    }

    /// `give(to, amount)` with exactly `signer`'s signature for it: whether it went through.
    fn give_signed_by(&self, signer: &Address, to: &Address, amount: i128) -> bool {
        self.points
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "give",
                    args: (to, amount).into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_give(to, &amount)
            .is_ok()
    }

    /// `transfer(from, to, amount)` with exactly `signer`'s signature for it: whether it went through.
    fn send_signed_by(&self, signer: &Address, from: &Address, to: &Address, amount: i128) -> bool {
        let to_muxed: MuxedAddress = to.clone().into();
        self.points
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.id,
                    fn_name: "transfer",
                    args: (from, to, amount).into_val(&self.e),
                    sub_invokes: &[],
                },
            }])
            .try_transfer(from, &to_muxed, &amount)
            .is_ok()
    }

    fn balance(&self, who: &Address) -> i128 {
        self.points.balance(who)
    }

    fn instance_ttl(&self) -> u32 {
        self.e
            .as_contract(&self.id, || self.e.storage().instance().get_ttl())
    }

    /// The events this contract emitted in the last call (a read is a call too).
    fn own_events(&self) -> soroban_sdk::testutils::ContractEvents {
        self.e.events().all().filter_by_contract(&self.id)
    }
}

// ----------------------------------------------------------------- publishing

#[test]
fn t01_publish_asks_no_signature_and_stores_the_owner_and_the_fixed_names() {
    let e = new_env();
    let owner = Address::generate(&e);
    // Nothing is mocked: a constructor that asked for any signature would fail this register.
    let id = publish(&e, &owner);
    // Checked before any other call, so it is the publish's own list.
    assert!(e.auths().is_empty());
    let points = RewardPointsClient::new(&e, &id);
    // Every read answers with no signature mocked.
    assert_eq!(points.owner(), owner);
    // The names are written out here, not taken from the contract's constants.
    assert_eq!(points.name(), text(&e, "Club points"));
    assert_eq!(points.symbol(), text(&e, "POINTS"));
    assert_eq!(points.decimals(), 0);
    assert_eq!(points.total_supply(), 0);
    assert_eq!(points.balance(&Address::generate(&e)), 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #903)")]
fn t05_the_contract_itself_as_owner_is_refused() {
    let e = new_env();
    let at = Address::generate(&e);
    e.register_at(
        &at,
        RewardPoints,
        RewardPointsArgs::__constructor(&at),
    );
}

// ---------------------------------------------------------------------- give

#[test]
fn t06_the_owner_gives_points_and_each_give_is_one_event() {
    let f = Fixture::new();
    let ada = Address::generate(&f.e);
    assert!(f.give_signed_by(&f.owner.clone(), &ada, 10));
    // Exactly the owner signed exactly this give.
    assert_eq!(
        f.e.auths(),
        std::vec![(
            f.owner.clone(),
            soroban_sdk::testutils::AuthorizedInvocation {
                function: soroban_sdk::testutils::AuthorizedFunction::Contract((
                    f.id.clone(),
                    Symbol::new(&f.e, "give"),
                    (&ada, 10_i128).into_val(&f.e),
                )),
                sub_invocations: std::vec![],
            }
        )]
    );
    // One `mint` event, the token event, carrying the member and the amount.
    assert_eq!(
        f.own_events(),
        std::vec![Mint { to: ada.clone(), amount: 10 }.to_xdr(&f.e, &f.id)]
    );
    assert_eq!(f.balance(&ada), 10);
    assert_eq!(f.points.total_supply(), 10);
    // A second give adds to the first.
    assert!(f.give_signed_by(&f.owner.clone(), &ada, 5));
    assert_eq!(f.balance(&ada), 15);
    assert_eq!(f.points.total_supply(), 15);
}

#[test]
fn t07_a_give_of_one_point_is_kept_and_zero_or_fewer_is_refused() {
    let f = Fixture::new();
    f.e.mock_all_auths();
    let ada = Address::generate(&f.e);
    assert_eq!(f.points.try_give(&ada, &0), Err(Ok(refusal(900))));
    assert_eq!(f.points.try_give(&ada, &-1), Err(Ok(refusal(900))));
    assert_eq!(f.points.try_give(&ada, &i128::MIN), Err(Ok(refusal(900))));
    assert_eq!(f.balance(&ada), 0);
    assert_eq!(f.points.total_supply(), 0);
    f.points.give(&ada, &1);
    assert_eq!(f.balance(&ada), 1);
}

#[test]
fn t08_only_the_owner_gives() {
    let f = Fixture::new();
    let ada = Address::generate(&f.e);
    // No signature at all.
    assert!(f.points.mock_auths(&[]).try_give(&ada, &10).is_err());
    // The member signs a give to themselves.
    assert!(!f.give_signed_by(&ada.clone(), &ada, 10));
    // A stranger signs a give to the member.
    let stranger = Address::generate(&f.e);
    assert!(!f.give_signed_by(&stranger, &ada, 10));
    assert_eq!(f.balance(&ada), 0);
    assert_eq!(f.points.total_supply(), 0);
    // The owner's own signature works.
    assert!(f.give_signed_by(&f.owner.clone(), &ada, 10));
    assert_eq!(f.balance(&ada), 10);
}

#[test]
fn t09_points_to_the_contract_itself_are_refused() {
    let f = Fixture::new();
    f.e.mock_all_auths();
    assert_eq!(f.points.try_give(&f.id, &10), Err(Ok(refusal(904))));
    assert_eq!(f.points.total_supply(), 0);
    let ada = f.member_with(10);
    f.e.mock_all_auths();
    let to_contract: MuxedAddress = f.id.clone().into();
    assert_eq!(f.points.try_transfer(&ada, &to_contract, &1), Err(Ok(refusal(904))));
    assert_eq!(f.balance(&ada), 10);
    assert_eq!(f.balance(&f.id), 0);
}

#[test]
fn t10_no_give_wraps_around_the_largest_total() {
    let f = Fixture::new();
    f.e.mock_all_auths();
    let ada = Address::generate(&f.e);
    let bo = Address::generate(&f.e);
    // One below the largest total, then exactly on it, then one above.
    f.points.give(&ada, &(i128::MAX - 1));
    assert_eq!(f.points.total_supply(), i128::MAX - 1);
    f.points.give(&bo, &1);
    assert_eq!(f.points.total_supply(), i128::MAX);
    assert_eq!(f.points.try_give(&bo, &1), Err(Ok(refusal(MATH_OVERFLOW))));
    assert_eq!(f.balance(&bo), 1);
    assert_eq!(f.points.total_supply(), i128::MAX);
}

// ---------------------------------------------------------------------- send

#[test]
fn t11_a_member_sends_points_and_each_send_is_one_event() {
    let f = Fixture::new();
    let ada = f.member_with(10);
    let bo = Address::generate(&f.e);
    assert!(f.send_signed_by(&ada.clone(), &ada, &bo, 3));
    // Exactly the sender signed exactly this send.
    assert_eq!(f.e.auths().len(), 1);
    assert_eq!(f.e.auths()[0].0, ada);
    // One `transfer` event carrying both members and the amount.
    assert_eq!(
        f.own_events(),
        std::vec![Transfer { from: ada.clone(), to: bo.clone(), amount: 3 }.to_xdr(&f.e, &f.id)]
    );
    assert_eq!(f.balance(&ada), 7);
    assert_eq!(f.balance(&bo), 3);
    // A send moves points; it never makes new ones.
    assert_eq!(f.points.total_supply(), 10);
}

#[test]
fn t12_a_send_up_to_the_balance_goes_and_one_more_is_refused() {
    let f = Fixture::new();
    let ada = f.member_with(10);
    let cy = f.member_with(10);
    f.e.mock_all_auths();
    let bo = Address::generate(&f.e);
    let bo_muxed: MuxedAddress = bo.clone().into();
    // One below the balance.
    f.points.transfer(&ada, &bo_muxed, &9);
    assert_eq!((f.balance(&ada), f.balance(&bo)), (1, 9));
    // One above the balance: refused, no event (checked before any read), and nothing moved.
    assert_eq!(f.points.try_transfer(&cy, &bo_muxed, &11), Err(Ok(refusal(INSUFFICIENT_BALANCE))));
    assert!(f.own_events().events().is_empty());
    assert_eq!((f.balance(&cy), f.balance(&bo)), (10, 9));
    // Exactly the balance.
    f.points.transfer(&cy, &bo_muxed, &10);
    assert_eq!((f.balance(&cy), f.balance(&bo)), (0, 19));
    // Nothing left: even one point is refused.
    assert_eq!(f.points.try_transfer(&cy, &bo_muxed, &1), Err(Ok(refusal(INSUFFICIENT_BALANCE))));
    // A wallet that was never given points cannot send any.
    let dee = Address::generate(&f.e);
    assert_eq!(f.points.try_transfer(&dee, &bo_muxed, &1), Err(Ok(refusal(INSUFFICIENT_BALANCE))));
    assert_eq!(f.points.total_supply(), 20);
}

#[test]
fn t13_a_send_of_zero_or_fewer_is_refused() {
    let f = Fixture::new();
    let ada = f.member_with(10);
    f.e.mock_all_auths();
    let bo: MuxedAddress = Address::generate(&f.e).into();
    assert_eq!(f.points.try_transfer(&ada, &bo, &0), Err(Ok(refusal(900))));
    assert_eq!(f.points.try_transfer(&ada, &bo, &-1), Err(Ok(refusal(900))));
    assert_eq!(f.points.try_transfer(&ada, &bo, &i128::MIN), Err(Ok(refusal(900))));
    f.points.transfer(&ada, &bo, &1);
    assert_eq!(f.balance(&ada), 9);
}

#[test]
fn t14_only_the_member_sends_their_own_points_and_the_owner_cannot_take_them() {
    let f = Fixture::new();
    let ada = f.member_with(10);
    let bo = Address::generate(&f.e);
    let owner_muxed: MuxedAddress = f.owner.clone().into();
    // Nobody signed.
    assert!(f.points.mock_auths(&[]).try_transfer(&ada, &owner_muxed, &5).is_err());
    // Another member signs a send of ada's points to themselves.
    assert!(!f.send_signed_by(&bo.clone(), &ada, &bo, 5));
    // The owner signs a send of ada's points to the owner: there is no take back.
    assert!(!f.send_signed_by(&f.owner.clone(), &ada, &f.owner, 5));
    assert_eq!(f.balance(&ada), 10);
    assert_eq!(f.balance(&f.owner), 0);
    // Ada's own signature works.
    assert!(f.send_signed_by(&ada.clone(), &ada, &bo, 5));
    assert_eq!((f.balance(&ada), f.balance(&bo)), (5, 5));
}

#[test]
fn t15_no_call_burns_takes_back_allows_or_moves_the_ownership() {
    let f = Fixture::new();
    let ada = f.member_with(10);
    let bo = Address::generate(&f.e);
    let e = &f.e;
    // Every signature granted: a call that existed would go through.
    e.mock_all_auths();
    let a = |who: &Address| -> Val { who.into_val(e) };
    let points: Val = 5_i128.into_val(e);
    let ledger: Val = 1_000_u32.into_val(e);
    let hash: Val = soroban_sdk::BytesN::from_array(e, &[0; 32]).into_val(e);
    // A missing call and a real call given the wrong values answer the same error,
    // so each name is tried with every shape OpenZeppelin, an upgrade or a take-back would give it.
    let shapes: std::vec::Vec<soroban_sdk::Vec<Val>> = std::vec![
        vec![e],
        vec![e, a(&ada)],
        vec![e, a(&ada), a(&bo)],
        vec![e, a(&ada), points],
        vec![e, a(&bo), ledger],
        vec![e, a(&ada), a(&bo), points],
        vec![e, a(&bo), a(&ada), points],
        vec![e, a(&ada), a(&bo), points, ledger],
        vec![e, a(&bo), a(&ada), a(&bo), points],
        vec![e, hash],
    ];
    let names = [
        "mint", "burn", "burn_from", "clawback", "take_back", "take", "approve", "allowance", "transfer_from",
        "set_admin", "set_owner", "get_owner", "transfer_ownership", "accept_ownership", "renounce_ownership",
        "upgrade", "migrate", "set_metadata",
    ];
    for name in names {
        for args in &shapes {
            let answer = e.try_invoke_contract::<Val, soroban_sdk::Error>(&f.id, &Symbol::new(e, name), args.clone());
            assert!(answer.is_err(), "the contract answered {name} with {} values", args.len());
        }
    }
    assert_eq!((f.balance(&ada), f.balance(&bo)), (10, 0));
    assert_eq!(f.points.total_supply(), 10);
    assert_eq!(f.points.owner(), f.owner);
}

#[test]
fn t16_the_page_sends_a_plain_wallet_address_and_the_calls_take_it() {
    // The app's library sends every address as a plain address, never a muxed one.
    let f = Fixture::new();
    f.e.mock_all_auths();
    let ada = Address::generate(&f.e);
    let bo = Address::generate(&f.e);
    let give: soroban_sdk::Vec<Val> = vec![&f.e, ada.into_val(&f.e), 10_i128.into_val(&f.e)];
    f.e.invoke_contract::<()>(&f.id, &Symbol::new(&f.e, "give"), give);
    let send: soroban_sdk::Vec<Val> =
        vec![&f.e, ada.into_val(&f.e), bo.into_val(&f.e), 4_i128.into_val(&f.e)];
    f.e.invoke_contract::<()>(&f.id, &Symbol::new(&f.e, "transfer"), send);
    assert_eq!((f.balance(&ada), f.balance(&bo)), (6, 4));
    let read: soroban_sdk::Vec<Val> = vec![&f.e, bo.into_val(&f.e)];
    assert_eq!(f.e.invoke_contract::<i128>(&f.id, &Symbol::new(&f.e, "balance"), read), 4);
}

#[test]
fn t17_publish_and_every_change_keep_the_contract_alive_for_30_days() {
    let f = Fixture::new();
    f.e.mock_all_auths();
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);
    let ada = Address::generate(&f.e);
    let bo: MuxedAddress = Address::generate(&f.e).into();
    // Two days on: the lifetime has dropped below the top-up line.
    let two_days_later = |f: &Fixture| {
        f.e.ledger().set_sequence_number(f.e.ledger().sequence() + 2 * ONE_DAY);
        assert_eq!(f.instance_ttl(), THIRTY_DAYS - 2 * ONE_DAY);
    };
    two_days_later(&f);
    f.points.give(&ada, &10);
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);
    two_days_later(&f);
    f.points.transfer(&ada, &bo, &1);
    assert_eq!(f.instance_ttl(), THIRTY_DAYS);
    // A read changes nothing, so it tops nothing up.
    two_days_later(&f);
    f.points.balance(&ada);
    assert_eq!(f.instance_ttl(), THIRTY_DAYS - 2 * ONE_DAY);
}

#[test]
fn t18_a_refused_call_leaves_no_event_because_the_network_rolls_it_back() {
    // This proves the network's roll-back, not a line of the contract: a refused call keeps nothing.
    let f = Fixture::new();
    let ada = f.member_with(3);
    f.e.mock_all_auths();
    let bo: MuxedAddress = Address::generate(&f.e).into();
    assert!(f.points.try_transfer(&ada, &bo, &4).is_err());
    assert!(f.own_events().events().is_empty());
    assert!(f.points.try_give(&ada, &0).is_err());
    assert!(f.own_events().events().is_empty());
}
