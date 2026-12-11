// =====================================================================
// print.js - dựng nội dung bill & in theo cấu hình của TỪNG MÁY
//
// Các chế độ in (chọn trong Cài đặt > Máy in):
//   browser : Hộp thoại in của trình duyệt.
//             iOS  -> AirPrint (máy in hỗ trợ AirPrint)
//             Android -> Dịch vụ in (Mopria / plugin của hãng máy in)
//   rawbt   : Android + app RawBT -> in thẳng ra máy in nhiệt Bluetooth/LAN/USB,
//             không hiện hộp thoại (nhanh nhất). Bill được vẽ thành ảnh nên
//             tiếng Việt luôn đúng dấu, máy in rẻ cũng in được.
//   image   : Tạo ảnh bill rồi mở bảng Chia sẻ -> chọn app của máy in
//             (cách dùng máy in Bluetooth giá rẻ trên iPhone/iPad).
//   none    : Không in, chỉ lưu hóa đơn.
// =====================================================================
import { money, fmtDateTime, nowLocalIso, esc, isAndroid, toast } from './core.js';

const DEVICE_KEY = 'pos.device.v1';

export const defaultDevice = {
  printMode: 'browser',
  paper: 80,          // khổ giấy 58 hoặc 80 mm
  copies: 1,
  printOnCheckout: false, // bấm Thanh toán có in hóa đơn không (mặc định chỉ in Tạm tính)
  fontScale: 1,       // cỡ chữ bill
  feedLines: 4,       // số dòng đẩy giấy sau bill (RawBT)
  cut: true,          // lệnh cắt giấy (RawBT)
};

export function getDevice() {
  try {
    return { ...defaultDevice, ...JSON.parse(localStorage.getItem(DEVICE_KEY) || '{}') };
  } catch {
    return { ...defaultDevice };
  }
}
export function saveDevice(d) {
  localStorage.setItem(DEVICE_KEY, JSON.stringify(d));
}

// ---------------------------------------------------------------- dữ liệu bill

/** Chuyển hóa đơn từ API ({order, items}) thành dữ liệu bill để in */
export function billModel(dto, settings, { provisional = false } = {}) {
  const o = dto.order;
  return {
    shopName: settings.shopName,
    address: settings.address,
    phone: settings.phone,
    title: provisional ? 'PHIẾU TẠM TÍNH' : (settings.billTitle || 'HÓA ĐƠN'),
    code: provisional ? '' : (o.code || ''),
    tableName: o.tableName,
    timeIn: o.createdAt,
    timeOut: provisional ? nowLocalIso() : (o.paidAt || o.cancelledAt || o.updatedAt),
    items: dto.items.map((i) => ({
      name: i.itemName, qty: i.quantity, price: i.unitPrice, amount: i.amount ?? i.unitPrice * i.quantity, note: i.note,
    })),
    subtotal: o.subtotal,
    discount: provisional ? 0 : o.discount,
    total: provisional ? o.subtotal : o.total,
    paymentMethod: provisional ? null : o.paymentMethod,
    customerPaid: provisional ? null : o.customerPaid,
    cancelled: o.status === 'cancelled',
    footer: settings.footer,
    wifi: settings.wifi,
    provisional,
  };
}

/**
 * Bố cục bill dạng danh sách "lệnh" dùng chung cho cả in HTML và in ảnh (ESC/POS).
 * Sửa bố cục bill chỉ cần sửa hàm này.
 */
export function billOps(b) {
  const ops = [];
  ops.push({ t: 'center', text: b.shopName, size: 'xl', bold: true });
  if (b.address) ops.push({ t: 'center', text: b.address, size: 'sm' });
  if (b.phone) ops.push({ t: 'center', text: `ĐT: ${b.phone}`, size: 'sm' });
  ops.push({ t: 'line' });
  ops.push({ t: 'center', text: b.title, size: 'lg', bold: true });
  if (b.cancelled) ops.push({ t: 'center', text: '*** BILL ĐÃ HỦY ***', size: 'lg', bold: true });
  if (b.code) ops.push({ t: 'center', text: `Số: ${b.code}` });
  ops.push({ t: 'row', left: b.tableName, right: '', bold: true, size: 'lg' });
  ops.push({ t: 'row', left: 'Giờ vào:', right: fmtDateTime(b.timeIn), size: 'sm' });
  ops.push({ t: 'row', left: b.provisional ? 'Giờ in:' : 'Giờ ra:', right: fmtDateTime(b.timeOut), size: 'sm' });
  ops.push({ t: 'line' });
  for (const it of b.items) {
    ops.push({ t: 'text', text: it.name, bold: true });
    if (it.note) ops.push({ t: 'text', text: `  (${it.note})`, size: 'sm', italic: true });
    ops.push({ t: 'row', left: `  ${it.qty} x ${money(it.price)}`, right: money(it.amount) });
  }
  ops.push({ t: 'line' });
  ops.push({ t: 'row', left: 'Tổng tiền hàng', right: money(b.subtotal) });
  if (b.discount) ops.push({ t: 'row', left: 'Giảm giá', right: `-${money(b.discount)}` });
  ops.push({ t: 'row', left: b.provisional ? 'TẠM TÍNH' : 'THANH TOÁN', right: `${money(b.total)}đ`, bold: true, size: 'lg' });
  if (b.paymentMethod) ops.push({ t: 'row', left: 'Hình thức', right: b.paymentMethod === 'cash' ? 'Tiền mặt' : 'Chuyển khoản', size: 'sm' });
  if (b.customerPaid) {
    ops.push({ t: 'row', left: 'Khách đưa', right: money(b.customerPaid), size: 'sm' });
    ops.push({ t: 'row', left: 'Tiền thối', right: money(Math.max(0, b.customerPaid - b.total)), size: 'sm' });
  }
  ops.push({ t: 'line' });
  if (b.wifi) ops.push({ t: 'center', text: `Wifi: ${b.wifi}`, size: 'sm' });
  if (b.footer) ops.push({ t: 'center', text: b.footer });
  return ops;
}

// ---------------------------------------------------------------- HTML (in qua trình duyệt / xem trước)

export function renderHtml(ops, paper = 80) {
  const rows = ops.map((o) => {
    const cls = `b-${o.size || 'md'}${o.bold ? ' b-bold' : ''}${o.italic ? ' b-italic' : ''}`;
    switch (o.t) {
      case 'center': return `<div class="b-center ${cls}">${esc(o.text)}</div>`;
      case 'text': return `<div class="${cls}">${esc(o.text)}</div>`;
      case 'row': return `<div class="b-row ${cls}"><span>${esc(o.left)}</span><span>${esc(o.right)}</span></div>`;
      case 'line': return '<div class="b-line"></div>';
      default: return '';
    }
  }).join('');
  return `<div class="bill paper-${paper}">${rows}</div>`;
}

let pageStyle;
function setPageSize(paper) {
  pageStyle ||= document.head.appendChild(document.createElement('style'));
  pageStyle.textContent = `@page { size: ${paper}mm auto; margin: 0; }`;
}

function printBrowser(ops, d) {
  const area = document.getElementById('print-area');
  area.innerHTML = Array.from({ length: d.copies }, () => renderHtml(ops, d.paper)).join('<div class="page-break"></div>');
  setPageSize(d.paper);
  window.print();
}

// ---------------------------------------------------------------- Ảnh bill (canvas)

/** Vẽ bill lên canvas với độ rộng đúng số điểm của đầu in (203 dpi): 58mm=384, 80mm=576 */
export function renderCanvas(ops, d) {
  const W = d.paper === 58 ? 384 : 576;
  const base = (d.paper === 58 ? 21 : 25) * (d.fontScale || 1);
  const sizes = { sm: base * 0.86, md: base, lg: base * 1.2, xl: base * 1.55 };
  const pad = 4;
  const fontOf = (o) => `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${Math.round(sizes[o.size || 'md'])}px Arial, "Helvetica Neue", Helvetica, sans-serif`;
  const meas = document.createElement('canvas').getContext('2d');

  const wrap = (text, maxW, font) => {
    meas.font = font;
    const words = String(text).split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (meas.measureText(test).width <= maxW || !cur) cur = test;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  };

  // Lượt 1: tính vị trí từng dòng
  const draws = [];
  let y = 8;
  for (const o of ops) {
    if (o.t === 'line') {
      draws.push({ t: 'line', y: y + 8 });
      y += 18;
      continue;
    }
    const font = fontOf(o);
    const lh = Math.round(sizes[o.size || 'md'] * 1.3);
    if (o.t === 'center' || o.t === 'text') {
      for (const line of wrap(o.text, W - pad * 2, font)) {
        draws.push({ t: o.t, text: line, font, y: y + lh * 0.8 });
        y += lh;
      }
    } else if (o.t === 'row') {
      meas.font = font;
      const rw = o.right ? meas.measureText(o.right).width + 12 : 0;
      const lines = wrap(o.left, W - pad * 2 - rw, font);
      lines.forEach((line, i) => {
        draws.push({ t: 'row', left: line, right: i === lines.length - 1 ? o.right : '', font, y: y + lh * 0.8 });
        y += lh;
      });
    }
  }
  const H = Math.ceil(y + 10);

  // Lượt 2: vẽ
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  for (const dr of draws) {
    if (dr.t === 'line') {
      for (let x = pad; x < W - pad; x += 10) ctx.fillRect(x, dr.y, 6, 2);
      continue;
    }
    ctx.font = dr.font;
    if (dr.t === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(dr.text, W / 2, dr.y);
    } else if (dr.t === 'text') {
      ctx.textAlign = 'left';
      ctx.fillText(dr.text, pad, dr.y);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText(dr.left, pad, dr.y);
      if (dr.right) {
        ctx.textAlign = 'right';
        ctx.fillText(dr.right, W - pad, dr.y);
      }
    }
  }
  return canvas;
}

// ---------------------------------------------------------------- ESC/POS

/**
 * Ảnh -> lệnh ESC/POS "GS v 0" (in ảnh raster đen trắng).
 * Hầu hết máy in nhiệt (Xprinter, Epson, Gprinter, Sunmi...) đều hiểu lệnh này.
 */
export function canvasToEscPos(canvas, d) {
  const w = canvas.width;
  const hgt = canvas.height;
  const px = canvas.getContext('2d').getImageData(0, 0, w, hgt).data;
  const bpr = w >> 3; // số byte mỗi hàng (w chia hết cho 8)
  const CH = 200;     // chia ảnh thành từng khúc để máy in buffer nhỏ không bị tràn
  const chunks = Math.ceil(hgt / CH);
  const out = new Uint8Array(2 + chunks * 8 + bpr * hgt + 3 + 4);
  let p = 0;
  out[p++] = 0x1b; out[p++] = 0x40; // ESC @ : khởi tạo máy in
  for (let y0 = 0; y0 < hgt; y0 += CH) {
    const rows = Math.min(CH, hgt - y0);
    out.set([0x1d, 0x76, 0x30, 0x00, bpr & 0xff, bpr >> 8, rows & 0xff, rows >> 8], p);
    p += 8;
    for (let y = y0; y < y0 + rows; y++) {
      for (let xb = 0; xb < bpr; xb++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const i = (y * w + xb * 8 + bit) * 4;
          const lum = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
          if (lum < 150) byte |= 0x80 >> bit;
        }
        out[p++] = byte;
      }
    }
  }
  out[p++] = 0x1b; out[p++] = 0x64; out[p++] = Math.min(255, d.feedLines ?? 4); // ESC d n : đẩy giấy
  if (d.cut) { out[p++] = 0x1d; out[p++] = 0x56; out[p++] = 0x42; out[p++] = 0x00; } // GS V : cắt giấy
  return out.subarray(0, p);
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function printRawBT(ops, d) {
  const one = canvasToEscPos(renderCanvas(ops, d), d);
  const all = new Uint8Array(one.length * d.copies);
  for (let i = 0; i < d.copies; i++) all.set(one, i * one.length);
  const b64 = toBase64(all);
  // Chrome Android mở app RawBT qua intent; trình duyệt khác dùng scheme rawbt:
  window.location.href = isAndroid
    ? `intent:base64,${b64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`
    : `rawbt:base64,${b64}`;
}

async function shareImage(ops, d, model) {
  const canvas = renderCanvas(ops, d);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  const file = new File([blob], `${model.code || 'bill'}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: model.code || 'Bill' });
    } catch (e) {
      if (e.name !== 'AbortError') throw e;
    }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

// ---------------------------------------------------------------- In

/** In bill theo chế độ đã cấu hình cho máy này */
export async function printBill(model, device = getDevice()) {
  const ops = billOps(model);
  try {
    switch (device.printMode) {
      case 'browser': printBrowser(ops, device); break;
      case 'rawbt': printRawBT(ops, device); break;
      case 'image': await shareImage(ops, device, model); break;
      default: break;
    }
  } catch (e) {
    toast(`Không in được: ${e.message}`, 'error', 4000);
  }
}

/** Bill mẫu để in thử trong màn hình cài đặt */
export function sampleModel(settings) {
  const now = nowLocalIso();
  return billModel({
    order: {
      code: 'HD000000-000', tableName: 'Bàn 1', createdAt: now, paidAt: now, subtotal: 57000, discount: 2000, total: 55000,
      paymentMethod: 'cash', customerPaid: 100000, status: 'paid',
    },
    items: [
      { itemName: 'Cà Phê Sữa', quantity: 2, unitPrice: 15000, amount: 30000, note: 'ít đường' },
      { itemName: 'Bạc xỉu kem muối', quantity: 1, unitPrice: 27000, amount: 27000 },
    ],
  }, settings);
}
