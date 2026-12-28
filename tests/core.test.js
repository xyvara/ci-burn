import { test } from "node:test";
import assert from "node:assert/strict";
import { auditWorkflow, cronRunsPerMonth, fixSnippet, parseJobs, parseTriggers, reportMarkdown, runnerRate, SAMPLE_LEAN, SAMPLE_WASTEFUL } from "../src/core.js";

test("runner rates match GitHub pricing", () => {
  assert.equal(runnerRate("ubuntu-latest").rate, 0.006);
  assert.equal(runnerRate("windows-latest").rate, 0.010);
  assert.equal(runnerRate("macos-latest").rate, 0.062);
  assert.equal(runnerRate("ubuntu-slim").rate, 0.002);
  assert.equal(runnerRate("self-hosted").rate, 0);
});

test("inline and block triggers parse", () => {
  assert.deepEqual(parseTriggers("on: [push, pull_request]\njobs: {}").triggers, ["push", "pull_request"]);
  const t = parseTriggers(SAMPLE_WASTEFUL);
  assert.deepEqual(t.triggers, ["push", "pull_request", "schedule"]);
  assert.deepEqual(t.crons, ["0 * * * *"]);
});

test("cron frequency estimates", () => {
  assert.equal(cronRunsPerMonth("0 * * * *"), 720);       // hourly
  assert.equal(cronRunsPerMonth("0 0 * * *"), 30);        // daily
  assert.equal(cronRunsPerMonth("*/15 * * * *"), 2880);   // every 15 min
  assert.equal(cronRunsPerMonth("0 9 * * 1"), 4);         // Mondays only
  assert.equal(cronRunsPerMonth("bad"), 0);
});

test("matrix multiplies instances and averages OS rate", () => {
  const jobs = parseJobs(SAMPLE_WASTEFUL);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].instances, 12); // 3 OS x 4 node
  assert.ok(Math.abs(jobs[0].rate - (0.006 + 0.010 + 0.062) / 3) < 1e-9);
});

test("wasteful sample flags the expensive patterns", () => {
  const r = auditWorkflow(SAMPLE_WASTEFUL, { runsPerDay: 20, avgJobMinutes: 8 });
  const titles = r.findings.map((f) => f.title).join(" | ");
  assert.match(titles, /macOS/);
  assert.match(titles, /matrix explodes to 12/);
  assert.match(titles, /double-runs/);
  assert.match(titles, /paths-ignore/);
  assert.match(titles, /no cache/);
  assert.match(titles, /timeout/);
  assert.match(titles, /720 times/);
  assert.ok(r.grade === "D" || r.grade === "F");
  assert.ok(r.optimisedCost < r.monthlyCost);
});

test("lean sample scores high with no high findings", () => {
  const r = auditWorkflow(SAMPLE_LEAN);
  assert.equal(r.findings.filter((f) => f.severity === "high").length, 0);
  assert.ok(r.score >= 90, `score ${r.score}`);
  assert.equal(r.instancesPerRun, 1);
});

test("cost maths: 1 linux job, 10 runs/day, 10 min", () => {
  const r = auditWorkflow(SAMPLE_LEAN, { runsPerDay: 10, avgJobMinutes: 10 });
  assert.equal(r.monthlyMinutes, 3000);
  assert.ok(Math.abs(r.monthlyCost - 18) < 1e-9); // 3000 x $0.006
  assert.equal(r.included.find((p) => p.plan === "Free").over, 6); // $18 - $12 credit
});

test("fix snippet contains concurrency and paths-ignore for wasteful sample", () => {
  const s = fixSnippet(auditWorkflow(SAMPLE_WASTEFUL));
  assert.match(s, /cancel-in-progress: true/);
  assert.match(s, /paths-ignore/);
  assert.match(s, /timeout-minutes: 15/);
  assert.match(s, /cache: npm/);
});

test("empty input is reported, not crashed", () => {
  const r = auditWorkflow("");
  assert.equal(r.jobs.length, 0);
  assert.match(r.findings[0].title, /No jobs/);
});

test("report markdown carries grade and estimate disclaimer", () => {
  const md = reportMarkdown(auditWorkflow(SAMPLE_WASTEFUL));
  assert.match(md, /CI Burn report — grade/);
  assert.match(md, /Estimates only/);
});

test("self-hosted runners cost zero", () => {
  const y = "on: [push]\njobs:\n  a:\n    runs-on: self-hosted\n    timeout-minutes: 10\n    steps:\n      - run: make\n";
  assert.equal(auditWorkflow(y).monthlyCost, 0);
});

test("list-style matrix values parse", () => {
  const y = ["on: [push]", "jobs:", "  a:", "    runs-on: ubuntu-latest", "    timeout-minutes: 5",
    "    strategy:", "      matrix:", "        node:", "          - 18", "          - 20", "          - 22",
    "    steps:", "      - run: npm test"].join("\n");
  assert.equal(parseJobs(y)[0].instances, 3);
});
