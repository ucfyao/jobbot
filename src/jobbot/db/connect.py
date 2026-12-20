"""SQLite connection, schema and transactions."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from importlib import resources
from pathlib import Path


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def connect(path: Path | str) -> sqlite3.Connection:
    """Open the database in autocommit mode and create missing tables. Use `transaction()` to group writes."""
    if str(path) != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, isolation_level=None, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    if str(path) != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    create_schema(conn)
    return conn


# Columns added after their table first shipped: CREATE TABLE IF NOT EXISTS leaves an older table as it
# was, so each is added here when missing. Every one is also in schema.sql, for new databases.
ADDED_COLUMNS: list[tuple[str, str, str]] = [
    ("applications", "stage", "TEXT"),
    ("answers_log", "run_id", "INTEGER REFERENCES apply_runs(id) ON DELETE CASCADE"),
]


def create_schema(conn: sqlite3.Connection) -> None:
    """Run schema.sql, then add any column an older database lacks. Safe on every connect."""
    sql = resources.files("jobbot.db").joinpath("schema.sql").read_text(encoding="utf-8")
    conn.executescript(sql)
    for table, column, decl in ADDED_COLUMNS:
        if column not in {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """BEGIN IMMEDIATE ... COMMIT, rolled back on any error. Nested use joins the outer transaction."""
    if conn.in_transaction:
        yield conn
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")
