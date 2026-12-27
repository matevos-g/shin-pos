# Armenian Fiscal Cash Register (ՀԴՄ / HDM) Integration Plan

**Target System:** Shin POS (`/Users/matevosg/Codebases/POS`)  
**Target Protocol:** Armenian Tax Service HDM Integration Manual v0.7.3 (Wire Protocol `05`)  
**Reference Document:** `uc_hhpek_hdm_integration_manual_2025_v073_arm_680f12e548bc8 (1).pdf`

---

## 1. Executive Summary & Current Codebase Audit

### 1.1 Current Codebase Overview
- **Runtime & Framework:** Node.js (CI runs Node 22) with Express 5 (`server.js`), EJS templates (`views/*.ejs`), and `pm2` (`shin-pos` on Windows).
- **Database:** MySQL 8.4 via `mysql2/promise` pool (`db.js`), initialized from `pos_full_backup.sql` via `dbsetup.bat`.
- **Core Modules:**
  - `server.js`: Serves EJS views (`/`, `/sale`, `/instances`, `/products`, `/vendors`, `/dept`, `/report`) and mounts REST APIs under `/v1/*`.
  - `routes/products.js` & `views/products.ejs`: Manage `products` (`id`, `name`, `distributor`).
  - `routes/instances.js` & `views/instances.ejs`: Manage inventory batches (`instances`: `id`, `product_id`, `quantity`, `wholesale`, `retail`) and vendor debt (`dept`).
  - `routes/order.js` & `views/sale.ejs`: Create orders (`orders`, `order_items`), deduct stock from `instances` in a transaction, and offer a print link to `/v1/report?type=sales&order_id=...`.
  - `routes/report.js` & `views/report.ejs`: Generate A4 PDF reports/receipts via headless Chrome/Edge or `html-pdf` fallback.
  - `backups/backup.bat` & `.github/workflows/ci-cd.yml`: Daily `mysqldump` backups to GitHub and automated Windows self-hosted runner deployment.

### 1.2 Target HDM Integration Summary
The Armenian Tax Service HDM protocol (v0.7.3, wire version `05`) communicates over **raw TCP sockets** on the local LAN (WiFi or Ethernet). Payloads are **UTF-8 JSON** encrypted with **3DES-ECB (PKCS7 padding)** and wrapped in a **12-byte BigEndian request header** / **11-byte BigEndian response header**.

### 1.3 Existing Codebase Gaps & Bugs to Resolve
Before and during HDM integration, the following issues in the existing codebase must be fixed:

1. **Discount & Profit Calculation Mismatch (`views/sale.ejs` vs `routes/order.js`)**
   - `views/sale.ejs` (lines 112–113, 280–282, 414–416) treats `#receipt-discount` as a **percentage** (`discountAmt = (total * discountPct) / 100`, `finalTotal = total - discountAmt`), yet sends `discount` (the percentage) to `POST /v1/order`.
   - `routes/order.js` (lines 48–52) computes `total += i.subtotal` and `total -= discount` (treating `discount` as a **dram amount**), and never subtracts the discount from `profit`.
   - **Impact on HDM:** HDM validates line-item prices, discounts, and paid totals to 2 decimal places (`0.01` AMD) and rejects mismatches with errors `166` (final price calculation error), `188` (invalid amounts), or `189` (invalid rounding). Both UI and backend must use consistent, server-verified 2-decimal half-up math.

2. **Missing Fiscal Product Metadata (`products` table & `routes/products.js`)**
   - `products` currently only stores `id`, `name` (`varchar(100)`), and `distributor`.
   - HDM item-mode receipts (`mode: 2`) **require** per item:
     - `adgCode` (Armenian Commodity Nomenclature / ԱՏԳ code from `taxservice.am`, errors `183` / `192`).
     - `unit` (measurement unit, non-empty, max 50 chars, error `163`).
     - `productCode` (SKU/code, non-empty, max 50 chars, error `161`).
     - `productName` (non-empty, max 50 chars, UTF-8 Armenian/Russian/English + punctuation only, error `162`).
     - `dep` (integer department ID assigned to the logged-in cashier, error `151`).

3. **Missing Payment Breakdown & Fiscal Persistence (`orders` & `order_items`)**
   - `orders` has no payment split (`cash`, `card`, `partial`, `prepayment`), buyer TIN (`partnerTin`), POS terminal fields (`useExtPOS`, `PaymentSystem`, `rrn`, `terminalId`), or fiscal receipt fields (`rseq`, `crn`, `sn`, `tin`, `fiscal`, `verificationNumber`, `qr`, `time`, `change`, `fiscal_status`).
   - `order_items` has `product_id` and `product_name` columns in `pos_full_backup.sql`, but `routes/order.js` (line 90) does **not** populate them, nor does it store `rpid` (0-based receipt line index required for partial returns).

4. **No Database Migration Runner**
   - Database setup currently relies on importing `pos_full_backup.sql` in `dbsetup.bat`. Deploying schema changes to the live Windows POS machine via `.github/workflows/ci-cd.yml` requires an idempotent migration script.

5. **No Return / Refund Workflow**
   - `DELETE /v1/order/:id` (`routes/order.js` lines 107–121) hard-deletes rows without restoring `instances.quantity` or issuing a fiscal return receipt (HDM op code `6`).

---

## 2. HDM Protocol v0.7.3 Technical Specification Summary

### 2.1 Network & Device Configuration (Manual Section 3)
On the physical HDM device (logged in as Administrator / Super-Administrator -> `[Արտ. ծր. Կառավարում]`):
- **Enable External Integration:** Turns off standalone mode and enables TCP integration mode.
- **Printer Mode (`P` vs `R`):**
  - `P` (Print on HDM): HDM generates the fiscal receipt and prints it on its built-in thermal printer.
  - `R` (Print externally): HDM generates and returns fiscal data (`crn`, `fiscal`, `rseq`, `time`, `total`, `qr`, `verificationNumber`), and the POS prints the receipt on an external printer.
- **POS PC IP Address:** Whitelisted IP of the Windows POS machine (mismatch causes error `403`).
- **HDM Password:** Generated on the device; used to derive Key 1.
- **HDM IP & Port:** Static LAN IP and TCP port configured on the HDM.

### 2.2 Binary TCP Framing (Manual Section 4.4)
- **Max Request Size:** 50 KB (`51,200` bytes).
- **Request Header (12 bytes):**
  | Byte Offset | Length | Value / Type | Description |
  |---|---|---|---|
  | `0..5` | 6 | `D5 80 D4 B4 D5 84` | Fixed `"ՀԴՄ"` UTF-8 magic indicator |
  | `6..7` | 2 | `00 05` (`uint16BE`) | Protocol version (`05`) |
  | `8` | 1 | `uint8` (`1..16`) | Operation code |
  | `9` | 1 | `00` | Reserved |
  | `10..11` | 2 | `uint16BE` | Encrypted payload length in bytes |
  | `12..` | N | `Buffer` | 3DES-ECB encrypted UTF-8 JSON |

- **Response Header (11 bytes):**
  | Byte Offset | Length | Value / Type | Description |
  |---|---|---|---|
  | `0..1` | 2 | `uint16BE` (`00 05`) | Protocol version (`05`) |
  | `2..4` | 3 | `bytes` | HDM software/firmware version |
  | `5..6` | 2 | `uint16BE` (`200` = OK) | Response status/error code |
  | `7..8` | 2 | `uint16BE` | Encrypted payload length in bytes |
  | `9..10` | 2 | `00 00` | Reserved |
  | `11..` | N | `Buffer` | 3DES-ECB encrypted UTF-8 JSON (may be empty for some commands) |

  > **Implementation Note:** The manual's illustrative byte-index table on page 9 has a visual column-numbering quirk (`00 05` / `02 02 10` / `02 00` / `00 C8` / `00 00`). During Phase 1 hardware handshake testing, log raw response header hex bytes from the physical HDM to confirm exact offsets for `statusCode` and `payloadLength`.

### 2.3 Cryptography (Manual Section 4.4.3)
- **Cipher:** `des-ede3` (3DES in ECB mode) with PKCS7 padding.
- **Key 1 (Pre-session):** Used for Op `1` (Get Operators/Depts) and Op `2` (Login).  
  `key1 = sha256(Buffer.from(HDM_PASSWORD, "utf8")).subarray(0, 24)`
- **Key 2 (Session):** Used for Op `3..16`. Returned by Op `2` (Login) as Base64 `key` (24 bytes decoded: `Buffer.from(res.key, "base64")`).
- **Node.js 22 Note:** Verify `crypto.createCipheriv("des-ede3", key24, null)` works under Node 22's OpenSSL 3 provider (3DES-ECB is in the default/legacy provider; test in Phase 0 and document if `NODE_OPTIONS=--openssl-legacy-provider` is ever needed).

### 2.4 Session & Sequence (`seq`) Rules (Manual Section 4.4.5)
- Every authenticated request (`Op 3..16`) must include a strictly increasing integer `seq` (`newSeq > lastSeq`) to prevent replay attacks (error `104`).
- All TCP communication with the HDM must pass through an **in-process FIFO mutex/queue** so concurrent HTTP requests cannot interleave TCP frames or send out-of-order `seq` numbers.

### 2.5 Operation Codes & Phasing
| Code | Operation | Key | Priority |
|---|---|---|---|
| `1` | Get operators & departments (`list.c`, `list.d`) | Key 1 | MVP (Phase 1) |
| `2` | Operator login (returns Base64 session `key`) | Key 1 | MVP (Phase 1) |
| `3` | Operator logout | Key 2 | MVP (Phase 1) |
| `4` | Print fiscal receipt (`mode`: 1 Simple, 2 Products, 3 Prepayment) | Key 2 | MVP (Phase 3) |
| `5` | Reprint last receipt copy | Key 2 | Phase 4 |
| `6` | Print return receipt (full or partial) | Key 2 | Phase 4 |
| `7` | Configure receipt header & footer text | Key 2 | Phase 4 |
| `8` | Configure receipt header logo (4-bit BMP Base64) | Key 2 | Phase 4 |
| `9` | Print X (`1`) or Z (`2`) fiscal report (max 2-month range) | Key 2 | Phase 4 |
| `10` | Get returnable receipt details by `crn` + `receiptId` | Key 2 | Phase 4 |
| `11` | Cash in / Cash out (`isCashIn`) | Key 2 | Phase 4 |
| `12` | Get device date & time | Key 2 | Phase 1 |
| `13` | Print receipt template | Key 2 | Optional |
| `14` | Sync HDM device | Key 2 | Phase 1 / Auto on `155` |
| `15` | Get available payment systems (`PaymentSystems`) | Key 2 | Phase 3 |
| `16` | Validate single `eMark` code | Key 2 | Phase 5 |

### 2.6 Error Handling Strategy (Manual Section 4.10)
- **Disconnect-triggering codes** (HDM closes TCP socket; client must reset session, re-login, and obtain a fresh Key 2):  
  `500`, `400`, `402`, `403`, `404`, `101`, `103`, `104`, `105`, `111`, `112`, `113`, `121`, `155`.
- **Auto-Sync (`155` / `185`):** Automatically trigger Op `14` (Sync) or prompt operator to sync, then allow safe retry.
- **Printer / Paper Errors (`143`, `144`, `145`):** Surface clear Armenian message (e.g., `"ՀԴՄ տպիչում վերջացել է թուղթը"` for `145`) and keep order in `fiscal_status = 'failed'` so cashier can fix paper and click **Retry Print** without re-deducting inventory.
- **Validation Errors (`151–196`):** Map every code in Section 4.10 to Armenian UI messages (e.g., `151` department mismatch, `161–163` product metadata, `183`/`192` ADG code, `193` buyer TIN format).

---

## 3. Database Schema & Migration Plan (Strictly Additive / Zero-Alter)

> **Production Data Safety Rule:**
> - **This PC is staging only**; the live production MySQL database has newer data and is the source of truth.
> - **Never** re-import `pos_full_backup.sql` or run `ALTER TABLE` / backfill `UPDATE` statements on existing core tables (`products`, `orders`, `order_items`, `instances`, `vendors`, `dept`, `dept_payments`).
> - All HDM data lives in **strictly additive new sidecar tables** (`CREATE TABLE IF NOT EXISTS ...`) linked by foreign keys, with runtime defaults for historical rows that have no sidecar record.
> - **100% Reversible Rollback:** Dropping the new sidecar tables cleanly reverts the database to its exact pre-HDM state without touching a single core POS record.

Create a `migrations/` directory with an idempotent runner (`utils/migrate.js`) tracked by a `schema_migrations` table. Run it automatically during `dbsetup.bat` and `.github/workflows/ci-cd.yml` before restarting `pm2`.

### 3.1 `schema_migrations` Table
```sql
CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `id` varchar(100) NOT NULL,
  `applied_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### 3.2 New Sidecar Table: `product_fiscal_meta`
Replaces altering `products`. Existing products require **zero backfill**: when `LEFT JOIN product_fiscal_meta` returns `NULL`, the backend computes runtime defaults (`LEFT(REPLACE(product.id, '-', ''), 12)` for `product_code`, `HDM_DEFAULT_ADG_CODE`, `HDM_DEFAULT_UNIT`, `HDM_DEFAULT_DEP`).
```sql
CREATE TABLE IF NOT EXISTS `product_fiscal_meta` (
  `product_id` char(36) NOT NULL,
  `product_code` varchar(50) DEFAULT NULL,
  `adg_code` varchar(20) DEFAULT NULL,
  `unit` varchar(50) NOT NULL DEFAULT 'հատ',
  `dep_id` int NOT NULL DEFAULT '1',
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`product_id`),
  CONSTRAINT `product_fiscal_meta_ibfk_1` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### 3.3 New Sidecar Table: `order_fiscal_receipts`
Replaces altering `orders`. Historical orders without a row in `order_fiscal_receipts` are treated as `fiscal_status = 'none'`.
```sql
CREATE TABLE IF NOT EXISTS `order_fiscal_receipts` (
  `id` char(36) NOT NULL,
  `order_id` char(36) NOT NULL,
  `discount_percent` decimal(5,2) NOT NULL DEFAULT '0.00',
  `discount_amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `payment_method` enum('cash','card','mixed','prepayment') NOT NULL DEFAULT 'cash',
  `paid_cash` decimal(10,2) NOT NULL DEFAULT '0.00',
  `paid_card` decimal(10,2) NOT NULL DEFAULT '0.00',
  `partial_amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `prepayment_amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  `partner_tin` varchar(8) DEFAULT NULL,
  `use_ext_pos` tinyint(1) NOT NULL DEFAULT '1',
  `payment_system` int DEFAULT NULL,
  `rrn` varchar(12) DEFAULT NULL,
  `terminal_id` varchar(8) DEFAULT NULL,
  `fiscal_status` enum('none','pending','printed','failed','returned') NOT NULL DEFAULT 'none',
  `hdm_mode` tinyint DEFAULT NULL,
  `hdm_rseq` bigint DEFAULT NULL,
  `hdm_crn` varchar(32) DEFAULT NULL,
  `hdm_sn` varchar(64) DEFAULT NULL,
  `hdm_tin` varchar(16) DEFAULT NULL,
  `hdm_taxpayer` varchar(255) DEFAULT NULL,
  `hdm_address` varchar(255) DEFAULT NULL,
  `hdm_fiscal` varchar(64) DEFAULT NULL,
  `hdm_verification_number` varchar(32) DEFAULT NULL,
  `hdm_qr` text DEFAULT NULL,
  `hdm_time` bigint DEFAULT NULL,
  `hdm_change` decimal(10,2) DEFAULT NULL,
  `hdm_error_code` int DEFAULT NULL,
  `hdm_error_message` varchar(255) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_order_fiscal_order_id` (`order_id`),
  KEY `idx_orders_fiscal_status` (`fiscal_status`),
  KEY `idx_orders_hdm_rseq` (`hdm_crn`, `hdm_rseq`),
  CONSTRAINT `order_fiscal_receipts_ibfk_1` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### 3.4 New Sidecar Table: `order_item_fiscal`
Replaces altering `order_items`. Stores the 0-based `rpid` and fiscal snapshot of each sold line item.
```sql
CREATE TABLE IF NOT EXISTS `order_item_fiscal` (
  `order_item_id` char(36) NOT NULL,
  `order_id` char(36) NOT NULL,
  `rpid` int NOT NULL,
  `product_id` char(36) DEFAULT NULL,
  `product_code` varchar(50) DEFAULT NULL,
  `product_name` varchar(255) DEFAULT NULL,
  `adg_code` varchar(20) DEFAULT NULL,
  `unit` varchar(50) DEFAULT NULL,
  `dep_id` int DEFAULT NULL,
  `discount_percent` decimal(5,2) NOT NULL DEFAULT '0.00',
  `discount_amount` decimal(10,2) NOT NULL DEFAULT '0.00',
  PRIMARY KEY (`order_item_id`),
  KEY `idx_order_item_fiscal_order` (`order_id`),
  CONSTRAINT `order_item_fiscal_ibfk_1` FOREIGN KEY (`order_item_id`) REFERENCES `order_items` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### 3.5 New Table: `hdm_returns`
```sql
CREATE TABLE IF NOT EXISTS `hdm_returns` (
  `id` char(36) NOT NULL,
  `order_id` char(36) DEFAULT NULL,
  `original_crn` varchar(32) NOT NULL,
  `original_rseq` bigint NOT NULL,
  `return_rseq` bigint DEFAULT NULL,
  `return_fiscal` varchar(64) DEFAULT NULL,
  `return_verification_number` varchar(32) DEFAULT NULL,
  `return_qr` text DEFAULT NULL,
  `cash_returned` decimal(10,2) NOT NULL DEFAULT '0.00',
  `card_returned` decimal(10,2) NOT NULL DEFAULT '0.00',
  `prepayment_returned` decimal(10,2) NOT NULL DEFAULT '0.00',
  `items_json` json DEFAULT NULL,
  `stock_restored` tinyint(1) NOT NULL DEFAULT '0',
  `hdm_time` bigint DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hdm_returns_order` (`order_id`),
  CONSTRAINT `hdm_returns_ibfk_1` FOREIGN KEY (`order_id`) REFERENCES `orders` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### 3.6 New Table: `hdm_logs`
```sql
CREATE TABLE IF NOT EXISTS `hdm_logs` (
  `id` char(36) NOT NULL,
  `order_id` char(36) DEFAULT NULL,
  `op_code` int NOT NULL,
  `seq` bigint DEFAULT NULL,
  `status_code` int DEFAULT NULL,
  `request_summary` json DEFAULT NULL,
  `response_summary` json DEFAULT NULL,
  `error_message` varchar(255) DEFAULT NULL,
  `duration_ms` int DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_hdm_logs_order` (`order_id`),
  KEY `idx_hdm_logs_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```
> **Security Rule:** Never store `HDM_PASSWORD`, `pin`, or Base64 `key` inside `hdm_logs.request_summary` / `response_summary`.

---

## 4. Backend Architecture & New Modules

### 4.1 Environment Configuration (`.env.example` & `.env`)
Add the following variables:
```env
HDM_ENABLED=false
HDM_HOST=127.0.0.1
HDM_PORT=10240
HDM_PASSWORD=DEV_HDM_PASS
HDM_CASHIER_ID=1
HDM_CASHIER_PIN=1234
HDM_PRINT_MODE=P
HDM_DEFAULT_DEP=1
HDM_DEFAULT_ADG_CODE=
HDM_DEFAULT_UNIT=հատ
HDM_USE_EXT_POS=true
HDM_DEFAULT_PAYMENT_SYSTEM=
HDM_TIMEOUT_MS=15000
```
- **Dev/Staging vs. Production:** In dev/staging, `.env` points `HDM_HOST=127.0.0.1` and `HDM_PORT=10240` (with dev credentials above) at the standalone HDM simulator (`dev/hdm-simulator/`). Switching to the real physical HDM only requires changing `.env` values (`HDM_HOST`, `HDM_PORT`, `HDM_PASSWORD`, `HDM_CASHIER_ID`, `HDM_CASHIER_PIN`)—zero mock branching in production POS code.

### 4.2 Service Layer (`services/hdm/`)
1. **`services/hdm/crypto.js`** *(shared by both `services/hdm/client.js` and `dev/hdm-simulator/`)*
   - `derivePasswordKey(password)`: Returns first 24 bytes of `SHA-256(password)`.
   - `encrypt3DesEcb(plaintextBuffer, key24)`: `crypto.createCipheriv("des-ede3", key24, null)` with PKCS7 auto-padding.
   - `decrypt3DesEcb(cipherBuffer, key24)`: `crypto.createDecipheriv("des-ede3", key24, null)`.

2. **`services/hdm/protocol.js`** *(shared by both `services/hdm/client.js` and `dev/hdm-simulator/`)*
   - Constants for `OP_CODES` (`1..16`), `MAGIC_BYTES` (`0xD5, 0x80, 0xD4, 0xB4, 0xD5, 0x84`), `PROTOCOL_VERSION = 5`, `MAX_REQUEST_BYTES = 51200`.
   - `encodeRequestFrame(opCode, encryptedPayload)`: Builds 12-byte header + payload, throws if > 50 KB.
   - `parseResponseHeader(headerBuf11)`: Extracts `{ protocolVersion, appVersion, statusCode, payloadLength }`.
   - `ERROR_CATALOG`: Maps all protocol error codes (`101..196`, `400..500`) to `{ messageHy, disconnectRequired, retryable }`.

3. **`services/hdm/client.js`**
   - Manages TCP socket connection, read buffering until full 11-byte header + `payloadLength` bytes arrive, and socket timeout (`HDM_TIMEOUT_MS`).
   - Serializes all commands through an async queue/mutex so `seq` is strictly monotonic and frames never interleave.
   - Automatically selects Key 1 (`opCode <= 2`) vs Key 2 (`opCode >= 3`).
   - Handles session state (`sessionKey`, `seq`, `cashierId`, `operators`, `departments`, `paymentSystems`, `lastConnectedAt`).
   - Automatically re-logs in if disconnected or session missing; on error `155`, triggers Op `14` (Sync).
   - Logs every call to `hdm_logs` (with sensitive fields redacted).

4. **`services/hdm/receiptBuilder.js`**
   - `round2(n)` and `round3(n)` using half-up rounding (`0.005 -> 0.01`, `0.004 -> 0.00`).
   - `sanitizeText(str, maxLen = 50)`: Normalizes and truncates to `<= 50` chars, stripping unsupported characters outside Armenian/Russian/English + standard punctuation.
   - `buildSalePayload(order, items, options)`:
     - Supports `mode: 1` (Simple), `mode: 2` (Products, default), `mode: 3` (Prepayment).
     - Omits `discount`, `discountType`, `additionalDiscount`, `additionalDiscountType` completely when zero (per manual page 14).
     - Validates `partnerTin` (`^\d{8}$` or `null`), `rrn` (12 chars if present), `terminalId` (8 chars if present), and `eMarks` (29–110 ASCII chars `33..126` + `0x1D`, escaping `"`, `\`, `\u001d`).
   - `buildReturnPayload(returnData)`: Builds Op `6` payload for full or partial (`returnItemList` with `rpid`, `quantity`) returns.

### 4.3 New API Router (`routes/hdm.js` mounted at `/v1/hdm`)
- `GET /v1/hdm/status`: Returns HDM enabled flag, active session state, device time (Op `12`), and printer mode (`P`/`R`).
- `GET /v1/hdm/meta`: Fetches operators, departments (Op `1`), and payment systems (Op `15`).
- `POST /v1/hdm/login` & `POST /v1/hdm/logout`: Operator shift login/logout (Op `2`, `3`).
- `POST /v1/hdm/sync`: Triggers Op `14` sync.
- `POST /v1/hdm/orders/:orderId/print`: Prints or retries a fiscal receipt for an existing order (`order_fiscal_receipts.fiscal_status IN ('pending', 'failed')` or creates a sidecar row if missing), and updates `order_fiscal_receipts` with fiscal metadata.
- `POST /v1/hdm/reprint-last`: Triggers Op `5` to reprint the last fiscal receipt.
- `GET /v1/hdm/receipt/:crn/:receiptId`: Fetches returnable receipt details via Op `10`.
- `POST /v1/hdm/returns`: Executes Op `6` return receipt, records in `hdm_returns`, updates `order_fiscal_receipts.fiscal_status = 'returned'` (for full returns), and optionally restores `instances.quantity`.
- `POST /v1/hdm/cash-io`: Executes Op `11` (cash in / cash out).
- `POST /v1/hdm/reports/print`: Executes Op `9` (`reportType: 1` X-report or `2` Z-report), validating that `endDate - startDate <= 2 months` (error `170`) and at most one filter (`deptId`, `cashierId`, or `transactionTypeId`, error `169`).
- `POST /v1/hdm/header-footer` & `POST /v1/hdm/logo`: Configures receipt header/footer (Op `7`) and 4-bit BMP logo (Op `8`).
- `GET /v1/hdm/logs`: Lists recent `hdm_logs` entries for troubleshooting.

### 4.4 Updates to Existing Routes
- **`server.js`**: Mount `app.use("/v1/hdm", require("./routes/hdm"));` and `app.get("/hdm", ...)` rendering `views/hdm.ejs`.
- **`routes/products.js`**: `LEFT JOIN product_fiscal_meta` on reads and `INSERT ... ON DUPLICATE KEY UPDATE` into `product_fiscal_meta` on create/update for `product_code`, `adg_code`, `unit`, `dep_id` (leaving `products` schema untouched).
- **`routes/instances.js`**: `LEFT JOIN product_fiscal_meta` in `GET /v1/instances` to include `product_code`, `adg_code`, `unit`, `dep_id` (with runtime defaults when `NULL`) so `views/sale.ejs` has them at checkout.
- **`routes/order.js`**:
  - Fix discount calculation: accept `discount_percent` and/or `discount_amount`, compute server-side `total` and `profit` with 2-decimal half-up rounding, and store the dram discount in `orders.discount` (backward-compatible with existing rows) while storing breakdown in `order_fiscal_receipts`.
  - Write `order_items` as before and insert per-line fiscal snapshots (`rpid`, `product_id`, `product_name`, `product_code`, `adg_code`, `unit`, `dep_id`, `discount_percent`, `discount_amount`) into `order_item_fiscal`.
  - **Transaction Safety:** Commit the MySQL transaction (creating `orders`, `order_items`, `order_fiscal_receipts` with `fiscal_status = printFiscal ? 'pending' : 'none'`, `order_item_fiscal`, and deducting `instances.quantity`) **before** opening a TCP connection to the HDM. Never hold a MySQL row lock open during network/printer I/O. Then call `hdmService.printOrder(orderId)` and update `order_fiscal_receipts` to `printed` or `failed`.
- **`routes/report.js`**:
  - `LEFT JOIN order_fiscal_receipts` when `type=sales&order_id=...` is requested. For orders with `hdm_fiscal` (especially in Printer Mode `R`), render a compliant fiscal receipt block containing: `hdm_taxpayer`, `hdm_address`, `hdm_tin` (ՀՎՀՀ), `hdm_crn` (ԳՀ), `hdm_sn`, `hdm_rseq` (ԿՀ), `hdm_fiscal` (Ֆիսկալ համար), `hdm_verification_number`, formatted `hdm_time`, `total`, `hdm_change`, and a scannable QR code image generated from `hdm_qr` (using `qrcode` npm package).

---

## 5. Dev/Staging Standalone HDM Simulator Server (`dev/hdm-simulator/`)

### 5.1 Purpose & Design Principle
A separate Node.js server (`node dev/hdm-simulator/server.js` / `npm run hdm:sim`) that emulates a real Armenian HDM machine over TCP using the exact v0.7.3 binary framing and 3DES-ECB protocol. This lets us test printing, cash/card/split charging, discounts, change calculation, reprints, full/partial refunds, cash in/out, X/Z reports, sync, and failure recovery end-to-end without physical hardware—while keeping the POS codebase completely free of mock branches.

### 5.2 File Layout
1. **`dev/hdm-simulator/server.js`**
   - Entry point starting both the **TCP HDM server** (default `127.0.0.1:10240`) and the **local Web Inspector/Control UI** (default `http://127.0.0.1:3001`).
2. **`dev/hdm-simulator/state.js`**
   - Persistent JSON state store (`dev/hdm-simulator/state.json`, gitignored) holding:
     - Virtual device identity (`crn`, `sn`, `tin`, `taxpayer`, `address`, `printMode`).
     - Operators, PINs, and departments (`list.c`, `list.d`), plus available payment systems (`PaymentSystems`).
     - Active session (`sessionKey`, `lastSeq`, `cashierId`), `rseq` counter, and issued receipts (with per-`rpid` returned quantities).
     - Cash-drawer balance, header/footer/logo configuration, and active fault-injection flags.
3. **`dev/hdm-simulator/handlers.js`**
   - Full implementation of all 16 HDM v0.7.3 op codes:
     - `1`: Operators & departments list.
     - `2`: Login (validates `password`, `cashier`, `pin`, generates 24-byte Base64 session key).
     - `3`: Logout (terminates session).
     - `4`: Print sale (`mode: 2`), simple (`mode: 1`), or prepayment (`mode: 3`) receipt with exact 2-decimal rounding, discount, and payment validation + QR string generation.
     - `5`: Reprint last receipt.
     - `6`: Full/partial return receipt with `158` (already returned), `174` (not found), `179` (partial payment must return in full), and `181` (invalid return qty) checks.
     - `7` / `8`: Configure receipt header/footer text and 4-bit BMP logo.
     - `9`: X (`1`) and Z (`2`) reports with `169` (multiple filters) and `170` (> 2-month range) validation.
     - `10`: Get returnable receipt details by `crn` + `receiptId`.
     - `11`: Cash in / Cash out (`isCashIn`).
     - `12`: Get device date & time.
     - `13`: Print receipt template.
     - `14`: Sync HDM device (clears forced `155` sync-required state).
     - `15`: Get available payment systems.
     - `16`: Validate single `eMark` code.
4. **`dev/hdm-simulator/inspector.js`** *(plus simple HTML UI)*
   - Local HTTP console (`http://127.0.0.1:3001`) providing:
     - **Virtual Thermal Receipt Tape:** Live rendered receipts, return slips, cash in/out slips, and X/Z reports.
     - **Live Protocol Log:** Request/response log showing op code, `seq`, status code, and decrypted JSON.
     - **Fault-Injection Toggles:** Force `145` (paper out), `155` (sync required), `164` (card terminal failure), `183` (invalid ADG), `403` (IP mismatch), `104` (seq error), artificial latency, or abrupt TCP disconnect; plus a **Reset Device State** button.

### 5.3 Production Isolation
- Never imported by `server.js`, never started by `setup.bat` or production PM2.
- `dev/hdm-simulator/state.json` is added to `.gitignore`.

---

## 6. Frontend / UI Changes (`views/*.ejs`)

1. **`views/products.ejs`**
   - Add form fields and edit-modal fields for:
     - Ապրանքի կոդ (`product_code`)
     - ԱՏԳ կոդ (`adg_code`)
     - Չափման միավոր (`unit`, e.g., `հատ`, `մետր`, `կգ`, `լիտր`, `տուփ`)
     - Բաժին (`dep_id`)
   - Show ADG / Unit / Dept badges or columns in the products table.

2. **`views/sale.ejs`**
   - Add a compact **Վճարում և ՀԴՄ (Payment & Fiscal)** section above `#confirm-order`:
     - Payment type: Կանխիկ (Cash), Անկանխիկ (Card), Համակցված (Split).
     - Cash amount (`paid_cash`) & Card amount (`paid_card`) inputs (auto-filled from `receipt-total` by default for fast 1-click cash checkout).
     - Optional Payment System dropdown (when `useExtPOS=false`) and Buyer TIN (`ՀՎՀՀ`, 8 digits).
     - Toggle: `Տպել ՀԴՄ կտրոն` (checked by default when `HDM_ENABLED=true`).
   - Update post-order SweetAlert modal:
     - Display fiscal status: `Ֆիսկալ՝ <hdm_fiscal>`, `ԿՀ՝ <hdm_rseq>`, `Մանրադրամ՝ <hdm_change>`.
     - If `fiscal_status === 'failed'`, display the Armenian error message and a **"Կրկին փորձել ՀԴՄ տպումը" (Retry HDM Print)** button calling `POST /v1/hdm/orders/:orderId/print`.
     - Keep `"Տպել"` link to `/v1/report?type=sales&order_id=${orderId}`.
   - Preserve existing keyboard-first Enter navigation (`setupFieldNavigation()`).

3. **`views/hdm.ejs` & `views/index.ejs`**
   - Add an `ՀԴՄ Կառավարում` button/tile on `views/index.ejs`.
   - Build `views/hdm.ejs` with cards/tabs for:
     - **Status & Shift:** Connection indicator, Device Time, Cashier Login/Logout, Sync (`Համաժամանակեցում`), Reprint Last Receipt.
     - **Returns (`Վերադարձ`):** Lookup by `CRN` + `Receipt ID` (Op `10`) or select from recent printed orders, choose full or partial item quantities, execute return (Op `6`) with optional stock restoration.
     - **Cash Operations (`Կանխիկի մուտք/ելք`):** Amount, In/Out toggle, description (Op `11`).
     - **Fiscal Reports (`X / Z Հաշվետվություններ`):** Print X or Z report (Op `9`) with optional single filter and 2-month range guard.
     - **Audit Log:** Recent `hdm_logs` table for diagnostics.

---

## 7. Phased Delivery Roadmap

- **Phase 0 — Prerequisites & Bug Fixes:**
  - Fix discount & profit math in `views/sale.ejs` and `routes/order.js`.
  - Add `utils/migrate.js` + `schema_migrations` table.
  - Verify Node 22 `des-ede3` 3DES-ECB cipher compatibility.
- **Phase 1A — Shared Protocol/Crypto & Standalone HDM Simulator:**
  - Implement `services/hdm/crypto.js`, `services/hdm/protocol.js`, and `dev/hdm-simulator/*` (`server.js`, `state.js`, `handlers.js`, `inspector.js`).
  - Add `"hdm:sim": "node dev/hdm-simulator/server.js"` to `package.json` and ignore `dev/hdm-simulator/state.json` in `.gitignore`.
- **Phase 1B — POS HDM Client & End-to-End Protocol Tests:**
  - Implement `services/hdm/client.js` and `services/hdm/receiptBuilder.js`.
  - Verify every op code (`1..16`) and error recovery flow against the running standalone simulator before touching physical hardware.
- **Phase 2 — Database & Product Fiscal Metadata:**
  - Create additive sidecar tables (`product_fiscal_meta`, `order_fiscal_receipts`, `order_item_fiscal`, `hdm_returns`, `hdm_logs`) — zero `ALTER TABLE` and zero backfill on existing production rows.
  - Update `routes/products.js`, `routes/instances.js`, and `views/products.ejs` to read/write `product_fiscal_meta` via `LEFT JOIN` + runtime defaults.
- **Phase 3 — Sale Flow & Fiscal Printing:**
  - Update `routes/order.js`, `routes/hdm.js` (print/retry), `views/sale.ejs`, and `routes/report.js` (Mode `R` QR receipt).
- **Phase 4 — Returns, Cash I/O, X/Z Reports & HDM Control Panel:**
  - Build `views/hdm.ejs`, `views/index.ejs` tile, and remaining `routes/hdm.js` endpoints (`5`, `6`, `7`, `8`, `9`, `10`, `11`, `14`).
- **Phase 5 — Optional Compliance Extensions:**
  - `eMarks` scanner input & Op `16` validation, Prepayment (`mode: 3`), and external POS terminal (`rrn`/`terminalId`) support.

---

## 8. Testing, CI/CD & Production Rollout Checklist

### 8.1 Automated Tests (`node --test`)
- `crypto.js`: Key derivation (24-byte SHA-256 prefix) and 3DES-ECB-PKCS7 round-trip against test vectors.
- `protocol.js`: 12-byte request header (`D5 80 D4 B4 D5 84 00 05 ...`), 50 KB limit enforcement, 11-byte response header parsing.
- `receiptBuilder.js`: Half-up rounding (`0.005 -> 0.01`, `0.004 -> 0.00`), 50-char UTF-8 truncation, zero-discount field omission, `partnerTin` & `eMarks` validation.
- Standalone simulator integration test: spin up `dev/hdm-simulator/` on an ephemeral port (`port: 0`) during `node --test` to verify `login -> print (mode 2) -> reprint -> return -> error 155 auto-sync -> logout`.

### 8.2 CI/CD Updates (`.github/workflows/ci-cd.yml`)
- Extend `ci` job to syntax-check `services/**/*.js`, `utils/**/*.js`, and `dev/hdm-simulator/*.js`, and run `node --test`.
- Extend `deploy` job on Windows to run `node utils/migrate.js` after `npm install --omit=dev` and before `npx pm2 restart shin-pos`.

### 8.3 Physical HDM Acceptance Checklist
1. Assign static LAN IPs to Windows POS PC and HDM; verify TCP connectivity on `HDM_HOST:HDM_PORT`.
2. Enable integration mode on HDM, whitelist POS PC IP, generate HDM password, and select Printer Mode (`P` or `R`).
3. Verify Op `1` returns active cashiers and departments; verify Op `2` login succeeds.
4. Print a test `mode: 2` sale receipt with a valid ADG code from `taxservice.am`, verify `hdm_fiscal` / `hdm_rseq` stored in `orders`.
5. Test paper-out / disconnect recovery (`145` / `155`) and retry button without duplicate stock deduction.
6. Test partial return (Op `10` + Op `6`) and X-report (Op `9`).

---

## 9. Open Decisions Needed Before Starting Phase 1

1. **Printer Mode (`P` vs `R`):** Will receipts be printed by the **HDM device's built-in printer (`P`)** or by an **external printer connected to the POS PC (`R`)**?
2. **Tax Regime & Departments:** Which tax regime(s) and department IDs (`dep`) are configured on your HDM (e.g., VAT `1`, VAT-exempt `2`, turnover tax `3`)?
3. **ADG Codes (`ԱՏԳ կոդեր`):** Do your building-material products use a few shared ADG codes (which we can assign by default/bulk), or do you have an Excel/CSV mapping per product?
4. **Card / Non-Cash Payments:** When customers pay by card, Idram, or Telcell, do you use the **HDM's built-in payment app (`useExtPOS: false`)** or a **separate bank POS terminal (`useExtPOS: true`)**?
5. **eMarks & Prepayments:** Do you sell any marked/excise goods requiring `eMarks` scanning or accept customer prepayments (`mode: 3`), or can those wait for Phase 5?

