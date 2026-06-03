# politics.of.today — Reno & Washoe Candidate Issue Map

An independent, source-based **candidate matcher** for the June 9, 2026 Washoe
County ballot (Reno, Sparks, and Washoe County School District races). Visitors
set where they stand on seven issue axes, pick a race, and see which candidates
line up with them — with the evidence behind every score and honest blanks where
the public record is too thin to judge.

It is a **client-only** web app: all matching runs in the visitor's browser. No
accounts, no per-request state, nothing stored or sent anywhere.

## Purpose and scope

- **Owns:** the issue-map web app for the Reno/Washoe June 9, 2026 ballot — the
  candidate dataset, the matching UI, the methodology page, and the build/serve
  tooling that turns them into a site at `https://politics.of.today`.
- **Does not own:** the candidate research itself (it is distilled from the
  cited passes under `docs/research/`), the FacetFactory / apie runtimes, or the
  edge/DNS/ingress that fronts the public domain (see `docs/DEPLOY.md`).
- **Not an endorsement, not official.** Scores are analytic estimates from public
  statements; this is not a campaign, party, or election-authority tool.

## Local structure

```
politics.of.today/
├── serve.ldr                 # lib/apie server — the running web app
├── build.ldr                 # renders the static dist/ tree for deployment
├── lib/assemble.ldr          # shared: builds the two full HTML documents
├── data/candidates.ldr       # Elder source of truth: axes, offices, 45 candidates
├── assets/
│   ├── ballot.css            # neutral, accessible civic styling
│   ├── match.js              # in-browser matching logic
│   ├── app.html              # home-page body (the matcher UI)
│   └── methodology.html      # methodology page body
├── test/match_app.mjs        # headless-Chrome end-to-end test (no test deps)
├── docs/DEPLOY.md            # hosting + deploy story; FacetFactory notes
├── docs/upstream/            # bug reports for upstream repos (FacetFactory)
└── docs/research/            # the cited research passes the dataset is distilled from
```

The candidate data is **Elder** (`data/candidates.ldr`) per the eons Elder-native
principle; it is serialized to JSON only at the browser boundary.

## Prerequisites

- `elder` on `PATH` (`/usr/local/bin/elder`).
- The `elder/web` (apie) and `io/*` packages resolvable via
  `ELDER_PACKAGE_ROOT` (`/home/sceon/.eons/packages` works on this host).
- `node` + a Chromium/Chrome binary for the e2e test (optional).

## Build commands

Render the self-contained static site to `dist/`:

```bash
cd web/site/politics.of.today
ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./build.ldr
# -> dist/index.html, dist/methodology/index.html, dist/robots.txt, dist/sitemap.xml
```

`dist/index.html` is a single self-contained document (inline CSS + JS + data);
it runs from `file://` or any static web server with no external requests.

## Run commands

Serve locally with lib/apie:

```bash
cd web/site/politics.of.today
PORT=8088 ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./serve.ldr
# -> http://127.0.0.1:8088/
```

Routes: `/` (matcher), `/methodology`, `/health`, `/robots.txt`, `/sitemap.xml`.
Health check: `curl http://127.0.0.1:8088/health` → `{"ok":true,...}`.

## Test commands

End-to-end test in real headless Chrome (drives the UI, checks rankings, null
and withdrawn handling, and that no JS errors fire). Start the server first:

```bash
PORT=8088 elder ./serve.ldr &              # in one shell
BASE_URL=http://127.0.0.1:8088 node test/match_app.mjs   # in another
# -> PASS politics.of.today matcher (8 checks)
```

## Artifacts and paths

- `dist/` — generated static site (git-ignored; regenerate with `build.ldr`).
- The apie server holds no state; it builds both documents once at boot.

## Common failure modes

1. **`E_FSTRING_*` at boot** — a double-quoted Elder string literal containing
   `{`/`}` was parsed as an f-string. Use raw single-quoted `'...'` strings for
   any literal with braces (asset files read at runtime are unaffected).
2. **A page renders truncated / only its first line** — multi-line `a + b + c`
   across newlines does not concatenate in Elder (newline = statement end).
   Build strings incrementally (`out = out + "..."`). See `lib/assemble.ldr`.
3. **All routes but `/` 404** — apie hands the request `path` without a leading
   slash; `serve.ldr`'s `normalize_path` adds it back.
4. **Empty body when served via FacetFactory pages** — FF's published/layout
   render drops large inline block bodies. This app is served via apie instead;
   see `docs/DEPLOY.md` and `docs/upstream/`.
5. **`elder` can't resolve `elder/web`** — set `ELDER_PACKAGE_ROOT`.

## Updating the data

Edit `data/candidates.ldr` (the source of truth), then re-run `build.ldr` and/or
restart `serve.ldr`. Keep the scoring contract: axis scores are 1–10, `none`
means "no reliable evidence" (never a fabricated 5), and `status := "withdrawn"`
candidates are listed but never scored. See `/methodology` and the report.

## RFC and bug routing

Upstream bugs found while building this site go in `docs/upstream/` and route to
the owning repo's lead (FacetFactory → atlas; apie → wren), per AGENTS.md §4/§8.

## Hosting

See `docs/DEPLOY.md` for the local-runnable path and the production
Cloudflare → ingress → upstream path for `https://politics.of.today`.
