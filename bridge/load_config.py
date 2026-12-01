#!/usr/bin/env python3
"""Generate /run/clouddesk-api.env from the server-side SQLite config DB.
Secrets stay on the server; this script never prints values."""
import os
import sqlite3
import sys

db = os.environ.get("CONFIG_DB", "/srv/clouddesk-api/config.db")
try:
    os.chmod(db, 0o600)
except OSError:
    pass
out = sys.argv[1] if len(sys.argv) > 1 else "/run/clouddesk-api.env"
conn = sqlite3.connect(db)
try:
    rows = conn.execute("select key, value from config order by key").fetchall()
finally:
    conn.close()
lines = []
for key, value in rows:
    key = str(key or "").strip()
    if not key or "\n" in key or "\r" in key:
        continue
    value = str(value if value is not None else "").replace("\n", " ").replace("\r", " ")
    lines.append(f"{key}={value}")
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
os.chmod(out, 0o600)
print(f"wrote {len(lines)} config keys to {out}")
