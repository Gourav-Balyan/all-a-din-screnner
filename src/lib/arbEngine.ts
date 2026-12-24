export type AssetSymbol = 'BTC' | 'ETH' | 'XAUT';
export type SecondaryVenue = 'SHARK' | 'BYBIT' | 'COINSWITCH';
export type XautVenue = 'BYBIT' | 'COINSWITCH';
export type ExitMode = 'HOLD_OTM' | 'HOLD_ITM' | 'EARLY_EXIT';
export type ExpiryBucket = 'TODAY_NEXT' | 'WEEKLY' | 'MONTHLY';
export type RouteDir = 'D2S' | 'S2D';

export const ASSETS: AssetSymbol[] = ['BTC', 'ETH', 'XAUT'];

export const VENUE_SPECS: Record<
  'DELTA' | SecondaryVenue,
  { label: string; short: string; fx: number; rate: number; cap: number; gst: number }
> = {
  DELTA: { label: 'Delta Exchange India', short: 'Delta', fx: 85, rate: 0.0001, cap: 0.035, gst: 1.18 },
  SHARK: { label: 'Shark Exchange', short: 'Shark', fx: 88, rate: 0.00012, cap: 0.05, gst: 1.18 },
  BYBIT: { label: 'Bybit Direct', short: 'Bybit', fx: 85, rate: 0.0003, cap: 0.125, gst: 1.0 },
  COINSWITCH: { label: 'CoinSwitch PRO', short: 'CoinSwitch', fx: 104, rate: 0.00015, cap: 0.125, gst: 1.18 },
};

const DELTA_CV_DEFAULT: Record<AssetSymbol, number> = { BTC: 0.001, ETH: 0.01, XAUT: 0.001 };
const MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
};

export interface TickerLeg {
  key: string;
  sym: string;
  asset: AssetSymbol;
  expiry: string;
  strike: number;
  type: 'Call' | 'Put';
  bid: number;
  ask: number;
  bidSz: number;
  askSz: number;
  cv: number;
  mark: number;
  spot: number;
}

export interface ExpiryMeta {
  bucket: ExpiryBucket;
  label: string;
  dteDays: number;
  shortSettleMs: number;
}

export interface Economics {
  gross: number;
  deltaEntryFee: number;
  venueEntryFee: number;
  exitFees: number;
  totalFees: number;
  preTaxNet: number;
  taxUsd: number;
  finalNetUsd: number;
  finalNetInr: number;
  diffPct: number;
}

export interface OptionGreeks {
  ivPct: number;
  delta: number;
  absDelta: number;
  gamma: number;
  thetaPerDay: number;
  probTouchPct: number;
}

export interface RiskConfig {
  maxAbsDelta: number;
  blockNakedS2DWithinHrs: number;
  maxPerTradeEquityPct: number;
  circuitBreakerBurnPct: number;
  enforceDeltaGate: boolean;
  enforceS2DPinGate: boolean;
}

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  maxAbsDelta: 0.3,
  blockNakedS2DWithinHrs: 6,
  maxPerTradeEquityPct: 25,
  circuitBreakerBurnPct: 80,
  enforceDeltaGate: true,
  enforceS2DPinGate: true,
};

export interface ArbRow {
  uid: string;
  key: string;
  dir: RouteDir;
  asset: AssetSymbol;
  expiry: string;
  expInfo: ExpiryMeta;
  strike: number;
  type: 'Call' | 'Put';
  spot: number;
  d: TickerLeg;
  b: TickerLeg;
  secondVenue: SecondaryVenue;
  buyVenueLabel: string;
  sellVenueLabel: string;
  buyPrice: number;
  sellPrice: number;
  buySz: number;
  sellSz: number;
  fillableSz: number;
  diffPct: number;
  grossUsd: number;
  feesUsd: number;
  taxUsd: number;
  net1Usd: number;
  net1Inr: number;
  net01Usd: number;
  net01Inr: number;
  econ: Economics;
  deltaMargin1: number;
  secondMargin1: number;
  totalMargin1: number;
  deltaMargin01: number;
  secondMargin01: number;
  totalMargin01: number;
  totalMargin1Inr: number;
  totalMargin01Inr: number;
  rocPeriodPct: number;
  rocInrPct: number;
  rocInrPerDay: number;
  staleTickFlag: boolean;
  greeks: OptionGreeks;
  pinRiskHrs: number;
  isProxyQuote: boolean;
  riskScore: 'LOW' | 'MED' | 'HIGH';
  riskFlags: string[];
  simEligible: boolean;
  simRuleTag: string;
  filterReason: string;
}

export interface SimPosition {
  id: string;
  uid: string;
  key: string;
  dir: RouteDir;
  asset: AssetSymbol;
  expiry: string;
  expSettleMs: number;
  bucket: ExpiryBucket;
  strike: number;
  type: 'Call' | 'Put';
  secondVenue: SecondaryVenue;
  qty: number;
  spotEntry: number;
  buyEntry: number;
  sellEntry: number;
  diffPct: number;
  entryFees: number;
  dLock: number;
  sLock: number;
  expectedOtmNetUsd: number;
  openedAt: string;
  ruleTag?: string;
  pinRiskHrs?: number;
  entryAbsDelta?: number;
  entryIvPct?: number;
}

export interface ClosedPosition extends SimPosition {
  settledMode: string;
  finalNet: number;
  settledAt: string;
}

export interface SimBotMeta {
  mode?: string;
  updatedAt?: string;
  updatedAtMs?: number;
  uptimeSec?: number;
  scanCount?: number;
  matchedCount?: number;
  eligibleCount?: number;
  autoSimEnabled?: boolean;
  safeBuffer75?: boolean;
  taxPct?: number;
  circuitBreakerTripped?: boolean;
  rebalanceAlert?: string;
  maxAbsDelta?: number;
  enforceDeltaGate?: boolean;
  enforceS2DPinGate?: boolean;
  circuitBreakerBurnPct?: number;
  lastAction?: string;
}

export interface SimState {
  delta: { cash: number; locked: number };
  shark: { cash: number; locked: number };
  open: SimPosition[];
  closed: ClosedPosition[];
  realizedNetUsd: number;
  bot?: SimBotMeta;
}

export function fmtUsd(n: number, decimals = 2): string {
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return n < 0 ? `-$${abs}` : `$${abs}`;
}

export function fmtPrice(n: number): string {
  if (n >= 100) return `$${n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  if (n >= 10) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(2)}`;
}

export function fmtInr(n: number, decimals = 0): string {
  const abs = Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return n < 0 ? `-₹${abs}` : `₹${abs}`;
}

export function exitModeLabel(mode: ExitMode): string {
  if (mode === 'HOLD_OTM') return 'Hold to OTM Expiry ($0 Exit)';
  if (mode === 'HOLD_ITM') return 'Hold to ITM Expiry (Settlement)';
  return 'Early Exit (Entry + Exit)';
}

export function parseDeltaTicker(x: Record<string, unknown>): TickerLeg | null {
  const sym = String(x.symbol || '');
  const parts = sym.split('-');
  if (parts.length !== 4) return null;
  const [cp, assetRaw, strikeStr, ddmmyy] = parts;
  if (!ASSETS.includes(assetRaw as AssetSymbol) || ddmmyy.length !== 6) return null;
  const asset = assetRaw as AssetSymbol;
  const expiry = `20${ddmmyy.slice(4, 6)}-${ddmmyy.slice(2, 4)}-${ddmmyy.slice(0, 2)}`;
  const strike = Number(strikeStr);
  const type = cp === 'C' ? 'Call' : 'Put';
  const q = (x.quotes as Record<string, unknown>) || {};
  const cv = Number(x.contract_value || DELTA_CV_DEFAULT[asset] || 0.001);
  return {
    key: `${asset}|${expiry}|${strike}|${type}`,
    sym,
    asset,
    expiry,
    strike,
    type,
    bid: Number(q.best_bid || 0),
    ask: Number(q.best_ask || 0),
    bidSz: Number(q.bid_size || 0) * cv,
    askSz: Number(q.ask_size || 0) * cv,
    cv,
    mark: Number(x.mark_price || 0),
    spot: Number(x.spot_price || 0),
  };
}

export function parseBybitTicker(x: Record<string, unknown>, asset: AssetSymbol): TickerLeg | null {
  const sym = String(x.symbol || '');
  const parts = sym.split('-');
  if (parts.length < 4) return null;
  const m = parts[1].match(/^(\d+)([A-Z]{3})(\d{2})$/);
  if (!m) return null;
  const day = m[1].padStart(2, '0');
  const mon = MONTHS[m[2]];
  if (!mon) return null;
  const expiry = `20${m[3]}-${mon}-${day}`;
  const strike = Number(parts[2]);
  const type = parts[3] === 'C' ? 'Call' : 'Put';
  return {
    key: `${asset}|${expiry}|${strike}|${type}`,
    sym,
    asset,
    expiry,
    strike,
    type,
    bid: Number(x.bid1Price || 0),
    ask: Number(x.ask1Price || 0),
    bidSz: Number(x.bid1Size || 0),
    askSz: Number(x.ask1Size || 0),
    cv: 1,
    mark: Number(x.markPrice || 0),
    spot: Number(x.indexPrice || x.underlyingPrice || 0),
  };
}

export function classifyExpiry(expiryStr: string): ExpiryMeta {
  const istOffsetMs = 5.5 * 3600 * 1000;
  const nowIstDay = new Date(Date.now() + istOffsetMs).toISOString().slice(0, 10);
  const tomorrowIstDay = new Date(Date.now() + istOffsetMs + 86400000).toISOString().slice(0, 10);
  const shortSettleMs = Date.parse(`${expiryStr}T08:00:00Z`);
  const dteDays = Math.max(0.02, (shortSettleMs - Date.now()) / 86400000);

  if (expiryStr <= tomorrowIstDay) {
    return {
      bucket: 'TODAY_NEXT',
      label: expiryStr <= nowIstDay ? 'TODAY' : 'NEXT DAY',
      dteDays,
      shortSettleMs,
    };
  }
  if (dteDays <= 8.5) {
    return { bucket: 'WEEKLY', label: `WK (${dteDays.toFixed(1)}d)`, dteDays, shortSettleMs };
  }
  return { bucket: 'MONTHLY', label: `MO (${dteDays.toFixed(0)}d)`, dteDays, shortSettleMs };
}

export function calcDeltaFeePerUnit(spot: number, prem: number): number {
  if (!spot || !prem) return 0;
  return Math.min(0.0001 * spot, 0.035 * prem) * 1.18;
}

export function calcVenueFeePerUnit(spot: number, prem: number, vKey: SecondaryVenue): number {
  if (!spot || !prem) return 0;
  const cfg = VENUE_SPECS[vKey];
  return Math.min(cfg.rate * spot, cfg.cap * prem) * cfg.gst;
}

function calcVenueItmSettlePerUnit(spot: number, prem: number, vKey: SecondaryVenue, bucket: ExpiryBucket): number {
  if (vKey === 'SHARK') {
    if (bucket === 'TODAY_NEXT') return 0; // Shark daily expiry = $0 delivery fee
    return Math.min(0.00015 * spot, 0.07 * prem) * 1.18;
  }
  return calcVenueFeePerUnit(spot, prem, vKey);
}

export function estimateShortMarginPerUnit(spot: number, strike: number, type: 'Call' | 'Put', prem: number): number {
  const otm = type === 'Put' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  const maxLoss = type === 'Put' ? strike : spot * 1.5;
  return Math.min(maxLoss, Math.max(0.095 * spot - 0.5 * otm, 0.045 * spot) + prem);
}

export function computeFullEconomics(
  spot: number,
  buyPrice: number,
  sellPrice: number,
  secondVenue: SecondaryVenue,
  exitMode: ExitMode,
  taxPct: number,
  bucket: ExpiryBucket,
  dir: RouteDir,
): Economics {
  const secondCfg = VENUE_SPECS[secondVenue];
  const deltaCfg = VENUE_SPECS.DELTA;
  const gross = sellPrice - buyPrice;
  const dPrice = dir === 'D2S' ? buyPrice : sellPrice;
  const sPrice = dir === 'D2S' ? sellPrice : buyPrice;

  const deltaEntryFee = calcDeltaFeePerUnit(spot, dPrice);
  const venueEntryFee = calcVenueFeePerUnit(spot, sPrice, secondVenue);
  const entryFees = deltaEntryFee + venueEntryFee;

  let exitFees = 0;
  if (exitMode === 'EARLY_EXIT') {
    const mid = (buyPrice + sellPrice) / 2;
    exitFees = calcDeltaFeePerUnit(spot, mid) + calcVenueFeePerUnit(spot, mid, secondVenue);
  } else if (exitMode === 'HOLD_ITM') {
    exitFees = calcDeltaFeePerUnit(spot, dPrice) + calcVenueItmSettlePerUnit(spot, sPrice, secondVenue, bucket);
  }

  const totalFees = entryFees + exitFees;
  const preTaxNet = gross - totalFees;

  // Strict VDA 115BBH (31.2%) disallows trading fee deduction
  const isStrictVda = taxPct >= 31.1;
  const taxableBase = Math.max(0, isStrictVda ? gross : preTaxNet);
  const taxUsd = taxableBase * (taxPct / 100);
  const finalNetUsd = preTaxNet - taxUsd;

  // True FX-aware INR calculation: Delta leg at ₹85, Second venue leg at its real rate (Shark ₹88 / Bybit ₹85 / CoinSwitch ₹104)
  const deltaInrCashflow = dir === 'D2S'
    ? -(buyPrice + deltaEntryFee + exitFees * 0.5) * deltaCfg.fx
    : (sellPrice - deltaEntryFee - exitFees * 0.5) * deltaCfg.fx;
  const secondInrCashflow = dir === 'D2S'
    ? (sellPrice - venueEntryFee - exitFees * 0.5) * secondCfg.fx
    : -(buyPrice + venueEntryFee + exitFees * 0.5) * secondCfg.fx;
  const preTaxInr = deltaInrCashflow + secondInrCashflow;
  const finalNetInr = preTaxInr - Math.max(0, isStrictVda ? gross * ((deltaCfg.fx + secondCfg.fx) / 2) : preTaxInr) * (taxPct / 100);

  return {
    gross,
    deltaEntryFee,
    venueEntryFee,
    exitFees,
    totalFees,
    preTaxNet,
    taxUsd,
    finalNetUsd,
    finalNetInr,
    diffPct: buyPrice > 0 ? (gross / buyPrice) * 100 : 0,
  };
}

export function calcIntrinsicValue(spot: number, strike: number, type: 'Call' | 'Put'): number {
  if (!spot || !strike) return 0;
  return type === 'Put' ? Math.max(0, strike - spot) : Math.max(0, spot - strike);
}

// Standard Normal CDF (Abramowitz-Stegun approximation, max error < 7.5e-8)
function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function bsPrice(spot: number, strike: number, tYears: number, sigma: number, type: 'Call' | 'Put'): number {
  if (tYears <= 1e-6 || sigma <= 1e-6) return calcIntrinsicValue(spot, strike, type);
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + 0.5 * sigma * sigma * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  return type === 'Call'
    ? spot * normCdf(d1) - strike * normCdf(d2)
    : strike * normCdf(-d2) - spot * normCdf(-d1);
}

export function calcOptionGreeks(
  spot: number,
  strike: number,
  dteDays: number,
  type: 'Call' | 'Put',
  markPrice: number,
): OptionGreeks {
  if (!spot || !strike || spot <= 0 || strike <= 0) {
    return { ivPct: 0, delta: 0, absDelta: 0, gamma: 0, thetaPerDay: 0, probTouchPct: 0 };
  }
  const tYears = Math.max(1 / 3650, dteDays / 365);
  const intrinsic = calcIntrinsicValue(spot, strike, type);
  const target = Math.max(intrinsic, markPrice || 0);

  // Fast bisection IV solver (0%–500% vol, zero deps, ~22 iters)
  let sigma = 0.65;
  if (target > intrinsic + 1e-6) {
    let lo = 0.05;
    let hi = 4.5;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) * 0.5;
      const p = bsPrice(spot, strike, tYears, mid, type);
      if (p > target) hi = mid;
      else lo = mid;
    }
    sigma = (lo + hi) * 0.5;
  } else {
    sigma = 0.05;
  }

  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + 0.5 * sigma * sigma * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const delta = type === 'Call' ? normCdf(d1) : normCdf(d1) - 1;
  const absDelta = Math.abs(delta);
  const gamma = normPdf(d1) / Math.max(1e-6, spot * sigma * sqrtT);
  const thetaPerDay = -(spot * normPdf(d1) * sigma) / (2 * sqrtT * 365);
  const itmProb = type === 'Call' ? normCdf(d2) : normCdf(-d2);
  // Reflection principle approximation for barrier/touch probability of an OTM strike
  const probTouchPct = Math.min(100, (intrinsic > 0 ? 1 : Math.min(1, 2 * itmProb)) * 100);

  return {
    ivPct: Math.round(sigma * 1000) / 10,
    delta: Math.round(delta * 1000) / 1000,
    absDelta: Math.round(absDelta * 1000) / 1000,
    gamma,
    thetaPerDay,
    probTouchPct: Math.round(probTouchPct * 10) / 10,
  };
}

export function calcRebalanceAdvice(deltaEquity: number, sharkEquity: number): {
  deltaSharePct: number;
  sharkSharePct: number;
  needsRebalance: boolean;
  transferAmountUsd: number;
  directionText: string;
} {
  const total = Math.max(1, deltaEquity + sharkEquity);
  const deltaSharePct = (deltaEquity / total) * 100;
  const sharkSharePct = (sharkEquity / total) * 100;
  const diff = (deltaEquity - sharkEquity) / 2;
  const needsRebalance = deltaSharePct > 65 || sharkSharePct > 65;
  const directionText = diff > 0
    ? `Move $${Math.abs(diff).toFixed(0)} Delta → Shark`
    : `Move $${Math.abs(diff).toFixed(0)} Shark → Delta`;
  return {
    deltaSharePct,
    sharkSharePct,
    needsRebalance,
    transferAmountUsd: Math.abs(diff),
    directionText,
  };
}

export function calcSettlementPayoff(
  pos: SimPosition,
  spotAtExpiry: number,
  taxPct: number,
): {
  intrinsic: number;
  isItm: boolean;
  settleFees: number;
  grossPnl: number;
  taxUsd: number;
  finalNet: number;
  dCashDelta: number;
  sCashDelta: number;
  settledMode: string;
} {
  const intrinsic = spotAtExpiry > 0 ? calcIntrinsicValue(spotAtExpiry, pos.strike, pos.type) : 0;
  const isItm = intrinsic > 0;
  const settleFees = isItm
    ? (calcDeltaFeePerUnit(spotAtExpiry, pos.dir === 'D2S' ? pos.buyEntry : pos.sellEntry) +
        calcVenueItmSettlePerUnit(spotAtExpiry, pos.dir === 'D2S' ? pos.sellEntry : pos.buyEntry, pos.secondVenue, pos.bucket)) *
      pos.qty
    : 0;

  // Cashflows per exchange at real expiry: long receives intrinsic, short pays intrinsic
  const longPnl = (intrinsic - pos.buyEntry) * pos.qty;
  const shortPnl = (pos.sellEntry - intrinsic) * pos.qty;
  const grossPnl = longPnl + shortPnl; // equals locked spread when both settle identically
  const preTax = grossPnl - pos.entryFees - settleFees;
  const isStrictVda = taxPct >= 31.1;
  const taxUsd = Math.max(0, isStrictVda ? grossPnl : preTax) * (taxPct / 100);
  const finalNet = preTax - taxUsd;

  const dFeeShare = pos.entryFees * 0.35 + settleFees * 0.5;
  const sFeeShare = pos.entryFees * 0.65 + settleFees * 0.5;
  const dCashDelta = pos.dir === 'D2S' ? longPnl - dFeeShare : shortPnl - dFeeShare - taxUsd;
  const sCashDelta = pos.dir === 'D2S' ? shortPnl - sFeeShare - taxUsd : longPnl - sFeeShare;

  return {
    intrinsic,
    isItm,
    settleFees,
    grossPnl,
    taxUsd,
    finalNet,
    dCashDelta,
    sCashDelta,
    settledMode: isItm ? 'AUTO_EXPIRED_ITM' : 'AUTO_EXPIRED_OTM',
  };
}

export function evaluateSimEligibility(params: {
  asset: AssetSymbol;
  diffPct: number;
  finalNetUsd: number;
  fillableSz: number;
  bucket: ExpiryBucket;
  dteDays: number;
  dir?: RouteDir;
  absDelta?: number;
  buyPrice?: number;
  finalNetInr?: number;
  rocInrPct?: number;
  rocInrPerDay?: number;
  riskCfg?: Partial<RiskConfig>;
}): { simEligible: boolean; simRuleTag: string; filterReason: string } {
  const {
    asset,
    diffPct,
    finalNetUsd,
    fillableSz,
    bucket,
    dteDays,
    dir = 'D2S',
    absDelta = 0,
    buyPrice = 999,
    finalNetInr = finalNetUsd * 85,
    rocInrPct = 99,
    rocInrPerDay = 99,
  } = params;
  const cfg = { ...DEFAULT_RISK_CONFIG, ...(params.riskCfg || {}) };

  if (finalNetUsd <= 0 || finalNetInr <= 0) {
    return { simEligible: false, simRuleTag: '', filterReason: 'Net profit <= 0 (USD/INR) after fees/FX/tax' };
  }
  if (fillableSz < 0.05) {
    return { simEligible: false, simRuleTag: '', filterReason: `Thin liquidity (<0.05 ${asset})` };
  }
  if (asset === 'XAUT') {
    return { simEligible: false, simRuleTag: '', filterReason: 'XAUT excluded from Delta+Shark $500+$500 desk' };
  }

  // Rule v3: Kill penny-option margin traps ($0.05/$2.00 options locking full short collateral!)
  const minPrem = asset === 'BTC' ? 10.0 : 1.5;
  if (buyPrice < minPrem) {
    return {
      simEligible: false,
      simRuleTag: '',
      filterReason: `Blocked: Penny option ($${buyPrice.toFixed(2)} < $${minPrem.toFixed(2)} min)`,
    };
  }

  // Case 3 (Universal Override): >= 700% bypasses DTE & soft gates (still passed penny floor & INR > 0)
  if (diffPct >= 700) {
    return { simEligible: true, simRuleTag: 'ANY ≥700%', filterReason: 'Eligible (Rule v3 · Case 3: ≥700%)' };
  }

  // Anti-liquidation safety gates
  const dteHrs = dteDays * 24;
  if (cfg.enforceS2DPinGate && dir === 'S2D' && dteHrs <= cfg.blockNakedS2DWithinHrs) {
    return {
      simEligible: false,
      simRuleTag: '',
      filterReason: `Blocked: Naked +4h S2D pin-risk (${dteHrs.toFixed(1)}h ≤ ${cfg.blockNakedS2DWithinHrs}h)`,
    };
  }
  if (cfg.enforceDeltaGate && absDelta > cfg.maxAbsDelta) {
    return {
      simEligible: false,
      simRuleTag: '',
      filterReason: `Blocked: High Gamma |Δ|=${absDelta.toFixed(2)} > ${cfg.maxAbsDelta.toFixed(2)} cap`,
    };
  }

  // Rule v3: Capital-Efficiency Gate (even 100%-450% spreads must pay real ROC on margin!)
  const effOk = rocInrPerDay >= 0.5 || (dir === 'D2S' && rocInrPct >= 2.0);
  if (!effOk) {
    return {
      simEligible: false,
      simRuleTag: '',
      filterReason: `Blocked: Low ROC (${rocInrPerDay.toFixed(2)}%/d < 0.50%/d & D→S ROC ${rocInrPct.toFixed(2)}% < 2%)`,
    };
  }

  if (diffPct >= 450) {
    return { simEligible: true, simRuleTag: 'ALL ≥450%', filterReason: 'Eligible (Rule v3 · ≥450% High ROC)' };
  }
  if (diffPct >= 100 && (bucket === 'TODAY_NEXT' || dteDays < 2.5)) {
    return {
      simEligible: true,
      simRuleTag: bucket === 'TODAY_NEXT' ? '0–1D ≥100%' : '<2.5D ≥100%',
      filterReason: `Eligible (Rule v3 · ≥100% @ ${rocInrPerDay.toFixed(2)}%/d)`,
    };
  }
  if (dir === 'D2S' && rocInrPct >= 2.0) {
    return {
      simEligible: true,
      simRuleTag: 'D→S ≥2%ROC',
      filterReason: `Eligible (Rule v3 · Safe D→S ${rocInrPct.toFixed(2)}% INR ROC)`,
    };
  }
  return {
    simEligible: true,
    simRuleTag: 'FAST ≥0.5%/d',
    filterReason: `Eligible (Rule v3 · Fast Growth ${rocInrPerDay.toFixed(2)}%/d)`,
  };
}

export function buildArbitrageRows(
  deltaMap: Map<string, TickerLeg>,
  bybitMap: Map<string, TickerLeg>,
  includeXaut: boolean,
  xautVenue: XautVenue,
  exitMode: ExitMode,
  taxPct: number,
  minFillableSz: number,
  hideStaleTicks: boolean,
  riskCfg?: Partial<RiskConfig>,
): { rows: ArbRow[]; matchedCount: number; simEligCount: number } {
  const rows: ArbRow[] = [];
  let matchedCount = 0;
  let simEligCount = 0;
  const nowMs = Date.now();

  for (const [key, d] of deltaMap.entries()) {
    if (!includeXaut && d.asset === 'XAUT') continue;
    const b = bybitMap.get(key);
    if (!b) continue;
    const expInfo = classifyExpiry(d.expiry);
    if (expInfo.shortSettleMs < nowMs) continue; // skip already-expired contracts

    matchedCount++;
    const spot = d.spot || b.spot;
    const secondVenue: SecondaryVenue = d.asset === 'XAUT' ? xautVenue : 'SHARK';
    const secondLabel = VENUE_SPECS[secondVenue].short;
    const staleTickFlag =
      d.asset === 'BTC' && b.bid > 0 && b.mark > 0 && b.bid >= b.mark * 1.8 && Math.abs(b.bid % 5) < 1e-6;

    const pushLeg = (dir: RouteDir, buyPrice: number, sellPrice: number, buySz: number, sellSz: number) => {
      const fillableSz = Math.min(buySz, sellSz);
      if (fillableSz < minFillableSz) return; // Strict quality gate: kill 0.0 phantom rows
      if (hideStaleTicks && dir === 'D2S' && staleTickFlag) return;

      const econ = computeFullEconomics(spot, buyPrice, sellPrice, secondVenue, exitMode, taxPct, expInfo.bucket, dir);
      const shortMargin1 = estimateShortMarginPerUnit(spot, d.strike, d.type, sellPrice);
      const deltaMargin1 = dir === 'D2S'
        ? buyPrice + econ.deltaEntryFee
        : Math.max(5, shortMargin1 - sellPrice) + econ.deltaEntryFee;
      const secondMargin1 = dir === 'D2S'
        ? Math.max(5, shortMargin1 - sellPrice) + econ.venueEntryFee
        : buyPrice + econ.venueEntryFee;
      const totalMargin1 = deltaMargin1 + secondMargin1;

      const greeks = calcOptionGreeks(spot, d.strike, expInfo.dteDays, d.type, Math.max(d.mark || 0, b.mark || 0, (buyPrice + sellPrice) * 0.5));
      const pinRiskHrs = dir === 'S2D' ? (d.asset === 'XAUT' ? 8 : 4) : 0;
      const isProxyQuote = secondVenue === 'SHARK';
      const riskFlags: string[] = [];
      if (isProxyQuote) riskFlags.push('PROXY: BYBIT');
      if (pinRiskHrs > 0) riskFlags.push(`+${pinRiskHrs}h NAKED TAIL`);
      if (greeks.absDelta > 0.3) riskFlags.push(`HIGH |Δ| ${greeks.absDelta.toFixed(2)}`);
      if (staleTickFlag) riskFlags.push('$5 STALE TICK');
      if (fillableSz < 0.1) riskFlags.push('THIN BOOK');
      const riskScore: 'LOW' | 'MED' | 'HIGH' =
        staleTickFlag || greeks.absDelta > 0.4 || (pinRiskHrs > 0 && expInfo.dteDays < 0.35)
          ? 'HIGH'
          : pinRiskHrs > 0 || greeks.absDelta > 0.25 || fillableSz < 0.1
            ? 'MED'
            : 'LOW';

      const deltaCfg = VENUE_SPECS.DELTA;
      const secondCfg = VENUE_SPECS[secondVenue];
      const totalMargin1Inr = deltaMargin1 * deltaCfg.fx + secondMargin1 * secondCfg.fx;
      const rocInrPct = totalMargin1Inr > 0 ? (econ.finalNetInr / totalMargin1Inr) * 100 : 0;
      const rocInrPerDay = rocInrPct / Math.max(0.5, expInfo.dteDays);

      const { simEligible, simRuleTag, filterReason } = evaluateSimEligibility({
        asset: d.asset,
        diffPct: econ.diffPct,
        finalNetUsd: econ.finalNetUsd,
        fillableSz,
        bucket: expInfo.bucket,
        dteDays: expInfo.dteDays,
        dir,
        absDelta: greeks.absDelta,
        buyPrice,
        finalNetInr: econ.finalNetInr,
        rocInrPct,
        rocInrPerDay,
        riskCfg,
      });

      if (simEligible) simEligCount++;

      rows.push({
        uid: `${key}|${dir}`,
        key,
        dir,
        asset: d.asset,
        expiry: d.expiry,
        expInfo,
        strike: d.strike,
        type: d.type,
        spot,
        d,
        b,
        secondVenue,
        buyVenueLabel: dir === 'D2S' ? 'Delta' : secondLabel,
        sellVenueLabel: dir === 'D2S' ? secondLabel : 'Delta',
        buyPrice,
        sellPrice,
        buySz,
        sellSz,
        fillableSz,
        diffPct: econ.diffPct,
        grossUsd: econ.gross,
        feesUsd: econ.totalFees,
        taxUsd: econ.taxUsd,
        net1Usd: econ.finalNetUsd,
        net1Inr: econ.finalNetInr,
        net01Usd: econ.finalNetUsd * 0.1,
        net01Inr: econ.finalNetInr * 0.1,
        econ,
        deltaMargin1,
        secondMargin1,
        totalMargin1,
        deltaMargin01: deltaMargin1 * 0.1,
        secondMargin01: secondMargin1 * 0.1,
        totalMargin01: totalMargin1 * 0.1,
        totalMargin1Inr,
        totalMargin01Inr: totalMargin1Inr * 0.1,
        rocPeriodPct: totalMargin1 > 0 ? (econ.finalNetUsd / totalMargin1) * 100 : 0,
        rocInrPct,
        rocInrPerDay,
        staleTickFlag,
        greeks,
        pinRiskHrs,
        isProxyQuote,
        riskScore,
        riskFlags,
        simEligible,
        simRuleTag,
        filterReason,
      });
    };

    if (d.ask > 0 && b.bid > 0 && b.bid > d.ask) {
      pushLeg('D2S', d.ask, b.bid, d.askSz, b.bidSz);
    }
    if (b.ask > 0 && d.bid > 0 && d.bid > b.ask) {
      pushLeg('S2D', b.ask, d.bid, b.askSz, d.bidSz);
    }
  }

  return { rows, matchedCount, simEligCount };
}

export function simulateMomentumLiquidation(params: {
  spot: number;
  strike: number;
  type: 'Call' | 'Put';
  qty: number;
  buyEntry: number;
  sellEntry: number;
  shortAccountCollateral: number;
  longAccountCollateral: number;
  shockPct: number;
}) {
  const { spot, strike, type, qty, buyEntry, sellEntry, shortAccountCollateral, longAccountCollateral, shockPct } = params;
  const shockedSpot = Math.max(1, spot * (1 + shockPct / 100));
  const intrinsicAfter = type === 'Put'
    ? Math.max(0, strike - shockedSpot)
    : Math.max(0, shockedSpot - strike);
  const timeShock = spot * 0.012 * (Math.abs(shockPct) / 20);
  const shockedMark = Math.max(buyEntry, intrinsicAfter + timeShock);

  const shortUnrealized = (sellEntry - shockedMark) * qty;
  const longUnrealized = (shockedMark - buyEntry) * qty;
  const netSpreadLocked = (sellEntry - buyEntry) * qty;

  const liqTriggerLoss = shortAccountCollateral * 0.85;
  const isLiquidated = -shortUnrealized >= liqTriggerLoss;
  const forcedLiqFee = 0.002 * shockedSpot * qty;
  const thinBookSlippage = Math.max(5, shockedMark * 0.18) * qty;
  const reversalWhipLoss = Math.max(0, (shockedMark - intrinsicAfter) * 0.65) * qty;
  const approachANet = isLiquidated
    ? netSpreadLocked - forcedLiqFee - thinBookSlippage - reversalWhipLoss
    : netSpreadLocked;

  const exitTriggerThreshold = shortAccountCollateral * 0.65;
  const closedEarly = -shortUnrealized >= exitTriggerThreshold;
  const exitFeeClean = (calcDeltaFeePerUnit(shockedSpot, shockedMark) + calcVenueFeePerUnit(shockedSpot, shockedMark, 'SHARK')) * qty;
  const approachBNet = netSpreadLocked - exitFeeClean;

  const wingStrike = type === 'Put' ? strike * 0.85 : strike * 1.15;
  const wingWidthMaxLoss = Math.abs(strike - wingStrike) * qty;
  const wingCostEst = Math.max(1.5, buyEntry * 0.35) * qty;
  const shortCappedLoss = Math.min(-shortUnrealized, wingWidthMaxLoss);
  const approachCNet = longUnrealized - shortCappedLoss - wingCostEst;
  const wingSurvived = shortCappedLoss < liqTriggerLoss;

  return {
    shockedSpot,
    shockedMark,
    shortUnrealized,
    longUnrealized,
    shortEquityAfter: shortAccountCollateral + shortUnrealized,
    longEquityAfter: longAccountCollateral + longUnrealized,
    isLiquidated,
    closedEarly,
    forcedLiqFee,
    thinBookSlippage,
    reversalWhipLoss,
    approachANet,
    approachBNet,
    approachCNet,
    wingStrike,
    wingCostEst,
    wingSurvived,
  };
}
