/* =====================================================================
   3BICH POS - Schema SQL Server
   - Chạy được nhiều lần (idempotent): chỉ tạo bảng/index khi chưa có.
   - Ứng dụng tự chạy file này lúc khởi động (DbInitializer), bạn cũng có
     thể chạy tay bằng SSMS / Azure Data Studio.
   - Tiền lưu bằng BIGINT (đơn vị VND), chữ dùng NVARCHAR (tiếng Việt).
   ===================================================================== */

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;  -- bắt buộc để tạo index có điều kiện (filtered index)
GO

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
