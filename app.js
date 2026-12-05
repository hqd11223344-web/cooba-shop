const FALLBACK_MENU = {
  categories: ["Tất cả", "Best seller", "Trà sữa", "Trà", "Matcha", "Cacao"],
  products: [
    { id: "ts-truyen-thong", name: "Trà sữa truyền thống", cat: "Trà sữa", emoji: "🧋", prices: { M: 19, L: 25, XL: 35 } },
    { id: "ts-thai-xanh", name: "Trà sữa Thái xanh", cat: "Trà sữa", emoji: "🥛", prices: { M: 20, L: 25, XL: 35 } },
    { id: "ts-thai-do", name: "Trà sữa Thái đỏ", cat: "Trà sữa", emoji: "🧋", prices: { M: 20, L: 30, XL: 35 } },
    { id: "st-tcdd", name: "Sữa tươi trân châu đường đen", cat: "Trà sữa", emoji: "🤎", prices: { M: 0, L: 30, XL: 40 } },
    { id: "tra-oi-hong", name: "Trà ổi hồng", cat: "Trà", emoji: "🍹", prices: { M: 25, L: 35, XL: 0 } },
    { id: "tra-xoai-chanh-day", name: "Trà xoài chanh dây", cat: "Trà", emoji: "🥭", prices: { M: 25, L: 35, XL: 0 } },
    { id: "tra-atiso", name: "Trà atiso", cat: "Trà", emoji: "🍷", prices: { M: 25, L: 35, XL: 0 } },
    { id: "tra-nho", name: "Trà nho", cat: "Trà", emoji: "🍇", prices: { M: 0, L: 25, XL: 35 } },
    { id: "tra-viet-quat", name: "Trà việt quất", cat: "Trà", emoji: "🫐", prices: { M: 0, L: 25, XL: 35 } },
    { id: "tra-tac", name: "Trà tắc", cat: "Trà", emoji: "🍋", prices: { M: 15, L: 25, XL: 0 } },
    { id: "matcha-latte", name: "Matcha latte", cat: "Matcha", emoji: "🍵", prices: { M: 25, L: 32, XL: 40 } },
    { id: "matcha-coldwhisk", name: "Matcha coldwhisk", cat: "Matcha", emoji: "🍵", prices: { M: 29, L: 36, XL: 45 } },
    { id: "matcha-latte-uji", name: "Matcha latte Nhật (uji)", cat: "Matcha", emoji: "🍵", prices: { M: 30, L: 38, XL: 48 } },
    { id: "matcha-coldwhisk-nhat", name: "Matcha coldwhisk Nhật", cat: "Matcha", emoji: "🍵", prices: { M: 32, L: 42, XL: 52 } },
    { id: "matcha-caramel", name: "Matcha caramel", cat: "Matcha", emoji: "🍵", prices: { M: 28, L: 39, XL: 45 } },
    { id: "matcha-latte-cheese", name: "Matcha latte kem cheese", cat: "Matcha", emoji: "🍵", prices: { M: 35, L: 40, XL: 48 } },
    { id: "matcha-caramel-db", name: "Matcha caramel (bản đặc biệt)", cat: "Matcha", emoji: "🍵", prices: { M: 33, L: 42, XL: 52 } },
    { id: "matcha-cheese-oreo", name: "Matcha kem cheese + oreo", cat: "Matcha", emoji: "🍵", prices: { M: 35, L: 44, XL: 58 } },
    { id: "cacao-latte", name: "Cacao latte", cat: "Cacao", emoji: "☕", prices: { M: 35, L: 40, XL: 48 } },
    { id: "cacao-bac-ha", name: "Cacao bạc hà", cat: "Cacao", emoji: "🌿", prices: { M: 39, L: 42, XL: 50 } },
    { id: "cacao-latte-caramel", name: "Cacao latte + caramel", cat: "Cacao", emoji: "🍫", prices: { M: 38, L: 42, XL: 50 } },
    { id: "bo-gia-dua-non", name: "Bơ già dừa non", cat: "Best seller", emoji: "🥑", prices: { M: 30, L: 40, XL: 60 } },
  ],
  toppings: [
    { id: "tc-hoang-kim", name: "Trân châu hoàng kim", price: 5 },
    { id: "tc-den", name: "Trân châu đen", price: 5 },
    { id: "tc-trang", name: "Trân châu trắng", price: 5 },
    { id: "kem-pho-mai", name: "Kem phô mai", price: 8 },
    { id: "thach-pho-mai", name: "Thạch phô mai", price: 6 },
  ],
  sugarOptions: ["100% đường", "70% đường", "50% đường", "Ít đường", "Không đường"],
  iceOptions: ["100% đá", "Ít đá", "Không đá", "Đá riêng"],
};

let menuData = FALLBACK_MENU;
let shopInfo = {
  bank_code: "Techcombank",
  bank_account: "9868555999",
  bank_owner: "NGUYEN THI KIM HOANG",
  shop_phone: "",
  shop_address: "",
};

let activeCategory = "Tất cả";
let cart = loadJson("coobaCart", []);
let currentOrder = null;

function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function saveCart() {
  localStorage.setItem("coobaCart", JSON.stringify(cart));
}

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
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function paymentStatusBadge(status) {
  if (status === "PAID_CONFIRMED") return '<span class="badge badge-paid">Đã xác nhận thanh toán</span>';
  if (status === "PAID_CLAIMED") return '<span class="badge badge-claimed">Đã báo CK – chờ quán đối soát</span>';
  return '<span class="badge badge-unpaid">Chưa thanh toán</span>';
}

function orderStatusBadge(status) {
  if (status === "Hoàn thành") return `<span class="badge badge-done">${escapeHtml(status)}</span>`;
  if (status === "Đã hủy") return `<span class="badge badge-cancel">${escapeHtml(status)}</span>`;
  return `<span class="badge badge-status">${escapeHtml(status)}</span>`;
}

function getCardPrice(product, size, toppingId) {
  const base = Number(product.prices[size] || 0);
  const topping = menuData.toppings.find((t) => t.id === toppingId);
  return (base + (topping ? Number(topping.price) : 0)) * 1000;
}

function updateCardPrice(idx) {
  const product = menuData.products[idx];
  const size = document.getElementById(`size-${idx}`).value;
  const toppingId = document.getElementById(`top-${idx}`).value;
  document.getElementById(`price-${idx}`).textContent = money(getCardPrice(product, size, toppingId));
}

function renderFilters() {
  const el = document.getElementById("filters");
  el.innerHTML = menuData.categories
    .map(
      (cat) =>
        `<button class="chip ${activeCategory === cat ? "active" : ""}" onclick="selectCategory('${escapeHtml(cat)}')">${escapeHtml(cat)}</button>`
    )
    .join("");
}

function selectCategory(cat) {
  activeCategory = cat;
  renderMenu();
}

function renderMenu() {
  renderFilters();
  const q = (document.getElementById("search").value || "").trim().toLowerCase();
  const list = menuData.products.filter(
    (p) => (activeCategory === "Tất cả" || p.cat === activeCategory) && p.name.toLowerCase().includes(q)
  );

  const container = document.getElementById("products");
  if (!list.length) {
    container.innerHTML = '<p class="empty">Không tìm thấy món phù hợp.</p>';
    return;
  }

  container.innerHTML = list
    .map((p) => {
      const idx = menuData.products.indexOf(p);
      const sizes = Object.entries(p.prices).filter(([, price]) => price > 0);
      const firstPrice = sizes[0][1] * 1000;
      return `
      <article class="card">
        <div class="drink">${escapeHtml(p.emoji)}</div>
        <div class="cardbody">
          <h3>${escapeHtml(p.name)}</h3>
          <div class="desc">${escapeHtml(p.cat)} · Tùy chỉnh đá, đường &amp; topping</div>
          <div class="price" id="price-${idx}">${money(firstPrice)}</div>
          <div class="card-controls">
            <select id="size-${idx}" onchange="updateCardPrice(${idx})">
              ${sizes.map(([s, v]) => `<option value="${s}">Size ${s} – ${v}k</option>`).join("")}
            </select>
            <select id="top-${idx}" onchange="updateCardPrice(${idx})">
              <option value="">Không thêm topping</option>
              ${menuData.toppings.map((t) => `<option value="${t.id}">${escapeHtml(t.name)} (+${t.price}k)</option>`).join("")}
            </select>
            <div class="row">
              <select id="ice-${idx}">
                ${menuData.iceOptions.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("")}
              </select>
              <select id="sugar-${idx}">
                ${menuData.sugarOptions.map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("")}
              </select>
            </div>
          </div>
          <button class="btn" onclick="addToCart(${idx})">＋ Thêm vào giỏ</button>
        </div>
      </article>`;
    })
    .join("");
}

function addToCart(idx) {
  const product = menuData.products[idx];
  const size = document.getElementById(`size-${idx}`).value;
  const toppingId = document.getElementById(`top-${idx}`).value;
  const ice = document.getElementById(`ice-${idx}`).value;
  const sugar = document.getElementById(`sugar-${idx}`).value;
  const topping = menuData.toppings.find((t) => t.id === toppingId);
  const unitPrice = getCardPrice(product, size, toppingId);

  const existing = cart.find(
    (item) =>
      item.productId === product.id &&
      item.size === size &&
      item.toppingId === (topping ? topping.id : "") &&
      item.ice === ice &&
      item.sugar === sugar
  );

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      productId: product.id,
      name: product.name,
      size,
      toppingId: topping ? topping.id : "",
      topping: topping ? topping.name : "Không",
      ice,
      sugar,
      unitPrice,
      qty: 1,
    });
  }

  saveCart();
  renderCart();
  showToast(`Đã thêm ${product.name} (Size ${size}) vào giỏ!`);
}

function changeQty(idx, delta) {
  if (!cart[idx]) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) {
    cart.splice(idx, 1);
  }
  saveCart();
  renderCart();
}

function removeItem(idx) {
  cart.splice(idx, 1);
  saveCart();
  renderCart();
}

function clearCart() {
  cart = [];
  saveCart();
  renderCart();
}

function renderCart() {
  const box = document.getElementById("cartItems");
  const clearBtn = document.getElementById("clearCartBtn");
  const totalQty = cart.reduce((sum, x) => sum + x.qty, 0);
  const totalPrice = cart.reduce((sum, x) => sum + x.unitPrice * x.qty, 0);

  document.getElementById("cartCount").textContent = totalQty;
  document.getElementById("total").textContent = money(totalPrice);
  clearBtn.style.display = cart.length ? "inline-block" : "none";

  if (!cart.length) {
    box.innerHTML = '<div class="empty">Bạn chưa chọn món nào.</div>';
    return;
  }

  box.innerHTML = cart
    .map(
      (item, idx) => `
      <div class="cartline">
        <div>
          <b>${escapeHtml(item.name)}</b>
          <div class="cartline-meta">
            Size ${escapeHtml(item.size)} · ${escapeHtml(item.topping)} · ${escapeHtml(item.ice)} · ${escapeHtml(item.sugar)}
          </div>
          <div class="cartline-meta">${money(item.unitPrice)} / ly</div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end">
          <div class="qty-box">
            <button class="qty-btn" type="button" onclick="changeQty(${idx}, -1)">-</button>
            <b>${item.qty}</b>
            <button class="qty-btn" type="button" onclick="changeQty(${idx}, 1)">+</button>
          </div>
          <b style="min-width:74px;text-align:right">${money(item.unitPrice * item.qty)}</b>
          <button class="chip" type="button" onclick="removeItem(${idx})">Xóa</button>
        </div>
      </div>`
    )
    .join("");
}

function getSelectedRadio(name) {
  const checked = document.querySelector(`input[name="${name}"]:checked`);
  return checked ? checked.value : "";
}

function syncCheckoutUI() {
  const deliveryType = getSelectedRadio("deliveryType");
  const paymentMethod = getSelectedRadio("paymentMethod");

  document.querySelectorAll("#deliveryTypeGroup .radio-pill").forEach((pill) => {
    const input = pill.querySelector("input");
    pill.classList.toggle("selected", input.checked);
  });
  document.querySelectorAll("#paymentMethodGroup .radio-pill").forEach((pill) => {
    const input = pill.querySelector("input");
    pill.classList.toggle("selected", input.checked);
  });

  document.getElementById("addressField").style.display = deliveryType === "delivery" ? "block" : "none";

  const totalQty = cart.reduce((sum, x) => sum + x.qty, 0);
  const totalPrice = cart.reduce((sum, x) => sum + x.unitPrice * x.qty, 0);
  const payDesc =
    paymentMethod === "vietqr"
      ? "Chuyển khoản qua QR Techcombank và gửi mã đơn ngay cho chủ quán."
      : "Thanh toán tiền mặt khi nhận đồ uống.";

  document.getElementById("checkoutSummary").innerHTML = `
    <b>Tóm tắt:</b> ${totalQty} ly · Tổng tiền <b style="color:#d94375">${money(totalPrice)}</b><br>
    ${payDesc}
  `;
}

function openCheckoutModal() {
  if (!cart.length) {
    showToast("Bạn hãy chọn món trước nhé!");
    return;
  }
  const savedProfile = loadJson("coobaCustomerProfile", {});
  if (savedProfile.name && !document.getElementById("custName").value) {
    document.getElementById("custName").value = savedProfile.name;
  }
  if (savedProfile.phone && !document.getElementById("custPhone").value) {
    document.getElementById("custPhone").value = savedProfile.phone;
  }
  if (savedProfile.address && !document.getElementById("custAddress").value) {
    document.getElementById("custAddress").value = savedProfile.address;
  }
  syncCheckoutUI();
  document.getElementById("checkoutModal").classList.add("show");
}

function closeCheckoutModal() {
  document.getElementById("checkoutModal").classList.remove("show");
}

async function createOrder() {
  const name = document.getElementById("custName").value.trim();
  const phone = document.getElementById("custPhone").value.trim();
  const deliveryType = getSelectedRadio("deliveryType") || "delivery";
  const address = document.getElementById("custAddress").value.trim();
  const note = document.getElementById("custNote").value.trim();
  const paymentMethod = getSelectedRadio("paymentMethod") || "vietqr";

  if (!name) {
    alert("Vui lòng nhập họ và tên.");
    return;
  }
  if (!/^0\d{9,10}$/.test(phone)) {
    alert("Vui lòng nhập số điện thoại hợp lệ (bắt đầu bằng 0, gồm 10–11 số).");
    return;
  }
  if (deliveryType === "delivery" && !address) {
    alert("Vui lòng nhập địa chỉ giao hàng.");
    return;
  }

  localStorage.setItem("coobaCustomerProfile", JSON.stringify({ name, phone, address }));

  const btn = document.getElementById("submitOrderBtn");
  btn.disabled = true;
  btn.textContent = "Đang tạo mã đơn...";

  if (window.location.protocol === "file:") {
    const code = "COOBA" + Date.now().toString().slice(-7);
    const total = cart.reduce((sum, x) => sum + x.unitPrice * x.qty, 0);
    const addInfo = encodeURIComponent(`${code} THANH TOAN`);
    const owner = encodeURIComponent(shopInfo.bank_owner);
    const vietqr_url =
      paymentMethod === "vietqr"
        ? `https://img.vietqr.io/image/${encodeURIComponent(shopInfo.bank_code)}-${encodeURIComponent(shopInfo.bank_account)}-compact2.png?amount=${total}&addInfo=${addInfo}&accountName=${owner}`
        : "";
    currentOrder = {
      code,
      customer_name: name,
      customer_phone: phone,
      delivery_type: deliveryType,
      customer_address: address || "Nhận tại quán COOBA",
      note,
      payment_method: paymentMethod,
      payment_status: "UNPAID",
      status: paymentMethod === "vietqr" ? "Chờ thanh toán (chế độ file tĩnh)" : "Đã tạo đơn (chế độ file tĩnh)",
      items: cart.map((x) => ({ ...x, lineTotal: x.unitPrice * x.qty })),
      total,
      created_at: new Date().toLocaleString("vi-VN"),
      vietqr_url,
      offlineDemo: true,
    };
    clearCart();
    closeCheckoutModal();
    showOrderPaymentModal(currentOrder);
    renderTrackedOrder(currentOrder);
    showToast("Đang chạy file tĩnh – hãy bật server.py để chủ quán nhận đơn tự động!");
    btn.disabled = false;
    btn.textContent = "Tạo mã đơn & thanh toán";
    return;
  }

  try {
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        phone,
        deliveryType,
        address,
        note,
        paymentMethod,
        items: cart,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Không thể tạo đơn hàng.");
    }

    currentOrder = data.order;
    localStorage.setItem("coobaLastOrderCode", currentOrder.code);
    document.getElementById("trackCode").value = currentOrder.code;

    clearCart();
    closeCheckoutModal();
    showOrderPaymentModal(currentOrder);
    renderTrackedOrder(currentOrder);
  } catch (err) {
    alert(err.message || "Có lỗi khi kết nối máy chủ.");
  } finally {
    btn.disabled = false;
    btn.textContent = "Tạo mã đơn & thanh toán";
  }
}

function showOrderPaymentModal(order) {
  currentOrder = order;
  document.getElementById("payOrderCode").textContent = order.code;
  const qrEl = document.getElementById("qr");
  const detailsEl = document.getElementById("paymentDetails");
  const transferEl = document.getElementById("transferText");
  const notifyBox = document.getElementById("notifyPaidBox");

  if (order.payment_method === "vietqr") {
    document.getElementById("paymentModalTitle").textContent = "Thanh toán COOBA 💗";
    document.getElementById("paymentModalSub").textContent = "Quét mã QR, sau đó bấm nút xác nhận để gửi mã đơn tới chủ quán";
    detailsEl.innerHTML = `
      <h2 style="margin:6px 0;color:#d94375">${money(order.total)}</h2>
      <div style="font-size:13px">${escapeHtml(shopInfo.bank_code)} · <b>${escapeHtml(shopInfo.bank_account)}</b><br>Chủ TK: ${escapeHtml(shopInfo.bank_owner)}</div>
    `;
    qrEl.src = order.vietqr_url;
    qrEl.style.display = "block";
    transferEl.innerHTML = `
      <b>Nội dung chuyển khoản:</b>
      <div class="row" style="margin-top:6px;justify-content:space-between">
        <code>${escapeHtml(order.code)} THANH TOAN</code>
        <button class="chip" type="button" onclick="copyTransferContent()">Copy nội dung</button>
      </div>
      <div style="margin-top:8px">Sau khi chuyển khoản thành công, hãy bấm nút xanh bên dưới để chủ quán nhận được mã đơn ngay lập tức.</div>
    `;

    if (order.payment_status === "PAID_CLAIMED" || order.payment_status === "PAID_CONFIRMED") {
      notifyBox.innerHTML = `
        <div class="note" style="background:#ecfdf5;border-color:#a7f3d0;color:#065f46">
          ✅ <b>Chủ quán đã nhận được mã đơn ${escapeHtml(order.code)}!</b><br>
          Trạng thái hiện tại: <b>${escapeHtml(order.status)}</b>
        </div>
      `;
    } else {
      notifyBox.innerHTML = `
        <button class="btn btn-green" id="notifyPaidBtn" style="width:100%" onclick="notifyOwnerPaid()">
          ✅ Tôi đã chuyển khoản – Gửi mã đơn cho quán
        </button>
      `;
    }
  } else {
    document.getElementById("paymentModalTitle").textContent = "Đặt đơn thành công! 🎉";
    document.getElementById("paymentModalSub").textContent = "Chủ quán đã nhận được mã đơn của bạn";
    detailsEl.innerHTML = `<h2 style="margin:6px 0;color:#d94375">${money(order.total)}</h2><p class="sub">Thanh toán tiền mặt (COD)</p>`;
    qrEl.style.display = "none";
    transferEl.innerHTML = `
      <b>Trạng thái:</b> ${escapeHtml(order.status)}<br>
      <b>Người nhận:</b> ${escapeHtml(order.customer_name)} – ${escapeHtml(order.customer_phone)}<br>
      <b>Địa chỉ:</b> ${escapeHtml(order.customer_address)}
    `;
    notifyBox.innerHTML = `
      <div class="note" style="background:#ecfdf5;border-color:#a7f3d0;color:#065f46">
        ✅ <b>Quán đã nhận mã đơn ${escapeHtml(order.code)}</b> và sẽ chuẩn bị đồ uống ngay!
      </div>
    `;
  }

  document.getElementById("paymentModal").classList.add("show");
}

function closePaymentModal() {
  document.getElementById("paymentModal").classList.remove("show");
}

async function notifyOwnerPaid() {
  if (!currentOrder) return;
  if (currentOrder.offlineDemo) {
    copyOrderSummary();
    alert("Bạn đang mở trực tiếp file index.html (không có server). Chi tiết đơn & mã đơn đã được copy – hoặc hãy chạy start_cooba.bat để chủ quán nhận mã đơn tự động!");
    return;
  }
  const btn = document.getElementById("notifyPaidBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Đang gửi mã đơn tới quán...";
  }
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(currentOrder.code)}/notify-paid`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Không thể gửi thông báo.");
    }
    currentOrder = data.order;
    showOrderPaymentModal(currentOrder);
    renderTrackedOrder(currentOrder);
    showToast(`Đã gửi mã đơn ${currentOrder.code} cho chủ quán!`);
  } catch (err) {
    alert(err.message || "Có lỗi xảy ra.");
    if (btn) {
      btn.disabled = false;
      btn.textContent = "✅ Tôi đã chuyển khoản – Gửi mã đơn cho quán";
    }
  }
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    prompt("Copy nội dung bên dưới:", text);
  }
}

function copyOrderCode() {
  if (!currentOrder) return;
  copyText(currentOrder.code, `Đã copy mã đơn ${currentOrder.code}`);
}

function copyTransferContent() {
  if (!currentOrder) return;
  copyText(`${currentOrder.code} THANH TOAN`, "Đã copy nội dung chuyển khoản!");
}

function copyOrderSummary() {
  if (!currentOrder) return;
  const lines = [
    `ĐƠN COOBA - MÃ ĐƠN: ${currentOrder.code}`,
    `Khách: ${currentOrder.customer_name} (${currentOrder.customer_phone})`,
    `Địa chỉ: ${currentOrder.customer_address}`,
    ...currentOrder.items.map(
      (it) => `- ${it.name} (Size ${it.size} x${it.qty}, ${it.topping}, ${it.ice}, ${it.sugar}): ${money(it.lineTotal)}`
    ),
    `Tổng: ${money(currentOrder.total)}`,
  ];
  if (currentOrder.note) lines.push(`Ghi chú: ${currentOrder.note}`);
  copyText(lines.join("\n"), "Đã copy chi tiết đơn để gửi Zalo/tin nhắn!");
}

function renderTrackedOrder(order) {
  const box = document.getElementById("trackResult");
  if (!order) {
    box.innerHTML = "";
    return;
  }
  const reopenBtn =
    order.payment_method === "vietqr" && order.payment_status === "UNPAID" && order.status !== "Đã hủy"
      ? `<button class="btn btn-sm" style="margin-top:10px" onclick="reopenPayment('${escapeHtml(order.code)}')">Mở QR &amp; gửi mã đơn</button>`
      : "";

  box.innerHTML = `
    <div class="note">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <b>Mã đơn: ${escapeHtml(order.code)}</b>
        <div>${orderStatusBadge(order.status)} ${paymentStatusBadge(order.payment_status)}</div>
      </div>
      <div style="margin-top:8px">
        ${order.items.map((it) => `• ${escapeHtml(it.name)} (Size ${escapeHtml(it.size)} x${it.qty})`).join("<br>")}
      </div>
      <div style="margin-top:8px"><b>Tổng tiền:</b> ${money(order.total)}</div>
      <div class="sub">Đặt lúc: ${escapeHtml(order.created_at)}</div>
      ${reopenBtn}
    </div>
  `;
}

async function reopenPayment(code) {
  const res = await fetch(`/api/orders/${encodeURIComponent(code)}`);
  if (res.ok) {
    const data = await res.json();
    showOrderPaymentModal(data.order);
  }
}

async function lookupOrder() {
  const code = document.getElementById("trackCode").value.trim().toUpperCase();
  const box = document.getElementById("trackResult");
  if (!code) {
    box.innerHTML = '<p class="sub">Vui lòng nhập mã đơn cần kiểm tra.</p>';
    return;
  }
  try {
    const res = await fetch(`/api/orders/${encodeURIComponent(code)}`);
    const data = await res.json();
    if (!res.ok) {
      box.innerHTML = `<p class="sub">${escapeHtml(data.error || "Không tìm thấy mã đơn.")}</p>`;
      return;
    }
    renderTrackedOrder(data.order);
  } catch {
    box.innerHTML = '<p class="sub">Không thể kết nối máy chủ.</p>';
  }
}

async function lookupMember() {
  const phone = document.getElementById("lookupPhone").value.trim();
  const box = document.getElementById("memberInfo");
  if (!/^0\d{9,10}$/.test(phone)) {
    box.innerHTML = '<p class="sub">Vui lòng nhập số điện thoại hợp lệ (0...).</p>';
    return;
  }
  try {
    const res = await fetch(`/api/members?phone=${encodeURIComponent(phone)}`);
    const data = await res.json();
    if (!res.ok) {
      box.innerHTML = `<p class="sub">${escapeHtml(data.error || "Chưa tìm thấy thành viên.")}</p>`;
      return;
    }
    const m = data.member;
    const recent = (data.orders || [])
      .slice(0, 5)
      .map(
        (o) =>
          `<div style="margin-top:6px;font-size:12px">• <b>${escapeHtml(o.code)}</b> – ${money(o.total)} – ${orderStatusBadge(o.status)}</div>`
      )
      .join("");
    box.innerHTML = `
      <div class="note">
        <b>Xin chào ${escapeHtml(m.name)}!</b>
        <h2 style="margin:6px 0">⭐ ${m.points} điểm</h2>
        <div class="sub">${escapeHtml(m.phone)}</div>
        ${recent ? `<div style="margin-top:10px"><b>Đơn gần đây:</b>${recent}</div>` : ""}
      </div>
    `;
  } catch {
    box.innerHTML = '<p class="sub">Không thể kết nối máy chủ.</p>';
  }
}

async function initStorefront() {
  try {
    const res = await fetch("/api/menu");
    if (res.ok) {
      const data = await res.json();
      if (data.menu) menuData = data.menu;
      if (data.shop) shopInfo = data.shop;
      const footerInfo = [shopInfo.shop_address, shopInfo.shop_phone].filter(Boolean).join(" · ");
      if (footerInfo) {
        document.getElementById("footerShopInfo").textContent = footerInfo;
      }
    }
  } catch {
    // Keep fallback menu if running without backend.
  }

  renderMenu();
  renderCart();

  const lastCode = localStorage.getItem("coobaLastOrderCode");
  if (lastCode) {
    document.getElementById("trackCode").value = lastCode;
    lookupOrder();
  }
}

window.addEventListener("DOMContentLoaded", initStorefront);
