FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS builder
WORKDIR /app

ARG BUN_CONFIG_REGISTRY=""

COPY package.json bun.lock tsconfig.json tsconfig.scripts.json bunfig.toml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/bun.lock* apps/web/
COPY apps/worker/bun.lock* apps/worker/

RUN if [ -n "$BUN_CONFIG_REGISTRY" ]; then export BUN_CONFIG_REGISTRY; fi; \
    bun install --frozen-lockfile \
    && bun install --frozen-lockfile --cwd apps/web \
    && bun install --frozen-lockfile --cwd apps/worker

COPY src src
COPY scripts scripts
COPY apps apps
COPY content content

# content/macro-daily/*.md is served from disk at runtime (see docs/17-MACRO-DAILY.md)
RUN bun run build:web \
    && bun build --compile --aot --trim \
      --feature=FUNDLY_AOT \
      --disallow-code-generation-from-strings=strict \
      --no-compile-autoload-dotenv \
      --no-compile-autoload-bunfig \
      apps/worker/scripts/serve.ts \
      --outfile /app/fundly \
    && mkdir -p /data

FROM gcr.io/distroless/cc-debian13@sha256:d3060f1f46d2e4b2e11b5dfc1244df4402ec9f3e3cc2ecca5eae6bd1ee76890a AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    FUNDLY_SQLITE=/data/fundly.db \
    FUNDLY_STATIC_DIR=/app/static \
    FUNDLY_ROOT_DIR=/app

COPY --from=builder /data /data
COPY --from=builder /app/fundly /app/fundly
COPY --from=builder /app/apps/worker/static /app/static
COPY --from=builder /app/content/macro-daily /app/content/macro-daily

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 CMD ["/app/fundly", "--healthcheck"]

ENTRYPOINT ["/app/fundly"]
