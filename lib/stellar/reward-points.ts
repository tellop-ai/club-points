/**
 * The app's calls to its `reward-points` contract (`contracts/reward-points/`):
 * a club's owner gives points to members, and members send their own points to
 * each other. Points are whole numbers, counted as a `bigint`.
 *
 * Built on the three general calls of `contract.ts`, as `docs/stellar/contracts.md`
 * says ("Calling it from the page"):
 *
 *  - {@link readPointsCard}: the points' name, short name, the points given in
 *    all and the owner's wallet, four read-only questions, nothing signed;
 *  - {@link readPoints}: how many points one wallet has, one read;
 *  - {@link prepareGive} and {@link prepareSend}: a give (the owner only) or a
 *    send (a member's own points), prepared for the connected wallet to sign;
 *  - {@link givePoints} and {@link sendPoints}: prepared, signed in the wallet
 *    (`signWithWallet`) and sent (`sendCall`), each step reported through
 *    `onStage` so the page can say what it waits for.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`, where
 * `reason` is one of `STELLAR_PROBLEMS` and `code` is the contract's own number
 * when it said no (`call-refused`). Every answer the network gives is checked
 * for its shape before use.
 *
 * The contract's address comes from its record, through
 * `loadContractRecord('reward-points')` on the server; never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/**
 * The longest name and short name this page shows. The contract's names are fixed ("Club points", "POINTS"); these
 * bounds only refuse an answer no contract of this app gives.
 */
const MOST_NAME_CHARACTERS = 64;

/** See {@link MOST_NAME_CHARACTERS}. */
const MOST_SHORT_NAME_CHARACTERS = 12;

/** A call that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type PointsProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

export type PointsCardReading =
  | {
      readonly ok: true;
      /** The points' name, as the owner chose it when publishing ("Club points"). */
      readonly name: string;
      /** The points' short name ("POINTS"). */
      readonly shortName: string;
      /** The points given in all. */
      readonly total: bigint;
      /** The owner's wallet: the only one that gives points. */
      readonly owner: string;
    }
  | PointsProblem;

export type PointsReading = { readonly ok: true; readonly points: bigint } | PointsProblem;

export type PreparedPoints = { readonly ok: true; readonly xdr: string } | PointsProblem;

/** How a give or a send ended. `hash` is set when it is, or may be, on the network. */
export type PointsChange =
  | { readonly ok: true; readonly hash: string }
  | (PointsProblem & { readonly hash: string | null });

/** The steps of a give or a send, in order. */
export type PointsStage = 'preparing' | 'approving' | 'sending';

const UNEXPECTED: PointsProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });

function problemOf(reading: { readonly reason: StellarProblem; readonly code?: number }): PointsProblem {
  return reading.code === undefined ? { ok: false, reason: reading.reason } : { ok: false, reason: reading.reason, code: reading.code };
}

function isText(value: unknown, most: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= most;
}

function isCount(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= BigInt(0);
}

const address = (value: string): ContractArgument => ({ type: 'address', value });
const points = (value: bigint): ContractArgument => ({ type: 'i128', value });

/** The points' name, short name, total given and owner: four reads, nothing signed. */
export async function readPointsCard(contractId: string, endpoints?: Endpoints): Promise<PointsCardReading> {
  const [name, shortName, total, owner] = await Promise.all([
    readContract(contractId, 'name', [], endpoints),
    readContract(contractId, 'symbol', [], endpoints),
    readContract(contractId, 'total_supply', [], endpoints),
    readContract(contractId, 'owner', [], endpoints),
  ]);
  if (!name.ok) return problemOf(name);
  if (!shortName.ok) return problemOf(shortName);
  if (!total.ok) return problemOf(total);
  if (!owner.ok) return problemOf(owner);
  if (!isText(name.value, MOST_NAME_CHARACTERS) || !isText(shortName.value, MOST_SHORT_NAME_CHARACTERS)) return UNEXPECTED;
  if (!isCount(total.value)) return UNEXPECTED;
  if (!isAccountAddress(owner.value) && !isContractAddress(owner.value)) return UNEXPECTED;
  return { ok: true, name: name.value, shortName: shortName.value, total: total.value, owner: owner.value };
}

/** How many points `wallet` (`G...`) has: one read, nothing signed. */
export async function readPoints(contractId: string, wallet: string, endpoints?: Endpoints): Promise<PointsReading> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  const reading = await readContract(contractId, 'balance', [address(wallet)], endpoints);
  if (!reading.ok) return problemOf(reading);
  return isCount(reading.value) ? { ok: true, points: reading.value } : UNEXPECTED;
}

/** The owner's give of `amount` new points to `to`, prepared for the owner's wallet to sign. */
export async function prepareGive(
  contractId: string,
  owner: string,
  to: string,
  amount: bigint,
  endpoints?: Endpoints,
): Promise<PreparedPoints> {
  const prepared = await prepareCall(contractId, 'give', [address(to), points(amount)], owner, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/** A member's send of `amount` of their own points to `to`, prepared for that member's wallet to sign. */
export async function prepareSend(
  contractId: string,
  from: string,
  to: string,
  amount: bigint,
  endpoints?: Endpoints,
): Promise<PreparedPoints> {
  const prepared = await prepareCall(contractId, 'transfer', [address(from), address(to), points(amount)], from, endpoints);
  return prepared.ok ? { ok: true, xdr: prepared.xdr } : problemOf(prepared);
}

/**
 * Sends what the wallet signed and waits a bounded time. One that may still go
 * through is `still-pending` with its `hash`; one refused on the network keeps
 * its `hash` too (it is on the explorer). One the network never took has none.
 */
export async function sendSignedPoints(signedXdr: string, endpoints?: Endpoints): Promise<PointsChange> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

async function prepareSignSend(
  wallet: string,
  prepare: () => Promise<PreparedPoints>,
  onStage: (stage: PointsStage) => void,
  endpoints?: Endpoints,
): Promise<PointsChange> {
  onStage('preparing');
  const prepared = await prepare();
  if (!prepared.ok) return { ...prepared, hash: null };
  onStage('approving');
  const signed = await signWithWallet(prepared.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedPoints(signed.signedXdr, endpoints);
}

const NO_STAGES = (): void => {};

/** The owner gives `amount` points to `to`: prepared, signed in the owner's wallet, sent. */
export function givePoints(
  contractId: string,
  owner: string,
  to: string,
  amount: bigint,
  onStage: (stage: PointsStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<PointsChange> {
  return prepareSignSend(owner, () => prepareGive(contractId, owner, to, amount, endpoints), onStage, endpoints);
}

/** A member sends `amount` of their own points to `to`: prepared, signed in their wallet, sent. */
export function sendPoints(
  contractId: string,
  from: string,
  to: string,
  amount: bigint,
  onStage: (stage: PointsStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<PointsChange> {
  return prepareSignSend(from, () => prepareSend(contractId, from, to, amount, endpoints), onStage, endpoints);
}
