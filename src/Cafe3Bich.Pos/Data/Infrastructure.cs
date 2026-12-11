using System.Reflection;
using System.Text.RegularExpressions;
using Dapper;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Options;

namespace Cafe3Bich.Pos.Data;

/// <summary>Cấu hình đọc từ appsettings.json, mục "Pos".</summary>
public sealed class PosOptions
{
    public string StaffPin { get; set; } = "";
    public string AdminPin { get; set; } = "";
    public double UtcOffsetHours { get; set; } = 7;   // Việt Nam UTC+7, không có giờ mùa hè
    public bool AutoMigrate { get; set; } = true;
    public bool SeedSampleData { get; set; } = true;
}

/// <summary>Mở kết nối SQL Server. ADO.NET tự dùng connection pool nên mở/đóng liên tục vẫn rất nhanh.</summary>
public sealed class Db(IConfiguration cfg)
{
    public string ConnectionString { get; } = cfg.GetConnectionString("Default")
        ?? throw new InvalidOperationException("Thiếu ConnectionStrings:Default trong appsettings.json");

    public async Task<SqlConnection> OpenAsync(CancellationToken ct = default)
    {
        var conn = new SqlConnection(ConnectionString);
        await conn.OpenAsync(ct);
        return conn;
    }
}

/// <summary>
/// Giờ Việt Nam. Server cloud thường chạy giờ UTC nên KHÔNG dùng DateTime.Now / GETDATE().
/// </summary>
public sealed class Clock(IOptions<PosOptions> opt)
{
    public DateTime Now
    {
        get
        {
            var t = DateTime.UtcNow.AddHours(opt.Value.UtcOffsetHours);
            return new DateTime(t.Ticks - t.Ticks % TimeSpan.TicksPerSecond, DateTimeKind.Unspecified); // bỏ phần lẻ giây
        }
    }

    /// <summary>Ngày tính doanh thu: bill trước giờ chốt (vd 4h sáng) tính vào hôm trước.</summary>
    public static DateTime BusinessDate(DateTime local, int cutoffHour) => local.AddHours(-cutoffHour).Date;
}

/// <summary>Chạy 01_schema.sql (+ 02_seed.sql) lúc khởi động để tạo bảng nếu chưa có.</summary>
public sealed class DbInitializer(Db db, IOptions<PosOptions> opt, ILogger<DbInitializer> log)
{
    private static readonly Regex GoSplitter = new(@"^\s*GO\s*;?\s*$", RegexOptions.Multiline | RegexOptions.IgnoreCase);

    public async Task RunAsync()
    {
        if (!opt.Value.AutoMigrate) return;
        await EnsureDatabaseExistsAsync();
        await using var conn = await db.OpenAsync();
        await RunScriptAsync(conn, "sql.01_schema.sql");
        if (opt.Value.SeedSampleData) await RunScriptAsync(conn, "sql.02_seed.sql");
        log.LogInformation("Database sẵn sàng.");
    }

    /// <summary>Nếu database chưa tồn tại (máy dev), tạo nó. Trên hosting thường DB đã được tạo sẵn.</summary>
    private async Task EnsureDatabaseExistsAsync()
    {
        var b = new SqlConnectionStringBuilder(db.ConnectionString);
        var name = b.InitialCatalog;
        if (string.IsNullOrEmpty(name)) return;
        b.InitialCatalog = "master";
        try
        {
            await using var conn = new SqlConnection(b.ConnectionString);
            await conn.OpenAsync();
            await conn.ExecuteAsync($"IF DB_ID(@name) IS NULL CREATE DATABASE [{name.Replace("]", "]]")}]", new { name });
        }
        catch (SqlException ex)
        {
            // Không có quyền vào master (shared hosting / Azure SQL) -> bỏ qua, DB đã có sẵn.
            log.LogDebug(ex, "Bỏ qua bước tạo database");
        }
    }

    private static async Task RunScriptAsync(SqlConnection conn, string resource)
    {
        await using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException($"Không tìm thấy {resource}");
        using var reader = new StreamReader(stream);
        var sql = await reader.ReadToEndAsync();
        foreach (var batch in GoSplitter.Split(sql))
            if (!string.IsNullOrWhiteSpace(batch)) await conn.ExecuteAsync(batch);
    }
}
