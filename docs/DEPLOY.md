# Deploying politics.of.today

This site is a **client-only** app, so the deployable artifact is just static
files. There are two layers: what runs the bytes (local now, ingress later) and
what maps the domain to it.

## TL;DR

- **Local / now:** `elder serve.ldr` (lib/apie) serves it on a port, or
  `elder build.ldr` writes a self-contained `dist/` that any static server (or
  the host Apache) can serve. Both are verified end-to-end (`test/match_app.mjs`).
- **Production:** the eons pattern is Cloudflare (orange-cloud) → `eons.network`
  origin → cluster ingress (host-match) → upstream. For a static client-only app
  the upstream is just a static file server pointed at `dist/`. The DNS/ingress
  wiring is infra-gated (the eons hosting chain is still being stood up).

## 1. Run it locally (lib/apie)

```bash
cd web/site/politics.of.today
PORT=8088 ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./serve.ldr
# http://127.0.0.1:8088/
```

`serve.ldr` builds both HTML documents once at boot and serves `/`,
`/methodology`, `/health`, `/robots.txt`, `/sitemap.xml`. It holds no state.

## 2. Build the static site

```bash
ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./build.ldr
# dist/index.html, dist/methodology/index.html, dist/robots.txt, dist/sitemap.xml
```

`dist/index.html` inlines all CSS, JS, and the candidate data — no external
requests — so it works from `file://`, any CDN, nginx, or Apache. To serve it
behind the host Apache that already listens on :80, point a vhost `DocumentRoot`
at this `dist/` (and map `/methodology` → `methodology/index.html`, which the
directory layout already provides).

## 3. Production: Kubernetes (copies oribefiring)

The concrete manifests live in **`deployment/`** — see `deployment/README.md`.
They copy the `oribefiring.com` edge pattern (Namespace + Service + Ingress +
cert-manager TLS for the host + `www`) but serve the static site from **stock
nginx out of a ConfigMap** — no custom image, no registry, and (since this app
is client-only) no Constellatus/TruckeefS/secrets/volumes. The ingress matches
the eons cloud stack: `ingressClassName: traefik` + cert-manager `letsencrypt`.

```bash
elder ./build.ldr                                # -> dist/
elder ./deployment/render-configmaps.ldr         # -> deployment/configmaps.yaml
kubectl apply -f deployment/                      # workload + configmaps; dry-run-validated
```

Mirrors how `oribefiring.com` reaches its upstream today (see
`exe/facetfactory/deployment/oribefiring.k8s.yaml`,
`fun/cloud/eons-site/`, and the Cloudflare build under `infra/cloud/`):

1. **DNS / edge (Cloudflare):** `politics.of.today` → `CNAME eons.network`
   (proxied / orange-cloud), optional `www`, and `_acme-origin.politics.of.today
   → acme.eons.network` for the origin cert.
2. **Ingress:** a host-match route for `politics.of.today` → the upstream. For a
   static deploy the upstream is a static file server serving `dist/`; no
   FacetFactory/Constellatus/TruckeefS tenant is required.
3. **TLS:** terminated at the edge/ingress, never in the app.

All three are gated on the eons hosting chain being live (`git.infrastructure.tech`
and the stellarforge → hive → aethernet → eos chain were down at build time).
Until then, the local server / `dist/` build is the working deliverable, and this
is the documented path to flip on when infra returns.

## Why apie and not FacetFactory's page pipeline

FacetFactory was the first-choice tool, and the site boots cleanly as an FF
code/static-mode app (tenant created, release published). But FF's
published/layout render **drops large inline block bodies**. This is documented
in FF's own source — `exe/facetfactory/pkg/facetfactory/internal/runtime_core.ldr:2444-2450`:

> the eval()-based loader doesn't preserve every prop (e.g. compat_body's `body`
> HTML round-trips as an empty record **at scale**)

This app is a single ~55 KB self-contained document (inline CSS + JS + a 28 KB
candidate dataset), which is exactly that "at scale" case: FF served the page
shell and `<title>` but an empty `<main>`, with a clean (error-free) validation
report. See `docs/upstream/BUG_FACETFACTORY_LARGE_INLINE_BLOCK_BODY_DROPPED.md`.

lib/apie — explicitly the sanctioned alternative for this task — returns the
body verbatim with no size limit, via a single terminal preprocessor. It is the
correct tool for one large self-contained SPA, so it is what `serve.ldr` uses.

**If you still want it on the FacetFactory platform:** FF's `register_routes`
custom-handler path relays a handler's `body` verbatim (no layout round-trip,
no size limit), so an FF entrypoint could `register_routes("map", handler)` and
serve the full document from the handler — with the caveat that registered
routes cannot own `/` (reserved), so root would need a small redirect page or a
composite preprocessor that serves `/` directly and delegates the rest to
`facetfactory/router`. Not needed for the static deploy, but available if the
site should live inside an FF tenant later.
