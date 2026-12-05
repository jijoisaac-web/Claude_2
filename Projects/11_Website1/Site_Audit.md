# nrifinancehub.com — Full Site Audit (5 Dec 2026)

Scope: all 94 HTML files in the repo, every URL checked live, key pages rendered in a real browser.

## Scorecard

| Group | Pages | Live status | Renders in browser | Verdict |
|---|---|---|---|---|
| Homepage | 1 | 200 | Yes (2 bugs) | Fix bugs |
| Long-form guides (UK/UAE/SG/AU/CA, NRE-NRO, RNOR, FCNR, PoA, PAN, Will, ITR, TDS refund, etc.) | 23 | 200 | Yes, 500–1,500 words each | **Best asset — keep & promote** |
| SEO landing pages (cheapest-flights-dubai-india, send-money-uae-india, dtaa-india-uae-tax-calculator, nre-nro-account-comparison-2026, nri-return-corpus-calculator) | 5 | 200 | Yes (~290 words, injected by JS) | Keep, expand content |
| Calculator clones (`nri-*-calculator`, `nri-remittance-rates`, `nre-nro-fd-rates`, `dtaa-tax-calculator`…) | 15 | 200 | Yes, but show the **homepage hero** above the tool | Keep, give each its own H1/intro |
| Topic clones (banking, currency, insurance, pension, property, tax, tools, visa, will) | 10 | 200 | **Open on the Live Rates tab** — not the topic in the title | Redirect or rebuild |
| JS stub pages (budget, credit-cards, deals, dtaa, education, epf, flights, rate-timer, realestate, remittance, return, tax-residency, + 15 more) | 27 | 200 | **BLANK — 0 words** (site.js crashes: `Cannot read properties of null`) | **301-redirect now** |
| Rate cards (usd/aud/cad/myr/nzd/sgd/uae) | 7 | 200 | Yes (~230 words) | Add description + canonical |
| Rate-card posters (`*-poster`) | 6 | 200 | Social image templates | `noindex` |
| Internal tool `x-post-manager` | 1 | 200 (public) | Yes | Block from public |

## Critical issues

1. **27 pages are blank.** Each is a ~450–950 byte shell that sets `window._defaultTab` and loads `site.js`, but `site.js` expects the full homepage markup, throws, and renders nothing. Google sees empty pages; visitors who land there bounce. Several have canonicals (budget, credit-cards, deals, dtaa, education, epf, flights, pan-aadhaar, rate-timer, realestate, remittance, return, tax-residency), so they are actively asking to be indexed.
   *Fix:* Cloudflare `_redirects` with 301s to the working equivalent (e.g. `/budget → /nri-monthly-budget-tracker`, `/epf → /nri-epf-withdrawal-calculator`, `/return-planner → /nri-return-to-india-planner`).

2. **Homepage converter shows the wrong currency.** With UAE selected, it reads "You send 1000 AED → ₹22,194", but the provider list and rate are MYR (1 MYR = ₹22.22). The AED figure should be roughly ₹24,000. Location auto-detect (MYR) and the country picker (AED) are out of sync. This undermines trust on a finance site.

3. **Historical-rate API is broken.** Every call to `api.frankfurter.app` is blocked by CORS (16 console errors per page load). Any chart or "vs last month" figure that uses it fails silently. Frankfurter's current endpoint is `api.frankfurter.dev`; switch to it or proxy the call.

4. **Topic pages show the wrong content.** `/banking`, `/tax`, `/insurance`, `/pension`, `/property`, `/visa`, `/will`, `/tools`, `/currency` are 260 KB copies of an old homepage (v11.2, July). They open on the Live Rates tab and show the homepage H1, while the title promises e.g. "NRI Banking Guide". Google sees title/content mismatch plus 10 near-identical pages.
   *Fix:* 301 each to the matching guide (`/banking → /nre-nro`, `/tax → /tax-saving`, `/will → /nri-will-estate-planning`, `/property → /home-buying`, `/insurance → /nri-insurance`, `/pension → /retirement`), or delete.

## Important issues

5. **Duplicate content across 15 calculator pages.** They are byte-identical apart from `<head>` and the default tab, and all show "India's Smartest NRI Finance Hub" as their only visible H1. Each needs its own H1 and a 150–300 word intro (what it calculates, example, FAQ) above the tool.
6. **Stale copies of the site.** Pages embed different snapshots of the site (versions 10.5, 11.2, 11.9, 13.5, 14.6). Fixes on the homepage don't reach the clones.
7. **www and non-www both serve the site** with no redirect; Google has indexed a mix. Add a Cloudflare redirect rule: `www.nrifinancehub.com/*` → `https://nrifinancehub.com/$1` (301).
8. **25 pages have no meta description or canonical** (stubs, rate cards, posters).
9. **`x-post-manager` is public.** An internal social-posting tool is reachable by anyone. Delete it from the deploy, or block it with Cloudflare Access / `_headers` `X-Robots-Tag: noindex`.
10. **Rate-card images have no alt text** (2 per page × 7 pages).

## What's working

- All 94 URLs return 200 to real browsers and the Google, Bing, Facebook, X and LinkedIn crawlers; http redirects to https.
- 23 long-form guides are solid, unique, 500–1,500 words, with proper H1s, and most are indexed.
- 26 pages have JSON-LD structured data.
- **Cloudflare Web Analytics is active** (RUM beacon fires on page load), so traffic data exists in the Cloudflare dashboard → Analytics & Logs → Web Analytics.
- The sitemap now lists 39 working, non-redirecting URLs (fixed today).

## Recommended order

1. `_redirects` file: 301 the 27 blank stubs and 10 topic clones to working pages (biggest win, ~1 hour).
2. Fix the homepage currency mismatch and the Frankfurter API endpoint.
3. Add a www → non-www redirect rule in Cloudflare.
4. `noindex` the posters; remove `x-post-manager` from the public site.
5. Give each calculator page a unique H1 + intro paragraph.
6. Then resubmit the sitemap and request indexing in Search Console.
