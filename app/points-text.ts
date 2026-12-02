/**
 * Points as a person types them and reads them.
 *
 * Points are whole numbers, counted as a `bigint` and never as test XLM. A typed
 * number of points ({@link readPointsText}) is digits only, read exactly:
 *
 *  - spaces around it are ignored, nothing else is: no sign, no decimal mark,
 *    no separators between thousands ("1.000" and "1,000" are refused in both
 *    languages rather than guessed at), no other digits than 0 to 9;
 *  - no 0 in front ("05" is refused, so nobody reads it as something else);
 *  - at least 1, and at most {@link MOST_POINTS}, a top no club reaches.
 *
 * Shown points ({@link pointsNumber}, {@link pointsWords}) use the reader's own
 * grouping through `lib/format.js` ("1,250" in English, "1.250" in Turkish).
 *
 * A refusal from the contract comes back with its own number; each number has
 * its own words under a key written out below ({@link pointsProblemWords}).
 *
 * Pure, with no network: the page and the checks in `tests/` call the same code.
 */

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { problemWords } from './stellar-problems.ts';

/** The most points one give or send can carry. `BigInt(...)`, not a literal: the kit targets ES2017. */
export const MOST_POINTS = BigInt('1000000000000');

const ONE = BigInt(1);

/** Why typed points cannot be used. The page shows words for each. */
export type PointsTextProblem = 'empty' | 'not-whole' | 'leading-zero' | 'below-one' | 'too-large';

export type PointsTextReading =
  | { readonly ok: true; readonly points: bigint }
  | { readonly ok: false; readonly problem: PointsTextProblem };

/** Minus signs a keyboard or a copied number can bring: hyphen, minus, en dash. */
const NEGATIVE = /^[-−–]/u;

const DIGITS = /^[0-9]+$/u;

const ZEROS = /^0+$/u;

/** {@link MOST_POINTS} has 13 digits; a longer text is too large without being counted. */
const MOST_DIGITS = MOST_POINTS.toString().length;

/** Reads `typed` as a whole number of points, from 1 up to {@link MOST_POINTS}. */
export function readPointsText(typed: string): PointsTextReading {
  const text = typed.trim();
  if (text === '') return { ok: false, problem: 'empty' };
  if (NEGATIVE.test(text)) return { ok: false, problem: 'below-one' };
  if (!DIGITS.test(text)) return { ok: false, problem: 'not-whole' };
  if (ZEROS.test(text)) return { ok: false, problem: 'below-one' };
  if (text.startsWith('0')) return { ok: false, problem: 'leading-zero' };
  if (text.length > MOST_DIGITS) return { ok: false, problem: 'too-large' };
  const points = BigInt(text);
  if (points < ONE) return { ok: false, problem: 'below-one' };
  if (points > MOST_POINTS) return { ok: false, problem: 'too-large' };
  return { ok: true, points };
}

/**
 * A number of points (0 or more, as every reading in `lib/stellar/reward-points.ts`
 * checks) written with the reader's grouping: "1,250" in English, "1.250" in Turkish.
 */
export function pointsNumber(points: bigint, locale: Locale): string {
  return formatDecimal(points.toString(), locale);
}

/** A number of points in words: "1 point", "1,250 points"; "1 puan", "1.250 puan". */
export function pointsWords(points: bigint, locale: Locale): string {
  const count = pointsNumber(points, locale);
  return points === ONE ? t('points.countOne', locale, { count }) : t('points.countMany', locale, { count });
}

/** The words for typed points that cannot be used. Each key is written out, so Tellop's word checks see it. */
export function pointsTextProblemWords(problem: PointsTextProblem, locale: Locale): string {
  switch (problem) {
    case 'empty':
      return t('points.amountEmpty', locale);
    case 'not-whole':
      return t('points.amountWhole', locale);
    case 'leading-zero':
      return t('points.amountLeadingZero', locale);
    case 'below-one':
      return t('points.amountAtLeastOne', locale);
    case 'too-large':
      return t('points.amountTooLarge', locale, { most: pointsNumber(MOST_POINTS, locale) });
  }
}

/**
 * The words for a give, a send or a reading that did not go ahead. A refusal
 * from the contract (`call-refused`) is told by its own number: 100 not enough
 * points, 900 zero points or fewer, 904 points to the contract itself, and one
 * shared line for 101, 103 and 104, which only calls this page never makes, or
 * absurd totals, can bring. Any other number, and every other reason, uses the
 * kit's own words (`app/stellar-problems.ts`).
 */
export function pointsProblemWords(
  problem: { readonly reason: StellarProblem; readonly code?: number },
  locale: Locale,
): string {
  if (problem.reason === 'call-refused') {
    switch (problem.code) {
      case 100:
        return t('points.refusedNotEnough', locale);
      case 900:
        return t('points.refusedNotPositive', locale);
      case 904:
        return t('points.refusedToContract', locale);
      case 101:
      case 103:
      case 104:
        return t('points.refusedOther', locale);
      default:
        break;
    }
  }
  return problemWords(problem.reason, locale);
}
