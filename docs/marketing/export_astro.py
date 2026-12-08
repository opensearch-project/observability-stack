#!/usr/bin/env python3
"""Export the built marketing pages into the observability-stack Astro site.

Usage: python3 export_astro.py [path-to-docs]   (defaults to the parent directory, docs/)

Writes:
  src/marketing/<route>.html        page body (between <main> tags), links and images rewritten
  src/styles/marketing.css          site.css scoped under .mk so it can't touch the rest of the site
  public/scripts/marketing.js       shared page behavior (reels, tabs, diagram, copy buttons)
  public/images/marketing/*.jpg     screenshots, recompressed for the web
  src/pages/<route>.astro           one Astro page per route, with SEO meta and JSON-LD
"""
import json, pathlib, re, shutil, sys
from html import escape

ROOT = pathlib.Path(__file__).resolve().parent
DIST, SRC = ROOT / "dist", ROOT / "src"
SITE = "https://observability.opensearch.org"

PAGES = {  # built file -> (route, faq key, title, description, og image, breadcrumb name)
    "agent-monitoring": ("agent-monitoring", "agent",
        "Agent Monitoring: Open-Source AI Agent and LLM Observability | OpenSearch Observability Stack",
        "Free, open-source AI agent monitoring built on OpenTelemetry GenAI conventions. Trace every LLM call, tool call, and token, detect runaway token spend, evaluate quality, and investigate with MCP. Apache 2.0, no vendor lock-in.",
        "agent-hero-2-trace-tree.jpg", "Agent Monitoring"),
    "apm-tracing": ("apm", "apm",
        "APM and Distributed Tracing: Open-Source, OpenTelemetry-Native | OpenSearch Observability Stack",
        "Free, open-source APM built on OpenTelemetry. Service catalog with RED metrics, Topology Map, distributed traces with correlated logs, and SLOs with burn-rate alerts. Apache 2.0, no license fees, no vendor lock-in.",
        "apm-shop-hero-1-services.jpg", "APM and Distributed Tracing"),
    "log-analytics": ("log-analytics", "logs",
        "Log Analytics with PPL: Open-Source, OpenTelemetry-Native | OpenSearch Observability Stack",
        "Free, open-source log analytics. Query logs with Piped Processing Language (PPL) or a no-code builder, find patterns, build dashboards, and alert on any query. OpenTelemetry-first, Apache 2.0, no vendor lock-in.",
        "logs-logs-hero-4-patterns.jpg", "Log Analytics"),
    "metrics-prometheus": ("metrics", "metrics",
        "Metrics and Prometheus: PromQL Next to Logs and Traces | OpenSearch Observability Stack",
        "Query your Prometheus, Cortex, or Amazon Managed Service for Prometheus with PromQL in OpenSearch Dashboards, next to logs and traces. Unified alerts, SLOs, and dashboards. Free, OpenTelemetry-first, Apache 2.0.",
        "metrics-metrics-hero-4-query-mode.jpg", "Metrics and Prometheus"),
}
LINK_MAP = {f"{k}.html": f"/{v[0]}/" for k, v in PAGES.items()} | {"index.html": "/"}


DARK = """
/* Dark theme to match the main site (slate-950 / slate-900, indigo links) */
.mk {
  --sea: #020617; --sea-2: #0f172a; --ink: #0f172a;
  --paper: #0f172a; --paper-2: #1e293b;
  --text: #e2e8f0; --text-2: #94a3b8;
  --rule: rgba(148, 163, 184, 0.18); --rule-sea: rgba(148, 163, 184, 0.16);
  --on-sea: #e2e8f0; --on-sea-2: #94a3b8;
  --blue: #818cf8; --blue-bright: #a5b4fc;
  background: #0f172a; color: var(--text);
}
.mk .section:nth-of-type(even), .mk section[style*="background:#fff"] { background: #020617 !important; }
.mk .section + .section { border-top-color: var(--rule); }
.mk .docs-link:hover { color: #c7d2fe; }
.mk .codeband .docs-link { color: #a5b4fc; }
.mk .secnav { background: rgba(2, 6, 23, 0.96); border-bottom-color: #1e293b; }
.mk .secnav a { background: transparent; border-color: #334155; color: #cbd5e1; }
.mk .secnav a:hover { border-color: #64748b; color: #fff; }
.mk .secnav a.on { background: #4f46e5; border-color: #4f46e5; color: #fff; }
.mk .showcase [role=tab][aria-selected=true] { background: #1e293b; box-shadow: 0 0 0 1px #334155; }
.mk .showcase [role=tab]::before { background: #334155; }
.mk .showcase [role=tab] b { color: #f1f5f9; }
.mk p code, .mk li code, .mk dd code, .mk figcaption code { background: rgba(148, 163, 184, 0.14); }
.mk .closing { background: #0f172a; border-top: 1px solid #1e293b; }
.mk .arch { background: #020617; border: 1px solid #1e293b; }
.mk .shot, .mk .reel { box-shadow: 0 30px 60px -30px rgba(0, 0, 0, 0.7), 0 0 0 1px #334155; }
.mk .reel-steps button { background: rgba(148, 163, 184, 0.3); }
.mk .faq-item summary::after { border-color: #94a3b8; }
"""


def scope_css(css: str) -> str:
    """Prefix every selector with .mk (html/body/:root become .mk itself)."""
    out, i, n = [], 0, len(css)

    def prefix(sel: str) -> str:
        parts = []
        for s in sel.split(","):
            s = s.strip()
            if not s:
                continue
            if s in (":root", "html", "body", "*, *::before, *::after"):
                parts.append(".mk" if s != "*, *::before, *::after" else ".mk *, .mk *::before, .mk *::after")
                continue
            s = re.sub(r"^(:root|html|body)\b", ".mk", s)
            if s.startswith(".mk"):
                parts.append(s)
            elif s.startswith(".js "):          # JS-enabled state class lives on the wrapper
                parts.append(".mk.js " + s[4:])
            elif s in ("*", "*::before", "*::after"):
                parts.append(".mk " + s)
            else:
                parts.append(".mk " + s)
        return ", ".join(parts)

    def block(text):
        res, j = [], 0
        while j < len(text):
            k = text.find("{", j)
            if k == -1:
                res.append(text[j:]); break
            head = text[j:k]
            # find matching brace
            depth, m = 1, k + 1
            while m < len(text) and depth:
                depth += {"{": 1, "}": -1}.get(text[m], 0); m += 1
            body = text[k + 1:m - 1]
            h = head.strip()
            # keep leading comments/whitespace
            lead = head[: len(head) - len(head.lstrip())]
            comment = ""
            while h.startswith("/*"):
                e = h.find("*/") + 2
                comment += h[:e] + "\n"; h = h[e:].strip()
            if h.startswith("@media") or h.startswith("@supports"):
                res.append(f"{lead}{comment}{h} {{{block(body)}}}")
            elif h.startswith("@keyframes") or h.startswith("@font-face"):
                res.append(f"{lead}{comment}{h} {{{body}}}")
            else:
                res.append(f"{lead}{comment}{prefix(h)} {{{body}}}")
            j = m
        return "".join(res)

    css = block(css)
    # The site's global.css gives every a/button a 44px min size and a right margin (touch targets).
    # Reset that inside .mk with zero-specificity :where() so the page's own rules still apply.
    css = ".mk :where(a, button) { min-height: 0; min-width: 0; margin-right: 0; }\n" + css
    css += DARK
    # site nav is fixed and 64px tall; our hero sits under it
    css += "\n.mk { padding-top: 64px; display: block; }\n.mk .nav, .mk .foot { display: none; }\n"
    return css


def main(target: str):
    T = pathlib.Path(target).resolve()
    faq = json.loads((SRC / "faq.json").read_text())
    (T / "src/marketing").mkdir(parents=True, exist_ok=True)
    (T / "public/scripts").mkdir(parents=True, exist_ok=True)
    img_out = T / "public/images/marketing"; img_out.mkdir(parents=True, exist_ok=True)

    # CSS + JS
    (T / "src/styles/marketing.css").write_text("/* Generated by obs-marketing-pages/export_astro.py. Scoped to .mk. */\n" + scope_css((SRC / "assets/site.css").read_text()))
    (T / "public/scripts/marketing.js").write_text("// Generated by obs-marketing-pages/export_astro.py\n" + (SRC / "assets/site.js").read_text())

    used_imgs = set()
    for name, (route, fkey, title, desc, og, crumb) in PAGES.items():
        html = (DIST / f"{name}.html").read_text()
        body = html[html.index('<main id="main">') + len('<main id="main">'): html.rindex("</main>")]
        for a, b in LINK_MAP.items():
            body = body.replace(f'href="{a}"', f'href="{b}"')
        used_imgs |= set(re.findall(r'img/([\w.-]+\.jpg)', body))
        body = body.replace('src="img/', 'src="/images/marketing/')
        (T / f"src/marketing/{route}.html").write_text(body)

        items = faq[fkey] + faq["_common"]
        url = f"{SITE}/{route}/"
        ld = [
            {"@context": "https://schema.org", "@type": "WebPage", "name": title.split(" | ")[0], "url": url,
             "description": desc, "isPartOf": {"@type": "WebSite", "name": "OpenSearch Observability Stack", "url": SITE + "/"},
             "about": {"@type": "SoftwareApplication", "name": "OpenSearch Observability Stack",
                       "applicationCategory": "DeveloperApplication", "operatingSystem": "Linux, macOS, Windows (WSL2), Kubernetes",
                       "license": "https://www.apache.org/licenses/LICENSE-2.0", "isAccessibleForFree": True,
                       "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
                       "url": SITE + "/", "downloadUrl": "https://github.com/opensearch-project/observability-stack",
                       "keywords": "observability, OpenTelemetry, APM, distributed tracing, log analytics, metrics, Prometheus, PromQL, AI agent monitoring, LLM observability, open source, Apache 2.0"}},
            {"@context": "https://schema.org", "@type": "FAQPage",
             "mainEntity": [{"@type": "Question", "name": i["q"], "acceptedAnswer": {"@type": "Answer", "text": i["a"]}} for i in items]},
            {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "OpenSearch Observability Stack", "item": SITE + "/"},
                {"@type": "ListItem", "position": 2, "name": crumb, "item": url}]},
        ]
        astro = f'''---
// Generated by obs-marketing-pages/export_astro.py. Edit the source pages there and re-export.
import Layout from '../layouts/Layout.astro';
import Navigation from '../components/Navigation.astro';
import Footer from '../components/Footer.astro';
import body from '../marketing/{route}.html?raw';
import '../styles/marketing.css';

const title = {json.dumps(title)};
const description = {json.dumps(desc)};
const jsonLd = {json.dumps(ld, indent=2)};
---

<Layout title={{title}} description={{description}} ogImage="{SITE}/images/marketing/{og}">
  <Fragment slot="head">
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wdth,wght@75..100,400..700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
    {{jsonLd.map((d) => <script type="application/ld+json" set:html={{JSON.stringify(d)}} />)}}
  </Fragment>
  <Navigation />
  <main id="main-content" class="mk"><Fragment set:html={{body}} /></main>
  <Footer />
  <script is:inline data-astro-rerun>document.querySelector('.mk')?.classList.add('js');</script>
  <script is:inline data-astro-rerun src="/scripts/marketing.js"></script>
</Layout>
'''
        (T / f"src/pages/{route}.astro").write_text(astro)
        print("page", route)

    # images: high-resolution JPEGs (2400 px wide). They are only copied when raw captures
    # were built locally (dist/img); otherwise the committed images in public/ are used as-is.
    src_imgs = DIST / "img"
    if not any(src_imgs.glob("*.jpg")):
        print("images: using committed public/images/marketing"); return
    for f in sorted(used_imgs):
        shutil.copyfile(src_imgs / f, img_out / f)
    for stale in img_out.glob("*.jpg"):
        if stale.name not in used_imgs:
            stale.unlink()
    total = sum(p.stat().st_size for p in img_out.glob("*.jpg"))
    print(f"images {len(used_imgs)} ({total // 1024 // 1024} MB)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else str(ROOT.parent))
