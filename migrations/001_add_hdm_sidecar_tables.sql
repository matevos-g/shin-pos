-- Strictly additive HDM sidecar tables (zero ALTER TABLE on existing production tables)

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

