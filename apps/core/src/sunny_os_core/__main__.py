"""``uv run core [serve|set-password|set-2fa|pair|devices|revoke|openapi|hermes-check]``."""

from __future__ import annotations

import argparse
import asyncio
import getpass
import json
import sys
from pathlib import Path
from typing import Any

from . import totp
from .auth import KEY_PRESETS, PRESETS, AuthStore
from .clock import Clock
from .config import Settings
from .db import Database


def _auth(settings: Settings) -> AuthStore:
    name = "fixtures.sqlite3" if settings.fixtures else "sunny-os.sqlite3"
    return AuthStore(Database(settings.data_dir / name), Clock(settings.tz))


def serve(settings: Settings) -> None:
    import uvicorn

    from .app import create_app, create_public_app
    from .logging_setup import setup_logging

    setup_logging()
    app = create_app(settings)

    def server(target: Any, port: int, **more: Any) -> uvicorn.Server:
        return uvicorn.Server(
            uvicorn.Config(
                target,
                host=settings.host,
                port=port,
                log_config=None,
                access_log=False,
                # Source addresses are resolved by NetworkGuard against the trusted proxy list.
                proxy_headers=False,
                ws_max_size=1_000_000,
                **more,
            )
        )

    servers = [server(app, settings.port)]
    if settings.mcp_port:
        servers.append(server(create_public_app(app, settings), settings.mcp_port, lifespan="off"))

    async def run() -> None:
        await asyncio.gather(*(s.serve() for s in servers))

    asyncio.run(run())
    if not servers[0].started:
        sys.exit(3)


async def hermes_check(settings: Settings) -> int:
    """Calls each read-only Hermes endpoint and reports which ones answer."""
    from .hermes.real import RealHermes

    token = settings.hermes_token.get_secret_value()
    if not settings.hermes_url or not token:
        print("Set HERMES_URL and HERMES_DASHBOARD_SESSION_TOKEN first.")
        return 2
    adapter = RealHermes(settings.hermes_url, token, settings.profiles, Clock(settings.tz))
    await adapter.start()
    profile = settings.profiles[0]
    checks = {
        "GET /api/status": adapter.status,
        "GET /api/system/stats": adapter.system_stats,
        "rpc projects.tree": lambda: adapter.projects(profile),
        "GET /api/sessions": lambda: adapter.chats(profile, "", 5, 0),
        "GET /api/sessions/search": lambda: adapter.chats(profile, "a", 5, 0),
        "GET /api/chat/workspaces": lambda: adapter.workspaces(profile),
        "GET /api/fs/list": lambda: adapter.files(""),
        "GET /api/analytics/usage": lambda: adapter.usage(7),
        "GET /api/cron/jobs": adapter.scheduled,
    }
    failures = 0
    for label, call in checks.items():
        try:
            result = await call()
            print(f"ok    {label}: {str(result)[:100]}")
        except Exception as error:
            failures += 1
            print(f"FAIL  {label}: {type(error).__name__}: {error}")
    # Read after the RPC check, which waits for the socket's ready frame.
    print(f"wire  {adapter.wire}")
    await adapter.stop()
    return 1 if failures else 0


def set_password(store: AuthStore) -> None:
    """Asks at the terminal, so the password is never in a command line or a file."""
    if not sys.stdin.isatty():
        sys.exit("run this in a terminal, where it can ask for the password")
    current = store.account()
    username = input(f"Username [{current}]: " if current else "Username: ").strip() or current
    password = getpass.getpass("New password: ")
    if getpass.getpass("Same password again: ") != password:
        sys.exit("the two passwords differ; nothing changed")
    try:
        ended = store.set_password(username or "", password)
    except ValueError as error:
        sys.exit(f"{error}; nothing changed")
    print(f"password set. Signed out: {ended}")


def set_two_factor(store: AuthStore, off: bool) -> None:
    """Asks at the terminal, so the setup key is never in a command line or a file."""
    if not sys.stdin.isatty():
        sys.exit("run this in a terminal, where it can ask for the code")
    username = store.account()
    if not username:
        sys.exit("set a password first: core set-password")
    if off:
        store.disable_two_factor()
        print("one-time codes are off")
        return
    secret = totp.new_secret()
    print("Add this to an authenticator app as a time-based key. It is shown once.")
    print(f"setup key: {secret}")
    print(f"or link:   {totp.setup_uri(secret, username)}")
    if not store.enable_two_factor(secret, input("Code the app shows now: ").strip()):
        sys.exit("that code does not match; nothing changed")
    print("one-time codes are on. Each new device is asked for one at its first sign-in.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="core")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("serve", help="run the service (default)")
    sub.add_parser("set-password", help="set the sign-in username and password")
    codes = sub.add_parser("set-2fa", help="require a one-time code on new devices")
    codes.add_argument("--off", action="store_true", help="stop asking for codes")
    pair = sub.add_parser("pair", help="create a key for a screen, a phone or an assistant")
    pair.add_argument("--name", required=True)
    pair.add_argument("--preset", choices=KEY_PRESETS, required=True)
    sub.add_parser("devices", help="list sign-ins and keys")
    revoke = sub.add_parser("revoke", help="end a sign-in or revoke a key")
    revoke.add_argument("device_id")
    export = sub.add_parser("openapi", help="write the OpenAPI schema")
    export.add_argument("path", type=Path)
    sub.add_parser("hermes-check", help="probe the configured Hermes server")
    args = parser.parse_args(argv)
    settings = Settings()

    if args.command == "set-password":
        set_password(_auth(settings))
    elif args.command == "set-2fa":
        set_two_factor(_auth(settings), args.off)
    elif args.command == "pair":
        device, token = _auth(settings).create(args.name, PRESETS[args.preset])
        print(f"key {device.id}  scopes: {' '.join(sorted(device.scopes))}")
        print("key (shown once):")
        print(token)
    elif args.command == "devices":
        for row in _auth(settings).list():
            state = "revoked" if row["revoked_at"] else "active"
            print(
                f"{row['id']}  {state:<8} {row['kind']:<8} {row['name']}  {' '.join(row['scopes'])}"
            )
    elif args.command == "revoke":
        if not _auth(settings).revoke(args.device_id):
            sys.exit("no active device with that id")
        print("revoked")
    elif args.command == "openapi":
        from .app import create_app

        spec = create_app(settings).openapi()
        args.path.write_text(
            json.dumps(spec, indent=2, sort_keys=True) + "\n", "utf-8", newline="\n"
        )
        print(f"wrote {args.path}")
    elif args.command == "hermes-check":
        sys.exit(asyncio.run(hermes_check(settings)))
    else:
        serve(settings)


if __name__ == "__main__":
    main()
