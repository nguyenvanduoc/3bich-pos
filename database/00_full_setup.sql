/* =====================================================================
   3BICH POS - SCRIPT CAI DAT DAY DU (tao bang + du lieu mau)
   Cach dung: mo SSMS / Azure Data Studio / trang quan ly SQL cua hosting,
   ket noi vao database cua ban, chon dung database roi chay toan bo file nay.
   Chay lai nhieu lan van an toan (khong tao trung, khong nhan doi du lieu).
   ===================================================================== */

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;  -- bắt buộc để tạo index có điều kiện (filtered index)
GO

/* =====================================================================
   3BICH POS - Schema SQL Server
   - Chạy được nhiều lần (idempotent): chỉ tạo bảng/index khi chưa có.
   - Ứng dụng tự chạy file này lúc khởi động (DbInitializer), bạn cũng có
     thể chạy tay bằng SSMS / Azure Data Studio.
   - Tiền lưu bằng BIGINT (đơn vị VND), chữ dùng NVARCHAR (tiếng Việt).
   ===================================================================== */

/* ---------- Cấu hình cửa hàng (key/value) ---------- */
IF OBJECT_ID(N'dbo.Settings', N'U') IS NULL
CREATE TABLE dbo.Settings (
    [Key]   VARCHAR(50)    NOT NULL PRIMARY KEY,
    [Value] NVARCHAR(1000) NULL
);
GO

/* ---------- Bàn ---------- */
IF OBJECT_ID(N'dbo.DiningTables', N'U') IS NULL
CREATE TABLE dbo.DiningTables (
    Id        INT IDENTITY(1,1) PRIMARY KEY,
    Name      NVARCHAR(50)  NOT NULL,
    Area      NVARCHAR(50)  NULL,          -- Khu vực: Tầng 1, Sân vườn...
    SortOrder INT           NOT NULL DEFAULT 0,
    IsActive  BIT           NOT NULL DEFAULT 1
);
GO

/* ---------- Nhóm món ---------- */
IF OBJECT_ID(N'dbo.Categories', N'U') IS NULL
CREATE TABLE dbo.Categories (
    Id        INT IDENTITY(1,1) PRIMARY KEY,
    Name      NVARCHAR(100) NOT NULL,
    SortOrder INT           NOT NULL DEFAULT 0,
    IsActive  BIT           NOT NULL DEFAULT 1
);
GO

/* ---------- Món ---------- */
IF OBJECT_ID(N'dbo.MenuItems', N'U') IS NULL
CREATE TABLE dbo.MenuItems (
    Id         INT IDENTITY(1,1) PRIMARY KEY,
    CategoryId INT           NULL REFERENCES dbo.Categories(Id),
    Name       NVARCHAR(150) NOT NULL,
    Price      BIGINT        NOT NULL CHECK (Price >= 0),
    SortOrder  INT           NOT NULL DEFAULT 0,
    IsActive   BIT           NOT NULL DEFAULT 1   -- 0 = tạm hết / ngừng bán
);
GO

/* ---------- Hóa đơn ----------
   Status: open (đang phục vụ) | paid (đã thanh toán) | cancelled (đã hủy)
   Mỗi bàn chỉ có tối đa 1 hóa đơn open (index UX_Orders_OpenTable).     */
IF OBJECT_ID(N'dbo.Orders', N'U') IS NULL
CREATE TABLE dbo.Orders (
    Id            INT IDENTITY(1,1) PRIMARY KEY,
    Code          VARCHAR(30)   NULL,              -- HD261211-001, sinh khi thanh toán
    TableId       INT           NULL REFERENCES dbo.DiningTables(Id) ON DELETE SET NULL,
    TableName     NVARCHAR(50)  NOT NULL,          -- snapshot tên bàn để in lại bill cũ
    Status        VARCHAR(10)   NOT NULL DEFAULT 'open'
                  CHECK (Status IN ('open','paid','cancelled')),
    Subtotal      BIGINT        NOT NULL DEFAULT 0,
    Discount      BIGINT        NOT NULL DEFAULT 0,
    Total         BIGINT        NOT NULL DEFAULT 0,
    PaymentMethod VARCHAR(10)   NULL CHECK (PaymentMethod IN ('cash','transfer')),
    CustomerPaid  BIGINT        NULL,              -- khách đưa (để in tiền thối)
    Note          NVARCHAR(300) NULL,
    Version       INT           NOT NULL DEFAULT 1, -- chống ghi đè khi 2 máy cùng sửa
    CreatedAt     DATETIME2(0)  NOT NULL,          -- giờ VN lúc mở bàn
    UpdatedAt     DATETIME2(0)  NOT NULL,
    PaidAt        DATETIME2(0)  NULL,
    CancelledAt   DATETIME2(0)  NULL,
    CancelReason  NVARCHAR(200) NULL,
    BusinessDate  DATE          NULL               -- ngày tính doanh thu
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Orders_OpenTable')
    CREATE UNIQUE INDEX UX_Orders_OpenTable ON dbo.Orders(TableId) WHERE Status = 'open';
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_Orders_Code')
    CREATE UNIQUE INDEX UX_Orders_Code ON dbo.Orders(Code) WHERE Code IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Orders_BusinessDate')
    CREATE INDEX IX_Orders_BusinessDate ON dbo.Orders(BusinessDate, Status)
        INCLUDE (Total, Discount, PaymentMethod, PaidAt);
GO

/* ---------- Chi tiết hóa đơn ----------
   ItemName/UnitPrice là SNAPSHOT lúc bán: đổi giá menu không làm sai bill cũ. */
IF OBJECT_ID(N'dbo.OrderItems', N'U') IS NULL
CREATE TABLE dbo.OrderItems (
    Id         INT IDENTITY(1,1) PRIMARY KEY,
    OrderId    INT           NOT NULL REFERENCES dbo.Orders(Id) ON DELETE CASCADE,
    MenuItemId INT           NULL REFERENCES dbo.MenuItems(Id) ON DELETE SET NULL,
    ItemName   NVARCHAR(150) NOT NULL,
    UnitPrice  BIGINT        NOT NULL,
    Quantity   INT           NOT NULL CHECK (Quantity > 0),
    Amount     AS (UnitPrice * Quantity) PERSISTED,
    Note       NVARCHAR(200) NULL,
    LinePos     INT           NOT NULL DEFAULT 0
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_OrderItems_Order')
    CREATE INDEX IX_OrderItems_Order ON dbo.OrderItems(OrderId);
GO

/* ---------- Bộ đếm số hóa đơn theo ngày ---------- */
IF OBJECT_ID(N'dbo.BillCounters', N'U') IS NULL
CREATE TABLE dbo.BillCounters (
    BusinessDate DATE NOT NULL PRIMARY KEY,
    LastNo       INT  NOT NULL
);
GO

/* ---------- Cấu hình mặc định ---------- */
MERGE dbo.Settings AS t
USING (VALUES
    ('ShopName',      N'3BICH COFFEE'),
    ('Address',       N''),
    ('Phone',         N''),
    ('BillTitle',     N'HÓA ĐƠN THANH TOÁN'),
    ('Footer',        N'Cảm ơn quý khách - Hẹn gặp lại!'),
    ('Wifi',          N''),
    ('DayCutoffHour', N'4')
) AS s([Key],[Value]) ON t.[Key] = s.[Key]
WHEN NOT MATCHED THEN INSERT ([Key],[Value]) VALUES (s.[Key], s.[Value]);
GO


/* =====================================================================
   3BICH POS - Dữ liệu mẫu (menu 25 món của quán)
   Chỉ chạy khi database CHƯA có nhóm món nào.
   ===================================================================== */
IF NOT EXISTS (SELECT 1 FROM dbo.Categories)
BEGIN
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cà Phê', 1);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Trà', 2);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cacao & Matcha', 3);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Soda & Sữa Chua', 4);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cà Phê Máy', 5);

    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Bạc xỉu', 20000, 1 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Bạc xỉu kem muối', 25000, 2 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Đen', 12000, 3 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Kem Muối', 25000, 4 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Kem Nâu', 25000, 5 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa', 15000, 6 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa Tươi', 20000, 7 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Đào', 20000, 1 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Mãng Cầu', 20000, 2 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Nho Việt Quất', 20000, 3 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Tắc', 12000, 4 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Vải', 20000, 5 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cacao Kem Muối', 28000, 1 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cacao Sữa Đá', 25000, 2 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha latte', 25000, 3 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha Sữa Đá', 25000, 4 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha Sữa Dừa', 28000, 5 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Milo Sữa Dầm', 18000, 6 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Sâm Dứa Sữa', 18000, 1 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Soda Chanh Dây', 20000, 2 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Soda Việt Quất', 20000, 3 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Sữa Chua Việt Quất', 25000, 4 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Americano', 17000, 1 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Đen (máy)', 15000, 2 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa (máy)', 17000, 3 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.DiningTables)
BEGIN
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 1', N'Trong nhà', 1);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 2', N'Trong nhà', 2);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 3', N'Trong nhà', 3);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 4', N'Trong nhà', 4);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 5', N'Trong nhà', 5);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 6', N'Trong nhà', 6);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 7', N'Sân vườn', 7);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 8', N'Sân vườn', 8);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 9', N'Sân vườn', 9);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 10', N'Sân vườn', 10);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Mang về', N'Mang về', 99);
END;
GO


/* Kiem tra ket qua */
SELECT (SELECT COUNT(*) FROM dbo.Categories) AS NhomMon, (SELECT COUNT(*) FROM dbo.MenuItems) AS Mon, (SELECT COUNT(*) FROM dbo.DiningTables) AS Ban;
GO
