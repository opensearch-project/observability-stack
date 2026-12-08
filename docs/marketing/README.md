# Platform pages source

Source for the main-site platform pages:

| Route | Source |
|---|---|
| `/agent-monitoring/` | `src/pages/agent-monitoring.html`, `src/heroes/agent.html` |
| `/apm/` | `src/pages/apm-tracing.html`, `src/heroes/apm.html` |
| `/log-analytics/` | `src/pages/log-analytics.html`, `src/heroes/logs.html` |
| `/metrics/` | `src/pages/metrics-prometheus.html`, `src/heroes/metrics.html` |

Shared pieces live in `src/partials/` (cross-page links, architecture diagram, quick start), `src/assets/` (CSS and JS), `src/faq.json` (FAQ text, also emitted as FAQPage structured data), and `src/reels.json` (hero animation frames, captions, and cursor positions).

## Regenerate

Requires Python 3.9 or later (the macOS system `python3` works).

```bash
cd docs/marketing
python3 build.py         # render src/ into dist/ (standalone pages, for review)
python3 export_astro.py  # write the Astro pages into docs/src/ and docs/public/
```

`export_astro.py` writes these generated files. Edit the source here, not the generated files:

- `docs/src/pages/{agent-monitoring,apm,log-analytics,metrics}.astro`
- `docs/src/marketing/*.html`
- `docs/src/styles/marketing.css` (the page CSS, scoped under `.mk`, plus the dark theme)
- `docs/public/scripts/marketing.js`

Screenshots are JPEGs in `docs/public/images/marketing/`, taken from the live playground (observability.playground.opensearch.org). To replace one, overwrite the JPEG with the same file name. Hero animations crossfade between the frames listed in `src/reels.json`; `x` and `y` are the click position in a 1512x982 screenshot.

Docs links in the pages point to `https://observability.opensearch.org/docs/`.
