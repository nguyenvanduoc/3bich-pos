using Dapper;

namespace Cafe3Bich.Pos.Data;

/// <summary>
/// Giữ menu, bàn, cấu hình trong RAM. Mỗi lần điện thoại mở app chỉ đọc RAM (không chạm DB),
/// và khi admin sửa menu thì gọi Invalidate() để lần sau đọc lại.
/// Version tăng mỗi lần đổi -> client dùng ETag để không tải lại khi không có gì mới.
/// </summary>
public sealed class CatalogCache(Db db)
{
    private readonly SemaphoreSlim _lock = new(1, 1);
    private volatile Catalog? _current;

    public async Task<Catalog> GetAsync(CancellationToken ct = default)
    {
        var c = _current;
        if (c is not null) return c;

        await _lock.WaitAsync(ct);
        try
        {
            return _current ??= await LoadAsync(ct);
        }
        finally { _lock.Release(); }
    }

    public void Invalidate() => _current = null;

    private async Task<Catalog> LoadAsync(CancellationToken ct)
    {
        await using var conn = await db.OpenAsync(ct);
        // 1 round-trip lấy 4 bảng
        await using var multi = await conn.QueryMultipleAsync("""
            SELECT [Key], [Value] FROM dbo.Settings;
            SELECT Id, Name, SortOrder, IsActive FROM dbo.Categories ORDER BY SortOrder, Name;
            SELECT Id, CategoryId, Name, Price, SortOrder, IsActive FROM dbo.MenuItems ORDER BY SortOrder, Name;
            SELECT Id, Name, Area, SortOrder, IsActive FROM dbo.DiningTables ORDER BY SortOrder, Id;
            """);
        var kv = (await multi.ReadAsync<(string Key, string? Value)>()).ToDictionary(x => x.Key, x => x.Value ?? "");
        var settings = new ShopSettings
        {
            ShopName = kv.GetValueOrDefault("ShopName", "3BICH COFFEE"),
            Address = kv.GetValueOrDefault("Address", ""),
            Phone = kv.GetValueOrDefault("Phone", ""),
            BillTitle = kv.GetValueOrDefault("BillTitle", "HÓA ĐƠN THANH TOÁN"),
            Footer = kv.GetValueOrDefault("Footer", ""),
            Wifi = kv.GetValueOrDefault("Wifi", ""),
            DayCutoffHour = int.TryParse(kv.GetValueOrDefault("DayCutoffHour"), out var h) ? Math.Clamp(h, 0, 12) : 4,
        };
        var categories = (await multi.ReadAsync<Category>()).ToList();
        var items = (await multi.ReadAsync<MenuItem>()).ToList();
        var tables = (await multi.ReadAsync<DiningTable>()).ToList();
        return new Catalog(DateTime.UtcNow.Ticks, settings, categories, items, tables);
    }
}
