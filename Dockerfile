# Works with both Docker and Apple's `container` (see the Makefile).

# --- Build the web app ---------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- Runtime: API server + built app on one port --------------------------
FROM node:24-alpine
ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
# The server shares validation/types with the web app.
COPY src/lib ./src/lib
# Old audit log files from earlier versions are imported from here on start.
RUN mkdir -p /app/logs/audit && chown -R node:node /app/logs
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3001/api/health || exit 1
CMD ["node_modules/.bin/tsx", "server/index.ts"]
