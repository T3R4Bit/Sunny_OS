"""Application factory: the API, the WebSocket and the built web UI."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.openapi.utils import get_openapi
from fastapi.responses import FileResponse
from pydantic.json_schema import models_json_schema

from . import __version__
from .assistants import AssistantDoor, Assistants
from .config import Settings
from .container import Core
from .money.router import router as money_router
from .routes import (
    alerts,
    assistant,
    auth,
    dashboard,
    debrief,
    desktop,
    foundation,
    machines,
    mail,
    pages,
    pi,
    subagents,
    updates,
    workspace,
    ws,
)
from .schemas import WS_MODELS, Ok, WsClientMessage
from .security import NetworkGuard


def _find_web_dist(settings: Settings) -> Path | None:
    candidates = [settings.web_dist] if settings.web_dist else []
    candidates.append(Path(__file__).resolve().parents[3] / "web" / "dist")
    return next((c for c in candidates if c and (c / "index.html").is_file()), None)


def _assistants(app: FastAPI) -> tuple[Core, Any] | None:
    found = getattr(app.state, "assistants", None)
    return (found.core, found.app) if found else None


def create_public_app(app: FastAPI, settings: Settings) -> Any:
    """What an address on the internet may reach: the workspace for assistants with a key. No
    page, no sign-in and no other route is on it."""

    async def nothing(scope: dict, receive: Callable, send: Callable) -> None:
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 4404})
        elif scope["type"] == "http":
            await send({"type": "http.response.start", "status": 404, "headers": []})
            await send({"type": "http.response.body", "body": b""})

    return NetworkGuard(
        AssistantDoor(nothing, find=lambda: _assistants(app)),
        allowed=settings.mcp_networks,
        proxies=settings.proxy_networks,
    )


def create_app(settings: Settings | None = None, core: Core | None = None) -> FastAPI:
    settings = settings or (core.settings if core else Settings())

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.core = core or Core(settings)
        await app.state.core.start()
        assistants = Assistants(app.state.core)
        try:
            async with assistants.running():
                app.state.assistants = assistants
                yield
        finally:
            app.state.assistants = None
            await app.state.core.stop()

    app = FastAPI(
        title="Sunny OS core",
        version=__version__,
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.fixtures else None,
    )
    for router in (
        auth.router,
        dashboard.router,
        debrief.router,
        workspace.router,
        subagents.router,
        alerts.router,
        assistant.router,
        foundation.router,
        machines.router,
        pi.router,
        mail.router,
        pages.router,
        desktop.router,
        updates.router,
        money_router,
        ws.router,
    ):
        app.include_router(router)

    @app.get("/api/health", response_model=Ok, tags=["meta"])
    def health() -> Ok:
        return Ok()

    dist = _find_web_dist(settings)
    app.state.web_dist = dist

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        if dist is None or path.startswith("api/") or path == "api":
            raise HTTPException(404, "not found")
        root = dist.resolve()
        target = (root / path).resolve()
        if path and target.is_file() and target.is_relative_to(root):
            hashed = target.parent.name == "assets"
            cache = "public, max-age=31536000, immutable" if hashed else "no-cache"
            return FileResponse(target, headers={"Cache-Control": cache})
        # A workspace page may have a dot in its name; anything else with one is a missing file.
        if "." in path.rsplit("/", 1)[-1] and not path.startswith("workspace/"):
            raise HTTPException(404, "not found")
        return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    app.add_middleware(AssistantDoor, find=lambda: _assistants(app))
    app.add_middleware(GZipMiddleware, minimum_size=1024)
    app.add_middleware(
        NetworkGuard, allowed=settings.allowed_networks, proxies=settings.proxy_networks
    )

    def schema() -> dict[str, Any]:
        if app.openapi_schema:
            return app.openapi_schema
        spec = get_openapi(title=app.title, version=app.version, routes=app.routes)
        _, extra = models_json_schema(
            [
                # What core sends is described as sent; what a client sends, as accepted.
                (m, "validation" if m is WsClientMessage else "serialization")
                for m in WS_MODELS
            ],
            ref_template="#/components/schemas/{model}",
        )
        components = spec.setdefault("components", {}).setdefault("schemas", {})
        for name, definition in extra.get("$defs", {}).items():
            components.setdefault(name, definition)
        app.openapi_schema = spec
        return spec

    app.openapi = schema  # type: ignore[method-assign]
    return app
