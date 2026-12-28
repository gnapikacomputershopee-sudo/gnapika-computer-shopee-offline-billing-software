import argparse
import base64
import binascii
from contextlib import contextmanager
from datetime import date, datetime
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID, uuid4
import webbrowser


WEB = Path(__file__).resolve().parent / "web"
BRAND = "Gnapika Computer Shopee"
PAGE_SIZE = 100


class Conflict(Exception):
    pass


def clean_text(value, size, optional=False):
    if not isinstance(value, str) or len(value.strip()) > size:
        raise ValueError("A text field is invalid.")
    value = value.strip()
    if not value and not optional:
        raise ValueError("Complete all required fields.")
    return value


def whole(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError("A quantity, price or tax rate is out of range.")
    return value


def invoice_fields(data):
    if not isinstance(data, dict):
        raise ValueError("Invalid invoice.")
    invoice_date = date.fromisoformat(clean_text(data.get("date"), 10)).isoformat()
    items = data.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 50:
        raise ValueError("Add between 1 and 50 items.")
    lines = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Invalid line item.")
        lines.append({
            "description": clean_text(item.get("description"), 120),
            "serial": clean_text(item.get("serial", ""), 80, optional=True),
            "quantity": whole(item.get("quantity"), 1, 10000),
            "price": whole(item.get("price"), 0, 100000000),
            "tax": whole(item.get("tax"), 0, 10000),
        })
    payment = data.get("payment")
    if payment not in ("Paid", "Unpaid"):
        raise ValueError("Choose a payment status.")
    subtotal = sum(line["quantity"] * line["price"] for line in lines)
    tax = sum((line["quantity"] * line["price"] * line["tax"] + 5000) // 10000 for line in lines)
    return {
        "date": invoice_date, "customer": clean_text(data.get("customer"), 120),
        "payment": payment, "items": lines, "subtotal": subtotal,
        "tax": tax, "total": subtotal + tax,
    }


def invoice_id(value):
    value = clean_text(value, 36)
    if str(UUID(value)) != value:
        raise ValueError("Invalid invoice ID.")
    return value


def imported_invoice(data):
    invoice = invoice_fields(data)
    number = clean_text(data.get("number"), 15)
    if not re.fullmatch(r"[0-9A-F]{8}-[0-9]{6}", number):
        raise ValueError("Invalid invoice number.")
    return {"id": invoice_id(data.get("id")), "number": number, **invoice}


class Store:
    def __init__(self, path, cloud):
        self.path = path
        self.cloud = cloud
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS invoices (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    id TEXT NOT NULL UNIQUE,
                    number TEXT NOT NULL UNIQUE,
                    body TEXT NOT NULL,
                    pending INTEGER NOT NULL CHECK (pending IN (0, 1))
                );
            """)
            db.executemany("INSERT OR IGNORE INTO settings VALUES (?, ?)", [
                ("terminal", secrets.token_hex(4).upper()), ("number", "0"),
                ("cursor", "0"), ("mode", "cloud" if cloud else "desktop"),
            ])
            if self.setting(db, "mode") != ("cloud" if cloud else "desktop"):
                raise ValueError("Use a separate database file for each desktop or cloud server.")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def setting(self, db, name):
        return db.execute("SELECT value FROM settings WHERE name = ?", (name,)).fetchone()["value"]

    def save(self, data):
        fields = invoice_fields(data)
        key = invoice_id(data.get("id"))
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT body FROM invoices WHERE id = ?", (key,)).fetchone()
            if existing:
                invoice = json.loads(existing["body"])
                if any(invoice[name] != value for name, value in fields.items()):
                    raise Conflict("This invoice ID already belongs to a different invoice.")
                return invoice
            counter = int(self.setting(db, "number")) + 1
            if counter > 999999:
                raise ValueError("This terminal has reached its invoice-number limit.")
            number = f"{self.setting(db, 'terminal')}-{counter:06d}"
            invoice = {"id": key, "number": number, **fields}
            self.insert(db, invoice, pending=not self.cloud)
            db.execute("UPDATE settings SET value = ? WHERE name = 'number'", (str(counter),))
            return invoice

    def insert(self, db, invoice, pending=False):
        existing = db.execute(
            "SELECT body FROM invoices WHERE id = ? OR number = ?",
            (invoice["id"], invoice["number"]),
        ).fetchall()
        if existing:
            if len(existing) == 1 and json.loads(existing[0]["body"]) == invoice:
                return
            raise Conflict(f"Invoice {invoice['number']} conflicts with a saved invoice.")
        db.execute(
            "INSERT INTO invoices (id, number, body, pending) VALUES (?, ?, ?, ?)",
            (invoice["id"], invoice["number"], json.dumps(invoice), int(pending)),
        )

    def accept(self, data):
        invoice = imported_invoice(data)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            self.insert(db, invoice)
        return {"id": invoice["id"]}

    def overview(self):
        with self.connect() as db:
            rows = db.execute("SELECT body, pending FROM invoices ORDER BY seq DESC").fetchall()
        return [dict(json.loads(row["body"]), pending=bool(row["pending"])) for row in rows]

    def pending(self):
        with self.connect() as db:
            rows = db.execute(
                "SELECT body FROM invoices WHERE pending = 1 ORDER BY seq LIMIT ?", (PAGE_SIZE,),
            ).fetchall()
        return [json.loads(row["body"]) for row in rows]

    def acknowledge(self, key):
        with self.connect() as db:
            db.execute("UPDATE invoices SET pending = 0 WHERE id = ?", (key,))

    def cursor(self):
        with self.connect() as db:
            return int(self.setting(db, "cursor"))

    def feed(self, cursor):
        with self.connect() as db:
            rows = db.execute(
                "SELECT seq, body FROM invoices WHERE seq > ? ORDER BY seq LIMIT ?",
                (cursor, PAGE_SIZE),
            ).fetchall()
        return {"invoices": [json.loads(row["body"]) for row in rows],
                "cursor": rows[-1]["seq"] if rows else cursor}

    def receive(self, page, previous):
        invoices = [imported_invoice(data) for data in page["invoices"]]
        cursor = page["cursor"]
        if type(cursor) is not int or cursor < previous or (invoices and cursor == previous):
            raise ValueError("Invalid cloud sync response.")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for invoice in invoices:
                self.insert(db, invoice)
            db.execute("UPDATE settings SET value = ? WHERE name = 'cursor'", (str(cursor),))
        return len(invoices)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Sync:
    def __init__(self, store, url, username, token):
        self.store = store
        self.url = url
        self.authorization = "Basic " + base64.b64encode(f"{username}:{token}".encode()).decode()
        self.opener = build_opener(NoRedirect())
        self.wake = threading.Event()
        self.status = "Connecting" if url else "Local only"
        self.last_synced = None

    def call(self, path, data=None):
        body = None if data is None else json.dumps(data).encode()
        request = Request(
            self.url + path, data=body,
            headers={"Authorization": self.authorization, "Content-Type": "application/json",
                     "X-Shop-Request": "1"},
        )
        with self.opener.open(request, timeout=5) as response:
            return json.load(response)

    def cycle(self):
        while batch := self.store.pending():
            for invoice in batch:
                if self.call("/api/sync/invoices", invoice).get("id") != invoice["id"]:
                    raise ValueError("Cloud did not confirm the invoice.")
                self.store.acknowledge(invoice["id"])
        count = PAGE_SIZE
        while count == PAGE_SIZE:
            cursor = self.store.cursor()
            count = self.store.receive(self.call(f"/api/sync/invoices?after={cursor}"), cursor)

    def run(self):
        while True:
            self.wake.clear()
            try:
                self.cycle()
                self.last_synced = datetime.now().astimezone().isoformat()
                self.status = "Connected"
            except HTTPError as error:
                self.status = f"Sync issue (HTTP {error.code}). Local invoices are saved."
            except (TimeoutError, URLError, OSError):
                self.status = "Cloud unreachable. Retrying automatically."
            except (ValueError, TypeError, KeyError, Conflict, sqlite3.Error):
                self.status = "Sync could not finish. Retrying automatically."
            self.wake.wait(5)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def reply(self, status, body, mime="application/json", **headers):
        if mime == "application/json":
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        for name, value in headers.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        if not self.server.store.cloud:
            if self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}":
                return True
            self.reply(403, {"error": "Open this terminal from its Windows launcher."})
            return False
        auth = self.headers.get("Authorization", "")
        scheme, _, encoded = auth.partition(" ")
        if scheme.lower() == "basic":
            try:
                decoded = base64.b64decode(encoded, validate=True)
                if secrets.compare_digest(decoded, self.server.credentials):
                    return True
            except (ValueError, binascii.Error):
                pass
        self.reply(401, {"error": "Sign in to access this shop."},
                   WWW_Authenticate='Basic realm="Gnapika Shopee", charset="UTF-8"')
        return False

    def do_GET(self):
        if not self.allowed():
            return
        request = urlsplit(self.path)
        store = self.server.store
        if request.path == "/api/invoices":
            self.reply(200, {"invoices": store.overview(),
                             "status": "Cloud workspace" if store.cloud else self.server.sync.status,
                             "lastSynced": self.server.sync.last_synced})
        elif request.path == "/api/sync/invoices" and store.cloud:
            try:
                cursor = int(parse_qs(request.query).get("after", ["0"])[0])
                if not 0 <= cursor <= 2**63 - 1:
                    raise ValueError
            except ValueError:
                self.reply(400, {"error": "Invalid sync cursor."})
                return
            self.reply(200, store.feed(cursor))
        else:
            files = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
                     "/app.js": ("app.js", "text/javascript")}
            if request.path not in files:
                self.reply(404, {"error": "Page not found."})
                return
            name, mime = files[request.path]
            self.reply(200, (WEB / name).read_bytes(), f"{mime}; charset=utf-8")

    def do_POST(self):
        if not self.allowed():
            return
        if self.headers.get("X-Shop-Request") != "1":
            self.reply(403, {"error": "Invalid request origin."})
            return
        store = self.server.store
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 65536 or self.headers.get_content_type() != "application/json":
                raise ValueError("Invalid invoice request.")
            data = json.loads(self.rfile.read(size))
            if self.path == "/api/invoices":
                invoice = store.save(data)
                self.server.sync.wake.set()
                self.reply(201, invoice)
            elif self.path == "/api/sync/invoices" and store.cloud:
                self.reply(200, store.accept(data))
            elif self.path == "/api/sync/wake" and not store.cloud:
                self.server.sync.wake.set()
                self.reply(200, {"ok": True})
            else:
                self.reply(404, {"error": "Page not found."})
        except Conflict as error:
            self.reply(409, {"error": str(error)})
        except (ValueError, TypeError) as error:
            self.reply(400, {"error": str(error)})
        except sqlite3.Error:
            self.reply(503, {"error": "Storage is temporarily unavailable. Retry the same invoice."})


def main():
    parser = argparse.ArgumentParser(description=BRAND)
    parser.add_argument("--cloud", action="store_true")
    parser.add_argument("--open", action="store_true", dest="open_browser")
    parser.add_argument("--port", type=int)
    parser.add_argument("--data", type=Path)
    args = parser.parse_args()
    directory = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local" / "share")) / "Gnapika"
    database = args.data or directory / ("cloud.sqlite" if args.cloud else "terminal.sqlite")
    url = os.environ.get("SHOP_CLOUD_URL", "").rstrip("/")
    username = os.environ.get("SHOP_CLOUD_USER", "owner")
    token = os.environ.get("SHOP_CLOUD_PASSWORD", "")
    if args.cloud or url:
        if len(token) < 16 or not username or ":" in username:
            parser.error("Set SHOP_CLOUD_USER and a SHOP_CLOUD_PASSWORD of at least 16 characters.")
    if url:
        target = urlsplit(url)
        loopback = target.scheme == "http" and target.hostname in {"127.0.0.1", "localhost"}
        if (target.scheme != "https" and not loopback) or not target.netloc or any(
            (target.path, target.query, target.fragment, target.username, target.password)
        ):
            parser.error("SHOP_CLOUD_URL must be an HTTPS origin without a path or credentials.")
    store = Store(database, args.cloud)
    sync = Sync(store, "" if args.cloud else url, username, token)
    port = args.port if args.port is not None else (8790 if args.cloud else 8789)
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        server.store = store
        server.sync = sync
        server.credentials = f"{username}:{token}".encode()
        if sync.url:
            threading.Thread(target=sync.run, daemon=True).start()
        local = f"http://127.0.0.1:{server.server_port}"
        print(f"{BRAND} · {local}", flush=True)
        if args.open_browser:
            threading.Timer(0.25, webbrowser.open, args=(local,)).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
