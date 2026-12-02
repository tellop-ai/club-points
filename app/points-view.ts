/**
 * What the reward points page shows, decided from what it knows.
 *
 * The page (`points-area.tsx`) finds things out one at a time: the published
 * points' card (name, short name, total given, owner), where the page is
 * showing, whether Varial is in this browser, the connected wallet and its
 * network, that wallet's points, and its test XLM for the small fee (the
 * kit's `loadBalances`, {@link testMoneyState}). {@link cardView} and {@link panelView} turn what is known so far into
 * exactly one thing to show, so every combination is decided here, in one
 * place, and the checks in `tests/` hold it without a browser, a wallet or a
 * network.
 *
 * The rules it keeps:
 *  - Before the points are published, nothing is read from the network as the
 *    page loads. A connected wallet is offered its address to copy and, when
 *    it has none, free test XLM, so the owner's wallet is ready to give.
 *  - Inside Tellop's preview no wallet can run: only the hint to open the app
 *    in a browser, never a button to connect.
 *  - The give form is drawn only for the owner's own wallet: the contract
 *    takes a give from no other wallet, so for anyone else it would always
 *    refuse.
 *  - A send needs at least 1 point; a give or a send needs test XLM for the
 *    small fee, so neither form is drawn until the wallet has some, and free
 *    test XLM is offered first.
 *  - A typed give or send is checked here before the wallet opens: a wallet
 *    address, not the sender's own, a whole number from 1, and for a send no
 *    more than the sender has ({@link checkSend}, {@link checkGive}).
 *  - Every press (give, send, free test XLM) first asks Varial which wallet is
 *    on now (`freighterStatus()`, no window). Another wallet, another network,
 *    or none, and the press stops before anything is prepared: the page goes
 *    back to Connect with the kit's words and forgets the old wallet's points,
 *    test XLM, lines and drafts ({@link pressMayGoOn}, {@link walletPartsReset}).
 *  - A reading again after a success keeps the last good answer if it fails,
 *    so the forms never vanish under a line that says it went through
 *    ({@link keptCard}, {@link keptPoints}, {@link keptTestMoney}).
 *
 * Pure, with no network and no clock.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { formatDecimal } from '../lib/format.js';
import type { WalletStatus } from '../lib/stellar/freighter.ts';
import type { BalancesResult } from '../lib/stellar/horizon.ts';
import { balanceToStroops, formatTestMoney, isAccountAddress } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import type { PointsCardReading, PointsChange, PointsProblem } from '../lib/stellar/reward-points.ts';

import { MOST_POINTS, pointsTextProblemWords, pointsWords, readPointsText } from './points-text.ts';
import type { PointsTextProblem } from './points-text.ts';
import { problemWords } from './stellar-problems.ts';

const ONE = BigInt(1);

/* ------------------------------------------------------------------------ */
/* The points card                                                          */
/* ------------------------------------------------------------------------ */

export type CardView =
  /** Nothing published yet: the club's owner publishes the points. Nothing is read. */
  | { readonly kind: 'not-published' }
  | { readonly kind: 'reading' }
  | {
      readonly kind: 'shown';
      readonly name: string;
      readonly shortName: string;
      readonly total: bigint;
      readonly owner: string;
    }
  /** No contract at the published address: the test network was reset. An ordinary state. */
  | { readonly kind: 'gone' }
  /** The contract's record needs restoring before it answers. An ordinary state. */
  | { readonly kind: 'archived' }
  | { readonly kind: 'problem'; readonly problem: PointsProblem };

/** The card for points that are published (`published`) and read as `reading` (`null`: still being read). */
export function cardView(published: boolean, reading: PointsCardReading | null): CardView {
  if (!published) return { kind: 'not-published' };
  if (reading === null) return { kind: 'reading' };
  if (reading.ok) {
    return { kind: 'shown', name: reading.name, shortName: reading.shortName, total: reading.total, owner: reading.owner };
  }
  if (reading.reason === 'contract-not-found') return { kind: 'gone' };
  if (reading.reason === 'contract-archived') return { kind: 'archived' };
  return { kind: 'problem', problem: reading };
}

/** Whether `address` is the wallet that owns the points, on a card that has been read. */
export function ownsThePoints(card: CardView, address: string): boolean {
  return card.kind === 'shown' && isAccountAddress(address) && card.owner === address;
}

/* ------------------------------------------------------------------------ */
/* The wallet part                                                          */
/* ------------------------------------------------------------------------ */

/** The person's wallet, as far as the page has found out. */
export type WalletState =
  /** Not looked yet: the first paint, on the server and in the browser alike. */
  | { readonly kind: 'checking' }
  /** Inside Tellop's preview, where no wallet can run. */
  | { readonly kind: 'preview' }
  /** No Varial in this browser. */
  | { readonly kind: 'missing' }
  /** Varial is here; not connected on this visit. */
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  /** Waiting for the person to answer Varial. */
  | { readonly kind: 'connecting' }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's points. */
export type PointsState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'known'; readonly points: bigint }
  | { readonly kind: 'problem'; readonly problem: PointsProblem };

/** The connected wallet's test XLM, for the small fee a give or a send costs. */
export type TestMoneyState =
  | { readonly kind: 'reading' }
  /** On the test network, with `testMoney` test XLM ("10000", "12.5"), as `loadBalances` writes it. */
  | { readonly kind: 'funded'; readonly testMoney: string }
  /** Not on the test network yet: no test XLM at all. */
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'problem'; readonly problem: PointsProblem };

/** What the kit's `loadBalances` answered, as the wallet part shows it. */
export function testMoneyState(answer: BalancesResult): TestMoneyState {
  if (!answer.ok) return { kind: 'problem', problem: { ok: false, reason: answer.reason } };
  return answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' };
}

/**
 * The wallet's test XLM for the fee, in words: "Test XLM for the network fee:
 * 10,000" ("10.000" in Turkish). Test XLM, never money. `null` for text that is
 * not an amount.
 */
export function testMoneyWords(testMoney: string, locale: Locale): string | null {
  const stroops = balanceToStroops(testMoney);
  if (stroops === null) return null;
  return t('points.feeMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

export type PanelInput = {
  readonly wallet: WalletState;
  readonly card: CardView;
  /** Read only once a wallet is connected and the points are published; ignored before. */
  readonly points: PointsState;
  /** Read once a wallet is connected, published points or not. */
  readonly testMoney: TestMoneyState;
};

export type PanelView =
  | { readonly kind: 'checking' }
  | { readonly kind: 'preview' }
  | { readonly kind: 'no-wallet' }
  | { readonly kind: 'connect'; readonly busy: boolean; readonly problem: StellarProblem | null }
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | {
      readonly kind: 'wallet';
      readonly address: string;
      /** The wallet's points, once the card is read; `null` before (nothing published, or not read). */
      readonly points: PointsState | null;
      /** The wallet's test XLM, as `loadBalances` answered it. */
      readonly testMoney: TestMoneyState;
      /** Offer free test XLM: the wallet has none for the small fee. Published points or not. */
      readonly needsTestMoney: boolean;
      /** This wallet owns the points. */
      readonly owner: boolean;
      /** The give form: the owner's wallet only, with test XLM for the fee. */
      readonly canGive: boolean;
      /** The send form: at least 1 point and test XLM for the fee. */
      readonly canSend: boolean;
      /** A member with no points now (none given yet, or all sent): say so, and how to get some. */
      readonly noPointsNow: boolean;
    };

/** The one thing the wallet part shows now. */
export function panelView(input: PanelInput): PanelView {
  const { wallet, card } = input;
  switch (wallet.kind) {
    case 'checking':
      return { kind: 'checking' };
    case 'preview':
      return { kind: 'preview' };
    case 'missing':
      return { kind: 'no-wallet' };
    case 'ready':
      return { kind: 'connect', busy: false, problem: wallet.problem };
    case 'connecting':
      return { kind: 'connect', busy: true, problem: null };
    case 'wrong-network':
      return { kind: 'wrong-network', address: wallet.address, busy: wallet.busy };
    case 'connected': {
      const shown = card.kind === 'shown';
      const owner = ownsThePoints(card, wallet.address);
      const feeReady = shown && input.testMoney.kind === 'funded';
      const known = shown && input.points.kind === 'known' ? input.points.points : null;
      return {
        kind: 'wallet',
        address: wallet.address,
        points: shown ? input.points : null,
        testMoney: input.testMoney,
        needsTestMoney: input.testMoney.kind === 'not-funded',
        owner,
        canGive: owner && feeReady,
        canSend: feeReady && known !== null && known >= ONE,
        noPointsNow: !owner && known !== null && known < ONE,
      };
    }
  }
}

/* ------------------------------------------------------------------------ */
/* Every press: the wallet Varial has on now, and what a change forgets      */
/* ------------------------------------------------------------------------ */

/** Whether a press may go on; if not, the wallet state the page goes back to. */
export type PressCheck = { readonly ok: true } | { readonly ok: false; readonly wallet: WalletState };

/**
 * Whether a press for `connected`, the wallet this page connected, may go on,
 * given what Varial says now (`freighterStatus()`). Anything but that same
 * wallet, connected and on the test network, goes back to Connect with the
 * kit's words for the case: Varial gone, Varial locked or no longer allowing
 * this app, another account, another network.
 */
export function pressMayGoOn(connected: string, now: WalletStatus): PressCheck {
  if (!now.available) return { ok: false, wallet: { kind: 'ready', problem: 'wallet-missing' } };
  if (!now.connected) return { ok: false, wallet: { kind: 'ready', problem: 'wallet-error' } };
  if (now.address !== connected) return { ok: false, wallet: { kind: 'ready', problem: 'wrong-account' } };
  if (now.network !== 'testnet') return { ok: false, wallet: { kind: 'ready', problem: 'wrong-network' } };
  return { ok: true };
}

/** How a give, a send or getting test XLM ended. `hash` is set when it is, or may be, on the network. */
export type Outcome =
  | { readonly ok: true; readonly hash: string | null; readonly words: string }
  | { readonly ok: false; readonly problem: PointsProblem; readonly hash: string | null };

/** What the wallet part holds about one connected wallet. */
export type WalletParts = {
  readonly points: PointsState;
  readonly testMoney: TestMoneyState;
  readonly fundingOutcome: Outcome | null;
  readonly giveOutcome: Outcome | null;
  readonly sendOutcome: Outcome | null;
};

/**
 * What the wallet part holds once the wallet changes (a press found another
 * one, or the person pressed Connect again): nothing of the old wallet. Its
 * forms' drafts go too: the forms are drawn only for a connected wallet, and
 * the page goes back to Connect.
 */
export function walletPartsReset(): WalletParts {
  return Object.freeze({
    points: Object.freeze({ kind: 'reading' }),
    testMoney: Object.freeze({ kind: 'reading' }),
    fundingOutcome: null,
    giveOutcome: null,
    sendOutcome: null,
  });
}

/** How an outcome line looks: went through, may still go through (a status, not a failure), or did not. */
export type OutcomeLook = 'confirmed' | 'may-still-go-through' | 'failed';

export function outcomeLook(outcome: Outcome): OutcomeLook {
  if (outcome.ok) return 'confirmed';
  return outcome.problem.reason === 'still-pending' ? 'may-still-go-through' : 'failed';
}

/**
 * Whether a finished give or send clears the typed points: after one that went
 * through, and after one that may still go through, so the same give is not
 * one press away from going through twice. A refused one keeps them to correct.
 */
export function clearsAmount(change: PointsChange): boolean {
  return change.ok || change.reason === 'still-pending';
}

/* ------------------------------------------------------------------------ */
/* Reading again after a success                                            */
/* ------------------------------------------------------------------------ */

/** `next`, unless this is a reading again (`keep`) that failed after a good answer: then the good answer stays. */
function keptIfGood<T>(last: T, next: T, keep: boolean, good: (value: T) => boolean): T {
  return keep && !good(next) && good(last) ? last : next;
}

/** The card after a reading again: a failed one keeps the last good card. */
export function keptCard(last: PointsCardReading | null, next: PointsCardReading, keep: boolean): PointsCardReading | null {
  return keptIfGood<PointsCardReading | null>(last, next, keep, (value) => value !== null && value.ok);
}

/** The wallet's points after a reading again: a failed one keeps the last known points. */
export function keptPoints(last: PointsState, next: PointsState, keep: boolean): PointsState {
  return keptIfGood(last, next, keep, (value) => value.kind === 'known');
}

/** The wallet's test XLM after a reading again: a failed one keeps the last answer. */
export function keptTestMoney(last: TestMoneyState, next: TestMoneyState, keep: boolean): TestMoneyState {
  return keptIfGood(last, next, keep, (value) => value.kind === 'funded' || value.kind === 'not-funded');
}

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/* ------------------------------------------------------------------------ */
/* Checking a give or a send before the wallet opens                        */
/* ------------------------------------------------------------------------ */

/** Why the typed wallet address cannot be used. */
export type RecipientProblem = 'empty' | 'not-an-address' | 'own-wallet';

/** Why the typed points cannot be used. */
export type AmountProblem = PointsTextProblem | 'more-than-you-have';

export type ChangeCheck =
  | { readonly ok: true; readonly to: string; readonly points: bigint }
  | { readonly ok: false; readonly to: RecipientProblem | null; readonly points: AmountProblem | null };

function recipientProblem(from: string, to: string): RecipientProblem | null {
  if (to === '') return 'empty';
  if (!isAccountAddress(to)) return 'not-an-address';
  return to === from ? 'own-wallet' : null;
}

function checked(to: string, toProblem: RecipientProblem | null, points: bigint | null, pointsProblem: AmountProblem | null): ChangeCheck {
  if (toProblem === null && pointsProblem === null && points !== null) return { ok: true, to, points };
  return { ok: false, to: toProblem, points: pointsProblem };
}

/**
 * A member's send from `from`: to another wallet address, a whole number of
 * points from 1 up to `have`, the points the member has now.
 */
export function checkSend(from: string, typedTo: string, typedPoints: string, have: bigint): ChangeCheck {
  const to = typedTo.trim();
  const typed = readPointsText(typedPoints);
  let pointsProblem: AmountProblem | null = typed.ok ? null : typed.problem;
  // More than the reader's top is also more than any member has, unless one has more than that.
  if (pointsProblem === 'too-large' && have < MOST_POINTS) pointsProblem = 'more-than-you-have';
  if (typed.ok && typed.points > have) pointsProblem = 'more-than-you-have';
  return checked(to, recipientProblem(from, to), typed.ok ? typed.points : null, pointsProblem);
}

/** The owner's give from `from`: to another wallet address, a whole number of points from 1 up to the reader's top. */
export function checkGive(from: string, typedTo: string, typedPoints: string): ChangeCheck {
  const to = typedTo.trim();
  const typed = readPointsText(typedPoints);
  return checked(to, recipientProblem(from, to), typed.ok ? typed.points : null, typed.ok ? null : typed.problem);
}

/** The words for a typed wallet address that cannot be used. */
export function recipientProblemWords(problem: RecipientProblem, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('points.toEmpty', locale);
    case 'not-an-address':
      return problemWords('invalid-address', locale);
    case 'own-wallet':
      return t('points.toYourself', locale);
  }
}

/** The words for typed points that cannot be used; `have` is the member's points, for a send. */
export function amountProblemWords(problem: AmountProblem, have: bigint, locale: Locale): string {
  if (problem === 'more-than-you-have') return t('points.moreThanYouHave', locale, { count: pointsWords(have, locale) });
  return pointsTextProblemWords(problem, locale);
}

/* ------------------------------------------------------------------------ */
/* This visit's gives and sends                                             */
/* ------------------------------------------------------------------------ */

/** One give or send this browser made since the page opened, confirmed by the network. Nothing is stored. */
export type VisitEntry = {
  readonly kind: 'give' | 'send';
  readonly to: string;
  readonly points: bigint;
  /** Its reference on the network, for its Stellar Expert link. */
  readonly hash: string;
};

/** How many of this visit's gives and sends the list keeps: the newest. */
export const MOST_VISIT_ENTRIES = 20;

/** The visit's list with `entry` added first, keeping the newest {@link MOST_VISIT_ENTRIES}. */
export function addToVisit(list: readonly VisitEntry[], entry: VisitEntry): readonly VisitEntry[] {
  return Object.freeze([entry, ...list].slice(0, MOST_VISIT_ENTRIES));
}

/** One line of the visit's list in words: "You gave 10 points to GABC…WXYZ." */
export function visitWords(entry: VisitEntry, locale: Locale): string {
  const values = { count: pointsWords(entry.points, locale), to: shortAddress(entry.to) };
  return entry.kind === 'give' ? t('points.visitGave', locale, values) : t('points.visitSent', locale, values);
}
