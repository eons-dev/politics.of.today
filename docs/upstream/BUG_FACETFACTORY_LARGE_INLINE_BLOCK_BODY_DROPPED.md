# FacetFactory drops large inline block bodies on published render (silently)

**Owning repo:** `exe/facetfactory` (atlas)
**Found by:** politics.of.today site build, 2026-06-02
**Severity:** medium — silent content loss with a clean validation report

## Summary

A code/static-mode app whose page carries a large inline `compat_body` (or
`html`) block body renders with an **empty `<main>`** — the page shell, `<head>`,
`<title>`, SEO meta, sitemap, and robots are all correct, but the block body is
gone. No error, no warning: the publish validation report says
`{"error_count":0,"ok":true,"page_count":2}`.

## Observed behavior

`app.ldr` (code/static mode) defines one component
(`renderer_kind := "compat_body"`) and a page whose block `props.body` is a
~55 KB self-contained document (inline `<style>` + app markup + a `<script>`
with a ~28 KB JSON data literal + a `<script>` of app logic).

- `FACET_FACTORY_MODE=code`: `GET /` → 404 `{"message":"no published release"}`
  (expected — code mode doesn't auto-publish).
- `FACET_FACTORY_MODE=static`: boots, applies the app (`Pages: 2`), auto-publishes
  a release, `GET /` → 200 — but the served/published `index.html` is ~5.5 KB:
  the `<head>` + `ff-cond-runtime` script + an **empty body region**. The 55 KB
  block body is absent. `_validation.json` reports `error_count: 0`,
  `warning_count: 0`.

Putting the body in the page's `data.body` vs. directly in the layout-doc block
`props.body` makes no difference; both drop.

A small body (the static-site example's `"Hello from code"`) renders fine, so
this is size-dependent, not a wiring problem.

## Likely root cause (from FF's own source)

`pkg/facetfactory/internal/runtime_core.ldr:2444-2450`, in
`rendered_page_html_for_state`, already documents the mechanism:

```
// CRITICAL: ... the eval()-based loader doesn't preserve every prop
// (e.g. compat_body's `body` HTML round-trips as an empty record
// at scale). Build a local override record instead ...
```

The renderer prefers a file-backed layout tree
(`prefer_file_tree := true` → `fflm_load_page_tree_from_state`), and that
`eval()`-based round-trip loses large `body` props — so at scale the block body
becomes an empty record and renders to nothing.

## Reproduction

```bash
# Define an app.ldr with one compat_body page whose props.body is a ~50KB+
# inline HTML+JS document, then:
FACET_FACTORY_MODE=static FACET_FACTORY_PORT=8088 \
  FACET_FACTORY_STATE_ROOT=/tmp/x/state FACET_FACTORY_MEDIA_ROOT=/tmp/x/media \
  FACET_FACTORY_PUBLISH_ROOT=/tmp/x/publish FACET_FACTORY_AUTO_BOOTSTRAP=false \
  ELDER_PACKAGE_ROOT=$HOME/.eons/packages elder ./app.ldr &
curl -s localhost:8088/ | wc -c   # ~5.5KB shell, body missing
```

## Expected behavior

Either preserve large `body` props through the file-tree round-trip (the code
comment says to "build a local override record instead" — apply that on the
render path), **or** fail loudly: a `413`/validation warning naming the dropped
block beats a clean report with missing content. Silent loss with `ok:true` is
the worst outcome for a deploy pipeline.

## Workaround used by this site

Serve the app via **lib/apie** (`serve.ldr`) instead of FF's page pipeline —
apie returns the body verbatim with no size limit. FF's `register_routes`
custom-handler path (verbatim relay, no layout round-trip) would also avoid this,
at the cost of root (`/`) being a reserved prefix. See `../DEPLOY.md`.

## Related

Adjacent oribefiring reports on FF body limits:
`web/site/oribefiring.com/docs/upstream/BUG_FACETFACTORY_LAYOUT_DOC_BODY_LIMIT.md`
(API body-size limit) and `BUG_FACETFACTORY_STATIC_PUBLISH_STRING_LENGTH.md`.
This is a distinct, render-side path (in-process app_def, not an HTTP POST).
