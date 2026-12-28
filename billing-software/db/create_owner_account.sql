-- ==============================================================================
-- CREATE OWNER ACCOUNT VIA SUPABASE SQL EDITOR (FIXED & BULLETPROOF)
-- Run this in the Supabase SQL Editor to create or update an Owner account
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$
DECLARE
    new_user_id UUID;
    org_id UUID;

    -- ⬇️ CUSTOMIZE YOUR OWNER DETAILS HERE ⬇️
    user_email TEXT := 'owner@gnapikacomputers.com';   -- Change to your desired email
    user_password TEXT := 'Gnapika@2026';              -- Change to your desired password
    user_name TEXT := 'Jaswanth CH (Owner)';          -- Change to your full name
BEGIN
    -- 1. Find or create the organization
    SELECT id INTO org_id FROM public.organizations WHERE name = 'Gnapika Computer Shopee' LIMIT 1;
    IF org_id IS NULL THEN
        SELECT id INTO org_id FROM public.organizations LIMIT 1;
    END IF;
    IF org_id IS NULL THEN
        INSERT INTO public.organizations (name) VALUES ('Gnapika Computer Shopee') RETURNING id INTO org_id;
    END IF;

    -- 2. Check if user already exists in auth.users
    SELECT id INTO new_user_id FROM auth.users WHERE email = user_email LIMIT 1;

    IF new_user_id IS NOT NULL THEN
        -- Existing user -> Update password and metadata
        UPDATE auth.users
        SET encrypted_password = crypt(user_password, gen_salt('bf')),
            email_confirmed_at = NOW(),
            raw_user_meta_data = jsonb_build_object('full_name', user_name, 'role', 'Owner'),
            updated_at = NOW()
        WHERE id = new_user_id;
    ELSE
        -- New user -> Generate UUID and insert
        new_user_id := gen_random_uuid();
        INSERT INTO auth.users (
            id,
            instance_id,
            aud,
            role,
            email,
            encrypted_password,
            email_confirmed_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at
        ) VALUES (
            new_user_id,
            '00000000-0000-0000-0000-000000000000',
            'authenticated',
            'authenticated',
            user_email,
            crypt(user_password, gen_salt('bf')),
            NOW(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object('full_name', user_name, 'role', 'Owner'),
            NOW(),
            NOW()
        );
    END IF;

    -- 3. Upsert identity record (required by Supabase GoTrue Auth)
    DELETE FROM auth.identities WHERE user_id = new_user_id;
    INSERT INTO auth.identities (
        id,
        user_id,
        identity_data,
        provider,
        provider_id,
        last_sign_in_at,
        created_at,
        updated_at
    ) VALUES (
        new_user_id,
        new_user_id,
        jsonb_build_object('sub', new_user_id::text, 'email', user_email),
        'email',
        new_user_id::text,
        NOW(),
        NOW(),
        NOW()
    );

    -- 4. Create user profile in public.user_profiles
    INSERT INTO public.user_profiles (id, organization_id, email, full_name)
    VALUES (new_user_id, org_id, user_email, user_name)
    ON CONFLICT (id) DO UPDATE
    SET full_name = user_name, organization_id = org_id, email = user_email;

    -- 5. Assign 'Owner' role in organization_memberships
    INSERT INTO public.organization_memberships (user_profile_id, organization_id, role)
    VALUES (new_user_id, org_id, 'Owner')
    ON CONFLICT (user_profile_id, organization_id) DO UPDATE
    SET role = 'Owner';

    RAISE NOTICE '==================================================';
    RAISE NOTICE 'Owner account ready!';
    RAISE NOTICE 'Email: %', user_email;
    RAISE NOTICE 'User ID: %', new_user_id;
    RAISE NOTICE 'Role: Owner';
    RAISE NOTICE '==================================================';
END $$;
