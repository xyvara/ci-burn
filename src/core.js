// CI Burn core — pure, dependency-free GitHub Actions cost auditor.
// Rates: GitHub Docs "Actions runner pricing" (checked 2026-12-28).
// Linux 2-core $0.006/min, Windows $0.010, macOS $0.062, ubuntu-slim $0.002.

export const RATES = { linux: 0.006, windows: 0.010, macos: 0.062, slim: 0.002, arm: 0.005, selfHosted: 0 };
export const INCLUDED = { Free: 12, Pro: 18, Team: 18, Enterprise: 300 };

export function runnerRate(label = "") {
  const l = String(label).toLowerCase();
  if (l.includes("self-hosted")) return { kind: "self-hosted", rate: RATES.selfHosted };
  if (l.includes("macos")) return { kind: "macos", rate: RATES.macos };
  if (l.includes("windows")) return { kind: "windows", rate: RATES.windows };
  if (l.includes("slim")) return { kind: "slim", rate: RATES.slim };
  if (l.includes("arm")) return { kind: "arm", rate: RATES.arm };
  return { kind: "linux", rate: RATES.linux };
}

const indentOf = (line) => line.match(/^ */)[0].length;
const clean = (s) => String(s || "").replace(/['"]/g, "").trim();

export function parseTriggers(text) {
  const triggers = new Set(); const crons = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^on:\s*(.*)$/) || lines[i].match(/^"on":\s*(.*)$/);
    if (!m) continue;
    const rest = m[1].trim();
    if (rest.startsWith("[")) rest.replace(/[\[\]]/g, "").split(",").forEach((t) => t.trim() && triggers.add(clean(t)));
    else if (rest) triggers.add(clean(rest));
    else {
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j]; if (!line.trim() || line.trim().startsWith("#")) continue;
        if (indentOf(line) === 0) break;
        if (indentOf(line) === 2) { const k = line.trim().match(/^([\w-]+):/); if (k) triggers.add(k[1]); }
        const cron = line.match(/cron:\s*['"]?([^'"]+)['"]?/); if (cron) crons.push(cron[1].trim());
      }
    }
    break;
  }
  return { triggers: [...triggers], crons };
}

// Estimate scheduled runs per 30-day month from a 5-field cron expression.
export function cronRunsPerMonth(expr) {
  const f = String(expr).trim().split(/\s+/); if (f.length < 5) return 0;
  const count = (field, max) => {
    if (field === "*") return max;
    if (field.startsWith("*/")) return Math.max(1, Math.floor(max / Math.max(1, parseInt(field.slice(2)) || 1)));
    if (field.includes(",")) return field.split(",").length;
    if (field.includes("-")) { const [a, b] = field.split("-").map(Number); return Math.max(1, (b - a + 1) || 1); }
    return 1;
  };
  const perDay = count(f[0], 60) * count(f[1], 24);
  let days = 30;
  if (f[2] !== "*") days = count(f[2], 31);              // specific day(s) of month
  else if (f[4] !== "*") days = Math.round(30 * count(f[4], 7) / 7); // specific weekday(s)
  return perDay * days;
}

function parseMatrix(jobText) {
  const dims = {}; const lines = jobText.split("\n");
  let inMatrix = false, matrixIndent = 0, current = null;
  for (const line of lines) {
    const mm = line.match(/^(\s*)matrix:\s*$/);
    if (mm) { inMatrix = true; matrixIndent = mm[1].length; current = null; continue; }
    if (!inMatrix) continue;
    if (line.trim() && indentOf(line) <= matrixIndent) { inMatrix = false; current = null; continue; }
    const dim = line.match(/^(\s*)([\w-]+):\s*(.*)$/);
    if (dim && dim[1].length === matrixIndent + 2 && !["include", "exclude"].includes(dim[2])) {
      current = dim[2];
      const rest = dim[3].trim();
      if (rest.startsWith("[")) dims[current] = rest.replace(/[\[\]]/g, "").split(",").map(clean).filter(Boolean);
      else dims[current] = [];
      continue;
    }
    const item = line.match(/^\s*-\s+(.+)$/);
    if (item && current && dims[current]) dims[current].push(clean(item[1].split(":")[0]));
  }
  for (const k of Object.keys(dims)) if (!dims[k].length) delete dims[k];
  return dims;
}

export function parseJobs(text) {
  const lines = text.split(/\r?\n/); const jobs = [];
  let inJobs = false, current = null;
  const flush = () => { if (current) jobs.push(current); current = null; };
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
    if (inJobs && line.trim() && indentOf(line) === 0) { flush(); inJobs = false; }
    if (!inJobs) continue;
    const jm = line.match(/^  ([\w-]+):\s*$/);
    if (jm) { flush(); current = { id: jm[1], text: "" }; continue; }
    if (current) current.text += line + "\n";
  }
  flush();
  return jobs.map((j) => {
    const runsOn = clean((j.text.match(/runs-on:\s*(.+)/) || [])[1] || "ubuntu-latest");
    const matrix = parseMatrix(j.text);
    const dims = Object.values(matrix);
    const instances = dims.length ? dims.reduce((a, d) => a * d.length, 1) : 1;
    let rate, kind;
    if (runsOn.includes("matrix.") && matrix.os) {
      const rs = matrix.os.map(runnerRate);
      rate = rs.reduce((a, r) => a + r.rate, 0) / rs.length;
      kind = [...new Set(rs.map((r) => r.kind))].join("+");
    } else { ({ rate, kind } = runnerRate(runsOn)); }
    return {
      id: j.id, runsOn, kind, rate, matrix, instances,
      timeout: Number((j.text.match(/timeout-minutes:\s*(\d+)/) || [])[1] || 0),
      uses: [...j.text.matchAll(/uses:\s*([\w./-]+)@/g)].map((m) => m[1]),
      hasCache: /actions\/cache@/.test(j.text) || /cache:\s*['"]?(npm|yarn|pnpm|pip|pipenv|poetry|maven|gradle|go|bundler)/.test(j.text),
      setupActions: [...j.text.matchAll(/uses:\s*actions\/setup-(\w+)@/g)].map((m) => m[1]),
      fullHistory: /fetch-depth:\s*0\b/.test(j.text),
      artifactNoRetention: /upload-artifact@/.test(j.text) && !/retention-days:/.test(j.text),
    };
  });
}

export function auditWorkflow(text, opts = {}) {
  const runsPerDay = Math.max(0, Number(opts.runsPerDay ?? 20));
  const avgJobMinutes = Math.max(0.1, Number(opts.avgJobMinutes ?? 8));
  const days = 30;
  const { triggers, crons } = parseTriggers(text);
  const jobs = parseJobs(text);
  const hasConcurrency = /^concurrency:/m.test(text);
  const cancelInProgress = /cancel-in-progress:\s*true/.test(text);
  const hasPaths = /paths(-ignore)?:/.test(text);
  const findings = [];
  const add = (severity, title, detail, fix, factor) => findings.push({ severity, title, detail, fix, factor });

  for (const j of jobs) {
    if (j.kind.includes("macos")) add("high", `Job "${j.id}" runs on macOS — 10.3× the Linux minute`,
      `macOS is $0.062/min vs $0.006 for Linux — every macOS instance in this job's ${j.instances} instance(s) per run costs 10.3× its Linux twin.`,
      "Move everything that does not need Xcode/macOS to ubuntu-latest; keep one small macOS job for the parts that do.");
    if (j.kind === "windows") add("medium", `Job "${j.id}" runs on Windows — 1.7× the Linux minute`,
      "Windows is $0.010/min vs $0.006 for Linux.",
      "Use ubuntu-latest unless the job truly tests Windows behaviour.");
    if (j.instances >= 6) add("high", `Job "${j.id}" matrix explodes to ${j.instances} instances per run`,
      `Matrix ${Object.entries(j.matrix).map(([k, v]) => `${k}×${v.length}`).join(" · ")} multiplies every minute ${j.instances} times — and GitHub rounds each job up to a whole minute.`,
      "Trim to the versions/OS combos users actually run; run the full matrix nightly, a lean one per PR.");
    else if (j.instances >= 3) add("low", `Job "${j.id}" matrix runs ${j.instances} instances`,
      "Each instance bills separately, rounded up to a whole minute.",
      "Check every combo earns its place on every PR.");
    if (!j.timeout) add("medium", `Job "${j.id}" has no timeout-minutes`,
      "A hung job can bill for the default 360 minutes before GitHub kills it.",
      "Set timeout-minutes to ~2× your normal job time (e.g. 15).");
    if (j.setupActions.length && !j.hasCache) add("medium", `Job "${j.id}" installs dependencies with no cache`,
      `setup-${j.setupActions.join(", setup-")} without cache: re-downloads packages on every run.`,
      "Add cache: to the setup action (e.g. cache: npm) or actions/cache.", 0.90);
    if (j.fullHistory) add("low", `Job "${j.id}" checks out full git history (fetch-depth: 0)`,
      "Full history is slower and rarely needed outside release/changelog jobs.",
      "Drop fetch-depth: 0 unless the job reads tags or history.");
    if (j.artifactNoRetention) add("low", `Job "${j.id}" uploads artifacts with no retention-days`,
      "Artifacts default to 90 days of storage billing.",
      "Set retention-days: 7 (or the shortest useful window).");
  }
  if (triggers.includes("push") && triggers.includes("pull_request") && !hasConcurrency)
    add("high", "push + pull_request double-runs the same commit, nothing cancels the stale run",
      "Every PR branch push can trigger the workflow twice, and superseded runs keep billing to completion.",
      "Add a concurrency group with cancel-in-progress: true.", 0.82);
  else if (!hasConcurrency && triggers.includes("pull_request"))
    add("medium", "No concurrency group — superseded PR runs keep billing",
      "Push three fixes in ten minutes and all three runs bill in full.",
      "Add concurrency + cancel-in-progress: true.", 0.88);
  else if (hasConcurrency && !cancelInProgress)
    add("low", "Concurrency group exists but cancel-in-progress is not true",
      "Queued stale runs still execute (and bill) after newer commits land.",
      "Set cancel-in-progress: true for PR workflows.", 0.94);
  if (triggers.includes("push") && !hasPaths)
    add("medium", "No paths-ignore — README-only pushes run the full workflow",
      "Docs and markdown changes trigger the same bill as code changes.",
      "Add paths-ignore for **.md and docs/** on push.", 0.94);
  for (const cron of crons) {
    const perMonth = cronRunsPerMonth(cron);
    if (perMonth >= 700) add("high", `Schedule "${cron}" fires ~${perMonth.toLocaleString()} times a month`,
      "Scheduled runs bill even when nothing changed.",
      "Slow the cron down, or gate the job on a cheap change check first.");
    else if (perMonth >= 100) add("low", `Schedule "${cron}" fires ~${perMonth.toLocaleString()} times a month`,
      "Worth confirming that frequency is intentional.",
      "Keep it only if each run can change something.");
  }
  if (!jobs.length) add("high", "No jobs found — is this a workflow file?",
    "CI Burn could not find a jobs: section to price.",
    "Paste a file from .github/workflows/.");

  const instancesPerRun = jobs.reduce((a, j) => a + j.instances, 0);
  const costPerRun = jobs.reduce((a, j) => a + j.instances * avgJobMinutes * j.rate, 0);
  const monthlyRuns = runsPerDay * days;
  const monthlyCost = costPerRun * monthlyRuns;
  const monthlyMinutes = instancesPerRun * avgJobMinutes * monthlyRuns;
  const factor = Math.max(0.4, findings.reduce((a, f) => a * (f.factor || 1), 1));
  const optimisedCost = monthlyCost * factor;
  const penalty = findings.reduce((a, f) => a + ({ high: 18, medium: 10, low: 5 }[f.severity] || 0), 0);
  const score = Math.max(0, 100 - penalty);
  const grade = score >= 90 ? "A" : score >= 75 ? "B" : score >= 60 ? "C" : score >= 40 ? "D" : "F";

  return {
    triggers, crons, jobs, findings, score, grade,
    runsPerDay, avgJobMinutes, instancesPerRun, costPerRun,
    monthlyRuns, monthlyMinutes, monthlyCost, optimisedCost,
    monthlySaving: monthlyCost - optimisedCost,
    included: Object.entries(INCLUDED).map(([plan, credit]) => ({ plan, credit, over: Math.max(0, monthlyCost - credit) })),
  };
}

export function fixSnippet(result) {
  const lines = ["# Paste-ready fixes from CI Burn — review before committing", ""];
  if (result.findings.some((f) => f.title.includes("concurrency") || f.title.includes("Concurrency") || f.title.includes("double-runs")))
    lines.push("concurrency:", "  group: ${{ github.workflow }}-${{ github.ref }}", "  cancel-in-progress: true", "");
  if (result.findings.some((f) => f.title.includes("paths-ignore")))
    lines.push("on:", "  push:", "    paths-ignore:", "      - '**.md'", "      - 'docs/**'", "");
  if (result.findings.some((f) => f.title.includes("timeout")))
    lines.push("# inside each job:", "    timeout-minutes: 15", "");
  if (result.findings.some((f) => f.title.includes("no cache")))
    lines.push("# on actions/setup-node (or setup-python etc.):", "      with:", "        cache: npm   # or pip / yarn / pnpm / go", "");
  if (result.findings.some((f) => f.title.includes("retention")))
    lines.push("# on actions/upload-artifact:", "      with:", "        retention-days: 7", "");
  if (lines.length === 2) lines.push("# No structural fixes needed — this workflow is already lean.");
  return lines.join("\n");
}

export function reportMarkdown(result) {
  const money = (n) => "$" + n.toFixed(2);
  return [
    `# CI Burn report — grade ${result.grade} (${result.score}/100)`, "",
    `- Triggers: ${result.triggers.join(", ") || "none found"}`,
    `- Job instances per run: ${result.instancesPerRun}`,
    `- Assumed: ${result.runsPerDay} runs/day × ${result.avgJobMinutes} min/job`,
    `- Estimated monthly cost: **${money(result.monthlyCost)}** (${Math.round(result.monthlyMinutes).toLocaleString()} billed minutes)`,
    `- After the fixes below (estimated): **${money(result.optimisedCost)}** — saving ~${money(result.monthlySaving)}/month`, "",
    "## Findings", "",
    ...(result.findings.length ? result.findings.map((f) => `- **${f.severity.toUpperCase()} — ${f.title}**\n  ${f.detail}\n  Fix: ${f.fix}`) : ["- None. Lean workflow."]),
    "", "Rates: GitHub Docs Actions runner pricing (Linux $0.006, Windows $0.010, macOS $0.062 per minute). Estimates only — your real bill depends on actual job durations.",
  ].join("\n");
}

export const SAMPLE_WASTEFUL = `name: CI
on:
  push:
  pull_request:
  schedule:
    - cron: '0 * * * *'
jobs:
  test:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
        node: [16, 18, 20, 22]
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node }}
      - run: npm ci
      - run: npm test
      - uses: actions/upload-artifact@v4
        with:
          name: coverage
          path: coverage/
`;

export const SAMPLE_LEAN = `name: CI
on:
  push:
    paths-ignore: ['**.md', 'docs/**']
  pull_request:
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm test
`;
