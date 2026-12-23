import React, { useMemo, useState } from 'react';
import { AlertTriangle, ShieldCheck, Zap, Shield } from 'lucide-react';
import { ArbRow, SimPosition, simulateMomentumLiquidation } from '@/lib/arbEngine';
import { Chip } from '@/components/base/badges/chip';
import { Meter } from '@/components/base/meter/meter';
import { benchoSound } from '@/lib/sound';
import { cx } from '@/utils/cx';

interface LiquidationLabProps {
  selectedRow: ArbRow | null;
  activeSimPos: SimPosition | null;
  deltaPot: number;
  sharkPot: number;
}

export const LiquidationLab: React.FC<LiquidationLabProps> = ({
  selectedRow,
  activeSimPos,
  deltaPot,
  sharkPot,
}) => {
  const [shockPct, setShockPct] = useState<number>(-28);

  const scenario = useMemo(() => {
    if (activeSimPos) {
      return {
        label: `Running Sim: ${activeSimPos.asset} ${activeSimPos.strike} ${activeSimPos.type} (${activeSimPos.qty} qty)`,
        spot: activeSimPos.spotEntry,
        strike: activeSimPos.strike,
        type: activeSimPos.type,
        qty: activeSimPos.qty,
        buyEntry: activeSimPos.buyEntry,
        sellEntry: activeSimPos.sellEntry,
        shortColl: activeSimPos.dir === 'D2S' ? sharkPot : deltaPot,
        longColl: activeSimPos.dir === 'D2S' ? deltaPot : sharkPot,
        shortVenue: activeSimPos.dir === 'D2S' ? 'Shark Exchange' : 'Delta Exchange',
        longVenue: activeSimPos.dir === 'D2S' ? 'Delta Exchange' : 'Shark Exchange',
      };
    }
    if (selectedRow) {
      return {
        label: `Selected Strike: ${selectedRow.asset} ${selectedRow.strike} ${selectedRow.type} (0.1 qty)`,
        spot: selectedRow.spot,
        strike: selectedRow.strike,
        type: selectedRow.type,
        qty: 0.1,
        buyEntry: selectedRow.buyPrice,
        sellEntry: selectedRow.sellPrice,
        shortColl: selectedRow.dir === 'D2S' ? sharkPot : deltaPot,
        longColl: selectedRow.dir === 'D2S' ? deltaPot : sharkPot,
        shortVenue: selectedRow.dir === 'D2S' ? 'Shark Exchange' : 'Delta Exchange',
        longVenue: selectedRow.dir === 'D2S' ? 'Delta Exchange' : 'Shark Exchange',
      };
    }
    // Realistic fallback matching video BTC 31k Put ($46,500 -> flash crash)
    return {
      label: 'Example: BTC 31,000 Put (0.2 qty · Buy Delta $35 / Sell Shark $70)',
      spot: 46500,
      strike: 31000,
      type: 'Put' as const,
      qty: 0.2,
      buyEntry: 35,
      sellEntry: 70,
      shortColl: sharkPot,
      longColl: deltaPot,
      shortVenue: 'Shark Exchange',
      longVenue: 'Delta Exchange',
    };
  }, [activeSimPos, selectedRow, deltaPot, sharkPot]);

  const sim = useMemo(
    () =>
      simulateMomentumLiquidation({
        spot: scenario.spot,
        strike: scenario.strike,
        type: scenario.type,
        qty: scenario.qty,
        buyEntry: scenario.buyEntry,
        sellEntry: scenario.sellEntry,
        shortAccountCollateral: scenario.shortColl,
        longAccountCollateral: scenario.longColl,
        shockPct,
      }),
    [scenario, shockPct],
  );

  const shortUsedPct = Math.min(100, Math.max(0, ((-sim.shortUnrealized) / Math.max(1, scenario.shortColl)) * 100));

  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-border-button-default bg-background-primary-default p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator-border pb-3">
        <div>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-status-yellow-text" />
            <h2 className="text-headline-medium text-text-primary">
              Quick Momentum &amp; Single-Account Liquidation Protocol
            </h2>
          </div>
          <p className="text-caption-1-regular text-text-secondary mt-0.5">
            {scenario.label} · Short Leg: <strong>{scenario.shortVenue} (${scenario.shortColl.toFixed(0)})</strong> · Long Leg: <strong>{scenario.longVenue} (${scenario.longColl.toFixed(0)})</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[-35, -25, -15, 15, 25, 35].map((pct) => (
            <button
              key={pct}
              type="button"
              onClick={() => {
                setShockPct(pct);
                if (Math.abs(pct) >= 25) benchoSound.danger();
                else benchoSound.tick();
              }}
              className={cx(
                'rounded-md border px-2.5 py-1 text-caption-1-semibold font-mono-tabular cursor-pointer transition-colors',
                shockPct === pct
                  ? 'border-blue-500 bg-status-blue-background text-status-blue-text'
                  : 'border-border-button-default bg-background-secondary-default text-text-secondary hover:bg-background-secondary-hover',
              )}
            >
              {pct > 0 ? `+${pct}%` : `${pct}%`}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Shock Slider + Margin Burn Meter */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2 text-caption-1-semibold">
            <span className="text-text-secondary">Spot Momentum Shock</span>
            <span className={cx('font-mono-tabular whitespace-nowrap', shockPct < 0 ? 'text-status-rose-text' : 'text-status-lime-text')}>
              {shockPct > 0 ? `+${shockPct}%` : `${shockPct}%`} (${Math.round(sim.shockedSpot).toLocaleString()})
            </span>
          </div>
          <input
            type="range"
            min={-45}
            max={45}
            step={1}
            value={shockPct}
            onChange={(e) => setShockPct(Number(e.target.value))}
            className="w-full accent-blue-500 cursor-pointer"
          />
          <div className="grid grid-cols-2 gap-2 pt-1 text-caption-1-regular font-mono-tabular">
            <div>
              <span className="text-text-tertiary block whitespace-nowrap">Shocked Mark</span>
              <strong className="text-text-primary">${sim.shockedMark.toFixed(2)}</strong>
            </div>
            <div>
              <span className="text-text-tertiary block whitespace-nowrap">Short Leg P&amp;L</span>
              <strong className={sim.shortUnrealized < 0 ? 'text-status-rose-text' : 'text-status-lime-text'}>
                {sim.shortUnrealized >= 0 ? `+$${sim.shortUnrealized.toFixed(2)}` : `-$${Math.abs(sim.shortUnrealized).toFixed(2)}`}
              </strong>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 flex flex-col justify-between gap-2 lg:col-span-2">
          <Meter
            label={`Short Account (${scenario.shortVenue}) Collateral Burn`}
            value={Math.round(shortUsedPct)}
            valueLabel={`${shortUsedPct.toFixed(1)}% burned · Eq $${Math.max(0, sim.shortEquityAfter).toFixed(2)}`}
            tone={shortUsedPct >= 85 ? 'error' : shortUsedPct >= 60 ? 'warning' : 'success'}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-caption-1-regular">
            <span className="text-text-secondary">
              Long Leg ({scenario.longVenue}) Equity jumps to:{' '}
              <strong className="font-mono-tabular text-status-lime-text">${sim.longEquityAfter.toFixed(2)}</strong>
            </span>
            <Chip variant="caption" color={sim.isLiquidated ? 'rose' : sim.closedEarly ? 'yellow' : 'lime'}>
              {sim.isLiquidated
                ? 'LIQUIDATION TRIGGERED (>=85% BURN)'
                : sim.closedEarly
                  ? '80% MARGIN STOP TRIGGERED'
                  : 'WITHIN SAFE MARGIN BUFFER'}
            </Chip>
          </div>
        </div>
      </div>

      {/* 3 Approaches Side-by-Side Answer */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* Approach A */}
        <div className="rounded-xl border border-rose-500/35 bg-status-rose-background/35 p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-status-rose-text">
              <Zap className="h-3.5 w-3.5" /> Approach A: Wait Till Liquidation
            </span>
            <Chip variant="caption" color="rose">AVOID</Chip>
          </div>
          <p className="text-caption-1-regular text-text-secondary">
            Waiting until {scenario.shortVenue} liquidates before closing {scenario.longVenue} is a <strong>trap</strong>:
          </p>
          <ul className="text-caption-2-regular text-text-secondary space-y-1 list-disc pl-4 font-mono-tabular">
            <li>Forced Liq Fee (0.20% notional): <strong className="text-status-rose-text">-${sim.forcedLiqFee.toFixed(2)}</strong></li>
            <li>Thin-Book Sweep Slippage: <strong className="text-status-rose-text">-${sim.thinBookSlippage.toFixed(2)}</strong></li>
            <li>3s Bounce Reversal Risk: <strong className="text-status-rose-text">-${sim.reversalWhipLoss.toFixed(2)}</strong></li>
          </ul>
          <div className="mt-auto pt-2 border-t border-separator-border flex justify-between text-body-medium font-mono-tabular">
            <span className="text-text-secondary">Projected Net Result:</span>
            <strong className={sim.approachANet >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
              {sim.approachANet >= 0 ? `+$${sim.approachANet.toFixed(2)}` : `-$${Math.abs(sim.approachANet).toFixed(2)}`}
            </strong>
          </div>
        </div>

        {/* Approach B */}
        <div className="rounded-xl border border-emerald-500/40 bg-status-lime-background/30 p-3.5 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-status-lime-text whitespace-nowrap">
              <ShieldCheck className="h-3.5 w-3.5" /> Approach B: 80% Margin Close
            </span>
            <Chip variant="caption" color="lime">BEST ACTIVE RULE</Chip>
          </div>
          <p className="text-caption-1-regular text-text-secondary">
            Auto-exit <strong>BOTH legs simultaneously</strong> via Limit-IOC when short account margin usage hits <strong>80%</strong> (before liquidation):
          </p>
          <ul className="text-caption-2-regular text-text-secondary space-y-1 list-disc pl-4 font-mono-tabular">
            <li>Forced Liquidation Penalty: <strong className="text-status-lime-text">$0.00</strong></li>
            <li>Unhedged Bounce Risk: <strong className="text-status-lime-text">$0.00 (simultaneous)</strong></li>
            <li>Retains initial arbitrage credit minus clean exit fees</li>
          </ul>
          <div className="mt-auto pt-2 border-t border-separator-border flex justify-between text-body-medium font-mono-tabular">
            <span className="text-text-secondary">Projected Net Result:</span>
            <strong className={sim.approachBNet >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
              {sim.approachBNet >= 0 ? `+$${sim.approachBNet.toFixed(2)}` : `-$${Math.abs(sim.approachBNet).toFixed(2)}`}
            </strong>
          </div>
        </div>

        {/* Approach C */}
        <div className="rounded-xl border border-blue-500/40 bg-status-blue-background/30 p-3.5 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-caption-1-semibold text-status-blue-text whitespace-nowrap">
              <Shield className="h-3.5 w-3.5" /> Approach C: Protective Wing
            </span>
            <Chip variant="caption" color="blue">BEST STRUCTURAL</Chip>
          </div>
          <p className="text-caption-1-regular text-text-secondary">
            Buy a far-OTM <strong>{Math.round(sim.wingStrike).toLocaleString()} {scenario.type}</strong> on {scenario.shortVenue} (~${sim.wingCostEst.toFixed(2)}) so short loss is strictly capped:
          </p>
          <ul className="text-caption-2-regular text-text-secondary space-y-1 list-disc pl-4 font-mono-tabular">
            <li>Max Margin Slashed: <strong className="text-status-blue-text">~65% – 80% lower</strong></li>
            <li>Liquidation Status: <strong className={sim.wingSurvived ? 'text-status-lime-text' : 'text-status-yellow-text'}>
              {sim.wingSurvived ? 'SURVIVES FLASH WICK' : 'CAPPED LOSS'}</strong></li>
            <li>Zero panic-exit pressure during 3AM volatility spikes</li>
          </ul>
          <div className="mt-auto pt-2 border-t border-separator-border flex justify-between text-body-medium font-mono-tabular">
            <span className="text-text-secondary">Projected Shock Net:</span>
            <strong className={sim.approachCNet >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
              {sim.approachCNet >= 0 ? `+$${sim.approachCNet.toFixed(2)}` : `-$${Math.abs(sim.approachCNet).toFixed(2)}`}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
};
