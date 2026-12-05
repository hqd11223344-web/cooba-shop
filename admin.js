let ordersData = [];
let summaryData = { todayCount: 0, claimedCount: 0, preparingCount: 0, todayConfirmedRevenue: 0 };
let activeFilter = "Tất cả";
let soundEnabled = localStorage.getItem("coobaAdminSound") !== "off";
let eventSource = null;
let pollTimer = null;

const ADMIN_FILTERS = [
  "Tất cả",
  "Khách báo đã CK",
  "Chờ thanh toán",
  "Chờ quán xác nhận",
  "Đang pha chế",
  "Đang giao",
  "Hoàn thành",
  "Đã hủy",
];

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function money(amount) {
  return Number(amount || 0).toLocaleString("vi-VN") + "đ";
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
}

function syncSoundButton() {
  document.getElementById("soundToggleBtn").textContent = soundEnabled ? "🔔 Âm báo: Bật" : "🔕 Âm báo: Tắt";
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  localStorage.setItem("coobaAdminSound", soundEnabled ? "on" : "off");
  syncSoundButton();
  if (soundEnabled) playChime();
}

function playChime(doubleBeep = false) {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playNote = (freq, startOffset, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + duration);
    };
    playNote(880, 0, 0.22);
    playNote(1174.66, 0.14, 0.28);
    if (doubleBeep) {
      playNote(880, 0.45, 0.22);
      playNote(1318.51, 0.59, 0.32);
    }
  } catch {
    // Ignore autoplay restriction errors before user interaction.
  }
}

function setLiveStatus(connected) {
  const dot = document.getElementById("liveDot");
  const txt = document.getElementById("liveText");
  dot.classList.toggle("offline", !connected);
  txt.textContent = connected ? "Đang nhận đơn trực tiếp" : "Đang kết nối lại...";
}

function switchTab(tab) {
  const isOrders = tab === "orders";
  document.getElementById("ordersTab").style.display = isOrders ? "block" : "none";
  document.getElementById("settingsTab").style.display = isOrders ? "none" : "block";
  document.getElementById("tabOrdersBtn").classList.toggle("active", isOrders);
  document.getElementById("tabSettingsBtn").classList.toggle("active", !isOrders);
  if (!isOrders) {
    loadSettings();
  }
}

async function checkAuth() {
  try {
    const res = await fetch("/api/admin/me", { credentials: "same-origin" });
    if (res.ok) {
      showDashboard();
      return;
    }
  } catch {
    // Fall through to login panel.
  }
  showLogin();
}

function showLogin() {
  document.getElementById("loginPanel").style.display = "block";
  document.getElementById("dashboard").style.display = "none";
  document.getElementById("adminTopActions").style.display = "none";
  stopRealtime();
}

function showDashboard() {
  document.getElementById("loginPanel").style.display = "none";
  document.getElementById("dashboard").style.display = "block";
  document.getElementById("adminTopActions").style.display = "flex";
  syncSoundButton();
  loadOrders();
  startRealtime();
}

async function loginAdmin() {
  const pin = document.getElementById("adminPinInput").value;
  const errEl = document.getElementById("loginError");
  errEl.textContent = "";

  const res = await fetch("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ pin }),
  });
  const data = await res.json();
  if (!res.ok) {
    errEl.textContent = data.error || "Đăng nhập thất bại.";
    return;
  }
  document.getElementById("adminPinInput").value = "";
  showDashboard();
}

async function logoutAdmin() {
  await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" });
  showLogin();
}

function startRealtime() {
  stopRealtime();
  if (typeof EventSource !== "undefined") {
    eventSource = new EventSource("/api/admin/events");
    eventSource.addEventListener("connected", () => setLiveStatus(true));
    eventSource.addEventListener("order_created", (ev) => {
      const payload = JSON.parse(ev.data);
      const order = payload.order;
      playChime(false);
      showBanner(`🧋 Có đơn mới! Mã đơn: <b>${escapeHtml(order.code)}</b> – ${money(order.total)} (${escapeHtml(order.customer_name)})`);
      loadOrders();
    });
    eventSource.addEventListener("payment_claimed", (ev) => {
      const payload = JSON.parse(ev.data);
      const order = payload.order;
      playChime(true);
      showBanner(`💰 KHÁCH VỪA BÁO CHUYỂN KHOẢN! Mã đơn: <b>${escapeHtml(order.code)}</b> – ${money(order.total)} (${escapeHtml(order.customer_name)} – ${escapeHtml(order.customer_phone)})`);
      loadOrders();
    });
    eventSource.addEventListener("order_updated", () => {
      loadOrders();
    });
    eventSource.onerror = () => {
      setLiveStatus(false);
    };
  }
  pollTimer = setInterval(loadOrders, 10000);
}

function stopRealtime() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function showBanner(htmlMsg) {
  const banner = document.getElementById("alertBanner");
  banner.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <span>${htmlMsg}</span>
      <button class="chip" type="button" onclick="document.getElementById('alertBanner').style.display='none'">Đã thấy</button>
    </div>
  `;
  banner.style.display = "block";
}

async function loadOrders() {
  const res = await fetch("/api/admin/orders", { credentials: "same-origin" });
  if (res.status === 401) {
    showLogin();
    return;
  }
  if (!res.ok) return;
  const data = await res.json();
  ordersData = data.orders || [];
  summaryData = data.summary || summaryData;
  renderKpis();
  renderOrders();
}

function renderKpis() {
  document.getElementById("kpiToday").textContent = summaryData.todayCount;
  document.getElementById("kpiClaimed").textContent = summaryData.claimedCount;
  document.getElementById("kpiPreparing").textContent = summaryData.preparingCount;
  document.getElementById("kpiRevenue").textContent = money(summaryData.todayConfirmedRevenue);
}

function renderFilters() {
  const el = document.getElementById("adminFilters");
  el.innerHTML = ADMIN_FILTERS.map((f) => {
    let count = 0;
    if (f === "Tất cả") count = ordersData.length;
    else if (f === "Khách báo đã CK") count = ordersData.filter((o) => o.payment_status === "PAID_CLAIMED" && o.status !== "Đã hủy").length;
    else count = ordersData.filter((o) => o.status === f).length;
    return `<button class="chip ${activeFilter === f ? "active" : ""}" onclick="setFilter('${escapeHtml(f)}')">${escapeHtml(f)} (${count})</button>`;
  }).join("");
}

function setFilter(f) {
  activeFilter = f;
  renderOrders();
}

function paymentBadge(status) {
  if (status === "PAID_CONFIRMED") return '<span class="badge badge-paid">Đã xác nhận tiền</span>';
  if (status === "PAID_CLAIMED") return '<span class="badge badge-claimed">Khách báo đã CK – cần kiểm tra!</span>';
  return '<span class="badge badge-unpaid">Chưa thanh toán</span>';
}

function statusBadge(status) {
  if (status === "Hoàn thành") return `<span class="badge badge-done">${escapeHtml(status)}</span>`;
  if (status === "Đã hủy") return `<span class="badge badge-cancel">${escapeHtml(status)}</span>`;
  return `<span class="badge badge-status">${escapeHtml(status)}</span>`;
}

function renderOrders() {
  renderFilters();
  const q = (document.getElementById("adminSearch").value || "").trim().toLowerCase();

  const filtered = ordersData.filter((o) => {
    const matchFilter =
      activeFilter === "Tất cả"
        ? true
        : activeFilter === "Khách báo đã CK"
          ? o.payment_status === "PAID_CLAIMED" && o.status !== "Đã hủy"
          : o.status === activeFilter;

    const matchSearch =
      !q ||
      o.code.toLowerCase().includes(q) ||
      o.customer_name.toLowerCase().includes(q) ||
      o.customer_phone.toLowerCase().includes(q);

    return matchFilter && matchSearch;
  });

  const list = document.getElementById("ordersList");
  if (!filtered.length) {
    list.innerHTML = '<div class="empty">Không có đơn hàng nào khớp bộ lọc.</div>';
    return;
  }

  list.innerHTML = filtered
    .map((o) => {
      const isClaimed = o.payment_status === "PAID_CLAIMED" && o.status !== "Đã hủy";
      const deliveryLabel = o.delivery_type === "delivery" ? "🛵 Giao tận nơi" : "🏪 Nhận tại quán";
      const payMethodLabel = o.payment_method === "vietqr" ? "Chuyển khoản VietQR" : "Tiền mặt (COD)";

      const actions = [];
      if (o.status !== "Đã hủy") {
        if (o.payment_status !== "PAID_CONFIRMED") {
          actions.push(
            `<button class="btn btn-green btn-sm" onclick="updateOrder('${escapeHtml(o.code)}', {payment_status:'PAID_CONFIRMED'})">💰 Xác nhận đã nhận tiền</button>`
          );
        }
        if (o.status === "Chờ thanh toán" || o.status === "Chờ quán xác nhận") {
          actions.push(
            `<button class="btn btn-sm" onclick="updateOrder('${escapeHtml(o.code)}', {status:'Đang pha chế'})">🧋 Bắt đầu pha chế</button>`
          );
        }
        if (o.status === "Đang pha chế" && o.delivery_type === "delivery") {
          actions.push(
            `<button class="btn btn-amber btn-sm" onclick="updateOrder('${escapeHtml(o.code)}', {status:'Đang giao'})">🛵 Đang giao</button>`
          );
        }
        if (o.status !== "Hoàn thành") {
          actions.push(
            `<button class="btn btn-green btn-sm" onclick="updateOrder('${escapeHtml(o.code)}', {status:'Hoàn thành'})">✅ Hoàn thành (+1 điểm)</button>`
          );
          actions.push(
            `<button class="btn btn-outline btn-sm" style="color:#dc2626;border-color:#fca5a5" onclick="cancelOrder('${escapeHtml(o.code)}')">❌ Hủy</button>`
          );
        }
      }
      actions.push(`<button class="btn btn-outline btn-sm" onclick="openPrintModal('${escapeHtml(o.code)}')">🖨️ In bill</button>`);

      return `
      <article class="order-card ${isClaimed ? "highlight-claimed" : ""}">
        <div class="order-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="code-pill" style="font-size:15px;padding:5px 10px">${escapeHtml(o.code)}</span>
            <button class="chip" type="button" onclick="copyCode('${escapeHtml(o.code)}')">Copy mã</button>
            ${paymentBadge(o.payment_status)}
            ${statusBadge(o.status)}
          </div>
          <div style="font-size:18px;font-weight:900;color:#d94375">${money(o.total)}</div>
        </div>

        <div style="margin-top:10px;font-size:13px;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">
          <div>
            <b>Khách:</b> ${escapeHtml(o.customer_name)} – <a href="tel:${escapeHtml(o.customer_phone)}">${escapeHtml(o.customer_phone)}</a><br>
            <b>Hình thức:</b> ${deliveryLabel} – ${escapeHtml(o.customer_address)}
          </div>
          <div>
            <b>Thanh toán:</b> ${payMethodLabel}<br>
            <b>Đặt lúc:</b> ${escapeHtml(o.created_at)}
            ${o.paid_claimed_at ? `<br><b>Báo CK lúc:</b> ${escapeHtml(o.paid_claimed_at)}` : ""}
          </div>
        </div>

        <ul class="order-items-list">
          ${o.items
            .map(
              (it) =>
                `<li><b>${escapeHtml(it.name)}</b> (Size ${escapeHtml(it.size)} × ${it.qty}) — ${escapeHtml(it.topping)} · ${escapeHtml(it.ice)} · ${escapeHtml(it.sugar)} <b>(${money(it.lineTotal)})</b></li>`
            )
            .join("")}
        </ul>
        ${o.note ? `<div class="note" style="padding:8px 10px"><b>Ghi chú:</b> ${escapeHtml(o.note)}</div>` : ""}

        <div class="order-actions">${actions.join("")}</div>
      </article>`;
    })
    .join("");
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    showToast(`Đã copy mã đơn ${code}`);
  } catch {
    prompt("Copy mã đơn:", code);
  }
}

async function updateOrder(code, payload) {
  const res = await fetch(`/api/admin/orders/${encodeURIComponent(code)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    alert(data.error || "Không thể cập nhật đơn hàng.");
    return;
  }
  showToast(`Đã cập nhật đơn ${code}`);
  loadOrders();
}

function cancelOrder(code) {
  if (!confirm(`Bạn có chắc muốn hủy đơn ${code}?`)) return;
  updateOrder(code, { status: "Đã hủy" });
}

function openPrintModal(code) {
  const order = ordersData.find((o) => o.code === code);
  if (!order) return;
  document.getElementById("printArea").innerHTML = `
    <div style="text-align:center;border-bottom:1px dashed #999;padding-bottom:10px;margin-bottom:10px">
      <h2 style="margin:0;color:#000">COOBA – TRÀ SỮA &amp; ĐỒ UỐNG</h2>
      <div style="font-size:13px;margin-top:4px">HÓA ĐƠN BÁN HÀNG</div>
      <div style="font-size:18px;font-weight:900;margin-top:6px">MÃ ĐƠN: ${escapeHtml(order.code)}</div>
      <div style="font-size:12px">${escapeHtml(order.created_at)}</div>
    </div>
    <div style="font-size:13px;margin-bottom:10px">
      <b>Khách:</b> ${escapeHtml(order.customer_name)} (${escapeHtml(order.customer_phone)})<br>
      <b>Địa chỉ:</b> ${escapeHtml(order.customer_address)}<br>
      ${order.note ? `<b>Ghi chú:</b> ${escapeHtml(order.note)}<br>` : ""}
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      <thead>
        <tr style="border-bottom:1px solid #ccc;text-align:left">
          <th style="padding:4px 0">Món</th>
          <th style="padding:4px 0;text-align:center">SL</th>
          <th style="padding:4px 0;text-align:right">Tiền</th>
        </tr>
      </thead>
      <tbody>
        ${order.items
          .map(
            (it) => `
          <tr style="border-bottom:1px dotted #eee">
            <td style="padding:6px 0">
              <b>${escapeHtml(it.name)} (${escapeHtml(it.size)})</b><br>
              <small>${escapeHtml(it.topping)} · ${escapeHtml(it.ice)} · ${escapeHtml(it.sugar)}</small>
            </td>
            <td style="text-align:center">${it.qty}</td>
            <td style="text-align:right">${money(it.lineTotal)}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>
    <div style="display:flex;justify-content:space-between;font-size:17px;font-weight:900;border-top:1px dashed #999;padding-top:10px;margin-top:10px">
      <span>TỔNG CỘNG</span>
      <span>${money(order.total)}</span>
    </div>
    <div style="text-align:center;font-size:12px;margin-top:10px">Cảm ơn quý khách đã ủng hộ COOBA!</div>
  `;
  document.getElementById("printModal").classList.add("show");
}

function closePrintModal() {
  document.getElementById("printModal").classList.remove("show");
}

async function loadSettings() {
  const res = await fetch("/api/admin/settings", { credentials: "same-origin" });
  if (!res.ok) return;
  const data = await res.json();
  const s = data.settings || {};
  document.getElementById("setBankCode").value = s.bank_code || "";
  document.getElementById("setBankAccount").value = s.bank_account || "";
  document.getElementById("setBankOwner").value = s.bank_owner || "";
  document.getElementById("setShopPhone").value = s.shop_phone || "";
  document.getElementById("setShopAddress").value = s.shop_address || "";
  document.getElementById("setTgToken").value = s.telegram_bot_token || "";
  document.getElementById("setTgChatId").value = s.telegram_chat_id || "";
  document.getElementById("setWebhookUrl").value = s.webhook_url || "";
  document.getElementById("setNewPin").value = "";
}

async function saveSettings() {
  const statusEl = document.getElementById("settingsStatus");
  statusEl.textContent = "Đang lưu...";
  const payload = {
    bank_code: document.getElementById("setBankCode").value,
    bank_account: document.getElementById("setBankAccount").value,
    bank_owner: document.getElementById("setBankOwner").value,
    shop_phone: document.getElementById("setShopPhone").value,
    shop_address: document.getElementById("setShopAddress").value,
    telegram_bot_token: document.getElementById("setTgToken").value,
    telegram_chat_id: document.getElementById("setTgChatId").value,
    webhook_url: document.getElementById("setWebhookUrl").value,
  };
  const newPin = document.getElementById("setNewPin").value.trim();
  if (newPin) payload.new_pin = newPin;

  const res = await fetch("/api/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    statusEl.style.color = "#dc2626";
    statusEl.textContent = data.error || "Lưu thất bại.";
    return;
  }
  document.getElementById("setNewPin").value = "";
  statusEl.style.color = "#166534";
  statusEl.textContent = "✅ Đã lưu cài đặt thành công!";
  showToast("Đã lưu cài đặt!");
}

async function testNotification() {
  const statusEl = document.getElementById("settingsStatus");
  statusEl.style.color = "#633344";
  statusEl.textContent = "Đang gửi tin nhắn thử...";
  const res = await fetch("/api/admin/test-notification", {
    method: "POST",
    credentials: "same-origin",
  });
  const data = await res.json();
  if (!res.ok) {
    statusEl.style.color = "#dc2626";
    statusEl.textContent = data.error || "Gửi thử thất bại.";
    return;
  }
  const summary = (data.results || [])
    .map((r) => `${r.channel}: ${r.ok ? "Thành công" : "Lỗi (" + r.detail + ")"}`)
    .join(" | ");
  statusEl.style.color = "#166534";
  statusEl.textContent = "Kết quả: " + summary;
}

window.addEventListener("DOMContentLoaded", checkAuth);
