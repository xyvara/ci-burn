![JavaScript](https://img.shields.io/badge/JavaScript-ES_Modules-yellow) ![Tests](https://img.shields.io/badge/tests-12%2F12_passing-brightgreen) ![Dependencies](https://img.shields.io/badge/dependencies-0-blue) ![License](https://img.shields.io/badge/license-MIT-green)

# CI BURN

### Paste a GitHub Actions workflow. See what it burns every month — and the fixes that cut the bill.

*One wasteful sample workflow in this repo — a 3-OS × 4-version matrix, hourly cron, no concurrency, no cache — prices out at an estimated **$1,497.60/month** at 20 runs/day. CI Burn finds every pattern behind that number in seconds, in your browser, without your workflow ever leaving the tab.*

## The Problem We're Solving

GitHub Actions bills private-repo minutes by the runner's operating system, and the multipliers are brutal:

| Runner | Per minute | vs Linux |
|---|---|---|
| Linux 2-core (`ubuntu-latest`) | $0.006 | 1× |
| Windows 2-core (`windows-latest`) | $0.010 | 1.7× |
| macOS (`macos-latest`) | $0.062 | **10.3×** |
| Linux 1-core (`ubuntu-slim`) | $0.002 | 0.3× |

*Rates: [GitHub Docs — Actions runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing), checked 28 Dec 2026. Included compute: Free $12/month, Pro/Team $18, Enterprise $300. Public repos and self-hosted runners are free.*

The bill rarely comes from one big mistake. It comes from small YAML defaults nobody re-reads:

- A `matrix: os × node` that silently multiplies every run into 12 billed jobs — each rounded **up** to a whole minute.
- `on: [push, pull_request]` with no concurrency group, so the same commit runs twice and superseded runs bill to completion.
- No `paths-ignore`, so a README typo-fix runs the full test matrix.
- `setup-node` with no `cache:`, re-downloading every package on every run.
- No `timeout-minutes`, so one hung job can bill the default **360 minutes**.
- An hourly cron that fires ~720 times a month whether anything changed or not.

GitHub shows you the total after the month ends. Nothing reads your YAML *before* and says "this line is the expensive one." That is the gap CI Burn fills. (Checked 28 Dec 2026: GitHub search for `github actions minutes cost calculator` and `ci cost analyzer workflow yaml` returns **0 repositories**; `github actions cost optimizer workflow` returns 10, top result 0 stars.)

## Why YAML-First, Not Billing-API-First

> The workflow file already knows what it will cost. You just have to read it like a bill.

Billing dashboards need tokens, org access, and a month of history — and they report the past. CI Burn reads the source of the cost (triggers, matrix, runners, cron) and prices the *next* month before you spend it. No token, no signup, no upload: the audit runs entirely client-side, which also means it is safe to paste workflows from private repos.

## Demo / Live Link

**https://ci-burn.vercel.app**

The demo shows:

- A wasteful sample pre-loaded: grade **F**, 9 findings, estimated burn vs after-fixes cost.
- A lean sample (concurrency + paths-ignore + cache + timeout) scoring grade **A**.
- Sliders for runs/day and average job minutes — the estimate updates live.
- Paste or upload your own `.yml`, copy the paste-ready fix snippet, download a Markdown report.

## System Architecture

```mermaid
graph LR
    A[Workflow YAML<br/>paste / upload / sample] --> B[Trigger parser<br/>on · cron]
    A --> C[Job parser<br/>runs-on · matrix · steps]
    B --> D[Rule engine<br/>9 waste patterns]
    C --> D
    C --> E[Cost model<br/>rate × instances × runs]
    D --> F[Grade A–F + findings]
    E --> G[Monthly burn + saving estimate]
    D --> H[Fix snippet generator]
    F --> I[Browser UI / CLI report]
    G --> I
    H --> I
    style A fill:#3a2517,color:#f5ece4
    style D fill:#7c2d12,color:#fff
    style E fill:#7c2d12,color:#fff
    style I fill:#14532d,color:#fff
```

## Data Flow: What Happens to a Single Workflow

```mermaid
sequenceDiagram
    participant U as You
    participant UI as Browser tab
    participant Core as src/core.js
    U->>UI: Paste workflow YAML
    UI->>Core: auditWorkflow(yaml, runs/day, min/job)
    Core->>Core: Parse triggers + cron frequency
    Core->>Core: Parse jobs, matrix instances, runner rates
    Core->>Core: Run 9 waste rules, score grade
    Core->>Core: Price month, apply fix factors
    Core-->>UI: Findings + burn + saving + fix snippet
    UI-->>U: Grade, findings, copy-ready fixes
    Note over U,UI: Nothing is uploaded. Ever.
```

## Pipeline / How It Works Deep Dive

### `src/core.js` — the whole engine, zero dependencies

| Operation | What It Does | Key Output |
|---|---|---|
| `parseTriggers` | Reads inline `on: [...]` and block triggers; extracts cron expressions | Trigger list + crons |
| `cronRunsPerMonth` | Estimates firings per 30-day month from a 5-field cron | e.g. hourly → 720 |
| `parseJobs` | Splits `jobs:`, reads `runs-on`, matrix dimensions (inline + list style), timeout, setup actions, cache, artifacts | Per-job instances + $/min |
| `runnerRate` | Maps runner labels to GitHub's published per-minute rates | linux/windows/macos/slim/arm/self-hosted |
| `auditWorkflow` | Runs the rule table below, scores, prices the month | Grade, findings, burn, saving |
| `fixSnippet` | Emits only the fixes your workflow actually needs | Copy-paste YAML |
| `reportMarkdown` | Renders the full audit as Markdown | Downloadable report |

### The 9 waste rules

| Rule | Severity | Saving factor in estimate |
|---|---|---|
| macOS runner (10.3× Linux minute) | High | — (your call) |
| Matrix ≥ 6 instances per run | High | — (your call) |
| push + pull_request double-run, no concurrency | High | ×0.82 |
| Cron ≥ 700 firings/month | High | — (your call) |
| Windows runner (1.7×) | Medium | — |
| No `timeout-minutes` (360-min default risk) | Medium | — |
| Setup action with no dependency cache | Medium | ×0.90 |
| No `paths-ignore` on push | Medium | ×0.94 |
| Full-history checkout / artifact with no retention / frequent cron / small matrix | Low | — |

Saving factors are deliberately conservative and only applied to the three fixes that are mechanical (concurrency, paths-ignore, cache). Matrix and macOS trims usually save far more — CI Burn flags them and lets you judge. Combined factor is floored at ×0.40 so the estimate never promises magic.

### Scoring

100 − (18 per high, 10 per medium, 5 per low finding), floored at 0. Grades: A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, else F.

## Data / Corpus / Inputs

- `data/wasteful.yml` — the F-grade sample (3 OS × 4 Node matrix, hourly cron, no cache/concurrency/timeout).
- `data/lean.yml` — the A-grade sample (single Linux job, cache, concurrency, paths-ignore, timeout).
- `sample-output.txt` — real CLI output for the wasteful sample, regenerated by `node run.js`.
- Rates and included-compute credits are constants in `src/core.js`, sourced from GitHub Docs (link above).

## Test Scenarios

12 tests in `tests/core.test.js` (Node's built-in runner, no framework install):

- Runner rates match GitHub's published pricing, including self-hosted = $0.
- Inline and block trigger parsing; cron estimates (hourly 720, daily 30, every-15-min 2,880, Mondays-only 4).
- Matrix instance multiplication (3×4 = 12) and averaged OS rate; list-style matrix values.
- Wasteful sample flags macOS, matrix, double-run, paths-ignore, cache, timeout, cron; grades D/F.
- Lean sample scores ≥ 90 with zero high findings.
- Cost maths exact: 1 Linux job × 10 runs/day × 10 min = 3,000 min = $18.00, $6 over the Free credit.
- Fix snippet contains concurrency/paths-ignore/timeout/cache; empty input reported, not crashed.

Run them: `npm test` — **12/12 passing**, also in CI on every push/PR (this repo's own workflow is audited lean: concurrency, paths-ignore, timeout).

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Engine | Vanilla JS ES module, 0 dependencies | Auditable, runs anywhere, nothing to install |
| UI | Single `index.html`, inline CSS | One file, instant load, no build step |
| CLI | `run.js` (Node ≥ 18) | Same engine for terminal/CI use |
| Tests | `node:test` | Built into Node |
| Hosting | Vercel static | Free, global CDN |
| License | MIT | Use it, fork it, ship it |

## Project Structure

```
ci-burn/
├── index.html              # Demo UI (imports src/core.js)
├── src/
│   └── core.js             # Parser + rules + cost model + samples
├── tests/
│   └── core.test.js        # 12 tests
├── data/
│   ├── wasteful.yml        # F-grade sample workflow
│   └── lean.yml            # A-grade sample workflow
├── run.js                  # CLI: node run.js [workflow.yml] [--runs N] [--minutes N]
├── sample-output.txt       # Real CLI output
├── package.json
└── .github/workflows/test.yml
```

## Getting Started

### Prerequisites
Node ≥ 18 for CLI/tests. The demo needs only a browser.

### Installation
```bash
git clone https://github.com/xyvara/ci-burn.git
cd ci-burn
# no npm install — zero dependencies
```

### Run
```bash
npm test                 # 12/12
node run.js              # audit the wasteful sample
node run.js .github/workflows/ci.yml --runs 40 --minutes 12
```
Or open `index.html` via any static server, or just use the live demo.

## Sample Output

```
# CI Burn report — grade F (0/100)

- Triggers: push, pull_request, schedule
- Job instances per run: 12
- Assumed: 20 runs/day × 8 min/job
- Estimated monthly cost: **$1497.60** (57,600 billed minutes)
- After the fixes below (estimated): **$1038.92** — saving ~$458.68/month

- HIGH — Job "test" runs on macOS — 10.3× the Linux minute
- HIGH — Job "test" matrix explodes to 12 instances per run
- HIGH — push + pull_request double-runs the same commit…
- HIGH — Schedule "0 * * * *" fires ~720 times a month
…
```

Full output in `sample-output.txt`.

## What Makes CI Burn Different

| | CI Burn | GitHub billing page | Billing dashboards | actionlint |
|---|---|---|---|---|
| Reads your YAML before you spend | ✅ | ❌ (after the month) | ❌ (history) | ✅ (syntax only) |
| Prices matrix × runner multipliers | ✅ | total only | total only | ❌ |
| Paste-ready fixes | ✅ | ❌ | ❌ | ❌ |
| Token / signup / upload | none | account | token + org access | local |
| Works on private-repo workflows safely | ✅ (client-side) | ✅ | depends | ✅ |
| Price | Free, MIT | included | often paid | free |

## Roadmap

- Multi-workflow audit (drop a whole `.github/workflows/` folder).
- Reusable-workflow and composite-action awareness.
- Larger-runner label pricing (4/8/16-core) and GPU runners.
- Optional GitHub Action wrapper that comments the grade on PRs that touch workflows.
- Rate table auto-check against GitHub Docs.

## Team / Acknowledgments

Built by **Xyvara Labs**. Rates from [GitHub Docs](https://docs.github.com/en/billing/reference/actions-runner-pricing). Not affiliated with GitHub. Estimates only — your real bill depends on actual job durations, rounding, and plan credits.

Issues and PRs welcome — especially waste patterns we don't flag yet.
