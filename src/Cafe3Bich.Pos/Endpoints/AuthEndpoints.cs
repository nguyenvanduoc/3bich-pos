using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Cafe3Bich.Pos.Data;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Extensions.Options;

namespace Cafe3Bich.Pos.Endpoints;

/// <summary>
/// Đăng nhập bằng mã PIN. 2 quyền:
///  - staff: chọn bàn, gọi món, in bill
///  - admin: thêm quyền xem thống kê, sửa menu/bàn/cấu hình, hủy bill đã thanh toán
/// Cookie sống 180 ngày -> điện thoại/iPad đăng nhập 1 lần là dùng luôn.
/// </summary>
public static class AuthEndpoints
{
    public static void MapAuth(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/auth");

        g.MapPost("/login", async (LoginRequest req, HttpContext http, IOptions<PosOptions> opt) =>
        {
            var o = opt.Value;
            string? role = null;
            if (PinEquals(req.Pin, o.AdminPin)) role = "admin";
            else if (PinEquals(req.Pin, o.StaffPin)) role = "staff";
            if (role is null) return Results.Json(new { message = "Sai mã PIN" }, statusCode: 401);

            var identity = new ClaimsIdentity(
                [new Claim(ClaimTypes.Name, role), new Claim(ClaimTypes.Role, role)],
                CookieAuthenticationDefaults.AuthenticationScheme);
            await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(identity),
                new AuthenticationProperties { IsPersistent = true });
            return Results.Ok(new { role });
        }).RequireRateLimiting("login");

        g.MapPost("/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return Results.NoContent();
        });

        g.MapGet("/me", (ClaimsPrincipal user, IOptions<PosOptions> opt) =>
        {
            if (user.Identity?.IsAuthenticated != true) return Results.Json(new { role = (string?)null });
            var role = user.IsInRole("admin") ? "admin" : "staff";
            // Cảnh báo admin nếu vẫn dùng PIN mặc định
            var weakPin = role == "admin" && (opt.Value.AdminPin == "9999" || opt.Value.StaffPin == "1111");
            return Results.Json(new { role, weakPin });
        });
    }

    /// <summary>So sánh thời gian cố định để không lộ PIN qua thời gian phản hồi.</summary>
    private static bool PinEquals(string? input, string expected) =>
        !string.IsNullOrEmpty(expected) && input is not null &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(input), Encoding.UTF8.GetBytes(expected));
}
