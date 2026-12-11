// =====================================================================
// app.js - điều hướng, đăng nhập, sơ đồ bàn, gọi món, thanh toán, danh sách bill
//
// Bí quyết "không delay":
//  1. Menu/bàn lưu sẵn trong máy (localStorage) -> mở app là vẽ ngay, không chờ mạng.
//  2. Bấm món cập nhật màn hình NGAY, việc lưu lên server chạy ngầm (gộp nhiều lần bấm
//     thành 1 request sau 0,5 giây).
//  3. "Thanh toán" = 1 request duy nhất (lưu món + chốt bill + cấp số).
//     Mặc định thanh toán KHÔNG in; chỉ nút "Tạm tính" in phiếu cho khách xem.
// =====================================================================
import {
  $, $$, h, esc, money, api, toast, openModal, confirmBox, promptBox, on,
  fmtTime, minutesSince, parseMoney, dateStr, nowLocalIso,
} from './core.js';
import { billModel, printBill, renderHtml, billOps, getDevice } from './print.js';

const CATALOG_KEY = 'pos.catalog.v1';

export const state = {
  role: null,
  weakPin: false,
  catalog: loadCachedCatalog(),
  status: new Map(),   // tableId -> {orderId,total,itemCount,createdAt,version}
  area: localStorage.getItem('pos.area') || '',
};

function loadCachedCatalog() {
  try { return JSON.parse(localStorage.getItem(CATALOG_KEY)) || null; } catch { return null; }
}

/** Tải menu/bàn/cấu hình. Trình duyệt tự gửi ETag -> không đổi thì server trả 304 (rất nhẹ). */
export async function refreshCatalog() {
  const c = await api('GET', '/api/bootstrap');
  if (c && c.version !== state.catalog?.version) {
    state.catalog = c;
    localStorage.setItem(CATALOG_KEY, JSON.stringify(c));
    return true;
  }
  return false;
}

export const settings = () => state.catalog?.settings || {};
const activeTables = () => (state.catalog?.tables || []).filter((t) => t.isActive);
const tableById = (id) => (state.catalog?.tables || []).find((t) => t.id === id);
const itemById = (id) => (state.catalog?.menuItems || []).find((m) => m.id === id);

// ================================================================ Router

const routes = [
  [/^#?\/?$/, () => viewTables()],
  [/^#\/t\/(\d+)$/, (m) => viewOrder(Number(m[1]))],
  [/^#\/bills$/, () => viewBills()],
  [/^#\/stats$/, () => import('./admin.js').then((a) => a.viewStats())],
  [/^#\/settings(?:\/(\w+))?$/, (m) => import('./admin.js').then((a) => a.viewSettings(m[1]))],
];

let leaveHook = null;
/** Đăng ký hàm chạy khi rời màn hình hiện tại (dừng polling, lưu dở...) */
export const onLeave = (fn) => { leaveHook = fn; };

export function go(hash) {
  if (location.hash === hash) route(); else location.hash = hash;
}

async function route() {
  leaveHook?.();
  leaveHook = null;
  if (!state.role) return viewLogin();
  document.body.classList.toggle('is-admin', state.role === 'admin');
  $$('.nav a').forEach((a) => a.classList.toggle('active', location.hash.startsWith(a.getAttribute('href')) && a.getAttribute('href') !== '#/'
    || (a.getAttribute('href') === '#/' && (location.hash === '' || location.hash === '#/' || location.hash.startsWith('#/t/')))));
  for (const [re, fn] of routes) {
    const m = location.hash.match(re);
    if (m) return fn(m);
  }
  go('#/');
}

export function setView(el, { title = '', nav = true } = {}) {
  $('#title').textContent = title || settings().shopName || '3BICH';
  document.body.classList.toggle('no-nav', !nav);
  const view = $('#view');
  view.replaceChildren(el);
  window.scrollTo(0, 0);
}

// ================================================================ Đăng nhập

function viewLogin() {
  let pin = '';
  const el = h(`
    <div class="login">
      <img src="/icons/icon-192.png" alt="" class="login-logo">
      <h2>${esc(settings().shopName || '3BICH COFFEE')}</h2>
      <p class="muted">Nhập mã PIN</p>
      <div class="pin-dots"></div>
      <div class="pinpad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-k="${n}">${n}</button>`).join('')}
        <button data-k="c" class="pin-fn">Xóa</button><button data-k="0">0</button><button data-k="ok" class="pin-fn pin-ok">OK</button>
      </div>
    </div>`);
  const dots = $('.pin-dots', el);
  const draw = () => { dots.innerHTML = pin.split('').map(() => '<i></i>').join('') || '<span class="muted">&nbsp;</span>'; };
  const submit = async () => {
    if (!pin) return;
    try {
      const r = await api('POST', '/api/auth/login', { pin });
      state.role = r.role;
      await boot();
    } catch (e) {
      toast(e.message, 'error');
      pin = '';
      draw();
    }
  };
  el.addEventListener('click', (e) => {
    const k = e.target.closest('button')?.dataset.k;
    if (!k) return;
    if (k === 'c') pin = pin.slice(0, -1);
    else if (k === 'ok') return submit();
    else if (pin.length < 12) pin += k;
    draw();
  });
  const onKey = (e) => {
    if (/^\d$/.test(e.key)) { pin += e.key; draw(); } else if (e.key === 'Backspace') { pin = pin.slice(0, -1); draw(); } else if (e.key === 'Enter') submit();
  };
  document.addEventListener('keydown', onKey);
  onLeave(() => document.removeEventListener('keydown', onKey));
  draw();
  setView(el, { title: 'Đăng nhập', nav: false });
}

// ================================================================ Sơ đồ bàn

let statusTimer = null;

/** Lấy trạng thái bàn (bàn nào có khách). Gọi mỗi 4 giây khi đang ở màn hình sơ đồ bàn. */
async function pollStatus() {
  try {
    const r = await api('GET', '/api/tables/status');
    state.status = new Map(r.tables.map((t) => [t.tableId, t]));
    if (r.catalogVersion !== state.catalog?.version) await refreshCatalog();
    return true;
  } catch {
    return false;
  }
}

function viewTables() {
  const el = h(`
    <div class="tables-view">
      <div class="tables-summary"></div>
      <div class="chips area-chips"></div>
      <div class="table-grid"></div>
      <p class="muted center small conn-hint" hidden>⚠ Mất kết nối - đang thử lại...</p>
    </div>`);
  const chips = $('.area-chips', el);
  const grid = $('.table-grid', el);

  const draw = () => {
    const tables = activeTables();
    const areas = [...new Set(tables.map((t) => t.area).filter(Boolean))];
    if (state.area && !areas.includes(state.area)) state.area = '';
    chips.innerHTML = areas.length > 1
      ? [['', 'Tất cả'], ...areas.map((a) => [a, a])].map(([v, l]) => `<button class="chip ${state.area === v ? 'on' : ''}" data-area="${esc(v)}">${esc(l)}</button>`).join('')
      : '';
    const busy = tables.filter((t) => state.status.has(t.id));
    const serving = busy.reduce((sum, t) => sum + state.status.get(t.id).total, 0);
    $('.tables-summary', el).innerHTML = `
      <div class="sum-item sum-busy"><b>${busy.length}</b><span>bàn có khách</span></div>
      <div class="sum-item"><b>${tables.length - busy.length}</b><span>bàn trống</span></div>
      <div class="sum-item sum-money"><b>${money(serving)}đ</b><span>đang phục vụ</span></div>`;
    grid.innerHTML = tables.filter((t) => !state.area || t.area === state.area).map((t) => {
      const s = state.status.get(t.id);
      return s
        ? `<button class="table-card busy" data-id="${t.id}">
             <span class="t-head"><span class="t-name">${esc(t.name)}</span><span class="t-time">⏱ ${minutesSince(s.createdAt)}'</span></span>
             <span class="t-total">${money(s.total)}<small>đ</small></span>
             <span class="t-meta">${s.itemCount} món</span>
           </button>`
        : `<button class="table-card" data-id="${t.id}">
             <span class="t-head"><span class="t-name">${esc(t.name)}</span></span>
             <span class="t-empty">Trống</span>
           </button>`;
    }).join('') || '<p class="muted">Chưa có bàn. Vào Cài đặt &gt; Bàn để thêm.</p>';
    $('#title').textContent = settings().shopName || '3BICH COFFEE';
  };

  chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-area]');
    if (!b) return;
    state.area = b.dataset.area;
    localStorage.setItem('pos.area', state.area);
    draw();
  });
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('.table-card');
    if (b) go(`#/t/${b.dataset.id}`);
  });

  setView(el);
  draw();
  const tick = async () => {
    const ok = await pollStatus();
    $('.conn-hint', el).hidden = ok;
    if (el.isConnected) draw();
  };
  tick();
  statusTimer = setInterval(() => { if (!document.hidden) tick(); }, 4000);
  onLeave(() => clearInterval(statusTimer));
}

// ================================================================ Gọi món

/** Hóa đơn đang sửa ở máy này (theo bàn). Giữ trong RAM để quay lại bàn là thấy ngay. */
const drafts = new Map();

function newDraft(tableId) {
  return { tableId, version: null, createdAt: null, lines: [], note: null, dirty: false, saving: false, savePromise: null, timer: null, loaded: false, failed: false };
}

function applyServer(d, dto, { force = false } = {}) {
  d.version = dto?.order?.version ?? null;
  d.createdAt = dto?.order?.createdAt ?? null;
  if (force || !d.dirty) {
    d.lines = (dto?.items || []).map((i) => ({ menuItemId: i.menuItemId, name: i.itemName, price: i.unitPrice, qty: i.quantity, note: i.note || '' }));
    d.note = dto?.order?.note ?? null;
    if (force) d.dirty = false;
  }
  d.loaded = true;
  // cập nhật sơ đồ bàn ngay, không chờ lần poll sau
  if (dto?.order?.status === 'open') {
    state.status.set(d.tableId, { tableId: d.tableId, orderId: dto.order.id, total: dto.order.total, version: dto.order.version, createdAt: dto.order.createdAt, itemCount: dto.items.reduce((s, i) => s + i.quantity, 0) });
  } else if (!dto) state.status.delete(d.tableId);
}

const payload = (d) => d.lines.filter((l) => l.menuItemId).map((l) => ({ menuItemId: l.menuItemId, quantity: l.qty, note: l.note || null }));
const subtotal = (d) => d.lines.reduce((s, l) => s + l.price * l.qty, 0);
const qtyTotal = (d) => d.lines.reduce((s, l) => s + l.qty, 0);

/** Lưu ngầm: chỉ 1 request chạy tại 1 thời điểm, bấm liên tục thì gộp lại. */
function scheduleSave(d, delay = 500) {
  d.dirty = true;
  clearTimeout(d.timer);
  d.timer = setTimeout(() => flushSave(d), delay);
}

async function flushSave(d) {
  clearTimeout(d.timer);
  if (d.saving) { await d.savePromise; if (d.dirty) return flushSave(d); return; }
  if (!d.dirty) return;
  d.saving = true;
  d.dirty = false;
  d.onSaveState?.();
  d.savePromise = (async () => {
    try {
      const dto = await api('PUT', `/api/tables/${d.tableId}/order`, { items: payload(d), note: d.note, baseVersion: d.version });
      applyServer(d, dto);
      d.failed = false;
    } catch (e) {
      if (e.status === 409) {
        applyServer(d, e.data, { force: true });
        toast(e.message, 'warn', 4000);
        d.onChange?.();
      } else {
        d.dirty = true;
        d.failed = true;
        toast(`Chưa lưu được: ${e.message}`, 'error');
        clearTimeout(d.timer);
        d.timer = setTimeout(() => flushSave(d), 3000); // tự thử lại
      }
    } finally {
      d.saving = false;
      d.onSaveState?.();
    }
  })();
  await d.savePromise;
  if (d.dirty && !d.failed) return flushSave(d);
}

function viewOrder(tableId) {
  const table = tableById(tableId);
  if (!table) return go('#/');
  const d = drafts.get(tableId) || newDraft(tableId);
  drafts.set(tableId, d);

  const cats = (state.catalog.categories || []).filter((c) => c.isActive);
  const items = (state.catalog.menuItems || []).filter((m) => m.isActive);
  let cat = cats.some((c) => c.id === Number(sessionStorage.getItem('pos.cat'))) ? Number(sessionStorage.getItem('pos.cat')) : 0;
  let search = '';

  const el = h(`
    <div class="order-view">
      <div class="order-top">
        <button class="back-btn back" aria-label="Quay lại">‹ <span>Quay lại</span></button>
        <h2 class="order-title">${esc(table.name)}</h2>
        <span class="save-state"></span>
        <button class="icon-btn more" aria-label="Thêm">⋯</button>
      </div>
      <div class="order-body">
        <section class="menu-pane">
          <input class="input search" type="search" placeholder="Tìm món..." autocomplete="off">
          <div class="chips cat-chips"></div>
          <div class="menu-grid"></div>
        </section>
        <section class="cart-pane">
          <div class="cart-head"><b>Đã gọi</b><span class="muted cart-count"></span></div>
          <div class="cart-lines"></div>
        </section>
      </div>
      <div class="order-bar">
        <button class="cart-toggle"><span class="bar-qty"></span><b class="bar-total"></b><span class="caret">▴</span></button>
        <button class="btn btn-pre">🖨 Tạm tính</button>
        <button class="btn btn-primary btn-pay">Thanh toán</button>
      </div>
    </div>`);

  const menuGrid = $('.menu-grid', el);
  const cartLines = $('.cart-lines', el);

  const drawMenu = () => {
    $('.cat-chips', el).innerHTML = [[0, 'Tất cả'], ...cats.map((c) => [c.id, c.name])]
      .map(([id, name]) => `<button class="chip ${cat === id ? 'on' : ''}" data-cat="${id}">${esc(name)}</button>`).join('');
    const q = search.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
    const list = items.filter((m) => (!cat || m.categoryId === cat) && (!q || m.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').includes(q)));
    menuGrid.innerHTML = list.map((m) => {
      const n = d.lines.filter((l) => l.menuItemId === m.id).reduce((s, l) => s + l.qty, 0);
      return `<button class="menu-item ${n ? 'picked' : ''}" data-id="${m.id}">
        <span class="m-name">${esc(m.name)}</span><span class="m-price">${money(m.price)}</span>
        ${n ? `<span class="m-badge">${n}</span>` : ''}</button>`;
    }).join('') || '<p class="muted">Không có món phù hợp</p>';
  };

  const drawCart = () => {
    cartLines.innerHTML = d.lines.length
      ? d.lines.map((l, i) => `
        <div class="cart-line" data-i="${i}">
          <div class="cl-info" data-act="note">
            <div class="cl-name">${esc(l.name)}</div>
            <div class="cl-sub">${money(l.price)}${l.note ? ` · <i>${esc(l.note)}</i>` : ' · <span class="muted">+ ghi chú</span>'}</div>
          </div>
          <div class="qty">
            <button data-act="dec" aria-label="Bớt">−</button><b>${l.qty}</b><button data-act="inc" aria-label="Thêm">+</button>
          </div>
          <div class="cl-amount">${money(l.price * l.qty)}</div>
        </div>`).join('')
      : `<p class="muted center pad">${d.loaded ? 'Chưa gọi món nào' : 'Đang tải...'}</p>`;
    const total = subtotal(d);
    $('.cart-count', el).textContent = `${qtyTotal(d)} món`;
    $('.bar-qty', el).textContent = `${qtyTotal(d)} món`;
    $('.bar-total', el).textContent = money(total);
    $('.btn-pay', el).disabled = !d.lines.length;
    $('.btn-pre', el).disabled = !d.lines.length;
  };

  const drawSaveState = () => {
    const s = $('.save-state', el);
    s.className = 'save-state';
    if (d.failed) { s.textContent = '● Chưa lưu'; s.classList.add('err'); } else if (d.saving || d.dirty) { s.textContent = '● Đang lưu'; s.classList.add('busy'); } else if (d.version) { s.textContent = '✓ Đã lưu'; s.classList.add('ok'); } else s.textContent = '';
  };

  const redraw = () => { drawMenu(); drawCart(); drawSaveState(); };
  d.onChange = redraw;
  d.onSaveState = drawSaveState;

  const changed = () => { scheduleSave(d); drawMenu(); drawCart(); drawSaveState(); };

  // ---- sự kiện
  $('.back', el).onclick = () => go('#/');
  $('.search', el).addEventListener('input', (e) => { search = e.target.value.trim(); drawMenu(); });
  $('.cat-chips', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    cat = Number(b.dataset.cat);
    sessionStorage.setItem('pos.cat', cat);
    drawMenu();
  });
  menuGrid.addEventListener('click', (e) => {
    const b = e.target.closest('.menu-item');
    if (!b) return;
    const m = itemById(Number(b.dataset.id));
    const line = d.lines.find((l) => l.menuItemId === m.id && !l.note);
    if (line) line.qty++; else d.lines.push({ menuItemId: m.id, name: m.name, price: m.price, qty: 1, note: '' });
    b.classList.remove('tap'); void b.offsetWidth; b.classList.add('tap');
    changed();
  });
  cartLines.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const i = Number(e.target.closest('.cart-line')?.dataset.i);
    if (!act || Number.isNaN(i)) return;
    const l = d.lines[i];
    if (act === 'inc') l.qty++;
    else if (act === 'dec') { l.qty--; if (l.qty <= 0) d.lines.splice(i, 1); } else if (act === 'note') {
      const note = await promptBox(`Ghi chú: ${l.name}`, l.note, { placeholder: 'VD: ít đường, không đá' });
      if (note === null) return;
      l.note = note;
      // gộp dòng trùng món + trùng ghi chú
      const dup = d.lines.find((x, j) => j !== i && x.menuItemId === l.menuItemId && x.note === l.note);
      if (dup) { dup.qty += l.qty; d.lines.splice(i, 1); }
    }
    changed();
  });
  $('.cart-toggle', el).onclick = () => el.classList.toggle('cart-open');
  $('.btn-pre', el).onclick = async () => {
    await flushSave(d);
    const model = billModel(draftDto(d, table), settings(), { provisional: true });
    showBill(model, { autoPrint: true, title: 'Phiếu tạm tính' });
  };
  $('.btn-pay', el).onclick = () => checkoutDialog(d, table);
  $('.more', el).onclick = () => moreMenu(d, table);

  setView(el, { title: table.name, nav: false });
  redraw();

  // Tải hóa đơn hiện tại của bàn (nếu máy này chưa có bản đang sửa)
  if (!d.dirty && !d.saving) {
    const known = state.status.get(tableId);
    if (!known && d.version === null) { d.loaded = true; redraw(); }
    api('GET', `/api/tables/${tableId}/order`).then((dto) => {
      if (!d.dirty && !d.saving) { applyServer(d, dto); if (el.isConnected) redraw(); }
    }).catch((e) => toast(e.message, 'error'));
  }

  onLeave(() => {
    d.onChange = null;
    d.onSaveState = null;
    if (d.dirty) flushSave(d); // rời màn hình -> lưu ngay
    if (!d.dirty && !d.saving && !d.lines.length) drafts.delete(tableId);
  });
}

function draftDto(d, table) {
  const sub = subtotal(d);
  return {
    order: { tableName: table.name, createdAt: d.createdAt || nowLocalIso(), subtotal: sub, total: sub, discount: 0, status: 'open' },
    items: d.lines.map((l) => ({ itemName: l.name, quantity: l.qty, unitPrice: l.price, amount: l.price * l.qty, note: l.note })),
  };
}

// ---------------------------------------------------------------- Menu "⋯"

function moreMenu(d, table) {
  const body = h(`
    <div class="menu-list">
      <button class="btn btn-block" data-a="move">⇄ Chuyển / gộp bàn</button>
      <button class="btn btn-block" data-a="note">✎ Ghi chú hóa đơn${d.note ? `: ${esc(d.note)}` : ''}</button>
      <button class="btn btn-block btn-danger-ghost" data-a="cancel">✕ Hủy hóa đơn bàn này</button>
    </div>`);
  const m = openModal({ title: table.name, body });
  body.onclick = async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    m.close();
    if (a === 'note') {
      const note = await promptBox('Ghi chú hóa đơn', d.note || '');
      if (note !== null) { d.note = note; scheduleSave(d, 0); }
    } else if (a === 'cancel') {
      if (!d.version && !d.lines.length) return;
      if (!(await confirmBox(`Hủy toàn bộ hóa đơn ${table.name}?`, { okLabel: 'Hủy hóa đơn', danger: true }))) return;
      const reason = await promptBox('Lý do hủy', '', { placeholder: 'VD: khách đổi ý', okLabel: 'Xác nhận' });
      if (reason === null) return;
      await flushSave(d);
      try {
        if (d.version) await api('POST', `/api/tables/${table.id}/cancel`, { reason });
        drafts.delete(table.id);
        state.status.delete(table.id);
        toast('Đã hủy hóa đơn');
        go('#/');
      } catch (err) { toast(err.message, 'error'); }
    } else if (a === 'move') {
      await flushSave(d);
      if (!d.version) return toast('Bàn chưa có món để chuyển', 'warn');
      const list = h(`<div class="table-grid small">${activeTables().filter((t) => t.id !== table.id).map((t) => `
        <button class="table-card ${state.status.has(t.id) ? 'busy' : ''}" data-id="${t.id}">
          <span class="t-name">${esc(t.name)}</span><span class="t-meta">${state.status.has(t.id) ? 'Gộp' : 'Trống'}</span></button>`).join('')}</div>`);
      const mm = openModal({ title: `Chuyển ${table.name} sang...`, body: list, wide: true });
      list.onclick = async (ev) => {
        const b = ev.target.closest('.table-card');
        if (!b) return;
        const to = Number(b.dataset.id);
        try {
          const dto = await api('POST', `/api/tables/${table.id}/move`, { toTableId: to });
          mm.close();
          drafts.delete(table.id);
          state.status.delete(table.id);
          const nd = newDraft(to);
          applyServer(nd, dto);
          drafts.set(to, nd);
          toast(`Đã chuyển sang ${tableById(to)?.name}`);
          go(`#/t/${to}`);
        } catch (err) { toast(err.message, 'error'); }
      };
    }
  };
}

// ---------------------------------------------------------------- Thanh toán

/** Cài đặt máy in: có in hóa đơn khi bấm thanh toán không (mặc định KHÔNG) */
const shouldPrintOnCheckout = () => { const d = getDevice(); return d.printOnCheckout && d.printMode !== 'none'; };

function checkoutDialog(d, table) {
  const sub = subtotal(d);
  let method = 'cash';
  const body = h(`
    <div class="checkout">
      <div class="co-row"><span>Tổng tiền hàng</span><b>${money(sub)}</b></div>
      <label class="co-row"><span>Giảm giá</span>
        <span class="discount-box">
          <input class="input input-money" inputmode="numeric" name="discount" placeholder="0">
          <select class="input" name="dtype"><option value="vnd">đ</option><option value="pct">%</option></select>
        </span>
      </label>
      <div class="co-row big"><span>Khách phải trả</span><b class="co-total">${money(sub)}</b></div>
      <div class="seg" role="radiogroup">
        <button class="seg-btn on" data-m="cash">💵 Tiền mặt</button>
        <button class="seg-btn" data-m="transfer">🏦 Chuyển khoản</button>
      </div>
      <div class="cash-box">
        <label class="co-row"><span>Khách đưa</span><input class="input input-money" inputmode="numeric" name="paid" placeholder="Đưa đủ"></label>
        <div class="quick-cash"></div>
        <div class="co-row"><span>Tiền thối</span><b class="co-change">0</b></div>
      </div>
    </div>`);
  const total = () => {
    const v = parseMoney($('[name=discount]', body).value);
    const disc = $('[name=dtype]', body).value === 'pct' ? Math.round((sub * Math.min(v, 100)) / 100 / 1000) * 1000 : Math.min(v, sub);
    return { disc, total: sub - disc };
  };
  const update = () => {
    const { total: t } = total();
    $('.co-total', body).textContent = money(t);
    const paid = parseMoney($('[name=paid]', body).value);
    $('.co-change', body).textContent = money(Math.max(0, paid - t));
    const sugg = [...new Set([t, Math.ceil(t / 10000) * 10000, Math.ceil(t / 50000) * 50000, Math.ceil(t / 100000) * 100000, 200000, 500000])].filter((x) => x >= t).slice(0, 5);
    $('.quick-cash', body).innerHTML = sugg.map((x) => `<button class="chip" data-v="${x}">${money(x)}</button>`).join('');
  };
  body.addEventListener('input', (e) => {
    if (e.target.classList.contains('input-money')) {
      const n = parseMoney(e.target.value);
      e.target.value = n ? money(n) : '';
    }
    update();
  });
  body.addEventListener('change', update);
  body.addEventListener('click', (e) => {
    const seg = e.target.closest('[data-m]');
    if (seg) {
      method = seg.dataset.m;
      $$('.seg-btn', body).forEach((b) => b.classList.toggle('on', b === seg));
      $('.cash-box', body).hidden = method !== 'cash';
    }
    const q = e.target.closest('[data-v]');
    if (q) { $('[name=paid]', body).value = money(q.dataset.v); update(); }
  });
  update();

  openModal({
    title: `Thanh toán · ${table.name}`,
    body,
    actions: [
      { label: 'Đóng', cls: 'btn-ghost' },
      {
        label: shouldPrintOnCheckout() ? 'Thanh toán & In' : 'Xác nhận thanh toán',
        cls: 'btn-primary btn-lg',
        onClick: async () => {
          const { disc, total: t } = total();
          const paid = method === 'cash' ? parseMoney($('[name=paid]', body).value) : 0;
          if (paid && paid < t) { toast('Khách đưa chưa đủ', 'warn'); return false; }
          clearTimeout(d.timer);
          if (d.saving) await d.savePromise;
          try {
            // 1 request: lưu món + chốt + cấp số bill
            const dto = await api('POST', `/api/tables/${table.id}/checkout`, {
              items: payload(d), note: d.note, baseVersion: d.version, discount: disc, paymentMethod: method, customerPaid: paid || null,
            });
            drafts.delete(table.id);
            state.status.delete(table.id);
            if (shouldPrintOnCheckout()) {
              showBill(billModel(dto, settings()), { autoPrint: true, title: `Bill ${dto.order.code}` });
            } else {
              toast(`✓ Đã thanh toán ${table.name} · ${money(dto.order.total)}đ (${dto.order.code})`, 'ok', 3000);
            }
            go('#/');
            return true;
          } catch (e) {
            if (e.status === 409) {
              applyServer(d, e.data, { force: true });
              d.onChange?.();
              toast(`${e.message}. Kiểm tra lại món rồi thanh toán lại.`, 'warn', 5000);
              return true;
            }
            throw e;
          }
        },
      },
    ],
  });
}

// ---------------------------------------------------------------- Xem trước & in bill

/** Hiện bill trên màn hình + in theo cấu hình máy. Nút "In" để in lại nếu cần. */
export function showBill(model, { autoPrint = false, title = 'Bill', extraActions = [] } = {}) {
  const device = getDevice();
  const body = h(`<div class="bill-preview">${renderHtml(billOps(model), device.paper)}</div>`);
  openModal({
    title,
    body,
    actions: [
      ...extraActions,
      { label: '🖨 In', cls: 'btn-ghost', onClick: () => { printBill(model, device); return false; } },
      { label: 'Xong', cls: 'btn-primary' },
    ],
  });
  if (autoPrint && device.printMode !== 'none') printBill(model, device);
}

// ================================================================ Danh sách bill

async function viewBills(date) {
  const isAdmin = state.role === 'admin';
  const el = h(`
    <div class="bills-view">
      <div class="toolbar">
        ${isAdmin ? `<input type="date" class="input bills-date" value="${date || dateStr()}">` : '<span class="muted">Bill hôm nay</span>'}
        <span class="bills-sum muted"></span>
      </div>
      <div class="bill-list"><p class="muted">Đang tải...</p></div>
    </div>`);
  setView(el, { title: 'Hóa đơn' });

  const load = async () => {
    const d = isAdmin ? $('.bills-date', el).value : '';
    try {
      const r = await api('GET', `/api/bills${d ? `?date=${d}` : ''}`);
      const paid = r.bills.filter((b) => b.status === 'paid');
      $('.bills-sum', el).textContent = `${paid.length} bill · ${money(paid.reduce((s, b) => s + b.total, 0))}đ`;
      $('.bill-list', el).innerHTML = r.bills.map((b) => `
        <button class="bill-row ${b.status}" data-id="${b.id}">
          <span class="br-time">${fmtTime(b.paidAt || b.cancelledAt)}</span>
          <span class="br-main"><b>${esc(b.code || 'Hủy khi đang phục vụ')}</b><span class="muted">${esc(b.tableName)}${b.status === 'cancelled' ? ` · ĐÃ HỦY${b.cancelReason ? `: ${esc(b.cancelReason)}` : ''}` : ` · ${b.paymentMethod === 'transfer' ? 'CK' : 'TM'}`}</span></span>
          <span class="br-total">${money(b.total)}</span>
        </button>`).join('') || '<p class="muted center pad">Chưa có bill nào</p>';
    } catch (e) { toast(e.message, 'error'); }
  };
  if (isAdmin) $('.bills-date', el).onchange = load;
  $('.bill-list', el).onclick = async (e) => {
    const id = e.target.closest('.bill-row')?.dataset.id;
    if (!id) return;
    const dto = await api('GET', `/api/bills/${id}`);
    const extra = isAdmin && dto.order.status === 'paid' ? [{
      label: 'Hủy bill',
      cls: 'btn-danger-ghost',
      onClick: async () => {
        const reason = await promptBox(`Hủy bill ${dto.order.code}?`, '', { placeholder: 'Lý do hủy', okLabel: 'Hủy bill' });
        if (reason === null) return false;
        await api('POST', `/api/admin/bills/${id}/cancel`, { reason });
        toast('Đã hủy bill');
        load();
        return true;
      },
    }] : [];
    showBill(billModel(dto, settings()), { title: dto.order.code || 'Bill', extraActions: extra });
  };
  load();
}

// ================================================================ Khởi động

async function boot() {
  if (!state.catalog) {
    try { await refreshCatalog(); } catch (e) { toast(e.message, 'error'); }
  } else {
    refreshCatalog().then((changed) => { if (changed) route(); }).catch(() => {});
  }
  if (state.weakPin) toast('Bạn đang dùng mã PIN mặc định - hãy đổi trong appsettings.json', 'warn', 6000);
  route();
}

async function start() {
  on('unauthorized', () => {
    if (state.role) { state.role = null; toast('Phiên đăng nhập hết hạn', 'warn'); route(); }
  });
  window.addEventListener('hashchange', route);
  $('#logout')?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (!(await confirmBox('Đăng xuất khỏi máy này?'))) return;
    await api('POST', '/api/auth/logout').catch(() => {});
    state.role = null;
    route();
  });

  // Có dữ liệu cũ trong máy -> vẽ ngay, kiểm tra đăng nhập song song
  try {
    const me = await api('GET', '/api/auth/me');
    state.role = me.role;
    state.weakPin = !!me.weakPin;
  } catch (e) {
    toast(e.message, 'error');
  }
  if (state.role) boot(); else route();

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

start();
