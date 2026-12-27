-- Track whether an order deducted inventory so returns never restore non-deducted stock
ALTER TABLE `order_fiscal_receipts`
  ADD COLUMN `stock_deducted` tinyint(1) NOT NULL DEFAULT '1' AFTER `hdm_mode`;
