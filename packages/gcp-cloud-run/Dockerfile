# Xuemint Studio render service on Google Cloud Run (BM13).
# Build context is the repository root:
#   docker build -f packages/gcp-cloud-run/Dockerfile -t xuemint-cloud-run .
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/*

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY packages ./packages
COPY scripts ./scripts

RUN pnpm install --frozen-lockfile && pnpm typecheck

ENV XUEMINT_FFMPEG=ffmpeg \
    XUEMINT_FFPROBE=ffprobe \
    PORT=8080

EXPOSE 8080

CMD ["node", "packages/gcp-cloud-run/dist/main.js"]
