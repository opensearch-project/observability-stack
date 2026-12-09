// Shared behavior: copy buttons, code tabs, and the scripted hero sequence.
(function () {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Copy buttons: data-copy="text" or data-copy-from="#id"
  document.querySelectorAll("[data-copy], [data-copy-from]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      let text = btn.getAttribute("data-copy");
      if (!text) {
        const src = document.querySelector(btn.getAttribute("data-copy-from"));
        const visible = src && (src.querySelector("pre:not([hidden])") || src);
        text = visible ? visible.innerText : "";
      }
      try { await navigator.clipboard.writeText(text.trim()); } catch (_) { /* clipboard blocked */ }
      const old = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = old), 1400);
    });
  });

  // Tabs
  document.querySelectorAll("[role=tablist]").forEach((list) => {
    const tabs = [...list.querySelectorAll("[role=tab]")];
    const select = (tab) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute("aria-selected", on);
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute("aria-controls"));
        if (panel) panel.hidden = !on;
      });
    };
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => select(t));
      t.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        next.focus(); select(next);
      });
    });
  });

  // Scripted sequence. Inside a [data-sequence] root:
  //   data-at="ms"            -> add .shown at time ms
  //   data-type="ms" + data-text="..."  -> type text (supports <span class> via data-html)
  //   data-open-at="ms"       -> add .open (flyouts)
  //   data-sel-at="ms"        -> add .sel (row highlight)
  //   data-hide-at="ms"       -> hide element at ms
  //   data-count-at="ms" data-to="1234" data-dec="0" -> count up
  function runSequence(root) {
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(fn, reduce ? 0 : ms));
    root._timers && root._timers.forEach(clearTimeout);
    root._timers = timers;

    root.querySelectorAll("[data-at]").forEach((el) => {
      el.classList.remove("shown");
      later(+el.dataset.at, () => el.classList.add("shown"));
    });
    root.querySelectorAll("[data-open-at]").forEach((el) => {
      el.classList.remove("open");
      later(+el.dataset.openAt, () => el.classList.add("open"));
    });
    root.querySelectorAll("[data-sel-at]").forEach((el) => {
      el.classList.remove("sel");
      later(+el.dataset.selAt, () => el.classList.add("sel"));
    });
    root.querySelectorAll("[data-hide-at]").forEach((el) => {
      el.style.display = "";
      later(+el.dataset.hideAt, () => (el.style.display = "none"));
    });
    root.querySelectorAll("[data-count-at]").forEach((el) => {
      const to = parseFloat(el.dataset.to), dec = +(el.dataset.dec || 0), suffix = el.dataset.suffix || "";
      const fmt = (v) => v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suffix;
      el.textContent = fmt(0);
      later(+el.dataset.countAt, () => {
        if (reduce) return (el.textContent = fmt(to));
        const t0 = performance.now(), dur = 900;
        const step = (t) => {
          const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
          el.textContent = fmt(to * e);
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    });
    root.querySelectorAll("[data-type]").forEach((el) => {
      const html = el.dataset.html || el.dataset.text || "";
      // Tokenize html into tags (kept whole) and characters (typed one by one)
      const parts = html.match(/<[^>]+>|&[a-z]+;|[\s\S]/g) || [];
      el.innerHTML = '<span class="caret"></span>';
      later(+el.dataset.type, () => {
        if (reduce) { el.innerHTML = html; return; }
        let i = 0, buf = "";
        const speed = +(el.dataset.speed || 28);
        const tick = () => {
          while (i < parts.length && parts[i].startsWith("<")) buf += parts[i++];
          if (i < parts.length) buf += parts[i++];
          el.innerHTML = buf + '<span class="caret"></span>';
          if (i < parts.length) timers.push(setTimeout(tick, speed));
          else timers.push(setTimeout(() => (el.innerHTML = buf), 900));
        };
        tick();
      });
    });
    // Generic class timeline: data-fx="add:on@3000, remove:on@5200"
    root.querySelectorAll("[data-fx]").forEach((el) => {
      if (el._cls0 === undefined) el._cls0 = el.className;
      el.className = el._cls0;
      el.dataset.fx.split(",").forEach((step) => {
        const m = step.trim().match(/^(add|remove):([\w-]+)@(\d+)$/);
        if (m) later(+m[3], () => el.classList[m[1]](m[2]));
      });
    });
    // Cursor path: data-cursor="ms x y [click]; ..." in canvas pixels
    const cur = root.querySelector(".cursor");
    if (cur && root.dataset.cursor) {
      const steps = root.dataset.cursor.split(";").map((s) => s.trim().split(/\s+/)).filter((s) => s.length >= 3);
      const [, x0, y0] = steps[0];
      cur.style.transition = "none";
      cur.style.transform = `translate(${x0}px, ${y0}px)`;
      cur.offsetWidth; cur.style.transition = "";
      steps.forEach(([ms, x, y, act]) => later(+ms, () => {
        cur.style.transform = `translate(${x}px, ${y}px)`;
        if (act === "click") { cur.classList.remove("click"); later(650, () => { cur.offsetWidth; cur.classList.add("click"); }); }
      }));
    }
    if (root.dataset.loop && !reduce) later(+root.dataset.loop, () => runSequence(root));
    root.classList.add("play");
  }

  // Section nav scroll-spy
  document.querySelectorAll(".secnav").forEach((nav) => {
    const links = [...nav.querySelectorAll("a[href^='#']")];
    const targets = links.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
    const row = nav.querySelector(".wrap");
    let current;
    const setOn = (id) => {
      if (id === current) return;
      current = id;
      links.forEach((a) => {
        const on = a.getAttribute("href") === "#" + id;
        a.classList.toggle("on", on);
        if (!on) { a.removeAttribute("aria-current"); return; }
        a.setAttribute("aria-current", "true");
        // Keep the active button visible by scrolling the button row sideways only.
        // scrollIntoView would also scroll the page and can interrupt the reader's scroll.
        if (row && row.scrollWidth > row.clientWidth) {
          const l = a.offsetLeft - row.offsetLeft, r = l + a.offsetWidth;
          if (l < row.scrollLeft) row.scrollTo({ left: l - 16 });
          else if (r > row.scrollLeft + row.clientWidth) row.scrollTo({ left: r - row.clientWidth + 16 });
        }
      });
    };
    const onScroll = () => {
      let cur = null;
      targets.forEach((t) => { if (t.getBoundingClientRect().top < 180) cur = t.id; });
      if (cur) setOn(cur);
      else if (current !== null) { current = null; links.forEach((a) => { a.classList.remove("on"); a.removeAttribute("aria-current"); }); }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  });

  // Scale fixed 1440x900 canvases to their 16:10 screen
  const fit = () => document.querySelectorAll(".screen").forEach((sc) => {
    const c = sc.querySelector(".canvas");
    if (c) c.style.transform = `scale(${sc.clientWidth / 1440})`;
  });
  fit();
  window.addEventListener("resize", fit);

  document.querySelectorAll("[data-sequence]").forEach((root) => {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting && !root._ran) { root._ran = true; runSequence(root); io.disconnect(); }
      });
    }, { threshold: 0.25 });
    io.observe(root);
  });

  document.querySelectorAll("[data-replay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const root = document.querySelector(btn.getAttribute("data-replay"));
      if (root) runSequence(root);
    });
  });
})();

// ---------- v3: hero reels from real frames ----------
(function () {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelectorAll(".reel[data-frames]").forEach((reel) => {
    let frames; try { frames = JSON.parse(reel.dataset.frames); } catch (e) { console.error("reel", reel.id, e); return; }   // [{x,y,label,hold}] coords in 1512x982 css px of the frame
    const imgs = [...reel.querySelectorAll(".stage img")];
    const cur = reel.querySelector(".rcur"), cap = reel.querySelector(".rcap");
    const steps = document.querySelectorAll(`[data-reel-for="${reel.id}"] button`);
    const stage = reel.querySelector(".stage");
    let i = 0, timers = [], visible = false;
    const clear = () => { timers.forEach(clearTimeout); timers = []; };
    const later = (ms, fn) => timers.push(setTimeout(fn, ms));
    const place = (x, y) => { const s = stage.clientWidth / 1512; cur.style.left = x * s + "px"; cur.style.top = y * s + "px"; };
    const show = (n) => {
      i = (n + frames.length) % frames.length;
      imgs.forEach((im, k) => im.classList.toggle("on", k === i));
      steps.forEach((b, k) => b.classList.toggle("on", k === i));
      const f = frames[i];
      if (cap) { cap.classList.remove("on"); if (f.caption) { cap.textContent = f.caption; later(250, () => cap.classList.add("on")); } }
    };
    const play = (n) => {
      clear(); show(n);
      if (reduce) return;
      const f = frames[i], hold = f.hold || 2600;
      if (f.x != null) {
        later(hold - 1300, () => place(f.x, f.y));
        later(hold - 350, () => { cur.classList.remove("click"); void cur.offsetWidth; cur.classList.add("click"); });
      }
      later(hold, () => { if (visible) play(i + 1); });
    };
    steps.forEach((b, k) => b.addEventListener("click", () => play(k)));
    place(1100, 700);
    new IntersectionObserver((es) => es.forEach((e) => {
      const was = visible; visible = e.isIntersecting;
      if (visible && !was) play(i); if (!visible) clear();
    }), { threshold: 0.3 }).observe(reel);
    window.addEventListener("resize", () => { const f = frames[i]; if (f.x != null) place(f.x, f.y); });
  });

  // ---------- tabbed showcase with auto-advance ----------
  document.querySelectorAll(".showcase").forEach((sc) => {
    const tabs = [...sc.querySelectorAll("[role=tab]")];
    const dur = 7000; let t, idx = 0, paused = false;
    sc.style.setProperty("--dur", dur / 1000 + "s");
    const select = (k, user) => {
      idx = (k + tabs.length) % tabs.length;
      tabs.forEach((tb, j) => {
        const on = j === idx; tb.setAttribute("aria-selected", on); tb.tabIndex = on ? 0 : -1;
        const p = document.getElementById(tb.getAttribute("aria-controls")); if (p) p.hidden = !on;
        const pr = tb.querySelector(".prog"); if (pr) { pr.style.animation = "none"; void pr.offsetWidth; pr.style.animation = ""; }
      });
      clearTimeout(t);
      if (user) { paused = true; sc.classList.add("paused"); }
      if (!paused && !reduce) t = setTimeout(() => { if (visible) select(idx + 1); }, dur);
    };
    tabs.forEach((tb, j) => {
      tb.addEventListener("click", () => select(j, true));
      tb.addEventListener("keydown", (e) => {
        const k = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        if (k) { e.preventDefault(); select(idx + k, true); tabs[idx].focus(); }
      });
    });
    sc.addEventListener("mouseenter", () => { paused = true; sc.classList.add("paused"); clearTimeout(t); });
    sc.addEventListener("mouseleave", () => { if (!sc._userPicked) { paused = false; sc.classList.remove("paused"); select(idx); } });
    tabs.forEach((tb) => tb.addEventListener("click", () => (sc._userPicked = true)));
    // Reserve the height of the tallest tab so switching tabs never moves the rest of the page.
    const tablist = sc.querySelector("[role=tablist]");
    const reserve = () => {
      if (!tablist) return;
      tablist.style.minHeight = "";
      const keep = idx; let max = 0;
      tabs.forEach((tb, j) => {
        tabs.forEach((x, i) => x.setAttribute("aria-selected", i === j));
        max = Math.max(max, tablist.offsetHeight);
      });
      tabs.forEach((x, i) => x.setAttribute("aria-selected", i === keep));
      tablist.style.minHeight = max + "px";
    };
    reserve();
    window.addEventListener("resize", reserve);
    // Auto-advance only while the section is on screen.
    let visible = false;
    new IntersectionObserver((es) => es.forEach((e) => {
      visible = e.isIntersecting;
      if (!visible) { clearTimeout(t); return; }
      if (!sc._started) { sc._started = true; select(0); }
      else if (!paused) select(idx);
    }), { threshold: 0.3 }).observe(sc);
  });

  // ---------- architecture diagram wires ----------
  document.querySelectorAll(".arch").forEach((arch) => {
    const svg = arch.querySelector("svg.wires"); if (!svg) return;
    const draw = () => {
      const box = arch.getBoundingClientRect();
      svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
      svg.innerHTML = "";
      (arch.dataset.wires || "").split(";").map((w) => w.trim()).filter(Boolean).forEach((w, n) => {
        const [ab, via] = w.split("~"); const [a, b] = ab.split(/\s*>\s*/);
        const A = arch.querySelector(`[data-n="${a}"]`), B = arch.querySelector(`[data-n="${b}"]`);
        if (!A || !B) return;
        const f = arch.dataset.focus, inF = (el) => (el.dataset.sig || "").split(" ").includes(f);
        const hot = f && inF(A) && inF(B);
        const ra = A.getBoundingClientRect(), rb = B.getBoundingClientRect();
        const x1 = ra.right - box.left, y1 = ra.top + ra.height / 2 - box.top;
        const x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top;
        const mx = (x1 + x2) / 2;
        let d = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
        const V = via && arch.querySelector(`[data-n="${via.trim()}"]`);
        if (V) { // route underneath an intermediate node
          const rv = V.getBoundingClientRect(), yb = rv.bottom - box.top + 22, l = rv.left - box.left, r = rv.right - box.left;
          d = `M${x1} ${y1} C${(x1 + l) / 2} ${y1} ${(x1 + l) / 2} ${yb} ${l} ${yb} L${r} ${yb} C${(r + x2) / 2} ${yb} ${(r + x2) / 2} ${y2} ${x2} ${y2}`;
        }
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", d); if (hot) p.setAttribute("class", "hot"); svg.appendChild(p);
        if (!reduce) {
          const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          c.setAttribute("r", hot ? 3 : 2.2);
          const m = document.createElementNS("http://www.w3.org/2000/svg", "animateMotion");
          m.setAttribute("dur", (2.4 + (n % 4) * 0.4) + "s"); m.setAttribute("repeatCount", "indefinite"); m.setAttribute("path", d);
          m.setAttribute("begin", (n * 0.23 % 2) + "s");
          c.appendChild(m); svg.appendChild(c);
        }
      });
    };
    const f = arch.dataset.focus;
    if (f) arch.querySelectorAll(".node").forEach((nd) => nd.classList.toggle("dim", !(nd.dataset.sig || "").split(" ").includes(f)));
    draw(); window.addEventListener("resize", draw); document.fonts && document.fonts.ready.then(draw);
  });
})();
