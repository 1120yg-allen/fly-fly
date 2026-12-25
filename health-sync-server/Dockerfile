# 健康紀錄同步伺服器（含 App 網頁）。在 repo 根目錄建置：
#   docker build -f health-sync-server/Dockerfile -t health-sync .
#   docker run -d -p 8787:8787 -v health-data:/data health-sync
FROM node:22.12.0-alpine3.21
WORKDIR /app
COPY health-sync-server/server.js ./server.js
COPY health-tracker ./www
ENV PORT=8787 HOST=0.0.0.0 DATA_DIR=/data STATIC_DIR=/app/www
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "server.js"]
