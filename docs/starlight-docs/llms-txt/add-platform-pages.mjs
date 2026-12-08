#!/usr/bin/env node
// Adds the main-site platform pages to llms.txt.
//
// The sourcey generator only knows the Starlight docs under /docs/. The
// platform pages (/agent-monitoring/, /apm/, /log-analytics/, /metrics/) live
// on the main marketing site, so this step writes them as a "## Platform"
// section right after "## Overview". It is idempotent: an existing Platform
// section is replaced, never duplicated. Run it after postprocess-llms.mjs.
//
// Usage: node add-platform-pages.mjs <path-to-llms.txt>
import { readFileSync, writeFileSync } from "node:fs";

const SITE_URL = "https://observability.opensearch.org";
const PAGES = [
  ["Agent Monitoring", "/agent-monitoring/",
    "Free, open-source AI agent and LLM observability on OpenTelemetry GenAI conventions: agent traces, token usage by model, anomaly detection on token spend, evaluations, dashboards, and investigation through the OpenSearch MCP server"],
  ["APM and Distributed Tracing", "/apm/",
    "Free, open-source, OpenTelemetry-native APM: service catalog with RED metrics, Topology Map, distributed traces with correlated logs, and SLOs with burn-rate alerts"],
  ["Log Analytics", "/log-analytics/",
    "Free, open-source log analytics with Piped Processing Language (PPL) and a no-code builder: patterns, logs to metrics, dashboards with variables, and log alert rules"],
  ["Metrics and Prometheus", "/metrics/",
    "Query Prometheus, Cortex, or Amazon Managed Service for Prometheus with PromQL next to logs and traces: unified alerts, SLOs, and dashboards"],
];

const filePath = process.argv[2];
if (!filePath) {
  console.error("Usage: node add-platform-pages.mjs <path-to-llms.txt>");
  process.exit(1);
}

const before = readFileSync(filePath, "utf-8");
const lines = before.split("\n");
const h1 = lines[0], tagline = lines[2];

const section = [
  "## Platform",
  "",
  "The OpenSearch Observability Stack is a complete observability platform for services and AI agents. It is OpenTelemetry-first, every component is licensed under Apache 2.0, it has no license fees, and it has no vendor lock-in.",
  "",
  ...PAGES.map(([title, path, desc]) => `- [${title}](${SITE_URL}${path}): ${desc}`),
  "",
].join("\n");

// Drop any existing Platform section (up to the next "## " heading).
let text = before.replace(/## Platform\n[\s\S]*?(?=\n## )\n/, "");

// Insert after the Overview section.
const overview = text.indexOf("## Overview\n");
if (overview === -1) throw new Error('No "## Overview" section found. Aborting without writing.');
const next = text.indexOf("\n## ", overview + 1);
if (next === -1) throw new Error("No section after Overview. Aborting without writing.");
text = text.slice(0, next + 1) + section + "\n" + text.slice(next + 1);

const afterLines = text.split("\n");
if (afterLines[0] !== h1 || afterLines[2] !== tagline) throw new Error("H1 or tagline changed. Aborting without writing.");
if ((text.match(/^## Platform$/gm) ?? []).length !== 1) throw new Error("Expected exactly one Platform section.");
if (/\]\(\//.test(text)) throw new Error("Found a site-relative link; all links must be fully qualified.");

writeFileSync(filePath, text);
console.log(`llms.txt: Platform section with ${PAGES.length} pages written.`);
