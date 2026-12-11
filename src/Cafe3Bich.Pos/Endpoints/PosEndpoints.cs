using System.Globalization;
using System.Security.Claims;
using Cafe3Bich.Pos.Data;

namespace Cafe3Bich.Pos.Endpoints;

/// <summary>API cho nhân viên: tải dữ liệu, sơ đồ bàn, gọi món, thanh toán, in lại bill.</summary>
public static class PosEndpoints
{
    public static void MapPos(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").RequireAuthorization("staff");

        // Toàn bộ menu + bàn + cấu hình trong 1 request. Có ETag: không đổi -> 304, không tải lại.
        api.MapGet("/bootstrap", async (HttpContext http, CatalogCache cache, CancellationToken ct) =>
        {
            var c = await cache.GetAsync(ct);
            var etag = $"\"{c.Version}\"";
            http.Response.Headers.ETag = etag;
            http.Response.Headers.CacheControl = "no-cache";
            if (http.Request.Headers.IfNoneMatch == etag) return Results.StatusCode(304);
            return Results.Ok(c);
        });

        // Bàn nào đang có khách (gọi mỗi vài giây ở màn hình sơ đồ bàn)
        api.MapGet("/tables/status", async (OrderService svc, CatalogCache cache, CancellationToken ct) =>
            Results.Ok(new
            {
                catalogVersion = (await cache.GetAsync(ct)).Version,
                tables = await svc.GetOpenStatusAsync(ct),
            }));

        // Hóa đơn đang mở của bàn
        api.MapGet("/tables/{tableId:int}/order", async (int tableId, OrderService svc, CancellationToken ct) =>
            Results.Ok(await svc.GetOpenAsync(tableId, ct)));

        // Lưu món của bàn (app tự gọi sau khi bấm thêm/bớt món)
        api.MapPut("/tables/{tableId:int}/order", async (int tableId, SaveOrderRequest req, OrderService svc, CancellationToken ct) =>
            Results.Ok(await svc.SaveOpenAsync(tableId, req, ct)));

        // Thanh toán + cấp số bill -> trả về dữ liệu để in
        api.MapPost("/tables/{tableId:int}/checkout", async (int tableId, CheckoutRequest req, OrderService svc, CancellationToken ct) =>
            Results.Ok(await svc.CheckoutAsync(tableId, req, ct)));

        // Chuyển / gộp bàn
        api.MapPost("/tables/{tableId:int}/move", async (int tableId, MoveRequest req, OrderService svc, CancellationToken ct) =>
            Results.Ok(await svc.MoveAsync(tableId, req.ToTableId, ct)));

        // Hủy hóa đơn đang mở
        api.MapPost("/tables/{tableId:int}/cancel", async (int tableId, CancelRequest req, OrderService svc, CancellationToken ct) =>
        {
            await svc.CancelOpenAsync(tableId, req.Reason, ct);
            return Results.NoContent();
        });

        // Danh sách bill theo ngày (nhân viên chỉ xem được ngày hôm nay)
        api.MapGet("/bills", async (string? date, ClaimsPrincipal user, OrderService svc, CatalogCache cache, Clock clock, CancellationToken ct) =>
        {
            var today = Clock.BusinessDate(clock.Now, (await cache.GetAsync(ct)).Settings.DayCutoffHour);
            var d = ParseDate(date) ?? today;
            if (!user.IsInRole("admin")) d = today;
            return Results.Ok(new { date = d, bills = await svc.ListBillsAsync(d, ct) });
        });

        // Chi tiết 1 bill (để in lại)
        api.MapGet("/bills/{id:int}", async (int id, OrderService svc, CancellationToken ct) =>
            await svc.GetByIdAsync(id, ct) is { } dto ? Results.Ok(dto) : Results.NotFound());
    }

    public static DateTime? ParseDate(string? s) =>
        DateTime.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}
