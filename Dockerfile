# webPrint server: the web app plus a small API that forwards print jobs to a
# CUPS queue (see server/index.mjs). Pair it with the CUPS image in
# docker/cups/ (docker/compose.yaml runs both).

# ---- build the app (on the build machine's own architecture) ----
FROM --platform=$BUILDPLATFORM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm test && npm run build

# ---- runtime ----
FROM node:22-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends cups-client tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/dist ./dist
COPY server ./server
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER node
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/index.mjs"]
