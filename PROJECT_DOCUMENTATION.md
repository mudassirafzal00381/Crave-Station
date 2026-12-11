# Dogar Sajji & Restaurant — Complete Project Documentation & Interview Guide

> **Purpose of this Document**: This report is a complete technical, architectural, and functional blueprint of the **Dogar Sajji & Restaurant Management System (`dogar-sajji-rms`)**. It is designed both as official project documentation and as a **Portfolio / Technical Interview Preparation Guide** so you can confidently explain every architectural decision, database table, function, and edge case to interviewers.

---

## 1. Executive Overview — What Is This Project?

**Dogar Sajji & Restaurant Management System (RMS)** is a full-stack, **hybrid offline-first + real-time cloud-synchronized Point of Sale (POS) and Restaurant ERP system** built specifically for a high-volume restaurant in Muzaffargarh, Pakistan (*Dogar Sajji & Restaurant*).

### Why Was It Built? (The Business Problem)
Traditional restaurants struggle with:
1. **Single-terminal bottlenecks**: Waiters have to walk to a single counter PC to punch orders, while kitchen staff rely on verbal or handwritten slips.
2. **Internet unreliability**: Pure cloud web apps fail when restaurant internet drops during peak dinner hours; pure offline desktop apps cannot sync with mobile waiter phones or remote owner dashboards.
3. **Revenue leakage & fraud**: Unrecorded cancelled orders, unmerged add-on table bills, untracked petty cash expenses, and lack of formal End-of-Day (Z-Report) closeouts lead to financial discrepancies.
4. **Hardware friction**: Standard browser `window.print()` dialogs interrupt fast-paced counter billing and cannot route Kitchen Order Tickets (KOT) and Counter Customer Bills to separate 80mm thermal receipt printers automatically.

### How This Project Solves It
- **Multi-Platform Deployment**: Runs as a native **Windows Desktop App (Electron)** on the counter PC, a **Local LAN Web App (Node.js HTTP Server on Port `4850`)** for local Wi-Fi tablets/phones, and a **Cloud Web App (Vercel + Supabase Realtime)** accessible from anywhere.
- **4-Tier Hybrid Persistence Architecture**: Synchronizes data across **SQLite (`better-sqlite3` in WAL mode)**, **Central LAN REST API**, **Supabase Cloud PostgreSQL (with WebSockets Realtime + 7-second polling fallback)**, and **Browser `localStorage`**.
- **Dual 80mm Silent Thermal Printing Engine**: Uses Windows CIM/WMI Spooler discovery + hidden Electron Chromium `BrowserWindow` instances to route Kitchen Tickets (KOT), Update Tickets, Cancellation Tickets, Customer Invoices, Sales Receipts, and End-of-Day Owner Z-Reports silently without popup dialogs.

---

## 2. Technology Stack & Architecture

### Core Technologies Used

| Layer | Technology | Role & Justification |
| :--- | :--- | :--- |
| **Desktop Runtime** | **Electron `^33.4.11`** (`main.js`, `preload.js`, `ipc.js`) | Native Windows desktop wrapper, native OS file dialogs, silent printing, and secure IPC bridge with `contextIsolation: true`. |
| **Local Database** | **`better-sqlite3` `^12.11.1`** (`database.js`) | Synchronous, high-speed embedded C++ SQLite driver running in **WAL (Write-Ahead Logging)** mode for zero-latency offline persistence. |
| **LAN Backend Server** | **Node.js `http` Server** (`server.js`) | Built-in zero-dependency REST API & static file server on port `4850` (`0.0.0.0`), enabling multi-device LAN sync and Wi-Fi thermal printing. |
| **Cloud Database & Realtime** | **Supabase (PostgreSQL + Realtime)** (`supabase_schema.sql`, `supabase-config.js`) | Cloud PostgreSQL database with `JSONB` columns, Row-Level Security (RLS), and `supabase_realtime` WebSocket publication across 15 tables. |
| **Frontend UI** | **Vanilla JavaScript (ES6+), HTML5, CSS3** (`renderer/index.html`) | Single-Page Application (SPA) architecture with zero framework overhead, instant DOM updates, custom dark/gold theme, and mobile bottom navigation. |
| **Hardware / OS Integration** | **PowerShell WMI (`Win32_Printer`) + Electron Print API** (`ipc.js`) | Queries Windows Print Spooler for USB/LAN thermal printers (`80mm`/`58mm`) and executes silent zero-margin printing with automatic default-printer failover. |
| **Packaging & Cloud Hosting** | **`electron-builder` (NSIS) & Vercel** (`package.json`, `vercel.json`) | Compiles `.exe` Windows installer unpacking native `.node` binaries (`asarUnpack`) and deploys web SPA to Vercel. |

---

## 3. Project File Structure & Responsibilities

| File Path | Lines / Size | Core Responsibility |
| :--- | :--- | :--- |
| `package.json` | 52 lines | Defines project metadata (`com.dogarsajji.rms`), scripts (`start`, `server`, `dist`), dependencies (`better-sqlite3`, `electron`, `electron-builder`), and NSIS Windows installer config. |
| `main.js` | 115 lines | Electron Main Process entry point. Migrates legacy userData if needed, initializes SQLite (`initDatabase()`), starts the embedded HTTP server (`startServer()`), registers IPC handlers (`registerIpcHandlers()`), and manages the Splash Window (`splash.html`) and Main Application Window (`1400x900`). |
| `preload.js` | 61 lines | Security bridge using `contextBridge.exposeInMainWorld('api', ...)`. Exposes 34 whitelisted asynchronous `ipcRenderer.invoke` methods to the renderer while keeping `nodeIntegration: false` and `contextIsolation: true`. |
| `ipc.js` | 254 lines | Handles all `ipcMain.handle` channels (`db:*`, `file:saveCSV`, `db:backup`, `print:getPrinters`, `print:receipt`). Merges Electron's printer list with Windows PowerShell `Get-CimInstance Win32_Printer` and executes silent printing via hidden `BrowserWindow`. |
| `database.js` | 835 lines | Complete SQLite data access layer using `better-sqlite3`. Manages 16 tables, automatic schema migrations (`migrateColumns()`), atomic transactional table replacements (`replaceAll()`), hot database backups (`backupDatabase()`), and default user seeding. |
| `server.js` | 432 lines | Standalone & embedded HTTP server on `0.0.0.0:4850`. Serves static SPA files and exposes REST endpoints (`/api/status`, `/api/data`, `/api/save-all`, `/api/orders`, `/api/tables`, `/api/printers`, `/api/print`, etc.) with CORS enabled. |
| `supabase_schema.sql` | 318 lines | Complete PostgreSQL DDL script for Supabase. Creates 15 cloud tables, seeds bilingual (English + Urdu) Dogar Sajji menu items, categories, deals, tables, and users, enables Row-Level Security (RLS), and registers all tables in `supabase_realtime`. |
| `renderer/index.html` | 7,330 lines | The complete frontend Single-Page Application (styles, HTML templates, state management, RBAC auth, POS cart, Order Board, Kitchen Display, Billing & Receipt engine, Inventory, HR/Payroll, Finance & Closeout reports, and 4-tier sync engine). |
| `renderer/splash.html` | 183 lines | Frameless, transparent animated boot screen shown while SQLite and the HTTP server initialize. |
| `renderer/supabase-config.js` | 9 lines | Configures `window.SUPABASE_URL` and `window.SUPABASE_KEY` with `localStorage` override support. |
| `vercel.json` | 9 lines | Configures Vercel routing so `/` and all paths rewrite cleanly to `/renderer/index.html`. |
| `remove_logo_bg.py` | 71 lines | Python utility using `PIL` and `numpy` (BFS flood-fill from image borders + alpha unblending) to strip white backgrounds from the restaurant logo. |

---

## 4. Database Architecture & Schema Design

The system uses a **mirrored relational + document-hybrid schema** across both **SQLite** (`database.js`) and **PostgreSQL / Supabase** (`supabase_schema.sql`). Scalar attributes are stored as standard typed columns, while nested arrays (like order line items, product size variants, employee salary history, and attendance logs) are stored as `JSON` text in SQLite and `JSONB` in PostgreSQL.

### All 15 Core Database Tables

1. **`menu_categories`**: `id` (PK), `name` (Unique text — e.g., `Sajji With Rice (چاول کے ساتھ)`).
2. **`menu_items`**: `id` (PK), `name`, `cat`, `price`, `discount`, `desc` / `desc_text`, `img`, `available`, `variants` (JSON array of `{label, price}`).
3. **`deals`**: `id` (PK), `name`, `category`, `items` (JSON array of bundled item strings), `price`, `available`.
4. **`tables`**: `id` (PK, 1..12+), `status` (`available` | `occupied` | `reserved`), `persons`, `seats`, `reserved_for`, `reserved_time`.
5. **`orders`**: `id` (PK, `ORD` + timestamp), `table_id` (nullable for Takeaway/Delivery), `items` (JSON array), `status` (`pending` | `confirmed` | `preparing` | `ready`), `note`, `time`, `waiter`, `is_add_on`, `total`, `order_type` (`Dine-in` | `Takeaway` | `Delivery`), `customer_phone`, `customer_address`.
6. **`unpaid_bills`**: `bill_key` (PK — Table ID for Dine-in, or Order ID for Takeaway/Delivery), `order_id`, `items` (cumulative JSON array across add-ons), `time`, `add_on_tickets`.
7. **`sales_ledger`**: `id` (PK, `SL` + timestamp + random), `date` (`YYYY-MM-DD`), `table_id`, `items`, `total`, `payment` (`Cash` | `Online Payment`), `waiter`, `discount`, `per_head`, `order_type`, `customer_phone`, `customer_address`, `closed` (`0` or `1`), `closeout_id`.
8. **`cancelled_orders`**: `id` (PK, `CAN` + timestamp + random), `date`, `time`, `order_id`, `table_id`, `order_type`, `items` (cancelled items & quantities), `cost` (lost revenue in Rs), `waiter`, `cancel_type` (`Partial` | `Full`), `closed`, `closeout_id`.
9. **`daily_closeouts`**: `id` (PK, `CLS` + timestamp), `date`, `time`, `total_sales`, `sales_count`, `total_expenses`, `total_profit`, `total_cancelled_cost`, `cancelled_count`, `closed_by`, `timestamp`.
10. **`inventory`**: `id` (PK), `item`, `unit`, `stock`, `min` (low-stock alert threshold), `price`, `last` (last updated date).
11. **`employees`**: `id` (PK), `name`, `cnic`, `phone`, `designation` (`Waiter` | `Chef` | `Cashier` | `Manager`), `salary`, `status` (`Present` | `Absent` | `Late`), `address`, `salary_payments` (JSON), `advances` (JSON), `attendance_log` (JSON).
12. **`petty_cash`**: `id` (PK), `name`, `category` (`Tea` | `Cleaning` | `Transport` | `Misc`), `amount`, `date`, `notes`, `closed`, `closeout_id`.
13. **`expense_ledger`**: `id` (PK), `date`, `category`, `amount`, `description`, `meta` (JSON).
14. **`app_users`**: `username` (PK — `admin`, `order1`, `order2`), `password`, `role` (`Admin` | `Manager` | `Order Taker` | `Cashier`), `name`.
15. **`settings`**: `key` (PK — e.g., `nextPettyId`, `supabaseConfig`), `value` (JSON).

### Notable Database Engineering Highlights (Great for Interviews!)
1. **SQLite WAL Mode & Foreign Keys** (`initDatabase()`):
   - `db.pragma('journal_mode = WAL')` enables concurrent reads and writes without locking the UI thread.
   - Automatic hot-backup fallback (`backupDatabase()`): Uses `db.backup(destPath)` first, and if locked, executes `db.pragma('wal_checkpoint(TRUNCATE)')` before copying the `.db` file.
2. **Zero-Downtime Schema Migrations** (`migrateColumns()`):
   - Inspects `PRAGMA table_info(...)` on startup to dynamically `ALTER TABLE` and add new columns (`variants`, `orderType`, `customerPhone`, `closed`, `closeoutId`) to older installations without losing existing restaurant data.
   - **Primary Key Type Migration Trick**: In SQLite, `unpaid_bills` originally had `table_id INTEGER PRIMARY KEY` (which SQLite aliases to an integer-only `rowid`). When Takeaway/Delivery orders (`ORD17...`) were introduced, `RENAME COLUMN` was insufficient because SQLite still enforced integer keys. `migrateColumns()` detects if the column is `INTEGER` and atomically rebuilds `unpaid_bills_new` with `bill_key TEXT PRIMARY KEY`, casting and copying all rows over.
3. **Collision-Free Distributed IDs**:
   - Instead of using array length or auto-increment counters that collide when two devices create records simultaneously offline, the system generates composite IDs using `Date.now()` + random suffixes (`'ORD' + Date.now()`, `'SL' + Date.now() + Math.floor(Math.random()*1000)`, `'CAN' + Date.now() + Math.floor(Math.random()*100)`).

---

## 5. Deep-Dive: Core Functional Modules & Workflows

### Module 1: Role-Based Access Control (RBAC) & Authentication
- **Key Functions**: `handleLoginForm()`, `performUserSessionLogin()`, `buildNav()`.
- **Pre-configured Accounts**:
  - `admin` (`Master Admin / Manager`) — Full access to all 7 tabs (`dashboard`, `menu`, `orders`, `kitchen`, `inventory`, `employees`, `finance`), password management, user creation, table configuration, and database backups.
  - `order1` & `order2` (`Order Taker`) — Strictly sandboxed to the **Take Order (`ordersView = 'new'`)** screen. Cannot view financial reports, cannot settle bills, and cannot delete orders.
- **Quick-Select Terminal Login**: Touch-friendly account cards on the login screen allow fast switching on POS touchscreens while requiring PIN verification (default `1234`, customizable with a live password strength meter in `evalPasswordStrength()`).

### Module 2: Bilingual Menu, Variants & Deal Bundles
- **Key Functions**: `renderMenu()`, `openAddItem()`, `resetToDogarSajjiMenu()`.
- **Bilingual Cataloging**: Supports English + Urdu script (e.g., *Full Sajji with Rice (فل سجی باچاول)*, *Fresh Raita (رائتہ)*) across 5 specialized categories.
- **Dynamic Size Variants**: Products can either have a flat price (with optional discount price) or multiple size/portion variants (`Small`, `Medium`, `Large`, `Family` or `Half`, `Full`, `Quarter`) stored as a JSON array.
- **3-Mode Visuals**: Each item supports Emoji icons, uploaded images (converted to Base64 `DataURL` via `FileReader`), or both.
- **One-Click Official Menu Sync**: The `🍗 Sync Sajji Menu` button in the topbar resets and synchronizes the official Dogar Sajji menu across local SQLite and Supabase Cloud.

### Module 3: Unified Order Management (POS Builder, Order Board & Add-On System)
- **Key Functions**: `renderOrders()`, `renderWaiter()`, `submitOrder()`, `renderManager()`.
- **Three Unified Views under `ordersView`**:
  1. `board` (**Order Board / Manager View**): Shows live queue segmented by **Dine-in 🪑**, **Takeaway 🥡**, and **Delivery 🛵**, plus table occupancy pills (`T1`–`T12`).
  2. `new` (**Take Order / Waiter POS**): Interactive menu search (`setMenuSearch()` updates only the grid DOM without losing input focus), category filtering, size selection modal, and cart with fractional/integer quantities and special instructions.
  3. `pay` (**Billing & Settlement View**): Groups active table orders and takeaway/delivery bills for checkout.
- **Smart Add-On Detection**:
  - When a customer at an occupied Dine-in table orders additional items later (e.g., extra Raita or Cold Drink), `selectTable()` detects the existing `unpaidBills[tableId]`, alerts the waiter with a breakdown of the running tab, marks the new ticket with `isAddOn: true`, prints a dedicated **`[ ADD-ON ORDER ]`** Kitchen Ticket, and appends the items to the table's running bill.
- **Live Order Editing & Partial/Full Cancellation**:
  - **Editing** (`editOrder()` & `saveOrderEdit()`): Allows adding/removing items on an active order and automatically prints a **`⚠ ORDER UPDATED — FULL REVISED ORDER`** ticket to the kitchen so chefs work off a single authoritative ticket.
  - **Partial & Full Cancellation** (`openRejectOrderModal()`, `submitPartialOrderCancellation()`, `submitFullOrderCancellation()`): Staff can check specific items and reduce quantities (`+`/`−`) or cancel the entire order. Every cancellation:
    1. Logs an immutable audit record in `cancelled_orders` with the lost revenue cost, staff name, timestamp, and `Partial` vs `Full` badge.
    2. Prints a **`⚠️ KITCHEN CANCELLATION ⚠️`** ticket (`✂️ ITEM(S) CANCELLED` or `❌ COMPLETE ORDER CANCELLED`) to stop kitchen preparation immediately.

### Module 4: Kitchen Display System (KDS)
- **Key Functions**: `renderKitchen()`, `kitchenUpdate()`, `printKitchenTicket()`.
- Displays active tickets in `confirmed` and `preparing` states with table/delivery badges, `ADD-ON` tags, special notes, and preparation status transitions (`Start Preparing` → `Mark Ready ✓`).

### Module 5: Billing, Multi-Order Merging & Receipt Engine
- **Key Functions**: `openBillModal()`, `generateMergedBill()`, `buildReceiptHtml()`, `finalizeSale()`.
- **Automatic Table Bill Merging**: If Table 4 placed 3 separate orders during their meal, `generateMergedBill()` automatically aggregates all tickets for Table 4, deduplicates identical items by summing their quantities, and displays a `✓ 3 bills merged` badge.
- **Live Interactive Checkout Calculator**:
  - **Payment Method**: `Cash` or `Online Payment`.
  - **Quick Delivery Charges**: One-tap buttons (`Clear`, `+50`, `+100`, `+150`, `+200`) or custom Rs input.
  - **Flat Rs Discount**: Clamped via `computeDiscount()` so discount can never exceed the subtotal.
  - **Per-Head Charge Calculator**: `Rate (Rs) × Persons` dynamically added to the bill total.
  - **Cash Received & Change Return**: Quick cash buttons (`Exact`, `500`, `1000`, `2000`, `5000`) calculate live `CHANGE RETURN` or warn the cashier if `BALANCE DUE` is short before settling.
- **Two-Stage Printing**:
  1. **`📄 Customer Invoice`**: Prints an unpaid pro-forma bill (`CUSTOMER INVOICE (UNPAID)`) to take to the customer's table without closing the order.
  2. **`🖨️ Print Receipt & Settle (Final Bill)`**: Prints the official `SALES RECEIPT`, creates a permanent record in `sales_ledger`, deletes the active order and unpaid bill from SQLite & Supabase, and resets the Dine-in table back to `available`.

### Module 6: Inventory & Stock Control
- **Key Functions**: `renderInventory()`, `confirmUpdateStock()`.
- Tracks raw materials (`unit`, `stock`, `min` alert level, `price` per unit, `last` purchase date).
- Visual progress bars turn **Red** when `stock < min`, **Amber** when `< 60%`, and **Green** when healthy.
- Supports `+ Add Stock` (restocking) and `− Use Stock` (consumption) with underflow confirmation.

### Module 7: Employee HR, Attendance & Payroll Management
- **Key Functions**: `renderEmployees()`, `renderEmpAttendance()`, `renderEmpSalary()`.
- **3 Sub-Modules**:
  1. **Staff Directory**: Stores Name, CNIC, Phone, Designation (`Waiter`, `Chef`, `Cashier`, `Manager`), Monthly Salary, and Address.
  2. **Daily Attendance Tracker**: 1-click marking (`P` = Present, `L` = Late, `A` = Absent) for today's date with a rolling 5-day attendance matrix and summary counts.
  3. **Salary & Advance Ledger**: Tracks monthly salary payments (partial or full via Cash, Bank Transfer, or Cheque), calculates remaining monthly dues, and tracks employee **Salary Advances** (`advances`) with 1-click settlement (`settleAdvance()`).

### Module 8: Finance, Petty Cash, Date-Range Analytics & End-of-Day Closeout (Z-Report)
- **Key Functions**: `renderFinance()`, `triggerEndDaySales()`, `buildDateReportHTML()`, `renderPettyCash()`.
- **4 Financial Sub-Tabs**:
  1. **📊 Overview & Custom Date Range Report**:
     - Shows Today's, This Week's, and This Month's revenue, a 7-day bar chart, and Today's categorized expenses.
     - **Custom Date-Range Generator**: Computes Gross Revenue, Operating Expenses, Petty Cash, Cancelled Lost Revenue, Net Profit, Profit Margin %, Top 5 Best-Selling Items, Payment Method Breakdown, Closeout History, and full Transaction Logs between any two dates.
  2. **🌙 Day Closeouts (`daily_closeouts`) — The Z-Report Engine**:
     - Clicking **`🌙 End Day Sales`** aggregates all unclosed records (`!closed`) for today from `sales_ledger`, `expense_ledger`, `petty_cash`, and `cancelled_orders`.
     - Marks those records with `closed = 1` and stamps them with a unique `closeoutId` (`CLS...`) so they are never double-counted if a second shift is opened on the same date.
     - Prints an official **80mm Owner End-of-Day Closeout Receipt** complete with restaurant logo, financial summary, net profit margin, cancelled order summary, and **Admin & Owner signature lines**. Supports reprinting any historical closeout receipt (`reprintCloseoutReceipt()`).
  3. **💵 Petty Cash Book**:
     - Tracks daily cash vouchers across 4 categories (`☕ Tea`, `🧹 Cleaning`, `🚗 Transport`, `📦 Misc`) and feeds directly into net profit calculations.
  4. **🚫 Cancelled Orders Audit Log**:
     - Displays Today's Lost Revenue, All-Time Lost Revenue, and a complete table of every partial or full cancellation with export-to-CSV capability.

---

## 6. End-to-End Data Synchronization & Printing Workflows

### Workflow A: 4-Tier Data Synchronization (`loadFromLocal` & `saveToLocal`)
1. **Write Path (`saveToLocal`)**:
   - Checks `if (!isDataLoaded && !force) return;` to prevent uninitialized state from overwriting the database.
   - Saves all 15 entities in parallel to **Electron SQLite** (`window.api.save*`).
   - Sends a batch `POST /api/save-all` to the **Central LAN Server (`:4850`)**.
   - Executes `Promise.allSettled()` across all 15 **Supabase Cloud PostgreSQL** tables (`upsert`).
   - Writes a backup snapshot to **Browser `localStorage`**.
2. **Read & Realtime Sync Path**:
   - Subscribes to **Supabase Realtime (`postgres_changes`)** with a `350ms` debounce timer (`setupRealtimeSubscriptions()`).
   - Runs a **7-second background `setInterval` sync** so devices behind strict mobile/ISP firewalls that block WebSockets still converge within seconds.

### Workflow B: 3-Tier Resilient Thermal Receipt Printing
1. **Primary (Electron Native Silent Print)**: Calls `window.api.printReceipt(html, { silent, deviceName })` (`ipc.js`). Creates an offscreen `BrowserWindow({ show: false })`, loads the 80mm HTML receipt via `data:text/html;charset=utf-8,...`, and prints with `margins: { marginType: 'none' }`. If the specific named USB printer fails, it **automatically retries once with the system default printer** before failing.
2. **Secondary (Wi-Fi / LAN Server Print)**: When a waiter punches an order from a mobile phone browser, `sendPrintJob()` sends `POST /api/print` to the counter PC's Node server (`:4850`), which spawns a hidden Electron `BrowserWindow` on the host PC and prints the KOT directly on the kitchen printer.
3. **Tertiary (Hidden Iframe Print Fallback)**: If running purely on static cloud hosting without the local server, `fallbackPrintWindow()` injects a `0x0` hidden `<iframe>` (`#hidden-print-iframe`) and triggers `iframe.contentWindow.print()`.

---

## 7. Resume & Portfolio Ready Descriptions

### Short Resume Bullet Points (Copy-Paste Ready)
- **Dogar Sajji & Restaurant Management System (Full-Stack POS & ERP)** | *Electron.js, Node.js, SQLite (WAL), Supabase (PostgreSQL/Realtime), Vanilla JS*
- Architected a **4-tier offline-first & cloud-synchronized Restaurant POS system** deployed across Windows Desktop (Electron), local Wi-Fi terminals (Node.js REST server), and Mobile Web (Vercel + Supabase).
- Engineered a **dual-printer 80mm silent thermal printing engine** using Windows CIM/WMI (`Win32_Printer`) and headless Chromium windows to route Kitchen Order Tickets (KOT), order updates, cancellations, and customer invoices without print dialogs.
- Designed a **15-table relational + JSONB schema** across SQLite (`better-sqlite3` in WAL mode) and Supabase PostgreSQL with automated schema migrations, atomic transactions, and WebSocket + polling hybrid synchronization.
- Built comprehensive restaurant ERP modules including **Role-Based Access Control (RBAC)**, automatic multi-order table bill merging, partial/full cancellation revenue auditing, inventory threshold alerts, employee payroll/attendance, and **End-of-Day Z-Report closeouts**.

---

## 8. Master Technical Interview Q&A Guide

### Q1: "Walk me through the architecture of this project. Why did you use Electron, SQLite, a Node HTTP server, AND Supabase all in one project?"
**Answer:**
"In a real restaurant environment, two things are non-negotiable: **zero-latency offline reliability** at the main cashier counter, and **multi-device real-time access** for waiters using mobile phones and the owner checking sales remotely.
1. **Electron + `better-sqlite3` (Local Desktop Layer)**: Runs on the main cashier PC. Even if the restaurant's internet goes down completely during peak dinner rush, the cashier can still punch orders, print thermal receipts, and settle bills into the local SQLite database running in WAL (Write-Ahead Logging) mode.
2. **Node.js HTTP Server on Port 4850 (`server.js`)**: Runs embedded inside the Electron app on the local Wi-Fi network (`0.0.0.0:4850`). Waiters on the same Wi-Fi can connect directly to the counter PC's IP address to share the local SQLite database and trigger silent thermal printing over LAN.
3. **Supabase Cloud PostgreSQL + Realtime**: Synchronizes all 15 tables to the cloud so phones on mobile data, Vercel web clients, and the restaurant owner can view live dashboards and punch orders from anywhere.
4. **Browser `localStorage`**: Acts as an immediate last-resort cache on static web clients."

### Q2: "How did you secure the Electron application so the frontend UI cannot execute arbitrary OS commands?"
**Answer:**
"In `main.js`, I configured `BrowserWindow` with `nodeIntegration: false` and `contextIsolation: true`. The frontend renderer (`renderer/index.html`) has zero direct access to Node.js `fs`, `child_process`, or `better-sqlite3`. Instead, I implemented `preload.js` using Electron's `contextBridge.exposeInMainWorld('api', ...)`, which exposes only a strict whitelist of promise-based `ipcRenderer.invoke()` methods (like `db:getOrders`, `print:receipt`, `db:backup`) handled by `ipcMain.handle` in `ipc.js`."

### Q3: "How does your silent thermal receipt printing work? How do you support two separate printers (Kitchen vs. Counter)?"
**Answer:**
"Browser `window.print()` is too slow for a POS because it pops up a print preview dialog every time. I solved this in three steps:
1. **Hardware Discovery (`ipc.js`)**: I combined Electron's `webContents.getPrintersAsync()` with a background PowerShell WMI query (`Get-CimInstance Win32_Printer`) so no USB or network port printer is missed. I also used regex matching (`/pos|thermal|receipt|80|58|xprinter|epson|citizen|star|bixolon/i`) to automatically tag thermal printers in the UI.
2. **Dual Printer Routing**: In the Printer Settings modal, the admin assigns a `dogar_kitchen_printer` (for KOTs, order updates, and cancellation tickets) and a `dogar_bill_printer` (for customer invoices, final sales receipts, and End-of-Day Z-reports).
3. **Silent Execution with Failover**: When printing, `ipc.js` spawns an invisible `BrowserWindow({ show: false })`, loads the 80mm-styled HTML via a `data:` URL, and calls `webContents.print({ silent: true, deviceName, margins: { marginType: 'none' } })`. If printing to the saved `deviceName` fails, the callback automatically deletes `deviceName` and retries once on the system default printer before destroying the hidden window."

### Q4: "What happens if a customer at Table 5 orders food, and 20 minutes later orders 2 more cold drinks? How does your system handle that?"
**Answer:**
"That's handled by our **Add-On & Bill Merging workflow**:
1. When the first order is placed for Table 5, an entry is created in `unpaid_bills` keyed by `bill_key = '5'`, and Table 5 is marked `occupied`.
2. Twenty minutes later, when the waiter selects Table 5 again, `selectTable(5)` detects `unpaidBills[5]` and displays a modal showing the existing unpaid items and total.
3. When the waiter submits the 2 cold drinks, `submitOrder()` sets `isAddOn: true`, creates a new kitchen order ticket marked `[ ADD-ON ORDER ]` so the kitchen only prepares the 2 new drinks (not the whole meal again), and appends the 2 drinks to `unpaidBills[5].items`.
4. Finally, at checkout, `generateMergedBill()` groups all active tickets for Table 5, combines duplicate items by summing quantities, and generates a single unified customer bill."

### Q5: "How do you prevent race conditions or data loss during synchronization between SQLite and Supabase?"
**Answer:**
"I implemented four safeguards in `renderer/index.html` and `database.js`:
1. **Boot-Load Guard (`isDataLoaded`)**: `saveToLocal()` checks `if (!isDataLoaded && !force) return;` so an uninitialized client can never accidentally overwrite the database with empty arrays before the initial read finishes.
2. **Echo-Loop Prevention (`isSavingToCloud`)**: While a client is pushing updates to Supabase, `isSavingToCloud = true` blocks incoming Supabase Realtime WebSocket events from triggering a redundant reload mid-save, and Realtime events themselves are debounced by `350ms`.
3. **Promise.thenable Adoption (`safeQuery`)**: I wrapped all 15 parallel cloud reads in `const safeQuery = (builder) => Promise.resolve(builder).catch(() => ({ data: null }))` inside `Promise.all()`, ensuring that if one table query fails, the other 14 still load cleanly.
4. **Collision-Resistant IDs**: Order IDs (`ORD` + timestamp), Sales Ledger IDs (`SL` + timestamp + random), and Cancellation IDs (`CAN` + timestamp + random) are generated without relying on sequential table counts, preventing primary-key collisions when multiple terminals submit orders concurrently."

### Q6: "How does your End-of-Day (Z-Report) Closeout work? What if the restaurant stays open past midnight or runs two shifts in one day?"
**Answer:**
"Instead of filtering today's sales purely by date—which would break if a manager closes out a morning shift and opens an evening shift on the same day—every record in `sales_ledger`, `petty_cash`, and `cancelled_orders` has a boolean `closed` flag (`0` or `1`) and a `closeoutId` foreign key.
When the manager clicks **🌙 End Day Sales**, `triggerEndDaySales()` filters only `date === todayStr && !closed`. Upon confirmation, it generates a unique `closeoutId` (e.g., `CLS173...`), marks all included sales, petty cash entries, and cancellations as `closed = 1` with that `closeoutId`, saves an immutable summary row into `daily_closeouts`, and prints the Owner Closeout Receipt. Any orders taken after that closeout start fresh at `Rs 0` for the next closeout."

### Q7: "What was a tricky bug or database challenge you solved while building this?"
**Answer:**
"One great example was migrating the `unpaid_bills` primary key in SQLite (`migrateColumns()` in `database.js`). Initially, the app only supported Dine-in orders, so `unpaid_bills` had `table_id INTEGER PRIMARY KEY`. Later, when I added Takeaway and Delivery orders (which don't have a table number and are keyed by string Order IDs like `'ORD17123456'`), simply running `ALTER TABLE unpaid_bills RENAME COLUMN table_id TO bill_key` failed! In SQLite, an `INTEGER PRIMARY KEY` is an alias for the internal integer `rowid`, and SQLite strictly rejects text strings even if you rename the column. To fix it without losing live customer bills on existing installations, I wrote a migration that inspects `PRAGMA table_info(unpaid_bills)`, detects if the key column is still `INTEGER`, creates a new table with `bill_key TEXT PRIMARY KEY`, copies all existing rows using `CAST(table_id AS TEXT)`, drops the old table, and renames the new one inside a single execution block."

