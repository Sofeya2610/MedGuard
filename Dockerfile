# One image: the API, the built web app and the database tools.
FROM node:24-bookworm-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

# --ignore-scripts: better-sqlite3 ships a ready binary, but npm would still try to compile it from source
FROM manifests AS build
RUN npm ci --ignore-scripts
COPY shared shared
COPY server server
COPY client client
RUN npm run build

FROM manifests AS deps
RUN npm ci --omit=dev --ignore-scripts -w @medguard/api -w @medguard/shared

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app ./
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/client/dist client/dist
COPY server/scripts server/scripts
# the volume mounted here inherits this owner, so the app does not need root
RUN mkdir -p server/data && chown node:node server/data
WORKDIR /app/server
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/server.js"]
