# Core plus the built web UI. Build context is the repository root.
FROM node:26-bookworm-slim AS web
WORKDIR /src
RUN npm install -g pnpm@12.23.0 --allow-scripts=pnpm
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY packages/api/package.json packages/api/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@parhelion/web..."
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
RUN useradd --system --uid 10001 parhelion \
  && install -d -o parhelion -g parhelion /data /vault
WORKDIR /app
COPY --from=python /app/.venv /app/.venv
COPY --from=web /src/apps/web/dist /app/web
ENV PATH="/app/.venv/bin:$PATH" \
  PARHELION_HOST=0.0.0.0 \
  PARHELION_PORT=8787 \
  PARHELION_WEB_DIST=/app/web \
  PARHELION_DATA_DIR=/data \
  PARHELION_VAULT_DIR=/vault \
  PYTHONUNBUFFERED=1
USER parhelion
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8787/api/health', timeout=4)"]
CMD ["core"]
