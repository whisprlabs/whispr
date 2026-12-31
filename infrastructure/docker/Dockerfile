FROM node:26-slim AS build
WORKDIR /whispr
RUN npm install --global pnpm@12.31.0
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @whispr/web build

FROM node:26-slim AS install
WORKDIR /whispr
RUN npm install --global pnpm@12.31.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages packages
COPY apps/server apps/server
RUN pnpm install --prod --frozen-lockfile --filter @whispr/server...

FROM node:26-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4600 BLOB_DIR=/data/blobs WEB_DIR=/whispr/apps/web/dist
WORKDIR /whispr
COPY --from=install /whispr .
COPY --from=build /whispr/apps/web/dist apps/web/dist
RUN mkdir -p /data/blobs && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4600/readyz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/server/src/main.ts"]
