'use client';

import { Copy } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import type { ConnectResult } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { explorerContractUrl, explorerTxUrl } from '../lib/stellar/network.ts';
import { givePoints, readPoints, readPointsCard, sendPoints } from '../lib/stellar/reward-points.ts';
import type { PointsCardReading, PointsChange, PointsProblem } from '../lib/stellar/reward-points.ts';

import { pointsNumber, pointsProblemWords, pointsWords } from './points-text.ts';
import {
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
  panelView,
  pressMayGoOn,
  recipientProblemWords,
  shortAddress,
  testMoneyState,
  testMoneyWords,
  visitWords,
  walletPartsReset,
} from './points-view.ts';
import type {
  AmountProblem,
  CardView,
  ChangeCheck,
  Outcome,
  PointsState,
  RecipientProblem,
  TestMoneyState,
  VisitEntry,
  WalletState,
} from './points-view.ts';
import { problemWords } from './stellar-problems.ts';
import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * The reward points on the opening page: the points' card, the visitor's
 * wallet with their points, the send form for every member, the give form for
 * the owner only, and this visit's gives and sends.
 *
 * What it shows is decided in `points-view.ts`; this file finds things out and
 * draws them. `contractId` is the published points' address, or `null` before
 * the club's owner publishes them. How it looks is `globals.css` ("The reward
 * points page"): glass panels by class, the member's points as the hero, and
 * Give or Send as one segmented control for an owner who may do both. The
 * wallet's card comes first, so on a phone it leads; `page.tsx` lays the
 * cards out.
 *
 * The rules that keep the page working inside Tellop, where the app is checked
 * in a browser with no wallet at all:
 *  - As the page loads, the only network question is the published points'
 *    own reading (four reads, shared by React's two mounts while the app is
 *    built). Looking for Varial only asks the browser. The wallet's test XLM
 *    (the kit's `loadBalances`, as the fundraiser's panel reads it) and its
 *    points wait until the person connects it; everything else waits for a
 *    press. After a give, a send or free test XLM, one reading again.
 *  - Inside Tellop's preview no wallet can run, so the wallet part only says
 *    how to open the app in a browser, and no Stellar Expert link is drawn.
 *  - "No wallet", "not connected", "no test XLM yet", "nothing published" and
 *    "the test network was reset" are ordinary states, shown in words and
 *    never written to the console.
 *  - Every press asks Varial first which wallet is on now (`freighterStatus()`,
 *    no window): a wallet switched in Varial stops the press before anything
 *    is prepared, and the page goes back to Connect (`points-view.ts`).
 *  - The person reads again by pressing ("Check my points", "Check again"),
 *    never on a timer.
 */

/** Where people get Varial (the wallet once called Freighter): its makers' own site. */
const VARIAL_SITE = 'https://varialwallet.com/';

/**
 * The page's buttons are the kit's Button as pills (`rounded-full`, which rule 6
 * allows): the main action of each part floats on the look's own shadow
 * (`shadow-sm` is `var(--shadow)`), the quieter ones sit flat. Classes merged
 * into the piece, so its focus ring, disabled and invalid looks stay the kit's.
 */
const PILL_RAISED = 'rounded-full px-5 shadow-sm';
const PILL = 'rounded-full px-5';
const PILL_SMALL = 'rounded-full px-3';

const UNEXPECTED: PointsCardReading = Object.freeze({ ok: false, reason: 'unexpected-answer' });

/** The card reading underway for each published contract, shared so that one read serves every mount. */
const cardReadings = new Map<string, Promise<PointsCardReading>>();

function readCardShared(contractId: string): Promise<PointsCardReading> {
  const underway = cardReadings.get(contractId);
  if (underway !== undefined) return underway;
  const reading = readPointsCard(contractId)
    .catch(() => UNEXPECTED)
    .then((answer) => {
      cardReadings.delete(contractId);
      return answer;
    });
  cardReadings.set(contractId, reading);
  return reading;
}

/** What a connect attempt leads to. */
function afterConnect(answer: ConnectResult): WalletState {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/** One button's wait (`wallet-wait.ts`): followed while the button is on the page, ended however its work ends. */
function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

export function RewardPointsArea({ locale, contractId }: { readonly locale: Locale; readonly contractId: string | null }) {
  const [reading, setReading] = useState<PointsCardReading | null>(null);
  const [outside, setOutside] = useState(false);
  const [wallet, setWallet] = useState<WalletState>({ kind: 'checking' });
  const [points, setPoints] = useState<PointsState>({ kind: 'reading' });
  const [testMoney, setTestMoney] = useState<TestMoneyState>({ kind: 'reading' });
  const [busy, setBusy] = useState(false);
  const [visit, setVisit] = useState<readonly VisitEntry[]>([]);
  const [fundingOutcome, setFundingOutcome] = useState<Outcome | null>(null);
  // Held here, not in the forms: a send of a member's last points takes the send form away, and its line stays.
  const [giveOutcome, setGiveOutcome] = useState<Outcome | null>(null);
  const [sendOutcome, setSendOutcome] = useState<Outcome | null>(null);
  // The owner's choice in the Give or Send control. Held here, so the tabs keep it exactly: Base UI moves an
  // uncontrolled choice off a tab that becomes disabled, and the other tab rests while a change is underway.
  const [changeTab, setChangeTab] = useState<'give' | 'send'>('give');
  const connectWait = useWait();
  const fundingWait = useWait();
  const cardTurn = useRef(0);
  const pointsTurn = useRef(0);
  const testMoneyTurn = useRef(0);

  /** Reads the card; `keep` leaves the last answer on screen meanwhile (after a give). */
  const readCard = useCallback(
    (keep: boolean) => {
      if (contractId === null) return;
      cardTurn.current += 1;
      const turn = cardTurn.current;
      if (!keep) setReading(null);
      void readCardShared(contractId).then((answer) => {
        if (turn === cardTurn.current) setReading((last) => keptCard(last, answer, keep));
      });
    },
    [contractId],
  );

  useEffect(() => {
    readCard(false);
  }, [readCard]);

  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    setOutside(true);
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const card = cardView(contractId !== null, reading);

  const readBalance = useCallback(
    (address: string, keep: boolean) => {
      if (contractId === null) return;
      pointsTurn.current += 1;
      const turn = pointsTurn.current;
      if (!keep) setPoints({ kind: 'reading' });
      void readPoints(contractId, address)
        .catch((): PointsProblem => ({ ok: false, reason: 'unexpected-answer' }))
        .then((answer) => {
          if (turn !== pointsTurn.current) return;
          const next: PointsState = answer.ok ? { kind: 'known', points: answer.points } : { kind: 'problem', problem: answer };
          setPoints((last) => keptPoints(last, next, keep));
        });
    },
    [contractId],
  );

  /** Reads the wallet's test XLM; `keep` leaves the last answer on screen meanwhile. */
  const readTestMoney = useCallback((address: string, keep: boolean) => {
    testMoneyTurn.current += 1;
    const turn = testMoneyTurn.current;
    if (!keep) setTestMoney({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn === testMoneyTurn.current) setTestMoney((last) => keptTestMoney(last, testMoneyState(answer), keep));
    });
  }, []);

  // Once a wallet is connected: its test XLM, published points or not; and its points, once they are read.
  const connectedAddress = wallet.kind === 'connected' ? wallet.address : null;
  const cardShown = card.kind === 'shown';
  useEffect(() => {
    if (connectedAddress !== null) readTestMoney(connectedAddress, false);
  }, [connectedAddress, readTestMoney]);
  useEffect(() => {
    if (connectedAddress !== null && cardShown) readBalance(connectedAddress, false);
  }, [connectedAddress, cardShown, readBalance]);

  /** Forgets everything about the connected wallet: its points, test XLM and lines; readings underway are dropped. */
  const resetWalletParts = () => {
    const reset = walletPartsReset();
    pointsTurn.current += 1;
    testMoneyTurn.current += 1;
    setPoints(reset.points);
    setTestMoney(reset.testMoney);
    setFundingOutcome(reset.fundingOutcome);
    setGiveOutcome(reset.giveOutcome);
    setSendOutcome(reset.sendOutcome);
  };

  /**
   * At the start of every press: whether Varial still has `address` on, on the
   * test network. If not, back to Connect with the kit's words, and `false`:
   * the press stops before anything is prepared.
   */
  const confirmWallet = async (address: string): Promise<boolean> => {
    const check = pressMayGoOn(address, await freighterStatus());
    if (check.ok) return true;
    resetWalletParts();
    setWallet(check.wallet);
    return false;
  };

  const connect = async () => {
    resetWalletParts();
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    setWallet(afterConnect(answer));
  };

  const getTestMoney = async (address: string) => {
    setFundingOutcome(null);
    const answer = await fundingWait.run(async (onStage) => {
      onStage('funding');
      return (await confirmWallet(address)) ? fundWithTestMoney(address) : null;
    }, setBusy);
    if (answer === null) return;
    if (!answer.ok) {
      setFundingOutcome({ ok: false, problem: { ok: false, reason: answer.reason }, hash: null });
      return;
    }
    setFundingOutcome(
      answer.state === 'funded'
        ? { ok: true, hash: answer.hash, words: t('wallet.funded', locale) }
        : { ok: true, hash: null, words: t('points.alreadyFunded', locale) },
    );
    // Funded now or before: read the wallet's test XLM again, once.
    readTestMoney(address, false);
  };

  const view = panelView({ wallet, card, points, testMoney });

  const onDone = (address: string) => (entry: VisitEntry) => {
    setVisit((list) => addToVisit(list, entry));
    if (entry.kind === 'give') readCard(true);
    else readBalance(address, true);
    // The small fee came out of the wallet's test XLM.
    readTestMoney(address, true);
  };

  /** "Check again" after a change that may still go through: the card, the points and the test XLM, read again once. */
  const checkAgain = (address: string) => () => {
    readCard(true);
    readBalance(address, true);
    readTestMoney(address, true);
  };

  /** The give or the send form for `address`; `titled` when it stands alone (in the segmented control, its tab names it). */
  const pointsForm = (kind: 'give' | 'send', address: string, id: string, have: bigint | undefined, titled: boolean) => (
    <PointsForm
      address={address}
      busy={busy}
      confirmWallet={() => confirmWallet(address)}
      contractId={id}
      have={have}
      key={`${kind}-${address}`}
      kind={kind}
      locale={locale}
      onBusy={setBusy}
      onDone={onDone(address)}
      onOutcome={kind === 'give' ? setGiveOutcome : setSendOutcome}
      titled={titled}
    />
  );

  // Which forms the wallet may use now (`panelView`): the give form for the owner, the send form with points to send.
  const giveId = view.kind === 'wallet' && view.canGive ? contractId : null;
  const sendHave = view.kind === 'wallet' && view.canSend && view.points?.kind === 'known' ? view.points.points : null;
  const sendId = sendHave === null ? null : contractId;

  return (
    <>
      {/* First in the page's order: on a phone the wallet and its points come before the club's card. */}
      <Card className="glass-panel points-wallet" data-stellar-wallet-panel="">
        <CardHeader>
          <CardTitle>{t('wallet.title', locale)}</CardTitle>
          <CardDescription>{t('points.walletIntro', locale)}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {view.kind === 'checking' ? (
            <p className="m-0 text-muted-foreground" role="status">
              {t('wallet.checking', locale)}
            </p>
          ) : null}

          {view.kind === 'preview' ? <p className="m-0">{problemWords('open-in-browser', locale)}</p> : null}

          {view.kind === 'no-wallet' ? (
            <div className="flex flex-col items-start gap-3">
              <p className="m-0">{problemWords('wallet-missing', locale)}</p>
              <div className="flex flex-wrap items-center gap-4">
                <Button className={PILL_RAISED} disabled size="lg">
                  {t('wallet.connect', locale)}
                </Button>
                <a className="text-sm underline underline-offset-4" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                  {t('wallet.getFreighter', locale)}
                </a>
              </div>
            </div>
          ) : null}

          {view.kind === 'connect' ? (
            <div className="flex flex-col items-start gap-3">
              {view.problem === null ? null : (
                <p className="m-0 text-sm text-destructive" role="alert">
                  {problemWords(view.problem, locale)}
                </p>
              )}
              <ChangeButton busy={view.busy} locale={locale} onClick={connect} wait={connectWait.wait}>
                {t('wallet.connect', locale)}
              </ChangeButton>
            </div>
          ) : null}

          {view.kind === 'wrong-network' ? (
            <div className="flex flex-col items-start gap-3">
              <p className="m-0 text-sm" title={view.address}>
                {t('wallet.address', locale)}: {shortAddress(view.address)}
              </p>
              <p className="m-0" role="alert">
                {t('wallet.wrongNetwork', locale)}
              </p>
              <ChangeButton busy={view.busy} locale={locale} onClick={connect} variant="outline" wait={connectWait.wait}>
                {t('wallet.checkAgain', locale)}
              </ChangeButton>
            </div>
          ) : null}

          {view.kind === 'wallet' ? (
            <>
              {view.points === null ? null : (
                <div className="points-group">
                  <YourPoints
                    key={view.address}
                    locale={locale}
                    onCheck={() => {
                      readBalance(view.address, true);
                      readCard(true);
                    }}
                    onTryAgain={() => readBalance(view.address, false)}
                    points={view.points}
                  />
                </div>
              )}

              <div className="points-group flex flex-col gap-4">
                <WalletAddress address={view.address} busy={busy} locale={locale} onConnectAgain={() => void connect()} />

                {view.owner ? <p className="m-0 text-sm">{t('points.youAreOwner', locale)}</p> : null}
                {view.noPointsNow ? <p className="m-0 text-sm text-muted-foreground">{t('points.noPointsNow', locale)}</p> : null}

                <TestMoneyLine locale={locale} onTryAgain={() => readTestMoney(view.address, false)} testMoney={view.testMoney} />

                {view.needsTestMoney ? (
                  <div className="flex flex-col items-start gap-3">
                    <p className="m-0">{t('points.needsTestMoney', locale)}</p>
                    <ChangeButton busy={busy} locale={locale} onClick={() => void getTestMoney(view.address)} wait={fundingWait.wait}>
                      {t('wallet.getTestMoney', locale)}
                    </ChangeButton>
                  </div>
                ) : null}
                <OutcomeLine busy={busy} locale={locale} outcome={fundingOutcome} outside={outside} />
              </div>

              {/* Empty (and so not drawn, `.points-group:empty`) while no form and no outcome line shows. */}
              <div className="points-group flex flex-col gap-4">
                {giveId !== null && sendId !== null ? (
                  // The owner with points of their own: one segmented control, Give or Send. Both forms stay
                  // mounted, so a draft survives a switch, and the other tab rests while a change is underway.
                  <Tabs className="gap-5" onValueChange={(next) => setChangeTab(next === 'send' ? 'send' : 'give')} value={changeTab}>
                    <TabsList aria-label={t('points.giveOrSend', locale)} className="points-segmented">
                      <TabsTrigger disabled={busy && changeTab !== 'give'} value="give">
                        {t('points.giveTitle', locale)}
                      </TabsTrigger>
                      <TabsTrigger disabled={busy && changeTab !== 'send'} value="send">
                        {t('points.sendTitle', locale)}
                      </TabsTrigger>
                    </TabsList>
                    <TabsContent className="points-segment" keepMounted value="give">
                      {pointsForm('give', view.address, giveId, undefined, false)}
                    </TabsContent>
                    <TabsContent className="points-segment" keepMounted value="send">
                      {pointsForm('send', view.address, sendId, sendHave ?? undefined, false)}
                    </TabsContent>
                  </Tabs>
                ) : null}
                {giveId !== null && sendId === null ? pointsForm('give', view.address, giveId, undefined, true) : null}
                {giveId === null && sendId !== null ? pointsForm('send', view.address, sendId, sendHave ?? undefined, true) : null}
                <OutcomeLine busy={busy} locale={locale} onCheckAgain={checkAgain(view.address)} outcome={giveOutcome} outside={outside} />
                <OutcomeLine busy={busy} locale={locale} onCheckAgain={checkAgain(view.address)} outcome={sendOutcome} outside={outside} />
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      <PointsCard card={card} contractId={contractId} locale={locale} onTryAgain={() => readCard(false)} outside={outside} />

      {visit.length === 0 ? null : <VisitList entries={visit} locale={locale} outside={outside} />}
    </>
  );
}

/** The points' card: not set up yet, being read, the points themselves, or an ordinary state in words. */
function PointsCard(props: {
  readonly card: CardView;
  readonly contractId: string | null;
  readonly locale: Locale;
  readonly outside: boolean;
  readonly onTryAgain: () => void;
}) {
  const { card, locale } = props;
  // The preview refuses new windows, so the explorer link is drawn only in the person's own browser.
  const explorer = props.outside && card.kind === 'shown' ? explorerContractUrl(props.contractId) : null;
  return (
    <Card className="glass-panel points-club">
      <CardHeader>
        <CardTitle>{t('points.cardTitle', locale)}</CardTitle>
        {card.kind === 'shown' ? (
          <CardAction>
            <Badge variant="outline">{card.shortName}</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {card.kind === 'not-published' ? <p className="m-0">{t('points.notSetUp', locale)}</p> : null}
        {card.kind === 'reading' ? (
          <p className="m-0 text-muted-foreground" role="status">
            {t('points.cardReading', locale)}
          </p>
        ) : null}
        {card.kind === 'gone' ? <p className="m-0">{t('points.cardGone', locale)}</p> : null}
        {card.kind === 'archived' ? <p className="m-0">{t('points.cardArchived', locale)}</p> : null}
        {card.kind === 'problem' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-sm text-destructive" role="alert">
              {pointsProblemWords(card.problem, locale)}
            </p>
            <Button className={PILL} onClick={props.onTryAgain} variant="outline">
              {t('points.tryAgain', locale)}
            </Button>
          </div>
        ) : null}
        {card.kind === 'shown' ? (
          <dl className="points-facts">
            <dt className="text-muted-foreground">{t('points.name', locale)}</dt>
            <dd className="m-0 break-words">{card.name}</dd>
            <dt className="text-muted-foreground">{t('points.givenInAll', locale)}</dt>
            <dd className="m-0">{pointsWords(card.total, locale)}</dd>
            <dt className="text-muted-foreground">{t('points.ownerWallet', locale)}</dt>
            <dd className="m-0" title={card.owner}>
              {shortAddress(card.owner)}
            </dd>
          </dl>
        ) : null}
        {explorer === null ? null : (
          <a className="self-start text-sm underline underline-offset-4" href={explorer} rel="noopener noreferrer" target="_blank">
            {t('points.seeEveryChange', locale)}
          </a>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The connected wallet's address, whole so it can be read and selected, with a
 * button to copy it for the owner, and one to connect again after switching
 * wallets in Varial.
 */
function WalletAddress(props: {
  readonly address: string;
  readonly locale: Locale;
  readonly busy: boolean;
  readonly onConnectAgain: () => void;
}) {
  const { address, locale } = props;
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);

  const copy = async () => {
    setCopied(null);
    try {
      await navigator.clipboard.writeText(address);
      setCopied('copied');
    } catch {
      // A browser that does not allow copying here: the address stays on screen to select by hand.
      setCopied('failed');
    }
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <p className="m-0 text-sm text-muted-foreground">{t('wallet.address', locale)}</p>
      <p className="points-address">{address}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button className={PILL_SMALL} onClick={() => void copy()} size="sm" variant="outline">
          <Copy aria-hidden="true" data-icon="inline-start" />
          {t('points.copyAddress', locale)}
        </Button>
        <Button className={PILL_SMALL} disabled={props.busy} onClick={props.onConnectAgain} size="sm" variant="outline">
          {t('points.connectAgain', locale)}
        </Button>
      </div>
      <div role="status">
        {copied === 'copied' ? <p className="m-0 text-sm">{t('points.copied', locale)}</p> : null}
        {copied === 'failed' ? <p className="m-0 text-sm">{t('points.copyFailed', locale)}</p> : null}
      </div>
    </div>
  );
}

/**
 * The member's points, the page's hero: "Your points" and the number, large,
 * or that they are being read, or a problem with a way to try again. A screen
 * reader hears the one sentence ("You have 25 points") in place of the two
 * drawn parts.
 *
 * When the number goes up from one known number to a larger one (a "Check my
 * points" that finds a give, say), it rises once: the `is-rising` class, for
 * the length of its animation in `globals.css`. `shown` is the last number on
 * screen, and is forgotten whenever none is (being read, or a problem), so the
 * first number of a reading never rises. The panel draws this part keyed by
 * the wallet, so another wallet's number is never the one it rises from.
 * `rise` counts the rises: a new count draws the number afresh, so a second
 * rise starts its animation again. With less motion asked for, the animation
 * is off and the class does nothing.
 */
function YourPoints(props: {
  readonly points: PointsState;
  readonly locale: Locale;
  readonly onTryAgain: () => void;
  /** Reads the points and the card again once, on a press: another wallet may have given or sent some. */
  readonly onCheck: () => void;
}) {
  const { points, locale, onTryAgain } = props;
  const known = points.kind === 'known' ? points.points : null;
  const [shown, setShown] = useState<bigint | null>(known);
  const [rise, setRise] = useState(0);
  if (known !== shown) {
    setShown(known);
    // Set from this render's own values, so that a render React runs twice still counts one rise.
    setRise(known !== null && shown !== null && known > shown ? rise + 1 : 0);
  }

  if (points.kind === 'reading') {
    return (
      <p className="m-0 text-muted-foreground" role="status">
        {t('points.yoursReading', locale)}
      </p>
    );
  }
  if (points.kind === 'problem') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="m-0 text-sm text-destructive" role="alert">
          {pointsProblemWords(points.problem, locale)}
        </p>
        <Button className={PILL} onClick={onTryAgain} variant="outline">
          {t('points.tryAgain', locale)}
        </Button>
      </div>
    );
  }
  return (
    <div className="points-hero">
      <p className="sr-only">{t('points.youHave', locale, { count: pointsWords(points.points, locale) })}</p>
      <div aria-hidden="true" className="points-hero-figure">
        <span className="points-hero-label">{t('points.yourPoints', locale)}</span>
        <span className={rise === 0 ? 'points-hero-number' : 'points-hero-number is-rising'} key={rise} onAnimationEnd={() => setRise(0)}>
          {pointsNumber(points.points, locale)}
        </span>
      </div>
      <Button className={PILL_SMALL} onClick={props.onCheck} size="sm" variant="outline">
        {t('points.checkMyPoints', locale)}
      </Button>
    </div>
  );
}

/** The wallet's test XLM for the network fee: being read, how much, or a problem with a way to try again. */
function TestMoneyLine(props: { readonly testMoney: TestMoneyState; readonly locale: Locale; readonly onTryAgain: () => void }) {
  const { testMoney, locale } = props;
  if (testMoney.kind === 'reading') {
    return (
      <p className="m-0 text-sm text-muted-foreground" role="status">
        {t('wallet.balanceReading', locale)}
      </p>
    );
  }
  if (testMoney.kind === 'problem') {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="m-0 text-sm text-destructive" role="alert">
          {pointsProblemWords(testMoney.problem, locale)}
        </p>
        <Button className={PILL} onClick={props.onTryAgain} variant="outline">
          {t('points.tryAgain', locale)}
        </Button>
      </div>
    );
  }
  if (testMoney.kind === 'not-funded') return null;
  const words = testMoneyWords(testMoney.testMoney, locale);
  return words === null ? null : <p className="m-0 text-sm text-muted-foreground">{words}</p>;
}

/**
 * A wallet button: its own words at rest; while it works, a working mark and
 * its busy words, and under it the lines about Varial (`wallet-wait.ts`). The
 * mark is the kit's spinner, hidden from screen readers: the words say it.
 */
function ChangeButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  readonly busy: boolean;
  readonly variant?: 'outline';
  readonly onClick?: () => void;
  readonly type?: 'submit';
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="flex flex-col items-start">
      <Button
        className={props.variant === 'outline' ? PILL : PILL_RAISED}
        disabled={props.busy}
        onClick={props.onClick}
        size="lg"
        type={props.type}
        variant={props.variant}
      >
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/**
 * How a change ended, in words, with its Stellar Expert link outside the
 * preview when there is something to see. One that may still go through is a
 * status, not a failure: muted, with "Check again" to read the numbers again.
 */
function OutcomeLine(props: {
  readonly outcome: Outcome | null;
  readonly locale: Locale;
  readonly outside: boolean;
  readonly busy: boolean;
  readonly onCheckAgain?: () => void;
}) {
  const { outcome, locale, outside } = props;
  if (outcome === null) return null;
  const link = outcome.hash !== null && outside ? explorerTxUrl(outcome.hash) : null;
  const look = outcomeLook(outcome);
  return (
    <div className="flex flex-col items-start gap-1">
      {outcome.ok ? (
        <p className="m-0 text-sm" role="status">
          {outcome.words}
        </p>
      ) : null}
      {!outcome.ok && look === 'may-still-go-through' ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="m-0 text-sm text-muted-foreground" role="status">
            {pointsProblemWords(outcome.problem, locale)}
          </p>
          {props.onCheckAgain === undefined ? null : (
            <Button className={PILL_SMALL} disabled={props.busy} onClick={props.onCheckAgain} size="sm" variant="outline">
              {t('wallet.checkAgain', locale)}
            </Button>
          )}
        </div>
      ) : null}
      {!outcome.ok && look === 'failed' ? (
        <p className="m-0 text-sm text-destructive" role="alert">
          {pointsProblemWords(outcome.problem, locale)}
        </p>
      ) : null}
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

/** What one press of a give or send form came to. */
type PressResult =
  /** Varial has another wallet on now: the page went back to Connect, and nothing was prepared. */
  | { readonly kind: 'wallet-changed' }
  /** The typed address or points cannot be used: said under the fields, and the wallet never opened. */
  | { readonly kind: 'typed-problem'; readonly check: ChangeCheck }
  | { readonly kind: 'done'; readonly to: string; readonly points: bigint; readonly change: PointsChange };

/** The outcome of a finished change: a confirmed one says what moved; anything else is its problem. */
function outcomeOf(change: PointsChange, words: string): Outcome {
  if (change.ok) return { ok: true, hash: change.hash, words };
  return { ok: false, problem: change, hash: change.hash };
}

/**
 * The give form (the owner) or the send form (every member with points): a
 * wallet address and a whole number of points, checked on the page before the
 * wallet opens, then prepared, approved in Varial and sent. The sent line
 * shows only after the network confirms.
 */
function PointsForm(props: {
  readonly kind: 'give' | 'send';
  readonly locale: Locale;
  readonly contractId: string;
  /** The connected wallet: it signs, and pays the network's small fee. */
  readonly address: string;
  /** The member's points now: a send's upper limit. */
  readonly have?: bigint;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onDone: (entry: VisitEntry) => void;
  /** Where this form's outcome goes: the panel shows it, so it stays when the form itself is gone. */
  readonly onOutcome: (outcome: Outcome | null) => void;
  /** Whether Varial still has this wallet on; `false` sends the page back to Connect (this form goes with it). */
  readonly confirmWallet: () => Promise<boolean>;
  /** Whether the form carries its own heading: not inside the segmented control, whose tab already names it. */
  readonly titled: boolean;
}) {
  const { kind, locale, contractId, address, busy } = props;
  const have = props.have ?? BigInt(0);
  const ids = useId();
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [toProblem, setToProblem] = useState<RecipientProblem | null>(null);
  const [amountProblem, setAmountProblem] = useState<AmountProblem | null>(null);
  const { wait, run } = useWait();
  const give = kind === 'give';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    props.onOutcome(null);
    const result = await run(async (onStage): Promise<PressResult> => {
      onStage('preparing');
      if (!(await props.confirmWallet())) return { kind: 'wallet-changed' };
      const check = give ? checkGive(address, to, amount) : checkSend(address, to, amount, have);
      if (!check.ok) return { kind: 'typed-problem', check };
      const change = give
        ? await givePoints(contractId, address, check.to, check.points, onStage)
        : await sendPoints(contractId, address, check.to, check.points, onStage);
      return { kind: 'done', to: check.to, points: check.points, change };
    }, props.onBusy);
    if (result.kind === 'wallet-changed') return;
    if (result.kind === 'typed-problem') {
      setToProblem(result.check.ok ? null : result.check.to);
      setAmountProblem(result.check.ok ? null : result.check.points);
      return;
    }
    setToProblem(null);
    setAmountProblem(null);
    const { change } = result;
    const values = { count: pointsWords(result.points, locale), to: shortAddress(result.to) };
    props.onOutcome(outcomeOf(change, give ? t('points.gave', locale, values) : t('points.sent', locale, values)));
    if (clearsAmount(change)) setAmount('');
    if (change.ok) props.onDone({ kind, to: result.to, points: result.points, hash: change.hash });
  };

  return (
    <form className="points-form" noValidate onSubmit={submit}>
      {props.titled ? <h3 className="points-form-title">{give ? t('points.giveTitle', locale) : t('points.sendTitle', locale)}</h3> : null}
      {give ? null : (
        <p className="m-0 text-sm text-muted-foreground">{t('points.sendLimit', locale, { count: pointsWords(have, locale) })}</p>
      )}
      <Field data-invalid={toProblem !== null}>
        <FieldLabel htmlFor={`${ids}-to`}>{give ? t('points.giveTo', locale) : t('points.sendTo', locale)}</FieldLabel>
        <Input
          aria-invalid={toProblem !== null}
          autoCapitalize="characters"
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-to`}
          onChange={(event) => setTo(event.target.value)}
          spellCheck={false}
          value={to}
        />
        <FieldDescription>{t('points.toHint', locale)}</FieldDescription>
        {toProblem === null ? null : <FieldError>{recipientProblemWords(toProblem, locale)}</FieldError>}
      </Field>
      <Field data-invalid={amountProblem !== null}>
        <FieldLabel htmlFor={`${ids}-amount`}>{t('points.amount', locale)}</FieldLabel>
        <Input
          aria-invalid={amountProblem !== null}
          autoComplete="off"
          disabled={wait !== null}
          id={`${ids}-amount`}
          inputMode="numeric"
          onChange={(event) => setAmount(event.target.value)}
          value={amount}
        />
        {amountProblem === null ? null : <FieldError>{amountProblemWords(amountProblem, have, locale)}</FieldError>}
      </Field>
      <ChangeButton busy={busy} locale={locale} type="submit" wait={wait}>
        {give ? t('points.giveAction', locale) : t('points.sendAction', locale)}
      </ChangeButton>
    </form>
  );
}

/** This visit's gives and sends, newest first, each with its Stellar Expert link outside the preview. Nothing is stored. */
function VisitList({ entries, locale, outside }: { readonly entries: readonly VisitEntry[]; readonly locale: Locale; readonly outside: boolean }) {
  return (
    <Card className="glass-panel points-visit">
      <CardHeader>
        <CardTitle>{t('points.visitTitle', locale)}</CardTitle>
        <CardDescription>{t('points.visitNote', locale)}</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {entries.map((entry) => {
            const link = outside ? explorerTxUrl(entry.hash) : null;
            return (
              <li className="flex flex-col gap-0.5" key={entry.hash}>
                <span title={entry.to}>{visitWords(entry, locale)}</span>
                {link === null ? null : (
                  <a className="self-start text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
                    {t('wallet.seeOnExplorer', locale)}
                  </a>
                )}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
