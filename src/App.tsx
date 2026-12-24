import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Coins,
  Layers,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { Spotlight } from '@/components/ui/spotlight';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Chip } from '@/components/base/badges/chip';
import { Meter } from '@/components/base/meter/meter';
import { Button } from '@/components/base/buttons/button';
import { LatencyTelemetry } from '@/components/LatencyTelemetry';
import { LiquidationLab } from '@/components/LiquidationLab';
import { RowInspectorDrawer } from '@/components/RowInspectorDrawer';
import { AladdinLogo } from '@/components/AladdinLogo';
import { benchoSound } from '@/lib/sound';
import {
  ASSETS,
  ArbRow,
  AssetSymbol,
  ExitMode,
  ExpiryBucket,
  SimPosition,
  SimState,
  TickerLeg,
  VENUE_SPECS,
  XautVenue,
  buildArbitrageRows,
  calcDeltaFeePerUnit,
  calcIntrinsicValue,
  calcRebalanceAdvice,
  calcSettlementPayoff,
  calcVenueFeePerUnit,
  fmtInr,
  fmtPrice,
  fmtUsd,
  parseBybitTicker,
  parseDeltaTicker,
} from '@/lib/arbEngine';
import { cx } from '@/utils/cx';

const SIM_STORAGE_KEY = 'nullhive_pro_sim_v2';
const DEFAULT_BOT_URL =
  typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)
    ? 'http://127.0.0.1:8787'
    : 'https://raw.githubusercontent.com/Gourav-Balyan/all-a-din-screnner/main/server/sim_state.json';

function loadSim(): SimState {
  try {
    const raw = JSON.parse(localStorage.getItem(SIM_STORAGE_KEY) || 'null');
    if (raw && raw.delta && raw.shark) return raw;
  } catch (_) {}
  return {
    delta: { cash: 500, locked: 0 },
    shark: { cash: 500, locked: 0 },
    open: [],
    closed: [],
    realizedNetUsd: 0,
  };
}

function formatCountdown(ms: number): string {
  if (ms <= 0) return 'EXPIRED';
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m`;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

interface ToastMsg {
  id: number;
  tone: 'ok' | 'warn' | 'err';
  text: string;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'screener' | 'suggestions' | 'sim' | 'lab'>('screener');
  const [sugRankBy, setSugRankBy] = useState<'rocInrPct' | 'rocInrPerDay'>('rocInrPct');
  const [sugScope, setSugScope] = useState<'ALL' | 'TODAY_NEXT' | 'SAFE'>('ALL');
  const [paused, setPaused] = useState(false);
  const [autoSim, setAutoSim] = useState(true);
  const [safeBuffer75, setSafeBuffer75] = useState(true);
  const [enforceDeltaGate, setEnforceDeltaGate] = useState(true);
  const [enforceS2DPinGate, setEnforceS2DPinGate] = useState(true);
  const [soundOn, setSoundOn] = useState(true);

  // Filters & Market Scope (Default: Delta ₹85 vs Shark ₹88 on BTC + ETH, optional XAUT via Bybit/CoinSwitch)
  const [includeXaut, setIncludeXaut] = useState(false);
  const [xautVenue, setXautVenue] = useState<XautVenue>('BYBIT');
  const [assetFilter, setAssetFilter] = useState<'ALL' | AssetSymbol>('ALL');
  const [dirFilter, setDirFilter] = useState<'BOTH' | 'D2S' | 'S2D'>('BOTH');
  const [bucketFilter, setBucketFilter] = useState<'ALL' | ExpiryBucket>('ALL');
  const [minPct, setMinPct] = useState<number>(0);
  const [minFillableSz, setMinFillableSz] = useState<number>(0.05);
  const [hideStaleTicks, setHideStaleTicks] = useState<boolean>(true);
  const [exitMode, setExitMode] = useState<ExitMode>('HOLD_OTM');
  const [taxPct, setTaxPct] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'net01Usd' | 'net01Inr' | 'diffPct' | 'net1Usd' | 'rocInrPct' | 'rocInrPerDay' | 'rocPeriodPct'>('net01Usd');
  const [refreshMs, setRefreshMs] = useState<number>(1000);

  // Row Stability: prices update every 1s in-place; row sort order updates every 5s unless hovering or drawer open
  const [isHoveringTable, setIsHoveringTable] = useState(false);
  const [sortEpoch, setSortEpoch] = useState(0);
  const frozenOrderRef = useRef<string[]>([]);

  // Trajectory Calculator Inputs
  const [trajCap, setTrajCap] = useState<number>(1000);
  const [trajDiffPct, setTrajDiffPct] = useState<number>(120);
  const [trajTradesWk, setTrajTradesWk] = useState<number>(5);
  const [trajMarginMult, setTrajMarginMult] = useState<number>(25);
  const [trajUtilPct, setTrajUtilPct] = useState<number>(75);
  const [trajDays, setTrajDays] = useState<number>(90);

  // Live Feeds State
  const deltaMapRef = useRef<Map<string, TickerLeg>>(new Map());
  const bybitMapRef = useRef<Map<string, TickerLeg>>(new Map());
  const subscribedRef = useRef<Set<string>>(new Set());
  const wsDeltaRef = useRef<WebSocket | null>(null);
  const wsBybitRef = useRef<WebSocket | null>(null);

  const [wsDeltaReady, setWsDeltaReady] = useState(false);
  const [wsBybitReady, setWsBybitReady] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [lastUpdate, setLastUpdate] = useState('--');
  const [feedTick, setFeedTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [simState, setSimState] = useState<SimState>(loadSim);
  const [botMode, setBotMode] = useState<'local' | 'remote'>(() =>
    localStorage.getItem('nullhive_bot_mode') === 'remote' ? 'remote' : 'local',
  );
  const [botUrl, setBotUrl] = useState<string>(
    () => localStorage.getItem('nullhive_bot_url') || DEFAULT_BOT_URL,
  );
  const [remoteStatus, setRemoteStatus] = useState<'offline' | 'connected'>('offline');
  const [toasts, setToasts] = useState<ToastMsg[]>([]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    localStorage.setItem('nullhive_bot_mode', botMode);
  }, [botMode]);

  useEffect(() => {
    localStorage.setItem('nullhive_bot_url', botUrl);
  }, [botUrl]);

  const pushToast = useCallback((tone: ToastMsg['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [{ id, tone, text }, ...prev].slice(0, 3));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const saveSim = useCallback((next: SimState) => {
    setSimState(next);
    localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(next));
  }, []);

  // Recompute matched rows cleanly (with hard Greeks & +4h S2D pin-risk gates)
  const { rows, matchedCount, simEligCount } = useMemo(() => {
    void feedTick;
    return buildArbitrageRows(
      deltaMapRef.current,
      bybitMapRef.current,
      includeXaut,
      xautVenue,
      exitMode,
      taxPct,
      minFillableSz,
      hideStaleTicks,
      { enforceDeltaGate, enforceS2DPinGate, maxAbsDelta: 0.3, blockNakedS2DWithinHrs: 6 },
    );
  }, [feedTick, includeXaut, xautVenue, exitMode, taxPct, minFillableSz, hideStaleTicks, enforceDeltaGate, enforceS2DPinGate]);

  const selectedRow = useMemo(
    () => rows.find((r) => r.uid === selectedUid) || null,
    [rows, selectedUid],
  );

  // Periodically bump sortEpoch every 5s when not hovering or inspecting
  useEffect(() => {
    const id = setInterval(() => {
      if (!paused && !isHoveringTable && !selectedUid) {
        setSortEpoch((e) => e + 1);
      }
    }, 5000);
    return () => clearInterval(id);
  }, [paused, isHoveringTable, selectedUid]);

  // Also immediately refresh sort order when user changes any filter or sort key
  useEffect(() => {
    setSortEpoch((e) => e + 1);
  }, [assetFilter, dirFilter, bucketFilter, minPct, sortBy, includeXaut, xautVenue, exitMode, taxPct, minFillableSz, hideStaleTicks]);

  // Filtered + Order-Stabilized Table Rows
  const { visibleRows, totalFiltered } = useMemo(() => {
    const matched = rows.filter((r) => {
      if (assetFilter !== 'ALL' && r.asset !== assetFilter) return false;
      if (dirFilter !== 'BOTH' && r.dir !== dirFilter) return false;
      if (bucketFilter !== 'ALL' && r.expInfo.bucket !== bucketFilter) return false;
      if (r.diffPct < minPct) return false;
      return true;
    });

    const byUid = new Map(matched.map((r) => [r.uid, r]));

    // Recompute rank order on sortEpoch change (or initial load)
    if (frozenOrderRef.current.length === 0 || (!isHoveringTable && !selectedUid)) {
      const sorted = [...matched].sort((a, b) => (b[sortBy] || -Infinity) - (a[sortBy] || -Infinity));
      frozenOrderRef.current = sorted.map((r) => r.uid);
    }

    const ordered: ArbRow[] = [];
    const used = new Set<string>();
    for (const uid of frozenOrderRef.current) {
      const item = byUid.get(uid);
      if (item) {
        ordered.push(item);
        used.add(uid);
      }
    }
    // Append any newly appeared matching rows
    for (const r of matched) {
      if (!used.has(r.uid)) ordered.push(r);
    }

    return { visibleRows: ordered.slice(0, 75), totalFiltered: matched.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortEpoch, assetFilter, dirFilter, bucketFilter, minPct, sortBy]);

  // Sync 24/7 Cloud Daemon when botMode === 'remote'
  useEffect(() => {
    if (botMode !== 'remote') {
      setRemoteStatus('offline');
      return;
    }
    let alive = true;
    const base = botUrl.replace(/\/+$/, '');
    const pull = async () => {
      try {
        const target = base.endsWith('.json') ? `${base}?t=${Date.now()}` : `${base}/api/sim-state`;
        const res = await fetch(target);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as SimState;
        if (!alive || !data?.delta || !data?.shark) return;
        setSimState(data);
        setRemoteStatus('connected');
        if (typeof data.bot?.autoSimEnabled === 'boolean') setAutoSim(data.bot.autoSimEnabled);
        if (typeof data.bot?.safeBuffer75 === 'boolean') setSafeBuffer75(data.bot.safeBuffer75);
      } catch (_) {
        if (alive) setRemoteStatus('offline');
      }
    };
    pull();
    const timer = setInterval(pull, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [botMode, botUrl]);

  const postBotAction = useCallback(
    async (endpoint: '/api/sim-reset' | '/api/sim-config' | '/api/sim-settle-all' | '/api/sim-import', body?: Record<string, unknown>) => {
      const base = botUrl.replace(/\/+$/, '');
      if (base.endsWith('.json')) {
        pushToast('warn', 'GitHub Actions JSON feed is read-only from browser; update config via repo or local daemon.');
        return;
      }
      try {
        const res = await fetch(`${base}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as SimState;
        if (data?.delta && data?.shark) {
          setSimState(data);
          setRemoteStatus('connected');
        }
      } catch (err) {
        setRemoteStatus('offline');
        pushToast('err', `24/7 Bot unreachable (${String(err)})`);
      }
    },
    [botUrl, pushToast],
  );

  // Auto-settle expired simulated trades using REAL live spot (true ITM vs OTM settlement!)
  useEffect(() => {
    if (botMode === 'remote') return;
    const now = Date.now();
    const hasExpired = simState.open.some((p) => p.expSettleMs > 0 && p.expSettleMs < now);
    if (!hasExpired) return;
    setSimState((prev) => {
      let dCash = prev.delta.cash;
      let dLock = prev.delta.locked;
      let sCash = prev.shark.cash;
      let sLock = prev.shark.locked;
      let realized = prev.realizedNetUsd;
      const stillOpen: SimPosition[] = [];
      const newlyClosed = [...prev.closed];

      for (const pos of prev.open) {
        if (pos.expSettleMs > 0 && pos.expSettleMs < now) {
          const live = rows.find((r) => r.key === pos.key && r.dir === pos.dir);
          const spotAtExpiry = live?.spot || pos.spotEntry;
          const pay = calcSettlementPayoff(pos, spotAtExpiry, taxPct);
          dLock = Math.max(0, dLock - pos.dLock);
          sLock = Math.max(0, sLock - pos.sLock);
          dCash += pay.dCashDelta;
          sCash += pay.sCashDelta;
          realized += pay.finalNet;
          newlyClosed.unshift({
            ...pos,
            settledMode: pay.settledMode,
            finalNet: pay.finalNet,
            settledAt: new Date().toLocaleTimeString(),
          });
        } else {
          stillOpen.push(pos);
        }
      }

      const next: SimState = {
        delta: { cash: dCash, locked: dLock },
        shark: { cash: sCash, locked: sLock },
        open: stillOpen,
        closed: newlyClosed.slice(0, 40),
        realizedNetUsd: realized,
      };
      localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    pushToast('ok', 'Auto-settled expired simulated trade(s) and released margin.');
  }, [simState.open, taxPct, pushToast]);

  // Execute Simulated Paper Trade ($500 Delta + $500 Shark)
  const executeSimTrade = useCallback(
    (row: ArbRow, isManual: boolean) => {
      if (row.asset === 'XAUT') {
        if (isManual) pushToast('warn', 'XAUT is priced via Bybit/CoinSwitch, not Shark $500+$500 sim desk.');
        return;
      }
      if (simState.open.some((p) => p.uid === row.uid)) {
        if (isManual) pushToast('warn', `${row.asset} ${row.strike} ${row.type} is already open in Sim Desk.`);
        return;
      }

      const dFree = Math.max(0, simState.delta.cash - simState.delta.locked);
      const sFree = Math.max(0, simState.shark.cash - simState.shark.locked);
      const maxRatio = safeBuffer75 ? 0.75 : 1.0;
      const perTradeCap = safeBuffer75 ? 0.25 : 1.0;
      const dBudget = Math.min(dFree * maxRatio, simState.delta.cash * perTradeCap);
      const sBudget = Math.min(sFree * maxRatio, simState.shark.cash * perTradeCap);

      if (dBudget < 2 || sBudget < 10) {
        if (isManual) {
          benchoSound.danger();
          pushToast('err', `Insufficient free margin (Δ Free ${fmtUsd(dFree)}, Shark Free ${fmtUsd(sFree)}).`);
        }
        return;
      }

      const maxD = dBudget / Math.max(1, row.deltaMargin1);
      const maxS = sBudget / Math.max(1, row.secondMargin1);
      let qty = Math.min(row.fillableSz, maxD, maxS);
      qty = Math.floor(qty * 100) / 100;

      if (qty < 0.01) {
        if (isManual) {
          benchoSound.danger();
          pushToast(
            'err',
            `Cannot size 0.01 ${row.asset}: need Δ ${fmtUsd(row.deltaMargin1 * 0.01)} (free ${fmtUsd(dBudget)}) & Shark ${fmtUsd(row.secondMargin1 * 0.01)} (free ${fmtUsd(sBudget)}).`,
          );
        }
        return;
      }

      const dLock = row.deltaMargin1 * qty;
      const sLock = row.secondMargin1 * qty;
      const newPos: SimPosition = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid: row.uid,
        key: row.key,
        dir: row.dir,
        asset: row.asset,
        expiry: row.expiry,
        expSettleMs: row.expInfo.shortSettleMs,
        bucket: row.expInfo.bucket,
        strike: row.strike,
        type: row.type,
        secondVenue: row.secondVenue,
        qty,
        spotEntry: row.spot,
        buyEntry: row.buyPrice,
        sellEntry: row.sellPrice,
        diffPct: row.diffPct,
        entryFees: (row.econ.deltaEntryFee + row.econ.venueEntryFee) * qty,
        dLock,
        sLock,
        expectedOtmNetUsd: (row.grossUsd - (row.econ.deltaEntryFee + row.econ.venueEntryFee)) * qty,
        openedAt: new Date().toLocaleTimeString(),
        ruleTag: row.simRuleTag || 'MANUAL',
        pinRiskHrs: row.pinRiskHrs,
        entryAbsDelta: row.greeks.absDelta,
        entryIvPct: row.greeks.ivPct,
      };

      benchoSound.fill();
      saveSim({
        ...simState,
        delta: { ...simState.delta, locked: simState.delta.locked + dLock },
        shark: { ...simState.shark, locked: simState.shark.locked + sLock },
        open: [newPos, ...simState.open],
      });
      pushToast('ok', `Simulated ${qty} ${row.asset} ${row.strike}${row.type[0]} (${row.diffPct.toFixed(0)}%) — Buy ${row.buyVenueLabel} ${fmtPrice(row.buyPrice)} → Sell ${row.sellVenueLabel} ${fmtPrice(row.sellPrice)}.`);
    },
    [simState, safeBuffer75, saveSim, pushToast],
  );

  // Auto-Sim Rule v3 Trigger: Ranks by Growth/Day (rocInrPerDay) & preserves 25% Sniper Reserve unless fat jackpot (>=100% on $20+ BTC / $3+ ETH)
  useEffect(() => {
    if (botMode === 'remote' || !autoSim || !rows.length || simState.open.length >= 8) return;
    const bestElig = rows
      .filter((r) => {
        if (!r.simEligible || simState.open.some((p) => p.uid === r.uid)) return false;
        const isJackpot = r.diffPct >= 100 && r.buyPrice >= (r.asset === 'BTC' ? 20 : 3);
        if (!isJackpot && safeBuffer75) {
          const dFreeRatio = Math.max(0, simState.delta.cash - simState.delta.locked) / Math.max(1, simState.delta.cash);
          const sFreeRatio = Math.max(0, simState.shark.cash - simState.shark.locked) / Math.max(1, simState.shark.cash);
          if (dFreeRatio < 0.25 || sFreeRatio < 0.25) return false;
        }
        return true;
      })
      .sort((a, b) => b.rocInrPerDay - a.rocInrPerDay || b.rocInrPct - a.rocInrPct)[0];
    if (bestElig) {
      executeSimTrade(bestElig, false);
    }
  }, [botMode, rows, autoSim, safeBuffer75, simState, executeSimTrade]);

  const settleSimPos = useCallback(
    (posId: string, mode: 'OTM' | 'CLOSE_MARKET') => {
      if (botMode === 'remote') {
        postBotAction('/api/sim-settle-all', { id: posId });
        return;
      }
      const idx = simState.open.findIndex((p) => p.id === posId);
      if (idx === -1) return;
      const pos = simState.open[idx];
      let grossPnl = (pos.sellEntry - pos.buyEntry) * pos.qty;
      let exitFee = 0;

      if (mode === 'CLOSE_MARKET') {
        const live = rows.find((r) => r.uid === pos.uid);
        if (live) {
          const cBuy = pos.dir === 'D2S' ? live.d.bid : live.b.bid;
          const cSell = pos.dir === 'D2S' ? live.b.ask : live.d.ask;
          if (cBuy > 0 && cSell > 0) {
            grossPnl = ((cBuy - pos.buyEntry) + (pos.sellEntry - cSell)) * pos.qty;
            exitFee = (calcDeltaFeePerUnit(live.spot, cBuy) + calcVenueFeePerUnit(live.spot, cSell, pos.secondVenue)) * pos.qty;
          }
        }
      }

      const preTax = grossPnl - pos.entryFees - exitFee;
      const taxable = Math.max(0, taxPct >= 31.1 ? grossPnl : preTax);
      const tax = taxable * (taxPct / 100);
      const finalNet = preTax - tax;

      const nextOpen = [...simState.open];
      nextOpen.splice(idx, 1);

      const dCashDelta = pos.dir === 'D2S'
        ? -pos.buyEntry * pos.qty - pos.entryFees * 0.35
        : pos.sellEntry * pos.qty - pos.entryFees * 0.35 - exitFee - tax;
      const sCashDelta = pos.dir === 'D2S'
        ? pos.sellEntry * pos.qty - pos.entryFees * 0.65 - exitFee - tax
        : -pos.buyEntry * pos.qty - pos.entryFees * 0.65;

      benchoSound.tick();
      saveSim({
        delta: {
          cash: simState.delta.cash + dCashDelta,
          locked: Math.max(0, simState.delta.locked - pos.dLock),
        },
        shark: {
          cash: simState.shark.cash + sCashDelta,
          locked: Math.max(0, simState.shark.locked - pos.sLock),
        },
        open: nextOpen,
        closed: [
          { ...pos, settledMode: mode === 'OTM' ? 'Settled OTM' : 'Closed Market', finalNet, settledAt: new Date().toLocaleTimeString() },
          ...simState.closed,
        ].slice(0, 40),
        realizedNetUsd: simState.realizedNetUsd + finalNet,
      });
      pushToast('ok', `Closed ${pos.asset} ${pos.strike}${pos.type[0]} (${fmtUsd(finalNet, 2)}).`);
    },
    [botMode, postBotAction, simState, rows, taxPct, saveSim, pushToast],
  );

  // Dual WebSockets + Direct CORS REST Feed
  const syncWsSubs = useCallback((currentRows: ArbRow[]) => {
    const top = [...currentRows].sort((a, b) => b.grossUsd - a.grossUsd).slice(0, 25);
    const needDelta: string[] = [];
    const needBybit: string[] = [];
    for (const r of top) {
      if (!subscribedRef.current.has(r.d.sym)) {
        subscribedRef.current.add(r.d.sym);
        needDelta.push(r.d.sym);
      }
      if (!subscribedRef.current.has(r.b.sym)) {
        subscribedRef.current.add(r.b.sym);
        needBybit.push(`tickers.${r.b.sym}`);
      }
    }
    if (wsDeltaRef.current?.readyState === 1 && needDelta.length) {
      wsDeltaRef.current.send(JSON.stringify({ type: 'subscribe', payload: { channels: [{ name: 'tickers', symbols: needDelta }] } }));
    }
    if (wsBybitRef.current?.readyState === 1 && needBybit.length) {
      for (let i = 0; i < needBybit.length; i += 10) {
        wsBybitRef.current.send(JSON.stringify({ op: 'subscribe', args: needBybit.slice(i, i + 10) }));
      }
    }
  }, []);

  useEffect(() => {
    syncWsSubs(rows);
  }, [rows, syncWsSubs]);

  useEffect(() => {
    let alive = true;
    let dPing: ReturnType<typeof setInterval>;
    let bPing: ReturnType<typeof setInterval>;

    const connectDelta = () => {
      if (!alive) return;
      const ws = new WebSocket('wss://socket.india.delta.exchange');
      wsDeltaRef.current = ws;
      ws.onopen = () => {
        setWsDeltaReady(true);
        subscribedRef.current.clear();
        dPing = setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
        }, 25000);
      };
      ws.onclose = () => {
        setWsDeltaReady(false);
        clearInterval(dPing);
        if (alive) setTimeout(connectDelta, 3000);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'tickers' && msg.symbol && msg.quotes) {
            for (const v of deltaMapRef.current.values()) {
              if (v.sym === msg.symbol) {
                v.bid = Number(msg.quotes.best_bid || v.bid);
                v.ask = Number(msg.quotes.best_ask || v.ask);
                v.bidSz = Number(msg.quotes.bid_size || 0) * v.cv;
                v.askSz = Number(msg.quotes.ask_size || 0) * v.cv;
                setFeedTick((t) => t + 1);
                break;
              }
            }
          }
        } catch (_) {}
      };
    };

    const connectBybit = () => {
      if (!alive) return;
      const ws = new WebSocket('wss://stream.bybit.com/v5/public/option');
      wsBybitRef.current = ws;
      ws.onopen = () => {
        setWsBybitReady(true);
        bPing = setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ op: 'ping' }));
        }, 18000);
      };
      ws.onclose = () => {
        setWsBybitReady(false);
        clearInterval(bPing);
        if (alive) setTimeout(connectBybit, 3000);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.topic?.startsWith('tickers.') && msg.data) {
            const d = msg.data;
            for (const v of bybitMapRef.current.values()) {
              if (v.sym === d.symbol) {
                if (d.bid1Price !== undefined) v.bid = Number(d.bid1Price || 0);
                if (d.ask1Price !== undefined) v.ask = Number(d.ask1Price || 0);
                if (d.bid1Size !== undefined) v.bidSz = Number(d.bid1Size || 0);
                if (d.ask1Size !== undefined) v.askSz = Number(d.ask1Size || 0);
                setFeedTick((t) => t + 1);
                break;
              }
            }
          }
        } catch (_) {}
      };
    };

    connectDelta();
    connectBybit();

    return () => {
      alive = false;
      clearInterval(dPing);
      clearInterval(bPing);
      wsDeltaRef.current?.close();
      wsBybitRef.current?.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      if (paused || !active) return;
      const t0 = performance.now();
      const activeAssets: AssetSymbol[] = includeXaut ? ['BTC', 'ETH', 'XAUT'] : ['BTC', 'ETH'];
      try {
        const jobs = activeAssets.flatMap((asset) => [
          fetch(`https://api.india.delta.exchange/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${asset}`)
            .then((r) => r.json())
            .then((d) => ({ ex: 'delta' as const, list: (d.result || []) as Record<string, unknown>[] })),
          fetch(`https://api.bybit.com/v5/market/tickers?category=option&baseCoin=${asset}`)
            .then((r) => r.json())
            .then((d) => ({ ex: 'bybit' as const, asset, list: ((d.result || {}).list || []) as Record<string, unknown>[] })),
        ]);
        const res = await Promise.all(jobs);
        for (const item of res) {
          if (item.ex === 'delta') {
            for (const raw of item.list) {
              const p = parseDeltaTicker(raw);
              if (p) deltaMapRef.current.set(p.key, p);
            }
          } else {
            for (const raw of item.list) {
              const p = parseBybitTicker(raw, item.asset);
              if (p) bybitMapRef.current.set(p.key, p);
            }
          }
        }
        setLatencyMs(Math.round(performance.now() - t0));
        setLastUpdate(new Date().toLocaleTimeString());
        setFeedTick((t) => t + 1);
      } catch (_) {}
    };
    poll();
    const timer = setInterval(poll, refreshMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [paused, refreshMs, includeXaut]);

  const simTelemetry = useMemo(() => {
    let totalMtm = 0;
    let deltaUnr = 0;
    let sharkUnr = 0;
    let openExpectedNetUsd = 0;
    let openExpectedNetInr = 0;
    let manualExpectedNetInr = 0;
    let autoExpectedNetInr = 0;
    let manualCount = 0;
    let autoCount = 0;
    let netPortfolioDelta = 0;

    const unlockMap = new Map<
      string,
      {
        expiry: string;
        expSettleMs: number;
        count: number;
        dUnlock: number;
        sUnlock: number;
        totalUnlock: number;
        expectedNetUsd: number;
        expectedNetInr: number;
      }
    >();

    const openEnriched = simState.open.map((pos) => {
      const live = rows.find((r) => r.key === pos.key && r.dir === pos.dir);
      const spotNow = live?.spot || pos.spotEntry;
      const intrinsicNow = calcIntrinsicValue(spotNow, pos.strike, pos.type);
      let cBuy = 0;
      let cSell = 0;
      if (live) {
        cBuy = pos.dir === 'D2S' ? live.d.bid : live.b.bid;
        cSell = pos.dir === 'D2S' ? live.b.ask : live.d.ask;
      }
      // Conservative fallback: NEVER optimistically assume full OTM profit if BBO vanishes!
      if (cBuy <= 0 || cSell <= 0) {
        cBuy = intrinsicNow;
        cSell = intrinsicNow;
      }
      const longUnr = (cBuy - pos.buyEntry) * pos.qty;
      const shortUnr = (pos.sellEntry - cSell) * pos.qty;
      const mtm = longUnr + shortUnr - pos.entryFees;
      deltaUnr += pos.dir === 'D2S' ? longUnr : shortUnr;
      sharkUnr += pos.dir === 'D2S' ? shortUnr : longUnr;
      totalMtm += mtm;

      // Exact expected net profit (post-entry-fees & taxPct, OTM basis)
      const grossLocked = (pos.sellEntry - pos.buyEntry) * pos.qty;
      const preTaxExp = grossLocked - pos.entryFees;
      const expTax = Math.max(0, taxPct >= 31.1 ? grossLocked : preTaxExp) * (taxPct / 100);
      const expNetUsd = preTaxExp - expTax;
      const secondFx = VENUE_SPECS[pos.secondVenue]?.fx ?? 88;
      const expDInr = pos.dir === 'D2S'
        ? (-pos.buyEntry * pos.qty - pos.entryFees * 0.35) * 85
        : (pos.sellEntry * pos.qty - pos.entryFees * 0.35) * 85;
      const expSInr = pos.dir === 'D2S'
        ? (pos.sellEntry * pos.qty - pos.entryFees * 0.65) * secondFx
        : (-pos.buyEntry * pos.qty - pos.entryFees * 0.65) * secondFx;
      const expPreInr = expDInr + expSInr;
      const expNetInr = expPreInr - Math.max(0, taxPct >= 31.1 ? grossLocked * ((85 + secondFx) / 2) : expPreInr) * (taxPct / 100);

      openExpectedNetUsd += expNetUsd;
      openExpectedNetInr += expNetInr;
      const isManual = !pos.ruleTag || pos.ruleTag === 'MANUAL';
      if (isManual) {
        manualCount++;
        manualExpectedNetInr += expNetInr;
      } else {
        autoCount++;
        autoExpectedNetInr += expNetInr;
      }

      // Portfolio delta exposure (hedged legs net ~0; slight tilt reflects entry/live delta risk)
      if (pos.pinRiskHrs && pos.pinRiskHrs > 0) {
        const dSign = pos.type === 'Call' ? -1 : 1; // short leg tail exposure if long expires early
        netPortfolioDelta += dSign * (pos.entryAbsDelta ?? live?.greeks.absDelta ?? 0) * pos.qty;
      }

      const uk = `${pos.expiry}|${pos.expSettleMs}`;
      const prev = unlockMap.get(uk);
      if (prev) {
        prev.count += 1;
        prev.dUnlock += pos.dLock;
        prev.sUnlock += pos.sLock;
        prev.totalUnlock += pos.dLock + pos.sLock;
        prev.expectedNetUsd += expNetUsd;
        prev.expectedNetInr += expNetInr;
      } else {
        unlockMap.set(uk, {
          expiry: pos.expiry,
          expSettleMs: pos.expSettleMs,
          count: 1,
          dUnlock: pos.dLock,
          sUnlock: pos.sLock,
          totalUnlock: pos.dLock + pos.sLock,
          expectedNetUsd: expNetUsd,
          expectedNetInr: expNetInr,
        });
      }

      return { ...pos, mtm, expNetUsd, expNetInr, isManual, msLeft: pos.expSettleMs - nowMs };
    });

    const unlockSchedule = [...unlockMap.values()]
      .sort((a, b) => a.expSettleMs - b.expSettleMs)
      .map((u) => ({ ...u, msLeft: u.expSettleMs - nowMs }));
    const nextUnlock = unlockSchedule[0] || null;

    const dFree = Math.max(0, simState.delta.cash - simState.delta.locked);
    const sFree = Math.max(0, simState.shark.cash - simState.shark.locked);
    const totalUsed = simState.delta.locked + simState.shark.locked;
    const totalLeft = dFree + sFree;
    const totalEq = simState.delta.cash + simState.shark.cash + totalMtm;
    const dBurnPct = Math.max(0, (-deltaUnr / Math.max(1, simState.delta.cash)) * 100);
    const sBurnPct = Math.max(0, (-sharkUnr / Math.max(1, simState.shark.cash)) * 100);
    const rebalance = calcRebalanceAdvice(simState.delta.cash + deltaUnr, simState.shark.cash + sharkUnr);

    const realizedInr = simState.realizedNetUsd * 86.5;
    const cumulativeExpectedNetUsd = simState.realizedNetUsd + openExpectedNetUsd;
    const cumulativeExpectedNetInr = realizedInr + openExpectedNetInr;
    const lockedInr = simState.delta.locked * 85 + simState.shark.locked * 88;
    const weightedLockedRocInr = lockedInr > 0 ? (openExpectedNetInr / lockedInr) * 100 : 0;
    const closedCount = simState.closed.length;
    const winCount = simState.closed.filter((c) => c.finalNet >= 0).length;
    const winRatePct = closedCount > 0 ? (winCount / closedCount) * 100 : 100;

    return {
      openEnriched,
      totalMtm,
      dFree,
      sFree,
      totalUsed,
      totalLeft,
      totalEq,
      dBurnPct,
      sBurnPct,
      rebalance,
      openExpectedNetUsd,
      openExpectedNetInr,
      manualExpectedNetInr,
      autoExpectedNetInr,
      manualCount,
      autoCount,
      cumulativeExpectedNetUsd,
      cumulativeExpectedNetInr,
      lockedInr,
      weightedLockedRocInr,
      netPortfolioDelta,
      closedCount,
      winRatePct,
      unlockSchedule,
      nextUnlock,
    };
  }, [simState, rows, taxPct, nowMs]);

  // Automated 80% Short-Margin Burn Circuit Breaker (Approach B — closes BOTH legs before liquidation!)
  useEffect(() => {
    if (botMode === 'remote' || simState.open.length === 0) return;
    if (simTelemetry.dBurnPct < 80 && simTelemetry.sBurnPct < 80) return;
    setSimState((prev) => {
      let dCash = prev.delta.cash;
      let sCash = prev.shark.cash;
      let realized = prev.realizedNetUsd;
      const closedNext = [...prev.closed];
      for (const pos of prev.open) {
        const live = rows.find((r) => r.key === pos.key && r.dir === pos.dir);
        const pay = calcSettlementPayoff(pos, live?.spot || pos.spotEntry, taxPct);
        dCash += pay.dCashDelta;
        sCash += pay.sCashDelta;
        realized += pay.finalNet;
        closedNext.unshift({
          ...pos,
          settledMode: 'CIRCUIT_BREAKER_80%',
          finalNet: pay.finalNet,
          settledAt: new Date().toLocaleTimeString(),
        });
      }
      const next: SimState = {
        delta: { cash: dCash, locked: 0 },
        shark: { cash: sCash, locked: 0 },
        open: [],
        closed: closedNext.slice(0, 40),
        realizedNetUsd: realized,
      };
      localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    setAutoSim(false);
    benchoSound.danger();
    pushToast('err', '80% Circuit Breaker Fired — Closed all legs simultaneously & paused Auto-Sim to prevent liquidation!');
  }, [botMode, simState.open.length, simTelemetry.dBurnPct, simTelemetry.sBurnPct, rows, taxPct, pushToast]);

  // Clamped Trajectory Math
  const traj = useMemo(() => {
    const safeCap = Math.max(50, trajCap);
    const safeDiff = Math.max(0, trajDiffPct);
    const safeWk = Math.min(35, Math.max(1, trajTradesWk));
    const safeMult = Math.max(1, trajMarginMult);
    const safeUtil = Math.min(100, Math.max(10, trajUtilPct));

    const grossSpread = safeDiff / 100;
    const feeDrag = grossSpread * 0.11;
    const preTaxRoc = ((grossSpread - feeDrag) / (1 + safeMult)) * (safeUtil / 100);
    const afterTaxRoc = preTaxRoc * (1 - taxPct / 100);
    const totalTrades = Math.round((trajDays / 7) * safeWk);
    const pts = [safeCap];
    let eq = safeCap;
    for (let i = 1; i <= totalTrades; i++) {
      eq += Math.min(eq, 50000) * afterTaxRoc;
      pts.push(eq);
    }
    const w = 380;
    const h = 112;
    const minV = Math.min(...pts);
    const maxV = Math.max(...pts, minV + 1);
    const polyPoints = pts
      .map((v, i) => {
        const x = (i / Math.max(1, pts.length - 1)) * (w - 20) + 10;
        const y = h - 10 - ((v - minV) / (maxV - minV)) * (h - 36);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { safeCap, afterTaxRoc, totalTrades, endEq: eq, profit: eq - safeCap, polyPoints, w, h };
  }, [trajCap, trajDiffPct, trajTradesWk, trajMarginMult, trajUtilPct, trajDays, taxPct]);

  const top5Suggestions = useMemo(() => {
    return rows
      .filter((r) => {
        if (r.net1Inr <= 0 || r.fillableSz < 0.05 || r.staleTickFlag) return false;
        if (sugScope === 'TODAY_NEXT' && r.expInfo.bucket !== 'TODAY_NEXT') return false;
        if (sugScope === 'SAFE' && (r.greeks.absDelta > 0.3 || r.pinRiskHrs > 0)) return false;
        return true;
      })
      .sort((a, b) => b[sugRankBy] - a[sugRankBy])
      .slice(0, 5);
  }, [rows, sugRankBy, sugScope]);

  const bestByAsset = useMemo(() => {
    const map: Record<AssetSymbol, ArbRow | undefined> = { BTC: undefined, ETH: undefined, XAUT: undefined };
    for (const a of ASSETS) {
      map[a] = rows.filter((r) => r.asset === a).sort((x, y) => y.net01Usd - x.net01Usd)[0];
    }
    return map;
  }, [rows]);

  const shownBenchAssets: AssetSymbol[] = includeXaut ? ['BTC', 'ETH', 'XAUT'] : ['BTC', 'ETH'];

  return (
    <div className="min-h-screen bg-background-full text-text-primary">
      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cx(
                'rounded-xl border px-3.5 py-2.5 text-caption-1-medium shadow-xl backdrop-blur-md',
                t.tone === 'ok'
                  ? 'border-emerald-500/40 bg-background-primary-default/95 text-status-lime-text'
                  : t.tone === 'warn'
                    ? 'border-amber-500/40 bg-background-primary-default/95 text-status-yellow-text'
                    : 'border-rose-500/40 bg-background-primary-default/95 text-status-rose-text',
              )}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}

      {/* Hero Header with Aceternity Spotlight & All-a-Din Telemetry */}
      <header className="relative overflow-hidden border-b border-separator-border bg-background-primary-default px-5 py-3">
        <Spotlight className="-top-40 left-0 md:left-40 md:-top-24" fill="#f59e0b" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AladdinLogo size={38} />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-title-3-semibold tracking-tight text-text-primary">
                  All-a-Din <span className="bg-gradient-to-r from-amber-300 via-amber-400 to-emerald-400 bg-clip-text text-transparent">Screnner</span>
                </h1>
                <Chip variant="caption" color={botMode === 'remote' && remoteStatus === 'connected' ? 'purple' : 'yellow'}>
                  {botMode === 'remote' ? (remoteStatus === 'connected' ? '24/7 BOT SYNC' : 'BOT OFFLINE') : 'AUTO-SIM 24/7'}
                </Chip>
                <Chip variant="caption" color="soft" className="font-mono-tabular">
                  Sim: {fmtUsd(simTelemetry.totalEq, 0)} · Open {simState.open.length}
                </Chip>
              </div>
              <p className="text-caption-1-regular text-text-secondary">
                Delta India (₹85) vs Shark Exchange (₹88){includeXaut ? ` · XAUT via ${VENUE_SPECS[xautVenue].short} (₹${VENUE_SPECS[xautVenue].fx})` : ''} · Explicit Buy/Sell Execution &amp; True Margin
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <LatencyTelemetry
              wsDelta={wsDeltaReady}
              wsBybit={wsBybitReady}
              latencyMs={latencyMs}
              lastUpdate={lastUpdate}
              soundOn={soundOn}
              onToggleSound={() => {
                const next = !soundOn;
                benchoSound.enabled = next;
                setSoundOn(next);
                if (next) benchoSound.tick();
              }}
            />
            <Button
              size="small"
              variant={autoSim ? 'secondary' : 'danger'}
              onClick={() => {
                benchoSound.tick();
                const next = !autoSim;
                setAutoSim(next);
                if (botMode === 'remote') {
                  postBotAction('/api/sim-config', { autoSimEnabled: next });
                }
              }}
            >
              Auto-Sim: {autoSim ? 'ON' : 'OFF'}
            </Button>
            <Button
              size="small"
              variant="primary"
              leadingIcon={paused ? Play : Pause}
              onClick={() => {
                benchoSound.tick();
                setPaused((p) => !p);
              }}
            >
              {paused ? 'Resume' : 'Pause'}
            </Button>
          </div>
        </div>
      </header>

      {/* Band 1: Benchmark Strip (0.1 Standard Profit + Margin + Sim Pot Left/Used) */}
      <section className={cx('grid grid-cols-1 gap-3 px-5 pt-3.5 sm:grid-cols-2', includeXaut ? 'xl:grid-cols-4' : 'xl:grid-cols-3')}>
        {shownBenchAssets.map((asset) => {
          const best = bestByAsset[asset];
          return (
            <Card
              key={asset}
              onClick={() => best && setSelectedUid(best.uid)}
              className="border-border-button-default bg-background-primary-default shadow-none py-3 gap-1.5 cursor-pointer hover:border-blue-500/50 transition-colors"
            >
              <CardHeader className="px-4 py-0 flex-row items-center justify-between">
                <CardTitle className="text-caption-1-semibold uppercase tracking-wider text-text-secondary">
                  Best 0.1 {asset} {asset === 'XAUT' ? `(${VENUE_SPECS[xautVenue].short})` : '(Delta ↔ Shark)'}
                </CardTitle>
                <Chip variant="caption" color={best && best.diffPct >= 100 ? 'lime' : 'yellow'}>
                  {best ? `${best.diffPct.toFixed(1)}% Diff` : '0%'}
                </Chip>
              </CardHeader>
              <CardContent className="px-4 py-0 space-y-1">
                <div className="flex items-baseline justify-between font-mono-tabular">
                  <div>
                    <span className={cx('text-title-2-semibold', best && best.net01Usd >= 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                      {best ? fmtUsd(best.net01Usd, 2) : '$0.00'}
                    </span>
                    <span className="ml-1.5 text-caption-1-medium text-text-tertiary">
                      ({best ? fmtInr(best.net01Inr) : '₹0'})
                    </span>
                  </div>
                  <span className="text-caption-2-medium text-text-tertiary">
                    Margin: <strong className="text-text-secondary">{best ? fmtUsd(best.totalMargin01, 0) : '--'}</strong>
                  </span>
                </div>
                <div className="text-caption-2-regular font-mono-tabular text-text-secondary truncate">
                  {best
                    ? `Buy ${best.buyVenueLabel} ${fmtPrice(best.buyPrice)} → Sell ${best.sellVenueLabel} ${fmtPrice(best.sellPrice)} (${best.strike}${best.type[0]} · ${best.expiry.slice(5)})`
                    : 'No fillable spread yet'}
                </div>
              </CardContent>
            </Card>
          );
        })}

        {/* Running Sim Margin Used / Left Card */}
        <Card
          onClick={() => setActiveTab('sim')}
          className="border-border-button-default bg-background-primary-default shadow-none py-3 gap-1.5 cursor-pointer hover:border-blue-500/50 transition-colors"
        >
          <CardHeader className="px-4 py-0 flex-row items-center justify-between">
            <CardTitle className="text-caption-1-semibold uppercase tracking-wider text-text-secondary">
              Sim Pot ($500 Δ + $500 Shark)
            </CardTitle>
            <Chip variant="caption" color="cyan">{matchedCount} Live · {simEligCount} Hot</Chip>
          </CardHeader>
          <CardContent className="px-4 py-0 space-y-1">
            <div className="flex items-baseline justify-between font-mono-tabular">
              <div>
                <span className="text-title-2-semibold text-text-primary">{fmtUsd(simTelemetry.totalUsed, 1)}</span>
                <span className="ml-1.5 text-caption-1-medium text-status-lime-text">Used / {fmtUsd(simTelemetry.totalLeft, 1)} Left</span>
              </div>
            </div>
            <div className="text-caption-2-regular font-mono-tabular text-text-secondary">
              Δ Used: {fmtUsd(simState.delta.locked, 1)} (Free {fmtUsd(simTelemetry.dFree, 1)}) · S Used: {fmtUsd(simState.shark.locked, 1)}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Band 1B: Hedge-Fund Desk Telemetry Strip (Cumulative Expected Net + Live Margin Unlock Countdown) */}
      <section className="px-5 pt-2.5 grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-5">
        <div
          onClick={() => setActiveTab('sim')}
          className="rounded-xl border border-emerald-500/35 bg-background-primary-default px-3.5 py-2.5 cursor-pointer hover:border-emerald-400/60 transition-colors"
        >
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
            Cumulative Expected Net
          </div>
          <div className={cx('font-mono-tabular text-title-3-semibold leading-tight mt-0.5', simTelemetry.cumulativeExpectedNetInr >= 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
            {fmtInr(simTelemetry.cumulativeExpectedNetInr)}
            <span className="ml-1.5 text-[11px] font-medium text-text-tertiary">
              ({fmtUsd(simTelemetry.cumulativeExpectedNetUsd, 2)})
            </span>
          </div>
          <div className="text-[10px] font-mono-tabular text-text-tertiary truncate mt-0.5">
            Man ({simTelemetry.manualCount}): {fmtInr(simTelemetry.manualExpectedNetInr)} · Auto ({simTelemetry.autoCount}): {fmtInr(simTelemetry.autoExpectedNetInr)}
          </div>
        </div>

        <div
          onClick={() => setActiveTab('sim')}
          className="rounded-xl border border-amber-500/35 bg-background-primary-default px-3.5 py-2.5 cursor-pointer hover:border-amber-400/60 transition-colors"
        >
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary flex items-center gap-1">
            <Clock className="h-3 w-3 text-amber-400" /> Next Margin Free In
          </div>
          <div className="font-mono-tabular text-title-3-semibold text-amber-300 leading-tight mt-0.5">
            {simTelemetry.nextUnlock ? formatCountdown(simTelemetry.nextUnlock.msLeft) : '100% FREE'}
          </div>
          <div className="text-[10px] font-mono-tabular text-text-tertiary truncate mt-0.5">
            {simTelemetry.nextUnlock
              ? `Unlocks ${fmtUsd(simTelemetry.nextUnlock.totalUnlock, 0)} (${simTelemetry.nextUnlock.expiry.slice(5)} · ${simTelemetry.nextUnlock.count} pos)`
              : `No collateral locked (${fmtUsd(simTelemetry.totalLeft, 0)} ready)`}
          </div>
        </div>

        <div className="rounded-xl border border-border-button-default bg-background-primary-default px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
            Avg Locked ROC (₹)
          </div>
          <div className={cx('font-mono-tabular text-title-3-semibold leading-tight mt-0.5', simTelemetry.weightedLockedRocInr >= 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
            {simTelemetry.weightedLockedRocInr.toFixed(2)}%
          </div>
          <div className="text-[10px] font-mono-tabular text-text-tertiary truncate mt-0.5">
            On {fmtInr(simTelemetry.lockedInr)} locked ({fmtUsd(simTelemetry.totalUsed, 0)})
          </div>
        </div>

        <div className="rounded-xl border border-border-button-default bg-background-primary-default px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
            Portfolio Tail Delta (ΣΔ)
          </div>
          <div className={cx('font-mono-tabular text-title-3-semibold leading-tight mt-0.5', Math.abs(simTelemetry.netPortfolioDelta) > 0.02 ? 'text-status-yellow-text' : 'text-status-lime-text')}>
            {simTelemetry.netPortfolioDelta >= 0 ? `+${simTelemetry.netPortfolioDelta.toFixed(3)}` : simTelemetry.netPortfolioDelta.toFixed(3)}
          </div>
          <div className="text-[10px] font-mono-tabular text-text-tertiary truncate mt-0.5">
            {Math.abs(simTelemetry.netPortfolioDelta) > 0.02 ? 'S→D +4h tail risk active' : 'Delta-neutral hedged'}
          </div>
        </div>

        <div className="rounded-xl border border-border-button-default bg-background-primary-default px-3.5 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-tertiary">
            Desk Realized / Win Rate
          </div>
          <div className={cx('font-mono-tabular text-title-3-semibold leading-tight mt-0.5', simState.realizedNetUsd >= 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
            {fmtUsd(simState.realizedNetUsd, 2)}
          </div>
          <div className="text-[10px] font-mono-tabular text-text-tertiary truncate mt-0.5">
            {simTelemetry.closedCount > 0 ? `${simTelemetry.winRatePct.toFixed(0)}% Win · ${simTelemetry.closedCount} settled` : 'No settled trades yet'}
          </div>
        </div>
      </section>

      {/* Band 2: Top Navigation Tabs + Clean Filter Strip */}
      <section className="mt-3 border-y border-separator-border bg-background-secondary-default/40 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-border-button-default bg-background-primary-default p-1">
          {[
            ['screener', Layers, 'Live Screener'],
            ['suggestions', Sparkles, 'Top 5 (₹ ROC)'],
            ['sim', Coins, `Sim Desk (${simState.open.length})`],
            ['lab', ShieldAlert, 'Trajectory & Stress Lab'],
          ].map(([id, IconComp, label]) => {
            const Icon = IconComp as React.ComponentType<{ className?: string }>;
            const active = activeTab === id;
            return (
              <button
                key={id as string}
                type="button"
                onClick={() => { benchoSound.tick(); setActiveTab(id as 'screener' | 'suggestions' | 'sim' | 'lab'); }}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-caption-1-semibold cursor-pointer transition-colors whitespace-nowrap',
                  active
                    ? id === 'suggestions' ? 'bg-amber-500 text-black' : 'bg-blue-600 text-white'
                    : 'text-text-secondary hover:text-text-primary',
                )}
              >
                <Icon className="h-3.5 w-3.5" /> {label as string}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-caption-1-medium text-text-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={includeXaut}
              onChange={(e) => {
                benchoSound.tick();
                setIncludeXaut(e.target.checked);
                if (!e.target.checked && assetFilter === 'XAUT') setAssetFilter('ALL');
              }}
              className="accent-blue-500"
            />
            Show XAUT (Gold)
          </label>

          {includeXaut && (
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] text-text-tertiary">XAUT 2nd Exchange</label>
              <select
                value={xautVenue}
                onChange={(e) => setXautVenue(e.target.value as XautVenue)}
                className="rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1.5 text-caption-1-medium text-text-primary outline-none"
              >
                <option value="BYBIT">Bybit (0.03%, ₹85)</option>
                <option value="COINSWITCH">CoinSwitch PRO (0.015%, ₹104)</option>
              </select>
            </div>
          )}

          {[
            {
              label: 'Asset',
              val: assetFilter,
              fn: (v: string) => setAssetFilter(v as 'ALL' | AssetSymbol),
              opts: includeXaut ? [['ALL', 'All'], ['BTC', 'BTC'], ['ETH', 'ETH'], ['XAUT', 'XAUT']] : [['ALL', 'BTC + ETH'], ['BTC', 'BTC'], ['ETH', 'ETH']],
            },
            {
              label: 'Direction',
              val: dirFilter,
              fn: (v: string) => setDirFilter(v as 'BOTH' | 'D2S' | 'S2D'),
              opts: [['BOTH', 'Both Routes'], ['D2S', 'Buy Delta → Sell Shark'], ['S2D', 'Buy Shark → Sell Delta']],
            },
            {
              label: 'Expiry',
              val: bucketFilter,
              fn: (v: string) => setBucketFilter(v as 'ALL' | ExpiryBucket),
              opts: [['ALL', 'All Expiries'], ['TODAY_NEXT', 'Today / Next-Day'], ['WEEKLY', 'Weekly (2–8D)'], ['MONTHLY', 'Monthly (>8D)']],
            },
            {
              label: 'Min Diff %',
              val: String(minPct),
              fn: (v: string) => setMinPct(Number(v)),
              opts: [['0', 'All'], ['100', '≥ 100%'], ['450', '≥ 450%'], ['700', '≥ 700%']],
            },
            {
              label: 'Exit Fee',
              val: exitMode,
              fn: (v: string) => setExitMode(v as ExitMode),
              opts: [['HOLD_OTM', 'Full Expiry OTM ($0)'], ['HOLD_ITM', 'Full Expiry ITM'], ['EARLY_EXIT', 'Early Exit']],
            },
            {
              label: 'India Tax',
              val: String(taxPct),
              fn: (v: string) => setTaxPct(Number(v)),
              opts: [['0', '0% (≤₹12L 87A)'], ['10.4', '10.4% Slab'], ['20.8', '20.8% Slab'], ['31.2', '31.2% VDA']],
            },
            {
              label: 'Min Size',
              val: String(minFillableSz),
              fn: (v: string) => setMinFillableSz(Number(v)),
              opts: [['0.01', '≥ 0.01'], ['0.05', '≥ 0.05'], ['0.1', '≥ 0.10']],
            },
            {
              label: 'Sort',
              val: sortBy,
              fn: (v: string) => setSortBy(v as 'net01Usd' | 'net01Inr' | 'diffPct' | 'net1Usd' | 'rocInrPct' | 'rocInrPerDay' | 'rocPeriodPct'),
              opts: [
                ['rocInrPct', 'INR ROC %'],
                ['rocInrPerDay', 'Growth / Day %'],
                ['net01Inr', 'Net 0.1 (₹)'],
                ['net01Usd', 'Net 0.1 ($)'],
                ['diffPct', 'Diff %'],
                ['net1Usd', 'Net 1.0 ($)'],
                ['rocPeriodPct', 'USD ROC %'],
              ],
            },
          ].map((ctl) => (
            <div key={ctl.label} className="flex flex-col gap-0.5">
              <label className="text-[10px] text-text-tertiary">{ctl.label}</label>
              <select
                value={ctl.val}
                onChange={(e) => { benchoSound.tick(); ctl.fn(e.target.value); }}
                className="rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1.5 text-caption-1-medium text-text-primary outline-none focus:border-blue-500"
              >
                {ctl.opts.map(([ov, ol]) => <option key={ov} value={ov}>{ol}</option>)}
              </select>
            </div>
          ))}

          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border-button-default bg-background-primary-default px-2.5 py-1.5 text-caption-1-medium text-text-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={hideStaleTicks}
              onChange={(e) => setHideStaleTicks(e.target.checked)}
              className="accent-blue-500"
            />
            Hide $5 Stale
          </label>
        </div>
      </section>

      {/* Main Content Area */}
      <main className="p-5">
        {activeTab === 'screener' && (
          <div className="space-y-2">
            <div
              className="overflow-auto max-h-[600px] rounded-2xl border border-border-button-default bg-background-primary-default"
              onMouseEnter={() => setIsHoveringTable(true)}
              onMouseLeave={() => setIsHoveringTable(false)}
            >
              <table className="w-full border-collapse text-left font-mono-tabular text-[11px]">
                <thead className="sticky top-0 z-10 bg-background-secondary-default text-text-secondary border-b border-separator-border">
                  <tr>
                    <th className="px-2 py-2">Contract</th>
                    <th className="px-2 py-2">Execution (Buy → Sell)</th>
                    <th className="px-2 py-2">Diff %</th>
                    <th className="px-2 py-2">Margin (0.1/1)</th>
                    <th className="px-2 py-2">ROC % (₹)</th>
                    <th className="px-2 py-2">Net @ 0.1</th>
                    <th className="px-2 py-2">Net @ 1.0</th>
                    <th className="px-2 py-2">Size</th>
                    <th className="px-2 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator-border">
                  {visibleRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-14 text-center text-text-tertiary font-sans">
                        {matchedCount > 0
                          ? `No fillable contracts match your current filters (${matchedCount} matched total). Try relaxing Min Diff % or Expiry filter.`
                          : 'Connecting directly to Delta Exchange India & Bybit live feeds...'}
                      </td>
                    </tr>
                  ) : (
                    visibleRows.map((r) => {
                      const isSel = r.uid === selectedUid;
                      const isOpenSim = simState.open.some((p) => p.uid === r.uid);
                      return (
                        <tr
                          key={r.uid}
                          onClick={() => {
                            benchoSound.tick();
                            setSelectedUid(r.uid);
                          }}
                          className={cx(
                            'cursor-pointer transition-colors hover:bg-background-secondary-hover',
                            isSel ? 'bg-status-blue-background/35' : r.simEligible ? 'bg-status-lime-background/20' : '',
                          )}
                        >
                          <td className="px-2 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <strong className="text-text-primary">{r.asset}</strong>
                              <span>{r.strike.toLocaleString()}</span>
                              <Chip variant="caption" color={r.type === 'Call' ? 'lime' : 'rose'} className="px-1 py-0 text-[9.5px]">
                                {r.type[0]}
                              </Chip>
                              <span className="text-text-tertiary text-[10.5px]">{r.expiry.slice(5)}</span>
                              <Chip
                                variant="caption"
                                color={r.expInfo.bucket === 'TODAY_NEXT' ? 'lime' : r.expInfo.bucket === 'WEEKLY' ? 'purple' : 'neutral'}
                                className="px-1 py-0 text-[9.5px]"
                              >
                                {r.expInfo.label}
                              </Chip>
                            </div>
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <Chip variant="caption" color={r.dir === 'D2S' ? 'lime' : 'yellow'} className="px-1 py-0 text-[9.5px]">
                                {r.dir === 'D2S' ? 'D→S' : `+${r.asset === 'XAUT' ? 8 : 4}h`}
                              </Chip>
                              <span className="text-status-lime-text">{r.buyVenueLabel} {fmtPrice(r.buyPrice)}</span>
                              <ArrowRight className="h-2.5 w-2.5 text-text-tertiary shrink-0" />
                              <span className="text-status-yellow-text">{r.sellVenueLabel} {fmtPrice(r.sellPrice)}</span>
                            </div>
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap">
                            <span
                              className={cx(
                                'font-bold',
                                r.diffPct >= 450
                                  ? 'rounded bg-status-purple-background px-1 py-0.5 text-status-purple-text'
                                  : r.diffPct > 100
                                    ? 'text-status-lime-text'
                                    : 'text-text-secondary',
                              )}
                            >
                              {r.diffPct.toFixed(1)}%
                            </span>
                            {r.staleTickFlag && (
                              <span className="ml-1 text-[9.5px] text-status-yellow-text" title="Bybit Bid >= 1.8x Mark on $5 tick">($5?)</span>
                            )}
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap text-text-secondary">
                            {fmtUsd(r.totalMargin01, 0)}<span className="text-text-tertiary">/{fmtUsd(r.totalMargin1, 0)}</span>
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap" title={`True INR ROC: ${fmtInr(r.net1Inr)} net on ${fmtInr(r.totalMargin1Inr)} margin (${r.expInfo.dteDays.toFixed(1)}d)`}>
                            <div className={cx('font-bold leading-tight', r.rocInrPct >= 1 ? 'text-status-lime-text' : r.rocInrPct > 0 ? 'text-amber-300' : 'text-status-rose-text')}>
                              {r.rocInrPct.toFixed(2)}%
                            </div>
                            <div className="text-[9.5px] text-text-tertiary leading-tight">
                              {r.rocInrPerDay.toFixed(2)}%/d
                            </div>
                          </td>

                          <td className={cx('px-2 py-2 whitespace-nowrap font-semibold', r.net01Inr > 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                            <div>{fmtUsd(r.net01Usd, 2)}</div>
                            <div className={cx('text-[9.5px] font-medium leading-tight', r.net01Inr < 0 ? 'text-status-rose-text' : 'text-text-tertiary')}>{fmtInr(r.net01Inr)}</div>
                          </td>

                          <td className={cx('px-2 py-2 whitespace-nowrap', r.net1Inr > 0 ? 'text-status-lime-text' : 'text-status-rose-text')}>
                            <div>{fmtUsd(r.net1Usd, 2)}</div>
                            <div className={cx('text-[9.5px] leading-tight', r.net1Inr < 0 ? 'text-status-rose-text' : 'text-text-tertiary')}>{fmtInr(r.net1Inr)}</div>
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap text-text-secondary" title={`Buy leg ${r.buySz.toFixed(2)} | Sell leg ${r.sellSz.toFixed(2)}`}>
                            {r.fillableSz.toFixed(2)}
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap text-right">
                            <button
                              type="button"
                              title={r.filterReason}
                              onClick={(e) => {
                                e.stopPropagation();
                                executeSimTrade(r, true);
                              }}
                              className={cx(
                                'rounded-md border px-2.5 py-1 text-[10.5px] font-semibold cursor-pointer transition-colors',
                                isOpenSim
                                  ? 'border-emerald-500/40 bg-status-lime-background text-status-lime-text'
                                  : r.simEligible
                                    ? 'border-blue-500/40 bg-blue-500/15 text-blue-300 hover:bg-blue-500/25'
                                    : 'border-border-button-default bg-background-secondary-default text-text-primary hover:bg-background-secondary-hover',
                              )}
                            >
                              {isOpenSim ? 'Open' : r.simEligible ? r.simRuleTag : 'Sim'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-caption-1-regular text-text-tertiary">
              <span>
                Showing top <strong>{visibleRows.length}</strong> of <strong>{totalFiltered}</strong> fillable opportunities ({matchedCount} total matched contracts). Click any row to open the Execution &amp; L2 Receipt Drawer.
              </span>
              <span>
                {isHoveringTable || selectedUid ? 'Sort order frozen while inspecting (prices still stream live)' : 'Sort updates every 5s · Prices stream live'}
              </span>
            </div>
          </div>
        )}

        {activeTab === 'suggestions' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-background-primary-default p-4">
              <div>
                <h2 className="text-title-3-semibold text-text-primary flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-amber-400" />
                  Top 5 Capital-Growth Trades (Ranked by True ₹ Profit per ₹ Margin)
                </h2>
                <p className="text-caption-1-regular text-text-secondary mt-0.5">
                  Strictly uses real INR net profit (Delta ₹85 / Shark ₹88) so FX-negative USD illusions are automatically excluded. Only fillable (≥0.05), non-stale, positive-₹ trades appear.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border-button-default bg-background-secondary-default p-0.5 text-[11px]">
                  {[
                    ['rocInrPct', 'Best ₹ ROC %'],
                    ['rocInrPerDay', 'Fastest %/Day'],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSugRankBy(k as 'rocInrPct' | 'rocInrPerDay')}
                      className={cx(
                        'rounded-md px-2.5 py-1 font-semibold cursor-pointer',
                        sugRankBy === k ? 'bg-amber-500 text-black' : 'text-text-secondary',
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="inline-flex rounded-lg border border-border-button-default bg-background-secondary-default p-0.5 text-[11px]">
                  {[
                    ['ALL', 'All Expiries'],
                    ['TODAY_NEXT', '0–1D Next-Day'],
                    ['SAFE', 'Safe (|Δ|≤0.30, No +4h)'],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSugScope(k as 'ALL' | 'TODAY_NEXT' | 'SAFE')}
                      className={cx(
                        'rounded-md px-2.5 py-1 font-semibold cursor-pointer',
                        sugScope === k ? 'bg-blue-600 text-white' : 'text-text-secondary',
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Read-only Running Trades INR Tracker (never closes/modifies open positions) */}
            {simTelemetry.openEnriched.length > 0 && (
              <div className="rounded-2xl border border-emerald-500/35 bg-background-primary-default p-3.5 text-caption-1-regular font-mono-tabular flex flex-wrap items-center justify-between gap-2">
                <span className="text-text-secondary font-sans">
                  <strong className="text-status-lime-text">Running Trades (Read-Only):</strong> {simTelemetry.openEnriched.length} active position(s) tracked live — untouched.
                </span>
                <strong className={simTelemetry.totalMtm >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                  Live MTM: {fmtInr(simTelemetry.totalMtm * 85)} ({fmtUsd(simTelemetry.totalMtm, 2)})
                </strong>
              </div>
            )}

            {top5Suggestions.length === 0 ? (
              <div className="rounded-2xl border border-border-button-default bg-background-primary-default p-10 text-center text-text-tertiary">
                No positive-₹ opportunities match this scope right now. Try switching scope to &quot;All Expiries&quot; or wait for live feed refresh.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
                {top5Suggestions.map((r, idx) => {
                  const isOpen = simState.open.some((p) => p.uid === r.uid);
                  return (
                    <div
                      key={r.uid}
                      className="rounded-2xl border border-border-button-default bg-background-primary-default p-4 flex flex-col gap-3 hover:border-amber-400/50 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/20 border border-amber-400/40 font-mono-tabular text-[11px] font-bold text-amber-300">
                              #{idx + 1}
                            </span>
                            <strong className="text-body-semibold text-text-primary">
                              {r.asset} {r.strike.toLocaleString()} {r.type}
                            </strong>
                            <Chip variant="caption" color={r.riskScore === 'HIGH' ? 'rose' : r.riskScore === 'MED' ? 'yellow' : 'lime'}>
                              {r.riskScore}
                            </Chip>
                          </div>
                          <div className="text-caption-2-regular font-mono-tabular text-text-tertiary mt-1">
                            {r.expiry} ({r.expInfo.label}) · {r.dir === 'D2S' ? 'Buy Δ → Sell Shark' : `Buy Shark → Sell Δ (+${r.pinRiskHrs}h)`}
                          </div>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <div className="text-title-3-semibold text-status-lime-text">{r.rocInrPct.toFixed(2)}%</div>
                          <div className="text-[10px] text-amber-300">{r.rocInrPerDay.toFixed(2)}% / day</div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono-tabular text-caption-1-regular">
                        <div>
                          <span className="block text-[10px] font-sans text-text-tertiary">True Net ₹ (0.1 / 1.0)</span>
                          <strong className="text-status-lime-text">{fmtInr(r.net01Inr)}</strong>
                          <span className="text-text-tertiary"> / {fmtInr(r.net1Inr)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-text-tertiary">True Margin ₹ (0.1 / 1.0)</span>
                          <strong className="text-text-primary">{fmtInr(r.totalMargin01Inr)}</strong>
                          <span className="text-text-tertiary"> / {fmtInr(r.totalMargin1Inr)}</span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-text-tertiary">Spread / Diff %</span>
                          <span className="text-text-secondary">{fmtPrice(r.buyPrice)} → {fmtPrice(r.sellPrice)} ({r.diffPct.toFixed(1)}%)</span>
                        </div>
                        <div>
                          <span className="block text-[10px] font-sans text-text-tertiary">Greeks / Size</span>
                          <span className={r.greeks.absDelta > 0.3 ? 'text-status-rose-text' : 'text-status-lime-text'}>
                            |Δ| {r.greeks.absDelta.toFixed(2)} · {r.fillableSz.toFixed(2)} {r.asset}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 mt-auto">
                        <Button size="small" variant="secondary" className="flex-1" onClick={() => setSelectedUid(r.uid)}>
                          Inspect &amp; Verify Shark
                        </Button>
                        <Button size="small" variant="primary" onClick={() => executeSimTrade(r, true)}>
                          {isOpen ? 'Open' : 'Sim'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'sim' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[400px_1fr] items-start">
            <div className="rounded-2xl border border-border-button-default bg-background-primary-default p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-headline-medium text-text-primary">Simulated Wallet ($500 + $500)</h2>
                  <p className="text-caption-1-regular text-text-tertiary">
                    Rule v3: ≥$10 BTC / ≥$1.50 ETH · INR&gt;0 · ≥0.50%/d (or D→S ≥2% ROC) · Ranked by %/Day · 25% Sniper Reserve
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  leadingIcon={RotateCcw}
                  onClick={() => {
                    benchoSound.tick();
                    if (botMode === 'remote') {
                      postBotAction('/api/sim-reset');
                      pushToast('ok', 'Reset 24/7 Cloud Bot ($500+$500) wallets.');
                    } else {
                      saveSim({ delta: { cash: 500, locked: 0 }, shark: { cash: 500, locked: 0 }, open: [], closed: [], realizedNetUsd: 0 });
                      pushToast('ok', 'Reset Delta ($500) and Shark ($500) wallets.');
                    }
                  }}
                >
                  Reset
                </Button>
              </div>

              {/* Execution Engine Mode Switcher (Browser Local vs 24/7 Cloud Daemon) */}
              <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3 space-y-2 text-caption-1-regular">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-caption-1-semibold text-text-secondary">Execution Engine</span>
                  <div className="inline-flex rounded-lg border border-border-button-default bg-background-primary-default p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setBotMode('local')}
                      className={cx(
                        'rounded-md px-2 py-0.5 cursor-pointer font-medium',
                        botMode === 'local' ? 'bg-blue-600 text-white' : 'text-text-secondary',
                      )}
                    >
                      Browser Tab
                    </button>
                    <button
                      type="button"
                      onClick={() => setBotMode('remote')}
                      className={cx(
                        'rounded-md px-2 py-0.5 cursor-pointer font-medium',
                        botMode === 'remote' ? 'bg-purple-600 text-white' : 'text-text-secondary',
                      )}
                    >
                      24/7 Cloud Bot
                    </button>
                  </div>
                </div>
                {botMode === 'remote' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={botUrl}
                        onChange={(e) => setBotUrl(e.target.value)}
                        placeholder="https://api.nullhive.online"
                        className="flex-1 rounded-lg border border-border-button-default bg-background-primary-default px-2 py-1 font-mono-tabular text-[11px] text-text-primary outline-none focus:border-purple-500"
                      />
                      <Chip variant="caption" color={remoteStatus === 'connected' ? 'lime' : 'rose'}>
                        {remoteStatus === 'connected' ? `LIVE #${simState.bot?.scanCount ?? 0}` : 'OFFLINE'}
                      </Chip>
                    </div>
                    {simState.bot?.lastAction && (
                      <div className="text-[10.5px] font-mono-tabular text-text-tertiary truncate" title={simState.bot.lastAction}>
                        Bot: {simState.bot.lastAction}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-separator-border bg-background-secondary-default p-3.5 space-y-3">
                <Meter
                  label={`Delta Margin Used (${fmtUsd(simState.delta.locked, 1)} used · ${fmtUsd(simTelemetry.dFree, 1)} left)`}
                  value={Math.min(100, Math.round((simState.delta.locked / Math.max(1, simState.delta.cash)) * 100))}
                  valueLabel={`${((simState.delta.locked / Math.max(1, simState.delta.cash)) * 100).toFixed(0)}%`}
                  tone={simState.delta.locked / Math.max(1, simState.delta.cash) > 0.8 ? 'warning' : 'accent'}
                />
                <Meter
                  label={`Shark Margin Used (${fmtUsd(simState.shark.locked, 1)} used · ${fmtUsd(simTelemetry.sFree, 1)} left)`}
                  value={Math.min(100, Math.round((simState.shark.locked / Math.max(1, simState.shark.cash)) * 100))}
                  valueLabel={`${((simState.shark.locked / Math.max(1, simState.shark.cash)) * 100).toFixed(0)}%`}
                  tone={simState.shark.locked / Math.max(1, simState.shark.cash) > 0.8 ? 'warning' : 'success'}
                />
                {simState.open.length > 0 && Math.abs(simState.delta.locked - simState.shark.locked) / Math.max(1, simState.delta.locked + simState.shark.locked) > 0.45 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200 leading-snug">
                    <strong>Why margin is uneven:</strong> Option <strong>sellers</strong> lock collateral; option <strong>buyers</strong> only pay premium.{' '}
                    {simState.delta.locked > simState.shark.locked
                      ? 'Your open trades are mostly S→D (Delta Short / Shark Long). Mix D→S trades to balance Shark margin.'
                      : 'Your open trades are mostly D→S (Shark Short / Delta Long). Mix S→D trades to balance Delta margin.'}
                  </div>
                )}
                <div className="grid grid-cols-3 gap-2 border-t border-separator-border pt-2.5 text-caption-1-regular font-mono-tabular">
                  <div>
                    <span className="text-text-tertiary block text-[10px]">Total Equity</span>
                    <strong>{fmtUsd(simTelemetry.totalEq, 2)}</strong>
                  </div>
                  <div>
                    <span className="text-text-tertiary block text-[10px]">Realized P&amp;L</span>
                    <strong className={simState.realizedNetUsd >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                      {fmtUsd(simState.realizedNetUsd, 2)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-text-tertiary block text-[10px]">Live MTM</span>
                    <strong className={simTelemetry.totalMtm >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                      {fmtUsd(simTelemetry.totalMtm, 2)}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Anti-Liquidation Risk Shield & Cross-Venue Rebalance Monitor */}
              <div className="rounded-xl border border-amber-500/30 bg-background-secondary-default p-3 space-y-2 text-caption-1-regular">
                <div className="flex items-center justify-between">
                  <span className="text-caption-1-semibold text-amber-300">Anti-Liquidation Risk Shield</span>
                  <Chip variant="caption" color={simState.bot?.circuitBreakerTripped ? 'rose' : 'lime'}>
                    {simState.bot?.circuitBreakerTripped ? 'STOP TRIPPED' : '80% STOP ARMED'}
                  </Chip>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-text-secondary">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enforceDeltaGate}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setEnforceDeltaGate(next);
                        if (botMode === 'remote') postBotAction('/api/sim-config', { enforceDeltaGate: next });
                      }}
                      className="accent-amber-500"
                    />
                    Cap |Δ| ≤ 0.30
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enforceS2DPinGate}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setEnforceS2DPinGate(next);
                        if (botMode === 'remote') postBotAction('/api/sim-config', { enforceS2DPinGate: next });
                      }}
                      className="accent-amber-500"
                    />
                    Block +4h S2D ≤6h
                  </label>
                </div>
                <div className="flex items-center justify-between font-mono-tabular text-[11px] border-t border-separator-border pt-2">
                  <span className="text-text-tertiary">Venue Split (Δ / Shark)</span>
                  <strong className={simTelemetry.rebalance.needsRebalance ? 'text-status-rose-text' : 'text-status-lime-text'}>
                    {simTelemetry.rebalance.deltaSharePct.toFixed(0)}% / {simTelemetry.rebalance.sharkSharePct.toFixed(0)}%
                  </strong>
                </div>
                {(simTelemetry.rebalance.needsRebalance || simState.bot?.rebalanceAlert) && (
                  <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10.5px] font-mono-tabular text-rose-200">
                    {simState.bot?.rebalanceAlert || `Rebalance: ${simTelemetry.rebalance.directionText}`}
                  </div>
                )}
              </div>

              {/* Permanent Trade Backup (Export / Import JSON) */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2 text-[10.5px]">
                <span className="text-text-tertiary">Auto-saved in browser (survives terminal stop).</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([JSON.stringify(simState, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `alladin_sim_backup_${new Date().toISOString().slice(0, 10)}.json`;
                      a.click();
                      URL.revokeObjectURL(url);
                      pushToast('ok', `Exported backup (${simState.open.length} open trade(s)).`);
                    }}
                    className="rounded-md border border-border-button-default bg-background-primary-default px-2 py-0.5 font-semibold text-text-primary hover:bg-background-secondary-hover cursor-pointer"
                  >
                    Export JSON
                  </button>
                  <label className="rounded-md border border-border-button-default bg-background-primary-default px-2 py-0.5 font-semibold text-text-primary hover:bg-background-secondary-hover cursor-pointer">
                    Import JSON
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          try {
                            const parsed = JSON.parse(String(reader.result || '{}')) as SimState;
                            if (!parsed.delta || !parsed.shark || !Array.isArray(parsed.open)) throw new Error('Invalid format');
                            if (botMode === 'remote' && !botUrl.trim().endsWith('.json')) {
                              postBotAction('/api/sim-import', parsed as unknown as Record<string, unknown>);
                            } else {
                              saveSim(parsed);
                            }
                            pushToast('ok', `Imported ${parsed.open.length} open & ${parsed.closed?.length ?? 0} closed trade(s).`);
                          } catch (_) {
                            pushToast('err', 'Invalid backup JSON file.');
                          }
                        };
                        reader.readAsText(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between text-caption-1-medium">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-text-secondary">
                  <input
                    type="checkbox"
                    checked={safeBuffer75}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSafeBuffer75(next);
                      if (botMode === 'remote') {
                        postBotAction('/api/sim-config', { safeBuffer75: next });
                      }
                    }}
                    className="accent-blue-500"
                  />
                  Keep 25% Crash Buffer (75% Max Trade)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    if (botMode === 'remote') {
                      postBotAction('/api/sim-settle-all');
                    } else {
                      [...simState.open].forEach((p) => settleSimPos(p.id, 'OTM'));
                    }
                  }}
                  className="text-caption-1-semibold text-status-blue-text hover:underline cursor-pointer"
                >
                  Settle All OTM
                </button>
              </div>
            </div>

            <div className="space-y-4">
              {/* Institutional Margin Release & Capital Unlock Timeline */}
              {simTelemetry.unlockSchedule.length > 0 && (
                <div className="rounded-2xl border border-amber-500/35 bg-background-primary-default p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-headline-medium text-text-primary flex items-center gap-2">
                      <Clock className="h-4 w-4 text-amber-400" />
                      Margin Release &amp; Capital Unlock Schedule
                    </h3>
                    <span className="text-caption-1-regular font-mono-tabular text-amber-300">
                      Cumulative Open Exp Net: <strong>{fmtInr(simTelemetry.openExpectedNetInr)}</strong> ({fmtUsd(simTelemetry.openExpectedNetUsd, 2)})
                    </span>
                  </div>
                  <div className="space-y-2">
                    {simTelemetry.unlockSchedule.map((u) => {
                      const pctOfLocked = Math.min(100, Math.round((u.totalUnlock / Math.max(1, simTelemetry.totalUsed)) * 100));
                      return (
                        <div
                          key={`${u.expiry}-${u.expSettleMs}`}
                          className="rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2.5 space-y-1.5 font-mono-tabular text-[11.5px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <strong className="text-text-primary">{u.expiry}</strong>
                              <Chip variant="caption" color="soft">{u.count} trade{u.count > 1 ? 's' : ''}</Chip>
                              <span className="text-amber-300 font-semibold">
                                Free in {formatCountdown(u.msLeft)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="text-text-secondary">
                                Unlocks <strong>{fmtUsd(u.totalUnlock, 0)}</strong> (Δ {fmtUsd(u.dUnlock, 0)} + S {fmtUsd(u.sUnlock, 0)})
                              </span>
                              <strong className={u.expectedNetInr >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                                Exp {fmtInr(u.expectedNetInr)}
                              </strong>
                            </div>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-background-primary-default">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-300"
                              style={{ width: `${pctOfLocked}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-border-button-default bg-background-primary-default p-4">
                <h3 className="text-headline-medium text-text-primary mb-2.5">Running Simulated Trades ({simTelemetry.openEnriched.length})</h3>
                {simTelemetry.openEnriched.length === 0 ? (
                  <p className="text-caption-1-regular text-text-tertiary">
                    No active trades. Turn Auto-Sim ON (or connect 24/7 Cloud Bot) to capture: ≥100% (0–1D or &lt;2.5d Wk/Mo) · ≥450% (Daily/Wk/Mo) · ≥700% (Any Expiry).
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {simTelemetry.openEnriched.map((p) => (
                      <div key={p.id} className="rounded-xl border border-separator-border bg-background-secondary-default p-3 font-mono-tabular text-caption-1-regular space-y-1.5">
                        <div className="flex justify-between items-center gap-1.5">
                          <strong>{p.asset} {p.strike.toLocaleString()} {p.type} ({p.expiry.slice(5)})</strong>
                          <div className="flex items-center gap-1">
                            {p.ruleTag && <Chip variant="caption" color={p.isManual ? 'purple' : 'blue'}>{p.ruleTag}</Chip>}
                            <Chip variant="caption" color="lime">{p.diffPct.toFixed(0)}%</Chip>
                          </div>
                        </div>
                        <div className="text-text-secondary">
                          Buy {p.dir === 'D2S' ? 'Delta' : 'Shark'} {fmtPrice(p.buyEntry)} → Sell {p.dir === 'D2S' ? 'Shark' : 'Delta'} {fmtPrice(p.sellEntry)} · Qty {p.qty}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                          <span className="text-text-tertiary">
                            Locked: Δ {fmtUsd(p.dLock, 1)} + S {fmtUsd(p.sLock, 1)}
                          </span>
                          <span className="text-amber-300 font-semibold">
                            Free in {formatCountdown(p.msLeft)}
                          </span>
                        </div>
                        <div className="text-[11px] flex items-center justify-between text-text-secondary">
                          <span>Exp Net: <strong className={p.expNetInr >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>{fmtInr(p.expNetInr)} ({fmtUsd(p.expNetUsd, 2)})</strong></span>
                        </div>
                        <div className="flex justify-between items-center pt-1.5 border-t border-separator-border">
                          <span className={p.mtm >= 0 ? 'text-status-lime-text font-semibold' : 'text-status-rose-text font-semibold'}>
                            MTM: {fmtUsd(p.mtm, 2)}
                          </span>
                          <div className="flex gap-1.5">
                            <Button size="xs" variant="secondary" onClick={() => settleSimPos(p.id, 'OTM')}>Settle OTM</Button>
                            <Button size="xs" variant="secondary" onClick={() => settleSimPos(p.id, 'CLOSE_MARKET')}>Close MKT</Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {simState.closed.length > 0 && (
                <div className="rounded-2xl border border-border-button-default bg-background-primary-default p-4">
                  <h3 className="text-headline-medium text-text-primary mb-2">Settled Trade History ({simState.closed.length})</h3>
                  <div className="space-y-1.5 max-h-[220px] overflow-y-auto font-mono-tabular text-caption-1-regular">
                    {simState.closed.map((c) => (
                      <div key={c.id} className="flex items-center justify-between rounded-lg border border-separator-border bg-background-secondary-default px-3 py-1.5">
                        <span>{c.asset} {c.strike} {c.type[0]} ({c.qty}) · {c.settledMode} · {c.settledAt}</span>
                        <strong className={c.finalNet >= 0 ? 'text-status-lime-text' : 'text-status-rose-text'}>
                          {fmtUsd(c.finalNet, 2)}
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'lab' && (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[410px_1fr] items-start">
            {/* 100%+ Trajectory Calculator */}
            <div className="rounded-2xl border border-border-button-default bg-background-primary-default p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 border-b border-separator-border pb-3">
                <TrendingUp className="h-4 w-4 text-status-lime-text" />
                <div>
                  <h2 className="text-headline-medium text-text-primary">100%+ Profit Trajectory Calculator</h2>
                  <p className="text-caption-1-regular text-text-tertiary">Compounding model after fees, GST &amp; India tax ({taxPct}%)</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                {[
                  ['Start ($)', trajCap, setTrajCap, 50, 50, 1000000],
                  ['Avg Diff %', trajDiffPct, setTrajDiffPct, 10, 0, 2000],
                  ['Trades/Wk', trajTradesWk, setTrajTradesWk, 1, 1, 35],
                  ['Margin/Prem', trajMarginMult, setTrajMarginMult, 1, 1, 100],
                  ['Pot Used %', trajUtilPct, setTrajUtilPct, 5, 10, 100],
                ].map(([lbl, v, setter, step, min, max]) => (
                  <div key={lbl as string} className="flex flex-col gap-0.5">
                    <label className="text-[10px] text-text-tertiary font-sans">{lbl as string}</label>
                    <input
                      type="number"
                      value={v as number}
                      step={step as number}
                      min={min as number}
                      max={max as number}
                      onChange={(e) => (setter as (n: number) => void)(Number(e.target.value))}
                      className="rounded-lg border border-border-button-default bg-background-secondary-default px-2 py-1 text-caption-1-medium text-text-primary outline-none focus:border-blue-500"
                    />
                  </div>
                ))}
                <div className="flex flex-col gap-0.5">
                  <label className="text-[10px] text-text-tertiary font-sans">Horizon</label>
                  <select
                    value={trajDays}
                    onChange={(e) => setTrajDays(Number(e.target.value))}
                    className="rounded-lg border border-border-button-default bg-background-secondary-default px-1.5 py-1 text-caption-1-medium text-text-primary outline-none"
                  >
                    <option value={30}>30 Days</option>
                    <option value={90}>90 Days</option>
                    <option value={180}>180 Days</option>
                    <option value={365}>365 Days</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono-tabular">
                <div className="rounded-xl border border-separator-border bg-background-secondary-default p-2.5">
                  <span className="text-[10px] text-text-tertiary font-sans block">Per-Trade Pot ROC</span>
                  <strong className="text-body-semibold text-status-lime-text">
                    {traj.afterTaxRoc >= 0 ? `+${(traj.afterTaxRoc * 100).toFixed(2)}%` : `${(traj.afterTaxRoc * 100).toFixed(2)}%`}
                  </strong>
                </div>
                <div className="rounded-xl border border-separator-border bg-background-secondary-default p-2.5">
                  <span className="text-[10px] text-text-tertiary font-sans block">Projected ({trajDays}d · {traj.totalTrades}t)</span>
                  <strong className="text-body-semibold text-status-lime-text">
                    {fmtUsd(traj.endEq, 0)} <span className="text-[10px] text-text-tertiary">({fmtInr(traj.endEq * 85)})</span>
                  </strong>
                </div>
              </div>

              <div className="rounded-xl border border-separator-border bg-background-secondary-default p-2.5">
                <svg viewBox={`0 0 ${traj.w} ${traj.h}`} className="w-full h-28 block">
                  <polyline fill="none" stroke="#10b981" strokeWidth="2.3" points={traj.polyPoints} />
                  <text x="10" y="14" fill="#8a9bb5" fontSize="10.5" fontFamily="monospace">Start {fmtUsd(traj.safeCap, 0)}</text>
                  <text x={traj.w - 10} y="14" textAnchor="end" fill="#34d399" fontSize="10.5" fontWeight="700" fontFamily="monospace">
                    End {fmtUsd(traj.endEq, 0)}
                  </text>
                </svg>
              </div>
              <p className="text-[11px] text-text-tertiary">
                <Activity className="inline h-3.5 w-3.5 mr-1 text-status-yellow-text" />
                Model caps deployment at <strong className="text-status-yellow-text">$50,000/trade</strong> due to thin ~1–5 BTC top-of-book depth.
              </p>
            </div>

            <LiquidationLab
              selectedRow={selectedRow}
              activeSimPos={simState.open[0] || null}
              deltaPot={simState.delta.cash}
              sharkPot={simState.shark.cash}
            />
          </div>
        )}
      </main>

      {/* Slide-Over Execution & Exact Receipt Drawer */}
      <RowInspectorDrawer
        row={selectedRow}
        exitMode={exitMode}
        taxPct={taxPct}
        onClose={() => setSelectedUid(null)}
        onSimulate={(r) => executeSimTrade(r, true)}
        onOpenStressLab={() => setActiveTab('lab')}
      />
    </div>
  );
}
