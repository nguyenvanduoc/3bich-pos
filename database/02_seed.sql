/* =====================================================================
   3BICH POS - Dữ liệu mẫu (menu 25 món của quán)
   Chỉ chạy khi database CHƯA có nhóm món nào.
   ===================================================================== */
IF NOT EXISTS (SELECT 1 FROM dbo.Categories)
BEGIN
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cà Phê', 1);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Trà', 2);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cacao & Matcha', 3);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Soda & Sữa Chua', 4);
    INSERT INTO dbo.Categories (Name, SortOrder) VALUES (N'Cà Phê Máy', 5);

    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Bạc xỉu', 20000, 1 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Bạc xỉu kem muối', 25000, 2 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Đen', 12000, 3 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Kem Muối', 25000, 4 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Kem Nâu', 25000, 5 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa', 15000, 6 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa Tươi', 20000, 7 FROM dbo.Categories WHERE Name = N'Cà Phê';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Đào', 20000, 1 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Mãng Cầu', 20000, 2 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Nho Việt Quất', 20000, 3 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Tắc', 12000, 4 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Trà Vải', 20000, 5 FROM dbo.Categories WHERE Name = N'Trà';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cacao Kem Muối', 28000, 1 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cacao Sữa Đá', 25000, 2 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha latte', 25000, 3 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha Sữa Đá', 25000, 4 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Matcha Sữa Dừa', 28000, 5 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Milo Sữa Dầm', 18000, 6 FROM dbo.Categories WHERE Name = N'Cacao & Matcha';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Sâm Dứa Sữa', 18000, 1 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Soda Chanh Dây', 20000, 2 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Soda Việt Quất', 20000, 3 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Sữa Chua Việt Quất', 25000, 4 FROM dbo.Categories WHERE Name = N'Soda & Sữa Chua';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Americano', 17000, 1 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Đen (máy)', 15000, 2 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
    INSERT INTO dbo.MenuItems (CategoryId, Name, Price, SortOrder) SELECT Id, N'Cà Phê Sữa (máy)', 17000, 3 FROM dbo.Categories WHERE Name = N'Cà Phê Máy';
END;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.DiningTables)
BEGIN
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 1', N'Trong nhà', 1);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 2', N'Trong nhà', 2);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 3', N'Trong nhà', 3);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 4', N'Trong nhà', 4);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 5', N'Trong nhà', 5);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 6', N'Trong nhà', 6);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 7', N'Sân vườn', 7);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 8', N'Sân vườn', 8);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 9', N'Sân vườn', 9);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Bàn 10', N'Sân vườn', 10);
    INSERT INTO dbo.DiningTables (Name, Area, SortOrder) VALUES (N'Mang về', N'Mang về', 99);
END;
GO
