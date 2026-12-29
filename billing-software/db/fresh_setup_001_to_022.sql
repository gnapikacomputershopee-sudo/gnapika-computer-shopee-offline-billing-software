-- Gnapika Desk Fresh Supabase Setup (001 through 022)
-- Run ONCE on a brand-new empty Supabase project in SQL Editor.
-- Verified cleanly against empty Postgres (PGlite).

-- ===== schema.sql =====
-- ===================================================
-- PHASE 1: Initial PostgreSQL Schema for Billing System
-- All tables scoped by organization_id and branch_id where required.
-- ===================================================

-- 1. Organization and access
CREATE TABLE organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, name)
);

CREATE TABLE user_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email VARCHAR(255) UNIQUE NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organization_memberships (
    user_profile_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL CHECK (role IN ('Owner', 'Admin')), -- Owner/Admin roles are organization-wide
    PRIMARY KEY (user_profile_id, organization_id)
);

CREATE TABLE branch_memberships (
    user_profile_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL CHECK (role IN ('Branch Manager', 'Cashier', 'Technician', 'Accountant')), -- Branch-specific roles
    PRIMARY KEY (user_profile_id, branch_id)
);

-- 2. Customer management
CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_name VARCHAR(255) NOT NULL,
    phone_number VARCHAR(50) UNIQUE, -- Unique across organization for easy lookup
    alt_phone_number VARCHAR(50),
    email VARCHAR(255),
    address TEXT,
    gstin VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE customer_addresses (
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    address_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    street TEXT,
    city VARCHAR(100),
    state VARCHAR(100),
    zip_code VARCHAR(20),
    -- Note: Customer record should hold primary address, this is for history/alternatives
    FOREIGN KEY (customer_id) REFERENCES customers(id)
);

-- 3. Product management
CREATE TABLE product_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    UNIQUE (organization_id, name)
);

CREATE TABLE products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    category_id UUID REFERENCES product_categories(id) ON DELETE SET NULL,
    sku VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE product_barcodes (
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    barcode_value VARCHAR(100) UNIQUE NOT NULL, -- EAN-13, UPC-A, etc.
    barcode_type VARCHAR(50) NOT NULL, -- e.g., 'EAN13', 'CODE128'
    PRIMARY KEY (product_id)
);

-- 4. Inventory (Branch-specific)
CREATE TABLE branch_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    current_stock NUMERIC(15, 3) NOT NULL DEFAULT 0.0,
    UNIQUE (branch_id, product_id)
);

CREATE TABLE inventory_balances (
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    balance NUMERIC(15, 3) NOT NULL,
    PRIMARY KEY (branch_id, product_id)
);

CREATE TABLE stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_change NUMERIC(15, 3) NOT NULL, -- Positive for in, negative for out
    movement_type VARCHAR(50) NOT NULL, -- e.g., 'RECEIPT', 'SALE', 'TRANSFER_OUT', 'ADJUSTMENT'
    source_ref_id UUID, -- e.g., PurchaseReceipt.id or Invoice.id
    recorded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE stock_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    source_branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    destination_branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    transfer_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(50) NOT NULL CHECK (status IN ('PENDING', 'DISPATCHED', 'RECEIVED', 'CANCELLED')),
    notes TEXT
);

CREATE TABLE stock_transfer_items (
    transfer_id UUID NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    PRIMARY KEY (transfer_id, product_id)
);

-- 5. Purchases
CREATE TABLE suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    contact_email VARCHAR(255),
    phone VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    receipt_number VARCHAR(100) UNIQUE NOT NULL,
    receipt_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(50) NOT NULL CHECK (status IN ('DRAFT', 'RECEIVED')),
    recorded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL
);

CREATE TABLE purchase_receipt_items (
    receipt_id UUID NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    purchase_price NUMERIC(10, 4) NOT NULL, -- Price paid to supplier
    gst_rate NUMERIC(5, 2) NOT NULL,
    PRIMARY KEY (receipt_id, product_id)
);

-- 6. Billing
CREATE TABLE invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    invoice_number VARCHAR(100) UNIQUE NOT NULL,
    invoice_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    due_date TIMESTAMPTZ,
    total_grand_amount NUMERIC(15, 2) NOT NULL, -- Final payable amount
    amount_paid NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
    balance_due NUMERIC(15, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL,
    invoice_snapshot JSONB NOT NULL, -- Snapshot of products, prices, tax rates at time of sale
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL
);

CREATE TABLE invoice_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    unit_price_snapshot NUMERIC(10, 4) NOT NULL,
    discount_applied NUMERIC(10, 2) NOT NULL,
    gst_rate_snapshot NUMERIC(5, 2) NOT NULL,
    taxable_amount NUMERIC(15, 2) NOT NULL,
    line_total NUMERIC(15, 2) NOT NULL
);

CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    invoice_id UUID REFERENCES invoices(id) ON DELETE RESTRICT,
    payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    amount NUMERIC(15, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL,
    transaction_ref VARCHAR(255)
);

-- 7. Services
CREATE TABLE service_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    service_ref_number VARCHAR(100) UNIQUE NOT NULL,
    device_type VARCHAR(100),
    company_brand VARCHAR(100),
    model VARCHAR(100),
    serial_number VARCHAR(100),
    problem_description TEXT NOT NULL,
    diagnosis TEXT,
    estimated_cost NUMERIC(15, 2),
    status VARCHAR(50) NOT NULL CHECK (status IN ('Received', 'Diagnosing', 'Waiting for Approval', 'Waiting for Parts', 'In Progress', 'Completed', 'Delivered', 'Cancelled')),
    assigned_technician_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    expected_completion_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE service_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_job_id UUID NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    status_changed_to VARCHAR(50) NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes TEXT
);

CREATE TABLE service_job_parts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_job_id UUID NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_consumed NUMERIC(15, 3) NOT NULL,
    unit_cost_at_time NUMERIC(10, 4) NOT NULL,
    selling_price_at_time NUMERIC(10, 4) NOT NULL,
    consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. System
CREATE TABLE audit_logs (
    id BIGSERIAL PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL, -- e.g., 'CUSTOMER_UPDATE', 'INVOICE_CREATE'
    entity_type VARCHAR(100),
    entity_id UUID,
    details JSONB,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE stored_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    storage_path TEXT NOT NULL, -- Path in Supabase Storage
    mime_type VARCHAR(100),
    uploaded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ===================================================
-- INDEXES AND CONSTRAINTS (To be verified later)
-- ===================================================
-- Indexing for search and lookups (e.g., phone_number, invoice_number, service_ref_number)
CREATE INDEX idx_customers_phone ON customers (phone_number);
CREATE INDEX idx_invoices_number ON invoices (invoice_number);
CREATE INDEX idx_services_ref ON service_jobs (service_ref_number);
CREATE INDEX idx_audit_logs_org ON audit_logs (organization_id);

-- NOTE: Row Level Security (RLS) policies must be applied per table in Supabase
-- based on organization_id and branch_id scoping BEFORE users access data.

-- ===== migrations/002_atomic_invoice_function.sql =====
-- db/migrations/002_atomic_invoice_function.sql
-- Atomic Invoice Creation with Inventory Deduction
-- This function ensures ACID compliance for billing operations.

CREATE OR REPLACE FUNCTION create_invoice_and_deduct_stock(
    p_organization_id UUID,
    p_branch_id UUID,
    p_customer_id UUID,
    p_items JSONB, -- Array of {product_id, quantity, unit_price, discount, gst_rate}
    p_totals JSONB, -- {grand_total, amount_paid, balance_due, payment_method, payment_details}
    p_created_by_user_id UUID
) RETURNS TABLE (invoice_id UUID, invoice_number VARCHAR) AS $$
DECLARE
    v_invoice_number VARCHAR;
    v_invoice_id UUID;
    v_item_record JSONB;
    v_product_id UUID;
    v_quantity NUMERIC;
    v_current_stock NUMERIC;
    v_invoice_snapshot JSONB := '[]'::jsonb;
    v_invoice_items_data JSONB := '[]'::jsonb;
BEGIN
    -- 1. Generate Invoice Number (e.g., INV-YYYYMMDD-XXXX)
    -- In production, use a sequence or atomic counter table
    v_invoice_number := 'INV-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    -- 2. Create Invoice Record (Status: ISSUED)
    INSERT INTO invoices (organization_id, branch_id, customer_id, invoice_number, invoice_date, total_grand_amount, amount_paid, balance_due, payment_method, invoice_snapshot, created_by_user_id)
    VALUES (p_organization_id, p_branch_id, p_customer_id, v_invoice_number, NOW(),
            (p_totals->>'grand_total')::NUMERIC, (p_totals->>'amount_paid')::NUMERIC, (p_totals->>'balance_due')::NUMERIC,
            p_totals->>'payment_method', v_invoice_snapshot, p_created_by_user_id)
    RETURNING id INTO v_invoice_id;

    -- 3. Loop through items, deduct stock, and create invoice_items
    FOR v_item_record IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item_record->>'product_id')::UUID;
        v_quantity := (v_item_record->>'quantity')::NUMERIC;

        -- 3a. Lock row and check stock (SELECT FOR UPDATE)
        SELECT current_stock INTO v_current_stock
        FROM branch_products
        WHERE branch_id = p_branch_id AND product_id = v_product_id
        FOR UPDATE;

        IF v_current_stock < v_quantity THEN
            RAISE EXCEPTION 'Insufficient stock for product % (Available: %, Required: %)', v_product_id, v_current_stock, v_quantity;
        END IF;

        -- 3b. Deduct Stock
        UPDATE branch_products
        SET current_stock = current_stock - v_quantity
        WHERE branch_id = p_branch_id AND product_id = v_product_id;

        -- 3c. Log Stock Movement
        INSERT INTO stock_movements (branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_by_user_id, recorded_at)
        VALUES (p_branch_id, v_product_id, -v_quantity, 'SALE', v_invoice_id, p_created_by_user_id, NOW());

        -- 3d. Build Invoice Item Snapshot
        v_invoice_items_data := v_invoice_items_data || jsonb_build_object(
            'invoice_id', v_invoice_id,
            'product_id', v_product_id,
            'quantity', v_quantity,
            'unit_price_snapshot', (v_item_record->>'unit_price')::NUMERIC,
            'discount_applied', (v_item_record->>'discount')::NUMERIC,
            'gst_rate_snapshot', (v_item_record->>'gst_rate')::NUMERIC,
            'taxable_amount', ( (v_item_record->>'quantity')::NUMERIC * (v_item_record->>'unit_price')::NUMERIC ) - (v_item_record->>'discount')::NUMERIC,
            'line_total', ( (v_item_record->>'quantity')::NUMERIC * (v_item_record->>'unit_price')::NUMERIC ) - (v_item_record->>'discount')::NUMERIC -- Simplified
        );
    END LOOP;

    -- 4. Insert Invoice Items
    INSERT INTO invoice_items (invoice_id, product_id, quantity, unit_price_snapshot, discount_applied, gst_rate_snapshot, taxable_amount, line_total)
    SELECT
        (elem->>'invoice_id')::UUID,
        (elem->>'product_id')::UUID,
        (elem->>'quantity')::NUMERIC,
        (elem->>'unit_price_snapshot')::NUMERIC,
        (elem->>'discount_applied')::NUMERIC,
        (elem->>'gst_rate_snapshot')::NUMERIC,
        (elem->>'taxable_amount')::NUMERIC,
        (elem->>'line_total')::NUMERIC
    FROM jsonb_array_elements(v_invoice_items_data) AS elem;

    -- 5. Record Payments
    IF (p_totals->>'amount_paid')::NUMERIC > 0 THEN
        INSERT INTO payments (organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref)
        VALUES (p_organization_id, v_invoice_id, NOW(), (p_totals->>'amount_paid')::NUMERIC, p_totals->>'payment_method', p_totals->>'transaction_ref');
    END IF;

    -- 6. Update Invoice Snapshot with final items (for PDF generation)
    UPDATE invoices SET invoice_snapshot = v_invoice_items_data WHERE id = v_invoice_id;

    RETURN QUERY SELECT v_invoice_id, v_invoice_number;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permission to the service role / authenticated users as needed
GRANT EXECUTE ON FUNCTION create_invoice_and_deduct_stock TO supabase_admin, authenticated;

-- ===== migrations/003_stock_functions.sql =====
-- db/migrations/003_stock_functions.sql
-- Helper functions for inventory management

-- Increment branch stock (for purchase receipts, returns)
CREATE OR REPLACE FUNCTION increment_branch_stock(
    p_branch_id UUID,
    p_product_id UUID,
    p_quantity NUMERIC
) RETURNS VOID AS $$
BEGIN
    INSERT INTO branch_products (branch_id, product_id, current_stock)
    VALUES (p_branch_id, p_product_id, p_quantity)
    ON CONFLICT (branch_id, product_id)
    DO UPDATE SET current_stock = branch_products.current_stock + p_quantity;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Decrement branch stock (for sales, transfers out, service consumption)
CREATE OR REPLACE FUNCTION decrement_branch_stock(
    p_branch_id UUID,
    p_product_id UUID,
    p_quantity NUMERIC
) RETURNS BOOLEAN AS $$
DECLARE
    v_current_stock NUMERIC;
BEGIN
    SELECT current_stock INTO v_current_stock
    FROM branch_products
    WHERE branch_id = p_branch_id AND product_id = p_product_id
    FOR UPDATE;

    IF v_current_stock < p_quantity THEN
        RETURN FALSE; -- Insufficient stock
    END IF;

    UPDATE branch_products
    SET current_stock = current_stock - p_quantity
    WHERE branch_id = p_branch_id AND product_id = p_product_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Stock Transfer Function (Atomic)
CREATE OR REPLACE FUNCTION process_stock_transfer(
    p_transfer_id UUID
) RETURNS VOID AS $$
DECLARE
    v_transfer_record RECORD;
    v_item_record RECORD;
    v_source_branch_id UUID;
    v_dest_branch_id UUID;
BEGIN
    -- Get transfer details
    SELECT * INTO v_transfer_record FROM stock_transfers WHERE id = p_transfer_id FOR UPDATE;

    IF v_transfer_record.status != 'DISPATCHED' THEN
        RAISE EXCEPTION 'Transfer not in DISPATCHED state';
    END IF;

    v_source_branch_id := v_transfer_record.source_branch_id;
    v_dest_branch_id := v_transfer_record.destination_branch_id;

    -- Process each item
    FOR v_item_record IN
        SELECT * FROM stock_transfer_items WHERE transfer_id = p_transfer_id
    LOOP
        -- 1. Deduct from source branch
        PERFORM decrement_branch_stock(v_source_branch_id, v_item_record.product_id, v_item_record.quantity);

        -- Log source movement
        INSERT INTO stock_movements (branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_at)
        VALUES (v_source_branch_id, v_item_record.product_id, -v_item_record.quantity, 'TRANSFER_OUT', p_transfer_id, NOW());

        -- 2. Add to destination branch
        PERFORM increment_branch_stock(v_dest_branch_id, v_item_record.product_id, v_item_record.quantity);

        -- Log destination movement
        INSERT INTO stock_movements (branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_at)
        VALUES (v_dest_branch_id, v_item_record.product_id, v_item_record.quantity, 'TRANSFER_IN', p_transfer_id, NOW());
    END LOOP;

    -- Update transfer status
    UPDATE stock_transfers SET status = 'RECEIVED' WHERE id = p_transfer_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION increment_branch_stock TO supabase_admin, authenticated;
GRANT EXECUTE ON FUNCTION decrement_branch_stock TO supabase_admin, authenticated;
GRANT EXECUTE ON FUNCTION process_stock_transfer TO supabase_admin, authenticated;

-- ===== migrations/004_add_accessories_to_service_jobs.sql =====
-- db/migrations/004_add_accessories_to_service_jobs.sql
-- Add accessories column to service_jobs table to store intake accessories given by customer

ALTER TABLE service_jobs ADD COLUMN IF NOT EXISTS accessories TEXT;

-- ===== migrations/005_quotations_table.sql =====
-- db/migrations/005_quotations_table.sql
-- Table to store Quotations / Estimations
-- Run this in the Supabase SQL Editor to create the dedicated quotations table.

CREATE TABLE IF NOT EXISTS quotations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    quotation_number VARCHAR(100) NOT NULL,
    quotation_name VARCHAR(255) NOT NULL,
    company_name VARCHAR(255) NOT NULL,
    company_address TEXT,
    company_state VARCHAR(100),
    company_gstin VARCHAR(50),
    consignee_name VARCHAR(255),
    consignee_address TEXT,
    consignee_state VARCHAR(100),
    quotation_date DATE NOT NULL DEFAULT CURRENT_DATE,
    total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    taxable_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    cgst_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    sgst_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    igst_amount NUMERIC(15, 2) NOT NULL DEFAULT 0.00,
    status VARCHAR(50) NOT NULL DEFAULT 'Issued',
    quotation_snapshot JSONB NOT NULL,
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for searching quotations and filtering by company
CREATE INDEX IF NOT EXISTS idx_quotations_org ON quotations (organization_id);
CREATE INDEX IF NOT EXISTS idx_quotations_company ON quotations (organization_id, company_name);
CREATE INDEX IF NOT EXISTS idx_quotations_num ON quotations (quotation_number);
CREATE INDEX IF NOT EXISTS idx_quotations_date ON quotations (quotation_date DESC);

-- ===== migrations/006_attendance_and_expenses.sql =====
-- db/migrations/006_attendance_and_expenses.sql
-- Tables for Staff Attendance and Daily Expenses Tracker

-- 1. Staff Attendance Table
CREATE TABLE IF NOT EXISTS staff_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_profile_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    attendance_date DATE NOT NULL DEFAULT CURRENT_DATE,
    status VARCHAR(20) NOT NULL CHECK (status IN ('Present', 'Absent', 'Half Day', 'Leave')),
    check_in_time VARCHAR(20),
    check_out_time VARCHAR(20),
    notes TEXT,
    recorded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, user_profile_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_org_date ON staff_attendance (organization_id, attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_user ON staff_attendance (user_profile_id, attendance_date);

-- 2. Daily Expenses Table
CREATE TABLE IF NOT EXISTS daily_expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
    reason VARCHAR(255) NOT NULL,
    cost NUMERIC(15, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL DEFAULT 'Cash',
    category VARCHAR(100) DEFAULT 'General',
    notes TEXT,
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_org_date ON daily_expenses (organization_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON daily_expenses (organization_id, category);

-- ===== migrations/007_crm_expansion.sql =====
-- db/migrations/007_crm_expansion.sql
-- Complete CRM Expansion for Gnapika Computer Services
-- Tables: Leads/Pipeline, Customer Activities, AMC Contracts, Customer Devices

-- 1. CRM Leads & Sales Inquiry Pipeline
CREATE TABLE IF NOT EXISTS crm_leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
    title VARCHAR(255) NOT NULL,
    contact_name VARCHAR(255) NOT NULL,
    contact_phone VARCHAR(50) NOT NULL,
    contact_email VARCHAR(255),
    company_name VARCHAR(255),
    source VARCHAR(50) NOT NULL DEFAULT 'Walk-in' CHECK (source IN ('Walk-in', 'Phone Call', 'WhatsApp', 'Quotation Inquiry', 'Reference', 'Website', 'Other')),
    status VARCHAR(50) NOT NULL DEFAULT 'New Lead' CHECK (status IN ('New Lead', 'Contacted', 'Quote Sent', 'Negotiation', 'Won', 'Lost')),
    estimated_value NUMERIC(15, 2) NOT NULL DEFAULT 0,
    expected_close_date DATE,
    notes TEXT,
    lost_reason TEXT,
    assigned_staff_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    converted_invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
    converted_service_id UUID REFERENCES service_jobs(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_leads_org_status ON crm_leads (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_crm_leads_phone ON crm_leads (contact_phone);

-- 2. Customer Interactions & Follow-Up Reminders
CREATE TABLE IF NOT EXISTS crm_activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID REFERENCES customers(id) ON DELETE CASCADE,
    lead_id UUID REFERENCES crm_leads(id) ON DELETE SET NULL,
    activity_type VARCHAR(50) NOT NULL DEFAULT 'Note' CHECK (activity_type IN ('Call', 'Meeting', 'WhatsApp', 'Note', 'Email', 'Shop Visit')),
    summary VARCHAR(255) NOT NULL,
    details TEXT,
    follow_up_date DATE,
    follow_up_time VARCHAR(20),
    follow_up_status VARCHAR(20) DEFAULT 'Pending' CHECK (follow_up_status IN ('Pending', 'Completed', 'Cancelled')),
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_act_org_cust ON crm_activities (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_crm_act_followup ON crm_activities (organization_id, follow_up_date, follow_up_status);

-- 3. Annual Maintenance Contracts (AMC) Tracker
CREATE TABLE IF NOT EXISTS amc_contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    contract_number VARCHAR(50) NOT NULL,
    contract_title VARCHAR(255) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    contract_value NUMERIC(15, 2) NOT NULL DEFAULT 0,
    billing_frequency VARCHAR(50) DEFAULT 'Annual' CHECK (billing_frequency IN ('Annual', 'Half-Yearly', 'Quarterly', 'Monthly')),
    service_visits_allowed INT NOT NULL DEFAULT 4,
    service_visits_completed INT NOT NULL DEFAULT 0,
    covered_devices_count INT NOT NULL DEFAULT 1,
    covered_devices_details TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Expiring Soon', 'Expired', 'Renewed', 'Terminated')),
    payment_status VARCHAR(50) DEFAULT 'Paid' CHECK (payment_status IN ('Paid', 'Partial', 'Due')),
    terms_and_conditions TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_amc_org_status ON amc_contracts (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_amc_end_date ON amc_contracts (organization_id, end_date);

-- 4. Customer Devices & Hardware Assets
CREATE TABLE IF NOT EXISTS customer_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    device_type VARCHAR(50) NOT NULL,
    brand VARCHAR(100) NOT NULL,
    model VARCHAR(100),
    serial_number VARCHAR(100),
    configuration_specs TEXT,
    purchase_date DATE,
    warranty_expiry_date DATE,
    warranty_type VARCHAR(50) DEFAULT 'Shop Warranty' CHECK (warranty_type IN ('Shop Warranty', 'Manufacturer Warranty', 'AMC Covered', 'Out of Warranty', 'Extended Warranty')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_org_cust ON customer_devices (organization_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_devices_serial ON customer_devices (serial_number);

-- 5. Customer Profile Enhancements (Safe ALTER TABLE)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'customer_type') THEN
        ALTER TABLE customers ADD COLUMN customer_type VARCHAR(50) DEFAULT 'Retail Walk-in';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'credit_limit') THEN
        ALTER TABLE customers ADD COLUMN credit_limit NUMERIC(15, 2) DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'credit_period_days') THEN
        ALTER TABLE customers ADD COLUMN credit_period_days INT DEFAULT 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'primary_contact_person') THEN
        ALTER TABLE customers ADD COLUMN primary_contact_person VARCHAR(255);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'tags') THEN
        ALTER TABLE customers ADD COLUMN tags TEXT[] DEFAULT '{}';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'customers' AND column_name = 'crm_notes') THEN
        ALTER TABLE customers ADD COLUMN crm_notes TEXT;
    END IF;
END $$;

-- ===== migrations/008_customer_portal_and_requests.sql =====
-- Migration: 008_customer_portal_and_requests.sql
-- Description: Customer service bookings, quotation requests, and real-time chat

-- 1. Customer Service Requests (Home Service & Store Service)
CREATE TABLE IF NOT EXISTS public.customer_service_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    request_number VARCHAR(50) UNIQUE NOT NULL,
    service_type VARCHAR(20) NOT NULL CHECK (service_type IN ('home', 'store')),
    customer_name VARCHAR(255) NOT NULL,
    phone_number VARCHAR(20) NOT NULL,
    alt_phone_number VARCHAR(20),
    email VARCHAR(255),
    address TEXT,
    device_type VARCHAR(100),
    brand VARCHAR(100),
    model VARCHAR(100),
    preferred_date DATE NOT NULL,
    preferred_time_slot VARCHAR(50) NOT NULL,
    problem_description TEXT NOT NULL,
    voice_note_url TEXT,
    image_urls TEXT[] DEFAULT '{}',
    status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed')),
    rejection_reason TEXT,
    assigned_technician_id UUID,
    assigned_technician_name VARCHAR(255),
    converted_service_job_id UUID REFERENCES public.service_jobs(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Customer Quotation Requests (Sent directly to Owner)
CREATE TABLE IF NOT EXISTS public.customer_quotation_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL,
    request_number VARCHAR(50) UNIQUE NOT NULL,
    customer_name VARCHAR(255) NOT NULL,
    phone_number VARCHAR(20) NOT NULL,
    email VARCHAR(255),
    company_name VARCHAR(255),
    category VARCHAR(100) NOT NULL DEFAULT 'General',
    requirements_description TEXT NOT NULL,
    budget_range VARCHAR(100),
    urgency VARCHAR(50) DEFAULT 'Normal',
    reference_image_urls TEXT[] DEFAULT '{}',
    status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'reviewed', 'quoted', 'rejected')),
    owner_reply TEXT,
    quoted_amount NUMERIC(12, 2),
    converted_quotation_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Live Chat Messages (for accepted service requests)
CREATE TABLE IF NOT EXISTS public.service_request_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES public.customer_service_requests(id) ON DELETE CASCADE,
    sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('customer', 'team')),
    sender_name VARCHAR(255) NOT NULL,
    message_text TEXT,
    image_url TEXT,
    audio_url TEXT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for lightning fast lookups
CREATE INDEX IF NOT EXISTS idx_csr_org_status ON public.customer_service_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_csr_phone ON public.customer_service_requests(phone_number);
CREATE INDEX IF NOT EXISTS idx_cqr_org_status ON public.customer_quotation_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_cqr_phone ON public.customer_quotation_requests(phone_number);
CREATE INDEX IF NOT EXISTS idx_srm_request_id ON public.service_request_messages(request_id);

-- ===== migrations/009_performance_indexes.sql =====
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

-- ===== migrations/010_replay_safe_pos_invoices.sql =====
-- Serialize invoice numbering within this shop and commit the sale and its effects together.
CREATE OR REPLACE FUNCTION public.commit_pos_invoice(
    p_invoice_id uuid,
    p_organization_id uuid,
    p_user_id uuid,
    p_customer_id uuid,
    p_branch_id uuid,
    p_issued_at timestamptz,
    p_invoice_snapshot jsonb,
    p_transaction_ref text
) RETURNS public.invoices
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    saved public.invoices;
    item record;
    branch uuid;
    fiscal_year integer;
    prefix text;
    next_number bigint;
    subtotal numeric := 0;
    tax numeric;
    total numeric;
    paid numeric;
    service_charge numeric;
    method text := p_invoice_snapshot->>'payment_method';
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('pos:' || p_organization_id::text, 0));
    SELECT * INTO saved FROM public.invoices WHERE id = p_invoice_id;
    IF FOUND THEN
        IF saved.organization_id <> p_organization_id
            OR saved.created_by_user_id IS DISTINCT FROM p_user_id
            OR saved.invoice_snapshot->'request' IS DISTINCT FROM p_invoice_snapshot THEN
            RAISE EXCEPTION 'Invoice ID is already assigned to another sale' USING ERRCODE = '23505';
        END IF;
        RETURN saved;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND organization_id = p_organization_id)
        OR NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = p_user_id AND organization_id = p_organization_id) THEN
        RAISE EXCEPTION 'Select a customer and staff profile belonging to this shop' USING ERRCODE = '22023';
    END IF;

    IF p_branch_id IS NOT NULL THEN
        SELECT id INTO branch FROM public.branches WHERE id = p_branch_id AND organization_id = p_organization_id;
        IF branch IS NULL THEN
            RAISE EXCEPTION 'Select a branch belonging to this shop' USING ERRCODE = '22023';
        END IF;
    ELSE
        SELECT id INTO branch FROM public.branches WHERE organization_id = p_organization_id
        ORDER BY created_at, id LIMIT 1;
        IF branch IS NULL THEN
            INSERT INTO public.branches (organization_id, name) VALUES (p_organization_id, 'Main Branch')
            ON CONFLICT (organization_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id INTO branch;
        END IF;
    END IF;

    FOR item IN
        SELECT * FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = item.product_id AND organization_id = p_organization_id) THEN
            RAISE EXCEPTION 'An invoice product no longer exists in this shop' USING ERRCODE = '22023';
        END IF;
        subtotal := subtotal + greatest(0, item.quantity * item.unit_price - item.discount);
    END LOOP;

    service_charge := (p_invoice_snapshot->>'service_charge')::numeric;
    subtotal := round(subtotal + service_charge, 2);
    tax := 2 * round(subtotal * 0.09, 2);
    total := subtotal + tax;
    paid := least(total, round(COALESCE((p_invoice_snapshot->>'amount_paid')::numeric, total), 2));
    fiscal_year := extract(year FROM p_issued_at AT TIME ZONE 'Asia/Kolkata')::integer
        - CASE WHEN extract(month FROM p_issued_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END;
    prefix := format('GCS%s-%s/', to_char(fiscal_year % 100, 'FM00'), to_char((fiscal_year + 1) % 100, 'FM00'));
    -- The existing invoice number column is unique across all shops.
    PERFORM pg_advisory_xact_lock(hashtextextended('invoice-series:' || prefix, 0));
    SELECT COALESCE(max(substring(invoice_number FROM length(prefix) + 1)::bigint), 0) + 1
    INTO next_number
    FROM public.invoices WHERE invoice_number ~ ('^' || prefix || '[0-9]{1,16}$');

    INSERT INTO public.invoices (
        id, organization_id, branch_id, customer_id, invoice_number, invoice_date,
        total_grand_amount, amount_paid, balance_due, payment_method, invoice_snapshot, created_by_user_id
    ) VALUES (
        p_invoice_id, p_organization_id, branch, p_customer_id, prefix || next_number, p_issued_at,
        total, paid, total - paid, method,
        p_invoice_snapshot || jsonb_build_object('request', p_invoice_snapshot, 'subtotal', subtotal,
            'gst_amount', tax, 'grand_total', total, 'amount_paid', paid, 'balance_due', total - paid),
        p_user_id
    ) RETURNING * INTO saved;

    FOR item IN
        SELECT *, greatest(0, quantity * unit_price - discount) AS taxable
        FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
        ORDER BY product_id
    LOOP
        INSERT INTO public.invoice_items (
            invoice_id, product_id, quantity, unit_price_snapshot, discount_applied,
            gst_rate_snapshot, taxable_amount, line_total
        ) VALUES (saved.id, item.product_id, item.quantity, item.unit_price, item.discount, 18,
            item.taxable, round(item.taxable + 2 * round(item.taxable * 0.09, 2), 2));

        INSERT INTO public.branch_products (branch_id, product_id, current_stock)
        VALUES (branch, item.product_id, -item.quantity)
        ON CONFLICT (branch_id, product_id) DO UPDATE
            SET current_stock = branch_products.current_stock + EXCLUDED.current_stock;

        INSERT INTO public.stock_movements (
            branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_by_user_id, recorded_at
        ) VALUES (branch, item.product_id, -item.quantity, 'SALE', saved.id, p_user_id, p_issued_at);
    END LOOP;

    IF paid > 0 THEN
        INSERT INTO public.payments (
            organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref
        ) VALUES (p_organization_id, saved.id, p_issued_at, paid, method, p_transaction_ref);
    END IF;
    RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    TO service_role;

-- ===== migrations/011_offline_terminal_series.sql =====
-- Reserve unique terminal series so a paired device can issue final numbers offline.
CREATE TABLE public.pos_terminals (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    staff_id uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    sequence_number integer GENERATED ALWAYS AS IDENTITY (MAXVALUE 65535) UNIQUE,
    series text GENERATED ALWAYS AS (upper(lpad(to_hex(sequence_number), 4, '0'))) STORED UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pos_terminals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_terminals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.pos_terminals TO service_role;

CREATE OR REPLACE FUNCTION public.commit_pos_invoice(
    p_invoice_id uuid,
    p_organization_id uuid,
    p_user_id uuid,
    p_customer_id uuid,
    p_branch_id uuid,
    p_issued_at timestamptz,
    p_invoice_snapshot jsonb,
    p_transaction_ref text
) RETURNS public.invoices
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    saved public.invoices;
    item record;
    branch uuid;
    fiscal_year integer;
    prefix text;
    next_number bigint;
    terminal_id uuid := (p_invoice_snapshot->>'terminal_id')::uuid;
    issued_number text := p_invoice_snapshot->>'invoice_number';
    terminal_series text;
    subtotal numeric := 0;
    tax numeric;
    total numeric;
    paid numeric;
    service_charge numeric;
    method text := p_invoice_snapshot->>'payment_method';
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('pos:' || p_organization_id::text, 0));
    SELECT * INTO saved FROM public.invoices WHERE id = p_invoice_id;
    IF FOUND THEN
        IF saved.organization_id <> p_organization_id
            OR saved.created_by_user_id IS DISTINCT FROM p_user_id
            OR saved.invoice_snapshot->'request' IS DISTINCT FROM p_invoice_snapshot THEN
            RAISE EXCEPTION 'Invoice ID is already assigned to another sale' USING ERRCODE = '23505';
        END IF;
        RETURN saved;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND organization_id = p_organization_id)
        OR NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = p_user_id AND organization_id = p_organization_id) THEN
        RAISE EXCEPTION 'Select a customer and staff profile belonging to this shop' USING ERRCODE = '22023';
    END IF;

    IF p_branch_id IS NOT NULL THEN
        SELECT id INTO branch FROM public.branches WHERE id = p_branch_id AND organization_id = p_organization_id;
        IF branch IS NULL THEN
            RAISE EXCEPTION 'Select a branch belonging to this shop' USING ERRCODE = '22023';
        END IF;
    ELSE
        SELECT id INTO branch FROM public.branches WHERE organization_id = p_organization_id
        ORDER BY created_at, id LIMIT 1;
        IF branch IS NULL THEN
            INSERT INTO public.branches (organization_id, name) VALUES (p_organization_id, 'Main Branch')
            ON CONFLICT (organization_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id INTO branch;
        END IF;
    END IF;

    FOR item IN
        SELECT * FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = item.product_id AND organization_id = p_organization_id) THEN
            RAISE EXCEPTION 'An invoice product no longer exists in this shop' USING ERRCODE = '22023';
        END IF;
        subtotal := subtotal + greatest(0, item.quantity * item.unit_price - item.discount);
    END LOOP;

    service_charge := (p_invoice_snapshot->>'service_charge')::numeric;
    subtotal := round(subtotal + service_charge, 2);
    tax := 2 * round(subtotal * 0.09, 2);
    total := subtotal + tax;
    paid := least(total, round(COALESCE((p_invoice_snapshot->>'amount_paid')::numeric, total), 2));
    fiscal_year := extract(year FROM p_issued_at AT TIME ZONE 'Asia/Kolkata')::integer
        - CASE WHEN extract(month FROM p_issued_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END;
    IF terminal_id IS NOT NULL OR issued_number IS NOT NULL THEN
        SELECT series INTO terminal_series FROM public.pos_terminals
        WHERE id = terminal_id AND organization_id = p_organization_id AND staff_id = p_user_id;
        IF terminal_series IS NULL OR issued_number IS NULL THEN
            RAISE EXCEPTION 'The offline billing terminal is not assigned to this account' USING ERRCODE = '22023';
        END IF;
        prefix := format('G%s%s/%s/', to_char(fiscal_year % 100, 'FM00'),
            to_char((fiscal_year + 1) % 100, 'FM00'), terminal_series);
        IF issued_number !~ ('^' || prefix || '[0-9]{5}$') OR right(issued_number, 5) = '00000' THEN
            RAISE EXCEPTION 'The invoice number is outside the terminal series for this fiscal year'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        prefix := format('GCS%s-%s/', to_char(fiscal_year % 100, 'FM00'), to_char((fiscal_year + 1) % 100, 'FM00'));
        PERFORM pg_advisory_xact_lock(hashtextextended('invoice-series:' || prefix, 0));
        SELECT COALESCE(max(substring(invoice_number FROM length(prefix) + 1)::bigint), 0) + 1
        INTO next_number
        FROM public.invoices WHERE invoice_number ~ ('^' || prefix || '[0-9]{1,16}$');
        issued_number := prefix || next_number;
    END IF;

    INSERT INTO public.invoices (
        id, organization_id, branch_id, customer_id, invoice_number, invoice_date,
        total_grand_amount, amount_paid, balance_due, payment_method, invoice_snapshot, created_by_user_id
    ) VALUES (
        p_invoice_id, p_organization_id, branch, p_customer_id, issued_number, p_issued_at,
        total, paid, total - paid, method,
        p_invoice_snapshot || jsonb_build_object('request', p_invoice_snapshot, 'subtotal', subtotal,
            'gst_amount', tax, 'grand_total', total, 'amount_paid', paid, 'balance_due', total - paid),
        p_user_id
    ) RETURNING * INTO saved;

    FOR item IN
        SELECT *, greatest(0, quantity * unit_price - discount) AS taxable
        FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
        ORDER BY product_id
    LOOP
        INSERT INTO public.invoice_items (
            invoice_id, product_id, quantity, unit_price_snapshot, discount_applied,
            gst_rate_snapshot, taxable_amount, line_total
        ) VALUES (saved.id, item.product_id, item.quantity, item.unit_price, item.discount, 18,
            item.taxable, round(item.taxable + 2 * round(item.taxable * 0.09, 2), 2));

        INSERT INTO public.branch_products (branch_id, product_id, current_stock)
        VALUES (branch, item.product_id, -item.quantity)
        ON CONFLICT (branch_id, product_id) DO UPDATE
            SET current_stock = branch_products.current_stock + EXCLUDED.current_stock;

        INSERT INTO public.stock_movements (
            branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_by_user_id, recorded_at
        ) VALUES (branch, item.product_id, -item.quantity, 'SALE', saved.id, p_user_id, p_issued_at);
    END LOOP;

    IF paid > 0 THEN
        INSERT INTO public.payments (
            organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref
        ) VALUES (p_organization_id, saved.id, p_issued_at, paid, method, p_transaction_ref);
    END IF;
    RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    TO service_role;

-- ===== migrations/012_accounts.sql =====
-- Accounting postings reuse the transaction records in the billing app.
CREATE TABLE public.account_vouchers (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    recorded_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    voucher_date date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('Journal','Receipt','Payment','Contra')),
    memo text NOT NULL CHECK (length(trim(memo)) BETWEEN 1 AND 255),
    debit_account text NOT NULL CHECK (debit_account IN
        ('CASH','BANK','AR','AP','SALES','GST_OUT','GST_IN','PURCHASES','EXPENSE','CAPITAL','CLEARING','COGS','INVENTORY')),
    credit_account text NOT NULL CHECK (credit_account IN
        ('CASH','BANK','AR','AP','SALES','GST_OUT','GST_IN','PURCHASES','EXPENSE','CAPITAL','CLEARING','COGS','INVENTORY')),
    amount numeric(15,2) NOT NULL CHECK (amount > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (debit_account <> credit_account)
);
CREATE INDEX ON public.account_vouchers (organization_id, voucher_date);
ALTER TABLE public.account_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_vouchers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.account_vouchers TO service_role;

CREATE VIEW public.account_postings AS
WITH sale AS (
    SELECT i.id, i.organization_id, (i.invoice_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        i.invoice_number, i.total_grand_amount AS total, i.amount_paid, i.customer_id,
        CASE WHEN COALESCE(i.invoice_snapshot->>'gst_amount','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN least(i.total_grand_amount, round((i.invoice_snapshot->>'gst_amount')::numeric, 2))
            ELSE 0 END AS tax
    FROM public.invoices i
    WHERE i.total_grand_amount > 0
), pay AS (
    SELECT p.id, s.organization_id, (p.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        s.invoice_number, s.customer_id, p.amount,
        CASE WHEN lower(trim(p.payment_method)) = 'cash' THEN 'CASH'
            WHEN lower(trim(p.payment_method)) IN ('bank', 'bank transfer', 'upi', 'card', 'cheque', 'neft', 'rtgs', 'imps')
                THEN 'BANK' ELSE 'CLEARING' END AS account
    FROM public.payments p JOIN sale s ON s.id = p.invoice_id AND s.organization_id = p.organization_id
    WHERE p.amount > 0
), paid_without_entry AS (
    SELECT s.*, greatest(s.amount_paid - coalesce(has_payment.total, 0), 0) AS difference
    FROM sale s LEFT JOIN LATERAL (
        SELECT sum(amount) AS total FROM public.payments
        WHERE invoice_id = s.id AND organization_id = s.organization_id AND amount > 0
    ) has_payment ON true
    WHERE s.amount_paid > 0
), purchase AS (
    SELECT r.id, r.organization_id, (r.receipt_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        r.receipt_number, r.supplier_id,
        CASE WHEN COALESCE(snapshot.totals->>'grand_total','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN round((snapshot.totals->>'grand_total')::numeric, 2) ELSE coalesce(nullif((to_jsonb(r)->>'total_amount')::numeric,0), line_totals.total, 0) END AS total,
        CASE WHEN COALESCE(snapshot.totals->>'taxable_total','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN round((snapshot.totals->>'taxable_total')::numeric, 2) ELSE line_totals.taxable END AS taxable
    FROM public.purchase_receipts r LEFT JOIN LATERAL (
        SELECT details->'totals' AS totals FROM public.audit_logs
        WHERE entity_id = r.id AND organization_id = r.organization_id AND action = 'CREATE_PURCHASE_INVOICE'
        ORDER BY "timestamp" DESC LIMIT 1
    ) snapshot ON true LEFT JOIN LATERAL (
        SELECT round(sum(quantity * purchase_price),2) AS taxable,
            round(sum(quantity * purchase_price * (1 + gst_rate / 100)),2) AS total
        FROM public.purchase_receipt_items WHERE receipt_id = r.id
    ) line_totals ON true
    WHERE r.status = 'RECEIVED'
), expense AS (
    SELECT id, organization_id, expense_date, reason, cost,
        CASE WHEN lower(trim(payment_method)) = 'cash' THEN 'CASH'
            WHEN lower(trim(payment_method)) IN ('bank', 'bank transfer', 'upi', 'card', 'cheque', 'neft', 'rtgs', 'imps')
                THEN 'BANK' ELSE 'CLEARING' END AS account
    FROM public.daily_expenses WHERE cost > 0
)
SELECT s.organization_id, s.posted_on, 'Sale'::text AS kind, s.id AS source_id, s.invoice_number::text AS reference,
    s.customer_id AS party_id, line.account AS account, line.debit::numeric AS debit, line.credit::numeric AS credit
FROM sale s CROSS JOIN LATERAL (VALUES ('AR',s.total,0),('SALES',0,s.total - s.tax),('GST_OUT',0,s.tax)) line(account,debit,credit)
WHERE line.debit > 0 OR line.credit > 0
UNION ALL
SELECT p.organization_id,p.posted_on,'Collection',p.id,p.invoice_number,p.customer_id,line.account,line.debit,line.credit
FROM pay p CROSS JOIN LATERAL (VALUES (p.account,p.amount,0),('AR',0,p.amount)) line(account,debit,credit)
UNION ALL
SELECT p.organization_id,p.posted_on,'Legacy collection',p.id,p.invoice_number,p.customer_id,line.account,line.debit,line.credit
FROM paid_without_entry p CROSS JOIN LATERAL (VALUES ('CLEARING',p.difference,0),('AR',0,p.difference)) line(account,debit,credit)
WHERE p.difference > 0
UNION ALL
SELECT r.organization_id,r.posted_on,'Purchase',r.id,r.receipt_number,r.supplier_id,line.account,line.debit,line.credit
FROM purchase r CROSS JOIN LATERAL (
    VALUES ('PURCHASES', least(coalesce(r.taxable,r.total),r.total),0),
           ('GST_IN', greatest(r.total - coalesce(r.taxable,r.total),0),0),('AP',0,r.total)
) line(account,debit,credit)
WHERE r.total > 0 AND (line.debit > 0 OR line.credit > 0)
UNION ALL
SELECT e.organization_id,e.expense_date,'Expense',e.id,e.reason,NULL,line.account,line.debit,line.credit
FROM expense e CROSS JOIN LATERAL (VALUES ('EXPENSE',e.cost,0),(e.account,0,e.cost)) line(account,debit,credit)
UNION ALL
SELECT v.organization_id,v.voucher_date,v.kind,v.id,v.memo,NULL,line.account,line.debit,line.credit
FROM public.account_vouchers v CROSS JOIN LATERAL (
    VALUES (v.debit_account,v.amount,0),(v.credit_account,0,v.amount)
) line(account,debit,credit);

REVOKE ALL ON public.account_postings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_postings TO service_role;

CREATE FUNCTION public.account_trial_balance(p_organization uuid, p_from date, p_to date)
RETURNS TABLE (account text, opening numeric, debit numeric, credit numeric, closing numeric)
LANGUAGE sql STABLE SET search_path = public, pg_temp
AS $$
  SELECT p.account,
    coalesce(sum(p.debit - p.credit) FILTER (WHERE p.posted_on < p_from),0),
    coalesce(sum(p.debit) FILTER (WHERE p.posted_on >= p_from),0),
    coalesce(sum(p.credit) FILTER (WHERE p.posted_on >= p_from),0),
    sum(p.debit - p.credit)
  FROM public.account_postings p
  WHERE p.organization_id = p_organization AND p.posted_on <= p_to
  GROUP BY p.account ORDER BY p.account
$$;
REVOKE ALL ON FUNCTION public.account_trial_balance(uuid,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_trial_balance(uuid,date,date) TO service_role;

-- ===== migrations/013_private_shop_tables.sql =====
-- Operational and customer-app records are accessed by scoped Next.js server routes.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'organizations','branches','user_profiles','organization_memberships','branch_memberships',
    'customers','customer_addresses','product_categories','products','product_barcodes',
    'branch_products','inventory_balances','stock_movements','stock_transfers','stock_transfer_items',
    'suppliers','purchase_receipts','purchase_receipt_items','invoices','invoice_items','payments',
    'service_jobs','service_status_history','service_job_parts','audit_logs','stored_documents',
    'quotations','staff_attendance','daily_expenses','customer_devices','amc_contracts',
    'crm_leads','crm_activities','customer_service_requests','customer_quotation_requests','service_request_messages'
  ]
  LOOP
    IF to_regclass('public.' || relation) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', relation);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'create_invoice_and_deduct_stock','increment_branch_stock','decrement_branch_stock','process_stock_transfer'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

-- ===== migrations/014_invoice_collections.sql =====
CREATE FUNCTION public.collect_invoice_payment(
    p_payment_id uuid, p_invoice_id uuid, p_organization_id uuid, p_requested_amount numeric,
    p_payment_method text, p_transaction_ref text, p_payment_date timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
    bill public.invoices;
    entry public.payments;
    amount numeric(15,2);
    was_new boolean := false;
BEGIN
    SELECT * INTO bill FROM public.invoices
    WHERE id = p_invoice_id AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found.' USING ERRCODE = 'P0002'; END IF;

    SELECT * INTO entry FROM public.payments WHERE id = p_payment_id;
    IF FOUND THEN
        IF entry.invoice_id IS DISTINCT FROM bill.id OR entry.organization_id <> p_organization_id THEN
            RAISE EXCEPTION 'Payment ID is already in use.' USING ERRCODE = '23505';
        END IF;
    ELSE
        IF bill.balance_due <= 0 THEN
            RAISE EXCEPTION 'This invoice is already paid.' USING ERRCODE = '22023';
        END IF;
        amount := least(bill.balance_due, round(p_requested_amount, 2));
        IF amount <= 0 THEN RAISE EXCEPTION 'Enter a positive payment amount.' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.payments (id, organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref)
        VALUES (p_payment_id, p_organization_id, bill.id, coalesce(p_payment_date, now()), amount,
            coalesce(p_payment_method, bill.payment_method, 'Cash'), p_transaction_ref)
        RETURNING * INTO entry;
        UPDATE public.invoices SET amount_paid = amount_paid + amount, balance_due = balance_due - amount
        WHERE id = bill.id RETURNING * INTO bill;
        was_new := true;
    END IF;

    RETURN jsonb_build_object(
        'invoice', to_jsonb(bill) || jsonb_build_object('customers',
            (SELECT to_jsonb(selected) FROM (
                SELECT id, customer_name, phone_number, email, address, gstin
                FROM public.customers WHERE id = bill.customer_id
            ) selected)),
        'payments', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY payment_date,id)
            FROM public.payments p WHERE invoice_id = bill.id AND organization_id = p_organization_id), '[]'::jsonb),
        'amount', entry.amount,
        'new_amount_paid', bill.amount_paid,
        'new_balance_due', bill.balance_due,
        'created', was_new
    );
END $$;
REVOKE ALL ON FUNCTION public.collect_invoice_payment(uuid, uuid, uuid, numeric, text, text, timestamptz)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collect_invoice_payment(uuid, uuid, uuid, numeric, text, text, timestamptz)
    TO service_role;

-- ===== migrations/015_desktop_backups.sql =====
CREATE TABLE public.desktop_backup_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
    token_hash bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_backup_at timestamptz,
    last_version bigint NOT NULL DEFAULT -1,
    revoked_at timestamptz
);
CREATE TABLE public.desktop_backup_snapshots (
    device_id uuid NOT NULL REFERENCES public.desktop_backup_devices(id) ON DELETE CASCADE,
    version bigint NOT NULL,
    payload text NOT NULL CHECK (length(payload) BETWEEN 1 AND 8388608),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, version)
);
ALTER TABLE public.desktop_backup_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desktop_backup_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_backup_devices, public.desktop_backup_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.desktop_backup_devices TO service_role;
GRANT SELECT ON public.desktop_backup_snapshots TO service_role;

CREATE FUNCTION public.save_desktop_backup(p_device_id uuid, p_token text, p_version bigint, p_payload text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    device public.desktop_backup_devices;
    accepted_at timestamptz := now();
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_version IS NULL OR p_version < 0
        OR p_payload IS NULL OR length(p_payload) NOT BETWEEN 1 AND 8388608 THEN
        RAISE EXCEPTION 'Invalid backup request' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO device FROM public.desktop_backup_devices
    WHERE id = p_device_id AND revoked_at IS NULL
        AND token_hash = sha256(convert_to(p_token,'UTF8'))
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;
    IF p_version <= device.last_version THEN
        IF EXISTS (SELECT 1 FROM public.desktop_backup_snapshots
            WHERE device_id=p_device_id AND version=p_version AND payload=p_payload) THEN
            RETURN device.last_backup_at;
        END IF;
        RAISE EXCEPTION 'Backup sequence is out of date. Pair the restored desktop again.' USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.desktop_backup_snapshots (device_id,version,payload)
    VALUES (p_device_id,p_version,p_payload);
    DELETE FROM public.desktop_backup_snapshots WHERE device_id=p_device_id AND version IN (
        SELECT version FROM public.desktop_backup_snapshots WHERE device_id=p_device_id
        ORDER BY version DESC OFFSET 3
    );
    UPDATE public.desktop_backup_devices SET last_backup_at=accepted_at,last_version=p_version WHERE id=p_device_id;
    RETURN accepted_at;
END $$;
REVOKE ALL ON FUNCTION public.save_desktop_backup(uuid,text,bigint,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_desktop_backup(uuid,text,bigint,text) TO anon, authenticated;

-- ===== migrations/016_online_records.sql =====
BEGIN;

-- Serialize changes within each shop so a reconnecting reader cannot skip a late commit.
CREATE TABLE public.shop_sync_state (
    organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 0
);
CREATE TABLE public.shop_sync_records (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    kind text NOT NULL,
    record_id uuid NOT NULL,
    revision bigint NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    record jsonb,
    PRIMARY KEY (organization_id, kind, record_id),
    UNIQUE (organization_id, revision)
);
ALTER TABLE public.shop_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_sync_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_sync_state, public.shop_sync_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shop_sync_state TO service_role;

CREATE FUNCTION public.capture_shop_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    entry jsonb;
    shop uuid;
    version bigint;
BEGIN
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN
        RETURN NULL;
    END IF;
    entry := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    shop := (entry->>'organization_id')::uuid;
    -- An organization deletion also cascades to the entire sync cache.
    IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = shop) THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND OLD.organization_id <> NEW.organization_id THEN
        RAISE EXCEPTION 'A synced record cannot be moved to a different organization.' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.shop_sync_state(organization_id, revision) VALUES (shop, 1)
    ON CONFLICT (organization_id) DO UPDATE SET revision = public.shop_sync_state.revision + 1
    RETURNING revision INTO version;
    INSERT INTO public.shop_sync_records(organization_id,kind,record_id,revision,record)
    VALUES (shop,TG_TABLE_NAME,(entry->>'id')::uuid,version,CASE WHEN TG_OP='DELETE' THEN NULL ELSE entry END)
    ON CONFLICT (organization_id,kind,record_id)
    DO UPDATE SET revision=excluded.revision,updated_at=now(),record=excluded.record;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_shop_record() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    relation text;
    snapshot text[] := ARRAY[]::text[];
BEGIN
    FOREACH relation IN ARRAY ARRAY['invoices','payments','customers','products','suppliers','purchase_receipts',
        'service_jobs','quotations','staff_attendance','daily_expenses','account_vouchers','stock_transfers']
    LOOP
        EXECUTE format('CREATE TRIGGER sync_shop_record AFTER INSERT OR UPDATE OR DELETE ON public.%I
            FOR EACH ROW EXECUTE FUNCTION public.capture_shop_record()',relation);
        snapshot := array_append(snapshot,format('SELECT organization_id, %L AS kind, id, to_jsonb(t) AS record FROM public.%I t',relation,relation));
    END LOOP;
    EXECUTE 'INSERT INTO public.shop_sync_records(organization_id,kind,record_id,revision,record)
        SELECT organization_id,kind,id,row_number() OVER (PARTITION BY organization_id ORDER BY kind,id),record FROM ('
        || array_to_string(snapshot,' UNION ALL ') || ') AS initial';
    INSERT INTO public.shop_sync_state(organization_id,revision)
    SELECT organization_id,max(revision) FROM public.shop_sync_records GROUP BY organization_id;
END $$;

CREATE FUNCTION public.pull_shop_records(p_device_id uuid,p_token text,p_after bigint DEFAULT 0)
RETURNS TABLE(kind text,record_id uuid,revision bigint,updated_at timestamptz,record jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    shop uuid;
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_after IS NULL OR p_after < 0 THEN
        RAISE EXCEPTION 'Invalid sync request' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT item.kind,item.record_id,item.revision,item.updated_at,item.record
    FROM public.shop_sync_records item WHERE item.organization_id=shop AND item.revision>p_after
    ORDER BY item.revision LIMIT 75;
END $$;
REVOKE ALL ON FUNCTION public.pull_shop_records(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_shop_records(uuid,text,bigint) TO anon, authenticated;

COMMIT;

-- ===== migrations/017_desktop_sales_sync.sql =====
BEGIN;
CREATE TABLE public.desktop_synced_invoices (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_number text NOT NULL CHECK (length(invoice_number) BETWEEN 1 AND 100),
    bill_date date NOT NULL,
    customer_name text NOT NULL,
    search_text text NOT NULL,
    total_paise bigint NOT NULL CHECK (total_paise >= 0),
    paid_paise bigint NOT NULL CHECK (paid_paise BETWEEN 0 AND total_paise),
    revision bigint NOT NULL CHECK (revision > 0),
    invoice jsonb NOT NULL,
    payments jsonb NOT NULL,
    PRIMARY KEY (organization_id, source_id, invoice_id)
);
CREATE INDEX desktop_synced_invoice_date ON public.desktop_synced_invoices(organization_id,bill_date DESC,invoice_id);
ALTER TABLE public.desktop_synced_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_synced_invoices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.desktop_synced_invoices TO service_role;

CREATE FUNCTION public.push_desktop_sales(p_device_id uuid,p_token text,p_source_id uuid,p_sales jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    shop uuid;
    entry jsonb;
    sent integer := 0;
    changed integer;
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_source_id IS NULL
        OR jsonb_typeof(p_sales) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid desktop sales batch' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(p_sales) NOT BETWEEN 1 AND 16 OR octet_length(p_sales::text) > 5000000 THEN
        RAISE EXCEPTION 'Desktop sales batch exceeds its limit' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;

    FOR entry IN SELECT value FROM jsonb_array_elements(p_sales)
    LOOP
        IF jsonb_typeof(entry->'invoice') IS DISTINCT FROM 'object'
            OR jsonb_typeof(entry->'payments') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid desktop invoice or payment list' USING ERRCODE='22023';
        END IF;
        INSERT INTO public.desktop_synced_invoices
            (organization_id,source_id,invoice_id,invoice_number,bill_date,customer_name,search_text,total_paise,paid_paise,revision,invoice,payments)
        VALUES (shop,p_source_id,(entry->'invoice'->>'id')::uuid,entry->'invoice'->>'number',
            (entry->'invoice'->>'date')::date,entry->'invoice'->>'customer',
            concat_ws(' ',entry->'invoice'->>'number',entry->'invoice'->>'customer',
                entry->'invoice'->>'phone',entry->'invoice'->>'billReference'),
            (entry->'invoice'->>'total')::bigint,(entry->'invoice'->>'paid')::bigint,
            (entry->>'revision')::bigint,entry->'invoice',entry->'payments')
        ON CONFLICT (organization_id,source_id,invoice_id) DO UPDATE SET
            paid_paise=excluded.paid_paise,revision=excluded.revision,invoice=excluded.invoice,payments=excluded.payments,
            bill_date=excluded.bill_date,invoice_number=excluded.invoice_number,customer_name=excluded.customer_name,
            search_text=excluded.search_text,total_paise=excluded.total_paise
        WHERE public.desktop_synced_invoices.revision < excluded.revision;
        GET DIAGNOSTICS changed=ROW_COUNT;
        sent:=sent+changed;
    END LOOP;

    IF sent>0 THEN
        INSERT INTO public.shop_sync_state(organization_id,revision) VALUES (shop,1)
        ON CONFLICT (organization_id) DO UPDATE SET revision=public.shop_sync_state.revision+1;
    END IF;
    RETURN sent;
END $$;
REVOKE ALL ON FUNCTION public.push_desktop_sales(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_desktop_sales(uuid,text,uuid,jsonb) TO anon, authenticated;
COMMIT;

-- ===== migrations/018_billing_register.sql =====
BEGIN;
CREATE VIEW public.billing_register WITH (security_invoker = true) AS
SELECT i.organization_id, i.id::text AS id, NULL::uuid AS desktop_source_id,
       i.invoice_number, i.invoice_date::date AS invoice_date,
       i.total_grand_amount, i.amount_paid, i.balance_due, i.payment_method,
       CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id',c.id,'customer_name',c.customer_name,
           'phone_number',c.phone_number,'email',c.email) END AS customers,
       concat_ws(' ',i.invoice_number,c.customer_name,c.phone_number,c.alt_phone_number) AS search_text
FROM public.invoices i
LEFT JOIN public.customers c ON c.id=i.customer_id AND c.organization_id=i.organization_id
UNION ALL
SELECT d.organization_id, d.invoice_id::text, d.source_id, d.invoice_number, d.bill_date,
       d.total_paise::numeric/100, d.paid_paise::numeric/100, (d.total_paise-d.paid_paise)::numeric/100,
       (d.invoice->>'method')::text,
       jsonb_build_object('customer_name',d.customer_name,'phone_number',d.invoice->>'phone','email',d.invoice->>'email'),
       d.search_text
FROM public.desktop_synced_invoices d;
REVOKE ALL ON public.billing_register FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.billing_register TO service_role;

CREATE FUNCTION public.billing_register_totals(p_org uuid)
RETURNS TABLE(invoice_count bigint, due_count bigint, billed numeric, paid numeric, due numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public, pg_temp
AS $$
    SELECT count(*), count(*) FILTER (WHERE balance_due>0), coalesce(sum(total_grand_amount),0),
           coalesce(sum(amount_paid),0), coalesce(sum(balance_due),0)
    FROM public.billing_register WHERE organization_id=p_org
$$;
REVOKE ALL ON FUNCTION public.billing_register_totals(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_register_totals(uuid) TO service_role;
COMMIT;

-- ===== migrations/019_customer_product_sync.sql =====
BEGIN;
ALTER TABLE public.customers ADD COLUMN desktop_company text;
ALTER TABLE public.products ADD COLUMN catalog_details jsonb NOT NULL DEFAULT '{}';
CREATE TABLE public.desktop_catalog_links (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('customers','products')),
    local_id uuid NOT NULL,
    cloud_id uuid NOT NULL,
    local_revision bigint NOT NULL,
    PRIMARY KEY (organization_id,source_id,kind,local_id)
);
ALTER TABLE public.desktop_catalog_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_catalog_links FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.catalog_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT regexp_replace(regexp_replace(lower(coalesce(value,'')), '[[:space:]().+-]', '', 'g'),
        '^(91|0)([0-9]{10})$', '\2')
$$;

-- Reflect native website barcode/category changes in the same product change feed.
CREATE FUNCTION public.refresh_catalog_product(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
    UPDATE public.products p SET catalog_details = jsonb_set(jsonb_set(p.catalog_details,'{barcode}',
        coalesce((SELECT to_jsonb(b.barcode_value) FROM public.product_barcodes b WHERE b.product_id=p.id LIMIT 1),'null')),
        '{category}',coalesce((SELECT to_jsonb(c.name) FROM public.product_categories c WHERE c.id=p.category_id),'""'))
    WHERE p.id=p_id
$$;
REVOKE ALL ON FUNCTION public.refresh_catalog_product(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.capture_catalog_barcode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    PERFORM public.refresh_catalog_product(CASE WHEN TG_OP='DELETE' THEN OLD.product_id ELSE NEW.product_id END);
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_catalog_barcode() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER capture_catalog_barcode AFTER INSERT OR UPDATE OR DELETE ON public.product_barcodes
FOR EACH ROW EXECUTE FUNCTION public.capture_catalog_barcode();
SELECT public.refresh_catalog_product(p.id) FROM public.products p;

CREATE FUNCTION public.push_desktop_catalog(p_device_id uuid,p_token text,p_source_id uuid,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    shop uuid;
    entry jsonb;
    fields jsonb;
    answers jsonb := '[]';
    object_kind text;
    local_key uuid;
    remote_key uuid;
    category_key uuid;
    branch_key uuid;
    linked boolean;
    matching uuid[];
    version bigint;
    seen bigint;
    phone text;
    alternate text;
    barcode text;
    category text;
    item_code text;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 OR p_source_id IS NULL OR jsonb_typeof(p_entries) IS DISTINCT FROM 'array'
        OR jsonb_array_length(p_entries) NOT BETWEEN 1 AND 25 OR octet_length(p_entries::text)>300000 THEN
        RAISE EXCEPTION 'Invalid desktop catalog batch' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(shop::text, 719));
    FOR entry IN SELECT value FROM jsonb_array_elements(p_entries)
    LOOP
        object_kind:=entry->>'kind';
        local_key:=(entry->>'id')::uuid;
        seen:=(entry->>'revision')::bigint;
        fields:=entry->'fields';
        IF object_kind IS NULL OR object_kind NOT IN ('customers','products') OR local_key IS NULL
            OR seen IS NULL OR seen<1 OR jsonb_typeof(fields) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'Invalid desktop catalog record' USING ERRCODE='22023';
        END IF;
        SELECT cloud_id,local_revision INTO remote_key,version FROM public.desktop_catalog_links
        WHERE organization_id=shop AND source_id=p_source_id AND kind=object_kind AND local_id=local_key;
        linked:=FOUND;
        IF linked AND version>=seen THEN
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'cloudId',remote_key,'revision',seen));
            CONTINUE;
        END IF;
        IF NOT linked AND entry->>'cloudId' IS NOT NULL THEN
            remote_key:=(entry->>'cloudId')::uuid;
            linked:=true;
        END IF;
        BEGIN
            IF object_kind='customers' THEN
                phone:=nullif(fields->>'phone','');
                alternate:=nullif(fields->>'altPhone','');
                IF NOT linked THEN
                    SELECT array_agg(id) INTO matching FROM public.customers c WHERE c.organization_id=shop AND
                        (c.id=local_key OR (coalesce(phone,alternate) IS NOT NULL AND
                          (nullif(public.catalog_phone(c.phone_number),'') IN (public.catalog_phone(phone),public.catalog_phone(alternate)) OR
                           nullif(public.catalog_phone(c.alt_phone_number),'') IN (public.catalog_phone(phone),public.catalog_phone(alternate)))) OR
                         (nullif(fields->>'email','') IS NOT NULL AND lower(c.email)=lower(fields->>'email')));
                    IF cardinality(matching)>1 THEN RAISE EXCEPTION 'Multiple customers match' USING ERRCODE='23505'; END IF;
                    remote_key:=matching[1];
                END IF;
                IF remote_key IS NULL THEN
                    INSERT INTO public.customers(id,organization_id,customer_name,phone_number,alt_phone_number,email,address,gstin,
                        desktop_company,customer_type,primary_contact_person,crm_notes,credit_limit,credit_period_days)
                    VALUES (local_key,shop,fields->>'name',phone,alternate,nullif(fields->>'email',''),nullif(fields->>'address',''),
                        nullif(fields->>'gstin',''),nullif(fields->>'company',''),nullif(fields->>'type',''),nullif(fields->>'contact',''),
                        nullif(fields->>'notes',''),(fields->>'creditLimit')::numeric/100,(fields->>'creditDays')::int)
                    RETURNING id INTO remote_key;
                ELSE
                    UPDATE public.customers SET
                        customer_name=CASE WHEN linked THEN fields->>'name' ELSE customer_name END,
                        phone_number=CASE WHEN linked THEN phone ELSE coalesce(phone_number,phone) END,
                        alt_phone_number=CASE WHEN linked THEN alternate ELSE coalesce(alt_phone_number,alternate) END,
                        email=coalesce(CASE WHEN NOT linked THEN nullif(email,'') END,nullif(fields->>'email','')),
                        address=coalesce(CASE WHEN NOT linked THEN nullif(address,'') END,nullif(fields->>'address','')),
                        gstin=coalesce(CASE WHEN NOT linked THEN nullif(gstin,'') END,nullif(fields->>'gstin','')),
                        desktop_company=coalesce(CASE WHEN NOT linked THEN desktop_company END,nullif(fields->>'company','')),
                        customer_type=coalesce(CASE WHEN NOT linked THEN customer_type END,nullif(fields->>'type','')),
                        primary_contact_person=coalesce(CASE WHEN NOT linked THEN primary_contact_person END,nullif(fields->>'contact','')),
                        crm_notes=coalesce(CASE WHEN NOT linked THEN crm_notes END,nullif(fields->>'notes','')),
                        credit_limit=coalesce(CASE WHEN NOT linked THEN nullif(credit_limit,0) END,(fields->>'creditLimit')::numeric/100),
                        credit_period_days=coalesce(CASE WHEN NOT linked THEN nullif(credit_period_days,0) END,(fields->>'creditDays')::int)
                    WHERE organization_id=shop AND id=remote_key;
                    IF NOT FOUND THEN RAISE EXCEPTION 'Linked customer was removed' USING ERRCODE='23505'; END IF;
                END IF;
            ELSE
                item_code:=fields->>'sku';
                barcode:=nullif(fields->>'barcode','');
                category:=nullif(fields->>'category','');
                category_key:=NULL;
                IF NOT linked THEN
                    SELECT array_agg(p.id) INTO matching FROM public.products p WHERE p.organization_id=shop AND
                        (p.id=local_key OR lower(p.sku)=lower(item_code) OR EXISTS
                           (SELECT 1 FROM public.product_barcodes b WHERE b.product_id=p.id AND lower(b.barcode_value)=lower(barcode)));
                    IF cardinality(matching)>1 THEN RAISE EXCEPTION 'Multiple products match' USING ERRCODE='23505'; END IF;
                    remote_key:=matching[1];
                END IF;
                IF category IS NOT NULL THEN
                    INSERT INTO public.product_categories(organization_id,name) VALUES(shop,category)
                    ON CONFLICT (organization_id,name) DO NOTHING;
                    SELECT id INTO category_key FROM public.product_categories WHERE organization_id=shop AND name=category;
                END IF;
                fields:=fields-ARRAY['id','name','description','sku','barcode','category','stock'];
                IF remote_key IS NULL THEN
                    INSERT INTO public.products(id,organization_id,name,sku,description,category_id,catalog_details)
                    VALUES(local_key,shop,entry->'fields'->>'name',item_code,nullif(entry->'fields'->>'description',''),category_key,fields)
                    RETURNING id INTO remote_key;
                ELSE
                    UPDATE public.products SET
                        name=CASE WHEN linked THEN entry->'fields'->>'name' ELSE name END,
                        sku=CASE WHEN linked THEN item_code ELSE products.sku END,
                        description=coalesce(CASE WHEN NOT linked THEN nullif(description,'') END,nullif(entry->'fields'->>'description','')),
                        category_id=coalesce(CASE WHEN NOT linked THEN category_id END,category_key),
                        catalog_details=CASE WHEN linked THEN catalog_details||fields ELSE fields||catalog_details END
                    WHERE organization_id=shop AND id=remote_key;
                    IF NOT FOUND THEN RAISE EXCEPTION 'Linked product was removed' USING ERRCODE='23505'; END IF;
                END IF;
                IF linked THEN
                    IF barcode IS NULL THEN DELETE FROM public.product_barcodes WHERE product_id=remote_key;
                    ELSE
                        UPDATE public.product_barcodes SET barcode_value=barcode WHERE product_id=remote_key AND barcode_value<>barcode;
                    END IF;
                END IF;
                IF barcode IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.product_barcodes WHERE product_id=remote_key) THEN
                    INSERT INTO public.product_barcodes(product_id,barcode_value,barcode_type) VALUES(remote_key,barcode,'CODE128');
                END IF;
                PERFORM public.refresh_catalog_product(remote_key);
                SELECT id INTO branch_key FROM public.branches WHERE organization_id=shop ORDER BY id LIMIT 1;
                IF branch_key IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.branch_products WHERE product_id=remote_key) THEN
                    INSERT INTO public.branch_products(branch_id,product_id,current_stock) VALUES(branch_key,remote_key,0)
                    ON CONFLICT (branch_id,product_id) DO NOTHING;
                END IF;
            END IF;
            INSERT INTO public.desktop_catalog_links VALUES (shop,p_source_id,object_kind,local_key,remote_key,seen)
            ON CONFLICT (organization_id,source_id,kind,local_id) DO UPDATE SET local_revision=excluded.local_revision;
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'cloudId',remote_key,'revision',seen));
        EXCEPTION WHEN unique_violation OR data_exception OR check_violation OR not_null_violation THEN
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'revision',seen,'conflict',true));
        END;
    END LOOP;
    RETURN answers;
END $$;
REVOKE ALL ON FUNCTION public.push_desktop_catalog(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_desktop_catalog(uuid,text,uuid,jsonb) TO anon, authenticated;
COMMIT;

-- ===== migrations/020_shop_business_records.sql =====
BEGIN;
CREATE TABLE public.shop_business_records (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source text NOT NULL,
  source_label text NOT NULL,
  kind text NOT NULL,
  record_key text NOT NULL,
  record_group text NOT NULL,
  source_revision bigint NOT NULL,
  revision bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  record jsonb,
  search_text text GENERATED ALWAYS AS (record::text || ' ' || source_label) STORED,
  PRIMARY KEY (organization_id,source,kind,record_key),
  UNIQUE (organization_id,revision)
);
CREATE INDEX shop_business_group ON public.shop_business_records(organization_id,record_group,revision DESC) WHERE record IS NOT NULL;
CREATE INDEX shop_business_website_key ON public.shop_business_records(kind,record_key) WHERE source='website';
ALTER TABLE public.shop_business_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_business_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shop_business_records TO service_role;

CREATE FUNCTION public.put_business_record(p_shop uuid,p_source text,p_label text,p_kind text,p_key text,p_group text,
    p_source_revision bigint,p_record jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
  next_revision bigint;
  previous public.shop_business_records%ROWTYPE;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=p_shop) THEN RETURN 0; END IF;
  INSERT INTO public.shop_sync_state(organization_id,revision) VALUES(p_shop,0) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.shop_sync_state WHERE organization_id=p_shop FOR UPDATE;
  SELECT * INTO previous FROM public.shop_business_records
  WHERE organization_id=p_shop AND source=p_source AND kind=p_kind AND record_key=p_key;
  IF FOUND AND ((p_source<>'website' AND previous.source_revision>=p_source_revision)
      OR (p_source='website' AND previous.record IS NOT DISTINCT FROM p_record)) THEN RETURN 0; END IF;
  UPDATE public.shop_sync_state SET revision=revision+1 WHERE organization_id=p_shop RETURNING revision INTO next_revision;
  INSERT INTO public.shop_business_records(organization_id,source,source_label,kind,record_key,record_group,source_revision,revision,updated_at,record) VALUES
    (p_shop,p_source,p_label,p_kind,p_key,p_group,p_source_revision,next_revision,now(),p_record)
  ON CONFLICT (organization_id,source,kind,record_key) DO UPDATE SET
    record=excluded.record,source_label=excluded.source_label,record_group=excluded.record_group,
    source_revision=excluded.source_revision,revision=excluded.revision,updated_at=excluded.updated_at;
  RETURN 1;
END $$;
REVOKE ALL ON FUNCTION public.put_business_record(uuid,text,text,text,text,text,bigint,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.write_website_business_record(p_kind text,p_group text,p_key text,p_parent text,p_foreign_key text,
    p_record jsonb,p_deleted boolean)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
  shop uuid;
  old_shop uuid;
  stable_key text;
  fields text[];
BEGIN
  fields:=string_to_array(p_key,',');
  stable_key:= CASE WHEN cardinality(fields)=1 THEN p_record->>fields[1]
      ELSE jsonb_build_array(p_record->>fields[1],p_record->>fields[2])::text END;
  IF p_parent='' THEN
    shop:=(p_record->>'organization_id')::uuid;
  ELSE
    EXECUTE format('SELECT organization_id FROM public.%I WHERE id=$1',p_parent)
      INTO shop USING (p_record->>p_foreign_key)::uuid;
  END IF;
  SELECT organization_id INTO old_shop FROM public.shop_business_records
    WHERE source='website' AND kind=p_kind AND record_key=stable_key AND record IS NOT NULL
    LIMIT 1;
  IF old_shop IS NOT NULL AND (p_deleted OR old_shop IS DISTINCT FROM shop) THEN
    PERFORM public.put_business_record(old_shop,'website','Website',p_kind,stable_key,p_group,0,NULL);
  END IF;
  IF NOT p_deleted AND shop IS NOT NULL THEN
    PERFORM public.put_business_record(shop,'website','Website',p_kind,stable_key,p_group,0,p_record);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.write_website_business_record(text,text,text,text,text,jsonb,boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.capture_website_business_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP<>'INSERT' AND (TG_OP='DELETE' OR
    EXISTS(SELECT 1 FROM unnest(string_to_array(TG_ARGV[1],',')) AS key WHERE (to_jsonb(OLD)->key) IS DISTINCT FROM (to_jsonb(NEW)->key))) THEN
    PERFORM public.write_website_business_record(TG_TABLE_NAME,TG_ARGV[0],TG_ARGV[1],TG_ARGV[2],TG_ARGV[3],to_jsonb(OLD),true);
  END IF;
  IF TG_OP<>'DELETE' THEN
    PERFORM public.write_website_business_record(TG_TABLE_NAME,TG_ARGV[0],TG_ARGV[1],TG_ARGV[2],TG_ARGV[3],to_jsonb(NEW),false);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_website_business_record() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE configuration record;
BEGIN
  FOR configuration IN SELECT * FROM (VALUES
      ('invoices','sales','id','',''),
      ('invoice_items','sales','id','invoices','invoice_id'),
      ('payments','sales','id','',''),
      ('customers','customers','id','',''),
      ('customer_addresses','customers','address_id','customers','customer_id'),
      ('crm_leads','customers','id','',''),
      ('crm_activities','customers','id','',''),
      ('amc_contracts','customers','id','',''),
      ('customer_devices','customers','id','',''),
      ('products','products','id','',''),
      ('product_barcodes','products','product_id,barcode_value','products','product_id'),
      ('product_categories','products','id','',''),
      ('branch_products','products','id','branches','branch_id'),
      ('inventory_balances','products','branch_id,product_id','branches','branch_id'),
      ('stock_movements','products','id','branches','branch_id'),
      ('stock_transfers','products','id','',''),
      ('stock_transfer_items','products','transfer_id,product_id','stock_transfers','transfer_id'),
      ('suppliers','purchases','id','',''),
      ('purchase_receipts','purchases','id','',''),
      ('purchase_receipt_items','purchases','receipt_id,product_id','purchase_receipts','receipt_id'),
      ('service_jobs','repairs','id','',''),
      ('service_status_history','repairs','id','service_jobs','service_job_id'),
      ('service_job_parts','repairs','id','service_jobs','service_job_id'),
      ('customer_service_requests','repairs','id','',''),
      ('service_request_messages','repairs','id','customer_service_requests','request_id'),
      ('quotations','quotations','id','',''),
      ('customer_quotation_requests','quotations','id','',''),
      ('user_profiles','staff','id','',''),
      ('staff_attendance','staff','id','',''),
      ('daily_expenses','accounts','id','',''),
      ('account_vouchers','accounts','id','',''),
      ('branches','shop','id','',''),
      ('stored_documents','shop','id','','')
    ) AS t(relation,record_group,key,parent,foreign_key)
  LOOP
    EXECUTE format('CREATE TRIGGER sync_business_record AFTER INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.capture_website_business_record(%L,%L,%L,%L)',
      configuration.relation,configuration.record_group,configuration.key,configuration.parent,configuration.foreign_key);
    EXECUTE format('SELECT public.write_website_business_record(%L,%L,%L,%L,%L,to_jsonb(t),false) FROM public.%I t',
      configuration.relation,configuration.record_group,configuration.key,configuration.parent,
      configuration.foreign_key,configuration.relation);
  END LOOP;
END $$;

CREATE FUNCTION public.push_business_records(p_device_id uuid,p_token text,p_source_id uuid,p_entries jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  device public.desktop_backup_devices%ROWTYPE;
  entry jsonb;
  kind_name text;
  group_name text;
  record_value jsonb;
  processed integer:=0;
BEGIN
  IF p_token IS NULL OR length(p_token)<>43 OR p_source_id IS NULL
      OR jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries) NOT BETWEEN 1 AND 30
      OR octet_length(p_entries::text)>9000000 THEN RAISE EXCEPTION 'Invalid business batch' USING ERRCODE='22023'; END IF;
  SELECT * INTO device FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_entries)
  LOOP
    kind_name:=entry->>'kind';
    record_value:=nullif(entry->'record','null'::jsonb);
    group_name:=CASE
      WHEN kind_name IN ('invoices','d_bills') OR (kind_name='payment_records' AND record_value->>'purchase_id' IS NULL) THEN 'sales'
      WHEN kind_name='customers' THEN 'customers'
      WHEN kind_name IN ('products','stock_serials','stock_movements') THEN 'products'
      WHEN kind_name IN ('suppliers','purchase_bills','receipts','payment_records') THEN 'purchases'
      WHEN kind_name IN ('service_details','service_history') OR (kind_name='directory' AND record_value->>'kind' IS DISTINCT FROM 'quotations') THEN 'repairs'
      WHEN kind_name IN ('directory','quotation_details') THEN 'quotations'
      WHEN kind_name IN ('staff','staff_attendance') THEN 'staff'
      WHEN kind_name IN ('expenses','postings') THEN 'accounts'
    END;
    IF group_name IS NULL OR coalesce(length(entry->>'record_key'),0) NOT BETWEEN 1 AND 240
       OR coalesce((entry->>'revision')::bigint,0)<1 OR (record_value IS NOT NULL AND jsonb_typeof(record_value)<>'object') THEN
      RAISE EXCEPTION 'Invalid shop record' USING ERRCODE='22023';
    END IF;
    PERFORM public.put_business_record(device.organization_id,p_source_id::text,device.label,kind_name,entry->>'record_key',
      group_name,(entry->>'revision')::bigint,record_value);
    processed:=processed+1;
  END LOOP;
  RETURN processed;
END $$;
REVOKE ALL ON FUNCTION public.push_business_records(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_business_records(uuid,text,uuid,jsonb) TO anon, authenticated;

CREATE FUNCTION public.pull_business_records(p_device_id uuid,p_token text,p_after bigint DEFAULT 0)
RETURNS TABLE(source text,source_label text,kind text,record_key text,record_group text,revision bigint,updated_at timestamptz,record jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE shop uuid;
BEGIN
  IF p_token IS NULL OR length(p_token)<>43 OR p_after IS NULL OR p_after<0 THEN
    RAISE EXCEPTION 'Invalid sync request' USING ERRCODE='22023';
  END IF;
  SELECT d.organization_id INTO shop FROM public.desktop_backup_devices d
    WHERE d.id=p_device_id AND d.revoked_at IS NULL AND d.token_hash=sha256(convert_to(p_token,'UTF8'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT r.source,r.source_label,r.kind,r.record_key,r.record_group,r.revision,r.updated_at,r.record
    FROM public.shop_business_records r WHERE r.organization_id=shop AND r.revision>p_after
    ORDER BY r.revision LIMIT 40;
END $$;
REVOKE ALL ON FUNCTION public.pull_business_records(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_business_records(uuid,text,bigint) TO anon, authenticated;
COMMIT;

-- ===== migrations/021_shared_stock_accounts.sql =====
BEGIN;

CREATE VIEW public.shared_stock_origins AS
SELECT b.organization_id,bp.product_id,bp.branch_id,'website'::text AS source,bp.current_stock AS quantity
FROM public.branch_products bp
JOIN public.branches b ON b.id=bp.branch_id
JOIN public.products p ON p.id=bp.product_id AND p.organization_id=b.organization_id
UNION ALL
SELECT r.organization_id,p.id,NULL::uuid,r.source,(r.record->>'stock')::numeric
FROM public.shop_business_records r
LEFT JOIN public.desktop_catalog_links l ON l.organization_id=r.organization_id AND l.kind='products'
    AND l.source_id::text=r.source AND l.local_id::text=r.record_key
JOIN public.products p ON p.organization_id=r.organization_id AND (p.id=l.cloud_id OR (l.cloud_id IS NULL AND p.id::text=r.record_key))
WHERE r.source<>'website' AND r.kind='products' AND jsonb_typeof(r.record->'stock')='number';

CREATE VIEW public.shared_inventory AS
SELECT p.organization_id,p.id,p.id AS product_id,NULL::uuid AS branch_id,coalesce(sum(o.quantity),0)::numeric AS current_stock,
    p.name,p.sku,c.name AS category_name,'All locations'::text AS branch_name
FROM public.products p LEFT JOIN public.shared_stock_origins o ON o.organization_id=p.organization_id AND o.product_id=p.id
LEFT JOIN public.product_categories c ON c.organization_id=p.organization_id AND c.id=p.category_id
GROUP BY p.organization_id,p.id,p.name,p.sku,c.name
UNION ALL
SELECT b.organization_id,bp.id,p.id,b.id,bp.current_stock,p.name,p.sku,c.name,b.name
FROM public.branch_products bp JOIN public.branches b ON b.id=bp.branch_id
JOIN public.products p ON p.id=bp.product_id AND p.organization_id=b.organization_id
LEFT JOIN public.product_categories c ON c.organization_id=p.organization_id AND c.id=p.category_id;

CREATE FUNCTION public.refresh_shared_catalog_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    INSERT INTO public.shop_sync_state(organization_id,revision) VALUES(NEW.organization_id,1)
    ON CONFLICT(organization_id) DO UPDATE SET revision=public.shop_sync_state.revision+1;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.refresh_shared_catalog_link() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER refresh_shared_catalog_link AFTER INSERT OR UPDATE OF cloud_id ON public.desktop_catalog_links
FOR EACH ROW EXECUTE FUNCTION public.refresh_shared_catalog_link();

ALTER TABLE public.account_vouchers ADD COLUMN edit_version bigint NOT NULL DEFAULT 1;
CREATE TABLE public.shared_finance_requests(
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    input jsonb NOT NULL,
    result bigint NOT NULL,
    PRIMARY KEY(organization_id,request_id)
);
ALTER TABLE public.shared_finance_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shared_finance_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.save_shared_voucher(p_org uuid,p_actor uuid,p_request uuid,p_voucher jsonb)
RETURNS bigint LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
    cached public.shared_finance_requests%ROWTYPE;
    id_value uuid:=(p_voucher->>'id')::uuid;
    basis bigint:=(p_voucher->>'edit_version')::bigint;
    amount_value numeric:=(p_voucher->>'amount')::numeric;
    next_version bigint;
BEGIN
    IF p_org IS NULL OR p_request IS NULL OR id_value IS NULL OR basis IS NULL OR basis<0 OR amount_value IS NULL
       OR amount_value<=0 OR amount_value>10000000000 OR scale(amount_value)>2 THEN
        RAISE EXCEPTION 'Invalid voucher' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(id_value::text,621));
    SELECT * INTO cached FROM public.shared_finance_requests WHERE organization_id=p_org AND request_id=p_request;
    IF FOUND THEN
        IF cached.input IS DISTINCT FROM p_voucher THEN RAISE EXCEPTION 'Voucher request already used' USING ERRCODE='23505'; END IF;
        RETURN cached.result;
    END IF;
    IF basis=0 THEN
        INSERT INTO public.account_vouchers(id,organization_id,recorded_by,voucher_date,kind,memo,debit_account,credit_account,amount)
        VALUES(id_value,p_org,p_actor,(p_voucher->>'voucher_date')::date,p_voucher->>'kind',p_voucher->>'memo',
            p_voucher->>'debit_account',p_voucher->>'credit_account',amount_value)
        ON CONFLICT(id) DO NOTHING RETURNING edit_version INTO next_version;
    ELSE
        UPDATE public.account_vouchers SET voucher_date=(p_voucher->>'voucher_date')::date,kind=p_voucher->>'kind',
            memo=p_voucher->>'memo',debit_account=p_voucher->>'debit_account',credit_account=p_voucher->>'credit_account',
            amount=amount_value,edit_version=edit_version+1
        WHERE id=id_value AND organization_id=p_org AND edit_version=basis RETURNING edit_version INTO next_version;
    END IF;
    IF next_version IS NULL THEN RAISE EXCEPTION 'Voucher has changed. Reload and retry.' USING ERRCODE='23505'; END IF;
    INSERT INTO public.shared_finance_requests VALUES(p_org,p_request,p_voucher,next_version);
    RETURN next_version;
END $$;
REVOKE ALL ON FUNCTION public.save_shared_voucher(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_shared_voucher(uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.save_desktop_voucher(p_device_id uuid,p_token text,p_request uuid,p_voucher jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE shop uuid;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    RETURN public.save_shared_voucher(shop,NULL,p_request,p_voucher);
END $$;
REVOKE ALL ON FUNCTION public.save_desktop_voucher(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_desktop_voucher(uuid,text,uuid,jsonb) TO anon,authenticated;

CREATE FUNCTION public.adjust_shared_stock(p_org uuid,p_actor uuid,p_request uuid,p_product uuid,p_branch uuid,p_delta numeric)
RETURNS numeric LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
    branch uuid:=p_branch;
    old_request public.stock_movements%ROWTYPE;
    quantity numeric;
BEGIN
    IF p_request IS NULL OR p_product IS NULL OR p_delta IS NULL OR p_delta=0 OR abs(p_delta)>1000000 OR scale(p_delta)>3 THEN
        RAISE EXCEPTION 'Enter a signed stock adjustment' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.products WHERE id=p_product AND organization_id=p_org) THEN
        RAISE EXCEPTION 'Unknown item' USING ERRCODE='22023';
    END IF;
    IF branch IS NULL THEN
        SELECT id INTO branch FROM public.branches WHERE organization_id=p_org ORDER BY created_at,id LIMIT 1;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.branches WHERE id=branch AND organization_id=p_org) THEN
        RAISE EXCEPTION 'Choose a branch from this shop' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,622));
    SELECT * INTO old_request FROM public.stock_movements WHERE id=p_request;
    IF FOUND THEN
        IF old_request.product_id<>p_product OR old_request.branch_id<>branch OR old_request.quantity_change<>p_delta
            OR old_request.movement_type<>'ADJUSTMENT' THEN
            RAISE EXCEPTION 'Stock request already used' USING ERRCODE='23505';
        END IF;
    ELSE
        PERFORM public.increment_branch_stock(branch,p_product,p_delta);
        INSERT INTO public.stock_movements(id,branch_id,product_id,quantity_change,movement_type,recorded_by_user_id)
        VALUES(p_request,branch,p_product,p_delta,'ADJUSTMENT',p_actor);
    END IF;
    SELECT current_stock INTO quantity FROM public.shared_inventory WHERE organization_id=p_org AND product_id=p_product AND branch_id IS NULL;
    RETURN quantity;
END $$;
REVOKE ALL ON FUNCTION public.adjust_shared_stock(uuid,uuid,uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_shared_stock(uuid,uuid,uuid,uuid,uuid,numeric) TO service_role;

CREATE VIEW public.shared_account_postings AS
SELECT organization_id,posted_on,kind,source_id::text AS source_id,reference,account,debit,credit,'website'::text AS source
FROM public.account_postings
UNION ALL
SELECT r.organization_id,(r.record->>'date')::date,r.record->>'kind',r.source||':'||r.record_key,
    nullif(r.record->>'memo',''),CASE line.account WHEN 'GST' THEN 'GST_OUT' WHEN 'INPUT_GST' THEN 'GST_IN' ELSE line.account END,
    line.debit/100,line.credit/100,r.source
FROM public.shop_business_records r
CROSS JOIN LATERAL (VALUES (r.record->>'debit',(r.record->>'amount')::numeric,0::numeric),
    (r.record->>'credit',0::numeric,(r.record->>'amount')::numeric)) line(account,debit,credit)
WHERE r.source<>'website' AND r.kind='postings' AND r.record IS NOT NULL;

CREATE FUNCTION public.shared_trial_balance(p_organization uuid,p_from date,p_to date)
RETURNS TABLE(account text,opening numeric,debit numeric,credit numeric,closing numeric)
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
    SELECT p.account,coalesce(sum(p.debit-p.credit) FILTER(WHERE p.posted_on<p_from),0),
        coalesce(sum(p.debit) FILTER(WHERE p.posted_on>=p_from),0),coalesce(sum(p.credit) FILTER(WHERE p.posted_on>=p_from),0),
        sum(p.debit-p.credit)
    FROM public.shared_account_postings p WHERE p.organization_id=p_organization AND p.posted_on<=p_to
    GROUP BY p.account ORDER BY p.account
$$;
REVOKE ALL ON FUNCTION public.shared_trial_balance(uuid,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shared_trial_balance(uuid,date,date) TO service_role;
REVOKE ALL ON public.shared_stock_origins,public.shared_inventory,public.shared_account_postings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.shared_inventory,public.shared_account_postings TO service_role;

CREATE FUNCTION public.pull_shared_finance(p_device_id uuid,p_token text,p_source uuid,p_revision bigint,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    shop uuid;
    revision bigint;
    rows jsonb;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 OR p_source IS NULL OR p_offset IS NULL OR p_offset<0 THEN
        RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    SELECT coalesce((SELECT s.revision FROM public.shop_sync_state s WHERE s.organization_id=shop),0) INTO revision;
    IF p_revision=revision AND p_offset=0 THEN RETURN jsonb_build_object('revision',revision,'unchanged',true); END IF;
    IF p_offset>0 AND p_revision<>revision THEN RETURN jsonb_build_object('revision',revision,'restart',true); END IF;
    SELECT coalesce(jsonb_agg(value ORDER BY kind,key),'[]') INTO rows FROM (
        SELECT * FROM (
            SELECT 'stock' AS kind,lower(i.sku) AS key,jsonb_build_object('kind','stock','sku',i.sku,'id',i.product_id,
                'other',coalesce(sum(o.quantity) FILTER(WHERE o.source<>p_source::text),0)) AS value
            FROM public.shared_inventory i LEFT JOIN public.shared_stock_origins o
              ON o.organization_id=i.organization_id AND o.product_id=i.product_id
            WHERE i.organization_id=shop AND i.branch_id IS NULL GROUP BY i.product_id,i.sku
            UNION ALL
            SELECT 'posting',p.source_id||':'||p.kind||':'||p.account||':'||(p.debit>0)::text,jsonb_build_object(
                'kind','posting','id',p.source_id,'date',p.posted_on,'type',p.kind,'reference',p.reference,'account',p.account,
                'debit',p.debit*100,'credit',p.credit*100)
            FROM public.shared_account_postings p WHERE p.organization_id=shop AND p.source<>p_source::text
            UNION ALL
            SELECT 'voucher',v.id::text,to_jsonb(v)-'organization_id'-'recorded_by'||jsonb_build_object('kind','voucher','type',v.kind)
            FROM public.account_vouchers v WHERE v.organization_id=shop
        ) records ORDER BY kind,key OFFSET p_offset LIMIT 300
    ) page;
    RETURN jsonb_build_object('revision',revision,'rows',rows);
END $$;
REVOKE ALL ON FUNCTION public.pull_shared_finance(uuid,text,uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_shared_finance(uuid,text,uuid,bigint,integer) TO anon,authenticated;
COMMIT;

-- ===== migrations/022_r2_file_storage.sql =====
-- Private Cloudflare R2 file metadata & object key registry.
-- Designed to apply cleanly on top of migrations 001..020 (with or without 021_shared_stock_accounts.sql).
-- Preserves existing desktop_backup_snapshots rows and save_desktop_backup RPC during transition.

BEGIN;

CREATE TABLE IF NOT EXISTS public.file_objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (
        category IN (
            'invoice_pdf',
            'purchase_attachment',
            'repair_attachment',
            'desktop_backup',
            'customer_request_attachment'
        )
    ),
    entity_type text NOT NULL CHECK (
        entity_type IN (
            'invoice',
            'purchase_receipt',
            'service_job',
            'desktop_backup_device',
            'customer_request'
        )
    ),
    entity_id text NOT NULL CHECK (length(trim(entity_id)) BETWEEN 1 AND 128),
    device_id uuid REFERENCES public.desktop_backup_devices(id) ON DELETE SET NULL,
    idempotency_key text NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 160),
    bucket text NOT NULL CHECK (length(trim(bucket)) BETWEEN 1 AND 128),
    object_key text NOT NULL UNIQUE CHECK (length(trim(object_key)) BETWEEN 1 AND 512),
    original_filename text NOT NULL CHECK (length(trim(original_filename)) BETWEEN 1 AND 240),
    mime_type text NOT NULL CHECK (length(trim(mime_type)) BETWEEN 1 AND 120),
    size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 67108864),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    storage_backend text NOT NULL DEFAULT 'cloudflare_r2' CHECK (
        storage_backend IN ('cloudflare_r2', 'supabase_legacy', 'local_fallback')
    ),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'deleted')),
    backup_version bigint CHECK (backup_version IS NULL OR backup_version >= 0),
    uploaded_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    verified_at timestamptz,
    deleted_at timestamptz,
    UNIQUE (organization_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS file_objects_entity_idx
    ON public.file_objects (organization_id, entity_type, entity_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS file_objects_category_idx
    ON public.file_objects (organization_id, category, status, created_at DESC);

CREATE INDEX IF NOT EXISTS file_objects_backup_version_idx
    ON public.file_objects (device_id, backup_version DESC)
    WHERE category = 'desktop_backup' AND status = 'ready';

ALTER TABLE public.file_objects ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.file_objects FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.file_objects TO service_role;

-- Server-only helper to verify an existing desktop backup pairing token without exposing
-- token_hash or granting anonymous access to desktop_backup_devices.
CREATE OR REPLACE FUNCTION public.verify_desktop_device(p_device_id uuid, p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    matched_org uuid;
BEGIN
    IF p_device_id IS NULL OR p_token IS NULL OR length(p_token) <> 43 THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;

    SELECT organization_id
      INTO matched_org
      FROM public.desktop_backup_devices
     WHERE id = p_device_id
       AND revoked_at IS NULL
       AND token_hash = sha256(convert_to(p_token, 'UTF8'));

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;

    RETURN matched_org;
END $$;

REVOKE ALL ON FUNCTION public.verify_desktop_device(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_desktop_device(uuid, text) TO service_role;

COMMIT;

-- ===== Seed Shop Organization & Main Branch =====
INSERT INTO public.organizations (name)
SELECT 'Gnapika Computer Shopee'
WHERE NOT EXISTS (SELECT 1 FROM public.organizations);

INSERT INTO public.branches (organization_id, name, address)
SELECT id, 'Main Branch', 'D. No. 38-1-7, American Hospital Road, MG Road, Opposite Indira Towers, Vijayawada, Andhra Pradesh 520002'
FROM public.organizations
WHERE name = 'Gnapika Computer Shopee'
AND NOT EXISTS (
  SELECT 1 FROM public.branches b
  WHERE b.organization_id = public.organizations.id AND b.name = 'Main Branch'
);

INSERT INTO public.product_categories (organization_id, name)
SELECT o.id, cat.name
FROM public.organizations o
CROSS JOIN (VALUES
  ('Laptops'),
  ('Interactive Flat Panels'),
  ('Printers & Original Inks'),
  ('Desktop PCs & Towers'),
  ('Graphics Cards, SSDs & RAM'),
  ('Accessories & Peripherals'),
  ('Networking & Wi-Fi'),
  ('Monitors & Displays'),
  ('CCTV & Surveillance')
) AS cat(name)
WHERE o.name = 'Gnapika Computer Shopee'
ON CONFLICT (organization_id, name) DO NOTHING;
