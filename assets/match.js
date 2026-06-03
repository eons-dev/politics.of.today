/* politics.of.today — client-only candidate matcher.
   Reads window.__BALLOT__ = { axes, offices, candidates }.
   No backend, no network, no dependencies. All matching runs in the browser. */
(function () {
  "use strict";

  var BALLOT = window.__BALLOT__ || { axes: [], offices: [], candidates: [] };
  var AXES = BALLOT.axes || [];
  var CANDIDATES = BALLOT.candidates || [];

  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") n.className = attrs[k];
      else if (k === "html") n.innerHTML = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  // ---- voter state ----
  // voter[axisKey] = number 1..10, or null when the user marks the issue "skip".
  var voter = {};
  AXES.forEach(function (a) { voter[a.key] = 5; });
  var currentOffice = "";

  // ---- matching ----
  // Compare only axes where BOTH the voter and candidate have a value.
  function compare(cand) {
    var used = 0, sumSq = 0, rows = [];
    AXES.forEach(function (a) {
      var c = cand.scores ? cand.scores[a.key] : null;
      var v = voter[a.key];
      var shared = (c != null && v != null);
      if (shared) { sumSq += (c - v) * (c - v); used += 1; }
      rows.push({ axis: a, c: c, v: v, shared: shared });
    });
    var rms = used ? Math.sqrt(sumSq / used) : null;
    // Friendly agreement %: max per-axis gap is 9, so rms in [0,9] -> [100%,0%].
    var pct = used ? Math.round(100 * (1 - rms / 9)) : null;
    return { used: used, rms: rms, pct: pct, rows: rows };
  }

  function evidenceCount(cand) {
    var seen = {};
    (cand.stances || []).forEach(function (s) {
      (s.evidence || []).forEach(function (e) { seen[e] = true; });
    });
    return Object.keys(seen).length;
  }

  function nonNullAxes(cand) {
    var n = 0;
    AXES.forEach(function (a) { if (cand.scores && cand.scores[a.key] != null) n += 1; });
    return n;
  }

  // Low-evidence rule (from the report): flag if confidence is low/none, or
  // fewer than 3 non-null axes, or only one underlying evidence source.
  function lowEvidence(cand) {
    if (cand.confidence === "low" || cand.confidence === "none") return true;
    if (nonNullAxes(cand) < 3) return true;
    if (evidenceCount(cand) <= 1 && nonNullAxes(cand) > 0) return true;
    return false;
  }

  var axisByKey = {};
  AXES.forEach(function (a) { axisByKey[a.key] = a; });

  // ---- rendering: controls ----
  function buildOffices() {
    var sel = $("pot-office");
    sel.appendChild(el("option", { value: "", text: "— choose an office —" }));
    (BALLOT.offices || []).forEach(function (o) {
      var n = CANDIDATES.filter(function (c) { return c.office === o; }).length;
      sel.appendChild(el("option", { value: o, text: o + " (" + n + ")" }));
    });
    sel.addEventListener("change", function () {
      currentOffice = sel.value;
      $("pot-axes").classList.toggle("show", !!currentOffice);
      render();
    });
  }

  function buildAxes() {
    var wrap = $("pot-axis-list");
    AXES.forEach(function (a) {
      var valId = "v_" + a.key, rngId = "r_" + a.key, skipId = "s_" + a.key;
      var row = el("div", { class: "pot-axis" }, [
        el("div", { class: "pot-axis-top" }, [
          el("label", { class: "pot-axis-name", "for": rngId, text: a.label }),
          el("span", { class: "pot-axis-val", id: valId, "aria-live": "polite", text: "5" })
        ]),
        (function () {
          var r = el("input", { type: "range", id: rngId, min: "1", max: "10", step: "1", value: "5",
            "aria-describedby": "ends_" + a.key });
          r.addEventListener("input", function () {
            voter[a.key] = Number(r.value);
            $(valId).textContent = r.value;
            $(valId).classList.remove("skipped");
            render();
          });
          return r;
        })(),
        el("div", { class: "pot-axis-ends", id: "ends_" + a.key }, [
          el("span", { text: "1 — " + a.low_label }),
          el("span", { text: a.high_label + " — 10" })
        ]),
        (function () {
          var lab = el("label", { class: "pot-skip" });
          var cb = el("input", { type: "checkbox", id: skipId });
          cb.addEventListener("change", function () {
            var r = $(rngId), out = $(valId);
            r.disabled = cb.checked;
            if (cb.checked) { voter[a.key] = null; out.textContent = "skipped"; out.classList.add("skipped"); }
            else { voter[a.key] = Number(r.value); out.textContent = r.value; out.classList.remove("skipped"); }
            render();
          });
          lab.appendChild(cb);
          lab.appendChild(document.createTextNode(" This issue doesn't matter to me"));
          return lab;
        })()
      ]);
      wrap.appendChild(row);
    });
  }

  // ---- rendering: results ----
  function axisRows(cmp) {
    var box = el("div", { class: "pot-axisrows" });
    cmp.rows.forEach(function (r) {
      var fillPct = r.c != null ? (r.c / 10) * 100 : 0;
      var youPct = r.v != null ? (r.v / 10) * 100 : null;
      var track = el("div", { class: "pot-track" }, [
        el("div", { class: "pot-fill", style: "width:" + fillPct + "%" })
      ]);
      if (youPct != null) track.appendChild(el("div", { class: "pot-you", style: "left:" + youPct + "%", title: "Your position" }));
      var num;
      if (r.c == null) num = el("span", { class: "ax-num", html: "<b>—</b> / you " + (r.v == null ? "—" : r.v) });
      else num = el("span", { class: "ax-num", html: "<b>" + r.c + "</b> / you " + (r.v == null ? "—" : r.v) });
      box.appendChild(el("div", { class: "pot-axisrow" + (r.shared ? "" : " muted") }, [
        el("span", { class: "ax-label", text: r.axis.label }), track, num
      ]));
    });
    return box;
  }

  function stanceBlock(cand) {
    if (!cand.stances || !cand.stances.length) return null;
    var box = el("div", { class: "pot-stances" });
    cand.stances.forEach(function (s) {
      var ax = axisByKey[s.axis];
      var p = el("p", { class: "pot-stance" }, [
        el("span", { class: "ax", text: (ax ? ax.label : s.axis) + ": " }),
        document.createTextNode(s.position)
      ]);
      if (s.evidence && s.evidence.length) p.appendChild(el("span", { class: "ev", text: "Evidence: " + s.evidence.join("; ") }));
      box.appendChild(p);
    });
    return box;
  }

  function confLabel(c) {
    return ({ high: "High evidence", medium: "Medium evidence", low: "Low evidence", none: "No usable evidence" })[c] || c;
  }

  function card(cand, cmp, rank) {
    var head = el("div", { class: "pot-card-head" }, [
      rank ? el("span", { class: "pot-card-rank", text: String(rank), "aria-label": "rank " + rank }) : null,
      el("h3", { class: "pot-card-name", text: cand.name }),
      (cmp && cmp.pct != null)
        ? el("div", { class: "pot-card-match" }, [
            el("div", { class: "pot-match-pct", text: cmp.pct + "%" }),
            el("div", { class: "pot-match-sub", text: "agreement · " + cmp.used + " of " + AXES.length + " issues" })
          ])
        : null
    ]);

    var badges = el("div", { class: "pot-badges" }, [
      el("span", { class: "pot-badge conf-" + cand.confidence, text: confLabel(cand.confidence) })
    ]);
    if (cand.status === "withdrawn") badges.appendChild(el("span", { class: "pot-badge withdrawn", text: "Withdrawn — still on ballot" }));
    if (lowEvidence(cand) && cand.status !== "withdrawn") badges.appendChild(el("span", { class: "pot-badge flag", text: "Read the evidence before trusting this" }));

    var kids = [head, badges];
    if (cmp && cmp.used > 0) kids.push(axisRows(cmp));
    var st = stanceBlock(cand);
    if (st) kids.push(st);
    if (cand.notes) kids.push(el("p", { class: "pot-notes", text: cand.notes }));

    return el("div", { class: "pot-card" + (cmp && cmp.used > 0 ? "" : " dim") }, kids);
  }

  function render() {
    var out = $("pot-results");
    out.innerHTML = "";
    if (!currentOffice) {
      out.appendChild(el("p", { class: "pot-results-empty", text: "Pick an office above to see how the candidates line up with you." }));
      return;
    }

    var field = CANDIDATES.filter(function (c) { return c.office === currentOffice; });
    var scored = [], unscored = [], withdrawn = [];
    field.forEach(function (c) {
      if (c.status === "withdrawn") { withdrawn.push(c); return; }
      if (nonNullAxes(c) > 0) scored.push(c); else unscored.push(c);
    });

    var anyVoterAxis = AXES.some(function (a) { return voter[a.key] != null; });

    var ranked = scored.map(function (c) { return { c: c, cmp: compare(c) }; });
    // Rank by closeness (rms asc); ties broken by more shared axes, then name.
    ranked.sort(function (x, y) {
      var xr = x.cmp.used ? x.cmp.rms : Infinity, yr = y.cmp.used ? y.cmp.rms : Infinity;
      if (xr !== yr) return xr - yr;
      if (x.cmp.used !== y.cmp.used) return y.cmp.used - x.cmp.used;
      return x.c.name.localeCompare(y.c.name);
    });

    // header line
    out.appendChild(el("p", { class: "pot-help", html:
      "<strong>" + esc(currentOffice) + "</strong> — " + scored.length + " scored, " +
      unscored.length + " not yet scored" + (withdrawn.length ? ", " + withdrawn.length + " withdrawn" : "") + "." }));

    if (!anyVoterAxis) {
      out.appendChild(el("p", { class: "pot-disclaimer", html:
        "You marked every issue as not mattering, so there is nothing to match on. Un-skip at least one issue above." }));
    }

    out.appendChild(el("p", { class: "pot-legend" }, [
      el("span", { html: '<span class="sw acc"></span>Candidate position' }),
      el("span", { html: '<span class="sw you"></span>Your position' })
    ]));

    var rank = 0;
    ranked.forEach(function (r) {
      rank += 1;
      out.appendChild(card(r.c, r.cmp, r.cmp.used ? rank : null));
    });

    if (unscored.length) {
      out.appendChild(el("div", { class: "pot-section-label", text: "On the ballot — not enough public record to score" }));
      unscored.forEach(function (c) { out.appendChild(card(c, null, null)); });
    }
    if (withdrawn.length) {
      out.appendChild(el("div", { class: "pot-section-label", text: "Withdrawn (still printed on the ballot — not scored)" }));
      withdrawn.forEach(function (c) { out.appendChild(card(c, null, null)); });
    }
  }

  function esc(s) { return String(s).replace(/[&<>]/g, function (m) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[m]; }); }

  // ---- init ----
  function init() {
    if (!AXES.length || !CANDIDATES.length) {
      $("pot-results").appendChild(el("p", { class: "pot-results-empty", text: "Candidate data did not load." }));
      return;
    }
    buildOffices();
    buildAxes();
    var btn = $("pot-run");
    if (btn) btn.addEventListener("click", function () {
      render();
      var r = $("pot-results");
      if (r) r.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    var reset = $("pot-reset");
    if (reset) reset.addEventListener("click", function () {
      AXES.forEach(function (a) {
        voter[a.key] = 5;
        var rng = $("r_" + a.key), out = $("v_" + a.key), sk = $("s_" + a.key);
        if (rng) { rng.value = "5"; rng.disabled = false; }
        if (out) { out.textContent = "5"; out.classList.remove("skipped"); }
        if (sk) sk.checked = false;
      });
      render();
    });
    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
