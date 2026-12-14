FROM node:24-bookworm-slim

# ffmpeg/ffprobe inspect video subtitle streams and extract/write subtitle files.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# The app has no runtime npm dependencies; only the source is needed.
COPY package.json ./
COPY src ./src

RUN mkdir -p /data && chown -R node:node /app /data

ENV NODE_ENV=production \
    PORT=5760 \
    DATA_DIR=/data

VOLUME /data
EXPOSE 5760

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 5760) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server/index.js"]
