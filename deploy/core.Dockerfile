# Core plus the built web UI. Build context is the repository root.
FROM node:26-bookworm-slim AS web
WORKDIR /src
RUN npm install -g pnpm@12.23.0 --allow-scripts=pnpm
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY packages/api/package.json packages/api/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@sunny-os/web..."
COPY apps/web apps/web
COPY packages packages
RUN pnpm build

FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim AS python
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
COPY apps/core apps/core
RUN uv sync --locked --no-dev --no-editable

FROM python:3.12-slim-bookworm
RUN useradd --system --uid 10001 sunny-os \
  && install -d -o sunny-os -g sunny-os /data /vault /projects
WORKDIR /app
COPY --from=python /app/.venv /app/.venv
COPY --from=web /src/apps/web/dist /app/web
# What Sunny answers questions from (see assistant/docs.py).
COPY README.md /app/help/
COPY docs/*.md /app/help/docs/
COPY deploy/https.md /app/help/deploy/
# Filled by the release workflow; only a README in a local build.
COPY deploy/desktop/ /app/desktop/
ENV PATH="/app/.venv/bin:$PATH" \
  SUNNY_OS_HOST=0.0.0.0 \
  SUNNY_OS_PORT=8787 \
  SUNNY_OS_WEB_DIST=/app/web \
  SUNNY_OS_DOCS_ROOT=/app/help \
  SUNNY_OS_DESKTOP_DIR=/app/desktop \
  SUNNY_OS_UPDATE_DIR=/sunny-os-update \
  SUNNY_OS_DATA_DIR=/data \
  SUNNY_OS_VAULT_DIR=/vault \
  PYTHONUNBUFFERED=1
USER sunny-os
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8787/api/health', timeout=4)"]
CMD ["core"]
