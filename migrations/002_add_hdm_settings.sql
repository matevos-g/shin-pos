-- Strictly additive table for runtime HDM machine settings

CREATE TABLE IF NOT EXISTS `hdm_settings` (
  `id` tinyint NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT '0',
  `host` varchar(100) NOT NULL DEFAULT '127.0.0.1',
  `port` int NOT NULL DEFAULT '10240',
  `password` varchar(255) DEFAULT NULL,
  `cashier_id` int NOT NULL DEFAULT '1',
  `cashier_pin` varchar(64) DEFAULT NULL,
  `print_mode` varchar(4) NOT NULL DEFAULT 'P',
  `default_dep` int NOT NULL DEFAULT '1',
  `default_adg_code` varchar(20) DEFAULT NULL,
  `default_unit` varchar(50) NOT NULL DEFAULT 'հատ',
  `use_ext_pos` tinyint(1) NOT NULL DEFAULT '0',
  `default_payment_system` int DEFAULT '1',
  `timeout_ms` int NOT NULL DEFAULT '15000',
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

