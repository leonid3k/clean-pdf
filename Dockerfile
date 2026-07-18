# Официальный Playwright-образ: Ubuntu 24.04 + Chromium и все системные зависимости.
# Версия строго совпадает с npm-пакетом playwright в package.json.
FROM mcr.microsoft.com/playwright:v1.61.1-noble

ENV NODE_ENV=production \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PORT=3000 \
    DATABASE_PATH=/app/data/clean-pdf.db

# ghostscript — опциональное сжатие больших PDF (фотоблоги), см. PDF_COMPRESS_MB
# make/g++/python3 — сборка better-sqlite3, если prebuild-бинарь недоступен
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ghostscript python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY scripts ./scripts
COPY templates ./templates

RUN mkdir -p /app/data && chown -R pwuser:pwuser /app/data
USER pwuser

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npx", "tsx", "src/index.ts"]
