FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vizkit/package.json ./vizkit/
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY vizkit ./vizkit
COPY shared ./shared
COPY server ./server
COPY web ./web
COPY data ./data
COPY scripts ./scripts
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
# npm ci needs the workspace's package.json. Its code is already bundled into dist.
COPY package.json package-lock.json ./
COPY vizkit/package.json ./vizkit/
# Then npm goes: the app only runs node, and what npm carries with it is otherwise ours to keep patched.
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
# The in-memory database is WebAssembly. Without this flag, optimizing it takes over 1 GB for a moment, and the container is killed.
# Node gives itself about half of a 512 MB container for objects, which a few large uploads at once can use up. Much more than this,
# and the container itself runs out: at 384 it was killed under the same load.
CMD ["node", "--liftoff-only", "--max-old-space-size=320", "dist/server/index.js"]
