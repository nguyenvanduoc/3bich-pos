using Cafe3Bich.Pos.Data;
using Dapper;
using Microsoft.Data.SqlClient;

namespace Cafe3Bich.Pos.Endpoints;

public sealed record CategoryInput(string Name, int SortOrder, bool IsActive);
public sealed record MenuItemInput(int? CategoryId, string Name, long Price, int SortOrder, bool IsActive);
public sealed record TableInput(string Name, string? Area, int SortOrder, bool IsActive);

/// <summary>API cho chủ quán (quyền admin): thống kê, cấu hình cửa hàng, quản lý bàn & thực đơn.</summary>
public static class AdminEndpoints
{
    public static void MapAdmin(this IEndpointRouteBuilder app)
    {
        var admin = app.MapGroup("/api/admin").RequireAuthorization("admin");

        // ---------- Thống kê ----------
        admin.MapGet("/stats", async (string? from, string? to, StatsService stats, CatalogCache cache, Clock clock, CancellationToken ct) =>
        {
            var today = Clock.BusinessDate(clock.Now, (await cache.GetAsync(ct)).Settings.DayCutoffHour);
            var f = PosEndpoints.ParseDate(from) ?? today;
            var t = PosEndpoints.ParseDate(to) ?? f;
            return Results.Ok(await stats.GetAsync(f, t, ct));
        });

        // ---------- Hủy bill đã thanh toán ----------
        admin.MapPost("/bills/{id:int}/cancel", async (int id, CancelRequest req, OrderService svc, CancellationToken ct) =>
        {
            await svc.CancelPaidAsync(id, req.Reason, ct);
            return Results.NoContent();
        });

        // ---------- Cấu hình cửa hàng (in trên đầu/cuối bill) ----------
        admin.MapPut("/settings", async (ShopSettings s, Db db, CatalogCache cache, CancellationToken ct) =>
        {
            var values = new Dictionary<string, string>
            {
                ["ShopName"] = s.ShopName.Trim(),
                ["Address"] = s.Address.Trim(),
                ["Phone"] = s.Phone.Trim(),
                ["BillTitle"] = s.BillTitle.Trim(),
                ["Footer"] = s.Footer.Trim(),
                ["Wifi"] = s.Wifi.Trim(),
                ["DayCutoffHour"] = Math.Clamp(s.DayCutoffHour, 0, 12).ToString(),
            };
            await using var conn = await db.OpenAsync(ct);
            foreach (var (key, value) in values)
                await conn.ExecuteAsync("""
                    UPDATE dbo.Settings SET [Value] = @value WHERE [Key] = @key;
                    IF @@ROWCOUNT = 0 INSERT dbo.Settings ([Key], [Value]) VALUES (@key, @value);
                    """, new { key, value });
            cache.Invalidate();
            return Results.NoContent();
        });

        // ---------- Nhóm món ----------
        admin.MapPost("/categories", (CategoryInput i, Db db, CatalogCache c, CancellationToken ct) =>
            Insert(db, c, ct, "INSERT dbo.Categories (Name, SortOrder, IsActive) OUTPUT INSERTED.Id VALUES (@Name, @SortOrder, @IsActive)",
                Validate(i, i.Name)));
        admin.MapPut("/categories/{id:int}", (int id, CategoryInput i, Db db, CatalogCache c, CancellationToken ct) =>
            Update(db, c, ct, "UPDATE dbo.Categories SET Name = @Name, SortOrder = @SortOrder, IsActive = @IsActive WHERE Id = @Id",
                new { Id = id, Name = Clean(i.Name), i.SortOrder, i.IsActive }));
        admin.MapDelete("/categories/{id:int}", (int id, Db db, CatalogCache c, CancellationToken ct) =>
            Delete(db, c, ct, "DELETE dbo.Categories WHERE Id = @id", id, "Nhóm còn món, hãy xóa/chuyển món trước"));

        // ---------- Món ----------
        admin.MapPost("/menu-items", (MenuItemInput i, Db db, CatalogCache c, CancellationToken ct) =>
            Insert(db, c, ct, """
                INSERT dbo.MenuItems (CategoryId, Name, Price, SortOrder, IsActive) OUTPUT INSERTED.Id
                VALUES (@CategoryId, @Name, @Price, @SortOrder, @IsActive)
                """, ValidateItem(i)));
        admin.MapPut("/menu-items/{id:int}", (int id, MenuItemInput i, Db db, CatalogCache c, CancellationToken ct) =>
        {
            var v = ValidateItem(i);
            return Update(db, c, ct, """
                UPDATE dbo.MenuItems SET CategoryId = @CategoryId, Name = @Name, Price = @Price,
                       SortOrder = @SortOrder, IsActive = @IsActive WHERE Id = @Id
                """, new { Id = id, v.CategoryId, v.Name, v.Price, v.SortOrder, v.IsActive });
        });
        // Bill cũ vẫn giữ tên/giá (snapshot) nên xóa món không ảnh hưởng thống kê
        admin.MapDelete("/menu-items/{id:int}", (int id, Db db, CatalogCache c, CancellationToken ct) =>
            Delete(db, c, ct, "DELETE dbo.MenuItems WHERE Id = @id", id, "Không xóa được món"));

        // ---------- Bàn ----------
        admin.MapPost("/tables", (TableInput i, Db db, CatalogCache c, CancellationToken ct) =>
            Insert(db, c, ct, "INSERT dbo.DiningTables (Name, Area, SortOrder, IsActive) OUTPUT INSERTED.Id VALUES (@Name, @Area, @SortOrder, @IsActive)",
                new { Name = Clean(i.Name), Area = string.IsNullOrWhiteSpace(i.Area) ? null : i.Area.Trim(), i.SortOrder, i.IsActive }));
        admin.MapPut("/tables/{id:int}", (int id, TableInput i, Db db, CatalogCache c, CancellationToken ct) =>
            Update(db, c, ct, "UPDATE dbo.DiningTables SET Name = @Name, Area = @Area, SortOrder = @SortOrder, IsActive = @IsActive WHERE Id = @Id",
                new { Id = id, Name = Clean(i.Name), Area = string.IsNullOrWhiteSpace(i.Area) ? null : i.Area.Trim(), i.SortOrder, i.IsActive }));
        admin.MapDelete("/tables/{id:int}", async (int id, Db db, CatalogCache c, CancellationToken ct) =>
        {
            await using var conn = await db.OpenAsync(ct);
            if (await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM dbo.Orders WHERE TableId = @id AND Status = 'open'", new { id }) > 0)
                throw new ApiException(409, "Bàn đang có khách, không xóa được");
            return await Delete(db, c, ct, "DELETE dbo.DiningTables WHERE Id = @id", id, "Không xóa được bàn");
        });
    }

    // ---------------------------------------------------------------- helpers

    private static string Clean(string? s) =>
        string.IsNullOrWhiteSpace(s) ? throw new ApiException(400, "Tên không được để trống") : s.Trim();

    private static object Validate(CategoryInput i, string name) => new { Name = Clean(name), i.SortOrder, i.IsActive };

    private static MenuItemInput ValidateItem(MenuItemInput i)
    {
        if (i.Price < 0 || i.Price > 100_000_000) throw new ApiException(400, "Giá không hợp lệ");
        return i with { Name = Clean(i.Name) };
    }

    private static async Task<IResult> Insert(Db db, CatalogCache cache, CancellationToken ct, string sql, object args)
    {
        await using var conn = await db.OpenAsync(ct);
        var id = await conn.ExecuteScalarAsync<int>(sql, args);
        cache.Invalidate();
        return Results.Ok(new { id });
    }

    private static async Task<IResult> Update(Db db, CatalogCache cache, CancellationToken ct, string sql, object args)
    {
        await using var conn = await db.OpenAsync(ct);
        var n = await conn.ExecuteAsync(sql, args);
        cache.Invalidate();
        return n == 0 ? Results.NotFound() : Results.NoContent();
    }

    private static async Task<IResult> Delete(Db db, CatalogCache cache, CancellationToken ct, string sql, int id, string fkMessage)
    {
        await using var conn = await db.OpenAsync(ct);
        try
        {
            var n = await conn.ExecuteAsync(sql, new { id });
            cache.Invalidate();
            return n == 0 ? Results.NotFound() : Results.NoContent();
        }
        catch (SqlException ex) when (ex.Number == 547) // vi phạm khóa ngoại
        {
            throw new ApiException(409, fkMessage);
        }
    }
}
