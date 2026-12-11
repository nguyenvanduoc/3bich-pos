using System.Data;
using System.Text.Json;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Cafe3Bich.Pos.Data;

/// <summary>Lỗi nghiệp vụ trả về cho client với HTTP status tương ứng.</summary>
public sealed class ApiException(int status, string message, object? data = null) : Exception(message)
{
    public int Status { get; } = status;
    public object? Payload { get; } = data;
}

public sealed record TableStatus(int TableId, int OrderId, long Total, int Version, DateTime CreatedAt, int ItemCount);

/// <summary>
/// Nghiệp vụ hóa đơn. Mỗi thao tác = 1 transaction, số round-trip tới DB tối thiểu.
/// Giá & tên món luôn lấy từ server (CatalogCache) - client không gửi giá lên được.
/// </summary>
public sealed class OrderService(Db db, CatalogCache catalog, Clock clock)
{
    private const string OrderCols = """
        Id, Code, TableId, TableName, Status, Subtotal, Discount, Total, PaymentMethod, CustomerPaid,
        Note, Version, CreatedAt, UpdatedAt, PaidAt, CancelledAt, CancelReason, BusinessDate
        """;

    // ------------------------------------------------------------------ đọc

    /// <summary>Trạng thái các bàn đang có khách (cho màn hình sơ đồ bàn, gọi định kỳ).</summary>
    public async Task<IReadOnlyList<TableStatus>> GetOpenStatusAsync(CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        var rows = await conn.QueryAsync<TableStatus>("""
            SELECT o.TableId, o.Id AS OrderId, o.Total, o.Version, o.CreatedAt,
                   CAST(ISNULL(SUM(i.Quantity), 0) AS INT) AS ItemCount
            FROM dbo.Orders o LEFT JOIN dbo.OrderItems i ON i.OrderId = o.Id
            WHERE o.Status = 'open' AND o.TableId IS NOT NULL
            GROUP BY o.TableId, o.Id, o.Total, o.Version, o.CreatedAt
            """);
        return rows.AsList();
    }

    public async Task<OrderDto?> GetOpenAsync(int tableId, CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        var id = await conn.ExecuteScalarAsync<int?>(
            "SELECT Id FROM dbo.Orders WHERE TableId = @tableId AND Status = 'open'", new { tableId });
        return id is null ? null : await LoadAsync(conn, null, id.Value);
    }

    public async Task<OrderDto?> GetByIdAsync(int id, CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        return await LoadAsync(conn, null, id);
    }

    /// <summary>Danh sách bill (đã thanh toán / đã hủy) của 1 ngày.</summary>
    public async Task<IReadOnlyList<OrderRow>> ListBillsAsync(DateTime date, CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        var rows = await conn.QueryAsync<OrderRow>($"""
            SELECT {OrderCols} FROM dbo.Orders
            WHERE BusinessDate = @date AND Status IN ('paid','cancelled')
            ORDER BY COALESCE(PaidAt, CancelledAt) DESC
            """, new { date });
        return rows.AsList();
    }

    private static async Task<OrderDto?> LoadAsync(SqlConnection conn, IDbTransaction? tx, int id)
    {
        await using var multi = await conn.QueryMultipleAsync($"""
            SELECT {OrderCols} FROM dbo.Orders WHERE Id = @id;
            SELECT Id, OrderId, MenuItemId, ItemName, UnitPrice, Quantity, Amount, Note
            FROM dbo.OrderItems WHERE OrderId = @id ORDER BY LinePos, Id;
            """, new { id }, tx);
        var order = await multi.ReadSingleOrDefaultAsync<OrderRow>();
        if (order is null) return null;
        var items = (await multi.ReadAsync<OrderItemRow>()).AsList();
        return new OrderDto(order, items);
    }

    // ------------------------------------------------------------------ ghi

    /// <summary>Lưu (tạo/cập nhật) hóa đơn đang mở của bàn. Danh sách món rỗng = xóa hóa đơn tạm.</summary>
    public async Task<OrderDto?> SaveOpenAsync(int tableId, SaveOrderRequest req, CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        var id = await UpsertOpenAsync(conn, tx, tableId, req.Items, req.Note, req.BaseVersion, ct);
        var dto = id is null ? null : await LoadAsync(conn, tx, id.Value);
        await tx.CommitAsync(ct);
        return dto;
    }

    /// <summary>
    /// Thanh toán: lưu món + chốt bill + cấp số hóa đơn trong CÙNG 1 request/transaction
    /// -> bấm "In bill" chỉ chờ 1 lần gọi server.
    /// </summary>
    public async Task<OrderDto> CheckoutAsync(int tableId, CheckoutRequest req, CancellationToken ct)
    {
        if (req.PaymentMethod is not ("cash" or "transfer"))
            throw new ApiException(400, "Hình thức thanh toán không hợp lệ");
        if (req.Discount < 0) throw new ApiException(400, "Giảm giá không hợp lệ");

        var settings = (await catalog.GetAsync(ct)).Settings;
        await using var conn = await db.OpenAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);

        var id = await UpsertOpenAsync(conn, tx, tableId, req.Items, req.Note, req.BaseVersion, ct)
                 ?? throw new ApiException(400, "Hóa đơn chưa có món nào");

        var now = clock.Now;
        var bdate = Clock.BusinessDate(now, settings.DayCutoffHour);
        await conn.ExecuteAsync("""
            DECLARE @no INT;
            UPDATE dbo.BillCounters WITH (UPDLOCK, HOLDLOCK)
               SET @no = LastNo = LastNo + 1
             WHERE BusinessDate = @bdate;
            IF @no IS NULL
            BEGIN
                INSERT dbo.BillCounters (BusinessDate, LastNo) VALUES (@bdate, 1);
                SET @no = 1;
            END;

            UPDATE dbo.Orders
               SET Status        = 'paid',
                   Code          = @prefix + CASE WHEN @no < 1000 THEN RIGHT('00' + CAST(@no AS VARCHAR(10)), 3)
                                                  ELSE CAST(@no AS VARCHAR(10)) END,
                   Discount      = CASE WHEN @discount > Subtotal THEN Subtotal ELSE @discount END,
                   Total         = Subtotal - CASE WHEN @discount > Subtotal THEN Subtotal ELSE @discount END,
                   PaymentMethod = @pm,
                   CustomerPaid  = @customerPaid,
                   PaidAt        = @now,
                   UpdatedAt     = @now,
                   BusinessDate  = @bdate,
                   Version       = Version + 1
             WHERE Id = @id;
            """, new
        {
            id,
            bdate,
            now,
            prefix = "HD" + bdate.ToString("yyMMdd") + "-",
            discount = req.Discount,
            pm = req.PaymentMethod,
            customerPaid = req.CustomerPaid,
        }, tx);

        var dto = await LoadAsync(conn, tx, id);
        await tx.CommitAsync(ct);
        return dto!;
    }

    /// <summary>Chuyển bàn. Nếu bàn đích đang có khách thì GỘP 2 hóa đơn.</summary>
    public async Task<OrderDto> MoveAsync(int fromTableId, int toTableId, CancellationToken ct)
    {
        if (fromTableId == toTableId) throw new ApiException(400, "Bàn đích trùng bàn hiện tại");
        var target = (await catalog.GetAsync(ct)).Tables.FirstOrDefault(t => t.Id == toTableId && t.IsActive)
                     ?? throw new ApiException(404, "Không tìm thấy bàn đích");

        await using var conn = await db.OpenAsync(ct);
        await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
        const string lockSql = "SELECT Id FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK) WHERE TableId = @t AND Status = 'open'";
        var src = await conn.ExecuteScalarAsync<int?>(lockSql, new { t = fromTableId }, tx)
                  ?? throw new ApiException(404, "Bàn này chưa có hóa đơn");
        var dst = await conn.ExecuteScalarAsync<int?>(lockSql, new { t = toTableId }, tx);
        var now = clock.Now;

        int resultId;
        if (dst is null)
        {
            await conn.ExecuteAsync("""
                UPDATE dbo.Orders SET TableId = @to, TableName = @name, Version = Version + 1, UpdatedAt = @now
                WHERE Id = @src
                """, new { to = toTableId, name = target.Name, now, src }, tx);
            resultId = src;
        }
        else
        {
            await conn.ExecuteAsync("""
                UPDATE dbo.OrderItems SET OrderId = @dst, LinePos = LinePos + 1000 WHERE OrderId = @src;
                DELETE dbo.Orders WHERE Id = @src;
                UPDATE dbo.Orders
                   SET Subtotal = s.Total, Total = s.Total, Version = Version + 1, UpdatedAt = @now
                  FROM (SELECT ISNULL(SUM(Amount), 0) AS Total FROM dbo.OrderItems WHERE OrderId = @dst) s
                 WHERE Id = @dst;
                """, new { src, dst, now }, tx);
            resultId = dst.Value;
        }

        var dto = await LoadAsync(conn, tx, resultId);
        await tx.CommitAsync(ct);
        return dto!;
    }

    /// <summary>Hủy hóa đơn đang mở (khách bỏ về...). Vẫn giữ lại để đối soát.</summary>
    public async Task CancelOpenAsync(int tableId, string? reason, CancellationToken ct)
    {
        var settings = (await catalog.GetAsync(ct)).Settings;
        var now = clock.Now;
        await using var conn = await db.OpenAsync(ct);
        var n = await conn.ExecuteAsync("""
            UPDATE dbo.Orders
               SET Status = 'cancelled', CancelledAt = @now, UpdatedAt = @now, CancelReason = @reason,
                   BusinessDate = @bdate, Version = Version + 1
             WHERE TableId = @tableId AND Status = 'open'
            """, new { tableId, now, reason, bdate = Clock.BusinessDate(now, settings.DayCutoffHour) });
        if (n == 0) throw new ApiException(404, "Bàn này chưa có hóa đơn");
    }

    /// <summary>Hủy bill đã thanh toán (in nhầm, khách trả lại). Doanh thu sẽ không tính bill này.</summary>
    public async Task CancelPaidAsync(int id, string? reason, CancellationToken ct)
    {
        var now = clock.Now;
        await using var conn = await db.OpenAsync(ct);
        var n = await conn.ExecuteAsync("""
            UPDATE dbo.Orders
               SET Status = 'cancelled', CancelledAt = @now, UpdatedAt = @now, CancelReason = @reason, Version = Version + 1
             WHERE Id = @id AND Status = 'paid'
            """, new { id, now, reason });
        if (n == 0) throw new ApiException(404, "Không tìm thấy bill đã thanh toán");
    }

    // ------------------------------------------------------------------ nội bộ

    /// <summary>
    /// Ghi danh sách món cho hóa đơn open của bàn (tạo mới nếu chưa có).
    /// BaseVersion: phiên bản hóa đơn mà máy này đang thấy. Nếu máy khác đã sửa trước
    /// (version khác) -> trả 409 để máy này tải lại, tránh ghi đè mất món.
    /// </summary>
    private async Task<int?> UpsertOpenAsync(SqlConnection conn, SqlTransaction tx, int tableId,
        List<OrderLineInput>? items, string? note, int? baseVersion, CancellationToken ct)
    {
        var cat = await catalog.GetAsync(ct);
        var table = cat.Tables.FirstOrDefault(t => t.Id == tableId)
                    ?? throw new ApiException(404, "Không tìm thấy bàn");

        var existing = await conn.QuerySingleOrDefaultAsync<OrderRow>(
            "SELECT Id, Version FROM dbo.Orders WITH (UPDLOCK, HOLDLOCK) WHERE TableId = @tableId AND Status = 'open'",
            new { tableId }, tx);

        if (existing?.Version != baseVersion)
        {
            var current = existing is null ? null : await LoadAsync(conn, tx, existing.Id);
            throw new ApiException(409,
                existing is null
                    ? "Hóa đơn bàn này vừa được thanh toán/hủy ở máy khác"
                    : "Bàn này vừa được cập nhật ở máy khác, đã tải lại dữ liệu mới",
                current);
        }

        // Chuẩn hóa & lấy giá từ server
        var menu = cat.MenuItems.ToDictionary(m => m.Id);
        var lines = new List<object>();
        long subtotal = 0;
        var linePos = 0;
        foreach (var it in items ?? [])
        {
            if (it.Quantity <= 0) continue;
            if (it.Quantity > 999) throw new ApiException(400, "Số lượng quá lớn");
            if (!menu.TryGetValue(it.MenuItemId, out var m))
                throw new ApiException(400, $"Món #{it.MenuItemId} không còn trong thực đơn");
            subtotal += m.Price * it.Quantity;
            var itemNote = string.IsNullOrWhiteSpace(it.Note) ? null : it.Note.Trim()[..Math.Min(200, it.Note.Trim().Length)];
            lines.Add(new { MenuItemId = m.Id, ItemName = m.Name, UnitPrice = m.Price, it.Quantity, Note = itemNote, LinePos = ++linePos });
        }
        if (lines.Count > 200) throw new ApiException(400, "Hóa đơn quá nhiều dòng");

        if (lines.Count == 0)
        {
            if (existing is not null)
                await conn.ExecuteAsync("DELETE dbo.Orders WHERE Id = @Id", new { existing.Id }, tx);
            return null;
        }

        var now = clock.Now;
        var json = JsonSerializer.Serialize(lines);
        note = string.IsNullOrWhiteSpace(note) ? null : note.Trim();
        try
        {
            // 1 batch: tạo/cập nhật hóa đơn + thay toàn bộ dòng món (OPENJSON = insert nhiều dòng 1 lần)
            return await conn.ExecuteScalarAsync<int>("""
                DECLARE @id INT = @existingId;
                IF @id IS NULL
                BEGIN
                    INSERT dbo.Orders (TableId, TableName, Status, Subtotal, Discount, Total, Note, Version, CreatedAt, UpdatedAt)
                    VALUES (@tableId, @tableName, 'open', @subtotal, 0, @subtotal, @note, 1, @now, @now);
                    SET @id = SCOPE_IDENTITY();
                END
                ELSE
                BEGIN
                    UPDATE dbo.Orders SET Subtotal = @subtotal, Total = @subtotal, Note = @note,
                           Version = Version + 1, UpdatedAt = @now
                     WHERE Id = @id;
                    DELETE dbo.OrderItems WHERE OrderId = @id;
                END;

                INSERT dbo.OrderItems (OrderId, MenuItemId, ItemName, UnitPrice, Quantity, Note, LinePos)
                SELECT @id, j.MenuItemId, j.ItemName, j.UnitPrice, j.Quantity, j.Note, j.LinePos
                FROM OPENJSON(@json) WITH (
                    MenuItemId INT, ItemName NVARCHAR(150), UnitPrice BIGINT,
                    Quantity INT, Note NVARCHAR(200), LinePos INT) j;

                SELECT @id;
                """, new
            {
                existingId = existing?.Id,
                tableId,
                tableName = table.Name,
                subtotal,
                note,
                now,
                json,
            }, tx);
        }
        catch (SqlException ex) when (ex.Number is 2601 or 2627)
        {
            // 2 máy cùng mở bàn trống đúng 1 lúc -> index unique chặn lại
            throw new ApiException(409, "Bàn này vừa được mở ở máy khác, vui lòng thử lại");
        }
    }
}
