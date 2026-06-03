# Deploying politics.of.today to Kubernetes

Copies the `oribefiring.com` deployment pattern
(`exe/facetfactory/deployment/oribefiring.k8s.yaml`): a Namespace + Deployment +
Service + nginx Ingress with cert-manager TLS for `<domain>` + `www`. The
difference is the **workload**: oribefiring runs a FacetFactory pod backed by
Constellatus + TruckeefS because it's a dynamic CMS. politics.of.today is
**client-only**, so the pod is just nginx serving the elder-built static `dist/`
— no Constellatus, no TruckeefS, no secrets, no volumes.

## Files

| File | What |
|---|---|
| `Dockerfile` | nginx-unprivileged image serving `dist/` (non-root, :8080) |
| `nginx.conf` | static-serve config: clean URLs, `/health`, gzip, cache + security headers |
| `politics.of.today.k8s.yaml` | Namespace + Deployment(2 replicas) + Service(80→8080) + Ingress(TLS) |

## 1. Build the image

The image bakes in the static build, so build `dist/` first (eons-native), then
the image:

```bash
cd web/site/politics.of.today
ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./build.ldr          # -> dist/
docker build -f deployment/Dockerfile -t eons/politics-of-today:latest .
docker push <registry>/eons/politics-of-today:latest                     # registry the cluster can pull
```

(Update `image:` in the manifest to the pushed `<registry>/...` tag.)

## 2. DNS (Cloudflare)

Mirror oribefiring's records (the `CNAME → eons.network` is what makes the
cluster serve it):

```
politics.of.today          CNAME  eons.network        (proxied / orange-cloud)
www.politics.of.today      CNAME  eons.network        (proxied)
_acme-origin.politics.of.today  CNAME  acme.eons.network   (DNS-only, for the origin cert)
```

## 3. Apply

```bash
kubectl apply -f deployment/politics.of.today.k8s.yaml
kubectl -n politics-of-today rollout status deploy/politics-of-today
kubectl -n politics-of-today get ingress    # confirm the cert is issued + hosts bound
```

Validate locally first (offline schema check — no cluster needed):

```bash
kubectl apply --dry-run=client -f deployment/politics.of.today.k8s.yaml
```

## Cluster assumptions (override as needed)

- **Ingress class:** the manifest uses `ingressClassName: nginx` to match
  `oribefiring.k8s.yaml`. If the live cluster runs **Traefik** (the
  `fun/cloud/eons-site` default), set `ingressClassName: traefik` and remove the
  `nginx.ingress.kubernetes.io/*` annotations.
- **cert-manager** with a `letsencrypt-prod` ClusterIssuer (or edit the
  `cert-manager.io/cluster-issuer` annotation / manage TLS externally).
- The cluster is **hostPath-only (no PVCs)** per the eons-site README — fine
  here, since this workload is stateless and needs no storage.

## Why not `fun/cloud/eons-site`?

That one-shot renderer composes TruckeefS + a per-tenant Constellatus + a
FacetFactory pod — the right stack for a dynamic FF site, but all dead weight for
a static client-only app (and FF's page pipeline can't host this app's large
inline body anyway; see `../docs/upstream/`). This standalone manifest is the
minimal correct deployment.

## Updating the live site

Edit `data/candidates.ldr` → `elder build.ldr` → rebuild + push the image →
`kubectl -n politics-of-today rollout restart deploy/politics-of-today`.
