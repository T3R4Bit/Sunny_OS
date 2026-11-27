"""Money is read-only. This fails if any write method or non-GET call appears in the module."""

import ast
import inspect
from pathlib import Path

import parhelion_core.money
from parhelion_core.money.adapter import MoneyAdapter
from parhelion_core.money.router import router
from parhelion_core.money.warren import WarrenAdapter

PACKAGE = Path(parhelion_core.money.__file__).parent

HTTP_WRITES = {"post", "put", "patch", "delete", "request", "send", "stream", "build_request"}
FILE_WRITES = {
    "write",
    "writelines",
    "write_text",
    "write_bytes",
    "writerow",
    "writerows",
    "unlink",
    "remove",
    "rename",
    "replace_file",
    "rmtree",
    "mkdir",
    "touch",
}
DB_WRITES = {"run", "many", "execute", "executemany", "executescript", "put"}
WRITE_VERBS = (
    "add",
    "approve",
    "buy",
    "cancel",
    "close",
    "create",
    "delete",
    "execute",
    "modify",
    "move",
    "open",
    "order",
    "pay",
    "place",
    "post",
    "put",
    "remove",
    "rename",
    "sell",
    "send",
    "set",
    "submit",
    "trade",
    "transfer",
    "update",
    "withdraw",
    "write",
)
BANNED_IMPORTS = {"requests", "urllib", "aiohttp", "socket", "subprocess", "smtplib", "sqlite3"}


def violations(source: str, name: str) -> list[str]:
    found = []
    for node in ast.walk(ast.parse(source)):
        where = f"{name}:{getattr(node, 'lineno', 0)}"
        if isinstance(node, ast.Call):
            target = node.func
            if isinstance(target, ast.Attribute):
                if target.attr in HTTP_WRITES | FILE_WRITES | DB_WRITES:
                    found.append(f"{where} calls .{target.attr}()")
                if target.attr == "open" and any(
                    isinstance(a, ast.Constant) and set(str(a.value)) & set("wax+")
                    for a in [*node.args, *[k.value for k in node.keywords if k.arg == "mode"]]
                ):
                    found.append(f"{where} opens a file for writing")
            if isinstance(target, ast.Name) and target.id in ("open", "eval", "exec", "getattr"):
                found.append(f"{where} calls {target.id}()")
            for keyword in node.keywords:
                if keyword.arg == "method":
                    found.append(f"{where} passes method=")
        if isinstance(node, ast.Import | ast.ImportFrom):
            modules = (
                [a.name for a in node.names]
                if isinstance(node, ast.Import)
                else [node.module or ""]
            )
            for module in modules:
                if module.split(".")[0] in BANNED_IMPORTS:
                    found.append(f"{where} imports {module}")
                if module.endswith("db") or ".db" in module:
                    found.append(f"{where} imports the database")
        if (
            isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef)
            and node.name.lstrip("_").split("_")[0] in WRITE_VERBS
        ):
            found.append(f"{where} defines {node.name}()")
    return found


def test_module_has_no_write_path():
    files = sorted(PACKAGE.rglob("*.py"))
    assert files
    found = [v for f in files for v in violations(f.read_text("utf-8"), f.name)]
    assert found == []


def test_guard_catches_writes():
    for sample in (
        "client.post(url)",
        "await self.http.request('DELETE', url)",
        "def transfer_funds(): pass",
        "async def place_order(self): pass",
        "path.write_text('x')",
        "path.open('w')",
        "self.db.run('UPDATE accounts SET balance = 0')",
        "import requests",
    ):
        assert violations(sample, "sample"), sample


def test_routes_are_get_only():
    assert router.routes
    for route in router.routes:
        assert route.methods == {"GET"}, route.path


def test_app_exposes_no_money_writes(core):
    from parhelion_core.app import create_app

    paths = create_app(core=core).openapi()["paths"]
    money = {p: set(ops) for p, ops in paths.items() if "money" in p or "warren" in p}
    assert money and all(ops == {"get"} for ops in money.values())


def test_adapters_expose_only_reads():
    def public(cls):
        return {n for n, _ in inspect.getmembers(cls, inspect.isfunction) if not n.startswith("_")}

    assert public(MoneyAdapter) == {"accounts", "transactions", "holdings"}
    assert public(WarrenAdapter) == {"snapshot"}
    for base in (MoneyAdapter, WarrenAdapter):
        for subclass in base.__subclasses__():
            assert public(subclass) <= public(base), subclass.__name__
