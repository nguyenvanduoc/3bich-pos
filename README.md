# 3BICH POS – Web in bill cho quán cà phê

Ứng dụng web chạy trên **điện thoại và iPad (iOS và Android)**: chọn bàn, gọi món, thanh toán, in bill và xem thống kê doanh thu theo ngày.

- Backend: **ASP.NET Core 10** (Minimal API) và **Dapper**
- Database: **SQL Server** (SQL Server Express, Azure SQL hoặc SQL Server của hosting)
- Frontend: HTML, CSS và JavaScript thuần (không dùng framework), cài được như app (PWA)

```
3bich-pos/
├── database/
│   ├── 01_schema.sql        # Tạo bảng (app tự chạy khi khởi động)
│   └── 02_seed.sql          # Menu mẫu (25 món của quán) + 10 bàn
├── src/Cafe3Bich.Pos/
│   ├── Program.cs           # Cấu hình server: nén, cookie đăng nhập, chống dò PIN...
│   ├── appsettings.json     # Chuỗi kết nối SQL Server + mã PIN
│   ├── Data/                # Truy cập DB & nghiệp vụ (OrderService, StatsService...)
│   ├── Endpoints/           # Khai báo API
│   └── wwwroot/             # Giao diện (index.html, css, js, service worker)
├── docker-compose.yml       # SQL Server để chạy thử trên máy dev
└── Dockerfile               # Đóng gói khi chạy trên VPS
```

---

## 1. Chạy thử trên máy tính

Yêu cầu: [.NET SDK 10](https://dotnet.microsoft.com/download) và Docker (hoặc một SQL Server có sẵn).

```bash
cd 3bich-pos
docker compose up -d
```

```bash
cd src/Cafe3Bich.Pos
dotnet run
```

Mở `http://localhost:5080`. Để mở bằng điện thoại cùng mạng wifi, dùng `http://<IP-máy-tính>:5080`.

| Mã PIN mặc định | Quyền |
|---|---|
| `1111` | Nhân viên: chọn bàn, gọi món, in bill, xem bill hôm nay |
| `9999` | Chủ quán: thêm quyền xem thống kê, sửa menu/bàn/cấu hình, hủy bill |

> ⚠️ **Đổi 2 mã PIN** trong `appsettings.json` (`Pos:StaffPin`, `Pos:AdminPin`) trước khi đưa lên mạng. Nên dùng 6 số trở lên.

Lần chạy đầu, app **tự tạo database và các bảng**, rồi nạp menu mẫu (25 món, 5 nhóm) cùng 10 bàn và một bàn "Mang về".

---

## 2. Đưa lên mạng (không cần máy tính ở quán)

Điện thoại/iPad chỉ cần trình duyệt, nên server và SQL Server phải đặt trên cloud.

### Cách A – Hosting Windows/ASP.NET có SQL Server (phổ biến ở Việt Nam)
1. Tạo database SQL Server trong trang quản trị hosting để lấy server, tên DB, user và mật khẩu.
2. Sửa `appsettings.json`:
   ```json
   "ConnectionStrings": {
     "Default": "Server=<server>;Database=<db>;User Id=<user>;Password=<pass>;TrustServerCertificate=True"
   }
   ```
3. Build ra thư mục `publish`. Nếu hosting chưa có .NET 10, thêm `--self-contained -r win-x64`:
   ```bash
   dotnet publish src/Cafe3Bich.Pos -c Release -o publish
   ```
4. Upload toàn bộ thư mục `publish` lên hosting qua FTP hoặc Web Deploy.
5. **Bật HTTPS** (SSL miễn phí Let's Encrypt). Service worker và chế độ cài app cần HTTPS.

### Cách B – Azure (App Service + Azure SQL Database)
- Tạo **Azure SQL Database**. Có gói miễn phí giới hạn mỗi tháng, đủ cho 1 quán.
- Tạo **App Service** (.NET 10). Chọn region **Southeast Asia (Singapore)** để gần Việt Nam và có độ trễ thấp.
- Đặt chuỗi kết nối trong *App Service → Configuration → Connection strings*, tên `Default`.
- Đặt mã PIN bằng biến môi trường `Pos__StaffPin` và `Pos__AdminPin` (2 dấu gạch dưới).

### Cách C – VPS Linux
```bash
docker build -t 3bich-pos .
```
```bash
docker run -d -p 80:8080 -e ConnectionStrings__Default="..." -e Pos__AdminPin=... -e Pos__StaffPin=... 3bich-pos
```

### Cài lên màn hình chính như app
- **iPhone/iPad:** mở trang bằng Safari, chọn Chia sẻ rồi **Thêm vào MH chính**.
- **Android:** mở bằng Chrome, chọn ⋮ rồi **Cài đặt ứng dụng** hoặc **Thêm vào màn hình chính**.

---

## 3. Cấu hình máy in (Cài đặt → 🖨 Máy in)

Mỗi điện thoại/iPad tự chọn **cách in riêng**. Cấu hình lưu trong chính máy đó, nên trong cùng một quán Android có thể in kiểu này còn iPad in kiểu khác.

| Cách in | Dùng cho | Ghi chú |
|---|---|---|
| **Hộp thoại in** | iPhone/iPad với máy in **AirPrint**; Android với Mopria hoặc plugin của hãng | Bấm in sẽ hiện hộp thoại chọn máy in. Khổ giấy tự đặt 58 hoặc 80 mm |
| **RawBT – in thẳng** | **Android** với máy in nhiệt Bluetooth, LAN hoặc USB giá rẻ (Xprinter, Gprinter...) | Nhanh nhất, không hiện hộp thoại. Cài app RawBT từ CH Play rồi kết nối máy in trong app |
| **Chia sẻ ảnh bill** | iPhone/iPad với máy in Bluetooth giá rẻ có app riêng của hãng | Tạo ảnh bill rồi chọn app máy in trong bảng Chia sẻ |
| **Không in** | Chỉ lưu và xem bill trên màn hình | |

Các tùy chọn khác: khổ giấy 58/80 mm, số liên, cỡ chữ, tự in khi thanh toán, số dòng đẩy giấy, lệnh cắt giấy. Có nút **In thử**.

> Ở chế độ RawBT và Chia sẻ ảnh, bill được **vẽ thành ảnh** rồi gửi bằng lệnh ESC/POS `GS v 0`. Nhờ vậy tiếng Việt luôn đúng dấu kể cả với máy in rẻ không có bảng mã tiếng Việt.

---

## 4. Mô hình dữ liệu (SQL Server)

```
DiningTables 1──n Orders 1──n OrderItems n──1 MenuItems n──1 Categories
                                    Settings (key/value)   BillCounters (số bill theo ngày)
```

| Bảng | Vai trò |
|---|---|
| `Settings` | Tên quán, địa chỉ, SĐT, lời chào, wifi, giờ chốt ngày |
| `DiningTables` | Bàn và khu vực |
| `Categories`, `MenuItems` | Nhóm món và món. `IsActive = 0` nghĩa là tạm hết hoặc ngừng bán |
| `Orders` | Hóa đơn: `open` (đang phục vụ), `paid` (đã thanh toán), `cancelled` (đã hủy) |
| `OrderItems` | Chi tiết món. **Lưu snapshot tên và giá** nên đổi giá menu không làm sai bill cũ |
| `BillCounters` | Cấp số bill tăng dần theo ngày: `HD261211-001`, `-002`... |

Các nguyên tắc chính:
- Tiền lưu bằng `BIGINT` (VND); chữ dùng `NVARCHAR` để giữ tiếng Việt.
- Giờ lưu theo **giờ Việt Nam**. Server cloud chạy giờ UTC nên app tự cộng 7 tiếng (`Pos:UtcOffsetHours`).
- `BusinessDate` là ngày tính doanh thu. Bill trước **giờ chốt ngày** (mặc định 4h sáng) được tính vào hôm trước.
- Index unique `UX_Orders_OpenTable` bảo đảm **mỗi bàn chỉ có 1 hóa đơn đang mở**.
- Cột `Version` chống ghi đè: hai máy cùng sửa một bàn thì máy sau được báo và tải lại, không bị mất món.

---

## 5. Vì sao app nhanh, ít delay

| Kỹ thuật | Tác dụng |
|---|---|
| Menu và bàn lưu sẵn trong máy (localStorage), giao diện lưu bằng service worker | Mở app là hiện ngay, không chờ mạng |
| `GET /api/bootstrap` gom menu, bàn và cấu hình vào 1 request, kèm **ETag** | Khi không có thay đổi, server trả `304` rỗng |
| Server giữ menu trong RAM (`CatalogCache`) | Thêm món hay thanh toán không phải đọc lại menu từ DB |
| Bấm món cập nhật màn hình **ngay lập tức**; việc lưu chạy ngầm và gộp nhiều lần bấm thành 1 request | Không có cảm giác chờ |
| **Thanh toán và In = 1 request** (lưu món, chốt bill, cấp số bill trong 1 transaction) | Bấm là in liền |
| Ghi nhiều dòng món bằng 1 câu SQL (`OPENJSON`); thống kê trả về bằng 1 request | Ít lượt đi về tới DB |
| Nén Brotli/Gzip | Dữ liệu nhỏ hơn khoảng 80% trên 4G |
| Trang Thống kê và Cài đặt chỉ tải khi mở | Màn hình bán hàng nhẹ |

Đo khi chạy thử (server và DB cùng máy): bấm 3 món mất khoảng 100 ms, Thanh toán và In mất khoảng 60 ms. Khi chạy thật, độ trễ chủ yếu do khoảng cách mạng, nên **chọn server đặt ở Việt Nam hoặc Singapore**.

---

## 6. Danh sách API và công dụng

Tất cả API trả về JSON. Lỗi có dạng `{ "message": "...", "data": ... }`, kèm HTTP status: `400` dữ liệu sai, `401` chưa đăng nhập, `403` không đủ quyền, `404` không tìm thấy, `409` xung đột, `429` nhập PIN sai quá nhiều.

### Đăng nhập
| API | Công dụng |
|---|---|
| `POST /api/auth/login` `{pin}` | Đăng nhập bằng mã PIN. Server đặt cookie `pos_auth` sống 180 ngày, nên máy chỉ cần đăng nhập 1 lần. Trả về `{role: "staff"/"admin"}`. Cả hệ thống giới hạn 20 lần nhập PIN mỗi 5 phút để chống dò PIN |
| `POST /api/auth/logout` | Đăng xuất (xóa cookie) |
| `GET /api/auth/me` | Hỏi máy này đang đăng nhập với quyền gì. App gọi khi mở để biết có cần hiện bàn phím PIN không. Có cờ `weakPin` nếu vẫn dùng PIN mặc định |

### Bán hàng (nhân viên và chủ quán)
| API | Công dụng |
|---|---|
| `GET /api/bootstrap` | Lấy **toàn bộ** cấu hình quán, nhóm món, món và bàn trong 1 lần. Có ETag nên dữ liệu không đổi thì trả `304`. Dùng khi mở app và khi admin vừa sửa menu |
| `GET /api/tables/status` | Danh sách bàn đang có khách: tổng tiền, số món, giờ vào, version. Màn hình sơ đồ bàn gọi mỗi 4 giây để các máy thấy nhau. Kèm `catalogVersion` để biết khi nào cần tải lại menu |
| `GET /api/tables/{tableId}/order` | Lấy hóa đơn đang mở của 1 bàn (món, số lượng, ghi chú). Trả `null` nếu bàn trống |
| `PUT /api/tables/{tableId}/order` `{items:[{menuItemId,quantity,note}], note, baseVersion}` | **Lưu món** của bàn: tạo hóa đơn nếu bàn trống, nếu không thì thay danh sách món. Giá và tên lấy từ server nên client không sửa giá được. Gửi danh sách rỗng sẽ xóa hóa đơn tạm. `baseVersion` sai (máy khác vừa sửa) thì trả `409` kèm dữ liệu mới nhất |
| `POST /api/tables/{tableId}/checkout` `{items, note, baseVersion, discount, paymentMethod: "cash"/"transfer", customerPaid}` | **Thanh toán**: lưu món, tính giảm giá, cấp số bill theo ngày, ghi giờ ra và ngày doanh thu, tất cả trong 1 transaction. Trả về bill đầy đủ để in ngay |
| `POST /api/tables/{tableId}/move` `{toTableId}` | **Chuyển bàn**. Nếu bàn đích đang có khách thì **gộp** 2 hóa đơn |
| `POST /api/tables/{tableId}/cancel` `{reason}` | Hủy hóa đơn đang mở (ví dụ khách bỏ về). Hóa đơn vẫn được lưu lại kèm lý do để đối soát |
| `GET /api/bills?date=yyyy-MM-dd` | Danh sách bill đã thanh toán hoặc đã hủy trong ngày. Nhân viên chỉ xem được hôm nay; admin xem được mọi ngày |
| `GET /api/bills/{id}` | Chi tiết 1 bill, dùng để **in lại** |

### Quản trị (chỉ chủ quán)
| API | Công dụng |
|---|---|
| `GET /api/admin/stats?from=&to=` | **Thống kê** trong 1 request: doanh thu từng ngày (ngày không bán ghi 0), tổng cộng, tiền mặt và chuyển khoản, giảm giá, món bán chạy, doanh thu theo giờ, số bill hủy. Xem tối đa 1 năm mỗi lần |
| `POST /api/admin/bills/{id}/cancel` `{reason}` | Hủy bill đã thanh toán (in nhầm, khách trả lại). Bill này không còn tính vào doanh thu |
| `PUT /api/admin/settings` | Sửa thông tin in trên bill (tên quán, địa chỉ, SĐT, tiêu đề, lời chào, wifi) và giờ chốt ngày |
| `POST/PUT/DELETE /api/admin/categories[/{id}]` | Thêm, sửa, xóa nhóm món. Không xóa được nhóm còn món |
| `POST/PUT/DELETE /api/admin/menu-items[/{id}]` | Thêm, sửa giá, bật/tắt "đang bán", xóa món. Bill cũ không bị ảnh hưởng nhờ snapshot |
| `POST/PUT/DELETE /api/admin/tables[/{id}]` | Thêm, sửa, xóa bàn. Không xóa được bàn đang có khách |
| `GET /api/health` | Kiểm tra server có kết nối được database không, dùng cho hosting hoặc theo dõi |

Mỗi API ghi dữ liệu menu, bàn hoặc cấu hình đều gọi `CatalogCache.Invalidate()`. Lần poll kế tiếp, các máy thấy `catalogVersion` đổi và tự tải menu mới.
