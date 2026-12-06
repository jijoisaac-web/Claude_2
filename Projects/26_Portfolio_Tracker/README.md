# Portfolio Insights

A private dashboard on Cloudflare Workers that reads the **Finance** Google Sheet and shows:

- **Net worth**: current total, 1D/1W/1M/YTD/1Y change, all-time high, max drawdown and a trend chart (`History_Log_2`)
- **Asset allocation**: share by asset class and 30-day change per class
- **Equity**: P/L per stock, concentration, market-cap split (`Equity`). US-listed stocks (e.g. `NYSE:DELL`) are included, converted to INR at today's USD rate
- **Transactions & real returns** (optional): upload your MFCentral / CAMS / KFintech "CAS detailed report" (.xlsx) with the **Upload CAS** button in that section. The file is read in the browser (no library, no CDN) and only the two tables are sent: the name/PAN/contact block and folio numbers never leave the browser, and the Worker trims again before saving to a private KV namespace (`CAS` binding). Remove it any time with **Remove uploaded statement**. Alternatively import the file into the Finance sheet with *File → Import → Upload → Insert new sheet(s)* (tabs `Portfolio Details` and `Transaction Details`); an upload takes precedence. The dashboard then shows the exact XIRR per fund and overall, what an FD with the same deposits on the same dates would be worth, money invested each month, closed funds, and every transaction. It also flags where the MutualFund tab's units differ from the statement. Units held before the statement's From Date count as invested that day at its NAV; download the CAS from your first investment to avoid that. Fund verdicts use this XIRR when available. Only scheme names, dates, units, NAVs and amounts are used, and the debug route never shows these tabs. Upload a new statement monthly; it replaces the previous one.
- **Stock research**: for every stock held, headlines from the last 14 days (Bing News, with Yahoo Finance as a fallback, filtered to the company) and the last four reported quarters (Yahoo Finance) with a rule-based view: Strengthening, Steady, Mixed or Weakening, with the reasons. Loaded separately from `/api/stocks`, cached 30 minutes
- **Mutual funds**: a card per fund with its verdict against an FD hurdle (`MF_HURDLE_RATE`, default 7%), CAGR and post-tax CAGR, average cost vs NAV, LT/ST status and tax, overlap with funds in the same category, and what an FD would have earned. Also shows CAGR by fund, category split and fund-house split (`MutualFund` tab, INR block)
- **PRS & EPF (Malaysia)**: each PRS and EPF holding by holder in MYR and INR, using the rate the sheet uses (`MutualFund` tab, PRS and EPF blocks)
- **Mutual fund analysis** (inside Mutual funds; live, not in the sheet): *Costs and fund facts*: direct-plan expense ratio, what you pay in fees a year, fund size, riskometer, benchmark, managers and fund age (TigZig's open AMFI-based API). *Performance vs index and risk*: each fund matched to its AMFI scheme and valued at the live NAV, with 1/3/5-year returns, worst fall, distance from its 1-year high, and a comparison with an index fund of its category on the same money and dates. *What your funds own*: the latest monthly portfolios (AMC disclosures compiled by TigZig for 24 large equity funds), downloaded by the browser as one file so nothing about your funds is sent; shows overlap between each pair of funds, companies held by several funds, top 10 holdings per fund, and your total exposure to each company through funds plus direct stocks and RSUs. NAVs come from mfapi.in, with TigZig as a fallback when mfapi is down or rate-limited; fund-to-scheme matches are remembered in the CAS KV namespace.
- **Live MYR→INR rate** for PRS & EPF, next to the rate the sheet uses
- **FI planner**: when your investments could cover your expenses, in today's rupees. Starts from your net worth and BankDataINR averages; every input is editable and saved in the browser
- **Spending**: monthly income, spend, net and savings rate, spend by category, and a searchable transaction list (`BankDataINR`)
- **Insights**: rule-based messages such as concentration warnings, spending spikes, LTCG timing and funds trailing their index, also scrolled across the top of the page. No data is sent to any AI service.

Live data comes from free public sources with no keys: NAVs from [mfapi.in](https://www.mfapi.in/) (AMFI data), FX from [Frankfurter](https://frankfurter.dev/) (ECB data), quarterly results from Yahoo Finance and headlines from Bing News and Yahoo Finance (Google News blocks requests from Cloudflare). Only fund names, tickers and company names are sent to them, never quantities or amounts. Yahoo's free feed doesn't cover every Indian company (for example it has no recent HDFC Bank results); those stocks show news and an "Out of date" note instead of a view. Successful responses are cached (NAVs for 6 hours); failed ones are retried once and never cached, and a partial result is kept for only a minute so the next load tries again. If a source is down the rest of the dashboard still loads.

Mutual-fund verdicts use a return estimated from your average cost: the date when the fund's NAV equalled your average cost (nearest the middle of the holding period) stands in for when the money went in. The sheet's CAGR assumes everything was invested on the first-buy date, which understates funds you topped up later. It is an estimate, not an XIRR; a transaction history (CAS) would make it exact.

```
Browser ──► Cloudflare Access (only your email) ──► Worker
                                                    ├─ /           static UI (public/)
                                                    └─ /api/*      verifies Access JWT
                                                                   → Google Sheets API (service account, read-only)
                                                                   → parse + compute insights (cached 5 min)
```

Columns are found **by header name**, not by column letter. Adding or reordering columns in the sheet is fine; renaming a header or a tab may need a tweak in `src/parse.js` or `RANGES` in `src/worker.js`.

## 1. Run locally with sample data

```powershell
npm install
copy .dev.vars.example .dev.vars
npx wrangler dev
```

Open http://127.0.0.1:8787. It uses synthetic data (`MOCK_DATA=true`), so no credentials are needed. Run the tests with `npm test`.

## 2. Connect your Google Sheet (service account)

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create (or pick) a project.
2. **APIs & Services → Library**: enable the **Google Sheets API**.
3. **IAM & Admin → Service Accounts → Create service account**, e.g. `portfolio-reader`. It needs no roles.
4. Open the account, go to **Keys → Add key → JSON**, and download the key file.
5. In the Finance sheet, click **Share**, add the service account's email (`…@….iam.gserviceaccount.com`) as **Viewer**, and untick "Notify".

Test with your real data locally:
- In `.dev.vars`, set `MOCK_DATA=false`.
- Add `GOOGLE_SERVICE_ACCOUNT_JSON=` followed by the key file's JSON on one line.
- Restart `wrangler dev`.
- If a section is empty, open http://127.0.0.1:8787/api/debug/headers to see the first rows of each tab the Worker read.

## 3. Deploy to Cloudflare

```powershell
npx wrangler login
Get-Content .\path\to\key.json -Raw | npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON
npx wrangler deploy
```

Then delete the downloaded key file, or move it somewhere safe. The site is now at `https://portfolio-tracker.<your-subdomain>.workers.dev`. Until step 4 is done, `/api/*` returns **401**: the Worker fails closed.

## 4. Lock it down with Cloudflare Access (free for up to 50 users)

1. Cloudflare dashboard → **Workers & Pages → portfolio-tracker → Settings → Domains & Routes**. Next to the `workers.dev` route, enable **Cloudflare Access**. This creates an Access application. Alternatively, add a custom domain and create a *Self-hosted* application for it under **Zero Trust → Access → Applications**.
2. Edit that application's policy: **Allow**, *Include → Emails →* your email address.
3. From the application's overview, copy the **Application Audience (AUD) Tag**. Your **team domain** is shown under **Zero Trust → Settings → Custom Pages** (`<team>.cloudflareaccess.com`).
4. Store them as Worker secrets, which keeps your email out of the repo. Each command prompts for the value:
   ```powershell
   npx wrangler secret put ACCESS_TEAM_DOMAIN   # <team>.cloudflareaccess.com
   npx wrangler secret put ACCESS_AUD           # the AUD tag
   npx wrangler secret put ALLOWED_EMAILS       # you@example.com (comma-separated for more)
   ```
   Secrets take effect immediately; no redeploy is needed.

The Worker checks the Access JWT signature, audience, issuer, expiry and email on every API call. The `DEV_BYPASS_AUTH` flag only works on `localhost`/`127.0.0.1`.

## Configuration

| Setting | Where | Purpose |
|---|---|---|
| `SHEET_ID` | `wrangler.toml` | The spreadsheet to read |
| `CACHE_SECONDS` | `wrangler.toml` | How long computed insights are cached (the **Refresh** button bypasses it) |
| `MF_HURDLE_RATE` | `wrangler.toml` | Annual return a fund must beat to count as good (default 0.07) |
| `MARKET_DATA` | `wrangler.toml` (optional) | Set to `"false"` to turn off the live NAV / FX lookups |
| `DEFAULT_EXCLUDED_CATEGORIES` | `wrangler.toml` | Categories not counted as "spend" by default. You can also toggle them in the UI, and the choice is saved per browser |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | secret | Service-account key |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAILS` | secrets | Cloudflare Access verification |

## Files

- `src/worker.js`: routing, auth gate, cache, which tabs are read
- `src/google.js`: service-account JWT → OAuth token → Sheets `values:batchGet`
- `src/access.js`: Cloudflare Access JWT verification
- `src/parse.js`: one parser per tab (header-based)
- `src/insights.js`: calculations and rule-based messages
- `src/market.js`: live NAVs, scheme matching, index comparison, FX
- `src/stocks.js`: per-stock news and quarterly results with the rule-based view
- `public/`: UI (no framework, no CDN; charts are hand-rolled SVG)
- `fixtures/sample.js`: synthetic data for local dev
