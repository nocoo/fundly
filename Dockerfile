FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
WORKDIR /app

COPY package.json bun.lock tsconfig.json tsconfig.scripts.json bunfig.toml ./
COPY src src
COPY scripts scripts
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/bun.lock* apps/web/
COPY apps/worker/bun.lock* apps/worker/

RUN bun install --frozen-lockfile \
  && bun install --frozen-lockfile --cwd apps/web \
  && bun install --frozen-lockfile --cwd apps/worker

COPY . .
# content/macro-daily/*.md is served from disk at runtime (see docs/17-MACRO-DAILY.md)
RUN bun run build:web

ENV NODE_ENV=production
ENV PORT=8080
ENV FUNDLY_SQLITE=/data/fundly.db
EXPOSE 8080
CMD ["bun", "run", "apps/worker/scripts/serve.ts"]
