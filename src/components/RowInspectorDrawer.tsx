import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Layers, ShieldAlert, X } from 'lucide-react';
import { ArbRow, ExitMode, VENUE_SPECS, computeFullEconomics, exitModeLabel, fmtInr, fmtPrice, fmtUsd } from '@/lib/arbEngine';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { cx } from '@/utils/cx';

interface RowInspectorDrawerProps {
  row: ArbRow | null;
  exitMode: ExitMode;
  taxPct: number;
  onClose: () => void;
  onSimulate: (row: ArbRow) => void;
  onOpenStressLab: () => void;
}

interface L2Summary {
  loading: boolean;
  error?: string;
  buyVwap01: number;
  sellVwap01: number;
  netVwap01: number;
  buyVwap1: number;
  sellVwap1: number;
  netVwap1: number;
  availBuy: number;
  availSell: number;
}

function calcVwap(levels: Array<[number, number]>, targetQty: number): { vwap: number; filled: number } {
  let rem = targetQty;
  let cost = 0;
  let filled = 0;
  for (const [price, sz] of levels) {
    if (sz <= 0) continue;
    const take = Math.min(rem, sz);
    cost += take * price;
    filled += take;
    rem -= take;
    if (rem <= 1e-9) break;
  }
  return { vwap: filled > 0 ? cost / filled : 0, filled };
}

export const RowInspectorDrawer: React.FC<RowInspectorDrawerProps> = ({
  row,
  exitMode,
  taxPct,
  onClose,
  onSimulate,
  onOpenStressLab,
}) => {
  const [l2, setL2] = useState<L2Summary | null>(null);
  const [sharkBidInput, setSharkBidInput] = useState<string>('');
  const [sharkAskInput, setSharkAskInput] = useState<string>('');

  useEffect(() => {
    setSharkBidInput('');
    setSharkAskInput('');
  }, [row?.uid]);

  useEffect(() => {
    if (!row) {
      setL2(null);
      return;
    }
    let cancelled = false;
    setL2({
      loading: true,
      buyVwap01: row.buyPrice,
      sellVwap01: row.sellPrice,
      netVwap01: row.net01Usd,
      buyVwap1: row.buyPrice,
      sellVwap1: row.sellPrice,
      netVwap1: row.net1Usd,
      availBuy: row.buySz,
      availSell: row.sellSz,
    });

    (async () => {
      try {
        const [dRes, bRes] = await Promise.all([
          fetch(`https://api.india.delta.exchange/v2/l2orderbook/${encodeURIComponent(row.d.sym)}`).then((r) => r.json()),
          fetch(`https://api.bybit.com/v5/market/orderbook?category=option&symbol=${encodeURIComponent(row.b.sym)}&limit=25`).then((r) => r.json()),
        ]);
        if (cancelled) return;
        const dSells = ((dRes.result || {}).sell || []).map((x: { price: string; size: number }) => [Number(x.price), Number(x.size) * row.d.cv] as [number, number]);
        const dBuys = ((dRes.result || {}).buy || []).map((x: { price: string; size: number }) => [Number(x.price), Number(x.size) * row.d.cv] as [number, number]);
        const bAsks = ((bRes.result || {}).a || []).map((x: string[]) => [Number(x[0]), Number(x[1])] as [number, number]);
        const bBids = ((bRes.result || {}).b || []).map((x: string[]) => [Number(x[0]), Number(x[1])] as [number, number]);

        const buyLvls = row.dir === 'D2S' ? dSells : bAsks;
        const sellLvls = row.dir === 'D2S' ? bBids : dBuys;

        const bv01 = calcVwap(buyLvls, 0.1);
        const sv01 = calcVwap(sellLvls, 0.1);
        const bv1 = calcVwap(buyLvls, 1.0);
        const sv1 = calcVwap(sellLvls, 1.0);

        const availBuy = buyLvls.reduce((a, x) => a + x[1], 0);
        const availSell = sellLvls.reduce((a, x) => a + x[1], 0);

        setL2({
          loading: false,
          buyVwap01: bv01.vwap,
          sellVwap01: sv01.vwap,
          netVwap01: (sv01.vwap - bv01.vwap - row.feesUsd - row.taxUsd) * 0.1,
          buyVwap1: bv1.vwap,
          sellVwap1: sv1.vwap,
          netVwap1: sv1.vwap - bv1.vwap - row.feesUsd - row.taxUsd,
          availBuy,
          availSell,
        });
      } catch (err) {
        if (!cancelled) {
          setL2((prev) => (prev ? { ...prev, loading: false, error: (err as Error).message } : null));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [row?.uid]);

  if (!row) return null;

  const secondCfg = VENUE_SPECS[row.secondVenue];
  const e = row.econ;
  const deltaLots01 = Math.round(0.1 / row.d.cv);
  const deltaLots1 = Math.round(1.0 / row.d.cv);
  const fxRatio = row.dir === 'D2S' ? secondCfg.fx / 85 : 85 / secondCfg.fx;
  const g = row.greeks;
  const customSharkPx = row.dir === 'D2S' ? Number(sharkBidInput) : Number(sharkAskInput);
  const customCheck =
    row.isProxyQuote && customSharkPx > 0
      ? computeFullEconomics(
          row.spot,
          row.dir === 'D2S' ? row.buyPrice : customSharkPx,
          row.dir === 'D2S' ? customSharkPx : row.sellPrice,
          row.secondVenue,
          exitMode,
          taxPct,
          row.expInfo.bucket,
          row.dir,
        )
      : null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]" onClick={onClose}>
      <div
        className="relative flex h-full w-full max-w-[470px] flex-col border-l border-border-button-default bg-background-primary-default shadow-2xl"
        onClick={(eClick) => eClick.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-separator-border bg-background-secondary-default px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-title-3-semibold text-text-primary">
                {row.asset} {row.strike.toLocaleString()} {row.type}
              </h2>
              <Chip variant="caption" color={row.diffPct >= 450 ? 'purple' : row.diffPct > 100 ? 'lime' : 'blue'}>
                {row.diffPct.toFixed(1)}% Diff
              </Chip>
              <Chip variant="caption" color={row.riskScore === 'HIGH' ? 'rose' : row.riskScore === 'MED' ? 'yellow' : 'lime'}>
                RISK: {row.riskScore}
              </Chip>
            </div>
            <p className="text-caption-1-regular text-text-secondary mt-0.5 font-mono-tabular">
              Expiry: {row.expiry} ({row.expInfo.label}) · Spot {fmtUsd(row.spot, 0)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Inspector"
            className="rounded-lg border border-border-button-default bg-background-primary-default p-1.5 text-text-secondary hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Plain-English Action Plan: Where to Buy What & Sell What */}
          <div className="rounded-xl border border-emerald-500/35 bg-status-lime-background/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-caption-1-semibold uppercase tracking-wider text-status-lime-text">
                How to Monetize This Gap
              </span>
              <Chip variant="caption" color={row.dir === 'D2S' ? 'lime' : 'yellow'}>
                {row.dir === 'D2S' ? 'Cheap on Delta' : `+${row.asset === 'XAUT' ? 8 : 4}h Expiry Gap`}
              </Chip>
            </div>

            <div className="grid grid-cols-1 gap-2 font-mono-tabular text-caption-1-regular">
              <div className="flex items-center justify-between rounded-lg bg-background-primary-default/80 px-3 py-2 border border-separator-border">
                <div>
                  <span className="text-[10px] font-sans uppercase text-status-lime-text font-semibold block">Step 1 · BUY (Pay Ask)</span>
                  <strong className="text-text-primary">{row.buyVenueLabel}</strong>
                  <span className="text-text-tertiary block text-[10px]">{row.dir === 'D2S' ? row.d.sym : row.b.sym}</span>
                </div>
                <div className="text-right">
                  <strong className="text-body-semibold text-status-lime-text">{fmtPrice(row.buyPrice)}</strong>
                  <span className="text-[10px] text-text-tertiary block">Avail: {row.buySz.toFixed(2)} {row.asset}</span>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg bg-background-primary-default/80 px-3 py-2 border border-separator-border">
                <div>
                  <span className="text-[10px] font-sans uppercase text-status-yellow-text font-semibold block">Step 2 · SELL (Hit Bid)</span>
                  <strong className="text-text-primary">{row.sellVenueLabel}</strong>
                  <span className="text-text-tertiary block text-[10px]">{row.dir === 'D2S' ? row.b.sym : row.d.sym}</span>
                </div>
                <div className="text-right">
                  <strong className="text-body-semibold text-status-yellow-text">{fmtPrice(row.sellPrice)}</strong>
                  <span className="text-[10px] text-text-tertiary block">Avail: {row.sellSz.toFixed(2)} {row.asset}</span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-text-secondary flex items-center justify-between pt-1">
              <span>Lot Conversion: <strong>0.1 {row.asset}</strong> = {deltaLots01} Delta lots · <strong>1.0</strong> = {deltaLots1} lots</span>
              {secondCfg.fx !== 85 && (
                <span className="text-text-tertiary">FX: ₹85 vs ₹{secondCfg.fx} ({fxRatio.toFixed(3)}x)</span>
              )}
            </div>
          </div>

          {/* Black-Scholes Greeks & Pin-Risk Guard Telemetry */}
          <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 space-y-2.5 text-caption-1-regular">
            <div className="flex items-center justify-between">
              <span className="text-caption-1-semibold uppercase tracking-wider text-amber-300">
                Greeks, Touch Prob &amp; Risk Gates
              </span>
              <span className="text-[10.5px] font-mono-tabular text-text-tertiary">
                IV {g.ivPct.toFixed(1)}%
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 font-mono-tabular text-center">
              <div className="rounded-lg border border-separator-border bg-background-primary-default/80 py-1.5">
                <span className="block text-[9.5px] text-text-tertiary font-sans">Delta (Δ)</span>
                <strong className={cx(g.absDelta > 0.3 ? 'text-status-rose-text' : 'text-status-lime-text')}>
                  {g.delta >= 0 ? `+${g.delta.toFixed(2)}` : g.delta.toFixed(2)}
                </strong>
              </div>
              <div className="rounded-lg border border-separator-border bg-background-primary-default/80 py-1.5">
                <span className="block text-[9.5px] text-text-tertiary font-sans">Touch Prob</span>
                <strong className={cx(g.probTouchPct > 50 ? 'text-status-rose-text' : 'text-text-primary')}>
                  {g.probTouchPct.toFixed(0)}%
                </strong>
              </div>
              <div className="rounded-lg border border-separator-border bg-background-primary-default/80 py-1.5">
                <span className="block text-[9.5px] text-text-tertiary font-sans">Theta / day</span>
                <strong className="text-status-lime-text">${Math.abs(g.thetaPerDay).toFixed(2)}</strong>
              </div>
              <div className="rounded-lg border border-separator-border bg-background-primary-default/80 py-1.5">
                <span className="block text-[9.5px] text-text-tertiary font-sans">Pin Tail</span>
                <strong className={cx(row.pinRiskHrs > 0 ? 'text-status-yellow-text' : 'text-status-lime-text')}>
                  {row.pinRiskHrs > 0 ? `+${row.pinRiskHrs}h` : '0h'}
                </strong>
              </div>
            </div>
            {row.riskFlags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {row.riskFlags.map((f) => (
                  <Chip key={f} variant="caption" color={f.includes('STALE') || f.includes('HIGH') ? 'rose' : 'yellow'}>
                    {f}
                  </Chip>
                ))}
              </div>
            )}
            {row.pinRiskHrs > 0 && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <strong>Hedge Protocol:</strong> Long leg expires <strong>{row.pinRiskHrs}h early</strong>. At <strong>T-5m before 08:00 UTC</strong>, close Delta short or hedge <strong>{(g.absDelta * 0.1).toFixed(3)} {row.asset}</strong> perp (per 0.1 lot).
              </div>
            )}
          </div>

          {/* Proxy Quote Manual Verifier (Shark Live Bid/Ask Override) */}
          {row.isProxyQuote && (
            <div className="rounded-xl border border-amber-500/30 bg-background-secondary-default p-3.5 space-y-2 text-caption-1-regular">
              <div className="flex items-center justify-between">
                <span className="text-caption-1-semibold uppercase tracking-wider text-amber-300">
                  Live Shark Quote Verifier (Fixes Proxy Drift)
                </span>
                <Chip variant="caption" color="yellow">PROXY: BYBIT</Chip>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] font-sans text-text-tertiary">
                    {row.dir === 'D2S' ? 'Actual Shark BID ($)' : 'Actual Shark ASK ($)'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={row.dir === 'D2S' ? sharkBidInput : sharkAskInput}
                    onChange={(e) => (row.dir === 'D2S' ? setSharkBidInput(e.target.value) : setSharkAskInput(e.target.value))}
                    placeholder={fmtPrice(row.dir === 'D2S' ? row.sellPrice : row.buyPrice).replace('$', '')}
                    className="rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1 text-caption-1-medium text-text-primary outline-none focus:border-amber-400"
                  />
                </div>
                <div className="flex flex-col justify-center rounded-lg border border-separator-border bg-background-primary-default/70 px-2.5 py-1">
                  {customCheck ? (
                    <>
                      <span className={cx('text-[10px] font-sans font-semibold', customCheck.finalNetUsd > 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                        {customCheck.finalNetUsd > 0 ? 'REAL EDGE CONFIRMED' : 'PROXY DRIFT — SKIP'}
                      </span>
                      <strong className={cx('text-caption-1-semibold', customCheck.finalNetUsd > 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                        0.1 Net: {fmtUsd(customCheck.finalNetUsd * 0.1, 2)} ({customCheck.diffPct.toFixed(1)}%)
                      </strong>
                    </>
                  ) : (
                    <span className="text-[10.5px] font-sans text-text-tertiary">Paste live Shark quote to verify real net edge before executing.</span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Live L2 Depth Verification */}
          <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 space-y-2 font-mono-tabular text-caption-1-regular">
            <div className="flex items-center justify-between">
              <span className="text-caption-1-semibold font-sans text-status-blue-text uppercase flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5" /> Live L2 Orderbook VWAP Check
              </span>
              <span className="text-[10px] text-text-tertiary">{l2?.loading ? 'Fetching L2...' : 'Live Book'}</span>
            </div>
            {l2?.error ? (
              <p className="text-caption-2-regular text-status-rose-text">L2 unavailable: {l2.error}</p>
            ) : l2 ? (
              <>
                <div className="flex justify-between">
                  <span className="text-text-tertiary">0.1 {row.asset} Fill VWAP</span>
                  <span>Buy {fmtPrice(l2.buyVwap01)} <ArrowRight className="inline h-3 w-3" /> Sell {fmtPrice(l2.sellVwap01)} (Net <strong className={l2.netVwap01 >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>{fmtUsd(l2.netVwap01, 2)}</strong>)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-text-tertiary">1.0 {row.asset} Fill VWAP</span>
                  <span>Buy {fmtPrice(l2.buyVwap1)} <ArrowRight className="inline h-3 w-3" /> Sell {fmtPrice(l2.sellVwap1)} (Net <strong className={l2.netVwap1 >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>{fmtUsd(l2.netVwap1, 2)}</strong>)</span>
                </div>
                <div className="flex justify-between text-[10.5px] text-text-tertiary">
                  <span>Full Book Depth</span>
                  <span>Buy {l2.availBuy.toFixed(2)} {row.asset} · Sell {l2.availSell.toFixed(2)} {row.asset}</span>
                </div>
              </>
            ) : null}
          </div>

          {/* Exact Profit & Expense Breakdown (Separated Fees vs Tax) */}
          <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5 font-mono-tabular text-caption-1-regular">
            <div className="text-caption-1-semibold font-sans text-status-blue-text uppercase mb-1">
              Exact Profit &amp; Expense Receipt (0.1 vs 1.0 {row.asset})
            </div>
            <div className="flex justify-between text-[10.5px] text-text-tertiary pb-1 border-b border-separator-border">
              <span>Line Item</span>
              <span>0.1 {row.asset} / 1.0 {row.asset}</span>
            </div>
            <div className="flex justify-between"><span className="text-text-tertiary">Gross Spread</span><strong>{fmtUsd(e.gross * 0.1, 3)} / {fmtUsd(e.gross, 2)}</strong></div>
            <div className="flex justify-between"><span className="text-text-tertiary">Delta Entry + 18% GST</span><span className="text-status-rose-text">{fmtUsd(-e.deltaEntryFee * 0.1, 3)} / {fmtUsd(-e.deltaEntryFee, 2)}</span></div>
            <div className="flex justify-between"><span className="text-text-tertiary">{secondCfg.short} Entry + GST</span><span className="text-status-rose-text">{fmtUsd(-e.venueEntryFee * 0.1, 3)} / {fmtUsd(-e.venueEntryFee, 2)}</span></div>
            <div className="flex justify-between"><span className="text-text-tertiary">{exitModeLabel(exitMode)}</span><span className={e.exitFees > 0 ? 'text-status-rose-text' : 'text-status-lime-text'}>{fmtUsd(-e.exitFees * 0.1, 3)} / {fmtUsd(-e.exitFees, 2)}</span></div>
            <div className="flex justify-between"><span className="text-text-tertiary">India Tax ({taxPct}%)</span><span className={e.taxUsd > 0 ? 'text-status-rose-text' : 'text-status-lime-text'}>{fmtUsd(-e.taxUsd * 0.1, 3)} / {fmtUsd(-e.taxUsd, 2)}</span></div>
            <div className="flex justify-between border-t border-separator-border pt-2 mt-1 text-body-semibold">
              <span>FINAL NET PROFIT</span>
              <span className={cx(row.net01Usd >= 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                {fmtUsd(row.net01Usd, 2)} ({fmtInr(row.net01Inr)}) / {fmtUsd(row.net1Usd, 2)}
              </span>
            </div>
          </div>

          {/* Margin Required Split */}
          <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5 font-mono-tabular text-caption-1-regular">
            <div className="text-caption-1-semibold font-sans text-status-yellow-text uppercase mb-1">
              Margin Required Per Exchange (0.1 / 1.0)
            </div>
            <div className="flex justify-between"><span className="text-text-tertiary">Delta Margin Locked</span><strong>{fmtUsd(row.deltaMargin01, 2)} / {fmtUsd(row.deltaMargin1, 0)}</strong></div>
            <div className="flex justify-between"><span className="text-text-tertiary">{secondCfg.short} Margin Locked</span><strong>{fmtUsd(row.secondMargin01, 2)} / {fmtUsd(row.secondMargin1, 0)}</strong></div>
            <div className="flex justify-between border-t border-separator-border pt-1.5 font-bold">
              <span>Total Margin Used ($ / ₹)</span>
              <span className="text-status-yellow-text">{fmtUsd(row.totalMargin01, 2)} ({fmtInr(row.totalMargin01Inr)}) / {fmtUsd(row.totalMargin1, 0)}</span>
            </div>
            <div className="flex justify-between text-[11.5px] font-semibold">
              <span className="text-text-tertiary">True INR ROC % (Growth/Day)</span>
              <span className={row.rocInrPct >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                {row.rocInrPct.toFixed(2)}% ({row.rocInrPerDay.toFixed(2)}%/day)
              </span>
            </div>
            <div className="flex justify-between text-[11px] text-text-tertiary pt-1">
              <span>Auto-Sim Status</span>
              <span className={row.simEligible ? 'text-status-lime-text font-semibold' : 'text-status-yellow-text'}>
                {row.filterReason}
              </span>
            </div>
          </div>
        </div>

        {/* Sticky Drawer Footer Actions */}
        <div className="flex items-center gap-2.5 border-t border-separator-border bg-background-secondary-default px-5 py-3.5">
          <Button
            variant="primary"
            size="medium"
            className="flex-1"
            leadingIcon={CheckCircle2}
            onClick={() => onSimulate(row)}
          >
            Simulate Trade ($500+$500)
          </Button>
          <Button
            variant="secondary"
            size="medium"
            leadingIcon={ShieldAlert}
            onClick={() => {
              onClose();
              onOpenStressLab();
            }}
          >
            Stress Lab
          </Button>
        </div>
      </div>
    </div>
  );
};
