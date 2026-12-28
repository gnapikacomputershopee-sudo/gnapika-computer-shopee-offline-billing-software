-- ==============================================================================
-- MIGRATION 009: HIGH-SPEED DATABASE INDEXES FOR INSTANT SEARCH & PAGINATION
-- Run this in Supabase SQL Editor for sub-5ms queries across large datasets
-- ==============================================================================

-- Enable pg_trgm extension for blazing-fast ILIKE '%query%' searches
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. Customers: Instant search by name, phone, alt_phone, gstin & sorted pagination
CREATE INDEX IF NOT EXISTS idx_customers_org_created ON customers (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customers_name_trgm ON customers USING gin (customer_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_customers_phone_trgm ON customers USING gin (phone_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_customers_altphone_trgm ON customers USING gin (alt_phone_number gin_trgm_ops);

-- 2. Invoices / Billing: Instant search & sorted pagination + due bill lookup
CREATE INDEX IF NOT EXISTS idx_invoices_org_date ON invoices (organization_id, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_org_due ON invoices (organization_id, balance_due, invoice_date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_num_trgm ON invoices USING gin (invoice_number gin_trgm_ops);

-- 3. Service Jobs: Instant search by ref, brand, model, status & sorted pagination
CREATE INDEX IF NOT EXISTS idx_services_org_created ON service_jobs (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_services_org_status_created ON service_jobs (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_services_ref_trgm ON service_jobs USING gin (service_ref_number gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_services_brand_trgm ON service_jobs USING gin (company_brand gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_services_model_trgm ON service_jobs USING gin (model gin_trgm_ops);

-- 4. Products & Inventory: Instant barcode/SKU/name search & sorted stock view
CREATE INDEX IF NOT EXISTS idx_products_org_created ON products (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_products_sku_trgm ON products USING gin (sku gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_barcodes_val_trgm ON product_barcodes USING gin (barcode_value gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_branch_products_stock ON branch_products (branch_id, current_stock ASC);

-- 5. Purchases & Quotations
CREATE INDEX IF NOT EXISTS idx_purchases_org_date ON purchase_receipts (organization_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_org_date ON quotations (organization_id, quotation_date DESC);
