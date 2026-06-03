# Deploying politics.of.today to Kubernetes

Copies the `oribefiring.com` edge pattern (Namespace + Service + Ingress with
cert-manager TLS for `<domain>` + `www`), adapted for a **static client-only**
app served by **stock nginx** out of a **ConfigMap** — no custom image, no
registry, no Constellatus/TruckeefS/secrets/volumes. The ingress matches the
eons cloud stack: `ingressClassName: traefik` + `cert-manager.io/cluster-issuer:
letsencrypt` (same as `fun/cloud/facetfactory` renders).

## Files

| File | What |
|---|---|
| `politics.of.today.k8s.yaml` | Namespace + Deployment (2× stock `nginx-unprivileged`, ConfigMap-mounted) + Service (80→8080) + Ingress (traefik, TLS) |
| `configmaps.yaml` | **Generated** — `pot-site` (the pages, flat keys) + `pot-nginx` (`nginx.conf`) |
| `nginx.conf` | static-serve config: clean URLs (`/methodology` → `methodology.html`), `/health`, gzip, security headers |
| `render-configmaps.ldr` | regenerates `configmaps.yaml` from the built `dist/` (uses `kubectl create configmap --from-file`) |

## Deploy

```bash
cd web/site/politics.of.today
ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./build.ldr            # -> dist/
elder ./deployment/render-configmaps.ldr                                   # -> deployment/configmaps.yaml
kubectl apply -f deployment/                                               # applies workload + configmaps
kubectl -n politics-of-today rollout status deploy/politics-of-today
kubectl -n politics-of-today get ingress                                   # confirm cert issued + hosts bound
```

`configmaps.yaml` is committed, so a plain `kubectl apply -f deployment/` works
without the render step — only re-render when `data/candidates.ldr` changes.

Validate locally first (offline, no cluster needed):

```bash
kubectl apply --dry-run=client -f deployment/configmaps.yaml -f deployment/politics.of.today.k8s.yaml
```

## DNS (Cloudflare)

The `CNAME → eons.network` is what makes the cluster serve it — mirror oribe:

```
politics.of.today               CNAME  eons.network        (proxied / orange-cloud)
www.politics.of.today           CNAME  eons.network        (proxied)
_acme-origin.politics.of.today  CNAME  acme.eons.network    (DNS-only, origin cert)
```

## Updating the live site

```bash
# edit data/candidates.ldr, then:
elder ./build.ldr && elder ./deployment/render-configmaps.ldr
kubectl apply -f deployment/configmaps.yaml
kubectl -n politics-of-today rollout restart deploy/politics-of-today   # pods reload the ConfigMap
```

## Cluster assumptions

- **Ingress:** `ingressClassName: traefik` + a `letsencrypt` cert-manager
  ClusterIssuer (the eons cloud-stack defaults; confirmed in
  `fun/cloud/facetfactory`). Edit if your cluster differs.
- **hostPath-only (no PVCs)** per the eons-site README — irrelevant here; this
  workload is stateless and stores nothing.
- The `nginxinc/nginx-unprivileged:1.27-alpine` image must be pullable by the
  cluster (it's a public image; mirror into your registry if the cluster is
  air-gapped).

## Why not a dedicated image or `fun/cloud/eons-site`?

A 71 KB static site doesn't need a private image (the ConfigMap holds the whole
site with room to spare under the 1 MB limit) or the eons-site renderer's
TruckeefS + Constellatus + FacetFactory stack (FF can't host this app's large
inline body anyway — see `../docs/upstream/`). ConfigMap + stock nginx is the
minimal correct deploy.

## Verification status

`kubectl --dry-run=client` validates all six resources. The ConfigMap generation
+ flat-key layout are verified; nginx-in-container serving was not run-tested
locally (the box's docker daemon can't pull/run images in this restricted
environment), but the `try_files` config is standard — the first cluster apply
is the live test.
