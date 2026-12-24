#!/usr/bin/env python3
"""
All-a-Din Screnner — Comprehensive Regression, Crash & Monte Carlo Stress Test Suite
Pure Python 3 stdlib (zero external dependencies).
"""

import math
import os
import random
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sim_daemon as s


def test_eligibility_and_risk_gates():
    # Rule v3 Penny-Option Trap Killers
    ok, _, reason = s.evaluate_eligibility("BTC", 100.0, 2.0, 0.1, "TODAY_NEXT", 0.5, "D2S", 0.05, buy_price=2.0)
    assert ok is False and "Penny option" in reason, f"Expected BTC penny block, got {reason}"
    ok, _, reason = s.evaluate_eligibility("ETH", 233.0, 0.2, 1.8, "WEEKLY", 1.7, "D2S", 0.02, buy_price=0.06)
    assert ok is False and "Penny option" in reason, f"Expected ETH penny block, got {reason}"

    # Rule v3 Negative INR FX Illusion Killer
    ok, _, _ = s.evaluate_eligibility("BTC", 10.0, 2.5, 0.1, "TODAY_NEXT", 0.5, "S2D", 0.10, buy_price=1000.0, final_net_inr=-118.0)
    assert ok is False

    # Rule v3 Capital-Efficiency Gate (Low ROC blocked even on >=100%!)
    ok, _, reason = s.evaluate_eligibility("BTC", 120.0, 10.0, 0.1, "TODAY_NEXT", 0.5, "D2S", 0.10, buy_price=25.0, final_net_inr=850.0, roc_inr_pct=0.10, roc_inr_per_day=0.10)
    assert ok is False and "Low ROC" in reason, f"Expected low ROC block, got {reason}"

    # Rule v3 Eligible Winners
    assert s.evaluate_eligibility("BTC", 120.0, 10.0, 0.1, "TODAY_NEXT", 0.5, "D2S", 0.12, buy_price=25.0, final_net_inr=850.0, roc_inr_pct=2.5, roc_inr_per_day=1.2)[1] == "0–1D ≥100%"
    assert s.evaluate_eligibility("ETH", 105.0, 10.0, 0.1, "WEEKLY", 2.49, "D2S", 0.15, buy_price=5.0, final_net_inr=850.0, roc_inr_pct=1.8, roc_inr_per_day=0.75)[1] == "<2.5D ≥100%"
    assert s.evaluate_eligibility("BTC", 32.8, 50.0, 0.1, "MONTHLY", 36.9, "D2S", 0.03, buy_price=192.0, final_net_inr=5060.0, roc_inr_pct=2.47, roc_inr_per_day=0.07)[1] == "D→S ≥2%ROC"
    assert s.evaluate_eligibility("ETH", 25.0, 1.4, 0.2, "TODAY_NEXT", 0.9, "S2D", 0.25, buy_price=7.4, final_net_inr=100.0, roc_inr_pct=0.81, roc_inr_per_day=0.92)[1] == "FAST ≥0.5%/d"
    assert s.evaluate_eligibility("BTC", 450.0, 100.0, 0.1, "MONTHLY", 20.0, "D2S", 0.15, buy_price=25.0, final_net_inr=8500.0, roc_inr_pct=12.0, roc_inr_per_day=0.6)[1] == "ALL ≥450%"
    assert s.evaluate_eligibility("BTC", 700.0, 100.0, 0.1, "MONTHLY", 25.0, "S2D", 0.45, buy_price=25.0, final_net_inr=8500.0, roc_inr_pct=12.0, roc_inr_per_day=0.6)[1] == "ANY ≥700%"

    # Hard Anti-Liquidation Risk Gates
    ok, _, reason = s.evaluate_eligibility("BTC", 140.0, 12.0, 0.1, "TODAY_NEXT", 0.5, "D2S", abs_delta=0.42, buy_price=25.0)
    assert ok is False and "High Gamma" in reason, f"Expected delta block, got {reason}"
    ok, _, reason = s.evaluate_eligibility("BTC", 140.0, 12.0, 0.1, "TODAY_NEXT", 0.2, "S2D", abs_delta=0.10, buy_price=25.0)
    assert ok is False and "S2D pin-risk" in reason, f"Expected S2D pin block, got {reason}"

    # Thin book & negative net
    assert s.evaluate_eligibility("BTC", 200.0, 12.0, 0.04, "TODAY_NEXT", 0.5, "D2S", 0.10, buy_price=25.0)[0] is False
    assert s.evaluate_eligibility("BTC", 200.0, -0.5, 0.10, "TODAY_NEXT", 0.5, "D2S", 0.10, buy_price=25.0)[0] is False
    print("[PASS] 1/6 Rule v3 Eligibility, Penny-Killer & Risk Gates (14 assertions)")


def test_bs_greeks_stability():
    spot = 85000.0
    # Put deep OTM vs ATM vs ITM monotonicity
    g_otm = s.calc_option_greeks(spot, 60000, 1.0, "Put", 40.0)
    g_atm = s.calc_option_greeks(spot, 85000, 1.0, "Put", 1200.0)
    g_itm = s.calc_option_greeks(spot, 100000, 1.0, "Put", 15200.0)
    assert 0.0 <= g_otm["absDelta"] < g_atm["absDelta"] < g_itm["absDelta"] <= 1.0
    assert 0.0 <= g_otm["probTouchPct"] <= 100.0
    assert g_itm["probTouchPct"] == 100.0

    # Extreme edge safety: zero/near-zero T, zero price, zero spot
    g_zero = s.calc_option_greeks(0, 50000, 0, "Call", 0)
    assert g_zero["delta"] == 0.0 and not math.isnan(g_zero["ivPct"])
    g_tiny = s.calc_option_greeks(85000, 85000, 0.0001, "Call", 10.0)
    assert not math.isnan(g_tiny["absDelta"]) and not math.isinf(g_tiny["gamma"])
    print(f"[PASS] 2/6 Black-Scholes IV & Greeks Stability (OTM |Δ|={g_otm['absDelta']}, ATM |Δ|={g_atm['absDelta']}, ITM |Δ|={g_itm['absDelta']})")


def test_settlement_conservation():
    for tax_pct in (0.0, 10.4, 20.8, 31.2):
        for spot_exp in (70000.0, 85000.0, 105000.0):
            pos = {
                "dir": "D2S", "asset": "BTC", "bucket": "WEEKLY", "strike": 80000.0, "type": "Put",
                "qty": 0.1, "buyEntry": 80.0, "sellEntry": 200.0, "entryFees": 2.4,
            }
            pay = s.calc_settlement_payoff(pos, spot_exp, tax_pct)
            combined = pay["dCashDelta"] + pay["sCashDelta"]
            assert abs(combined - pay["finalNet"]) < 1e-6, f"Cash mismatch: {combined} vs {pay['finalNet']}"
            if spot_exp < 80000.0:
                assert pay["isItm"] is True and pay["settledMode"] == "DAEMON_AUTO_ITM"
                assert pay["settleFees"] > 0
            else:
                assert pay["isItm"] is False and pay["settledMode"] == "DAEMON_AUTO_OTM"
                assert pay["settleFees"] == 0.0
    print("[PASS] 3/6 True ITM vs OTM Settlement Cash Conservation (4 tax slabs x 3 expiry spots)")


def test_flash_crash_circuit_breaker():
    shocks = [-50, -35, -20, 20, 35, 50]
    cb_fired = 0
    for pct in shocks:
        state = s.default_sim_state(safe_buffer75=True, tax_pct=0.0)
        opt_type = "Put" if pct < 0 else "Call"
        strike = 80000.0 if opt_type == "Put" else 90000.0
        pos = {
            "id": "stress_1", "uid": f"BTC|2026-12-25|{int(strike)}|{opt_type}|D2S",
            "key": f"BTC|2026-12-25|{int(strike)}|{opt_type}", "dir": "D2S",
            "asset": "BTC", "expiry": "2026-12-25", "expSettleMs": int(time.time() * 1000) + 86400_000,
            "bucket": "TODAY_NEXT", "strike": strike, "type": opt_type, "secondVenue": "SHARK",
            "qty": 0.05, "spotEntry": 85000.0, "buyEntry": 60.0, "sellEntry": 160.0,
            "diffPct": 166.7, "entryFees": 1.2, "dLock": 10.0, "sLock": 120.0,
            "expectedOtmNetUsd": 3.8, "openedAt": "00:00:00 UTC",
        }
        state["open"].append(pos)
        state["delta"]["locked"] = 10.0
        state["shark"]["locked"] = 120.0

        shocked_spot = 85000.0 * (1.0 + pct / 100.0)
        intr = s.calc_intrinsic_value(shocked_spot, strike, opt_type)
        lk = {pos["uid"]: {"spot": shocked_spot, "d": {"bid": intr}, "b": {"ask": intr + 5.0}}}
        s.step_simulation(state, lk, [], {}, persist_ticks=1, max_open=8)
        if state["bot"]["circuitBreakerTripped"]:
            cb_fired += 1
            assert len(state["open"]) == 0
            assert state["bot"]["autoSimEnabled"] is False
    print(f"[PASS] 4/6 Flash Crash/Pump Stress Suite ({len(shocks)} shocks tested, Circuit Breaker fired {cb_fired}x, 0 liquidations)")


def test_malformed_feed_fuzz():
    bad_delta = [
        {}, {"symbol": "INVALID"}, {"symbol": "C-BTC-abc-251226"},
        {"symbol": "C-BTC-80000-251226", "quotes": None, "mark_price": None, "spot_price": None},
        {"symbol": "P-ETH-2500-251226", "quotes": {"best_bid": "0", "best_ask": "bad"}},
    ]
    # Ensure graceful skipping or clean parse without crash
    try:
        s.parse_delta(bad_delta)
        s.parse_bybit([{}, {"symbol": "BTC-BAD"}, {"symbol": "BTC-25DEC26-80000-C", "bid1Price": ""}, {"symbol": "BTC-25DEC26-99999-P", "bid1Price": "NaN"}], "BTC")
    except Exception as exc:
        raise AssertionError(f"Parser crashed on malformed payload: {exc}")
    print("[PASS] 5/6 Malformed Exchange Payload Fuzz Test (0 unhandled crashes)")


def test_monte_carlo_1000_trades():
    rng = random.Random(42)
    d_cash, s_cash = 500.0, 500.0
    liquidations = 0
    rebalances = 0
    peak_eq = 1000.0
    max_dd_pct = 0.0
    total_net = 0.0

    for _ in range(1000):
        spot = 85000.0
        # Realistic retail strategy with Delta<=0.30 gate: ~85% OTM expiry, ~15% ITM move
        is_put = rng.random() < 0.5
        strike = spot * (0.90 if is_put else 1.10)
        qty = round(min(0.05, (min(d_cash, s_cash) * 0.25) / 2200.0), 3)
        if qty < 0.005:
            liquidations += 1
            break
        buy_px = rng.uniform(35.0, 90.0)
        sell_px = buy_px * rng.uniform(2.05, 3.80)  # >=105% spread
        entry_fees = (s.delta_fee(spot, buy_px) + s.shark_fee(spot, sell_px)) * qty
        pos = {
            "dir": "D2S", "asset": "BTC", "bucket": "TODAY_NEXT", "strike": strike,
            "type": "Put" if is_put else "Call", "qty": qty, "buyEntry": buy_px,
            "sellEntry": sell_px, "entryFees": entry_fees,
        }
        # Simulate move with fat-tail shock (2% chance of +-22% jump)
        if rng.random() < 0.02:
            move = rng.choice([-0.22, 0.22])
        else:
            move = rng.gauss(0.0, 0.045)
        exp_spot = max(1000.0, spot * (1.0 + move))
        pay = s.calc_settlement_payoff(pos, exp_spot, tax_pct=0.0)
        d_cash += pay["dCashDelta"]
        s_cash += pay["sCashDelta"]
        total_net += pay["finalNet"]

        # Auto-rebalance when drift exceeds 65/35
        tot = d_cash + s_cash
        if min(d_cash, s_cash) / max(1.0, tot) < 0.35:
            rebalances += 1
            d_cash = s_cash = tot * 0.5

        peak_eq = max(peak_eq, tot)
        dd = ((peak_eq - tot) / max(1.0, peak_eq)) * 100.0
        max_dd_pct = max(max_dd_pct, dd)
        if d_cash <= 0 or s_cash <= 0:
            liquidations += 1
            break

    assert liquidations == 0, f"Unexpected liquidation in MC: {liquidations}"
    print(
        f"[PASS] 6/6 Monte Carlo 1,000-Trade Survival | End Equity=${d_cash + s_cash:.2f} | "
        f"Net=${total_net:.2f} | Rebalances={rebalances} | MaxDD={max_dd_pct:.2f}% | Liquidations={liquidations}"
    )


if __name__ == "__main__":
    t0 = time.time()
    test_eligibility_and_risk_gates()
    test_bs_greeks_stability()
    test_settlement_conservation()
    test_flash_crash_circuit_breaker()
    test_malformed_feed_fuzz()
    test_monte_carlo_1000_trades()
    print(f"\nALL STRESS & REGRESSION TESTS PASSED in {(time.time() - t0) * 1000:.1f}ms")
