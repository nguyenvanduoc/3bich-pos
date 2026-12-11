// =====================================================================
// admin.js - Thống kê & Cài đặt (tải riêng khi mở, không làm chậm màn hình bán hàng)
// =====================================================================
import { $, $$, h, esc, money, api, toast, openModal, confirmBox, dateStr, fmtDate, isAndroid, isIOS } from './core.js';
import { state, setView, refreshCatalog, settings, go, showBill } from './app.js';
import { getDevice, saveDevice, sampleModel } from './print.js';

// ================================================================ Thống kê

const RANGES = [
  ['today', 'Hôm nay'], ['yesterday', 'Hôm qua'], ['7d', '7 ngày'], ['30d', '30 ngày'], ['month', 'Tháng này'], ['lastmonth', 'Tháng trước'],
];

function rangeOf(key) {
  const now = new Date();
  const d = (y, m, day) => new Date(y, m, day);
  const y = now.getFullYear(); const m = now.getMonth(); const day = now.getDate();
  switch (key) {
    case 'yesterday': return [d(y, m, day - 1), d(y, m, day - 1)];
    case '7d': return [d(y, m, day - 6), now];
    case '30d': return [d(y, m, day - 29), now];
    case 'month': return [d(y, m, 1), now];
    case 'lastmonth': return [d(y, m - 1, 1), d(y, m, 0)];
    default: return [now, now];
  }
}

export function viewStats() {
  if (state.role !== 'admin') return go('#/');
  const saved = sessionStorage.getItem('pos.statsRange') || 'today';
  const el = h(`
    <div class="stats-view">
      <div class="chips range-chips">${RANGES.map(([k, l]) => `<button class="chip" data-r="${k}">${l}</button>`).join('')}</div>
      <div class="toolbar">
        <input type="date" class="input" name="from"> <span>→</span> <input type="date" class="input" name="to">
        <button class="btn btn-ghost" data-act="load">Xem</button>
      </div>
      <div class="stats-body"><p class="muted">Đang tải...</p></div>
    </div>`);
  setView(el, { title: 'Thống kê' });

  const from = $('[name=from]', el); const to = $('[name=to]', el);
  const pick = (key) => {
    const [a, b] = rangeOf(key);
    from.value = dateStr(a); to.value = dateStr(b);
    $$('.range-chips .chip', el).forEach((c) => c.classList.toggle('on', c.dataset.r === key));
    sessionStorage.setItem('pos.statsRange', key);
    load();
  };
  const load = async () => {
    const body = $('.stats-body', el);
    try {
      const r = await api('GET', `/api/admin/stats?from=${from.value}&to=${to.value}`);
      body.replaceChildren(renderStats(r));
    } catch (e) { body.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  $('.range-chips', el).onclick = (e) => { const k = e.target.closest('[data-r]')?.dataset.r; if (k) pick(k); };
  $('[data-act=load]', el).onclick = () => { $$('.range-chips .chip', el).forEach((c) => c.classList.remove('on')); load(); };
  pick(saved);
}

function renderStats(r) {
  const t = r.totals;
  const avg = t.bills ? Math.round(t.revenue / t.bills) : 0;
  const multiDay = r.days.length > 1;
  const el = h(`
    <div>
      <div class="kpis">
        <div class="kpi kpi-main"><span>Doanh thu</span><b>${money(t.revenue)}đ</b></div>
        <div class="kpi"><span>Số bill</span><b>${t.bills}</b></div>
        <div class="kpi"><span>TB / bill</span><b>${money(avg)}</b></div>
        <div class="kpi"><span>Tiền mặt</span><b>${money(t.cash)}</b></div>
        <div class="kpi"><span>Chuyển khoản</span><b>${money(t.transfer)}</b></div>
        <div class="kpi"><span>Giảm giá</span><b>${money(t.discount)}</b></div>
        <div class="kpi"><span>Bill hủy</span><b>${r.cancelledBills}</b></div>
      </div>
      ${multiDay ? '<div class="card"><h4>Doanh thu theo ngày</h4><div class="chart-days"></div></div>' : ''}
      <div class="card"><h4>Doanh thu theo giờ</h4><div class="chart-hours"></div></div>
      <div class="grid-2">
        <div class="card"><h4>Món bán chạy</h4>
          <table class="tbl"><thead><tr><th>#</th><th>Món</th><th class="num">SL</th><th class="num">Tiền*</th></tr></thead>
          <tbody>${r.items.map((i, k) => `<tr><td>${k + 1}</td><td>${esc(i.name)}</td><td class="num">${i.quantity}</td><td class="num">${money(i.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Chưa có dữ liệu</td></tr>'}</tbody></table>
          <p class="muted small">* Tiền theo giá món, chưa trừ giảm giá trên bill</p>
        </div>
        ${multiDay ? `<div class="card"><h4>Chi tiết theo ngày</h4>
          <table class="tbl"><thead><tr><th>Ngày</th><th class="num">Bill</th><th class="num">Doanh thu</th><th class="num">TM</th><th class="num">CK</th></tr></thead>
          <tbody>${[...r.days].reverse().map((d) => `<tr><td>${fmtDate(d.date)}</td><td class="num">${d.bills}</td><td class="num"><b>${money(d.revenue)}</b></td><td class="num">${money(d.cash)}</td><td class="num">${money(d.transfer)}</td></tr>`).join('')}</tbody></table>
        </div>` : ''}
      </div>
    </div>`);

  if (multiDay) {
    $('.chart-days', el).appendChild(barChart(r.days.map((d) => ({
      label: d.date.slice(8, 10), value: d.revenue, tip: `${fmtDate(d.date)}<br><b>${money(d.revenue)}đ</b> · ${d.bills} bill`,
    })), { labelEvery: Math.ceil(r.days.length / 12) }));
  }
  // Giờ: hiện khung từ giờ sớm nhất tới muộn nhất có bán (tối thiểu 6h-22h)
  const byHour = new Map(r.hours.map((x) => [x.hour, x]));
  const hs = r.hours.map((x) => x.hour);
  const h0 = Math.min(6, ...hs); const h1 = Math.max(22, ...hs);
  const hours = [];
  for (let i = h0; i <= h1; i++) {
    const x = byHour.get(i);
    hours.push({ label: `${i}h`, value: x?.revenue || 0, tip: `${i}:00 - ${i}:59<br><b>${money(x?.revenue || 0)}đ</b> · ${x?.bills || 0} bill` });
  }
  $('.chart-hours', el).appendChild(barChart(hours, { labelEvery: 2 }));
  return el;
}

/** Biểu đồ cột 1 dãy số (HTML/CSS), có tooltip khi chạm/rê chuột */
function barChart(data, { labelEvery = 1 } = {}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = niceMax(max);
  const el = h(`
    <div class="chart">
      <div class="chart-grid">
        ${[1, 0.5, 0].map((f) => `<div class="gl" style="bottom:${f * 100}%"><span>${f ? shortMoney(nice * f) : ''}</span></div>`).join('')}
      </div>
      <div class="bars">${data.map((d, i) => `
        <div class="bar-col" data-i="${i}">
          <div class="bar ${d.value ? '' : 'zero'}" style="height:${(d.value / nice) * 100}%"></div>
          <span class="bar-x">${i % labelEvery === 0 ? esc(d.label) : ''}</span>
        </div>`).join('')}</div>
      <div class="chart-tip" hidden></div>
    </div>`);
  const tip = $('.chart-tip', el);
  const show = (e) => {
    const col = e.target.closest('.bar-col');
    $$('.bar-col.hover', el).forEach((c) => c.classList.remove('hover'));
    if (!col) { tip.hidden = true; return; }
    col.classList.add('hover');
    tip.innerHTML = data[col.dataset.i].tip;
    tip.hidden = false;
    const box = el.getBoundingClientRect(); const cb = col.getBoundingClientRect();
    const x = cb.left - box.left + cb.width / 2;
    tip.style.left = `${Math.min(Math.max(x, 60), box.width - 60)}px`;
  };
  el.addEventListener('pointermove', show);
  el.addEventListener('pointerdown', show);
  el.addEventListener('pointerleave', () => { tip.hidden = true; $$('.bar-col.hover', el).forEach((c) => c.classList.remove('hover')); });
  return el;
}

function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v);
}
const shortMoney = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}tr` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : `${v}`);

// ================================================================ Cài đặt

const TABS = [
  ['printer', '🖨 Máy in', false],
  ['shop', '🏪 Cửa hàng', true],
  ['menu', '☕ Thực đơn', true],
  ['tables', '🪑 Bàn', true],
  ['account', '👤 Tài khoản', false],
];

export function viewSettings(tab = 'printer') {
  const isAdmin = state.role === 'admin';
  const tabs = TABS.filter(([, , adm]) => !adm || isAdmin);
  if (!tabs.some(([k]) => k === tab)) tab = 'printer';
  const el = h(`
    <div class="settings-view">
      <div class="chips tabs">${tabs.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/settings/${k}">${l}</a>`).join('')}</div>
      <div class="settings-body"></div>
    </div>`);
  setView(el, { title: 'Cài đặt' });
  const body = $('.settings-body', el);
  ({ printer: tabPrinter, shop: tabShop, menu: tabMenu, tables: tabTables, account: tabAccount })[tab](body);
}

// ---------------------------------------------------------------- Máy in (riêng từng máy)

function tabPrinter(body) {
  const d = getDevice();
  const modes = [
    ['browser', 'Hộp thoại in của trình duyệt', 'iPhone/iPad: máy in hỗ trợ <b>AirPrint</b>. Android: máy in có app "Dịch vụ in" (Mopria/plugin hãng). Bấm in sẽ hiện hộp thoại chọn máy in.'],
    ['rawbt', 'RawBT - in thẳng (Android, nhanh nhất)', 'Cài app <b>RawBT</b> từ CH Play, kết nối máy in nhiệt Bluetooth/LAN/USB trong app. Bấm in là ra giấy ngay, không hỏi.'],
    ['image', 'Chia sẻ ảnh bill sang app máy in', 'Dùng cho máy in Bluetooth giá rẻ trên iPhone/iPad: tạo ảnh bill rồi chọn app của hãng máy in trong bảng Chia sẻ.'],
    ['none', 'Không in', 'Chỉ lưu hóa đơn, xem bill trên màn hình.'],
  ];
  const rec = isAndroid ? 'rawbt' : isIOS ? 'browser' : 'browser';
  const el = h(`
    <div class="card form">
      <p class="muted small">Cấu hình này lưu riêng trên <b>máy này</b> (${isAndroid ? 'Android' : isIOS ? 'iOS' : 'máy tính'}). Mỗi điện thoại/iPad có thể dùng cách in khác nhau.</p>
      <h4>Cách in</h4>
      <div class="radio-list">
        ${modes.map(([k, l, desc]) => `
          <label class="radio ${d.printMode === k ? 'on' : ''}">
            <input type="radio" name="printMode" value="${k}" ${d.printMode === k ? 'checked' : ''}>
            <span><b>${l}</b>${k === rec ? ' <span class="tag">Gợi ý cho máy này</span>' : ''}<br><small class="muted">${desc}</small></span>
          </label>`).join('')}
      </div>
      <div class="form-grid">
        <label>Khổ giấy
          <select class="input" name="paper"><option value="80">80 mm</option><option value="58">58 mm</option></select></label>
        <label>Số liên
          <select class="input" name="copies">${[1, 2, 3].map((n) => `<option>${n}</option>`).join('')}</select></label>
        <label>Cỡ chữ
          <select class="input" name="fontScale"><option value="0.9">Nhỏ</option><option value="1">Vừa</option><option value="1.15">Lớn</option><option value="1.3">Rất lớn</option></select></label>
        <label>Đẩy giấy sau bill (dòng)
          <input class="input" type="number" min="0" max="20" name="feedLines"></label>
      </div>
      <label class="check"><input type="checkbox" name="printOnCheckout"> Bấm "Thanh toán" thì in luôn hóa đơn <small class="muted">(tắt = chỉ in khi bấm "Tạm tính")</small></label>
      <label class="check"><input type="checkbox" name="cut"> Gửi lệnh cắt giấy (máy có dao cắt)</label>
      <div class="row-actions">
        <button class="btn btn-ghost" data-act="test">In thử</button>
        <button class="btn btn-primary" data-act="save">Lưu</button>
      </div>
    </div>`);
  $('[name=paper]', el).value = d.paper;
  $('[name=copies]', el).value = d.copies;
  $('[name=fontScale]', el).value = d.fontScale;
  $('[name=feedLines]', el).value = d.feedLines;
  $('[name=printOnCheckout]', el).checked = d.printOnCheckout;
  $('[name=cut]', el).checked = d.cut;
  el.addEventListener('change', (e) => {
    if (e.target.name === 'printMode') $$('.radio', el).forEach((r) => r.classList.toggle('on', $('input', r).checked));
  });
  const read = () => ({
    printMode: $('[name=printMode]:checked', el).value,
    paper: Number($('[name=paper]', el).value),
    copies: Number($('[name=copies]', el).value),
    fontScale: Number($('[name=fontScale]', el).value),
    feedLines: Math.max(0, Math.min(20, Number($('[name=feedLines]', el).value) || 0)),
    printOnCheckout: $('[name=printOnCheckout]', el).checked,
    cut: $('[name=cut]', el).checked,
  });
  $('[data-act=save]', el).onclick = () => { saveDevice(read()); toast('Đã lưu cấu hình máy in'); };
  $('[data-act=test]', el).onclick = () => {
    saveDevice(read());
    showBill(sampleModel(settings()), { autoPrint: true, title: 'In thử' });
  };
  body.replaceChildren(el);
}

// ---------------------------------------------------------------- Cửa hàng

function tabShop(body) {
  const s = settings();
  const el = h(`
    <div class="card form">
      <p class="muted small">Thông tin in trên đầu và cuối bill. Áp dụng cho tất cả các máy.</p>
      <div class="form-grid">
        <label>Tên quán <input class="input" name="shopName"></label>
        <label>Số điện thoại <input class="input" name="phone" inputmode="tel"></label>
        <label class="full">Địa chỉ <input class="input" name="address"></label>
        <label>Tiêu đề bill <input class="input" name="billTitle"></label>
        <label>Wifi (in cuối bill) <input class="input" name="wifi" placeholder="Tên wifi / mật khẩu"></label>
        <label class="full">Lời chào cuối bill <input class="input" name="footer"></label>
        <label>Giờ chốt ngày
          <select class="input" name="dayCutoffHour">${Array.from({ length: 13 }, (_, i) => `<option value="${i}">${i}:00</option>`).join('')}</select>
          <small class="muted">Bill trước giờ này tính vào doanh thu hôm trước (quán mở khuya).</small>
        </label>
      </div>
      <div class="row-actions"><button class="btn btn-primary" data-act="save">Lưu</button></div>
    </div>`);
  for (const k of ['shopName', 'phone', 'address', 'billTitle', 'wifi', 'footer', 'dayCutoffHour']) $(`[name=${k}]`, el).value = s[k] ?? '';
  $('[data-act=save]', el).onclick = async () => {
    const v = Object.fromEntries(['shopName', 'phone', 'address', 'billTitle', 'wifi', 'footer'].map((k) => [k, $(`[name=${k}]`, el).value]));
    v.dayCutoffHour = Number($('[name=dayCutoffHour]', el).value);
    try {
      await api('PUT', '/api/admin/settings', v);
      await refreshCatalog();
      toast('Đã lưu thông tin cửa hàng');
    } catch (e) { toast(e.message, 'error'); }
  };
  body.replaceChildren(el);
}

// ---------------------------------------------------------------- Form chung

/**
 * Hộp thoại form. fields: [{name,label,type:'text'|'money'|'number'|'select'|'check', options:[[v,l]]}]
 */
function formModal(title, fields, values, onSave, onDelete) {
  const body = h(`<div class="form form-grid">${fields.map((f) => {
    if (f.type === 'check') return `<label class="check full"><input type="checkbox" name="${f.name}"> ${esc(f.label)}</label>`;
    if (f.type === 'select') return `<label>${esc(f.label)}<select class="input" name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`;
    return `<label>${esc(f.label)}<input class="input" name="${f.name}" ${f.type === 'money' || f.type === 'number' ? 'inputmode="numeric"' : ''}></label>`;
  }).join('')}</div>`);
  for (const f of fields) {
    const input = $(`[name=${f.name}]`, body);
    const v = values[f.name];
    if (f.type === 'check') input.checked = v ?? true;
    else if (f.type === 'money') input.value = v ? money(v) : '';
    else input.value = v ?? '';
    if (f.type === 'money') input.addEventListener('input', () => { const n = Number(input.value.replace(/\D/g, '')); input.value = n ? money(n) : ''; });
  }
  const read = () => Object.fromEntries(fields.map((f) => {
    const input = $(`[name=${f.name}]`, body);
    if (f.type === 'check') return [f.name, input.checked];
    if (f.type === 'money' || f.type === 'number') return [f.name, Number(input.value.replace(/\D/g, '')) || 0];
    if (f.type === 'select') return [f.name, input.value === '' ? null : Number(input.value)];
    return [f.name, input.value.trim()];
  }));
  openModal({
    title,
    body,
    actions: [
      ...(onDelete ? [{
        label: 'Xóa',
        cls: 'btn-danger-ghost',
        onClick: async () => {
          if (!(await confirmBox(`Xóa "${values.name}"?`, { okLabel: 'Xóa', danger: true }))) return false;
          await onDelete();
          return true;
        },
      }] : []),
      { label: 'Hủy', cls: 'btn-ghost' },
      { label: 'Lưu', cls: 'btn-primary', onClick: () => onSave(read()) },
    ],
  });
  setTimeout(() => $('input', body)?.focus(), 50);
}

async function afterWrite(redraw, msg) {
  await refreshCatalog();
  toast(msg);
  redraw();
}

// ---------------------------------------------------------------- Thực đơn

function tabMenu(body) {
  const draw = () => {
    const cats = [...state.catalog.categories];
    const items = state.catalog.menuItems;
    const catOptions = [['', '(Không nhóm)'], ...cats.map((c) => [c.id, c.name])];
    const groups = [...cats.map((c) => ({ c, list: items.filter((i) => i.categoryId === c.id) })),
      { c: null, list: items.filter((i) => !cats.some((c) => c.id === i.categoryId)) }].filter((g) => g.c || g.list.length);

    const el = h(`
      <div>
        <div class="row-actions">
          <button class="btn btn-ghost" data-act="add-cat">+ Nhóm món</button>
          <button class="btn btn-primary" data-act="add-item">+ Món mới</button>
        </div>
        ${groups.map((g) => `
          <div class="card">
            <div class="group-head">
              <h4>${g.c ? esc(g.c.name) : 'Chưa có nhóm'} ${g.c && !g.c.isActive ? '<span class="tag">Ẩn</span>' : ''}</h4>
              ${g.c ? `<button class="btn btn-sm btn-ghost" data-cat="${g.c.id}">Sửa nhóm</button>` : ''}
            </div>
            <div class="list">
              ${g.list.map((m) => `
                <div class="list-row ${m.isActive ? '' : 'off'}">
                  <span class="lr-main">${esc(m.name)}</span>
                  <span class="lr-price">${money(m.price)}</span>
                  <label class="switch" title="Đang bán"><input type="checkbox" data-toggle="${m.id}" ${m.isActive ? 'checked' : ''}><i></i></label>
                  <button class="btn btn-sm btn-ghost" data-item="${m.id}">Sửa</button>
                </div>`).join('') || '<p class="muted small">Chưa có món</p>'}
            </div>
          </div>`).join('')}
      </div>`);

    const itemFields = [
      { name: 'name', label: 'Tên món' },
      { name: 'price', label: 'Giá (đ)', type: 'money' },
      { name: 'categoryId', label: 'Nhóm', type: 'select', options: catOptions },
      { name: 'sortOrder', label: 'Thứ tự', type: 'number' },
      { name: 'isActive', label: 'Đang bán', type: 'check' },
    ];
    const catFields = [
      { name: 'name', label: 'Tên nhóm' },
      { name: 'sortOrder', label: 'Thứ tự', type: 'number' },
      { name: 'isActive', label: 'Hiển thị', type: 'check' },
    ];

    el.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.act === 'add-item') {
        formModal('Thêm món', itemFields, { categoryId: cats[0]?.id ?? '', sortOrder: items.length + 1, isActive: true },
          async (v) => { await api('POST', '/api/admin/menu-items', v); await afterWrite(draw, 'Đã thêm món'); });
      } else if (t.dataset.act === 'add-cat') {
        formModal('Thêm nhóm món', catFields, { sortOrder: cats.length + 1, isActive: true },
          async (v) => { await api('POST', '/api/admin/categories', v); await afterWrite(draw, 'Đã thêm nhóm'); });
      } else if (t.dataset.item) {
        const m = items.find((x) => x.id === Number(t.dataset.item));
        formModal('Sửa món', itemFields, { ...m, categoryId: m.categoryId ?? '' },
          async (v) => { await api('PUT', `/api/admin/menu-items/${m.id}`, v); await afterWrite(draw, 'Đã lưu'); },
          async () => { await api('DELETE', `/api/admin/menu-items/${m.id}`); await afterWrite(draw, 'Đã xóa món'); });
      } else if (t.dataset.cat) {
        const c = cats.find((x) => x.id === Number(t.dataset.cat));
        formModal('Sửa nhóm món', catFields, c,
          async (v) => { await api('PUT', `/api/admin/categories/${c.id}`, v); await afterWrite(draw, 'Đã lưu'); },
          async () => { await api('DELETE', `/api/admin/categories/${c.id}`); await afterWrite(draw, 'Đã xóa nhóm'); });
      }
    });
    // Bật/tắt "đang bán" nhanh (hết món)
    el.addEventListener('change', async (e) => {
      const id = Number(e.target.dataset.toggle);
      if (!id) return;
      const m = items.find((x) => x.id === id);
      try {
        await api('PUT', `/api/admin/menu-items/${id}`, { ...m, isActive: e.target.checked });
        await afterWrite(draw, e.target.checked ? `Mở bán ${m.name}` : `Tạm ngưng ${m.name}`);
      } catch (err) { toast(err.message, 'error'); e.target.checked = !e.target.checked; }
    });
    body.replaceChildren(el);
  };
  draw();
}

// ---------------------------------------------------------------- Bàn

function tabTables(body) {
  const draw = () => {
    const tables = state.catalog.tables;
    const fields = [
      { name: 'name', label: 'Tên bàn' },
      { name: 'area', label: 'Khu vực' },
      { name: 'sortOrder', label: 'Thứ tự', type: 'number' },
      { name: 'isActive', label: 'Đang dùng', type: 'check' },
    ];
    const el = h(`
      <div>
        <div class="row-actions">
          <button class="btn btn-ghost" data-act="bulk">+ Thêm nhiều bàn</button>
          <button class="btn btn-primary" data-act="add">+ Thêm bàn</button>
        </div>
        <div class="card"><div class="list">
          ${tables.map((t) => `
            <div class="list-row ${t.isActive ? '' : 'off'}">
              <span class="lr-main">${esc(t.name)}</span>
              <span class="muted">${esc(t.area || '')}</span>
              <button class="btn btn-sm btn-ghost" data-id="${t.id}">Sửa</button>
            </div>`).join('') || '<p class="muted">Chưa có bàn</p>'}
        </div></div>
      </div>`);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.act === 'add') {
        formModal('Thêm bàn', fields, { name: `Bàn ${tables.length + 1}`, sortOrder: tables.length + 1, isActive: true },
          async (v) => { await api('POST', '/api/admin/tables', v); await afterWrite(draw, 'Đã thêm bàn'); });
      } else if (b.dataset.act === 'bulk') {
        formModal('Thêm nhiều bàn', [
          { name: 'from', label: 'Từ số', type: 'number' }, { name: 'to', label: 'Đến số', type: 'number' },
          { name: 'prefix', label: 'Tên bắt đầu bằng' }, { name: 'area', label: 'Khu vực' },
        ], { from: 1, to: 10, prefix: 'Bàn' }, async (v) => {
          if (v.to < v.from || v.to - v.from > 100) throw new Error('Khoảng số không hợp lệ');
          for (let i = v.from; i <= v.to; i++) {
            await api('POST', '/api/admin/tables', { name: `${v.prefix || 'Bàn'} ${i}`, area: v.area || null, sortOrder: i, isActive: true });
          }
          await afterWrite(draw, `Đã thêm ${v.to - v.from + 1} bàn`);
        });
      } else if (b.dataset.id) {
        const t = tables.find((x) => x.id === Number(b.dataset.id));
        formModal('Sửa bàn', fields, t,
          async (v) => { await api('PUT', `/api/admin/tables/${t.id}`, v); await afterWrite(draw, 'Đã lưu'); },
          async () => { await api('DELETE', `/api/admin/tables/${t.id}`); await afterWrite(draw, 'Đã xóa bàn'); });
      }
    });
    body.replaceChildren(el);
  };
  draw();
}

// ---------------------------------------------------------------- Tài khoản

function tabAccount(body) {
  const el = h(`
    <div class="card form">
      <p>Đang đăng nhập quyền: <b>${state.role === 'admin' ? 'Chủ quán (admin)' : 'Nhân viên'}</b></p>
      <p class="muted small">Mã PIN đổi trong file <code>appsettings.json</code> trên server (mục Pos:StaffPin, Pos:AdminPin).</p>
      <div class="row-actions">
        <button class="btn btn-ghost" data-act="reload">Tải lại dữ liệu</button>
        <button class="btn btn-danger-ghost" data-act="logout">Đăng xuất</button>
      </div>
    </div>`);
  $('[data-act=reload]', el).onclick = async () => {
    localStorage.removeItem('pos.catalog.v1');
    if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    location.reload();
  };
  $('[data-act=logout]', el).onclick = () => $('#logout').click();
  body.replaceChildren(el);
}
