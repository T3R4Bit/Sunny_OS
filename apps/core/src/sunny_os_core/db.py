"""SQLite (WAL) storage. Single process, one connection guarded by a lock."""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL, created_at TEXT NOT NULL, last_seen TEXT, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS layouts (
  device_id TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (device_id, name));
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, logging_day TEXT NOT NULL,
  device_id TEXT, kind TEXT NOT NULL, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, logging_day TEXT NOT NULL,
  from_state TEXT NOT NULL, to_state TEXT NOT NULL, score REAL NOT NULL,
  reason TEXT NOT NULL, signals TEXT NOT NULL,
  corrected_state TEXT, corrected_ts TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS sleep_sessions (
  night TEXT PRIMARY KEY, start_ts TEXT, end_ts TEXT,
  garmin_start TEXT, garmin_end TEXT, corrected INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS checkins (
  day TEXT NOT NULL, question_id TEXT NOT NULL, value TEXT NOT NULL, ts TEXT NOT NULL,
  PRIMARY KEY (day, question_id));
CREATE TABLE IF NOT EXISTS debriefs (
  day TEXT NOT NULL, mode TEXT NOT NULL, generated_at TEXT NOT NULL, body TEXT NOT NULL,
  opened_at TEXT, PRIMARY KEY (day, mode));
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open', updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, due TEXT, category TEXT NOT NULL DEFAULT '',
  done_at TEXT, source TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shopping (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, done_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS machines (
  id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mail (
  message_id TEXT PRIMARY KEY, sender_name TEXT NOT NULL, sender_address TEXT NOT NULL,
  subject TEXT NOT NULL, sent_at TEXT NOT NULL, summary TEXT NOT NULL, category TEXT NOT NULL,
  suspicion INTEGER, auth TEXT NOT NULL, attachments TEXT NOT NULL, read_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS facts (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL,
  status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS local_events (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, start_ts TEXT NOT NULL, end_ts TEXT NOT NULL,
  source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dumps (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, state TEXT NOT NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS research (
  id TEXT PRIMARY KEY, topic TEXT NOT NULL, urls TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', sources INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, finished_at TEXT);
CREATE TABLE IF NOT EXISTS night_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, night TEXT NOT NULL, job TEXT NOT NULL,
  status TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
  spend_usd REAL NOT NULL DEFAULT 0, detail TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS spend (
  day TEXT NOT NULL, bucket TEXT NOT NULL, usd REAL NOT NULL, PRIMARY KEY (day, bucket));
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
CREATE TABLE IF NOT EXISTS metrics (
  ts TEXT NOT NULL, name TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (name, ts));
CREATE TABLE IF NOT EXISTS health_days (day TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS problems (
  day TEXT NOT NULL, source TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL,
  count INTEGER NOT NULL, last_ts TEXT NOT NULL,
  PRIMARY KEY (day, source, level, message));
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, level TEXT NOT NULL,
  text TEXT NOT NULL, delivered_at TEXT, source TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, phrase TEXT NOT NULL DEFAULT '',
  due_at TEXT NOT NULL, status TEXT NOT NULL, fired_at TEXT, done_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS reminders_due ON reminders (status, due_at);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL, tier TEXT NOT NULL,
  channel TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, source TEXT NOT NULL,
  priority INTEGER NOT NULL, bypass_sleep INTEGER NOT NULL DEFAULT 0,
  exempt_limit INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT NOT NULL, sent_at TEXT,
  detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS deliveries_status ON deliveries (status, next_attempt_at);
CREATE TABLE IF NOT EXISTS chat_splits (
  child_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, profile TEXT NOT NULL,
  title TEXT NOT NULL, parent_title TEXT NOT NULL, request_id TEXT NOT NULL,
  position INTEGER NOT NULL, created_at TEXT NOT NULL,
  UNIQUE (parent_id, request_id, position));
-- An index of the markdown files in the vault. It can be rebuilt from them.
CREATE TABLE IF NOT EXISTS pages (
  path TEXT PRIMARY KEY, parent TEXT NOT NULL, summary TEXT NOT NULL, props TEXT NOT NULL,
  version TEXT NOT NULL, mtime INTEGER NOT NULL, size INTEGER NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS page_links (
  source TEXT NOT NULL, target TEXT NOT NULL, name TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS page_links_name ON page_links (name);
CREATE INDEX IF NOT EXISTS page_links_source ON page_links (source);
CREATE VIRTUAL TABLE IF NOT EXISTS page_search USING fts5(
  path UNINDEXED, title, body, tokenize = 'porter unicode61');
-- Earlier versions of pages. Minor ones lie between two saves of one sitting.
CREATE TABLE IF NOT EXISTS page_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, hash TEXT NOT NULL,
  author TEXT NOT NULL, saved_at TEXT NOT NULL, text TEXT NOT NULL,
  minor INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS page_history_path ON page_history (path, minor, id);
"""

Row = dict[str, Any]


class Database:
    def __init__(self, path: Path | str) -> None:
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA synchronous=NORMAL")
            self._conn.execute("PRAGMA busy_timeout=5000")
            self._conn.executescript(SCHEMA)
            self._migrate()

    def _migrate(self) -> None:
        """Add columns that databases made by an earlier version lack."""
        columns = {row["name"] for row in self._conn.execute("PRAGMA table_info(alerts)")}
        if "source" not in columns:
            self._conn.execute("ALTER TABLE alerts ADD COLUMN source TEXT NOT NULL DEFAULT ''")
        columns = {row["name"] for row in self._conn.execute("PRAGMA table_info(devices)")}
        if "kind" not in columns:
            self._conn.execute("ALTER TABLE devices ADD COLUMN kind TEXT NOT NULL DEFAULT 'key'")
        if "last_ip" not in columns:
            self._conn.execute("ALTER TABLE devices ADD COLUMN last_ip TEXT")
        if "layout_id" not in columns:
            self._conn.execute("ALTER TABLE devices ADD COLUMN layout_id TEXT")
        columns = {row["name"] for row in self._conn.execute("PRAGMA table_info(tasks)")}
        if "project" not in columns:
            self._conn.execute("ALTER TABLE tasks ADD COLUMN project TEXT NOT NULL DEFAULT ''")

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def run(self, sql: str, params: Iterable[Any] = ()) -> int:
        with self._lock:
            cursor = self._conn.execute(sql, tuple(params))
            return cursor.lastrowid or 0

    def change(self, sql: str, params: Iterable[Any] = ()) -> int:
        """Run a write and return how many rows it changed."""
        with self._lock:
            return self._conn.execute(sql, tuple(params)).rowcount

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """All writes inside land together or not at all. No ``await`` or ``many`` inside. One
        inside another joins it."""
        with self._lock:
            if self._conn.in_transaction:
                yield
                return
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                yield
                self._conn.execute("COMMIT")
            except BaseException:
                self._conn.execute("ROLLBACK")
                raise

    def many(self, sql: str, rows: Iterable[tuple[Any, ...]]) -> None:
        with self._lock:
            self._conn.execute("BEGIN")
            try:
                self._conn.executemany(sql, rows)
                self._conn.execute("COMMIT")
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def all(self, sql: str, params: Iterable[Any] = ()) -> list[Row]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, tuple(params)).fetchall()]

    def one(self, sql: str, params: Iterable[Any] = ()) -> Row | None:
        rows = self.all(sql, params)
        return rows[0] if rows else None

    def get(self, key: str, default: Any = None) -> Any:
        row = self.one("SELECT value FROM kv WHERE key = ?", (key,))
        return json.loads(row["value"]) if row else default

    def put(self, key: str, value: Any) -> None:
        self.run(
            "INSERT INTO kv (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value)),
        )
