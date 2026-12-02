import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { RewardPointsArea } from './points-area.tsx';

/**
 * The opening page: a club's reward points on Stellar's test network. The
 * kit's notes card is not on it: a reward points app has no notes. The card
 * is kept whole, placed nowhere, in `notes-section.tsx` (the kit's word check
 * needs its words written out in the code).
 *
 * `data-tellop-app-marker` is what Tellop's health probe looks for: a page that
 * renders it has really mounted, which is the difference between "ready" and the
 * white-screen state. Keep it on the outermost
 * element of the first page.
 *
 * The points. Whether they are published is the contract's record
 * (`stellar/contracts/reward-points.json`), which Tellop writes when the person
 * publishes, so this page reads it on every request (never imports it: it is
 * not there until then) and hands only the contract's address down. Until it
 * is there, the page asks the network for nothing; after, the browser reads the
 * points once as the page loads (`points-area.tsx`). Every page that uses the
 * contract says that nobody audited it (`points.contractNote`); it never says
 * that Tellop or anyone checked, reviewed or vouched for it (master's kit refuses
 * any locale line that marks a contract as checked by Tellop, either way).
 *
 * The look (`globals.css`, "The reward points page"): a soft wash behind the
 * page and glass panels above it. `.points-layout` is one column on a phone,
 * wallet first, and two from 64rem: the wallet on the left, the club's points
 * and this visit's list on the right. The points' cards come from
 * `points-area.tsx` as children of that grid.
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('reward-points');
  const contractId = record.published ? record.contractId : null;

  return (
    <main className="points-page" data-tellop-app-marker="ok">
      <div className="points-shell">
        <header className="points-header">
          <Badge variant="outline">{t('stellar.testNetwork', locale)}</Badge>
          <h1 className="points-title">{t('app.title', locale)}</h1>
          <p className="points-tagline">{t('app.tagline', locale)}</p>
          <div className="points-header-notes">
            <p className="m-0">{t('points.noMoneyValue', locale)}</p>
            <p className="m-0">{t('points.contractNote', locale)}</p>
          </div>
        </header>

        <section className="points-layout">
          <RewardPointsArea contractId={contractId} locale={locale} />
        </section>
      </div>
    </main>
  );
}
