/**
 * All-a-Din Screnner — $0 Forever Serverless 24/7 Autonomous Bot
 * Runs on Cloudflare Workers Free Tier + Cron (* * * * *) + KV (1,000 writes/day max).
 * Writes to KV ONLY when a position opens/settles, config changes, or every 5 min heartbeat.
 */

const ASSETS = ['BTC', 'ETH'];
const MONTHS = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
};
const KV_KEY = 'alladin_sim_state_v1';

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };
}

function defaultState() {
  return {
    delta: { cash: 500, locked: 0 },
    shark: { cash: 500, locked: 0 },
    open: [],
    closed: [],
    realizedNetUsd: 0,
    bot: {
      mode: 'cloudflare-worker-1m',
      updatedAt: new Date().toISOString().slice(11, 19) + ' UTC',
      updatedAtMs: Date.now(),
      scanCount: 0,
      matchedCount: 0,
      eligibleCount: 0,
      autoSimEnabled: true,
      safeBuffer75: true,
      taxPct: 0,
      lastAction: 'Initialized Cloudflare $500+$500 autonomous bot',
      lastKvWriteMs: 0,
    },
  };
}

function deltaFee(spot, prem) {
  return !spot || !prem ? 0 : Math.min(0.0001 * spot, 0.035 * prem) * 1.18;
}

function sharkFee(spot, prem) {
  return !spot || !prem ? 0 : Math.min(0.00012 * spot, 0.05 * prem) * 1.18;
}

function estimateShortMargin(spot, strike, optType, prem) {
  const otm = optType === 'Put' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  const maxLoss = optType === 'Put' ? strike : spot * 1.5;
  return Math.min(maxLoss, Math.max(0.095 * spot - 0.5 * otm, 0.045 * spot) + prem);
}

function classifyExpiry(expiryStr, nowMs) {
  const shortSettleMs = Date.parse(`${expiryStr}T08:00:00Z`);
  const dteDays = Math.max(0.02, (shortSettleMs - nowMs) / 86400000);
  const istMs = 5.5 * 3600 * 1000;
  const nowIst = new Date(nowMs + istMs).toISOString().slice(0, 10);
  const tmrwIst = new Date(nowMs + istMs + 86400000).toISOString().slice(0, 10);
  if (expiryStr <= tmrwIst) {
    return { bucket: 'TODAY_NEXT', label: expiryStr <= nowIst ? 'TODAY' : 'NEXT DAY', dteDays, shortSettleMs };
  }
  if (dteDays <= 8.5) return { bucket: 'WEEKLY', label: `WK (${dteDays.toFixed(1)}d)`, dteDays, shortSettleMs };
  return { bucket: 'MONTHLY', label: `MO (${dteDays.toFixed(0)}d)`, dteDays, shortSettleMs };
}

function evaluateEligibility(asset, diffPct, finalNet, fillableSz, bucket, dteDays) {
  if (finalNet <= 0 || fillableSz < 0.05) return [false, ''];
  if (diffPct >= 700) return [true, 'ANY ≥700%'];
  if (diffPct >= 450) return [true, 'ALL ≥450%'];
  if (diffPct >= 100) {
    if (bucket === 'TODAY_NEXT') return [true, '0–1D ≥100%'];
    if (dteDays < 2.5) return [true, '<2.5D ≥100%'];
  }
  return [false, ''];
}

function parseDelta(list) {
  const m = new Map();
  for (const x of list || []) {
    const parts = String(x.symbol || '').split('-');
    if (parts.length !== 4) continue;
    const [cp, asset, strikeS, dd] = parts;
    if (!ASSETS.includes(asset) || dd.length !== 6) continue;
    const exp = `20${dd.slice(4, 6)}-${dd.slice(2, 4)}-${dd.slice(0, 2)}`;
    const strike = Number(strikeS);
    const type = cp === 'C' ? 'Call' : 'Put';
    const q = x.quotes || {};
    const cv = Number(x.contract_value || (asset === 'ETH' ? 0.01 : 0.001));
    m.set(`${asset}|${exp}|${strike}|${type}`, {
      key: `${asset}|${exp}|${strike}|${type}`,
      asset, expiry: exp, strike, type,
      bid: Number(q.best_bid || 0), ask: Number(q.best_ask || 0),
      bidSz: Number(q.bid_size || 0) * cv, askSz: Number(q.ask_size || 0) * cv,
      mark: Number(x.mark_price || 0), spot: Number(x.spot_price || 0),
    });
  }
  return m;
}

function parseBybit(list, asset) {
  const m = new Map();
  for (const x of list || []) {
    const parts = String(x.symbol || '').split('-');
    if (parts.length < 4) continue;
    const match = parts[1].match(/^(\d+)([A-Z]{3})(\d{2})$/);
    if (!match || !MONTHS[match[2]]) continue;
    const exp = `20${match[3]}-${MONTHS[match[2]]}-${match[1].padStart(2, '0')}`;
    const strike = Number(parts[2]);
    const type = parts[3] === 'C' ? 'Call' : 'Put';
    m.set(`${asset}|${exp}|${strike}|${type}`, {
      key: `${asset}|${exp}|${strike}|${type}`,
      asset, expiry: exp, strike, type,
      bid: Number(x.bid1Price || 0), ask: Number(x.ask1Price || 0),
      bidSz: Number(x.bid1Size || 0), askSz: Number(x.ask1Size || 0),
      mark: Number(x.markPrice || 0), spot: Number(x.indexPrice || x.underlyingPrice || 0),
    });
  }
  return m;
}

async function runScan(state) {
  const nowMs = Date.now();
  const taxPct = Number(state.bot?.taxPct || 0);
  const fetches = ASSETS.flatMap((a) => [
    fetch(`https://api.india.delta.exchange/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols=${a}`).then((r) => r.json()),
    fetch(`https://api.bybit.com/v5/market/tickers?category=option&baseCoin=${a}`).then((r) => r.json()),
  ]);
  const res = await Promise.all(fetches);
  const deltaMap = new Map();
  const bybitMap = new Map();
  for (let i = 0; i < ASSETS.length; i++) {
    for (const [k, v] of parseDelta(res[i * 2]?.result)) deltaMap.set(k, v);
    for (const [k, v] of parseBybit(res[i * 2 + 1]?.result?.list, ASSETS[i])) bybitMap.set(k, v);
  }

  let changed = false;
  // Auto-settle expired trades
  const openNext = [];
  for (const pos of state.open) {
    if (pos.expSettleMs > 0 && pos.expSettleMs <= nowMs) {
      changed = true;
      const grossPnl = (pos.sellEntry - pos.buyEntry) * pos.qty;
      const preTax = grossPnl - pos.entryFees;
      const tax = Math.max(0, taxPct >= 31.1 ? grossPnl : preTax) * (taxPct / 100);
      const finalNet = preTax - tax;
      state.delta.locked = Math.max(0, state.delta.locked - pos.dLock);
      state.shark.locked = Math.max(0, state.shark.locked - pos.sLock);
      if (pos.dir === 'D2S') {
        state.delta.cash += -pos.buyEntry * pos.qty - pos.entryFees * 0.35;
        state.shark.cash += pos.sellEntry * pos.qty - pos.entryFees * 0.65 - tax;
      } else {
        state.shark.cash += -pos.buyEntry * pos.qty - pos.entryFees * 0.65;
        state.delta.cash += pos.sellEntry * pos.qty - pos.entryFees * 0.35 - tax;
      }
      state.realizedNetUsd += finalNet;
      state.closed.unshift({ ...pos, settledMode: 'CF_AUTO_OTM', finalNet, settledAt: new Date(nowMs).toISOString().slice(11, 19) + ' UTC' });
      state.closed = state.closed.slice(0, 50);
      state.bot.lastAction = `Auto-settled ${pos.asset} ${pos.strike}${pos.type[0]} ($${finalNet.toFixed(2)})`;
    } else {
      openNext.push(pos);
    }
  }
  state.open = openNext;

  const candidates = [];
  let matchedCount = 0;
  for (const [k, d] of deltaMap.entries()) {
    const b = bybitMap.get(k);
    if (!b) continue;
    const expInfo = classifyExpiry(d.expiry, nowMs);
    if (expInfo.shortSettleMs < nowMs) continue;
    matchedCount++;
    const spot = d.spot || b.spot;
    const staleBtc = d.asset === 'BTC' && b.bid > 0 && b.mark > 0 && b.bid >= 1.8 * b.mark && Math.abs(b.bid % 5) < 1e-6;
    const legs = [];
    if (d.ask > 0 && b.bid > 0 && b.bid > d.ask && !staleBtc) legs.push(['D2S', d.ask, b.bid, d.askSz, b.bidSz]);
    if (b.ask > 0 && d.bid > 0 && d.bid > b.ask) legs.push(['S2D', b.ask, d.bid, b.askSz, d.bidSz]);

    for (const [dir, buyPx, sellPx, buySz, sellSz] of legs) {
      const fillable = Math.min(buySz, sellSz);
      const dFee = deltaFee(spot, dir === 'D2S' ? buyPx : sellPx);
      const sFee = sharkFee(spot, dir === 'D2S' ? sellPx : buyPx);
      const gross = sellPx - buyPx;
      const preTax = gross - (dFee + sFee);
      const finalNet = preTax - Math.max(0, taxPct >= 31.1 ? gross : preTax) * (taxPct / 100);
      const diffPct = buyPx > 0 ? (gross / buyPx) * 100 : 0;
      const [elig, ruleTag] = evaluateEligibility(d.asset, diffPct, finalNet, fillable, expInfo.bucket, expInfo.dteDays);
      if (elig) {
        const shortM1 = estimateShortMargin(spot, d.strike, d.type, sellPx);
        const dMargin1 = dir === 'D2S' ? buyPx + dFee : shortM1 + dFee;
        const sMargin1 = dir === 'D2S' ? Math.max(5, shortM1 - sellPx) + sFee : buyPx + sFee;
        candidates.push({ uid: `${k}|${dir}`, key: k, dir, asset: d.asset, expiry: d.expiry, expSettleMs: expInfo.shortSettleMs, bucket: expInfo.bucket, strike: d.strike, type: d.type, spot, buyEntry: buyPx, sellEntry: sellPx, fillableSz: fillable, diffPct, dFee, sFee, finalNet, dMargin1, sMargin1, ruleTag });
      }
    }
  }
  candidates.sort((a, b) => b.diffPct - a.diffPct);

  if (state.bot?.autoSimEnabled) {
    const ratio = state.bot?.safeBuffer75 ? 0.75 : 1.0;
    for (const c of candidates) {
      if (state.open.length >= 8) break;
      if (state.open.some((p) => p.uid === c.uid)) continue;
      const dBudget = Math.max(0, state.delta.cash - state.delta.locked) * ratio;
      const sBudget = Math.max(0, state.shark.cash - state.shark.locked) * ratio;
      if (dBudget < 2 || sBudget < 10) break;
      const qty = Math.floor(Math.min(c.fillableSz, dBudget / Math.max(1, c.dMargin1), sBudget / Math.max(1, c.sMargin1)) * 100) / 100;
      if (qty < 0.01) continue;
      const dLock = c.dMargin1 * qty;
      const sLock = c.sMargin1 * qty;
      const entryFees = (c.dFee + c.sFee) * qty;
      state.delta.locked += dLock;
      state.shark.locked += sLock;
      state.open.unshift({
        id: `cf_${nowMs}_${state.open.length}`, uid: c.uid, key: c.key, dir: c.dir, asset: c.asset,
        expiry: c.expiry, expSettleMs: c.expSettleMs, bucket: c.bucket, strike: c.strike, type: c.type,
        secondVenue: 'SHARK', qty, spotEntry: c.spot, buyEntry: c.buyEntry, sellEntry: c.sellEntry,
        diffPct: Number(c.diffPct.toFixed(2)), entryFees, dLock, sLock,
        expectedOtmNetUsd: (c.sellEntry - c.buyEntry) * qty - entryFees,
        ruleTag: c.ruleTag, openedAt: new Date(nowMs).toISOString().slice(11, 19) + ' UTC',
      });
      state.bot.lastAction = `[${c.ruleTag}] Opened ${qty} ${c.asset} ${c.strike}${c.type[0]} @ ${c.diffPct.toFixed(1)}%`;
      changed = true;
    }
  }

  state.bot.updatedAt = new Date(nowMs).toISOString().slice(11, 19) + ' UTC';
  state.bot.updatedAtMs = nowMs;
  state.bot.scanCount = (state.bot.scanCount || 0) + 1;
  state.bot.matchedCount = matchedCount;
  state.bot.eligibleCount = candidates.length;
  return changed || nowMs - (state.bot.lastKvWriteMs || 0) >= 300000;
}

export default {
  async scheduled(_event, env) {
    const raw = await env.SIM_KV.get(KV_KEY, 'json');
    const state = raw || defaultState();
    const shouldWrite = await runScan(state);
    if (shouldWrite) {
      state.bot.lastKvWriteMs = Date.now();
      await env.SIM_KV.put(KV_KEY, JSON.stringify(state));
    }
  },

  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders() });
    const url = new URL(request.url);
    const raw = await env.SIM_KV.get(KV_KEY, 'json');
    let state = raw || defaultState();

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, mode: 'cloudflare-worker', openPositions: state.open.length, scanCount: state.bot.scanCount }), { headers: corsHeaders() });
    }
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/sim-state')) {
      return new Response(JSON.stringify(state), { headers: corsHeaders() });
    }
    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (url.pathname === '/api/sim-reset') {
        state = defaultState();
      } else if (url.pathname === '/api/sim-config') {
        if ('autoSimEnabled' in body) state.bot.autoSimEnabled = Boolean(body.autoSimEnabled);
        if ('safeBuffer75' in body) state.bot.safeBuffer75 = Boolean(body.safeBuffer75);
        if ('taxPct' in body) state.bot.taxPct = Number(body.taxPct);
        state.bot.lastAction = `Remote config updated (${new Date().toISOString().slice(11, 19)} UTC)`;
      } else if (url.pathname === '/api/sim-settle-all') {
        const targetId = body?.id || null;
        const taxPct = Number(state.bot?.taxPct || 0);
        const rem = [];
        for (const pos of state.open) {
          if (targetId && pos.id !== targetId) { rem.push(pos); continue; }
          const grossPnl = (pos.sellEntry - pos.buyEntry) * pos.qty;
          const preTax = grossPnl - pos.entryFees;
          const finalNet = preTax - Math.max(0, taxPct >= 31.1 ? grossPnl : preTax) * (taxPct / 100);
          state.delta.locked = Math.max(0, state.delta.locked - pos.dLock);
          state.shark.locked = Math.max(0, state.shark.locked - pos.sLock);
          if (pos.dir === 'D2S') {
            state.delta.cash += -pos.buyEntry * pos.qty - pos.entryFees * 0.35;
            state.shark.cash += pos.sellEntry * pos.qty - pos.entryFees * 0.65 - (preTax - finalNet);
          } else {
            state.shark.cash += -pos.buyEntry * pos.qty - pos.entryFees * 0.65;
            state.delta.cash += pos.sellEntry * pos.qty - pos.entryFees * 0.35 - (preTax - finalNet);
          }
          state.realizedNetUsd += finalNet;
          state.closed.unshift({ ...pos, settledMode: 'CF_REMOTE_OTM', finalNet, settledAt: new Date().toISOString().slice(11, 19) + ' UTC' });
        }
        state.open = rem;
        state.closed = state.closed.slice(0, 50);
      } else {
        return new Response(JSON.stringify({ error: 'Unknown endpoint' }), { status: 404, headers: corsHeaders() });
      }
      state.bot.lastKvWriteMs = Date.now();
      await env.SIM_KV.put(KV_KEY, JSON.stringify(state));
      return new Response(JSON.stringify(state), { headers: corsHeaders() });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: corsHeaders() });
  },
};
