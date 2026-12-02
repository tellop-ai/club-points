/**
 * The reward points page, checked without a browser, a wallet or a network.
 *
 * The page reads typed points in `app/points-text.ts` and decides what to show
 * in `app/points-view.ts`, both pure, so these checks call them with typed text
 * and made-up states: the points reader at each of its edges, the checks a give
 * and a send pass before the wallet opens, that the give form is drawn for the
 * owner's wallet only, the card's states, the words for each refusal number,
 * this visit's list, what a press does when Varial has another wallet on now,
 * what that change forgets, how a change that may still go through looks, and
 * that a reading again after a success keeps the last good answer.
 *
 * Expected words are looked up in `lib/i18n/locales/`, never written here. The
 * last checks hold the page's own words: every key its files look up exists in
 * both languages, translated, with no word for how Stellar works inside, and no
 * word but the "nobody audited this contract" line that speaks of checking.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { MOST_POINTS, pointsNumber, pointsProblemWords, pointsTextProblemWords, pointsWords, readPointsText } from '../app/points-text.ts';
import {
  MOST_VISIT_ENTRIES,
  addToVisit,
  amountProblemWords,
  cardView,
  checkGive,
  checkSend,
  clearsAmount,
  keptCard,
  keptPoints,
  keptTestMoney,
  outcomeLook,
  ownsThePoints,
  panelView,
  pressMayGoOn,
  recipientProblemWords,
  shortAddress,
  visitWords,
  walletPartsReset,
} from '../app/points-view.ts';
import { problemWords } from '../app/stellar-problems.ts';
import { MESSAGES, t } from '../lib/i18n/index.js';

import { CONTRACT_ID, FRIEND, WALLET, testAccount } from './fixtures/stellar/fake-network.mjs';

const OWNER = WALLET.publicKey();
const MEMBER = FRIEND.publicKey();
const OTHER = testAccount(4).publicKey();
const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------------------ */
/* Typed points                                                             */
/* ------------------------------------------------------------------------ */

function pointsOf(typed) {
  const reading = readPointsText(typed);
  return reading.ok ? reading.points : reading.problem;
}

test('typed points are a whole number from 1 up to the top, each edge exactly on it and one on each side', () => {
  assert.equal(MOST_POINTS, BigInt('1000000000000'));
  assert.equal(pointsOf('0'), 'below-one');
  assert.equal(pointsOf('1'), BigInt(1));
  assert.equal(pointsOf('2'), BigInt(2));
  assert.equal(pointsOf('999999999999'), BigInt('999999999999'));
  assert.equal(pointsOf('1000000000000'), MOST_POINTS);
  assert.equal(pointsOf('1000000000001'), 'too-large');
  assert.equal(pointsOf('9999999999999'), 'too-large');
  assert.equal(pointsOf('10000000000000'), 'too-large');
  assert.equal(pointsOf('123456789012345678901234567890'), 'too-large');
});

test('typed points are digits only: no sign, no decimals, no separators, no 0 in front', () => {
  assert.equal(pointsOf(''), 'empty');
  assert.equal(pointsOf('   '), 'empty');
  assert.equal(pointsOf(' 12 '), BigInt(12));
  for (const negative of ['-1', '−5', '–3', '-0']) assert.equal(pointsOf(negative), 'below-one', negative);
  assert.equal(pointsOf('00'), 'below-one');
  for (const leading of ['01', '05', '0010']) assert.equal(pointsOf(leading), 'leading-zero', leading);
  for (const odd of ['+5', '1.5', '1,5', '1.000', '1,000', '1 000', '10.', '1e3', 'ten', '٣', '１２', '0x10', 'Infinity']) {
    assert.equal(pointsOf(odd), 'not-whole', JSON.stringify(odd));
  }
});

test('points are shown with the reader’s grouping, and "1 point" is said as one', () => {
  assert.equal(pointsNumber(BigInt(1250), 'en'), '1,250');
  assert.equal(pointsNumber(BigInt(1250), 'tr'), '1.250');
  assert.equal(pointsNumber(MOST_POINTS, 'en'), '1,000,000,000,000');
  assert.equal(pointsNumber(BigInt(0), 'tr'), '0');
  for (const locale of ['en', 'tr']) {
    assert.equal(pointsWords(BigInt(1), locale), t('points.countOne', locale, { count: '1' }));
    assert.equal(pointsWords(BigInt(0), locale), t('points.countMany', locale, { count: '0' }));
    assert.equal(pointsWords(BigInt(2), locale), t('points.countMany', locale, { count: '2' }));
    assert.equal(pointsWords(BigInt(1250), locale), t('points.countMany', locale, { count: pointsNumber(BigInt(1250), locale) }));
  }
  assert.notEqual(MESSAGES.en['points.countOne'], MESSAGES.en['points.countMany'], 'English says "1 point" apart from "2 points"');
});

test('every problem with typed points has its own words, the top written the reader’s way', () => {
  const problems = ['empty', 'not-whole', 'leading-zero', 'below-one', 'too-large'];
  for (const locale of ['en', 'tr']) {
    const seen = new Set();
    for (const problem of problems) {
      const words = pointsTextProblemWords(problem, locale);
      assert.ok(words.trim().length > 0 && !/^points\./u.test(words), `${locale} ${problem}`);
      seen.add(words);
    }
    assert.equal(seen.size, problems.length, `${locale}: two problems share words`);
    assert.ok(pointsTextProblemWords('too-large', locale).includes(pointsNumber(MOST_POINTS, locale)), locale);
  }
});

/* ------------------------------------------------------------------------ */
/* A send and a give, checked before the wallet opens                       */
/* ------------------------------------------------------------------------ */

test('a send is at least 1 point and at most what the member has, each edge exactly on it and one on each side', () => {
  const have = BigInt(5);
  assert.deepEqual(checkSend(MEMBER, OTHER, '0', have), { ok: false, to: null, points: 'below-one' });
  assert.deepEqual(checkSend(MEMBER, OTHER, '1', have), { ok: true, to: OTHER, points: BigInt(1) });
  assert.deepEqual(checkSend(MEMBER, OTHER, '4', have), { ok: true, to: OTHER, points: BigInt(4) });
  assert.deepEqual(checkSend(MEMBER, OTHER, '5', have), { ok: true, to: OTHER, points: BigInt(5) });
  assert.deepEqual(checkSend(MEMBER, OTHER, '6', have), { ok: false, to: null, points: 'more-than-you-have' });
  // Past the reader's top is more than any member here has: said as such, never as the top.
  assert.deepEqual(checkSend(MEMBER, OTHER, '1000000000001', have), { ok: false, to: null, points: 'more-than-you-have' });
  const rich = MOST_POINTS + BigInt(10);
  assert.deepEqual(checkSend(MEMBER, OTHER, '1000000000000', rich), { ok: true, to: OTHER, points: MOST_POINTS });
  assert.deepEqual(checkSend(MEMBER, OTHER, '1000000000001', rich), { ok: false, to: null, points: 'too-large' });
});

test('a send goes to another wallet address: not empty, not the sender’s own, not something else', () => {
  const have = BigInt(5);
  assert.deepEqual(checkSend(MEMBER, '', '1', have), { ok: false, to: 'empty', points: null });
  assert.deepEqual(checkSend(MEMBER, '   ', '1', have), { ok: false, to: 'empty', points: null });
  assert.deepEqual(checkSend(MEMBER, MEMBER, '1', have), { ok: false, to: 'own-wallet', points: null });
  assert.deepEqual(checkSend(MEMBER, ` ${MEMBER} `, '1', have), { ok: false, to: 'own-wallet', points: null });
  assert.deepEqual(checkSend(MEMBER, ` ${OTHER} `, '1', have), { ok: true, to: OTHER, points: BigInt(1) });
  for (const odd of [OTHER.toLowerCase(), `${OTHER.slice(0, -1)}A`, OTHER.slice(1), CONTRACT_ID, 'the owner']) {
    assert.deepEqual(checkSend(MEMBER, odd, '1', have), { ok: false, to: 'not-an-address', points: null }, odd);
  }
  // Both problems at once are both told, so the person fixes them in one go.
  assert.deepEqual(checkSend(MEMBER, MEMBER, '0', have), { ok: false, to: 'own-wallet', points: 'below-one' });
});

test('a give has no upper limit but the reader’s top, and the same address checks', () => {
  assert.deepEqual(checkGive(OWNER, MEMBER, '0'), { ok: false, to: null, points: 'below-one' });
  assert.deepEqual(checkGive(OWNER, MEMBER, '1'), { ok: true, to: MEMBER, points: BigInt(1) });
  assert.deepEqual(checkGive(OWNER, MEMBER, '10'), { ok: true, to: MEMBER, points: BigInt(10) });
  assert.deepEqual(checkGive(OWNER, MEMBER, '1000000000000'), { ok: true, to: MEMBER, points: MOST_POINTS });
  assert.deepEqual(checkGive(OWNER, MEMBER, '1000000000001'), { ok: false, to: null, points: 'too-large' });
  assert.deepEqual(checkGive(OWNER, MEMBER, '1.5'), { ok: false, to: null, points: 'not-whole' });
  assert.deepEqual(checkGive(OWNER, OWNER, '10'), { ok: false, to: 'own-wallet', points: null });
  assert.deepEqual(checkGive(OWNER, CONTRACT_ID, '10'), { ok: false, to: 'not-an-address', points: null });
  assert.deepEqual(checkGive(OWNER, '', ''), { ok: false, to: 'empty', points: 'empty' });
});

test('every address and points problem has its own words, and "more than you have" says how many', () => {
  for (const locale of ['en', 'tr']) {
    assert.equal(recipientProblemWords('not-an-address', locale), problemWords('invalid-address', locale));
    assert.equal(recipientProblemWords('empty', locale), t('points.toEmpty', locale));
    assert.equal(recipientProblemWords('own-wallet', locale), t('points.toYourself', locale));
    const have = BigInt(1250);
    assert.equal(amountProblemWords('more-than-you-have', have, locale), t('points.moreThanYouHave', locale, { count: pointsWords(have, locale) }));
    assert.equal(amountProblemWords('below-one', have, locale), pointsTextProblemWords('below-one', locale));
  }
});

/* ------------------------------------------------------------------------ */
/* The card and the wallet part                                             */
/* ------------------------------------------------------------------------ */

const CARD_READING = Object.freeze({ ok: true, name: 'Robotics club points', shortName: 'ROBO', total: BigInt(40), owner: OWNER });
const SHOWN = cardView(true, CARD_READING);

test('the card follows the record and the reading: nothing read before publishing, ordinary states in words after', () => {
  assert.deepEqual(cardView(false, null), { kind: 'not-published' });
  assert.deepEqual(cardView(false, CARD_READING), { kind: 'not-published' }, 'a reading never counts without a record');
  assert.deepEqual(cardView(true, null), { kind: 'reading' });
  assert.deepEqual(SHOWN, { kind: 'shown', name: 'Robotics club points', shortName: 'ROBO', total: BigInt(40), owner: OWNER });
  assert.deepEqual(cardView(true, { ok: false, reason: 'contract-not-found' }), { kind: 'gone' });
  assert.deepEqual(cardView(true, { ok: false, reason: 'contract-archived' }), { kind: 'archived' });
  assert.deepEqual(cardView(true, { ok: false, reason: 'unreachable' }), { kind: 'problem', problem: { ok: false, reason: 'unreachable' } });
});

const connected = (address) => ({ kind: 'connected', address });
const known = (count) => ({ kind: 'known', points: BigInt(count) });
const FUNDED = { kind: 'funded', testMoney: '10000' };

function walletView(overrides) {
  return panelView({ wallet: connected(MEMBER), card: SHOWN, points: known(3), testMoney: FUNDED, ...overrides });
}

test('the give form is drawn for the owner’s wallet only, and only with test XLM for the fee', () => {
  const owner = walletView({ wallet: connected(OWNER) });
  assert.equal(owner.kind, 'wallet');
  assert.equal(owner.owner, true);
  assert.equal(owner.canGive, true);
  // Every other wallet: no give form, whatever else holds.
  for (const address of [MEMBER, OTHER]) {
    const member = walletView({ wallet: connected(address), points: known(1_000_000) });
    assert.equal(member.owner, false, address);
    assert.equal(member.canGive, false, address);
  }
  assert.equal(walletView({ wallet: connected(OWNER), testMoney: { kind: 'not-funded' } }).canGive, false);
  assert.equal(walletView({ wallet: connected(OWNER), testMoney: { kind: 'reading' } }).canGive, false);
  assert.equal(walletView({ wallet: connected(OWNER), testMoney: { kind: 'problem', problem: { ok: false, reason: 'busy' } } }).canGive, false);
  // An owner that is a contract, and a card not read: no wallet gives.
  const contractOwner = cardView(true, { ...CARD_READING, owner: CONTRACT_ID });
  assert.equal(walletView({ wallet: connected(OWNER), card: contractOwner }).canGive, false);
  for (const card of [cardView(false, null), cardView(true, null), cardView(true, { ok: false, reason: 'contract-not-found' })]) {
    const view = walletView({ wallet: connected(OWNER), card });
    assert.equal(view.canGive, false, card.kind);
    assert.equal(view.owner, false, card.kind);
  }
  assert.equal(ownsThePoints(SHOWN, OWNER), true);
  assert.equal(ownsThePoints(SHOWN, MEMBER), false);
  assert.equal(ownsThePoints(SHOWN, OWNER.toLowerCase()), false);
  assert.equal(ownsThePoints(cardView(true, null), OWNER), false);
});

test('the send form needs at least 1 point and test XLM for the fee; a member with none is told how to get some', () => {
  assert.equal(walletView({ points: known(1) }).canSend, true);
  assert.equal(walletView({ points: known(2) }).canSend, true);
  const none = walletView({ points: known(0) });
  assert.equal(none.canSend, false);
  assert.equal(none.noPointsNow, true);
  const ownerWithNone = walletView({ wallet: connected(OWNER), points: known(0) });
  assert.equal(ownerWithNone.canSend, false);
  assert.equal(ownerWithNone.noPointsNow, false, 'the owner gives points, and is not told to ask for them');
  assert.equal(walletView({ points: { kind: 'reading' } }).canSend, false);
  assert.equal(walletView({ points: { kind: 'problem', problem: { ok: false, reason: 'busy' } } }).canSend, false);
  const noFee = walletView({ testMoney: { kind: 'not-funded' } });
  assert.equal(noFee.canSend, false);
  assert.equal(noFee.needsTestMoney, true, 'free test XLM is offered first');
  assert.equal(walletView({ testMoney: { kind: 'reading' } }).needsTestMoney, false);
  const problem = { kind: 'problem', problem: { ok: false, reason: 'unreachable' } };
  assert.deepEqual(walletView({ testMoney: problem }).testMoney, problem, 'a problem reading test XLM is shown, with a way to try again');
  assert.equal(walletView({ testMoney: problem }).needsTestMoney, false);
});

test('before the points are read, a connected wallet is offered its address and test XLM, never a give or a send', () => {
  for (const card of [cardView(false, null), cardView(true, null), cardView(true, { ok: false, reason: 'contract-not-found' }), cardView(true, { ok: false, reason: 'busy' })]) {
    for (const testMoney of [FUNDED, { kind: 'not-funded' }]) {
      const view = walletView({ card, testMoney, points: known(0) });
      assert.deepEqual(
        { points: view.points, testMoney: view.testMoney, canSend: view.canSend, canGive: view.canGive, noPointsNow: view.noPointsNow },
        { points: null, testMoney, canSend: false, canGive: false, noPointsNow: false },
        `${card.kind} ${testMoney.kind}`,
      );
      // Free test XLM is offered whenever the wallet has none: the owner's wallet is ready to give once the points are published.
      assert.equal(view.needsTestMoney, testMoney.kind === 'not-funded', `${card.kind} ${testMoney.kind}`);
      assert.equal(view.address, MEMBER);
    }
  }
});

test('before a wallet is connected, the wallet part only looks, points to the browser, or offers to connect', () => {
  const base = { card: SHOWN, points: known(3), testMoney: FUNDED };
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'checking' } }), { kind: 'checking' });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'preview' } }), { kind: 'preview' });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'missing' } }), { kind: 'no-wallet' });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'ready', problem: null } }), { kind: 'connect', busy: false, problem: null });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'ready', problem: 'declined' } }), { kind: 'connect', busy: false, problem: 'declined' });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'connecting' } }), { kind: 'connect', busy: true, problem: null });
  assert.deepEqual(panelView({ ...base, wallet: { kind: 'wrong-network', address: OWNER, busy: false } }), {
    kind: 'wrong-network',
    address: OWNER,
    busy: false,
  });
});

test('a wallet address is shortened to its first and last four characters', () => {
  assert.equal(shortAddress(OWNER), `${OWNER.slice(0, 4)}…${OWNER.slice(-4)}`);
  assert.equal(shortAddress('GABCDEFGHIJK'), 'GABCDEFGHIJK');
});

/* ------------------------------------------------------------------------ */
/* Refusals                                                                 */
/* ------------------------------------------------------------------------ */

test('each refusal number the contract has gets its own words; 101, 103 and 104 share one line', () => {
  for (const locale of ['en', 'tr']) {
    const refused = (code) => pointsProblemWords({ reason: 'call-refused', code }, locale);
    assert.equal(refused(100), t('points.refusedNotEnough', locale));
    assert.equal(refused(900), t('points.refusedNotPositive', locale));
    assert.equal(refused(904), t('points.refusedToContract', locale));
    for (const code of [101, 103, 104]) assert.equal(refused(code), t('points.refusedOther', locale), String(code));
    // A number this page has no words for, and no number at all: the kit's own words.
    for (const code of [102, 899, 901, 2100, undefined]) assert.equal(refused(code), problemWords('call-refused', locale), String(code));
    assert.equal(new Set([refused(100), refused(900), refused(904), refused(101), refused(2100)]).size, 5, `${locale}: two refusals share words`);
    // Every other reason is the kit's.
    for (const reason of ['needs-another-signature', 'contract-not-found', 'declined', 'not-funded', 'still-pending']) {
      assert.equal(pointsProblemWords({ reason }, locale), problemWords(reason, locale), reason);
    }
  }
});

/* ------------------------------------------------------------------------ */
/* This visit                                                               */
/* ------------------------------------------------------------------------ */

const entry = (n, kind = 'send') => ({ kind, to: OTHER, points: BigInt(n), hash: n.toString(16).padStart(64, '0') });

test('this visit’s list puts the newest first and keeps the newest twenty, each edge exactly on it and one on each side', () => {
  assert.equal(MOST_VISIT_ENTRIES, 20);
  assert.deepEqual(addToVisit([], entry(1)), [entry(1)]);
  const nineteen = Array.from({ length: 19 }, (_, i) => entry(19 - i));
  const twenty = addToVisit(nineteen, entry(20));
  assert.equal(twenty.length, 20);
  assert.deepEqual(twenty[0], entry(20));
  assert.deepEqual(twenty[19], entry(1));
  const stillTwenty = addToVisit(twenty, entry(21));
  assert.equal(stillTwenty.length, 20);
  assert.deepEqual(stillTwenty[0], entry(21));
  assert.deepEqual(stillTwenty[19], entry(2), 'the oldest one left the list');
  assert.equal(addToVisit(addToVisit(twenty, entry(21)), entry(22)).length, 20);
});

test('a give and a send in this visit’s list are said apart, with the points and the short address', () => {
  for (const locale of ['en', 'tr']) {
    const values = { count: pointsWords(BigInt(10), locale), to: shortAddress(OTHER) };
    assert.equal(visitWords(entry(10, 'give'), locale), t('points.visitGave', locale, values));
    assert.equal(visitWords(entry(10, 'send'), locale), t('points.visitSent', locale, values));
    assert.notEqual(visitWords(entry(10, 'give'), locale), visitWords(entry(10, 'send'), locale));
  }
});

/* ------------------------------------------------------------------------ */
/* The page's own words                                                     */
/* ------------------------------------------------------------------------ */

const PAGE_FILES = ['app/page.tsx', 'app/points-area.tsx', 'app/points-text.ts', 'app/points-view.ts'];

/** The keys these files look up by name: `t('…')`, written out as the kit's word checks look for them. */
function keysLookedUp() {
  const keys = new Set();
  for (const file of PAGE_FILES) {
    const source = readFileSync(path.join(KIT, file), 'utf8');
    for (const match of source.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)) keys.add(match[1]);
  }
  return [...keys].sort();
}

test('every word the page looks up exists in both languages, translated, with the same placeholders', () => {
  const keys = keysLookedUp();
  const own = keys.filter((key) => key.startsWith('points.'));
  assert.ok(own.length >= 40, `only ${own.length} of the page's own words were found, so nothing was measured`);
  const placeholders = (words) => [...words.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of keys) {
    for (const locale of ['en', 'tr']) {
      const words = MESSAGES[locale][key];
      assert.ok(typeof words === 'string' && words.trim().length > 0, `${locale} has no words for ${key}`);
    }
    assert.deepEqual(placeholders(MESSAGES.tr[key]), placeholders(MESSAGES.en[key]), key);
  }
  assert.deepEqual(own.filter((key) => MESSAGES.tr[key] === MESSAGES.en[key]), [], 'these read the same in Turkish as in English');
});

test('the page’s words use no word for how Stellar works inside, and only the "nobody audited" line speaks of checking', () => {
  const inside =
    /\b(?:transactions?|transfers?|tokens?|mint\w*|xdr|soroban|stroops?|lumens?|keypairs?|wasm|ledgers?|horizon|friendbot|rpc|simulat\w*)\b|işlem|token/iu;
  // Words that call something checked, reviewed, audited or safe. "Check my points" and "Check again" ask the
  // person to look again, and may stay.
  const checking = /\b(?:checked|reviewed|audit\w*|safe\w*|secur\w*|verified)\b|kontrol edil|kontrol etti|incele|denetle|güvenli/iu;
  const own = keysLookedUp().filter((key) => key.startsWith('points.') || key.startsWith('app.'));
  for (const key of own) {
    for (const locale of ['en', 'tr']) {
      const words = MESSAGES[locale][key];
      assert.ok(!inside.test(words), `${locale} ${key}: ${words}`);
      if (key !== 'points.contractNote') assert.ok(!checking.test(words), `${locale} ${key}: ${words}`);
    }
  }
  // Non-vacuous: both patterns do catch what they are for.
  assert.ok(inside.test('Your transfer of tokens'));
  assert.ok(checking.test(MESSAGES.en['points.contractNote']) && checking.test(MESSAGES.tr['points.contractNote']));
  assert.ok(checking.test('Tellop checked this contract.') && checking.test('Bu sözleşme kontrol edildi.') && checking.test('It is safe.'));
  assert.ok(!checking.test(MESSAGES.en['points.checkMyPoints']) && !checking.test(MESSAGES.tr['points.checkMyPoints']));
  // Master's kit refuses a line that marks a contract as checked (or not) by Tellop; this one names no check of Tellop's.
  const tellopMark = /(not )?checked by Tellop|Tellop (has )?(not )?checked|reviewed by Tellop|Tellop reviewed/i;
  assert.ok(!tellopMark.test(MESSAGES.en['points.contractNote']) && !tellopMark.test(MESSAGES.tr['points.contractNote']));
});

/* ------------------------------------------------------------------------ */
/* Every press: the wallet Varial has on now                                */
/* ------------------------------------------------------------------------ */

const varialNow = (address, network = 'testnet') => ({ available: true, connected: true, address, network });

test('a press goes on only for the same wallet, connected and on the test network; anything else goes back to Connect', () => {
  assert.deepEqual(pressMayGoOn(OWNER, varialNow(OWNER)), { ok: true });
  const cases = [
    [{ available: false }, 'wallet-missing'],
    [{ available: true, connected: false }, 'wallet-error'],
    [varialNow(MEMBER), 'wrong-account'],
    [varialNow(OWNER, 'other'), 'wrong-network'],
    // Another wallet on another network: the wallet is what changed first.
    [varialNow(MEMBER, 'other'), 'wrong-account'],
  ];
  for (const [now, problem] of cases) {
    const check = pressMayGoOn(OWNER, now);
    assert.deepEqual(check, { ok: false, wallet: { kind: 'ready', problem } }, problem);
    // Back to Connect with the kit's words for the case: no give or send form is drawn, so no draft stays.
    const view = panelView({ wallet: check.wallet, card: SHOWN, points: known(3), testMoney: FUNDED });
    assert.deepEqual(view, { kind: 'connect', busy: false, problem });
    for (const locale of ['en', 'tr']) assert.ok(problemWords(problem, locale).trim().length > 0, `${locale} ${problem}`);
  }
});

test('a wallet change forgets the old wallet’s points, test XLM and every line', () => {
  const reset = walletPartsReset();
  assert.deepEqual(reset, {
    points: { kind: 'reading' },
    testMoney: { kind: 'reading' },
    fundingOutcome: null,
    giveOutcome: null,
    sendOutcome: null,
  });
  assert.notEqual(walletPartsReset(), reset, 'a fresh reset each time');
  // Connected again (the same wallet or another), nothing of the old one draws a form until it is read again.
  for (const address of [OWNER, MEMBER]) {
    const view = panelView({ wallet: connected(address), card: SHOWN, points: reset.points, testMoney: reset.testMoney });
    assert.equal(view.canGive, false, address);
    assert.equal(view.canSend, false, address);
    assert.deepEqual(view.points, { kind: 'reading' });
  }
});

/* ------------------------------------------------------------------------ */
/* A change that may still go through                                       */
/* ------------------------------------------------------------------------ */

test('a change that may still go through is a status, not a failure, and clears the typed points', () => {
  const pending = { ok: false, reason: 'still-pending', hash: 'a'.repeat(64) };
  assert.equal(outcomeLook({ ok: true, hash: 'b'.repeat(64), words: 'went through' }), 'confirmed');
  assert.equal(outcomeLook({ ok: false, problem: pending, hash: pending.hash }), 'may-still-go-through');
  for (const reason of ['call-refused', 'declined', 'not-funded', 'busy', 'unreachable']) {
    assert.equal(outcomeLook({ ok: false, problem: { ok: false, reason }, hash: null }), 'failed', reason);
  }
  assert.equal(clearsAmount({ ok: true, hash: 'b'.repeat(64) }), true);
  assert.equal(clearsAmount(pending), true, 'so the same give is not one press away from going through twice');
  for (const reason of ['call-refused', 'declined', 'wallet-missing', 'busy']) {
    assert.equal(clearsAmount({ ok: false, reason, hash: null }), false, `${reason}: the typed points stay to correct`);
  }
});

/* ------------------------------------------------------------------------ */
/* Reading again after a success                                            */
/* ------------------------------------------------------------------------ */

test('a reading again that fails keeps the last good answer; a first reading, or a good one, never does', () => {
  const failed = { ok: false, reason: 'unreachable' };
  const newer = { ...CARD_READING, total: BigInt(50) };
  assert.equal(keptCard(CARD_READING, failed, true), CARD_READING);
  assert.equal(keptCard(CARD_READING, newer, true), newer);
  assert.equal(keptCard(CARD_READING, failed, false), failed, 'a reading that is not kept shows its problem');
  assert.equal(keptCard(null, failed, true), failed, 'nothing good to keep');
  assert.equal(keptCard({ ok: false, reason: 'busy' }, failed, true), failed);

  const problem = { kind: 'problem', problem: failed };
  assert.deepEqual(keptPoints(known(5), problem, true), known(5));
  assert.deepEqual(keptPoints(known(5), known(15), true), known(15));
  assert.deepEqual(keptPoints(known(5), problem, false), problem);
  assert.deepEqual(keptPoints({ kind: 'reading' }, problem, true), problem);

  assert.deepEqual(keptTestMoney(FUNDED, problem, true), FUNDED);
  assert.deepEqual(keptTestMoney({ kind: 'not-funded' }, problem, true), { kind: 'not-funded' });
  assert.deepEqual(keptTestMoney(FUNDED, { kind: 'funded', testMoney: '9999.99' }, true), { kind: 'funded', testMoney: '9999.99' });
  assert.deepEqual(keptTestMoney(FUNDED, problem, false), problem);
  assert.deepEqual(keptTestMoney({ kind: 'reading' }, problem, true), problem);

  // After a give, a failed card reading keeps the owner's give form drawn.
  const card = cardView(true, keptCard(CARD_READING, failed, true));
  assert.equal(panelView({ wallet: connected(OWNER), card, points: known(0), testMoney: FUNDED }).canGive, true);
});
