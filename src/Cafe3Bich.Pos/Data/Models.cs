namespace Cafe3Bich.Pos.Data;

// ---------- Danh mục (đọc nhiều, ghi ít -> giữ trong RAM bằng CatalogCache) ----------

public sealed class Category
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class MenuItem
{
    public int Id { get; set; }
    public int? CategoryId { get; set; }
    public string Name { get; set; } = "";
    public long Price { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class DiningTable
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string? Area { get; set; }
    public int SortOrder { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class ShopSettings
{
    public string ShopName { get; set; } = "3BICH COFFEE";
    public string Address { get; set; } = "";
    public string Phone { get; set; } = "";
    public string BillTitle { get; set; } = "HÓA ĐƠN THANH TOÁN";
    public string Footer { get; set; } = "";
    public string Wifi { get; set; } = "";
    public int DayCutoffHour { get; set; } = 4;
}

/// <summary>Toàn bộ dữ liệu app cần để vẽ màn hình, trả về trong 1 request.</summary>
public sealed record Catalog(
    long Version,
    ShopSettings Settings,
    IReadOnlyList<Category> Categories,
    IReadOnlyList<MenuItem> MenuItems,
    IReadOnlyList<DiningTable> Tables);

// ---------- Hóa đơn ----------

public sealed class OrderRow
{
    public int Id { get; set; }
    public string? Code { get; set; }
    public int? TableId { get; set; }
    public string TableName { get; set; } = "";
    public string Status { get; set; } = "open";
    public long Subtotal { get; set; }
    public long Discount { get; set; }
    public long Total { get; set; }
    public string? PaymentMethod { get; set; }
    public long? CustomerPaid { get; set; }
    public string? Note { get; set; }
    public int Version { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public DateTime? PaidAt { get; set; }
    public DateTime? CancelledAt { get; set; }
    public string? CancelReason { get; set; }
    public DateTime? BusinessDate { get; set; }
}

public sealed class OrderItemRow
{
    public int Id { get; set; }
    public int OrderId { get; set; }
    public int? MenuItemId { get; set; }
    public string ItemName { get; set; } = "";
    public long UnitPrice { get; set; }
    public int Quantity { get; set; }
    public long Amount { get; set; }
    public string? Note { get; set; }
}

public sealed record OrderDto(OrderRow Order, IReadOnlyList<OrderItemRow> Items);

// ---------- Request bodies ----------

public sealed record OrderLineInput(int MenuItemId, int Quantity, string? Note);

public sealed record SaveOrderRequest(List<OrderLineInput> Items, string? Note, int? BaseVersion);

public sealed record CheckoutRequest(
    List<OrderLineInput> Items,
    string? Note,
    int? BaseVersion,
    long Discount,
    string PaymentMethod,
    long? CustomerPaid);

public sealed record MoveRequest(int ToTableId);
public sealed record CancelRequest(string? Reason);
public sealed record LoginRequest(string Pin);
