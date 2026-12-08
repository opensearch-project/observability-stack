#!/usr/bin/env python3
"""Inline partials, CSS and JS into self-contained pages: src/pages/*.html -> dist/*.html"""
import pathlib, re, urllib.parse, subprocess, json
from html import escape as html_escape

ROOT = pathlib.Path(__file__).resolve().parent
SRC, DIST = ROOT / "src", ROOT / "dist"
DIST.mkdir(exist_ok=True)
read = lambda p: (SRC / p).read_text()

CURSOR = '<svg class="cursor" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.3 19.2 L10.3 12.7 L16.5 12.7 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>'
logo, logo_osd = read("partials/logo.svg").strip(), read("partials/logo-osd.svg").strip()
parts = {
    "head": read("partials/head.html"),
    "nav": read("partials/nav.html"),
    "signals": read("partials/signals.html"),
    "foot": read("partials/foot.html"),
    "osd_side": read("partials/osd-side.html"),
    "quickstart": read("partials/quickstart.html"),
    "cursor": '<svg class="cursor" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 2 L3 18 L7.5 13.8 L10.6 20.4 L13.3 19.2 L10.3 12.7 L16.5 12.7 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>',
}

for page in sorted((SRC / "pages").glob("*.html")):
    html = page.read_text()
    m = re.search(r"<!--\s*page:\s*(\w+)\s*-->", html)
    current = m.group(1) if m else ""
    hero = SRC / "heroes" / {"agent":"agent","apm":"apm","logs":"logs","metrics":"metrics"}.get(current, "_none")
    if hero.with_suffix(".html").exists():
        html = html.replace("{{hero}}", hero.with_suffix(".html").read_text())
    LEG = {"agent": "Agent traces and evaluations", "traces": "Traces, service map, and RED metrics", "logs": "Log data path", "metrics": "Metrics data path"}
    html = re.sub(r"\{\{arch:(\w+)\}\}", lambda m: read("partials/arch.html").replace("__FOCUS__", m.group(1)).replace("__LEGEND__", LEG.get(m.group(1), "")), html)
    REELS = json.loads(read("reels.json"))
    def reel(m):
        key = m.group(1); r = REELS[key]; frames = []; imgs = []
        for k, f in enumerate(r["frames"]):
            area, name = f["file"].split("/")
            nc = {"x": f.get("x"), "y": f.get("y")}
            frames.append({"x": nc.get("x"), "y": nc.get("y"), "caption": f.get("caption"), "hold": f.get("hold", 2600)})
            on = ' class="on"' if k == 0 else ''
            lazy = '' if k == 0 else ' loading="lazy"'
            alt = html_escape(f.get("caption", ""))
            imgs.append(f'<img src="img/{area}-{name}.jpg" alt="{alt}"{on}{lazy}>')
        steps = "".join(f'<button aria-label="Show step {k+1}"></button>' for k in range(len(frames)))
        rcur = CURSOR.replace('class="cursor"', 'class="rcur"')
        frames_attr = html_escape(json.dumps(frames), quote=True)
        return (f'<div class="reel" id="reel-{key}" data-frames="{frames_attr}">'
                f'<div class="bar"><i></i><i></i><i></i><div class="url">{r["url"]}</div></div>'
                f'<div class="stage">{"".join(imgs)}{rcur}<div class="rcap" aria-live="polite"></div></div></div>'
                f'<div class="reel-controls" data-reel-for="reel-{key}"><span><b>{r["label"]}</b> in the live playground</span><span class="reel-steps">{steps}</span></div>')
    html = re.sub(r"\{\{reel:(\w+)\}\}", reel, html)
    def shot(m):
        path, bar, crop = m.group(1), m.group(2), m.group(3)
        area, name = path.split("/")
        x, y, w, h = (map(float, crop.split(",")) if crop else (0, 0, 1512, 982))
        style = (f'--ar:{w:g}/{h:g}' )
        img = f'width:{1512 / w * 100:.3f}%;transform:translate({-x / 1512 * 100:.3f}%,{-y / 982 * 100:.3f}%)'
        return (f'<figure class="shot"><div class="bar"><i></i><i></i><i></i><span>{bar}</span></div>'
                f'<div class="viewport" style="{style}"><img src="img/{area}-{name}.jpg" alt="{html_escape(bar)}" loading="lazy" style="{img}"></div></figure>')
    html = re.sub(r"\{\{shot:([\w/-]+)\|([^}|]+)(?:\|([\d.,]+))?\}\}", shot, html)
    FAQ = json.loads(read("faq.json"))
    def faq(m):
        items = FAQ[m.group(1)] + FAQ["_common"]
        qa = "".join(f'<details class="faq-item"><summary>{html_escape(i["q"])}</summary><p>{html_escape(i["a"])}</p></details>' for i in items)
        return ('<section class="section" id="faq"><div class="wrap"><div class="section-head"><h2>Frequently asked questions</h2></div>'
                f'<div class="faq">{qa}</div></div></section>')
    html = re.sub(r"\{\{faq:(\w+)\}\}", faq, html)
    for _ in range(2):  # partials may contain placeholders
        for k, v in parts.items():
            html = html.replace("{{%s}}" % k, v)
    html = (html.replace("{{css}}", read("assets/site.css"))
                .replace("{{js}}", read("assets/site.js"))
                .replace("{{logo}}", logo)
                .replace("{{logo_osd}}", logo_osd)
                .replace("{{favicon}}", urllib.parse.quote(read("partials/logo-osd.svg").strip().replace('class="logo" ', ""))))
    if current:
        html = re.sub(r'data-page="%s"' % current, 'data-page="%s" aria-current="page"' % current, html)
    left = re.findall(r"\{\{\w+\}\}", html)
    assert not left, f"{page.name}: unresolved {left}"
    (DIST / page.name).write_text(html)
    print(f"built dist/{page.name} ({len(html)//1024} KB)")

# Optimized screenshots: src/shots/<area>/<name>.png -> dist/img/<area>-<name>.jpg (2400px wide)
IMG = DIST / "img"; IMG.mkdir(exist_ok=True)
for png in sorted((SRC / "shots").glob("*/*.png")) if (SRC / "shots").exists() else []:
    out = IMG / f"{png.parent.name}-{png.stem}.jpg"
    if out.exists() and out.stat().st_mtime > png.stat().st_mtime:
        continue
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "82", "-Z", "2400", str(png), "--out", str(out)], check=True, capture_output=True)
    print("img", out.name, out.stat().st_size // 1024, "KB")
