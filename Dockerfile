FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY index.html tsconfig.json vite.config.ts server.ts ./
COPY public ./public
COPY src ./src

ARG GIT_COMMIT=""
ARG BUILT_AT=""

RUN npm run build \
  && node -e 'const fs=require("node:fs");const pkg=JSON.parse(fs.readFileSync("package.json","utf8"));const commit=(process.env.GIT_COMMIT||"").trim()||null;const builtAt=(process.env.BUILT_AT||"").trim()||new Date().toISOString();fs.writeFileSync("/app/dist/build-info.json",JSON.stringify({schemaVersion:1,service:"nexpharma",version:pkg.version??null,commit,builtAt},null,2)+"\n");'

FROM node:22-bookworm-slim AS runtime

ARG GIT_COMMIT=""
LABEL org.opencontainers.image.revision="${GIT_COMMIT}"

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

COPY package.json ./
RUN npm install --no-audit --no-fund --omit=dev \
  && TSX_VER="$(node -e 'const p=require("./package.json");process.stdout.write((p.devDependencies&&p.devDependencies.tsx)||"^4.21.0")')" \
  && npm install --no-audit --no-fund --no-save "tsx@${TSX_VER}" \
  && mkdir -p /app/.nexpharma-state /app/.bionexus-data \
  && chown -R node:node /app

COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node server.ts ./server.ts
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=5 --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["./node_modules/.bin/tsx", "server.ts"]
