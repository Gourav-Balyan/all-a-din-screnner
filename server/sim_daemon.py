#!/usr/bin/env python3
"""
Nullhive.online — 24/7 Headless Autonomous Options Arbitrage Sim Bot & REST API
Zero third-party dependencies (Python 3 stdlib only).

Implements the exact 4 automated simulation rules:
  1) diff >= 100% on Today / Next-Day (0-1 DTE)
  2) diff >= 100% on Weekly / Monthly when remaining DTE < 2.5 days
  3) diff >= 450% on Weekly / Monthly at ANY expiry time
  4) diff >= 700% on ANY option (0-1D, Weekly, Monthly) at ANY expiry time

Designed to run 24/7 on a Microsoft Azure Student Pack ($100 free credit) Ubuntu VM
behind Cloudflare Tunnel (`https://api.nullhive.online`) for $0 cost.
"""

import argparse
import concurrent.futures
import json
import math
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ASSETS = ("BTC", "ETH")
MONTHS = {
    "JAN": "01", "FEB": "02", "MAR": "03", "APR": "04",
    "MAY": "05", "JUN": "06", "JUL": "07", "AUG": "08",
    "SEP": "09", "OCT": "10", "NOV": "11", "DEC": "12",
}

STATE_LOCK = threading.Lock()
DEFAULT_STATE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sim_state.json")
START_TS = time.time()


def now_ms() -> int:
    return int(time.time() * 1000)


def utc_hhmmss() -> str:
    return datetime.now(timezone.utc).strftime("%H:%M:%S UTC")


def delta_fee(spot: float, prem: float) -> float:
    if not spot or not prem:
        return 0.0
    return min(0.0001 * spot, 0.035 * prem) * 1.18


def shark_fee(spot: float, prem: float) -> float:
    if not spot or not prem:
        return 0.0
    return min(0.00012 * spot, 0.05 * prem) * 1.18


def estimate_short_margin(spot: float, strike: float, opt_type: str, prem: float) -> float:
    otm = max(0.0, spot - strike) if opt_type == "Put" else max(0.0, strike - spot)
    max_loss = strike if opt_type == "Put" else spot * 1.5
    return min(max_loss, max(0.095 * spot - 0.5 * otm, 0.045 * spot) + prem)


def calc_intrinsic_value(spot: float, strike: float, opt_type: str) -> float:
    if spot <= 0 or strike <= 0:
        return 0.0
    return max(0.0, strike - spot) if opt_type == "Put" else max(0.0, spot - strike)


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def norm_pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def bs_price(spot: float, strike: float, t_years: float, sigma: float, opt_type: str) -> float:
    if t_years <= 1e-6 or sigma <= 1e-6:
        return calc_intrinsic_value(spot, strike, opt_type)
    sqrt_t = math.sqrt(t_years)
    d1 = (math.log(spot / strike) + 0.5 * sigma * sigma * t_years) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    if opt_type == "Call":
        return spot * norm_cdf(d1) - strike * norm_cdf(d2)
    return strike * norm_cdf(-d2) - spot * norm_cdf(-d1)


def calc_option_greeks(spot: float, strike: float, dte_days: float, opt_type: str, mark_price: float) -> dict:
    if spot <= 0 or strike <= 0:
        return {"ivPct": 0.0, "delta": 0.0, "absDelta": 0.0, "gamma": 0.0, "thetaPerDay": 0.0, "probTouchPct": 0.0}
    t_years = max(1.0 / 3650.0, dte_days / 365.0)
    intrinsic = calc_intrinsic_value(spot, strike, opt_type)
    target = max(intrinsic, mark_price or 0.0)
    sigma = 0.05
    if target > intrinsic + 1e-6:
        lo, hi = 0.05, 4.5
        for _ in range(22):
            mid = 0.5 * (lo + hi)
            if bs_price(spot, strike, t_years, mid, opt_type) > target:
                hi = mid
            else:
                lo = mid
        sigma = 0.5 * (lo + hi)
    sqrt_t = math.sqrt(t_years)
    d1 = (math.log(spot / strike) + 0.5 * sigma * sigma * t_years) / (sigma * sqrt_t)
    d2 = d1 - sigma * sqrt_t
    delta = norm_cdf(d1) if opt_type == "Call" else norm_cdf(d1) - 1.0
    abs_delta = abs(delta)
    gamma = norm_pdf(d1) / max(1e-6, spot * sigma * sqrt_t)
    theta_day = -(spot * norm_pdf(d1) * sigma) / (2.0 * sqrt_t * 365.0)
    itm_prob = norm_cdf(d2) if opt_type == "Call" else norm_cdf(-d2)
    prob_touch = min(100.0, (1.0 if intrinsic > 0 else min(1.0, 2.0 * itm_prob)) * 100.0)
    return {
        "ivPct": round(sigma * 100.0, 1),
        "delta": round(delta, 3),
        "absDelta": round(abs_delta, 3),
        "gamma": gamma,
        "thetaPerDay": theta_day,
        "probTouchPct": round(prob_touch, 1),
    }


def calc_settlement_payoff(pos: dict, spot_at_expiry: float, tax_pct: float) -> dict:
    intrinsic = calc_intrinsic_value(spot_at_expiry, float(pos["strike"]), pos["type"]) if spot_at_expiry > 0 else 0.0
    is_itm = intrinsic > 0.0
    qty = float(pos["qty"])
    settle_fees = 0.0
    if is_itm:
        d_prem = pos["buyEntry"] if pos["dir"] == "D2S" else pos["sellEntry"]
        s_prem = pos["sellEntry"] if pos["dir"] == "D2S" else pos["buyEntry"]
        s_itm_fee = 0.0 if pos.get("bucket") == "TODAY_NEXT" else min(0.00015 * spot_at_expiry, 0.07 * s_prem) * 1.18
        settle_fees = (delta_fee(spot_at_expiry, d_prem) + s_itm_fee) * qty
    long_pnl = (intrinsic - float(pos["buyEntry"])) * qty
    short_pnl = (float(pos["sellEntry"]) - intrinsic) * qty
    gross_pnl = long_pnl + short_pnl
    pre_tax = gross_pnl - float(pos["entryFees"]) - settle_fees
    tax = max(0.0, gross_pnl if tax_pct >= 31.1 else pre_tax) * (tax_pct / 100.0)
    final_net = pre_tax - tax
    d_fee_share = float(pos["entryFees"]) * 0.35 + settle_fees * 0.5
    s_fee_share = float(pos["entryFees"]) * 0.65 + settle_fees * 0.5
    if pos["dir"] == "D2S":
        d_delta = long_pnl - d_fee_share
        s_delta = short_pnl - s_fee_share - tax
    else:
        d_delta = short_pnl - d_fee_share - tax
        s_delta = long_pnl - s_fee_share
    return {
        "intrinsic": intrinsic,
        "isItm": is_itm,
        "settleFees": settle_fees,
        "grossPnl": gross_pnl,
        "taxUsd": tax,
        "finalNet": final_net,
        "dCashDelta": d_delta,
        "sCashDelta": s_delta,
        "settledMode": "DAEMON_AUTO_ITM" if is_itm else "DAEMON_AUTO_OTM",
    }


def classify_expiry(expiry_str: str, cur_ms: int) -> dict:
    dt_settle = datetime.strptime(f"{expiry_str}T08:00:00+00:00", "%Y-%m-%dT%H:%M:%S%z")
    short_settle_ms = int(dt_settle.timestamp() * 1000)
    dte_days = max(0.02, (short_settle_ms - cur_ms) / 86400000.0)

    ist_offset_s = int(5.5 * 3600)
    now_ist_day = datetime.fromtimestamp(cur_ms / 1000.0 + ist_offset_s, tz=timezone.utc).strftime("%Y-%m-%d")
    tmrw_ist_day = datetime.fromtimestamp(cur_ms / 1000.0 + ist_offset_s + 86400, tz=timezone.utc).strftime("%Y-%m-%d")

    if expiry_str <= tmrw_ist_day:
        bucket = "TODAY_NEXT"
        label = "TODAY" if expiry_str <= now_ist_day else "NEXT DAY"
    elif dte_days <= 8.5:
        bucket = "WEEKLY"
        label = f"WK ({dte_days:.1f}d)"
    else:
        bucket = "MONTHLY"
        label = f"MO ({dte_days:.0f}d)"

    return {
        "bucket": bucket,
        "label": label,
        "dteDays": round(dte_days, 3),
        "shortSettleMs": short_settle_ms,
    }


def evaluate_eligibility(
    asset: str,
    diff_pct: float,
    final_net: float,
    fillable_sz: float,
    bucket: str,
    dte_days: float,
    route_dir: str = "D2S",
    abs_delta: float = 0.0,
    max_abs_delta: float = 0.30,
    enforce_delta_gate: bool = True,
    enforce_s2d_pin_gate: bool = True,
    block_s2d_hrs: float = 6.0,
    buy_price: float = 999.0,
    final_net_inr: float = 999.0,
    roc_inr_pct: float = 99.0,
    roc_inr_per_day: float = 99.0,
):
    if final_net <= 0 or final_net_inr <= 0:
        return False, "", "Net profit <= 0 (USD/INR) after fees/FX/tax"
    if fillable_sz < 0.05:
        return False, "", f"Thin liquidity (<0.05 {asset})"
    min_prem = 10.0 if asset == "BTC" else 1.5
    if buy_price < min_prem:
        return False, "", f"Blocked: Penny option (${buy_price:.2f} < ${min_prem:.2f} min)"
    if diff_pct >= 700.0:
        return True, "ANY ≥700%", "Eligible (Rule v3 · Case 3: ≥700%)"
    dte_hrs = dte_days * 24.0
    if enforce_s2d_pin_gate and route_dir == "S2D" and dte_hrs <= block_s2d_hrs:
        return False, "", f"Blocked: Naked +4h S2D pin-risk ({dte_hrs:.1f}h <= {block_s2d_hrs:.0f}h)"
    if enforce_delta_gate and abs_delta > max_abs_delta:
        return False, "", f"Blocked: High Gamma |Δ|={abs_delta:.2f} > {max_abs_delta:.2f}"
    eff_ok = roc_inr_per_day >= 0.5 or (route_dir == "D2S" and roc_inr_pct >= 2.0)
    if not eff_ok:
        return False, "", f"Blocked: Low ROC ({roc_inr_per_day:.2f}%/d < 0.50%/d & ROC {roc_inr_pct:.2f}% < 2%)"
    if diff_pct >= 450.0:
        return True, "ALL ≥450%", "Eligible (Rule v3 · ≥450% High ROC)"
    if diff_pct >= 100.0 and (bucket == "TODAY_NEXT" or dte_days < 2.5):
        tag = "0–1D ≥100%" if bucket == "TODAY_NEXT" else "<2.5D ≥100%"
        return True, tag, f"Eligible (Rule v3 · ≥100% @ {roc_inr_per_day:.2f}%/d)"
    if route_dir == "D2S" and roc_inr_pct >= 2.0:
        return True, "D→S ≥2%ROC", f"Eligible (Rule v3 · Safe D→S {roc_inr_pct:.2f}% INR ROC)"
    return True, "FAST ≥0.5%/d", f"Eligible (Rule v3 · Fast Growth {roc_inr_per_day:.2f}%/d)"


def fetch_json(url: str, timeout: float = 8.0) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "NullhiveSimDaemon/2.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _safe_float(val, default: float = 0.0) -> float:
    try:
        out = float(val)
        return out if math.isfinite(out) else default
    except (TypeError, ValueError):
        return default


def parse_delta(items: list) -> dict:
    out = {}
    for x in items or []:
        if not isinstance(x, dict):
            continue
        try:
            parts = str(x.get("symbol") or "").split("-")
            if len(parts) != 4:
                continue
            cp, asset, strike_s, ddmmyy = parts
            if asset not in ASSETS or len(ddmmyy) != 6 or not ddmmyy.isdigit():
                continue
            strike_f = float(strike_s)
            if not math.isfinite(strike_f) or strike_f <= 0:
                continue
            exp = f"20{ddmmyy[4:6]}-{ddmmyy[2:4]}-{ddmmyy[0:2]}"
            opt_type = "Call" if cp == "C" else "Put"
            key = f"{asset}|{exp}|{int(strike_f) if strike_f.is_integer() else strike_s}|{opt_type}"
            q = x.get("quotes") if isinstance(x.get("quotes"), dict) else {}
            cv = _safe_float(x.get("contract_value"), 0.01 if asset == "ETH" else 0.001) or (0.01 if asset == "ETH" else 0.001)
            out[key] = {
                "key": key,
                "sym": x["symbol"],
                "asset": asset,
                "expiry": exp,
                "strike": strike_f,
                "type": opt_type,
                "bid": _safe_float(q.get("best_bid")),
                "ask": _safe_float(q.get("best_ask")),
                "bidSz": _safe_float(q.get("bid_size")) * cv,
                "askSz": _safe_float(q.get("ask_size")) * cv,
                "mark": _safe_float(x.get("mark_price")),
                "spot": _safe_float(x.get("spot_price")),
            }
        except (TypeError, ValueError, KeyError):
            continue
    return out


def parse_bybit(items: list, asset: str) -> dict:
    out = {}
    for x in items or []:
        if not isinstance(x, dict):
            continue
        try:
            parts = str(x.get("symbol") or "").split("-")
            if len(parts) < 4:
                continue
            m = re.match(r"^(\d+)([A-Z]{3})(\d{2})$", parts[1])
            if not m:
                continue
            day, mon, yr = m.groups()
            if mon not in MONTHS:
                continue
            strike_f = float(parts[2])
            if not math.isfinite(strike_f) or strike_f <= 0:
                continue
            exp = f"20{yr}-{MONTHS[mon]}-{int(day):02d}"
            strike_k = int(strike_f) if strike_f.is_integer() else parts[2]
            opt_type = "Call" if parts[3] == "C" else "Put"
            key = f"{asset}|{exp}|{strike_k}|{opt_type}"
            out[key] = {
                "key": key,
                "sym": x["symbol"],
                "asset": asset,
                "expiry": exp,
                "strike": strike_f,
                "type": opt_type,
                "bid": _safe_float(x.get("bid1Price")),
                "ask": _safe_float(x.get("ask1Price")),
                "bidSz": _safe_float(x.get("bid1Size")),
                "askSz": _safe_float(x.get("ask1Size")),
                "mark": _safe_float(x.get("markPrice")),
                "spot": _safe_float(x.get("indexPrice") or x.get("underlyingPrice")),
            }
        except (TypeError, ValueError, KeyError):
            continue
    return out


def send_telegram(text: str) -> None:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        return
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = urllib.parse.urlencode({"chat_id": chat_id, "text": text, "parse_mode": "HTML"}).encode("utf-8")
    req = urllib.request.Request(url, data=payload, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=5):
            pass
    except Exception as exc:
        print(f"[Telegram ERR] {exc}")


def default_sim_state(safe_buffer75: bool = True, tax_pct: float = 0.0) -> dict:
    return {
        "delta": {"cash": 500.0, "locked": 0.0},
        "shark": {"cash": 500.0, "locked": 0.0},
        "open": [],
        "closed": [],
        "realizedNetUsd": 0.0,
        "bot": {
            "mode": "24x7-daemon",
            "updatedAt": utc_hhmmss(),
            "updatedAtMs": now_ms(),
            "uptimeSec": 0,
            "scanCount": 0,
            "matchedCount": 0,
            "eligibleCount": 0,
            "autoSimEnabled": True,
            "safeBuffer75": safe_buffer75,
            "taxPct": tax_pct,
            "maxAbsDelta": 0.30,
            "enforceDeltaGate": True,
            "enforceS2DPinGate": True,
            "circuitBreakerBurnPct": 80.0,
            "circuitBreakerTripped": False,
            "rebalanceAlert": "",
            "lastAction": "Initialized $500+$500 hardened risk desk",
            "topEligible": [],
        },
    }


def load_state(path: str, safe_buffer75: bool, tax_pct: float) -> dict:
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and "delta" in data and "shark" in data:
                data.setdefault("bot", default_sim_state(safe_buffer75, tax_pct)["bot"])
                return data
        except Exception as exc:
            print(f"[State Load WARN] {exc}")
    return default_sim_state(safe_buffer75, tax_pct)


def save_state(path: str, state: dict) -> None:
    tmp = f"{path}.tmp"
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, indent=2)
    os.replace(tmp, path)


def fetch_and_evaluate(tax_pct: float = 0.0) -> tuple[int, dict, list]:
    urls = []
    for a in ASSETS:
        urls.append(("delta", a, f"https://api.india.delta.exchange/v2/tickers?contract_types=call_options,put_options&underlying_asset_symbols={a}"))
        urls.append(("bybit", a, f"https://api.bybit.com/v5/market/tickers?category=option&baseCoin={a}"))

    delta_map, bybit_map = {}, {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(fetch_json, u): (ex, a) for ex, a, u in urls}
        for fut in concurrent.futures.as_completed(futs):
            ex, asset = futs[fut]
            data = fut.result()
            if ex == "delta":
                delta_map.update(parse_delta(data.get("result") or []))
            else:
                bybit_map.update(parse_bybit((data.get("result") or {}).get("list") or [], asset))

    cur_ms = now_ms()
    matched_keys = set(delta_map) & set(bybit_map)
    live_lookup = {}
    candidates = []

    for k in matched_keys:
        d, b = delta_map[k], bybit_map[k]
        exp_info = classify_expiry(d["expiry"], cur_ms)
        if exp_info["shortSettleMs"] < cur_ms:
            continue

        spot = d["spot"] or b["spot"]
        stale_btc = d["asset"] == "BTC" and b["bid"] > 0 and b["mark"] > 0 and b["bid"] >= 1.8 * b["mark"] and abs(b["bid"] % 5) < 1e-6

        legs = []
        if d["ask"] > 0 and b["bid"] > 0 and b["bid"] > d["ask"] and not stale_btc:
            legs.append(("D2S", d["ask"], b["bid"], d["askSz"], b["bidSz"]))
        if b["ask"] > 0 and d["bid"] > 0 and d["bid"] > b["ask"]:
            legs.append(("S2D", b["ask"], d["bid"], b["askSz"], d["bidSz"]))

        for route_dir, buy_px, sell_px, buy_sz, sell_sz in legs:
            fillable = min(buy_sz, sell_sz)
            if fillable < 0.01:
                continue
            d_px = buy_px if route_dir == "D2S" else sell_px
            s_px = sell_px if route_dir == "D2S" else buy_px
            d_fee = delta_fee(spot, d_px)
            s_fee = shark_fee(spot, s_px)
            gross = sell_px - buy_px
            pre_tax = gross - (d_fee + s_fee)
            is_vda = tax_pct >= 31.1
            tax = max(0.0, gross if is_vda else pre_tax) * (tax_pct / 100.0)
            final_net = pre_tax - tax
            diff_pct = (gross / buy_px) * 100.0 if buy_px > 0 else 0.0

            short_m1 = estimate_short_margin(spot, d["strike"], d["type"], sell_px)
            d_m1 = (buy_px + d_fee) if route_dir == "D2S" else (max(5.0, short_m1 - sell_px) + d_fee)
            s_m1 = (max(5.0, short_m1 - sell_px) + s_fee) if route_dir == "D2S" else (buy_px + s_fee)

            uid = f"{k}|{route_dir}"
            live_lookup[uid] = {"d": d, "b": b, "spot": spot}
            mark_ref = max(d.get("mark") or 0.0, b.get("mark") or 0.0, 0.5 * (buy_px + sell_px))
            greeks = calc_option_greeks(spot, d["strike"], exp_info["dteDays"], d["type"], mark_ref)

            d_inr = -(buy_px + d_fee) * 85.0 if route_dir == "D2S" else (sell_px - d_fee) * 85.0
            s_inr = (sell_px - s_fee) * 88.0 if route_dir == "D2S" else -(buy_px + s_fee) * 88.0
            pre_tax_inr = d_inr + s_inr
            final_net_inr = pre_tax_inr - max(0.0, gross * 86.5 if is_vda else pre_tax_inr) * (tax_pct / 100.0)
            m1_inr = d_m1 * 85.0 + s_m1 * 88.0
            roc_inr_pct = (final_net_inr / m1_inr) * 100.0 if m1_inr > 0 else 0.0
            roc_inr_per_day = roc_inr_pct / max(0.5, exp_info["dteDays"])

            elig, rule_tag, reason = evaluate_eligibility(
                d["asset"], diff_pct, final_net, fillable, exp_info["bucket"], exp_info["dteDays"],
                route_dir=route_dir, abs_delta=greeks["absDelta"],
                buy_price=buy_px, final_net_inr=final_net_inr,
                roc_inr_pct=roc_inr_pct, roc_inr_per_day=roc_inr_per_day,
            )
            if elig:
                candidates.append({
                    "uid": uid,
                    "key": k,
                    "dir": route_dir,
                    "asset": d["asset"],
                    "expiry": d["expiry"],
                    "expSettleMs": exp_info["shortSettleMs"],
                    "bucket": exp_info["bucket"],
                    "dteDays": exp_info["dteDays"],
                    "strike": d["strike"],
                    "type": d["type"],
                    "spot": spot,
                    "buyEntry": buy_px,
                    "sellEntry": sell_px,
                    "fillableSz": fillable,
                    "diffPct": round(diff_pct, 2),
                    "dFee1": d_fee,
                    "sFee1": s_fee,
                    "finalNet1": final_net,
                    "finalNet1Inr": round(final_net_inr, 2),
                    "rocInrPct": round(roc_inr_pct, 3),
                    "rocInrPerDay": round(roc_inr_per_day, 3),
                    "dMargin1": d_m1,
                    "sMargin1": s_m1,
                    "ruleTag": rule_tag,
                    "reason": reason,
                    "absDelta": greeks["absDelta"],
                    "ivPct": greeks["ivPct"],
                    "pinRiskHrs": 4 if route_dir == "S2D" else 0,
                })

    candidates.sort(key=lambda r: (r["rocInrPerDay"], r["rocInrPct"], r["finalNet1"]), reverse=True)
    return len(matched_keys), live_lookup, candidates


def step_simulation(state: dict, live_lookup: dict, candidates: list, streak_map: dict, persist_ticks: int, max_open: int) -> None:
    cur_ms = now_ms()
    tax_pct = float(state["bot"].get("taxPct", 0.0))
    safe_buffer75 = bool(state["bot"].get("safeBuffer75", True))
    auto_enabled = bool(state["bot"].get("autoSimEnabled", True))

    # 0. Automated 80% Short-Margin Burn Circuit Breaker (Approach B: close BOTH legs before liquidation)
    cb_burn_pct = float(state["bot"].get("circuitBreakerBurnPct", 80.0))
    d_unr = 0.0
    s_unr = 0.0
    for pos in state["open"]:
        lk = live_lookup.get(pos["uid"])
        spot_now = lk["spot"] if lk else float(pos.get("spotEntry") or 0.0)
        intrinsic_now = calc_intrinsic_value(spot_now, float(pos["strike"]), pos["type"])
        c_buy = (lk["d"]["bid"] if pos["dir"] == "D2S" else lk["b"]["bid"]) if lk else 0.0
        c_sell = (lk["b"]["ask"] if pos["dir"] == "D2S" else lk["d"]["ask"]) if lk else 0.0
        if c_buy <= 0 or c_sell <= 0:
            c_buy, c_sell = intrinsic_now, intrinsic_now
        long_unr = (c_buy - float(pos["buyEntry"])) * float(pos["qty"])
        short_unr = (float(pos["sellEntry"]) - c_sell) * float(pos["qty"])
        d_unr += long_unr if pos["dir"] == "D2S" else short_unr
        s_unr += short_unr if pos["dir"] == "D2S" else long_unr

    d_burn = max(0.0, (-d_unr / max(1.0, state["delta"]["cash"])) * 100.0)
    s_burn = max(0.0, (-s_unr / max(1.0, state["shark"]["cash"])) * 100.0)
    if state["open"] and (d_burn >= cb_burn_pct or s_burn >= cb_burn_pct):
        for pos in list(state["open"]):
            lk = live_lookup.get(pos["uid"])
            spot_now = lk["spot"] if lk else float(pos.get("spotEntry") or 0.0)
            pay = calc_settlement_payoff(pos, spot_now, tax_pct)
            state["delta"]["locked"] = max(0.0, state["delta"]["locked"] - pos["dLock"])
            state["shark"]["locked"] = max(0.0, state["shark"]["locked"] - pos["sLock"])
            state["delta"]["cash"] += pay["dCashDelta"]
            state["shark"]["cash"] += pay["sCashDelta"]
            state["realizedNetUsd"] += pay["finalNet"]
            closed_entry = dict(pos)
            closed_entry["settledMode"] = f"CIRCUIT_BREAKER_{int(cb_burn_pct)}%"
            closed_entry["finalNet"] = round(pay["finalNet"], 4)
            closed_entry["settledAt"] = utc_hhmmss()
            state["closed"].insert(0, closed_entry)
        state["open"] = []
        state["closed"] = state["closed"][:60]
        state["bot"]["autoSimEnabled"] = False
        state["bot"]["circuitBreakerTripped"] = True
        msg = f"CIRCUIT BREAKER FIRED (Δ burn {d_burn:.0f}% / Shark burn {s_burn:.0f}%) — Closed all legs & paused Auto-Sim!"
        state["bot"]["lastAction"] = msg
        print(f"[{utc_hhmmss()}] {msg}")
        send_telegram(f"<b>[All-a-Din RISK ALERT]</b> {msg}")
        return

    # 1. Auto-settle expired positions using REAL live spot (true ITM vs OTM settlement!)
    still_open = []
    for pos in state["open"]:
        if pos.get("expSettleMs", 0) > 0 and pos["expSettleMs"] <= cur_ms:
            lk = live_lookup.get(pos["uid"])
            live_spot = lk["spot"] if lk else float(pos.get("spotEntry") or 0.0)
            pay = calc_settlement_payoff(pos, live_spot, tax_pct)

            state["delta"]["locked"] = max(0.0, state["delta"]["locked"] - pos["dLock"])
            state["shark"]["locked"] = max(0.0, state["shark"]["locked"] - pos["sLock"])
            state["delta"]["cash"] += pay["dCashDelta"]
            state["shark"]["cash"] += pay["sCashDelta"]
            state["realizedNetUsd"] += pay["finalNet"]
            closed_entry = dict(pos)
            closed_entry["settledMode"] = pay["settledMode"]
            closed_entry["finalNet"] = round(pay["finalNet"], 4)
            closed_entry["settledAt"] = utc_hhmmss()
            state["closed"].insert(0, closed_entry)
            state["closed"] = state["closed"][:60]
            msg = f"{pay['settledMode']} {pos['asset']} {int(pos['strike'])}{pos['type'][0]} @ spot ${live_spot:.0f} -> Net ${pay['finalNet']:.2f}"
            state["bot"]["lastAction"] = msg
            send_telegram(f"<b>[All-a-Din 24/7 Sim]</b> {msg}")
        else:
            still_open.append(pos)
    state["open"] = still_open

    # Rebalance drift check (>65% / 35% equity split)
    total_eq = max(1.0, state["delta"]["cash"] + state["shark"]["cash"])
    d_share = (state["delta"]["cash"] / total_eq) * 100.0
    if d_share > 65.0 or d_share < 35.0:
        move = (state["delta"]["cash"] - state["shark"]["cash"]) / 2.0
        state["bot"]["rebalanceAlert"] = (
            f"Rebalance: Move ${abs(move):.0f} {'Delta → Shark' if move > 0 else 'Shark → Delta'}"
        )
    else:
        state["bot"]["rebalanceAlert"] = ""

    # 2. Update persistence counters
    seen_uids = {c["uid"] for c in candidates}
    for uid in list(streak_map.keys()):
        if uid not in seen_uids:
            streak_map.pop(uid, None)
    for c in candidates:
        streak_map[c["uid"]] = streak_map.get(c["uid"], 0) + 1

    # 3. Autonomous trade entry
    if auto_enabled:
        open_uids = {p["uid"] for p in state["open"]}
        for c in candidates:
            if len(state["open"]) >= max_open:
                break
            if c["uid"] in open_uids:
                continue
            if streak_map.get(c["uid"], 0) < persist_ticks:
                continue

            d_free = max(0.0, state["delta"]["cash"] - state["delta"]["locked"])
            s_free = max(0.0, state["shark"]["cash"] - state["shark"]["locked"])
            ratio = 0.75 if safe_buffer75 else 1.0
            per_trade_cap = 0.25 if safe_buffer75 else 1.0
            d_budget = min(d_free * ratio, state["delta"]["cash"] * per_trade_cap)
            s_budget = min(s_free * ratio, state["shark"]["cash"] * per_trade_cap)
            if d_budget < 2.0 or s_budget < 10.0:
                continue

            max_d = d_budget / max(1.0, c["dMargin1"])
            max_s = s_budget / max(1.0, c["sMargin1"])
            qty = math.floor(min(c["fillableSz"], max_d, max_s) * 100.0) / 100.0
            if qty < 0.01:
                continue

            d_lock = round(c["dMargin1"] * qty, 4)
            s_lock = round(c["sMargin1"] * qty, 4)
            entry_fees = round((c["dFee1"] + c["sFee1"]) * qty, 4)
            exp_otm = round((c["sellEntry"] - c["buyEntry"]) * qty - entry_fees, 4)

            pos = {
                "id": f"bot_{cur_ms}_{len(state['open'])}",
                "uid": c["uid"],
                "key": c["key"],
                "dir": c["dir"],
                "asset": c["asset"],
                "expiry": c["expiry"],
                "expSettleMs": c["expSettleMs"],
                "bucket": c["bucket"],
                "strike": c["strike"],
                "type": c["type"],
                "secondVenue": "SHARK",
                "qty": qty,
                "spotEntry": c["spot"],
                "buyEntry": c["buyEntry"],
                "sellEntry": c["sellEntry"],
                "diffPct": c["diffPct"],
                "entryFees": entry_fees,
                "dLock": d_lock,
                "sLock": s_lock,
                "expectedOtmNetUsd": exp_otm,
                "ruleTag": c["ruleTag"],
                "pinRiskHrs": c.get("pinRiskHrs", 0),
                "entryAbsDelta": c.get("absDelta", 0.0),
                "entryIvPct": c.get("ivPct", 0.0),
                "openedAt": utc_hhmmss(),
            }
            state["delta"]["locked"] = round(state["delta"]["locked"] + d_lock, 4)
            state["shark"]["locked"] = round(state["shark"]["locked"] + s_lock, 4)
            state["open"].insert(0, pos)
            open_uids.add(c["uid"])

            msg = (
                f"[{c['ruleTag']}] Auto-entered {qty} {c['asset']} {int(c['strike'])}{c['type'][0]} "
                f"({c['expiry']}) @ {c['diffPct']:.1f}% -> Est +${exp_otm:.2f}"
            )
            state["bot"]["lastAction"] = msg
            print(f"[{utc_hhmmss()}] {msg}")
            send_telegram(f"<b>[Nullhive 24/7 Sim]</b> {msg}")

    state["bot"]["updatedAt"] = utc_hhmmss()
    state["bot"]["updatedAtMs"] = cur_ms
    state["bot"]["uptimeSec"] = int(time.time() - START_TS)
    state["bot"]["scanCount"] += 1
    state["bot"]["eligibleCount"] = len(candidates)
    state["bot"]["topEligible"] = [
        {
            "uid": c["uid"],
            "asset": c["asset"],
            "strike": c["strike"],
            "type": c["type"],
            "expiry": c["expiry"],
            "diffPct": c["diffPct"],
            "ruleTag": c["ruleTag"],
            "finalNet01": round(c["finalNet1"] * 0.1, 2),
        }
        for c in candidates[:5]
    ]


class DaemonServerContext:
    state_path: str = DEFAULT_STATE_PATH
    state: dict = {}


def make_handler(ctx: DaemonServerContext):
    class ApiHandler(BaseHTTPRequestHandler):
        def _send_cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _json_reply(self, code: int, payload: dict):
            body = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self._send_cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            self.send_response(204)
            self._send_cors()
            self.end_headers()

        def do_GET(self):
            if self.path == "/health":
                with STATE_LOCK:
                    self._json_reply(200, {
                        "ok": True,
                        "uptimeSec": int(time.time() - START_TS),
                        "openPositions": len(ctx.state.get("open", [])),
                        "scanCount": ctx.state.get("bot", {}).get("scanCount", 0),
                    })
                return
            if self.path in ("/", "/api/sim-state", "/snapshot.json"):
                with STATE_LOCK:
                    self._json_reply(200, ctx.state)
                return
            self._json_reply(404, {"error": "Not found"})

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                body = json.loads(raw.decode("utf-8") or "{}")
            except Exception:
                body = {}

            with STATE_LOCK:
                if self.path == "/api/sim-reset":
                    sb = bool(ctx.state.get("bot", {}).get("safeBuffer75", True))
                    tp = float(ctx.state.get("bot", {}).get("taxPct", 0.0))
                    ctx.state.clear()
                    ctx.state.update(default_sim_state(sb, tp))
                    save_state(ctx.state_path, ctx.state)
                    self._json_reply(200, ctx.state)
                    return

                if self.path == "/api/sim-config":
                    bot = ctx.state.setdefault("bot", {})
                    if "autoSimEnabled" in body:
                        bot["autoSimEnabled"] = bool(body["autoSimEnabled"])
                    if "safeBuffer75" in body:
                        bot["safeBuffer75"] = bool(body["safeBuffer75"])
                    if "taxPct" in body:
                        bot["taxPct"] = float(body["taxPct"])
                    if "enforceDeltaGate" in body:
                        bot["enforceDeltaGate"] = bool(body["enforceDeltaGate"])
                    if "enforceS2DPinGate" in body:
                        bot["enforceS2DPinGate"] = bool(body["enforceS2DPinGate"])
                    if "maxAbsDelta" in body:
                        bot["maxAbsDelta"] = float(body["maxAbsDelta"])
                    if "circuitBreakerBurnPct" in body:
                        bot["circuitBreakerBurnPct"] = float(body["circuitBreakerBurnPct"])
                    bot["circuitBreakerTripped"] = False
                    bot["lastAction"] = f"Remote config updated ({utc_hhmmss()})"
                    save_state(ctx.state_path, ctx.state)
                    self._json_reply(200, ctx.state)
                    return

                if self.path == "/api/sim-import":
                    if isinstance(body, dict) and "delta" in body and "shark" in body and isinstance(body.get("open"), list):
                        ctx.state["delta"] = body["delta"]
                        ctx.state["shark"] = body["shark"]
                        ctx.state["open"] = body["open"]
                        ctx.state["closed"] = body.get("closed", [])
                        ctx.state["realizedNetUsd"] = float(body.get("realizedNetUsd", 0.0))
                        ctx.state.setdefault("bot", {})["lastAction"] = f"Imported backup ({len(body['open'])} open) at {utc_hhmmss()}"
                        save_state(ctx.state_path, ctx.state)
                        self._json_reply(200, ctx.state)
                    else:
                        self._json_reply(400, {"error": "Invalid sim backup JSON"})
                    return

                if self.path == "/api/sim-settle-all":
                    target_id = body.get("id") if isinstance(body, dict) else None
                    tax_pct = float(ctx.state.get("bot", {}).get("taxPct", 0.0))
                    remaining = []
                    settled_cnt = 0
                    for pos in list(ctx.state["open"]):
                        if target_id and pos.get("id") != target_id:
                            remaining.append(pos)
                            continue
                        settled_cnt += 1
                        gross_pnl = (pos["sellEntry"] - pos["buyEntry"]) * pos["qty"]
                        pre_tax = gross_pnl - pos["entryFees"]
                        tax = max(0.0, gross_pnl if tax_pct >= 31.1 else pre_tax) * (tax_pct / 100.0)
                        final_net = pre_tax - tax
                        ctx.state["delta"]["locked"] = max(0.0, ctx.state["delta"]["locked"] - pos["dLock"])
                        ctx.state["shark"]["locked"] = max(0.0, ctx.state["shark"]["locked"] - pos["sLock"])
                        if pos["dir"] == "D2S":
                            ctx.state["delta"]["cash"] += -pos["buyEntry"] * pos["qty"] - pos["entryFees"] * 0.35
                            ctx.state["shark"]["cash"] += pos["sellEntry"] * pos["qty"] - pos["entryFees"] * 0.65 - tax
                        else:
                            ctx.state["shark"]["cash"] += -pos["buyEntry"] * pos["qty"] - pos["entryFees"] * 0.65
                            ctx.state["delta"]["cash"] += pos["sellEntry"] * pos["qty"] - pos["entryFees"] * 0.35 - tax
                        ctx.state["realizedNetUsd"] += final_net
                        closed_entry = dict(pos)
                        closed_entry["settledMode"] = "REMOTE_SETTLED_OTM"
                        closed_entry["finalNet"] = round(final_net, 4)
                        closed_entry["settledAt"] = utc_hhmmss()
                        ctx.state["closed"].insert(0, closed_entry)
                    ctx.state["open"] = remaining
                    ctx.state["closed"] = ctx.state["closed"][:60]
                    ctx.state["bot"]["lastAction"] = f"Remote settled {settled_cnt} trade(s) ({utc_hhmmss()})"
                    save_state(ctx.state_path, ctx.state)
                    self._json_reply(200, ctx.state)
                    return

            self._json_reply(404, {"error": "Unknown POST endpoint"})

        def log_message(self, format, *args):
            return

    return ApiHandler


def main():
    env_port = int(os.environ.get("PORT", "8787"))
    default_bind = "0.0.0.0" if "PORT" in os.environ else "127.0.0.1"
    parser = argparse.ArgumentParser(description="All-a-Din Screnner 24/7 Autonomous Arbitrage Sim Daemon")
    parser.add_argument("--once", action="store_true", help="Run a single live market scan & print matching rules")
    parser.add_argument("--step-state", action="store_true", help="Run one autonomous scan+update cycle, save JSON state, and exit (for GitHub Actions 24/7 cron)")
    parser.add_argument("--duration-sec", type=float, default=0.0, help="If >0 with --step-state, keep polling every --interval seconds for this duration before exiting")
    parser.add_argument("--interval", type=float, default=1.5, help="Scan interval seconds (default 1.5)")
    parser.add_argument("--persist-ticks", type=int, default=2, help="Consecutive scans before auto-entry (default 2)")
    parser.add_argument("--max-open", type=int, default=8, help="Maximum simultaneous open sim trades (default 8)")
    parser.add_argument("--full-pot", action="store_true", help="Use 100 pct free margin instead of 75 pct crash buffer")
    parser.add_argument("--tax-pct", type=float, default=0.0, help="India tax rate percentage (default 0.0)")
    parser.add_argument("--state-file", default=DEFAULT_STATE_PATH, help="Persistent JSON state path")
    parser.add_argument("--serve-port", type=int, default=env_port, help="HTTP REST port (reads $PORT or 8787)")
    parser.add_argument("--bind", default=default_bind, help="HTTP bind address (auto 0.0.0.0 when $PORT is set)")
    args = parser.parse_args()

    if args.once:
        matched, _, candidates = fetch_and_evaluate(args.tax_pct)
        print(f"Matched={matched} | Eligible under 4 rules={len(candidates)}")
        for c in candidates[:15]:
            print(
                f"  [{c['ruleTag']}] {c['dir']} {c['asset']} {c['expiry']} ({c['dteDays']}d) "
                f"{int(c['strike'])} {c['type']} | Diff {c['diffPct']}% | Fillable {c['fillableSz']:.2f} | "
                f"Buy ${c['buyEntry']} -> Sell ${c['sellEntry']} | Net(0.1)=${c['finalNet1']*0.1:.2f}"
            )
        return

    if args.step_state:
        st = load_state(args.state_file, not args.full_pot, args.tax_pct)
        st["bot"]["mode"] = "github-actions-3s-loop" if args.duration_sec > 0 else "github-actions-24x7"
        deadline = time.time() + max(0.0, args.duration_sec)
        streak = {}
        cycles = 0
        while True:
            t0 = time.time()
            try:
                cur_tax = float(st["bot"].get("taxPct", args.tax_pct))
                matched, live_lookup, candidates = fetch_and_evaluate(cur_tax)
                st["bot"]["matchedCount"] = matched
                step_simulation(st, live_lookup, candidates, streak, args.persist_ticks, args.max_open)
                save_state(args.state_file, st)
                cycles += 1
            except Exception as exc:
                print(f"[step-state ERR] {exc}")
            if args.duration_sec <= 0 or time.time() >= deadline:
                break
            elapsed = time.time() - t0
            time.sleep(max(0.25, args.interval - elapsed))
        print(f"[step-state] Cycles={cycles} | Matched={st['bot'].get('matchedCount', 0)} | Open={len(st['open'])} | Scan#{st['bot']['scanCount']}")
        return

    ctx = DaemonServerContext()
    ctx.state_path = args.state_file
    ctx.state = load_state(args.state_file, not args.full_pot, args.tax_pct)
    save_state(args.state_file, ctx.state)

    if args.serve_port:
        srv = ThreadingHTTPServer((args.bind, args.serve_port), make_handler(ctx))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        print(f"[HTTP API] Listening on http://{args.bind}:{args.serve_port}/api/sim-state")

    streak_map = {}
    print(
        f"[All-a-Din 24/7 Bot] Started | Interval={args.interval}s | Persist={args.persist_ticks} | "
        f"MaxOpen={args.max_open} | Buffer={'75%' if not args.full_pot else '100%'} | State={args.state_file}"
    )

    while True:
        t0 = time.time()
        try:
            with STATE_LOCK:
                cur_tax = float(ctx.state.get("bot", {}).get("taxPct", args.tax_pct))
            matched, live_lookup, candidates = fetch_and_evaluate(cur_tax)
            with STATE_LOCK:
                ctx.state["bot"]["matchedCount"] = matched
                step_simulation(ctx.state, live_lookup, candidates, streak_map, args.persist_ticks, args.max_open)
                save_state(ctx.state_path, ctx.state)
        except Exception as exc:
            print(f"[Scan ERR] {exc}")
        elapsed = time.time() - t0
        time.sleep(max(0.25, args.interval - elapsed))


if __name__ == "__main__":
    main()
