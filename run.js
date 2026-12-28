#!/usr/bin/env node
// Usage: node run.js [workflow.yml] [--runs 20] [--minutes 8]
// No file = audits the built-in wasteful sample.
import { readFileSync } from "node:fs";
import { auditWorkflow, reportMarkdown, SAMPLE_WASTEFUL } from "./src/core.js";

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : dflt; };
const file = args.find((a) => !a.startsWith("--") && /\.(ya?ml)$/.test(a));
const text = file ? readFileSync(file, "utf8") : SAMPLE_WASTEFUL;
console.log(reportMarkdown(auditWorkflow(text, { runsPerDay: opt("--runs", 20), avgJobMinutes: opt("--minutes", 8) })));
