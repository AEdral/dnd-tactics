# Behold: the Node server (no dependencies) serves the game, the WebSocket rooms and the DM's tools.
FROM node:22-alpine

WORKDIR /app

COPY package.json server.js servers.json ./
COPY lib ./lib
COPY public ./public
COPY scenarios ./scenarios
COPY examples ./examples

# everything that changes lives in /data (one volume): DM accounts and library, saved games, the 5etools cache,
# and the art pack (Forgotten Adventures tokens / map assets are not in the image: copy them into /data/assets)
ENV PORT=80 \
    LIBRARY_DIR=/data/library \
    SAVES_DIR=/data/saves \
    CACHE_DIR=/data/cache \
    ASSETS_DIR=/data/assets
RUN mkdir -p /data/library /data/saves /data/cache /data/assets
VOLUME /data

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=60s CMD wget -qO- http://127.0.0.1/health || exit 1

CMD ["node", "server.js"]
