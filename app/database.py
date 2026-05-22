import sqlite3
import os
from datetime import datetime
from app.config import DATABASE_PATH


def init_db():
    """Crea las tablas si no existen."""
    os.makedirs(os.path.dirname(DATABASE_PATH), exist_ok=True)
    conn = sqlite3.connect(DATABASE_PATH)
    c = conn.cursor()

    c.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            name            TEXT    NOT NULL,
            surname         TEXT    NOT NULL,
            email           TEXT    UNIQUE NOT NULL,
            face_registered INTEGER DEFAULT 0,
            verify_code     TEXT,
            verified        INTEGER DEFAULT 0,
            is_admin        INTEGER DEFAULT 0,
            user_phrase     TEXT    DEFAULT '',
            profile_photo   TEXT    DEFAULT '',
            created_at      TEXT    DEFAULT (datetime('now','localtime'))
        )
    """)

    c.execute("""
        CREATE TABLE IF NOT EXISTS access_log (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id     INTEGER,
            user_name   TEXT,
            status      TEXT    NOT NULL,
            method      TEXT    DEFAULT 'face',
            timestamp   TEXT    DEFAULT (datetime('now','localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
    """)

    c.execute("""
        CREATE TABLE IF NOT EXISTS telegram_log (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            direction   TEXT    NOT NULL,
            message     TEXT    NOT NULL,
            timestamp   TEXT    DEFAULT (datetime('now','localtime'))
        )
    """)

    conn.commit()

    # Migrate: add columns if missing (for existing DBs)
    try:
        c.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE users ADD COLUMN user_phrase TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    try:
        c.execute("ALTER TABLE users ADD COLUMN profile_photo TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass

    conn.commit()
    conn.close()
    print("[DB] Database initialized")


def get_db():
    """Devuelve conexion con row_factory para acceso por nombre."""
    conn = sqlite3.connect(DATABASE_PATH)
    conn.row_factory = sqlite3.Row
    return conn


# ── User helpers ──────────────────────────────────────

def create_user(name: str, surname: str, email: str, verify_code: str) -> int:
    db = get_db()
    cur = db.execute(
        "INSERT INTO users (name, surname, email, verify_code) VALUES (?, ?, ?, ?)",
        (name, surname, email, verify_code),
    )
    db.commit()
    user_id = cur.lastrowid
    db.close()
    return user_id


def verify_user(email: str, code: str) -> bool:
    db = get_db()
    user = db.execute(
        "SELECT id, verify_code FROM users WHERE email = ?", (email,)
    ).fetchone()
    if user and user["verify_code"] == code:
        db.execute("UPDATE users SET verified = 1 WHERE id = ?", (user["id"],))
        db.commit()
        db.close()
        return True
    db.close()
    return False


def mark_face_registered(user_id: int):
    db = get_db()
    db.execute("UPDATE users SET face_registered = 1 WHERE id = ?", (user_id,))
    db.commit()
    db.close()


def get_user_by_id(user_id: int) -> dict | None:
    db = get_db()
    row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    db.close()
    return dict(row) if row else None


def get_user_by_email(email: str) -> dict | None:
    db = get_db()
    row = db.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    db.close()
    return dict(row) if row else None


def get_all_users() -> list[dict]:
    db = get_db()
    rows = db.execute("SELECT * FROM users ORDER BY created_at DESC").fetchall()
    db.close()
    return [dict(r) for r in rows]


def update_user_phrase(user_id: int, phrase: str):
    db = get_db()
    db.execute("UPDATE users SET user_phrase = ? WHERE id = ?", (phrase, user_id))
    db.commit()
    db.close()


def update_user_photo(user_id: int, photo_path: str):
    db = get_db()
    db.execute("UPDATE users SET profile_photo = ? WHERE id = ?", (photo_path, user_id))
    db.commit()
    db.close()


def delete_user(user_id: int):
    db = get_db()
    db.execute("DELETE FROM access_log WHERE user_id = ?", (user_id,))
    db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    db.commit()
    db.close()


def set_admin(user_id: int, is_admin: bool = True):
    db = get_db()
    db.execute("UPDATE users SET is_admin = ? WHERE id = ?", (1 if is_admin else 0, user_id))
    db.commit()
    db.close()


# ── Access log helpers ────────────────────────────────

def log_access(user_id: int | None, user_name: str, status: str, method: str = "face"):
    db = get_db()
    db.execute(
        "INSERT INTO access_log (user_id, user_name, status, method) VALUES (?, ?, ?, ?)",
        (user_id, user_name, status, method),
    )
    db.commit()
    db.close()


def get_access_history(limit: int = 50) -> list[dict]:
    db = get_db()
    rows = db.execute(
        "SELECT * FROM access_log ORDER BY timestamp DESC LIMIT ?", (limit,)
    ).fetchall()
    db.close()
    return [dict(r) for r in rows]


# ── Telegram log helpers ─────────────────────────────

def log_telegram(direction: str, message: str):
    db = get_db()
    db.execute(
        "INSERT INTO telegram_log (direction, message) VALUES (?, ?)",
        (direction, message),
    )
    db.commit()
    db.close()


def get_telegram_logs(limit: int = 100) -> list[dict]:
    db = get_db()
    rows = db.execute(
        "SELECT * FROM telegram_log ORDER BY timestamp DESC LIMIT ?", (limit,)
    ).fetchall()
    db.close()
    return [dict(r) for r in rows]
