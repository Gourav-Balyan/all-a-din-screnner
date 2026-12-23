# $0 24/7 Autonomous Deployment Guide — All-a-Din Screnner (`Nullhive.online`)

**Zero Azure Credits Used:** Save your `$100` Azure Student credits for other projects. Below are the verified `$0` alternatives for running your autonomous bot 24/7 + serving the frontend on `Nullhive.online`.

---

## Frontend UI (`https://nullhive.online`) — GitHub Pages ($0 Forever)
- Deployed automatically via `.github/workflows/deploy-pages.yml` on every push to `main`.
- `public/CNAME` binds `nullhive.online`.

```bash
cd "/home/gb/Documents/PROJECTS/Arbitrage Screener/nullhive-pro"
git init && git branch -M main && git add .
git commit -m "feat: All-a-Din Screnner + 24/7 zero-Azure autonomous sim"
gh repo create all-a-din-screnner --public --source=. --remote=origin --push
```
Then set **Repo -> Settings -> Pages -> Source: GitHub Actions** and point `@` A records at GitHub Pages (`185.199.108.153` .. `185.199.111.153`).

---

## 24/7 Autonomous Bot Options (No Azure Credits Used)

### Option A (Best Student Pack 1.5s Speed): **Heroku Student Pack (`$13/mo × 24 mo = $312` FREE Credit)**
Separate from Azure! Your GitHub Student Pack includes **`$13/month` for 24 months** on Heroku. A **Basic Dyno (`$7/mo`) never sleeps** and leaves `$6/mo` spare credit — covering 2 full years of **1.5-second continuous `sim_daemon.py` scanning** (`Procfile` & `requirements.txt` are already included):
1. Claim **Heroku** from [GitHub Education Pack](https://education.github.com/pack).
2. Deploy `nullhive-pro/` to Heroku (`heroku git:remote` + `git push heroku main`) and enable a `Basic` web dyno (`$7/mo`, covered 100% by `$13/mo` Student credit).
3. Paste your Heroku HTTPS URL (`https://alladin-bot.herokuapp.com` or custom CNAME `https://api.nullhive.online`) in **Sim Desk -> 24/7 Cloud Bot**.

---

### Option B (Best `$0` Forever Real VPS): **Oracle Cloud Always Free**
Uses **zero Student Pack credits** and **never expires** (up to 4 ARM Ampere cores / 24GB RAM or 2 AMD micro VMs):
1. Launch an Always Free **Ubuntu** VM on Oracle Cloud.
2. Copy files to `/opt/nullhive-pro` and enable `server/nullhive-sim.service` (`systemd`) for permanent **1.5s** scanning.
3. Route `https://api.nullhive.online` -> `http://127.0.0.1:8787` with free Cloudflare Tunnel (`cloudflared`) — zero open VM ports.

---

### Option C (Zero Card, Zero VM, `$0` Forever): **Cloudflare Workers Cron + KV**
Already pre-built in `server/cloudflare-worker/`:
- Runs directly on Cloudflare's free edge tier (`worker.js` + `wrangler.toml`) every **1 minute** (`* * * * *`), writing KV only on trade open/settle/reset or 5-min heartbeat (staying safely inside the `1,000 KV writes/day` free limit).
- Deploy in 2 commands (`npx wrangler kv namespace create SIM_KV`, paste ID into `wrangler.toml`, `npx wrangler deploy`) and point custom route `api.nullhive.online/*` to your Worker.
- Best when you want **zero VMs and zero credit card**; note it scans at **1-minute** cron intervals instead of **1.5-second** ticks (for 1.5s ticks, use Option A or Option B).

---

### Option D (Instant Local / Old Phone `$0` Home Runner)
Run locally anytime on Linux / macOS / Android Termux:
```bash
python3 "/home/gb/Documents/PROJECTS/Arbitrage Screener/nullhive-pro/server/sim_daemon.py" --interval 1.5 --serve-port 8787
```
