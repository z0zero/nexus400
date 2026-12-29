# syntax=docker/dockerfile:1
# Build context is the repository root, because the pages contain the contract, the committed evidence and the sources they quote.

FROM node:22-alpine AS build
WORKDIR /workspace/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY contracts /workspace/contracts
COPY evidence /workspace/evidence
COPY native/ibmi /workspace/native/ibmi
COPY server/src/main /workspace/server/src/main
COPY web ./
# Fixed at build time: these pages know no simulation to fall back to.
RUN VITE_NEXUS_MODE=reference npx vite build

FROM nginx:1.31-alpine
RUN rm -rf /etc/nginx/conf.d /docker-entrypoint.d /usr/share/nginx/html
COPY deploy/web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /workspace/web/dist /srv/web
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --start-interval=1s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
ENTRYPOINT ["nginx", "-g", "daemon off;"]
