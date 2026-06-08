const express = require("express");
const mysql = require("mysql");
const mysql2 = require("mysql2");
const cors = require("cors");
const http = require("http");
const socketIo = require("socket.io");
const multer = require("multer");
const path = require("path");




const app = express();
app.use(cors());
app.use(express.json());

const DEFAULT_RESTAURANT = "Sai Restaurant";
const FRONTEND_DIST_DIR = path.join(__dirname, "..", "frontend", "dist");

function resolveRestaurantName(restaurantName) {
    return restaurantName || DEFAULT_RESTAURANT;
}

// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, path.join(__dirname, "public/uploads"));
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});
const upload = multer({ storage: storage });

// Serve built React frontend
app.use(express.static(FRONTEND_DIST_DIR));
app.use(express.static(path.join(__dirname, "public/frontend")));
app.use("/uploads", express.static(path.join(__dirname, "public/uploads")));

// Default route
app.get("/", (req, res) => {
    res.sendFile(path.join(FRONTEND_DIST_DIR, "index.html"));
});

// Create HTTP server
const server = http.createServer(app);

// Socket.io setup
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

// ================= DATABASE CONNECTION =================

// Using mysql2 for better compatibility
const db = mysql2.createConnection({
    host: "localhost",
    user: "root",
    password: "",
    database: "restaurant"
});

db.connect((err) => {
    if (err) {
        console.log("DB Error:", err);
    } else {
        console.log("MySQL Connected");
        // Create necessary tables if not exists
        createTables();
    }
});

// Store active chefs and waiters
const activeChefs = new Map(); // socketId -> chefData
const activeWaiters = new Map(); // socketId -> waiterData

// Create tables for restaurant system
function createTables() {
    // Create orders table
    const ordersTable = `
        CREATE TABLE IF NOT EXISTS orders (
            id INT AUTO_INCREMENT PRIMARY KEY,
            restaurantName VARCHAR(100),
            tableNo VARCHAR(10),
            customerName VARCHAR(100),
            customerPhone VARCHAR(20),
            specialInstructions TEXT,
            subtotal DECIMAL(10,2),
            tax DECIMAL(10,2),
            total DECIMAL(10,2),
            status ENUM('pending', 'accepted', 'prepared', 'served', 'completed') DEFAULT 'pending',
            orderDate DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    const orderItemsTable = `
        CREATE TABLE IF NOT EXISTS order_items (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT,
            item_id INT,
            name VARCHAR(100),
            price DECIMAL(10,2),
            quantity INT,
            type VARCHAR(20),
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        )
    `;
    
    const staffUsersTable = `
        CREATE TABLE IF NOT EXISTS staff_users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            login_id VARCHAR(100) UNIQUE NOT NULL,
            password VARCHAR(255) NOT NULL,
            role ENUM('admin', 'chef', 'waiter') NOT NULL,
            restaurantName VARCHAR(100) DEFAULT '${DEFAULT_RESTAURANT}',
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    // Menu items table
    const menuItemsTable = `
        CREATE TABLE IF NOT EXISTS menu_items (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            price DECIMAL(10,2) NOT NULL,
            image VARCHAR(255),
            category VARCHAR(50),
            type ENUM('veg', 'nonveg') DEFAULT 'veg',
            rating DECIMAL(3,2) DEFAULT 4.5,
            prep_time INT DEFAULT 15,
            description TEXT,
            is_available BOOLEAN DEFAULT TRUE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    // Restaurant authentication table
    const restroNameTable = `
        CREATE TABLE IF NOT EXISTS restroName (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(100) UNIQUE NOT NULL,
            password VARCHAR(255) NOT NULL,
            phone VARCHAR(20),
            address TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    // Products table (restaurant specific)
    const productsTable = `
        CREATE TABLE IF NOT EXISTS products (
            id INT AUTO_INCREMENT PRIMARY KEY,
            restaurant_id INT,
            name VARCHAR(100) NOT NULL,
            description TEXT,
            price DECIMAL(10,2) NOT NULL,
            preparing_time INT DEFAULT 0,
            image VARCHAR(255),
            category VARCHAR(50),
            type ENUM('veg', 'nonveg') DEFAULT 'veg',
            rating DECIMAL(3,2) DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (restaurant_id) REFERENCES restroName(id) ON DELETE CASCADE
        )
    `;
    
    // Chefs table
    const chefsTable = `
        CREATE TABLE IF NOT EXISTS chefs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100),
            restaurantName VARCHAR(100),
            login_id VARCHAR(100),
            password VARCHAR(255),
            socketId VARCHAR(100),
            isActive BOOLEAN DEFAULT TRUE,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    // Order acceptances table (from server2.js)
    const orderAcceptancesTable = `
        CREATE TABLE IF NOT EXISTS order_acceptances (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT,
            chef_name VARCHAR(100),
            restaurant_name VARCHAR(100),
            accepted_at DATETIME,
            is_active BOOLEAN DEFAULT TRUE,
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        )
    `;
    
    // Prepared orders table
    const preparedOrdersTable = `
        CREATE TABLE IF NOT EXISTS prepared_orders (
            id INT AUTO_INCREMENT PRIMARY KEY,
            order_id INT,
            chef_id INT,
            chef_name VARCHAR(100),
            tableNo VARCHAR(10),
            restaurantName VARCHAR(100),
            preparedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
            isServed BOOLEAN DEFAULT FALSE,
            FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
        )
    `;
    
    db.query(ordersTable, (err) => {
        if (err) console.log("Error creating orders table:", err);
    });
    db.query(orderItemsTable, (err) => {
        if (err) console.log("Error creating order_items table:", err);
    });
    db.query(staffUsersTable, (err) => {
        if (err) console.log("Error creating staff_users table:", err);
        else seedDefaultStaffUsers();
    });
    db.query(menuItemsTable, (err) => {
        if (err) console.log("Error creating menu_items table:", err);
    });
    db.query(restroNameTable, (err) => {
        if (err) console.log("Error creating restroName table:", err);
    });
    db.query(productsTable, (err) => {
        if (err) console.log("Error creating products table:", err);
    });
    db.query(chefsTable, (err) => {
        if (err) console.log("Error creating chefs table:", err);
    });
    db.query(orderAcceptancesTable, (err) => {
        if (err) console.log("Error creating order_acceptances table:", err);
    });
    db.query(preparedOrdersTable, (err) => {
        if (err) console.log("Error creating prepared_orders table:", err);
    });
}

function seedDefaultStaffUsers() {
    const defaults = [
        ["Admin", "admin", "admin123", "admin", DEFAULT_RESTAURANT],
        ["Chef", "chef", "chef123", "chef", DEFAULT_RESTAURANT],
        ["Waiter", "waiter", "waiter123", "waiter", DEFAULT_RESTAURANT]
    ];

    const query = `
        INSERT IGNORE INTO staff_users (name, login_id, password, role, restaurantName)
        VALUES ?
    `;

    db.query(query, [defaults], (err) => {
        if (err) console.log("Error seeding staff users:", err);
    });
}

// ================= MENU ITEMS API (CRUD Operations) =================

app.get("/api/config", (req, res) => {
    res.json({ restaurantName: DEFAULT_RESTAURANT });
});

// Get all menu items
app.get("/api/menu-items", (req, res) => {
    const showAll = req.query.all === 'true';
    let query;
    
    if (showAll) {
        query = "SELECT * FROM menu_items ORDER BY category, name";
    } else {
        query = "SELECT * FROM menu_items WHERE is_available = TRUE ORDER BY category, name";
    }
    
    db.query(query, (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(result);
    });
});

// Get single menu item
app.get("/api/menu-items/:id", (req, res) => {
    const query = "SELECT * FROM menu_items WHERE id = ?";
    db.query(query, [req.params.id], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        if (result.length === 0) return res.status(404).json({ error: "Item not found" });
        res.json(result[0]);
    });
});

// Add new menu item
app.post("/api/menu-items", upload.single("image"), (req, res) => {
    const { name, price, category, type, rating, prep_time, description } = req.body;
    let image = req.body.image || "";
    
    if (req.file) {
        image = `/uploads/${req.file.filename}`;
    }
    
    const query = `
        INSERT INTO menu_items (name, price, image, category, type, rating, prep_time, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    db.query(query, [
        name, price, image, category, type, 
        rating || 4.5, prep_time || 15, description || ""
    ], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ 
            success: true, 
            id: result.insertId, 
            message: "Menu item added successfully" 
        });
    });
});

// Update menu item
app.put("/api/menu-items/:id", upload.single("image"), (req, res) => {
    const { name, price, category, type, rating, prep_time, description, is_available } = req.body;
    let image = req.body.image || "";
    
    if (req.file) {
        image = `/uploads/${req.file.filename}`;
    }
    
    let query = `UPDATE menu_items SET 
        name = ?, 
        price = ?, 
        category = ?, 
        type = ?, 
        rating = ?, 
        prep_time = ?, 
        description = ?`;
    
    let params = [name, price, category, type, rating, prep_time, description];
    
    if (image) {
        query += `, image = ?`;
        params.push(image);
    }
    
    let availableStatus = true;
    if (is_available !== undefined && is_available !== null && is_available !== '') {
        availableStatus = is_available === true || is_available === 'true' || is_available === 1;
    }
    
    query += `, is_available = ?`;
    params.push(availableStatus);
    
    query += `, updated_at = CURRENT_TIMESTAMP WHERE id = ?`;
    params.push(req.params.id);
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error("Update Error:", err);
            return res.status(500).json({ error: err.message });
        }
        if (result.affectedRows === 0) {
            return res.status(404).json({ error: "Item not found" });
        }
        res.json({ 
            success: true, 
            message: "Menu item updated successfully",
            is_available: availableStatus 
        });
    });
});

// Delete menu item
app.delete("/api/menu-items/:id", (req, res) => {
    const query = "UPDATE menu_items SET is_available = FALSE WHERE id = ?";
    db.query(query, [req.params.id], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        if (result.affectedRows === 0) return res.status(404).json({ error: "Item not found" });
        res.json({ success: true, message: "Menu item deleted successfully" });
    });
});

// ================= ORDER API =================

// Create Order
app.post("/api/order", (req, res) => {
    const order = req.body;
    const restaurantName = resolveRestaurantName(order.restaurantName);

    const orderQuery = `
        INSERT INTO orders
        (restaurantName, tableNo, customerName, customerPhone, specialInstructions, subtotal, tax, total, orderDate, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'pending')
    `;

    db.query(orderQuery, [
        restaurantName,
        order.tableNo,
        order.customerName,
        order.customerPhone,
        order.specialInstructions,
        order.subtotal,
        order.tax,
        order.total
    ], (err, result) => {
        if (err) {
            console.log(err);
            return res.status(500).send("Order Failed");
        }

        const orderId = result.insertId;

        const itemQuery = `
            INSERT INTO order_items (order_id, item_id, name, price, quantity, type)
            VALUES ?
        `;

        const items = order.items.map(item => [
            orderId,
            item.id,
            item.name,
            item.price,
            item.quantity,
            item.type
        ]);

        db.query(itemQuery, [items], (err) => {
            if (err) {
                console.log(err);
                return res.status(500).send("Items Failed");
            }

            // Notify all chefs about new order
            for (let [socketId, chef] of activeChefs) {
                io.to(socketId).emit('new-order', { orderId });
                console.log(`Notified chef ${chef.name} about new order ${orderId}`);
            }

            res.json({ 
                message: "Order Saved Successfully", 
                orderId: orderId,
                restaurantName: restaurantName 
            });
        });
    });
});

// Get all orders (for admin)
app.get("/api/orders", (req, res) => {
    const query = `
        SELECT o.*, 
               GROUP_CONCAT(CONCAT(oi.name, ' (x', oi.quantity, ')') SEPARATOR ', ') as items
        FROM orders o
        LEFT JOIN order_items oi ON o.id = oi.order_id
        GROUP BY o.id
        ORDER BY o.orderDate DESC
    `;
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

// Get orders by restaurant
app.get("/api/orders/restaurant/:restaurantName", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT o.*, 
               GROUP_CONCAT(CONCAT(oi.name, ' (x', oi.quantity, ')') SEPARATOR ', ') as items
        FROM orders o
        LEFT JOIN order_items oi ON o.id = oi.order_id
        WHERE o.restaurantName = ?
        GROUP BY o.id
        ORDER BY o.orderDate DESC
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

// Get pending orders (not accepted by anyone)
app.get('/api/pending-orders', (req, res) => {
    const query = `
        SELECT o.*, oi.name as item_name, oi.quantity, oi.price 
        FROM orders o 
        LEFT JOIN order_items oi ON o.id = oi.order_id 
        WHERE o.status = 'pending' 
        AND NOT EXISTS (
            SELECT 1 FROM order_acceptances oa 
            WHERE oa.order_id = o.id AND oa.is_active = 1
        )
        ORDER BY o.orderDate DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        
        const orders = {};
        results.forEach(row => {
            if (!orders[row.id]) {
                orders[row.id] = {
                    id: row.id,
                    tableNo: row.tableNo,
                    customerName: row.customerName,
                    customerPhone: row.customerPhone,
                    specialInstructions: row.specialInstructions,
                    subtotal: row.subtotal,
                    tax: row.tax,
                    total: row.total,
                    orderDate: row.orderDate,
                    status: row.status,
                    items: []
                };
            }
            if (row.item_name) {
                orders[row.id].items.push({
                    name: row.item_name,
                    quantity: row.quantity,
                    price: row.price
                });
            }
        });
        
        res.json(Object.values(orders));
    });
});

// Get accepted orders for specific chef
app.get('/api/accepted-orders/:chefName', (req, res) => {
    const query = `
        SELECT o.*, oa.chef_name, oa.accepted_at 
        FROM orders o 
        JOIN order_acceptances oa ON o.id = oa.order_id 
        WHERE oa.chef_name = ? AND oa.is_active = 1 AND o.status = 'accepted'
    `;
    
    db.query(query, [req.params.chefName], (err, results) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(results);
    });
});

// Get prepared orders for waiters
app.get('/api/prepared-orders', (req, res) => {
    const query = `
        SELECT po.*, o.customerName, o.specialInstructions, o.tableNo
        FROM prepared_orders po 
        JOIN orders o ON po.order_id = o.id 
        WHERE po.isServed = 0 
        ORDER BY po.preparedAt DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            res.status(500).json({ error: err.message });
            return;
        }
        res.json(results);
    });
});

// ================= ADMIN APIs =================

// Total Sales
app.get("/api/admin/total-sales", (req, res) => {
    const query = "SELECT SUM(total) AS totalSales FROM orders";
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0]);
    });
});

// Date Wise Sales
app.get("/api/admin/date-sales", (req, res) => {
    const query = `
        SELECT DATE(orderDate) as date, SUM(total) as total 
        FROM orders 
        GROUP BY DATE(orderDate)
        ORDER BY DATE(orderDate)
    `;
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

// Top Customer
app.get("/api/admin/top-customer", (req, res) => {
    const query = `
        SELECT customerName, SUM(total) as totalSpent
        FROM orders
        GROUP BY customerName
        ORDER BY totalSpent DESC
        LIMIT 1
    `;
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0]);
    });
});

// Top Product
app.get("/api/admin/top-product", (req, res) => {
    const query = `
        SELECT name, SUM(quantity) as totalQty
        FROM order_items
        GROUP BY name
        ORDER BY totalQty DESC
        LIMIT 1
    `;
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0]);
    });
});

// Today Sales
app.get("/api/admin/today-sales", (req, res) => {
    const query = `
        SELECT SUM(total) as todaySales 
        FROM orders 
        WHERE DATE(orderDate) = CURDATE()
    `;
    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0]);
    });
});

// Top Customers Filter
app.get("/api/admin/top-customers", (req, res) => {
    const filter = req.query.filter;
    let condition = "";

    if (filter === "today") {
        condition = "WHERE DATE(orderDate) = CURDATE()";
    } 
    else if (filter === "month") {
        condition = "WHERE MONTH(orderDate) = MONTH(CURDATE()) AND YEAR(orderDate) = YEAR(CURDATE())";
    } 
    else if (filter === "year") {
        condition = "WHERE YEAR(orderDate) = YEAR(CURDATE())";
    }

    const query = `
        SELECT customerName, customerPhone, SUM(total) as totalSpent
        FROM orders
        ${condition}
        GROUP BY customerName, customerPhone
        ORDER BY totalSpent DESC
        LIMIT 10
    `;

    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

// ================= DYNAMIC RESTAURANT DASHBOARD APIs =================

app.get("/api/restaurants", (req, res) => {
    res.json([DEFAULT_RESTAURANT]);
});

app.get("/api/restaurants-list", (req, res) => {
    res.json([DEFAULT_RESTAURANT]);
});

app.get("/api/dashboard/:restaurantName/total-sales", (req, res) => {
    const { restaurantName } = req.params;
    const query = "SELECT SUM(total) AS totalSales FROM orders WHERE restaurantName = ?";
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json({ totalSales: result[0].totalSales || 0 });
    });
});

app.get("/api/dashboard/:restaurantName/today-sales", (req, res) => {
    const { restaurantName } = req.params;
    const query = "SELECT SUM(total) AS todaySales FROM orders WHERE restaurantName = ? AND DATE(orderDate) = CURDATE()";
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json({ todaySales: result[0].todaySales || 0 });
    });
});

app.get("/api/dashboard/:restaurantName/total-orders", (req, res) => {
    const { restaurantName } = req.params;
    const query = "SELECT COUNT(*) AS totalOrders FROM orders WHERE restaurantName = ?";
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json({ totalOrders: result[0].totalOrders || 0 });
    });
});

app.get("/api/dashboard/:restaurantName/avg-order", (req, res) => {
    const { restaurantName } = req.params;
    const query = "SELECT AVG(total) AS avgOrder FROM orders WHERE restaurantName = ?";
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json({ avgOrder: result[0].avgOrder || 0 });
    });
});

app.get("/api/dashboard/:restaurantName/date-sales", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT DATE(orderDate) as date, SUM(total) as total 
        FROM orders 
        WHERE restaurantName = ?
        GROUP BY DATE(orderDate)
        ORDER BY DATE(orderDate)
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.get("/api/dashboard/:restaurantName/top-customer", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT customerName, SUM(total) as totalSpent
        FROM orders
        WHERE restaurantName = ?
        GROUP BY customerName
        ORDER BY totalSpent DESC
        LIMIT 1
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0] || { customerName: "No data", totalSpent: 0 });
    });
});

app.get("/api/dashboard/:restaurantName/top-product", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT oi.name, SUM(oi.quantity) as totalQty
        FROM order_items oi
        JOIN orders o ON oi.order_id = o.id
        WHERE o.restaurantName = ?
        GROUP BY oi.name
        ORDER BY totalQty DESC
        LIMIT 1
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result[0] || { name: "No sales", totalQty: 0 });
    });
});

app.get("/api/dashboard/:restaurantName/top-customers", (req, res) => {
    const { restaurantName } = req.params;
    const filter = req.query.filter || "year";
    
    let dateCondition = "";
    if (filter === "today") dateCondition = "AND DATE(orderDate) = CURDATE()";
    else if (filter === "month") dateCondition = "AND MONTH(orderDate) = MONTH(CURDATE()) AND YEAR(orderDate) = YEAR(CURDATE())";
    else if (filter === "year") dateCondition = "AND YEAR(orderDate) = YEAR(CURDATE())";
    
    const query = `
        SELECT customerName, customerPhone, SUM(total) as totalSpent
        FROM orders
        WHERE restaurantName = ? ${dateCondition}
        GROUP BY customerName, customerPhone
        ORDER BY totalSpent DESC
        LIMIT 10
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.get("/api/dashboard/:restaurantName/product-ranking", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT oi.name, SUM(oi.quantity) as totalQty, SUM(oi.price * oi.quantity) as totalRevenue
        FROM order_items oi
        JOIN orders o ON oi.order_id = o.id
        WHERE o.restaurantName = ?
        GROUP BY oi.name
        ORDER BY totalRevenue DESC
        LIMIT 10
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.get("/api/dashboard/:restaurantName/monthly-sales", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT 
            DATE_FORMAT(orderDate, '%Y-%m') as month,
            SUM(total) as total,
            COUNT(*) as orderCount
        FROM orders
        WHERE restaurantName = ?
        GROUP BY DATE_FORMAT(orderDate, '%Y-%m')
        ORDER BY month DESC
        LIMIT 12
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.get("/api/dashboard/:restaurantName/category-sales", (req, res) => {
    const { restaurantName } = req.params;
    const query = `
        SELECT oi.type, SUM(oi.quantity) as totalQty, SUM(oi.price * oi.quantity) as totalRevenue
        FROM order_items oi
        JOIN orders o ON oi.order_id = o.id
        WHERE o.restaurantName = ?
        GROUP BY oi.type
        ORDER BY totalRevenue DESC
    `;
    db.query(query, [restaurantName], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

// ================= STAFF LOGIN API =================

app.post("/api/staff/login", (req, res) => {
    const { role, loginId, password } = req.body;
    const normalizedRole = String(role || "").toLowerCase();

    if (!["admin", "chef", "waiter"].includes(normalizedRole)) {
        return res.status(400).json({ error: "Invalid role" });
    }

    const query = `
        SELECT id, name, login_id AS loginId, role, restaurantName
        FROM staff_users
        WHERE role = ? AND login_id = ? AND password = ?
        LIMIT 1
    `;

    db.query(query, [normalizedRole, loginId, password], (err, result) => {
        if (err) return res.status(500).json(err);
        if (!result.length) return res.status(401).json({ error: "Invalid login id or password" });
        res.json({ message: "Login successful", user: result[0] });
    });
});

app.get("/api/staff", (req, res) => {
    const query = `
        SELECT id, name, login_id AS loginId, role, restaurantName, createdAt
        FROM staff_users
        ORDER BY role, name
    `;

    db.query(query, (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.post("/api/staff", (req, res) => {
    const { name, loginId, password, role } = req.body;
    const normalizedRole = String(role || "").toLowerCase();

    if (!name || !loginId || !password || !["chef", "waiter", "admin"].includes(normalizedRole)) {
        return res.status(400).json({ error: "Name, login id, password and valid role are required" });
    }

    const query = `
        INSERT INTO staff_users (name, login_id, password, role, restaurantName)
        VALUES (?, ?, ?, ?, ?)
    `;

    db.query(query, [name, loginId, password, normalizedRole, DEFAULT_RESTAURANT], (err, result) => {
        if (err) return res.status(500).json({ error: "Login id already exists or DB error" });
        res.json({ id: result.insertId, name, loginId, role: normalizedRole, restaurantName: DEFAULT_RESTAURANT });
    });
});

app.delete("/api/staff/:id", (req, res) => {
    db.query("DELETE FROM staff_users WHERE id = ?", [req.params.id], (err) => {
        if (err) return res.status(500).json(err);
        res.json({ success: true });
    });
});

// Chef register API
app.post("/api/chef/register", (req, res) => {
    const { name, restaurantName } = req.body;
    const resolvedRestaurantName = resolveRestaurantName(restaurantName);
    
    const query = "INSERT INTO chefs (name, restaurantName, isActive) VALUES (?, ?, TRUE)";
    db.query(query, [name, resolvedRestaurantName], (err, result) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json({ 
            chefId: result.insertId, 
            chefName: name, 
            restaurantName: resolvedRestaurantName,
            message: "Chef registered successfully" 
        });
    });
});

// ================= RESTAURANT AUTH & PRODUCT MANAGEMENT =================

app.post("/api/restaurant/signup", (req, res) => {
    const { name, email, password, phone, address } = req.body;
    const query = "INSERT INTO restroName (name, email, password, phone, address) VALUES (?, ?, ?, ?, ?)";
    db.query(query, [name, email, password, phone, address], (err, result) => {
        if (err) return res.status(500).json({ error: "Email already exists or DB error" });
        res.json({ message: "Restaurant registered successfully!", id: result.insertId });
    });
});

app.post("/api/restaurant/login", (req, res) => {
    const { email, password } = req.body;
    const query = "SELECT * FROM restroName WHERE email = ? AND password = ?";
    db.query(query, [email, password], (err, result) => {
        if (err) return res.status(500).json(err);
        if (result.length > 0) {
            res.json({ message: "Login successful", restaurant: result[0] });
        } else {
            res.status(401).json({ error: "Invalid credentials" });
        }
    });
});

app.post("/api/products/add", (req, res) => {
    const { 
        restaurant_id, name, description, price, 
        preparing_time, image, category, type, rating 
    } = req.body;

    const query = `INSERT INTO products 
        (restaurant_id, name, description, price, preparing_time, image, category, type, rating) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    const values = [
        restaurant_id || null, 
        name || "Unnamed Product", 
        description || "", 
        parseFloat(price) || 0, 
        parseInt(preparing_time) || 0, 
        image || "", 
        category || "General", 
        type === 'nonveg' ? 'nonveg' : 'veg',
        parseFloat(rating) || 0
    ];

    db.query(query, values, (err, result) => {
        if (err) {
            console.error("SQL ERROR:", err.sqlMessage);
            return res.status(500).json({ 
                success: false, 
                error: err.sqlMessage 
            });
        }
        res.json({ success: true, message: "Product added!", id: result.insertId });
    });
});

app.get("/api/products/:resId", (req, res) => {
    db.query("SELECT * FROM products WHERE restaurant_id = ?", [req.params.resId], (err, result) => {
        if (err) return res.status(500).json(err);
        res.json(result);
    });
});

app.delete("/api/products/:id", (req, res) => {
    db.query("DELETE FROM products WHERE id = ?", [req.params.id], (err) => {
        if (err) return res.status(500).json(err);
        res.json({ success: true, message: "Deleted" });
    });
});

// ================= SOCKET.IO EVENTS =================

// Helper function to send pending orders to a specific chef
async function sendPendingOrdersToChef(socket) {
    const query = `
        SELECT o.*, oi.name as item_name, oi.quantity, oi.price 
        FROM orders o 
        LEFT JOIN order_items oi ON o.id = oi.order_id 
        WHERE o.status = 'pending' 
        AND NOT EXISTS (
            SELECT 1 FROM order_acceptances oa 
            WHERE oa.order_id = o.id AND oa.is_active = 1
        )
        ORDER BY o.orderDate DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching pending orders:', err);
            return;
        }
        
        const orders = {};
        results.forEach(row => {
            if (!orders[row.id]) {
                orders[row.id] = {
                    id: row.id,
                    tableNo: row.tableNo,
                    customerName: row.customerName,
                    customerPhone: row.customerPhone,
                    specialInstructions: row.specialInstructions,
                    subtotal: row.subtotal,
                    tax: row.tax,
                    total: row.total,
                    orderDate: row.orderDate,
                    status: row.status,
                    items: []
                };
            }
            if (row.item_name) {
                orders[row.id].items.push({
                    name: row.item_name,
                    quantity: row.quantity,
                    price: row.price
                });
            }
        });
        
        socket.emit('pending-orders', Object.values(orders));
    });
}

// Helper function to send prepared orders to a specific waiter
async function sendPreparedOrdersToWaiter(socket) {
    const query = `
        SELECT po.*, o.customerName, o.specialInstructions, o.tableNo, o.restaurantName
        FROM prepared_orders po 
        JOIN orders o ON po.order_id = o.id 
        WHERE po.isServed = 0 
        ORDER BY po.preparedAt DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching prepared orders:', err);
            return;
        }
        socket.emit('prepared-orders', results);
    });
}

io.on("connection", (socket) => {
    console.log("Client Connected:", socket.id);

    // Chef login
    socket.on("chef-login", (chefData) => {
        activeChefs.set(socket.id, {
            socketId: socket.id,
            name: chefData.name,
            restaurantName: chefData.restaurantName
        });
        
        const query = `INSERT INTO chefs (name, restaurantName, socketId, isActive, createdAt) 
                       VALUES (?, ?, ?, 1, NOW()) 
                       ON DUPLICATE KEY UPDATE socketId = ?, isActive = 1`;
        db.query(query, [chefData.name, chefData.restaurantName, socket.id, socket.id]);
        
        console.log(`Chef ${chefData.name} logged in with socket ${socket.id}`);
        sendPendingOrdersToChef(socket);
    });

    // Waiter login
    socket.on("waiter-login", (waiterData) => {
        activeWaiters.set(socket.id, {
            socketId: socket.id,
            name: waiterData.name,
            restaurantName: waiterData.restaurantName
        });
        console.log(`Waiter ${waiterData.name} logged in`);
        sendPreparedOrdersToWaiter(socket);
    });

    // Chef accepts order
    socket.on("accept-order", (data) => {
        const { orderId, chefName, restaurantName, socketId } = data;
        
        console.log(`Chef ${chefName} attempting to accept order ${orderId}`);
        
        const checkQuery = 'SELECT * FROM order_acceptances WHERE order_id = ? AND is_active = 1';
        db.query(checkQuery, [orderId], (err, results) => {
            if (err) {
                console.error('Error checking order acceptance:', err);
                return;
            }
            
            if (results.length === 0) {
                const acceptQuery = `INSERT INTO order_acceptances (order_id, chef_name, restaurant_name, accepted_at, is_active) 
                                    VALUES (?, ?, ?, NOW(), 1)`;
                db.query(acceptQuery, [orderId, chefName, restaurantName], (err) => {
                    if (!err) {
                        console.log(`Order ${orderId} accepted by chef ${chefName}`);
                        
                        for (let [clientSocketId, chef] of activeChefs) {
                            if (clientSocketId !== socketId) {
                                io.to(clientSocketId).emit('remove-order', { orderId });
                            }
                        }
                        
                        const updateOrderQuery = 'UPDATE orders SET status = "accepted" WHERE id = ?';
                        db.query(updateOrderQuery, [orderId]);
                        
                        io.to(socketId).emit('order-accepted-success', { orderId });
                    } else {
                        console.error('Error accepting order:', err);
                    }
                });
            } else {
                console.log(`Order ${orderId} was already accepted by ${results[0].chef_name}`);
                io.to(socketId).emit('order-already-accepted', { orderId, chefName: results[0].chef_name });
            }
        });
    });

    // Chef marks order as prepared
    socket.on("mark-prepared", (data) => {
        const { orderId, chefId, chefName, tableNo, restaurantName } = data;
        
        console.log(`Chef ${chefName} marked order ${orderId} as prepared`);
        
        const getOrderQuery = 'SELECT * FROM orders WHERE id = ?';
        db.query(getOrderQuery, [orderId], (err, orders) => {
            if (err || orders.length === 0) return;
            
            const order = orders[0];
            
            const preparedQuery = `INSERT INTO prepared_orders (order_id, chef_id, chef_name, tableNo, restaurantName, preparedAt, isServed) 
                                  VALUES (?, ?, ?, ?, ?, NOW(), 0)`;
            db.query(preparedQuery, [orderId, chefId, chefName, order.tableNo, restaurantName], (err) => {
                if (!err) {
                    const deactivateQuery = 'UPDATE order_acceptances SET is_active = 0 WHERE order_id = ?';
                    db.query(deactivateQuery, [orderId]);
                    
                    const updateOrderQuery = 'UPDATE orders SET status = "prepared" WHERE id = ?';
                    db.query(updateOrderQuery, [orderId]);
                    
                    io.to(socket.id).emit('order-prepared-success', { orderId });
                    
                    for (let [waiterSocketId, waiter] of activeWaiters) {
                        io.to(waiterSocketId).emit('new-prepared-order', { orderId });
                    }
                    
                    for (let [chefSocketId, chef] of activeChefs) {
                        io.to(chefSocketId).emit('remove-order', { orderId });
                    }
                } else {
                    console.error('Error moving to prepared orders:', err);
                }
            });
        });
    });

    // Waiter serves order
    socket.on("serve-order", (data) => {
        const { orderId, waiterName, socketId } = data;
        
        console.log(`Waiter ${waiterName} serving order ${orderId}`);
        
        const serveQuery = 'UPDATE prepared_orders SET isServed = 1 WHERE order_id = ?';
        db.query(serveQuery, [orderId], (err) => {
            if (!err) {
                const updateOrderQuery = 'UPDATE orders SET status = "served" WHERE id = ?';
                db.query(updateOrderQuery, [orderId]);
                
                for (let [waiterSocketId, waiter] of activeWaiters) {
                    io.to(waiterSocketId).emit('remove-prepared-order', { orderId });
                }
                
                io.to(socketId).emit('order-served-success', { orderId });
            }
        });
    });

    socket.on("disconnect", () => {
        if (activeChefs.has(socket.id)) {
            const chef = activeChefs.get(socket.id);
            const updateQuery = 'UPDATE chefs SET isActive = 0 WHERE socketId = ?';
            db.query(updateQuery, [socket.id]);
            activeChefs.delete(socket.id);
            console.log(`Chef ${chef.name} disconnected`);
        }
        
        if (activeWaiters.has(socket.id)) {
            const waiter = activeWaiters.get(socket.id);
            activeWaiters.delete(socket.id);
            console.log(`Waiter ${waiter.name} disconnected`);
        }
        
        console.log("Client Disconnected:", socket.id);
    });
});

// ================= START SERVER =================

// const PORT = 5000;
// server.listen(PORT, () => {
//     console.log(`Server running on http://localhost:${PORT}`);
// });

const PORT = process.env.PORT || 5000;

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});