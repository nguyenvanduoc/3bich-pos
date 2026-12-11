using System.IO.Compression;
using Cafe3Bich.Pos.Data;
using Cafe3Bich.Pos.Endpoints;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.ResponseCompression;

var builder = WebApplication.CreateBuilder(args);
// Cấu hình riêng của máy (chuỗi kết nối thật, mã PIN) - file này KHÔNG đẩy lên GitHub.
// Biến môi trường (cấu hình trên hosting) vẫn được ưu tiên cao nhất.
builder.Configuration
    .AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: false)
    .AddEnvironmentVariables();
var services = builder.Services;

// ---------- Dịch vụ của app ----------
services.Configure<PosOptions>(builder.Configuration.GetSection("Pos"));
services.AddSingleton<Db>();
services.AddSingleton<Clock>();
services.AddSingleton<CatalogCache>();
services.AddSingleton<OrderService>();
services.AddSingleton<StatsService>();
services.AddSingleton<DbInitializer>();

// ---------- Nén response (JSON menu nhỏ đi ~80%, tải nhanh trên 4G) ----------
services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;
    o.Providers.Add<BrotliCompressionProvider>();
    o.Providers.Add<GzipCompressionProvider>();
});
services.Configure<BrotliCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);
services.Configure<GzipCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);

// ---------- Đăng nhập bằng cookie ----------
// Lưu khóa mã hóa cookie ra file để restart app không bị đăng xuất hết các máy
services.AddDataProtection()
    .PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(builder.Environment.ContentRootPath, "App_Data", "keys")))
    .SetApplicationName("3bich-pos");
services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "pos_auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Strict;
        o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        o.ExpireTimeSpan = TimeSpan.FromDays(180);
        o.SlidingExpiration = true;
        // API trả 401/403 thay vì redirect sang trang login
        o.Events.OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; };
        o.Events.OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; };
    });
services.AddAuthorizationBuilder()
    .AddPolicy("staff", p => p.RequireAuthenticatedUser())
    .AddPolicy("admin", p => p.RequireRole("admin"));

// ---------- Chống dò PIN: cả hệ thống tối đa 20 lần nhập PIN / 5 phút ----------
// (đếm chung, không theo IP, vì IP có thể giả qua header X-Forwarded-For)
services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddFixedWindowLimiter("login", l => { l.PermitLimit = 20; l.Window = TimeSpan.FromMinutes(5); });
});

// Đứng sau proxy/IIS/hosting: lấy đúng IP & https của client
services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});

var app = builder.Build();

// Tạo bảng nếu chưa có
await app.Services.GetRequiredService<DbInitializer>().RunAsync();

app.UseForwardedHeaders();
app.UseResponseCompression();

// Lỗi nghiệp vụ -> JSON { message } với status tương ứng
app.Use(async (ctx, next) =>
{
    try { await next(); }
    catch (ApiException ex) when (!ctx.Response.HasStarted)
    {
        ctx.Response.StatusCode = ex.Status;
        await ctx.Response.WriteAsJsonAsync(new { message = ex.Message, data = ex.Payload });
    }
    catch (BadHttpRequestException ex) when (!ctx.Response.HasStarted)
    {
        ctx.Response.StatusCode = 400;
        await ctx.Response.WriteAsJsonAsync(new { message = "Dữ liệu gửi lên không hợp lệ", detail = ex.Message });
    }
});

// File tĩnh: luôn kiểm tra lại với server (ETag) -> cập nhật app là máy nhận ngay,
// còn khi không đổi thì server trả 304 rất nhẹ. Service worker lo phần mở app tức thì.
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache",
});

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/api/health", async (Db db) =>
{
    await using var conn = await db.OpenAsync();
    return Results.Ok(new { ok = true });
});
app.MapAuth();
app.MapPos();
app.MapAdmin();

app.Run();
