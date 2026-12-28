-- ==============================================================================
-- RESET DATABASE TO CLEAN SLATE (KEEPS OWNER & ORGANIZATION ONLY)
-- Wipes all inventory, billing, payments, customers, repairs, CRM, chat, & requests
-- ==============================================================================

DO $$
DECLARE
    tbl text;
    tables_to_wipe text[] := ARRAY[
        -- 1. Customer mobile app bookings, quotes & live chat
        'service_request_messages',
        'customer_quotation_requests',
        'customer_service_requests',

        -- 2. CRM Suite
        'crm_activities',
        'crm_leads',
        'amc_contracts',
        'customer_devices',

        -- 3. Daily Expenses & Staff Attendance
        'daily_expenses',
        'staff_attendance',

        -- 4. Quotations
        'quotations',

        -- 5. Service Jobs & Repairs
        'service_job_parts',
        'service_status_history',
        'service_jobs',

        -- 6. Invoices, Line Items & Payments
        'invoice_items',
        'payments',
        'invoices',

        -- 7. Inventory, Stock Movements & Products
        'stock_transfer_items',
        'stock_transfers',
        'stock_movements',
        'inventory_balances',
        'branch_products',
        'product_barcodes',
        'products',

        -- 8. Purchases & Suppliers
        'purchase_receipt_items',
        'purchase_receipts',
        'suppliers',

        -- 9. Customers & Addresses
        'customer_addresses',
        'customers',

        -- 10. Audit Logs & Uploaded Documents
        'audit_logs',
        'stored_documents'
    ];
BEGIN
    -- Safely truncate all transactional and data tables with CASCADE
    FOREACH tbl IN ARRAY tables_to_wipe
    LOOP
        IF to_regclass('public.' || tbl) IS NOT NULL THEN
            EXECUTE 'TRUNCATE TABLE public.' || quote_ident(tbl) || ' RESTART IDENTITY CASCADE;';
            RAISE NOTICE 'Cleared table: %', tbl;
        END IF;
    END LOOP;

    -- Clean up any non-owner test staff accounts (Keeps Owner 100% intact)
    IF to_regclass('public.branch_memberships') IS NOT NULL THEN
        DELETE FROM public.branch_memberships 
        WHERE user_profile_id NOT IN (
            SELECT user_profile_id FROM public.organization_memberships WHERE role = 'Owner'
        );
    END IF;

    IF to_regclass('public.organization_memberships') IS NOT NULL THEN
        DELETE FROM public.organization_memberships WHERE role != 'Owner';
    END IF;

    IF to_regclass('public.user_profiles') IS NOT NULL THEN
        DELETE FROM public.user_profiles 
        WHERE id NOT IN (
            SELECT user_profile_id FROM public.organization_memberships WHERE role = 'Owner'
        );
    END IF;

    RAISE NOTICE '=======================================================';
    RAISE NOTICE 'CLEAN RESET COMPLETE!';
    RAISE NOTICE 'Owner account, Organization, & Categories preserved.';
    RAISE NOTICE 'All transactional data, customers, & inventory wiped.';
    RAISE NOTICE '=======================================================';
END $$;
