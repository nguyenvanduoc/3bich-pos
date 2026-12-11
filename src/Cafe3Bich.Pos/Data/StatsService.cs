using Dapper;

namespace Cafe3Bich.Pos.Data;

public sealed class DayStat
{
    public DateTime Date { get; set; }
    public int Bills { get; set; }
    public long Revenue { get; set; }
    public long Discount { get; set; }
    public long Cash { get; set; }
    public long Transfer { get; set; }
}

public sealed record ItemStat(string Name, int Quantity, long Amount);
public sealed record HourStat(int Hour, int Bills, long Revenue);

public sealed record StatsResult(
    DateTime From,
    DateTime To,
    DayStat Totals,
    IReadOnlyList<DayStat> Days,
    IReadOnlyList<ItemStat> Items,
    IReadOnlyList<HourStat> Hours,
    int CancelledBills);

/// <summary>Thống kê: 1 request trả đủ dữ liệu cho cả màn hình (theo ngày, món bán chạy, theo giờ).</summary>
public sealed class StatsService(Db db)
{
    public async Task<StatsResult> GetAsync(DateTime from, DateTime to, CancellationToken ct)
    {
        from = from.Date; to = to.Date;
        if (to < from) (from, to) = (to, from);
        if ((to - from).TotalDays > 366) throw new ApiException(400, "Chỉ xem tối đa 1 năm mỗi lần");

        await using var conn = await db.OpenAsync(ct);
        await using var multi = await conn.QueryMultipleAsync("""
            SELECT BusinessDate AS Date, COUNT(*) AS Bills,
                   SUM(Total) AS Revenue, SUM(Discount) AS Discount,
                   SUM(CASE WHEN PaymentMethod = 'cash' THEN Total ELSE 0 END) AS Cash,
                   SUM(CASE WHEN PaymentMethod = 'transfer' THEN Total ELSE 0 END) AS Transfer
            FROM dbo.Orders
            WHERE Status = 'paid' AND BusinessDate BETWEEN @from AND @to
            GROUP BY BusinessDate;

            SELECT i.ItemName AS Name, CAST(SUM(i.Quantity) AS INT) AS Quantity, SUM(i.Amount) AS Amount
            FROM dbo.OrderItems i JOIN dbo.Orders o ON o.Id = i.OrderId
            WHERE o.Status = 'paid' AND o.BusinessDate BETWEEN @from AND @to
            GROUP BY i.ItemName
            ORDER BY Quantity DESC, Amount DESC;

            SELECT DATEPART(HOUR, PaidAt) AS Hour, COUNT(*) AS Bills, SUM(Total) AS Revenue
            FROM dbo.Orders
            WHERE Status = 'paid' AND BusinessDate BETWEEN @from AND @to
            GROUP BY DATEPART(HOUR, PaidAt)
            ORDER BY Hour;

            SELECT COUNT(*) FROM dbo.Orders
            WHERE Status = 'cancelled' AND BusinessDate BETWEEN @from AND @to;
            """, new { from, to });

        var byDate = (await multi.ReadAsync<DayStat>()).ToDictionary(d => d.Date.Date);
        var items = (await multi.ReadAsync<ItemStat>()).AsList();
        var hours = (await multi.ReadAsync<HourStat>()).AsList();
        var cancelled = await multi.ReadSingleAsync<int>();

        // Điền đủ các ngày không có doanh thu = 0 để biểu đồ không bị "nhảy cóc"
        var days = new List<DayStat>();
        for (var d = from; d <= to; d = d.AddDays(1))
            days.Add(byDate.GetValueOrDefault(d) ?? new DayStat { Date = d });

        var totals = new DayStat
        {
            Bills = days.Sum(d => d.Bills),
            Revenue = days.Sum(d => d.Revenue),
            Discount = days.Sum(d => d.Discount),
            Cash = days.Sum(d => d.Cash),
            Transfer = days.Sum(d => d.Transfer),
        };
        return new StatsResult(from, to, totals, days, items, hours, cancelled);
    }
}
