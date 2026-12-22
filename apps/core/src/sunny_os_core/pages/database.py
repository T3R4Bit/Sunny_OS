"""Databases: a page whose own pages are rows. Nothing but markdown is kept.

A cell is a property of the row's page. The columns and views are one ``database`` property of the
page that holds them, so Obsidian and assistants read the same thing, and moving a page into the
folder makes it a row.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

from pydantic import ValidationError

from ..schemas import (
    DatabaseColumn,
    DatabaseData,
    DatabaseFilter,
    DatabaseInfo,
    DatabaseRelated,
    DatabaseRow,
    DatabaseView,
    PropValue,
)
from . import text as t
from .paths import MEMORY, name_of
from .store import ICON_LIMIT, PageRefused, PageStore

log = logging.getLogger(__name__)

#: How many pages the rollups of one database may read.
RELATED_LIMIT = 5000

#: What a page starts with when it becomes a database.
STARTER = DatabaseInfo(
    columns=[
        DatabaseColumn(
            name="Status", kind="select", options=["Not started", "In progress", "Done"]
        ),
        DatabaseColumn(name="Date", kind="date"),
    ],
    views=[
        DatabaseView(name="Table", kind="table"),
        DatabaseView(name="Board", kind="board", group="Status"),
    ],
)

#: What a recipe's page starts with.
RECIPE_TEXT = """## Ingredients

-

## Steps

1.

## Notes
"""

#: Prep and cooking time together, left empty when neither is known.
TOTAL_MINUTES = (
    'if(empty(prop("Prep min")) and empty(prop("Cook min")), "", '
    'prop("Prep min") + prop("Cook min"))'
)

#: A recipe book. The columns have the names a Notion recipe database is brought in with, so one
#: brought in and one made here can be read the same way.
RECIPES = DatabaseInfo(
    columns=[
        DatabaseColumn(
            name="Cuisine",
            kind="select",
            options=["Italian", "Mexican", "American", "Asian", "Indian", "Mediterranean", "Other"],
        ),
        DatabaseColumn(
            name="Meal",
            kind="multi",
            options=["Breakfast", "Lunch", "Dinner", "Snack", "Dessert", "Drink", "Prep-Ahead"],
        ),
        DatabaseColumn(
            name="Tags",
            kind="multi",
            options=["Favorite", "Quick", "Healthy", "Spicy", "Vegetarian", "Vegan", "Gluten-free"],
        ),
        DatabaseColumn(name="Prep min", kind="number"),
        DatabaseColumn(name="Cook min", kind="number"),
        DatabaseColumn(name="Total min", kind="formula", formula=TOTAL_MINUTES),
        DatabaseColumn(name="Servings", kind="number"),
        DatabaseColumn(name="Rating", kind="number"),
        DatabaseColumn(name="Last made", kind="date"),
        DatabaseColumn(name="Source URL", kind="url"),
    ],
    views=[
        DatabaseView(
            name="Recipes",
            kind="gallery",
            sort="Name",
            hidden=["Prep min", "Cook min", "Servings", "Last made", "Source URL"],
        ),
        DatabaseView(name="Table", kind="table", sort="Name"),
        DatabaseView(
            name="By meal",
            kind="board",
            group="Meal",
            hidden=["Prep min", "Cook min", "Servings", "Last made", "Source URL", "Meal"],
        ),
        DatabaseView(
            name="Favorites",
            kind="gallery",
            sort="Rating",
            descending=True,
            filters=[DatabaseFilter(column="Tags", op="is", value="Favorite")],
            hidden=["Prep min", "Cook min", "Servings", "Last made", "Source URL"],
        ),
        DatabaseView(
            name="30 minutes or less",
            kind="gallery",
            sort="Total min",
            filters=[DatabaseFilter(column="Total min", op="less than", value="31")],
            hidden=["Prep min", "Cook min", "Servings", "Last made", "Source URL"],
        ),
        DatabaseView(
            name="Not made lately",
            kind="list",
            sort="Last made",
            hidden=["Prep min", "Cook min", "Servings", "Source URL", "Total min"],
        ),
    ],
    template=RECIPE_TEXT,
)

#: Sets of columns and views a database can start from, by name.
STARTERS = {"recipes": RECIPES}


def _info(props: t.Props) -> DatabaseInfo | None:
    found = props.get("database")
    if not isinstance(found, dict):
        return None
    try:
        return DatabaseInfo.model_validate(found)
    except ValidationError:
        log.warning("a database's columns cannot be read")
        return DatabaseInfo(views=[DatabaseView(name="Table")])


def read(store: PageStore, path: str) -> DatabaseData:
    path = store.find(path)
    record = store.db.one("SELECT props FROM pages WHERE path = ?", (path,))
    info = _info(json.loads(record["props"])) if record else None
    if info is None:
        raise PageRefused("That page is not a database.")
    rows = []
    for row in store.db.all(
        "SELECT p.path, p.props, p.summary, p.updated_at, "
        "(SELECT min(saved_at) FROM page_history h WHERE h.path = p.path) AS created "
        "FROM pages p WHERE p.parent = ? ORDER BY p.path",
        (path,),
    ):
        if name_of(row["path"]) == MEMORY:
            continue
        props = json.loads(row["props"])
        rows.append(
            DatabaseRow(
                path=row["path"],
                title=name_of(row["path"]),
                icon=t.words(props.get("icon"))[:ICON_LIMIT],
                summary=row["summary"],
                props=t.simple(props),
                created_at=min(filter(None, [row["created"], row["updated_at"]])),
                updated_at=row["updated_at"],
            )
        )
    return DatabaseData(path=path, info=info, rows=rows, related=_related(store, path, info, rows))


def _related(
    store: PageStore, path: str, info: DatabaseInfo, rows: list[DatabaseRow]
) -> dict[str, DatabaseRelated]:
    """What the pages named in the columns that rollups follow hold."""
    columns = {c.relation for c in info.columns if c.kind == "rollup" and c.relation}
    if not columns:
        return {}
    named: dict[str, None] = {}
    for row in rows:
        for column in columns:
            value = row.props.get(column, [])
            named |= dict.fromkeys(filter(None, value if isinstance(value, list) else [value]))
    found = {}
    for name, at in store.resolve_many(list(named)[:RELATED_LIMIT], path).items():
        record = store.db.one("SELECT props FROM pages WHERE path = ?", (at,))
        if record:
            found[name] = DatabaseRelated(
                title=name_of(at), props=t.simple(json.loads(record["props"]))
            )
    return found


def save(store: PageStore, path: str, info: DatabaseInfo, author: str) -> str:
    """Sets the columns and views. A page that was not a database becomes one."""
    names = [c.name.casefold() for c in info.columns]
    if len(set(names)) != len(names):
        raise PageRefused("Two columns cannot have the same name.")
    return store.set_props(path, {"database": kept(info)}, author).page.path


def kept(info: DatabaseInfo) -> dict[str, Any]:
    """Columns and views as the page's property holds them."""
    return info.model_dump(exclude_defaults=True) or {"columns": []}


def begin(store: PageStore, path: str, info: DatabaseInfo, author: str) -> None:
    """Makes a page a database with these columns, unless it is one already."""
    record = store.db.one("SELECT props FROM pages WHERE path = ?", (store.find(path),))
    if record and "database" not in json.loads(record["props"]):
        save(store, path, info, author)


_WORDS = r'"(?:[^"\\]|\\.)*"' + "|" + r"'(?:[^'\\]|\\.)*'"
#: A column a formula names, or else a text, which is passed over whole.
_NAMED = re.compile(rf"(?<!\w)prop\s*\(\s*({_WORDS})\s*\)|{_WORDS}", re.DOTALL)


def rename_in_formula(formula: str, old: str, new: str) -> str:
    """The formula with a column's new name. What only looks like one, inside a text, stays."""

    def swap(found: re.Match[str]) -> str:
        named = found[1] and re.sub(r"\\(.)", r"\1", found[1][1:-1])
        return f'prop("{new}")' if named == old else found[0]

    return _NAMED.sub(swap, formula)


def rename_column(store: PageStore, path: str, old: str, new: str, author: str) -> None:
    """Gives a column another name, in its views and on every row."""
    found = read(store, path)
    info = found.info
    if not any(c.name == old for c in info.columns):
        raise PageRefused(f"There is no column called {old}.")
    if old.casefold() != new.casefold() and any(
        c.name.casefold() == new.casefold() for c in info.columns
    ):
        raise PageRefused(f"There is already a column called {new}.")

    def swap(name: str) -> str:
        return new if name == old else name

    for column in info.columns:
        column.name = swap(column.name)
        column.relation = swap(column.relation)
        column.formula = rename_in_formula(column.formula, old, new)
    for view in info.views:
        view.group, view.date, view.sort = swap(view.group), swap(view.date), swap(view.sort)
        view.end = swap(view.end)
        view.hidden = [swap(n) for n in view.hidden]
        view.totals = {swap(n): total for n, total in view.totals.items()}
        for rule in view.filters:
            rule.column = swap(rule.column)
    for row in found.rows:
        if old in row.props:
            store.set_props(row.path, {old: None, new: row.props[old]}, author)
    save(store, found.path, info, author)


def add_row(
    store: PageStore, path: str, title: str, props: dict[str, PropValue], text: str, author: str
) -> str:
    found = read(store, path)
    name = store.free_name(found.path, title)
    filled = {k: v for k, v in props.items() if v}
    text = text or found.info.template
    return store.create(found.path, name, t.with_props(text, filled), author).path
