// =====================================================================
// core.js - tiện ích dùng chung: gọi API, định dạng tiền/giờ, toast, modal
// =====================================================================

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

/** Tạo element từ chuỗi HTML */
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** Chống chèn HTML (XSS) khi hiển thị dữ liệu người dùng nhập */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 20000 -> "20.000" */
export const money = (n) => Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Server trả giờ VN dạng "2026-12-11T11:10:07" -> "11:10 11/12/2026" (không đổi múi giờ) */
export function fmtDateTime(s) {
  if (!s) return '';
  return `${s.slice(11, 16)} ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
}
export const fmtTime = (s) => (s ? s.slice(11, 16) : '');
export const fmtDate = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');

/** Giờ hiện tại của máy dạng ISO không múi giờ (dùng cho phiếu tạm tính) */
export function nowLocalIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** "2026-12-11" theo giờ máy */
export function dateStr(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Số phút từ thời điểm s (giờ VN) tới giờ máy */
export function minutesSince(s) {
  if (!s) return 0;
  const [d, t] = s.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm, ss] = t.split(':').map(Number);
  return Math.max(0, Math.floor((Date.now() - new Date(y, m - 1, day, hh, mm, ss || 0).getTime()) / 60000));
}

export const parseMoney = (s) => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0;

// ---------------------------------------------------------------- API

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const listeners = {};
export const on = (ev, fn) => ((listeners[ev] ||= []).push(fn));
export const emit = (ev, ...a) => (listeners[ev] || []).forEach((fn) => fn(...a));

/**
 * Gọi API JSON. Lỗi -> ném ApiError(status, message, data).
 * 401 -> phát sự kiện "unauthorized" để app chuyển về màn hình nhập PIN.
 */
export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Mất kết nối mạng');
  }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* body rỗng */ }
  if (!res.ok) {
    if (res.status === 401) emit('unauthorized');
    const msg = data?.message || (res.status === 429 ? 'Nhập sai quá nhiều, thử lại sau ít phút' : `Lỗi máy chủ (${res.status})`);
    throw new ApiError(res.status, msg, data?.data);
  }
  return data;
}

// ---------------------------------------------------------------- Toast

export function toast(msg, type = 'info', ms = 2500) {
  const box = $('#toasts');
  const el = h(`<div class="toast toast-${type}">${esc(msg)}</div>`);
  box.appendChild(el);
  setTimeout(() => el.classList.add('hide'), ms);
  setTimeout(() => el.remove(), ms + 400);
}

// ---------------------------------------------------------------- Modal

/**
 * Mở hộp thoại. actions: [{ label, cls, onClick(close) }]
 * onClick trả về false -> không đóng modal.
 */
export function openModal({ title = '', body = '', actions = [], wide = false, onClose } = {}) {
  const el = h(`
    <div class="modal-backdrop">
      <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head"><h3>${esc(title)}</h3><button class="icon-btn modal-x" aria-label="Đóng">✕</button></div>
        <div class="modal-body"></div>
        <div class="modal-actions"></div>
      </div>
    </div>`);
  const bodyEl = $('.modal-body', el);
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.remove();
    onClose?.();
  };
  const actionsEl = $('.modal-actions', el);
  for (const a of actions) {
    const b = h(`<button class="btn ${a.cls || ''}">${esc(a.label)}</button>`);
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        const r = await a.onClick?.(close);
        if (r !== false) close();
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        b.disabled = false;
      }
    };
    actionsEl.appendChild(b);
  }
  if (!actions.length) actionsEl.remove();
  $('.modal-x', el).onclick = close;
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  $('#modals').appendChild(el);
  return { el, close, body: bodyEl };
}

export function confirmBox(message, { okLabel = 'Đồng ý', danger = false } = {}) {
  return new Promise((resolve) => {
    let ok = false;
    openModal({
      title: 'Xác nhận',
      body: `<p>${esc(message)}</p>`,
      actions: [
        { label: 'Không', cls: 'btn-ghost' },
        { label: okLabel, cls: danger ? 'btn-danger' : 'btn-primary', onClick: () => { ok = true; } },
      ],
      onClose: () => resolve(ok),
    });
  });
}

export function promptBox(title, value = '', { placeholder = '', okLabel = 'Lưu' } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const body = h(`<div><input class="input" placeholder="${esc(placeholder)}" value="${esc(value)}"></div>`);
    const input = $('input', body);
    const m = openModal({
      title,
      body,
      actions: [
        { label: 'Hủy', cls: 'btn-ghost' },
        { label: okLabel, cls: 'btn-primary', onClick: () => { result = input.value.trim(); } },
      ],
      onClose: () => resolve(result),
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { result = input.value.trim(); m.close(); }
    });
    setTimeout(() => input.focus(), 50);
  });
}

export const isAndroid = /android/i.test(navigator.userAgent);
export const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
