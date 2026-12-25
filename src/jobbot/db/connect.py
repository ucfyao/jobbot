"""SQLite connection, schema and transactions."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from importlib import resources
from pathlib import Path

KEEP_CALLS_DAYS = 90  # of model_calls


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def connect(path: Path | str, *, migrate: bool = True) -> sqlite3.Connection:
    """Open the database in autocommit mode. Use `transaction()` to group writes.

    `migrate` brings the schema up to date first, and lets go of old model calls. A CLI command does that on
    its one connection; the server does it once when it starts and opens each request's connection with
    migrate=False."""
    if str(path) != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, isolation_level=None, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    if str(path) != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    if migrate:
        create_schema(conn)
        oldest = datetime.now(UTC) - timedelta(days=KEEP_CALLS_DAYS)
        conn.execute("DELETE FROM model_calls WHERE at < ?", (oldest.isoformat(timespec="seconds"),))
    return conn


# Columns added after their table first shipped: CREATE TABLE IF NOT EXISTS leaves an older table as it
# was, so each is added here when missing. Every one is also in schema.sql, for new databases.
ADDED_COLUMNS: list[tuple[str, str, str]] = [
    ("answers_log", "run_id", "INTEGER REFERENCES apply_runs(id) ON DELETE CASCADE"),
    ("job_sources", "query", "TEXT"),
]


class OldDatabase(RuntimeError):
    """A database from before the statuses of docs/states.md: it is not migrated."""


def create_schema(conn: sqlite3.Connection) -> None:
    """Run schema.sql, then add any column an older database lacks. Safe to run again."""
    sql = resources.files("jobbot.db").joinpath("schema.sql").read_text(encoding="utf-8")
    conn.executescript(sql)
    try:
        conn.execute("SELECT confirmed FROM applications LIMIT 0")
    except sqlite3.OperationalError:
        raise OldDatabase(
            "this database is from an older jobbot whose statuses are gone: move it away "
            "(for example data/jobbot.db to data/jobbot.old.db) and start again"
        ) from None
    for table, column, decl in ADDED_COLUMNS:
        if column not in {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}:
            try:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {decl}")
            except sqlite3.OperationalError as e:
                # Another connection (a concurrent request, or the CLI) added it between the check and here.
                if "duplicate column name" not in str(e):
                    raise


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
