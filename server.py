"""COOBA Trà Sữa & Đồ Uống - Local Backend & Real-time Order Server.

Uses only Python 3 standard library (http.server, sqlite3, json, urllib, hmac, hashlib).
Serves the storefront (/), owner dashboard (/admin), and JSON/SSE APIs.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import hmac
import json
import os
import queue
import re
import secrets
import sqlite3
import threading
import urllib.error
import urllib.parse
import urllib.request
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
MENU_PATH = BASE_DIR / "menu.json"
DEFAULT_DB_PATH = BASE_DIR / "cooba.db"

PHONE_RE = re.compile(r"^0\d{9,10}$")
ORDER_CODE_RE = re.compile(r"^[A-Z0-9_-]{4,32}$")

ALLOWED_STATIC_FILES: dict[str, tuple[str, str]] = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/admin": ("admin.html", "text/html; charset=utf-8"),
    "/admin.html": ("admin.html", "text/html; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
    "/admin.js": ("admin.js", "application/javascript; charset=utf-8"),
    "/menu.json": ("menu.json", "application/json; charset=utf-8"),
}

VALID_STATUSES = {
    "Chờ thanh toán",
    "Chờ quán xác nhận",
    "Đang pha chế",
    "Đang giao",
    "Hoàn thành",
    "Đã hủy",
}

VALID_PAYMENT_STATUSES = {
    "UNPAID",
    "PAID_CLAIMED",
    "PAID_CONFIRMED",
}

DEFAULT_SETTINGS = {
    "bank_code": os.environ.get("COOBA_BANK_CODE", "Techcombank"),
    "bank_account": os.environ.get("COOBA_BANK_ACCOUNT", "9868555999"),
    "bank_owner": os.environ.get("COOBA_BANK_OWNER", "NGUYEN THI KIM HOANG"),
    "telegram_bot_token": os.environ.get("COOBA_TG_TOKEN", ""),
    "telegram_chat_id": os.environ.get("COOBA_TG_CHAT_ID", ""),
    "webhook_url": os.environ.get("COOBA_WEBHOOK_URL", ""),
    "shop_phone": os.environ.get("COOBA_SHOP_PHONE", ""),
    "shop_address": os.environ.get("COOBA_SHOP_ADDRESS", ""),
}


def now_vn_iso() -> str:
    tz = dt.timezone(dt.timedelta(hours=7))
    return dt.datetime.now(tz).isoformat(timespec="seconds")


def today_vn_prefix() -> str:
    tz = dt.timezone(dt.timedelta(hours=7))
    return dt.datetime.now(tz).strftime("%y%m%d")


def format_vnd(amount: int) -> str:
    return f"{amount:,}".replace(",", ".") + "đ"


def hash_pin(pin: str, salt: str | None = None) -> str:
    if salt is None:
        salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 100_000).hex()
    return f"{salt}${digest}"


def verify_pin(pin: str, stored: str) -> bool:
    if "$" not in stored:
        return False
    salt, expected = stored.split("$", 1)
    actual = hashlib.pbkdf2_hmac("sha256", pin.encode("utf-8"), salt.encode("utf-8"), 100_000).hex()
    return hmac.compare_digest(actual, expected)


class EventBroker:
    """Thread-safe Server-Sent Events pub/sub broker for admin dashboards."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: list[queue.Queue[tuple[str, dict[str, Any]]]] = []

    def subscribe(self) -> queue.Queue[tuple[str, dict[str, Any]]]:
        q: queue.Queue[tuple[str, dict[str, Any]]] = queue.Queue(maxsize=100)
        with self._lock:
            self._subscribers.append(q)
        return q

    def unsubscribe(self, q: queue.Queue[tuple[str, dict[str, Any]]]) -> None:
        with self._lock:
            if q in self._subscribers:
                self._subscribers.remove(q)

    def publish(self, event: str, data: dict[str, Any]) -> None:
        with self._lock:
            subscribers = list(self._subscribers)
        for q in subscribers:
            try:
                q.put_nowait((event, data))
            except queue.Full:
                pass


class CoobaStore:
    """SQLite persistence and business logic for COOBA."""

    def __init__(self, db_path: Path, menu_path: Path = MENU_PATH, default_pin: str = "cooba123") -> None:
        self.db_path = Path(db_path)
        self.menu_path = Path(menu_path)
        self.default_pin = default_pin
        self.menu = self._load_menu()
        self.products_by_name = {p["name"]: p for p in self.menu["products"]}
        self.products_by_id = {p["id"]: p for p in self.menu["products"]}
        self.toppings_by_name = {t["name"]: t for t in self.menu["toppings"]}
        self.toppings_by_id = {t["id"]: t for t in self.menu["toppings"]}
        self._order_lock = threading.Lock()
        self._init_db()

    def _load_menu(self) -> dict[str, Any]:
        with self.menu_path.open("r", encoding="utf-8") as f:
            return json.load(f)

    @contextlib.contextmanager
    def _db(self):
        conn = sqlite3.connect(self.db_path, timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        try:
            yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._db() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS orders (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    code TEXT UNIQUE NOT NULL,
                    customer_name TEXT NOT NULL,
                    customer_phone TEXT NOT NULL,
                    delivery_type TEXT NOT NULL DEFAULT 'delivery',
                    customer_address TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    payment_method TEXT NOT NULL DEFAULT 'vietqr',
                    payment_status TEXT NOT NULL DEFAULT 'UNPAID',
                    status TEXT NOT NULL DEFAULT 'Chờ thanh toán',
                    items_json TEXT NOT NULL,
                    total INTEGER NOT NULL,
                    point_awarded INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    paid_claimed_at TEXT,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone);
                CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);

                CREATE TABLE IF NOT EXISTS members (
                    phone TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    points INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                """
            )
            for key, value in DEFAULT_SETTINGS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                    (key, value),
                )
            conn.execute(
                "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                ("admin_pin_hash", hash_pin(self.default_pin)),
            )
            conn.execute(
                "INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                ("auth_secret", secrets.token_hex(32)),
            )
            conn.commit()

    def get_settings(self) -> dict[str, str]:
        with self._db() as conn:
            rows = conn.execute("SELECT key, value FROM settings").fetchall()
        return {r["key"]: r["value"] for r in rows}

    def get_public_shop_info(self) -> dict[str, str]:
        settings = self.get_settings()
        return {
            "bank_code": settings.get("bank_code", DEFAULT_SETTINGS["bank_code"]),
            "bank_account": settings.get("bank_account", DEFAULT_SETTINGS["bank_account"]),
            "bank_owner": settings.get("bank_owner", DEFAULT_SETTINGS["bank_owner"]),
            "shop_phone": settings.get("shop_phone", ""),
            "shop_address": settings.get("shop_address", ""),
        }

    def update_settings(self, updates: dict[str, str], new_pin: str | None = None) -> dict[str, str]:
        allowed_keys = set(DEFAULT_SETTINGS.keys())
        with self._db() as conn:
            for key, val in updates.items():
                if key in allowed_keys:
                    conn.execute(
                        "INSERT INTO settings(key, value) VALUES (?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        (key, str(val).strip()),
                    )
            if new_pin is not None:
                pin_clean = new_pin.strip()
                if len(pin_clean) < 4:
                    raise ValueError("Mật khẩu phải có ít nhất 4 ký tự.")
                conn.execute(
                    "INSERT INTO settings(key, value) VALUES ('admin_pin_hash', ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (hash_pin(pin_clean),),
                )
            conn.commit()
        return self.get_admin_settings_view()

    def get_admin_settings_view(self) -> dict[str, Any]:
        s = self.get_settings()
        return {
            "bank_code": s.get("bank_code", ""),
            "bank_account": s.get("bank_account", ""),
            "bank_owner": s.get("bank_owner", ""),
            "telegram_bot_token": s.get("telegram_bot_token", ""),
            "telegram_chat_id": s.get("telegram_chat_id", ""),
            "webhook_url": s.get("webhook_url", ""),
            "shop_phone": s.get("shop_phone", ""),
            "shop_address": s.get("shop_address", ""),
        }

    def verify_admin_pin(self, pin: str) -> bool:
        stored = self.get_settings().get("admin_pin_hash", "")
        return verify_pin(pin, stored)

    def create_auth_token(self) -> str:
        secret = self.get_settings()["auth_secret"].encode("utf-8")
        exp = int(dt.datetime.now(dt.timezone.utc).timestamp()) + 7 * 86400
        nonce = secrets.token_hex(8)
        payload = f"{exp}.{nonce}"
        sig = hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()
        return f"{payload}.{sig}"

    def verify_auth_token(self, token: str | None) -> bool:
        if not token or token.count(".") != 2:
            return False
        exp_str, nonce, sig = token.split(".", 2)
        try:
            exp = int(exp_str)
        except ValueError:
            return False
        if exp < int(dt.datetime.now(dt.timezone.utc).timestamp()):
            return False
        secret = self.get_settings()["auth_secret"].encode("utf-8")
        expected_sig = hmac.new(secret, f"{exp_str}.{nonce}".encode("utf-8"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig, expected_sig)

    def build_vietqr_url(self, code: str, total: int) -> str:
        shop = self.get_public_shop_info()
        bank = urllib.parse.quote(shop["bank_code"])
        account = urllib.parse.quote(shop["bank_account"])
        owner = urllib.parse.quote(shop["bank_owner"])
        add_info = urllib.parse.quote(f"{code} THANH TOAN")
        return (
            f"https://img.vietqr.io/image/{bank}-{account}-compact2.png"
            f"?amount={total}&addInfo={add_info}&accountName={owner}"
        )

    def _row_to_order(self, row: sqlite3.Row) -> dict[str, Any]:
        total = int(row["total"])
        code = row["code"]
        return {
            "id": row["id"],
            "code": code,
            "customer_name": row["customer_name"],
            "customer_phone": row["customer_phone"],
            "delivery_type": row["delivery_type"],
            "customer_address": row["customer_address"],
            "note": row["note"],
            "payment_method": row["payment_method"],
            "payment_status": row["payment_status"],
            "status": row["status"],
            "items": json.loads(row["items_json"]),
            "total": total,
            "point_awarded": bool(row["point_awarded"]),
            "created_at": row["created_at"],
            "paid_claimed_at": row["paid_claimed_at"],
            "updated_at": row["updated_at"],
            "vietqr_url": self.build_vietqr_url(code, total) if row["payment_method"] == "vietqr" else "",
        }

    def _normalize_items(self, raw_items: Any) -> tuple[list[dict[str, Any]], int]:
        if not isinstance(raw_items, list) or not raw_items:
            raise ValueError("Giỏ hàng trống, vui lòng chọn ít nhất 1 món.")

        normalized: list[dict[str, Any]] = []
        total = 0

        for raw in raw_items:
            if not isinstance(raw, dict):
                raise ValueError("Dữ liệu món không hợp lệ.")

            product = self.products_by_id.get(raw.get("productId")) or self.products_by_name.get(raw.get("name"))
            if not product:
                raise ValueError(f"Món không tồn tại trong menu: {raw.get('name', '')}")

            size = str(raw.get("size", "")).upper()
            size_price_k = product["prices"].get(size, 0)
            if size_price_k <= 0:
                raise ValueError(f"Size {size} không khả dụng cho món {product['name']}.")

            qty = int(raw.get("qty", 1))
            if qty < 1 or qty > 50:
                raise ValueError("Số lượng mỗi món phải từ 1 đến 50.")

            topping_name = str(raw.get("topping", "Không")).strip() or "Không"
            topping_price_k = 0
            if topping_name != "Không":
                topping = self.toppings_by_id.get(raw.get("toppingId")) or self.toppings_by_name.get(topping_name)
                if not topping:
                    raise ValueError(f"Topping không hợp lệ: {topping_name}")
                topping_name = topping["name"]
                topping_price_k = int(topping["price"])

            sugar = str(raw.get("sugar", "100% đường")).strip() or "100% đường"
            ice = str(raw.get("ice", "100% đá")).strip() or "100% đá"

            unit_price = (int(size_price_k) + topping_price_k) * 1000
            line_total = unit_price * qty
            total += line_total

            normalized.append(
                {
                    "productId": product["id"],
                    "name": product["name"],
                    "size": size,
                    "topping": topping_name,
                    "sugar": sugar,
                    "ice": ice,
                    "qty": qty,
                    "unitPrice": unit_price,
                    "lineTotal": line_total,
                }
            )

        return normalized, total

    def _generate_order_code(self, conn: sqlite3.Connection) -> str:
        prefix = f"COOBA{today_vn_prefix()}"
        row = conn.execute(
            "SELECT code FROM orders WHERE code LIKE ? ORDER BY id DESC LIMIT 1",
            (f"{prefix}%",),
        ).fetchone()
        seq = 1
        if row:
            tail = row["code"][len(prefix):]
            if tail.isdigit():
                seq = int(tail) + 1
        while True:
            candidate = f"{prefix}{seq:03d}"
            exists = conn.execute("SELECT 1 FROM orders WHERE code = ?", (candidate,)).fetchone()
            if not exists:
                return candidate
            seq += 1

    def create_order(self, payload: dict[str, Any]) -> dict[str, Any]:
        name = str(payload.get("name", "")).strip()
        phone = str(payload.get("phone", "")).strip()
        delivery_type = str(payload.get("deliveryType", "delivery")).strip()
        if delivery_type not in {"delivery", "pickup"}:
            delivery_type = "delivery"
        address = str(payload.get("address", "")).strip()
        note = str(payload.get("note", "")).strip()
        payment_method = str(payload.get("paymentMethod", "vietqr")).strip()
        if payment_method not in {"vietqr", "cod"}:
            payment_method = "vietqr"

        if not name:
            raise ValueError("Vui lòng nhập họ và tên.")
        if not PHONE_RE.match(phone):
            raise ValueError("Số điện thoại không hợp lệ (bắt đầu bằng 0, 10–11 số).")
        if delivery_type == "delivery" and not address:
            raise ValueError("Vui lòng nhập địa chỉ giao hàng.")
        if delivery_type == "pickup" and not address:
            address = "Nhận tại quán COOBA"

        items, total = self._normalize_items(payload.get("items"))
        now = now_vn_iso()
        initial_status = "Chờ thanh toán" if payment_method == "vietqr" else "Chờ quán xác nhận"

        with self._order_lock:
            with self._db() as conn:
                code = self._generate_order_code(conn)
                conn.execute(
                    """
                    INSERT INTO orders (
                        code, customer_name, customer_phone, delivery_type,
                        customer_address, note, payment_method, payment_status,
                        status, items_json, total, point_awarded, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?, ?, 0, ?, ?)
                    """,
                    (
                        code,
                        name,
                        phone,
                        delivery_type,
                        address,
                        note,
                        payment_method,
                        initial_status,
                        json.dumps(items, ensure_ascii=False),
                        total,
                        now,
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO members(phone, name, points, updated_at) VALUES (?, ?, 0, ?)
                    ON CONFLICT(phone) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
                    """,
                    (phone, name, now),
                )
                conn.commit()
                row = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
                return self._row_to_order(row)

    def mark_payment_claimed(self, code: str) -> dict[str, Any] | None:
        code = code.strip().upper()
        if not ORDER_CODE_RE.match(code):
            return None
        now = now_vn_iso()
        with self._order_lock:
            with self._db() as conn:
                row = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
                if not row:
                    return None
                next_payment_status = row["payment_status"]
                if next_payment_status == "UNPAID":
                    next_payment_status = "PAID_CLAIMED"
                next_status = row["status"]
                if next_status == "Chờ thanh toán":
                    next_status = "Chờ quán xác nhận"
                paid_at = row["paid_claimed_at"] or now
                conn.execute(
                    """
                    UPDATE orders
                    SET payment_status = ?, status = ?, paid_claimed_at = ?, updated_at = ?
                    WHERE code = ?
                    """,
                    (next_payment_status, next_status, paid_at, now, code),
                )
                conn.commit()
                updated = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
                return self._row_to_order(updated)

    def get_order_by_code(self, code: str) -> dict[str, Any] | None:
        code = code.strip().upper()
        if not ORDER_CODE_RE.match(code):
            return None
        with self._db() as conn:
            row = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
        return self._row_to_order(row) if row else None

    def get_member_and_orders(self, phone: str) -> dict[str, Any] | None:
        phone = phone.strip()
        if not PHONE_RE.match(phone):
            return None
        with self._db() as conn:
            member = conn.execute("SELECT * FROM members WHERE phone = ?", (phone,)).fetchone()
            orders = conn.execute(
                "SELECT * FROM orders WHERE customer_phone = ? ORDER BY id DESC LIMIT 20",
                (phone,),
            ).fetchall()
        if not member and not orders:
            return None
        return {
            "member": {
                "phone": member["phone"],
                "name": member["name"],
                "points": int(member["points"]),
            }
            if member
            else None,
            "orders": [self._row_to_order(r) for r in orders],
        }

    def list_orders_with_summary(self) -> dict[str, Any]:
        with self._db() as conn:
            rows = conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT 200").fetchall()
        orders = [self._row_to_order(r) for r in rows]
        today_prefix = dt.datetime.now(dt.timezone(dt.timedelta(hours=7))).strftime("%Y-%m-%d")
        today_orders = [o for o in orders if o["created_at"].startswith(today_prefix)]
        confirmed_revenue_today = sum(
            o["total"]
            for o in today_orders
            if o["status"] != "Đã hủy" and (o["payment_status"] == "PAID_CONFIRMED" or o["status"] == "Hoàn thành")
        )
        return {
            "orders": orders,
            "summary": {
                "todayCount": len(today_orders),
                "claimedCount": sum(1 for o in orders if o["payment_status"] == "PAID_CLAIMED" and o["status"] != "Đã hủy"),
                "preparingCount": sum(1 for o in orders if o["status"] in {"Chờ quán xác nhận", "Đang pha chế", "Đang giao"}),
                "todayConfirmedRevenue": confirmed_revenue_today,
            },
        }

    def update_order_admin(
        self,
        code: str,
        status: str | None = None,
        payment_status: str | None = None,
    ) -> dict[str, Any] | None:
        code = code.strip().upper()
        if not ORDER_CODE_RE.match(code):
            return None
        if status is not None and status not in VALID_STATUSES:
            raise ValueError("Trạng thái đơn hàng không hợp lệ.")
        if payment_status is not None and payment_status not in VALID_PAYMENT_STATUSES:
            raise ValueError("Trạng thái thanh toán không hợp lệ.")

        now = now_vn_iso()
        with self._order_lock:
            with self._db() as conn:
                row = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
                if not row:
                    return None

                next_status = status if status is not None else row["status"]
                next_payment = payment_status if payment_status is not None else row["payment_status"]

                if next_payment == "PAID_CONFIRMED" and next_status in {"Chờ thanh toán", "Chờ quán xác nhận"}:
                    next_status = "Đang pha chế"

                award_now = next_status == "Hoàn thành" and int(row["point_awarded"]) == 0
                next_awarded = 1 if (award_now or int(row["point_awarded"]) == 1) else 0
                if next_status == "Hoàn thành" and row["payment_method"] == "cod" and next_payment == "UNPAID":
                    next_payment = "PAID_CONFIRMED"

                conn.execute(
                    """
                    UPDATE orders
                    SET status = ?, payment_status = ?, point_awarded = ?, updated_at = ?
                    WHERE code = ?
                    """,
                    (next_status, next_payment, next_awarded, now, code),
                )
                if award_now:
                    conn.execute(
                        """
                        INSERT INTO members(phone, name, points, updated_at) VALUES (?, ?, 1, ?)
                        ON CONFLICT(phone) DO UPDATE SET
                            name = excluded.name,
                            points = members.points + 1,
                            updated_at = excluded.updated_at
                        """,
                        (row["customer_phone"], row["customer_name"], now),
                    )
                conn.commit()
                updated = conn.execute("SELECT * FROM orders WHERE code = ?", (code,)).fetchone()
                return self._row_to_order(updated)


def format_order_notification(order: dict[str, Any], event_label: str) -> str:
    items_lines = []
    for idx, it in enumerate(order["items"], start=1):
        items_lines.append(
            f"{idx}. {it['name']} (Size {it['size']} x{it['qty']}) - {it['topping']} | {it['ice']}, {it['sugar']} -> {format_vnd(it['lineTotal'])}"
        )
    delivery_label = "Giao tận nơi" if order["delivery_type"] == "delivery" else "Nhận tại quán"
    pay_label = "Chuyển khoản VietQR" if order["payment_method"] == "vietqr" else "Tiền mặt (COD)"
    lines = [
        f"{event_label}",
        f"Mã đơn: {order['code']}",
        f"Tổng tiền: {format_vnd(order['total'])} ({pay_label})",
        f"Trạng thái: {order['status']} | Thanh toán: {order['payment_status']}",
        f"Khách hàng: {order['customer_name']} - {order['customer_phone']}",
        f"Hình thức: {delivery_label} ({order['customer_address']})",
        "Món đặt:",
        *items_lines,
    ]
    if order.get("note"):
        lines.append(f"Ghi chú: {order['note']}")
    return "\n".join(lines)


def send_http_json(url: str, payload: dict[str, Any], timeout: float = 8.0) -> tuple[bool, str]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "COOBA-OrderNotifier/1.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return (200 <= resp.status < 300, f"HTTP {resp.status}")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")[:200]
        return False, f"HTTP {exc.code}: {body}"
    except Exception as exc:
        return False, str(exc)


def dispatch_external_notifications(settings: dict[str, str], text: str, order: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    bot_token = settings.get("telegram_bot_token", "").strip()
    chat_id = settings.get("telegram_chat_id", "").strip()
    webhook_url = settings.get("webhook_url", "").strip()

    if bot_token and chat_id:
        tg_url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
        ok, detail = send_http_json(tg_url, {"chat_id": chat_id, "text": text})
        results.append({"channel": "telegram", "ok": ok, "detail": detail})

    if webhook_url:
        payload = {
            "text": text,
            "content": text,
            "order": order,
        }
        ok, detail = send_http_json(webhook_url, payload)
        results.append({"channel": "webhook", "ok": ok, "detail": detail})

    return results


def spawn_notification(store: CoobaStore, event_label: str, order: dict[str, Any]) -> None:
    settings = store.get_settings()
    if not ((settings.get("telegram_bot_token") and settings.get("telegram_chat_id")) or settings.get("webhook_url")):
        return
    text = format_order_notification(order, event_label)
    t = threading.Thread(target=dispatch_external_notifications, args=(settings, text, order), daemon=True)
    t.start()


def make_handler(store: CoobaStore, broker: EventBroker) -> type[BaseHTTPRequestHandler]:
    class CoobaRequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep server output concise.
            return

        def _send_json(self, status: int, data: Any, extra_headers: dict[str, str] | None = None) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 1_000_000:
                raise ValueError("Dữ liệu gửi lên không hợp lệ.")
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Payload JSON phải là object.")
            return data

        def _get_admin_token(self, query_params: dict[str, list[str]]) -> str | None:
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                return auth[7:].strip()
            cookie_header = self.headers.get("Cookie", "")
            if cookie_header:
                cookie = SimpleCookie()
                cookie.load(cookie_header)
                if "cooba_admin_token" in cookie:
                    return cookie["cooba_admin_token"].value
            if "token" in query_params and query_params["token"]:
                return query_params["token"][0]
            return None

        def _require_admin(self, query_params: dict[str, list[str]]) -> bool:
            token = self._get_admin_token(query_params)
            if not store.verify_auth_token(token):
                self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Vui lòng đăng nhập quyền chủ quán."})
                return False
            return True

        def _serve_static(self, path: str) -> None:
            entry = ALLOWED_STATIC_FILES.get(path)
            if not entry:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Không tìm thấy tài nguyên."})
                return
            filename, content_type = entry
            file_path = BASE_DIR / filename
            if not file_path.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "File không tồn tại."})
                return
            data = file_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(data)

        def _handle_sse(self) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            sub = broker.subscribe()
            try:
                welcome = json.dumps({"ok": True, "time": now_vn_iso()}, ensure_ascii=False)
                self.wfile.write(f"event: connected\ndata: {welcome}\n\n".encode("utf-8"))
                self.wfile.flush()
                while True:
                    try:
                        event_name, payload = sub.get(timeout=20)
                        encoded = json.dumps(payload, ensure_ascii=False)
                        msg = f"event: {event_name}\ndata: {encoded}\n\n".encode("utf-8")
                        self.wfile.write(msg)
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass
            finally:
                broker.unsubscribe(sub)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/health":
                self._send_json(HTTPStatus.OK, {"ok": True, "time": now_vn_iso()})
                return

            if path == "/api/menu":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "menu": store.menu,
                        "shop": store.get_public_shop_info(),
                    },
                )
                return

            if path == "/api/members":
                phone = (query.get("phone") or [""])[0].strip()
                if not PHONE_RE.match(phone):
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Số điện thoại không hợp lệ."})
                    return
                result = store.get_member_and_orders(phone)
                if not result:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Chưa tìm thấy thông tin thành viên."})
                    return
                self._send_json(HTTPStatus.OK, result)
                return

            if path.startswith("/api/orders/"):
                code = path[len("/api/orders/"):].strip("/")
                order = store.get_order_by_code(code)
                if not order:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Không tìm thấy mã đơn này."})
                    return
                self._send_json(HTTPStatus.OK, {"order": order})
                return

            if path == "/api/admin/me":
                if not self._require_admin(query):
                    return
                self._send_json(HTTPStatus.OK, {"authenticated": True})
                return

            if path == "/api/admin/orders":
                if not self._require_admin(query):
                    return
                self._send_json(HTTPStatus.OK, store.list_orders_with_summary())
                return

            if path == "/api/admin/settings":
                if not self._require_admin(query):
                    return
                self._send_json(HTTPStatus.OK, {"settings": store.get_admin_settings_view()})
                return

            if path == "/api/admin/events":
                if not self._require_admin(query):
                    return
                self._handle_sse()
                return

            self._serve_static(path)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/orders":
                try:
                    body = self._read_json()
                    order = store.create_order(body)
                except ValueError as exc:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return
                except Exception:
                    self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Không thể tạo đơn hàng."})
                    return

                broker.publish("order_created", {"order": order})
                label = "🧋 ĐƠN HÀNG MỚI TẠI COOBA" if order["payment_method"] == "cod" else "🧾 ĐƠN MỚI (CHỜ CHUYỂN KHOẢN)"
                spawn_notification(store, label, order)
                self._send_json(HTTPStatus.CREATED, {"order": order})
                return

            if path.startswith("/api/orders/") and path.endswith("/notify-paid"):
                code = path[len("/api/orders/") : -len("/notify-paid")].strip("/")
                order = store.mark_payment_claimed(code)
                if not order:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Không tìm thấy mã đơn."})
                    return
                broker.publish("payment_claimed", {"order": order})
                spawn_notification(store, "💰 KHÁCH BÁO ĐÃ THANH TOÁN – VUI LÒNG KIỂM TRA MÃ ĐƠN", order)
                self._send_json(HTTPStatus.OK, {"order": order})
                return

            if path == "/api/admin/login":
                try:
                    body = self._read_json()
                except ValueError as exc:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return
                pin = str(body.get("pin", ""))
                if not store.verify_admin_pin(pin):
                    self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Mật khẩu chủ quán không đúng."})
                    return
                token = store.create_auth_token()
                cookie = f"cooba_admin_token={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800"
                self._send_json(HTTPStatus.OK, {"authenticated": True, "token": token}, {"Set-Cookie": cookie})
                return

            if path == "/api/admin/logout":
                cookie = "cooba_admin_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
                self._send_json(HTTPStatus.OK, {"authenticated": False}, {"Set-Cookie": cookie})
                return

            if path == "/api/admin/test-notification":
                if not self._require_admin(query):
                    return
                settings = store.get_settings()
                sample_text = (
                    "🔔 TEST THÔNG BÁO COOBA\n"
                    "Mã đơn mẫu: COOBA_TEST001\n"
                    "Nếu bạn nhận được tin nhắn này, hệ thống gửi mã đơn cho chủ quán đã hoạt động!"
                )
                results = dispatch_external_notifications(settings, sample_text, None)
                if not results:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"error": "Chưa cấu hình Telegram Bot hoặc Webhook URL."},
                    )
                    return
                self._send_json(HTTPStatus.OK, {"results": results})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint không tồn tại."})

        def do_PATCH(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path.startswith("/api/admin/orders/"):
                if not self._require_admin(query):
                    return
                code = path[len("/api/admin/orders/"):].strip("/")
                try:
                    body = self._read_json()
                    updated = store.update_order_admin(
                        code,
                        status=body.get("status"),
                        payment_status=body.get("payment_status"),
                    )
                except ValueError as exc:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return
                if not updated:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Không tìm thấy mã đơn."})
                    return
                broker.publish("order_updated", {"order": updated})
                self._send_json(HTTPStatus.OK, {"order": updated})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint không tồn tại."})

        def do_PUT(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            query = urllib.parse.parse_qs(parsed.query)

            if path == "/api/admin/settings":
                if not self._require_admin(query):
                    return
                try:
                    body = self._read_json()
                    new_pin = body.get("new_pin")
                    if new_pin is not None and not str(new_pin).strip():
                        new_pin = None
                    updated = store.update_settings(body, new_pin=new_pin)
                except ValueError as exc:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
                    return
                self._send_json(HTTPStatus.OK, {"settings": updated})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint không tồn tại."})

    return CoobaRequestHandler


def create_server(
    host: str = "0.0.0.0",
    port: int = 8000,
    db_path: Path = DEFAULT_DB_PATH,
    default_pin: str = "cooba123",
) -> tuple[ThreadingHTTPServer, CoobaStore, EventBroker]:
    store = CoobaStore(db_path=db_path, default_pin=default_pin)
    broker = EventBroker()
    handler_cls = make_handler(store, broker)
    server = ThreadingHTTPServer((host, port), handler_cls)
    return server, store, broker


def main() -> None:
    host = os.environ.get("COOBA_HOST", "0.0.0.0")
    port = int(os.environ.get("PORT") or os.environ.get("COOBA_PORT", "8000"))
    db_path = Path(os.environ.get("COOBA_DB_PATH", str(DEFAULT_DB_PATH)))
    default_pin = os.environ.get("COOBA_ADMIN_PIN", "cooba123")

    server, _, _ = create_server(host=host, port=port, db_path=db_path, default_pin=default_pin)
    print(f"COOBA server running at http://localhost:{port}")
    print(f"Owner dashboard:      http://localhost:{port}/admin (PIN mặc định: {default_pin})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping COOBA server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
