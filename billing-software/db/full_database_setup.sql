-- ==============================================================================
-- GNAPIKA COMPUTER SHOPEE & SERVICES - COMPLETE DATABASE SETUP
-- Single unified setup script for brand-new Supabase projects
-- ==============================================================================

-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- 2. ORGANIZATIONS & ACCESS CONTROL
-- ==============================================================================

CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS user_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email VARCHAR(255) UNIQUE NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organization_memberships (
    user_profile_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL CHECK (role IN ('Owner', 'Admin', 'Staff')),
    PRIMARY KEY (user_profile_id, organization_id)
);

CREATE TABLE IF NOT EXISTS branch_memberships (
    user_profile_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL CHECK (role IN ('Branch Manager', 'Cashier', 'Technician', 'Accountant')),
    PRIMARY KEY (user_profile_id, branch_id)
);

-- ==============================================================================
-- 3. CUSTOMER MANAGEMENT & CRM ATTRIBUTES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_name VARCHAR(255) NOT NULL,
    phone_number VARCHAR(50),
    alt_phone_number VARCHAR(50),
    email VARCHAR(255),
    address TEXT,
    gstin VARCHAR(50),
    customer_type VARCHAR(50) DEFAULT 'Retail Walk-in',
    credit_limit NUMERIC(15, 2) DEFAULT 0,
    credit_period_days INT DEFAULT 0,
    primary_contact_person VARCHAR(255),
    tags TEXT[] DEFAULT '{}',
    crm_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone_number);
CREATE INDEX IF NOT EXISTS idx_customers_org ON customers (organization_id);

CREATE TABLE IF NOT EXISTS customer_addresses (
    address_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    street TEXT,
    city VARCHAR(100),
    state VARCHAR(100),
    zip_code VARCHAR(20)
);

-- ==============================================================================
-- 4. PRODUCTS & CATEGORIES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS product_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    UNIQUE (organization_id, name)
);

CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    category_id UUID REFERENCES product_categories(id) ON DELETE SET NULL,
    sku VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, sku)
);

CREATE TABLE IF NOT EXISTS product_barcodes (
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    barcode_value VARCHAR(100) UNIQUE NOT NULL,
    barcode_type VARCHAR(50) NOT NULL,
    PRIMARY KEY (product_id)
);

-- ==============================================================================
-- 5. INVENTORY & STOCK MANAGEMENT
-- ==============================================================================

CREATE TABLE IF NOT EXISTS branch_products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    current_stock NUMERIC(15, 3) NOT NULL DEFAULT 0.0,
    selling_price NUMERIC(10, 2) DEFAULT 0.0,
    cost_price NUMERIC(10, 2) DEFAULT 0.0,
    min_stock_alert NUMERIC(10, 2) DEFAULT 0.0,
    UNIQUE (branch_id, product_id)
);

CREATE TABLE IF NOT EXISTS inventory_balances (
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    balance NUMERIC(15, 3) NOT NULL DEFAULT 0.0,
    PRIMARY KEY (branch_id, product_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_change NUMERIC(15, 3) NOT NULL,
    movement_type VARCHAR(50) NOT NULL,
    source_ref_id UUID,
    recorded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stock_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    source_branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    destination_branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    transfer_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(50) NOT NULL CHECK (status IN ('PENDING', 'DISPATCHED', 'RECEIVED', 'CANCELLED')),
    notes TEXT
);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
    transfer_id UUID NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    PRIMARY KEY (transfer_id, product_id)
);

-- ==============================================================================
-- 6. SUPPLIERS & PURCHASES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    contact_email VARCHAR(255),
    phone VARCHAR(50),
    gstin VARCHAR(50),
    address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    receipt_number VARCHAR(100) UNIQUE NOT NULL,
    receipt_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status VARCHAR(50) NOT NULL CHECK (status IN ('DRAFT', 'RECEIVED')),
    total_amount NUMERIC(15, 2) DEFAULT 0.00,
    recorded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
    receipt_id UUID NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    purchase_price NUMERIC(10, 4) NOT NULL,
    gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 18.00,
    PRIMARY KEY (receipt_id, product_id)
);

-- ==============================================================================
-- 7. BILLING & INVOICES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    invoice_number VARCHAR(100) UNIQUE NOT NULL,
    invoice_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    due_date TIMESTAMPTZ,
    total_grand_amount NUMERIC(15, 2) NOT NULL,
    amount_paid NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
    balance_due NUMERIC(15, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL,
    invoice_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_number ON invoices (invoice_number);
CREATE INDEX IF NOT EXISTS idx_invoices_org_cust ON invoices (organization_id, customer_id);

CREATE TABLE IF NOT EXISTS invoice_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(15, 3) NOT NULL,
    unit_price_snapshot NUMERIC(10, 4) NOT NULL,
    discount_applied NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    gst_rate_snapshot NUMERIC(5, 2) NOT NULL,
    taxable_amount NUMERIC(15, 2) NOT NULL,
    line_total NUMERIC(15, 2) NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    invoice_id UUID REFERENCES invoices(id) ON DELETE RESTRICT,
    payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    amount NUMERIC(15, 2) NOT NULL,
    payment_method VARCHAR(50) NOT NULL,
    transaction_ref VARCHAR(255)
);

-- ==============================================================================
-- 8. SERVICE JOBS & REPAIR MANAGEMENT
-- ==============================================================================

CREATE TABLE IF NOT EXISTS service_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
    service_ref_number VARCHAR(100) UNIQUE NOT NULL,
    device_type VARCHAR(100),
    company_brand VARCHAR(100),
    model VARCHAR(100),
    serial_number VARCHAR(100),
    accessories TEXT,
    problem_description TEXT NOT NULL,
    diagnosis TEXT,
    estimated_cost NUMERIC(15, 2),
    status VARCHAR(50) NOT NULL CHECK (status IN ('Received', 'Diagnosing', 'Waiting for Approval', 'Waiting for Parts', 'In Progress', 'Completed', 'Delivered', 'Cancelled')),
    assigned_technician_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    expected_completion_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_services_ref ON service_jobs (service_ref_number);
CREATE INDEX IF NOT EXISTS idx_services_org ON service_jobs (organization_id, status);

CREATE TABLE IF NOT EXISTS service_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_job_id UUID NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    status_changed_to VARCHAR(50) NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notes TEXT
);

CREATE TABLE IF NOT EXISTS service_job_parts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_job_id UUID NOT NULL REFERENCES service_jobs(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_consumed NUMERIC(15, 3) NOT NULL,
    unit_cost_at_time NUMERIC(10, 4) NOT NULL,
    selling_price_at_time NUMERIC(10, 4) NOT NULL,
    consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 9. QUOTATIONS / ESTIMATIONS
-- ==============================================================================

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
    quotation_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quotations_org ON quotations (organization_id);
CREATE INDEX IF NOT EXISTS idx_quotations_num ON quotations (quotation_number);
CREATE INDEX IF NOT EXISTS idx_quotations_company ON quotations (organization_id, company_name);

-- ==============================================================================
-- 10. ATTENDANCE & DAILY EXPENSES TRACKER
-- ==============================================================================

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

-- ==============================================================================
-- 11. CRM LEADS, PIPELINE, ACTIVITIES & AMC
-- ==============================================================================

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

-- ==============================================================================
-- 12. CUSTOMER PORTAL, BOOKINGS & LIVE CHAT
-- ==============================================================================

CREATE TABLE IF NOT EXISTS customer_service_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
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
    preferred_date VARCHAR(50) NOT NULL,
    preferred_time_slot VARCHAR(50) NOT NULL,
    problem_description TEXT NOT NULL,
    voice_note_url TEXT,
    image_urls TEXT[] DEFAULT '{}',
    status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed')),
    rejection_reason TEXT,
    assigned_technician_id UUID,
    assigned_technician_name VARCHAR(255),
    converted_service_job_id UUID REFERENCES service_jobs(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_csr_org_status ON customer_service_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_csr_phone ON customer_service_requests(phone_number);

CREATE TABLE IF NOT EXISTS customer_quotation_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_cqr_org_status ON customer_quotation_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_cqr_phone ON customer_quotation_requests(phone_number);

CREATE TABLE IF NOT EXISTS service_request_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES customer_service_requests(id) ON DELETE CASCADE,
    sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('customer', 'team')),
    sender_name VARCHAR(255) NOT NULL,
    message_text TEXT,
    image_url TEXT,
    audio_url TEXT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_srm_request_id ON service_request_messages(request_id);

-- ==============================================================================
-- 13. AUDIT LOGS & DOCUMENTS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(100),
    entity_id UUID,
    details JSONB,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org ON audit_logs (organization_id);

CREATE TABLE IF NOT EXISTS stored_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type VARCHAR(100),
    uploaded_by_user_id UUID REFERENCES user_profiles(id) ON DELETE SET NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 14. STORED DATABASE FUNCTIONS
-- ==============================================================================

-- 14a. Atomic Invoice Creation with Stock Deduction
CREATE OR REPLACE FUNCTION create_invoice_and_deduct_stock(
    p_organization_id UUID,
    p_branch_id UUID,
    p_customer_id UUID,
    p_items JSONB,
    p_totals JSONB,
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
    v_invoice_number := 'INV-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD(FLOOR(RANDOM() * 10000)::TEXT, 4, '0');

    INSERT INTO invoices (
        organization_id, branch_id, customer_id, invoice_number, invoice_date,
        total_grand_amount, amount_paid, balance_due, payment_method,
        invoice_snapshot, created_by_user_id
    )
    VALUES (
        p_organization_id, p_branch_id, p_customer_id, v_invoice_number, NOW(),
        (p_totals->>'grand_total')::NUMERIC, (p_totals->>'amount_paid')::NUMERIC, (p_totals->>'balance_due')::NUMERIC,
        p_totals->>'payment_method', v_invoice_snapshot, p_created_by_user_id
    )
    RETURNING id INTO v_invoice_id;

    FOR v_item_record IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item_record->>'product_id')::UUID;
        v_quantity := (v_item_record->>'quantity')::NUMERIC;

        SELECT current_stock INTO v_current_stock
        FROM branch_products
        WHERE branch_id = p_branch_id AND product_id = v_product_id
        FOR UPDATE;

        IF v_current_stock IS NOT NULL AND v_current_stock < v_quantity THEN
            RAISE EXCEPTION 'Insufficient stock for product % (Available: %, Required: %)', v_product_id, v_current_stock, v_quantity;
        END IF;

        IF v_current_stock IS NOT NULL THEN
            UPDATE branch_products
            SET current_stock = current_stock - v_quantity
            WHERE branch_id = p_branch_id AND product_id = v_product_id;
        END IF;

        INSERT INTO stock_movements (
            branch_id, product_id, quantity_change, movement_type,
            source_ref_id, recorded_by_user_id, recorded_at
        )
        VALUES (
            p_branch_id, v_product_id, -v_quantity, 'SALE',
            v_invoice_id, p_created_by_user_id, NOW()
        );

        INSERT INTO invoice_items (
            invoice_id, product_id, quantity, unit_price_snapshot,
            discount_applied, gst_rate_snapshot, taxable_amount, line_total
        )
        VALUES (
            v_invoice_id, v_product_id, v_quantity, (v_item_record->>'unit_price')::NUMERIC,
            COALESCE((v_item_record->>'discount')::NUMERIC, 0.0), (v_item_record->>'gst_rate')::NUMERIC,
            (v_item_record->>'taxable_amount')::NUMERIC, (v_item_record->>'line_total')::NUMERIC
        );
    END LOOP;

    RETURN QUERY SELECT v_invoice_id, v_invoice_number;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 14b. Inventory Increment Helper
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

-- 14c. Inventory Decrement Helper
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
        RETURN FALSE;
    END IF;

    UPDATE branch_products
    SET current_stock = current_stock - p_quantity
    WHERE branch_id = p_branch_id AND product_id = p_product_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ==============================================================================
-- 15. DEFAULT INITIAL SEED DATA
-- ==============================================================================

-- 15a. Insert Default Organization ("Gnapika Computer Shopee")
INSERT INTO organizations (id, name)
VALUES ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Gnapika Computer Shopee')
ON CONFLICT (id) DO NOTHING;

-- 15b. Insert Default Branch ("Main Branch")
INSERT INTO branches (id, organization_id, name, address)
VALUES (
    '11111111-1111-1111-1111-111111111111',
    '281358a2-aac3-4837-b8b3-a8616dbb545d',
    'Main Branch',
    'Main Road, Computer Complex, Opp. SBI Bank'
)
ON CONFLICT (organization_id, name) DO NOTHING;

-- 15c. Default Product Categories
INSERT INTO product_categories (organization_id, name)
VALUES 
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Laptops & Notebooks'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Desktops & All-in-Ones'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Printers & Toner Cartridges'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'CCTV & Security Surveillance'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Computer Accessories & Peripherals'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Components, Motherboards & CPUs'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Storage, SSDs & RAM'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Networking & Wi-Fi Routers'),
    ('281358a2-aac3-4837-b8b3-a8616dbb545d', 'Chip-Level Repair & Labour Services')
ON CONFLICT (organization_id, name) DO NOTHING;

-- ==============================================================================
-- 16. AUTO-PROFILE MANAGEMENT
-- User profiles and Owner roles are handled seamlessly on first login by
-- the application backend (lib/auth.ts) without relying on DB triggers.
-- ==============================================================================

-- ==============================================================================
-- SETUP COMPLETE!
-- ==============================================================================
