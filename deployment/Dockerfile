# politics.of.today — static site image.
#
# The site is client-only, so the image is just nginx serving the elder-built
# dist/ tree. Build dist/ first (eons-native), then build the image:
#
#   cd web/site/politics.of.today
#   ELDER_PACKAGE_ROOT=/home/sceon/.eons/packages elder ./build.ldr
#   docker build -f deployment/Dockerfile -t eons/politics-of-today:latest .
#   # push to a registry the cluster can pull from, then `kubectl apply` the manifest.
#
# nginx-unprivileged runs as non-root and listens on 8080 by default, which
# matches the k8s securityContext (runAsNonRoot) and the Service targetPort.

FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY deployment/nginx.conf /etc/nginx/conf.d/default.conf
COPY dist/ /usr/share/nginx/html/

EXPOSE 8080
