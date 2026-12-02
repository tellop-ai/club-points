/**
 * The app's calls to its reward points contract (`lib/stellar/reward-points.ts`),
 * against the stand-in RPC service of `tests/fixtures/stellar/fake-network.mjs`.
 *
 * Held here: the card is four read-only reads of exactly `name`, `symbol`,
 * `total_supply` and `owner`, and every answer's shape is checked, each limit
 * exactly on it and one past it; a wallet's points are one read of `balance`;
 * the wallet's test XLM is the kit's `loadBalances` (one read of its account),
 * shown as test XLM for the fee, and a wallet the network has never seen is
 * offered free test XLM, published points or not; a give is `give(to, amount)` and a send `transfer(from, to, amount)`
 * with an address and an `i128`, prepared for the wallet that signs; the
 * contract's refusals 100, 900 and 904 come back with their number; a give
 * from a wallet that is not the owner is `needs-another-signature` before
 * anything is signed; and a sent change keeps its reference only where it is,
 * or may be, on the network.
 *
 * Against the stand-in Horizon and RPC services of the same fixture. Nothing
 * reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

import { cardView, panelView, testMoneyState, testMoneyWords } from '../app/points-view.ts';
import { t } from '../lib/i18n/index.js';
import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import {
  givePoints,
  prepareGive,
  prepareSend,
  readPoints,
  readPointsCard,
  sendPoints,
  sendSignedPoints,
} from '../lib/stellar/reward-points.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  HORIZON,
  WALLET,
  captureConsole,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scI128,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
  diagnosticContractError,
  horizonAccount,
  horizonNotFound,
} from './fixtures/stellar/fake-network.mjs';

const OWNER = WALLET.publicKey();
const MEMBER = FRIEND.publicKey();
const OTHER = testAccount(4).publicKey();

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

const xdrOf = (values) => values.map((value) => value.toXDR('base64'));

/* ------------------------------------------------------------------------ */
/* Reading the card                                                         */
/* ------------------------------------------------------------------------ */

/** The contract's answers for the card, as the network gives them; `overrides` replaces one call's answer. */
function cardAnswers(overrides = {}) {
  return {
    name: xdr.ScVal.scvString('Robotics club points'),
    symbol: xdr.ScVal.scvString('ROBO'),
    total_supply: scI128(1250),
    owner: scAddress(OWNER),
    ...overrides,
  };
}

/** Answers each read-only simulation by the call it carries, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return typeof answer === 'function' ? answer(call) : simulationSuccess(answer);
  });
  return asked;
}

test('the card is four read-only reads of the points’ name, short name, total and owner', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, cardAnswers());
    assert.deepEqual(await readPointsCard(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      name: 'Robotics club points',
      shortName: 'ROBO',
      total: BigInt(1250),
      owner: OWNER,
    });
    assert.deepEqual(asked.map((call) => call.name).sort(), ['name', 'owner', 'symbol', 'total_supply']);
    for (const call of asked) {
      assert.equal(call.contract, CONTRACT_ID);
      assert.equal(call.source, READ_ONLY_SOURCE, 'a read is never sent from a person’s wallet');
      assert.equal(call.signatures, 0);
      assert.deepEqual(call.args, [], `${call.name} takes no arguments`);
    }
    assert.equal(network.requests.length, 4);
  });
});

test('every card answer is checked for its shape, each limit exactly on it and one past it', async () => {
  const accepted = [
    [{ name: xdr.ScVal.scvString('a') }, 'name', 'a'],
    [{ name: xdr.ScVal.scvString('n'.repeat(64)) }, 'name', 'n'.repeat(64)],
    [{ symbol: xdr.ScVal.scvString('S') }, 'shortName', 'S'],
    [{ symbol: xdr.ScVal.scvString('S'.repeat(12)) }, 'shortName', 'S'.repeat(12)],
    [{ total_supply: scI128(0) }, 'total', BigInt(0)],
    [{ total_supply: scI128(1) }, 'total', BigInt(1)],
    // An owner that is a contract is a shape the contract allows; no wallet ever equals it.
    [{ owner: scAddress(CONTRACT_ID) }, 'owner', CONTRACT_ID],
  ];
  for (const [override, field, value] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, cardAnswers(override));
      const card = await readPointsCard(CONTRACT_ID, ENDPOINTS);
      assert.equal(card.ok, true, JSON.stringify(Object.keys(override)));
      assert.equal(card[field], value);
    });
  }
  const refused = [
    { name: xdr.ScVal.scvString('') },
    { name: xdr.ScVal.scvString('n'.repeat(65)) },
    { name: xdr.ScVal.scvU32(7) },
    { symbol: xdr.ScVal.scvString('') },
    { symbol: xdr.ScVal.scvString('S'.repeat(13)) },
    { symbol: xdr.ScVal.scvVoid() },
    { total_supply: scI128(-1) },
    // A `u32` comes back as a number, not a `bigint`: not the contract this page expects.
    { total_supply: xdr.ScVal.scvU32(5) },
    { owner: xdr.ScVal.scvString('the owner') },
    { owner: xdr.ScVal.scvVoid() },
  ];
  for (const override of refused) {
    await withNetwork(async (network) => {
      answerReads(network, cardAnswers(override));
      assert.deepEqual(await readPointsCard(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a contract that no longer answers is named as such for the card, and so is a network that cannot be reached', async () => {
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
    assert.deepEqual(await readPointsCard(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'contract-not-found' });
  });
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
    assert.deepEqual(await readPointsCard(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unreachable' });
  });
  await withNetwork(async (network) => {
    // One read refused with a number of its own: that number travels, never a made-up one.
    const ownerNotSet = 2100;
    answerReads(network, cardAnswers({ owner: () => simulationError(`Error(Contract, #${ownerNotSet})`) }));
    assert.deepEqual(await readPointsCard(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'call-refused', code: ownerNotSet });
  });
});

/* ------------------------------------------------------------------------ */
/* A wallet's points, and its test XLM for the fee                          */
/* ------------------------------------------------------------------------ */

test('a wallet’s points are one read of its balance, checked for their shape', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { balance: scI128(25) });
    assert.deepEqual(await readPoints(CONTRACT_ID, MEMBER, ENDPOINTS), { ok: true, points: BigInt(25) });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scAddress(MEMBER)]));
  });
  for (const [answer, expected] of [
    [scI128(0), { ok: true, points: BigInt(0) }],
    [scI128(-1), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvU32(3), { ok: false, reason: 'unexpected-answer' }],
    [xdr.ScVal.scvString('25'), { ok: false, reason: 'unexpected-answer' }],
  ]) {
    await withNetwork(async (network) => {
      answerReads(network, { balance: answer });
      assert.deepEqual(await readPoints(CONTRACT_ID, MEMBER, ENDPOINTS), expected);
    });
  }
  await withNetwork(async (network) => {
    for (const wallet of [CONTRACT_ID, MEMBER.toLowerCase(), '', `${MEMBER.slice(0, -1)}A`]) {
      assert.deepEqual(await readPoints(CONTRACT_ID, wallet, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    assert.equal(network.requests.length, 0, 'a wallet that is not one is refused before the network is asked');
  });
});

/** Answers the wallet's lookup and a successful simulation, recording what was simulated. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: entries });
  });
  return simulated;
}

test('the wallet’s test XLM is one read of its account with the kit’s loadBalances, shown as test XLM for the fee', async () => {
  for (const [written, en, tr] of [
    ['10000.0000000', '10,000', '10.000'],
    ['12.5000000', '12.5', '12,5'],
    ['0.0000001', '0.0000001', '0,0000001'],
  ]) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${OWNER}`, () => horizonAccount(WALLET, { testMoney: written }));
      const state = testMoneyState(await loadBalances(OWNER, ENDPOINTS));
      assert.equal(state.kind, 'funded', written);
      assert.equal(testMoneyWords(state.testMoney, 'en'), t('points.feeMoney', 'en', { amount: en }));
      assert.equal(testMoneyWords(state.testMoney, 'tr'), t('points.feeMoney', 'tr', { amount: tr }));
      assert.equal(network.requests.length, 1);
      const [request] = network.requests;
      assert.equal(request.method, 'GET');
      assert.equal(request.url, `${HORIZON}/accounts/${OWNER}`);
      assert.equal(request.credentials, 'omit', 'no cookies or sign-in details go to Stellar');
    });
  }
  assert.equal(testMoneyWords('lots', 'en'), null);
});

test('a wallet the network has never seen is offered free test XLM, before the points are published too', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${MEMBER}`, () => horizonNotFound());
    const state = testMoneyState(await loadBalances(MEMBER, ENDPOINTS));
    assert.deepEqual(state, { kind: 'not-funded' });
    const wallet = { kind: 'connected', address: MEMBER };
    for (const card of [cardView(false, null), cardView(true, null)]) {
      const view = panelView({ wallet, card, points: { kind: 'reading' }, testMoney: state });
      assert.equal(view.needsTestMoney, true, card.kind);
      assert.equal(view.canSend || view.canGive, false, card.kind);
    }
    const funded = panelView({ wallet, card: cardView(false, null), points: { kind: 'reading' }, testMoney: { kind: 'funded', testMoney: '1' } });
    assert.equal(funded.needsTestMoney, false, 'a wallet with test XLM is not offered more');
  });
  for (const [answer, reason] of [
    [() => new Response('slow down', { status: 429 }), 'busy'],
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
  ]) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${MEMBER}`, answer);
      assert.deepEqual(testMoneyState(await loadBalances(MEMBER, ENDPOINTS)), { kind: 'problem', problem: { ok: false, reason } });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Giving and sending                                                       */
/* ------------------------------------------------------------------------ */

test('a give is give(to, amount), prepared for the owner’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    const simulated = answerPrepare(network);
    const prepared = await prepareGive(CONTRACT_ID, OWNER, MEMBER, BigInt(10), ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    assert.equal(simulated[0].source, OWNER);
    const change = readBack(prepared.xdr);
    assert.equal(change.source, OWNER, 'the owner signs and pays the small fee');
    assert.equal(change.signatures.length, 0, 'nothing is signed here');
    const call = invocationOf(change);
    assert.equal(call.contract, CONTRACT_ID);
    assert.equal(call.name, 'give');
    assert.deepEqual(xdrOf(call.args), xdrOf([scAddress(MEMBER), nativeToScVal(BigInt(10), { type: 'i128' })]));
  });
});

test('a send is transfer(from, to, amount), prepared for the sending member’s wallet to sign', async () => {
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND });
    const prepared = await prepareSend(CONTRACT_ID, MEMBER, OTHER, BigInt('1000000000000'), ENDPOINTS);
    assert.equal(prepared.ok, true, JSON.stringify(prepared));
    const change = readBack(prepared.xdr);
    assert.equal(change.source, MEMBER);
    const call = invocationOf(change);
    assert.equal(call.name, 'transfer');
    assert.deepEqual(xdrOf(call.args), xdrOf([scAddress(MEMBER), scAddress(OTHER), scI128('1000000000000')]));
  });
});

test('the contract’s refusals 100, 900 and 904 come back with their number, before anything is signed', async () => {
  for (const code of [100, 900, 904]) {
    for (const [label, prepare] of [
      ['give', () => prepareGive(CONTRACT_ID, OWNER, MEMBER, BigInt(1), ENDPOINTS)],
      ['send', () => prepareSend(CONTRACT_ID, OWNER, MEMBER, BigInt(1), ENDPOINTS)],
    ]) {
      await withNetwork(async (network) => {
        answerPrepare(network, { simulate: () => simulationError(`Error(Contract, #${code})`) });
        assert.deepEqual(await prepare(), { ok: false, reason: 'call-refused', code }, `${label} ${code}`);
        assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
      });
    }
  }
});

test('a give or a send on points whose record needs restoring is contract-archived, before anything is signed', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  for (const prepare of [
    () => prepareGive(CONTRACT_ID, OWNER, MEMBER, BigInt(1), ENDPOINTS),
    () => prepareSend(CONTRACT_ID, OWNER, MEMBER, BigInt(1), ENDPOINTS),
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { simulate: () => ({ ...simulationSuccess(xdr.ScVal.scvVoid()), ...restore }) });
      assert.deepEqual(await prepare(), { ok: false, reason: 'contract-archived' });
    });
  }
});

/** An entry asking `address` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(address, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('a give from a wallet that is not the owner is needs-another-signature, and the wallet is never asked', async () => {
  // The contract asks the owner to sign every give: from a member's wallet, that is another wallet's signature.
  const ownerMustSign = (name, args) => [addressSignatureEntry(OWNER, name, args)];
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND, signatureEntries: ownerMustSign });
    assert.deepEqual(await prepareGive(CONTRACT_ID, MEMBER, OTHER, BigInt(10), ENDPOINTS), {
      ok: false,
      reason: 'needs-another-signature',
    });
  });
  await withNetwork(async (network) => {
    answerPrepare(network, { wallet: FRIEND, signatureEntries: ownerMustSign });
    const stages = [];
    const change = await givePoints(CONTRACT_ID, MEMBER, OTHER, BigInt(10), (stage) => stages.push(stage), ENDPOINTS);
    assert.deepEqual(change, { ok: false, reason: 'needs-another-signature', hash: null });
    assert.deepEqual(stages, ['preparing'], 'the wallet was never asked to approve');
    assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
  });
});

test('a prepared give or send waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no Varial can be: the wallet step answers that, and nothing goes out.
  for (const [label, change] of [
    ['give', (onStage) => givePoints(CONTRACT_ID, OWNER, MEMBER, BigInt(10), onStage, ENDPOINTS)],
    ['send', (onStage) => sendPoints(CONTRACT_ID, OWNER, MEMBER, BigInt(3), onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network);
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'wallet-missing', hash: null }, label);
      assert.deepEqual(stages, ['preparing', 'approving'], label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
});

/** A give prepared against the stand-in and signed by the owner's wallet, for the test network. */
async function signedGive() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup);
    const prepared = await prepareGive(CONTRACT_ID, OWNER, MEMBER, BigInt(10), ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(WALLET, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed change is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedGive();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedPoints(signedXdr, ENDPOINTS), { ok: true, hash });
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number: on the explorer too.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(100).toXDR('base64')] }),
    );
    assert.deepEqual(await sendSignedPoints(signedXdr, ENDPOINTS), { ok: false, reason: 'call-refused', code: 100, hash });
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedPoints(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedPoints(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedPoints('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});
