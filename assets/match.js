/* politics.of.today — client-only candidate matcher.
   Reads window.__BALLOT__ = { axes, offices, candidates }.
   One global set of issue sliders; shows the best-match candidate in every race.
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

  // ---- voter state: one global set of preferences ----
  // voter[axisKey] = number 1..10, or null when the user marks the issue "skip".
  var voter = {};
  AXES.forEach(function (a) { voter[a.key] = 5; });

  var axisByKey = {};
  AXES.forEach(function (a) { axisByKey[a.key] = a; });

  // ---- matching: compare only axes where BOTH voter and candidate have a value ----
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
    var pct = used ? Math.round(100 * (1 - rms / 9)) : null;  // max per-axis gap is 9
    return { used: used, rms: rms, pct: pct, rows: rows };
  }

  function nonNullAxes(cand) {
    var n = 0;
    AXES.forEach(function (a) { if (cand.scores && cand.scores[a.key] != null) n += 1; });
    return n;
  }
  function evidenceCount(cand) {
    var seen = {};
    (cand.stances || []).forEach(function (s) { (s.evidence || []).forEach(function (e) { seen[e] = true; }); });
    return Object.keys(seen).length;
  }
  // Flag thin evidence (the report's rule): low/no confidence, <3 scored axes,
  // or only one underlying source.
  function lowEvidence(cand) {
    if (cand.confidence === "low" || cand.confidence === "none") return true;
    if (nonNullAxes(cand) < 3) return true;
    if (evidenceCount(cand) <= 1 && nonNullAxes(cand) > 0) return true;
    return false;
  }
  function confLabel(c) {
    return ({ high: "High evidence", medium: "Medium evidence", low: "Low evidence", none: "No usable evidence" })[c] || c;
  }
  function rankSort(x, y) {
    if (x.cmp.rms !== y.cmp.rms) return x.cmp.rms - y.cmp.rms;
    if (x.cmp.used !== y.cmp.used) return y.cmp.used - x.cmp.used;
    return x.c.name.localeCompare(y.c.name);
  }

  // ---- controls ----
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
          var r = el("input", { type: "range", id: rngId, min: "1", max: "10", step: "1", value: "5", "aria-describedby": "ends_" + a.key });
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

  // ---- result rendering ----
  function axisRows(cmp) {
    var box = el("div", { class: "pot-axisrows" });
    cmp.rows.forEach(function (r) {
      var track = el("div", { class: "pot-track" }, [
        el("div", { class: "pot-fill", style: "width:" + (r.c != null ? (r.c / 10) * 100 : 0) + "%" })
      ]);
      if (r.v != null) track.appendChild(el("div", { class: "pot-you", style: "left:" + (r.v / 10) * 100 + "%", title: "Your position" }));
      var num = el("span", { class: "ax-num", html: "<b>" + (r.c == null ? "—" : r.c) + "</b> / you " + (r.v == null ? "—" : r.v) });
      box.appendChild(el("div", { class: "pot-axisrow" + (r.shared ? "" : " muted") }, [
        el("span", { class: "ax-label", text: r.axis.label }), track, num
      ]));
    });
    return box;
  }

  // Stances + the citations behind each one — always shown for a scored candidate.
  function stanceBlock(cand) {
    if (!cand.stances || !cand.stances.length) return null;
    var box = el("div", { class: "pot-stances" });
    cand.stances.forEach(function (s) {
      var ax = axisByKey[s.axis];
      var p = el("p", { class: "pot-stance" }, [
        el("span", { class: "ax", text: (ax ? ax.label : s.axis) + ": " }),
        document.createTextNode(s.position)
      ]);
      if (s.evidence && s.evidence.length) p.appendChild(el("span", { class: "ev", text: "Sources: " + s.evidence.join("; ") }));
      box.appendChild(p);
    });
    return box;
  }

  function card(cand, cmp, rank, isBest) {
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

    var badges = el("div", { class: "pot-badges" });
    if (isBest) badges.appendChild(el("span", { class: "pot-badge best", text: "Your best match" }));
    badges.appendChild(el("span", { class: "pot-badge conf-" + cand.confidence, text: confLabel(cand.confidence) }));
    if (cand.status === "withdrawn") badges.appendChild(el("span", { class: "pot-badge withdrawn", text: "Withdrawn — still on ballot" }));
    if (lowEvidence(cand) && cand.status !== "withdrawn") badges.appendChild(el("span", { class: "pot-badge flag", text: "Read the evidence before trusting this" }));

    var kids = [head, badges];
    if (cmp && cmp.used > 0) kids.push(axisRows(cmp));
    var st = stanceBlock(cand);
    if (st) kids.push(st);
    if (cand.notes) kids.push(el("p", { class: "pot-notes", text: cand.notes }));

    return el("div", { class: "pot-card" + (cmp && cmp.used > 0 ? "" : " dim"), }, kids);
  }

  function raceSub(scored, unscored, withdrawn) {
    var bits = [scored + " scored"];
    if (unscored) bits.push(unscored + " not yet scored");
    if (withdrawn) bits.push(withdrawn + " withdrawn");
    return bits.join(" · ");
  }

  function raceBlock(office) {
    var field = CANDIDATES.filter(function (c) { return c.office === office; });
    var scored = [], unscored = [], withdrawn = [];
    field.forEach(function (c) {
      if (c.status === "withdrawn") withdrawn.push(c);
      else if (nonNullAxes(c) > 0) scored.push(c);
      else unscored.push(c);
    });
    var ranked = scored.map(function (c) { return { c: c, cmp: compare(c) }; })
      .filter(function (r) { return r.cmp.used > 0; })
      .sort(rankSort);

    var section = el("section", { class: "pot-race" }, [
      el("div", { class: "pot-race-head" }, [
        el("h3", { class: "pot-race-name", text: office }),
        el("span", { class: "pot-race-sub", text: raceSub(scored.length, unscored.length, withdrawn.length) })
      ])
    ]);

    if (!ranked.length) {
      section.appendChild(el("div", { class: "pot-norace",
        text: "No candidate in this race has enough public record to score against your issues yet." }));
      var extras = unscored.concat(withdrawn);
      if (extras.length) {
        var d0 = el("details", { class: "pot-more" }, [ el("summary", { text: "Candidates on the ballot here (" + extras.length + ")" }) ]);
        unscored.forEach(function (c) { d0.appendChild(card(c, null, null, false)); });
        withdrawn.forEach(function (c) { d0.appendChild(card(c, null, null, false)); });
        section.appendChild(d0);
      }
      return section;
    }

    // The best match for this race, front and center.
    section.appendChild(card(ranked[0].c, ranked[0].cmp, 1, true));

    var others = ranked.slice(1);
    var moreCount = others.length + unscored.length + withdrawn.length;
    if (moreCount > 0) {
      var d = el("details", { class: "pot-more" }, [ el("summary", { text: "Other candidates in this race (" + moreCount + ")" }) ]);
      var rank = 1;
      others.forEach(function (r) { rank += 1; d.appendChild(card(r.c, r.cmp, rank, false)); });
      if (unscored.length) {
        d.appendChild(el("div", { class: "pot-section-label", text: "Not enough public record to score" }));
        unscored.forEach(function (c) { d.appendChild(card(c, null, null, false)); });
      }
      if (withdrawn.length) {
        d.appendChild(el("div", { class: "pot-section-label", text: "Withdrawn (still on ballot)" }));
        withdrawn.forEach(function (c) { d.appendChild(card(c, null, null, false)); });
      }
      section.appendChild(d);
    }
    return section;
  }

  function render() {
    var out = $("pot-results");
    out.innerHTML = "";

    if (!AXES.some(function (a) { return voter[a.key] != null; })) {
      out.appendChild(el("p", { class: "pot-disclaimer",
        html: "You've marked every issue as not mattering, so there's nothing to match on. Un-skip at least one issue above." }));
      return;
    }

    out.appendChild(el("p", { class: "pot-legend" }, [
      el("span", { html: '<span class="sw acc"></span>Candidate position' }),
      el("span", { html: '<span class="sw you"></span>Your position' })
    ]));

    (BALLOT.offices || []).forEach(function (office) {
      out.appendChild(raceBlock(office));
    });
  }

  // ---- init ----
  function init() {
    if (!AXES.length || !CANDIDATES.length) {
      $("pot-results").appendChild(el("p", { class: "pot-results-empty", text: "Candidate data did not load." }));
      return;
    }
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
