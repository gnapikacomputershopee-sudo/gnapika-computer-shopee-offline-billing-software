// lib/auth.ts
import { cache } from 'react';
import { supabase, supabaseService } from './supabase';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import crypto from 'crypto';
// High-speed in-memory caches to eliminate redundant remote HTTPS round-trips
const sessionTokenCache = new Map();
const userContextCache = new Map();
const SESSION_CACHE_TTL_MS = 90_000; // 90 seconds
const CONTEXT_CACHE_TTL_MS = 180_000; // 3 minutes
/**
 * Computes a short fingerprint from Supabase auth cookies so verified sessions
 * skip redundant remote HTTPS auth.getUser() calls for 90s while staying token-bound.
 */
async function getAuthCookieKey() {
    try {
        const cookieStore = await cookies();
        const authCookies = cookieStore
            .getAll()
            .filter((c) => c.name.includes('auth-token') && c.value)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((c) => `${c.name}=${c.value}`)
            .join(';');
        if (!authCookies)
            return null;
        return crypto.createHash('sha256').update(authCookies).digest('hex');
    }
    catch {
        return null;
    }
}
/**
 * Creates an SSR server client in Next.js Server Components / Route Handlers
 */
export async function createSupabaseServerClient() {
    const cookieStore = await cookies();
    return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
        cookies: {
            get(name) {
                return cookieStore.get(name)?.value;
            },
            set(name, value, options) {
                try {
                    cookieStore.set({ name, value, ...options });
                }
                catch {
                    // Can be ignored if called from Server Component
                }
            },
            remove(name, options) {
                try {
                    cookieStore.set({ name, value: '', ...options });
                }
                catch {
                    // Can be ignored if called from Server Component
                }
            },
        },
    });
}
/**
 * Retrieves the active Supabase session (works both on client and server).
 * Uses React request deduplication + short-TTL token verification cache for ~0ms server auth.
 */
export const getSession = cache(async () => {
    if (typeof window !== 'undefined') {
        const { data: { session } } = await supabase.auth.getSession();
        return { user: session?.user || null, session };
    }
    try {
        const cookieKey = await getAuthCookieKey();
        if (!cookieKey) {
            return { user: null, session: null };
        }
        const cachedUser = sessionTokenCache.get(cookieKey);
        if (cachedUser && Date.now() < cachedUser.expiresAt) {
            return { user: cachedUser.user, session: null };
        }
        const serverClient = await createSupabaseServerClient();
        const { data: { user }, error: userError } = await serverClient.auth.getUser();
        if (user && !userError) {
            // Prevent unbounded cache growth
            if (sessionTokenCache.size > 500)
                sessionTokenCache.clear();
            sessionTokenCache.set(cookieKey, {
                user,
                expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
            });
            return { user, session: null };
        }
        return { user: null, session: null };
    }
    catch (err) {
        console.warn('getSession server notice:', err);
        return { user: null, session: null };
    }
});
/**
 * Fetches user details and their organization context from the DB.
 * Uses React request deduplication + 3-min memory cache so page transitions and search APIs execute in <1ms.
 */
export const getCurrentUserContext = cache(async () => {
    const { user } = await getSession();
    if (!user)
        return null;
    // Check in-memory cache first (0ms latency!)
    const cached = userContextCache.get(user.id);
    if (cached && Date.now() < cached.expiresAt) {
        return cached.context;
    }
    // Only administrator-provisioned profiles can open the shop workspace.
    const profile = await supabaseService.from('user_profiles')
        .select('id, organization_id').eq('id', user.id).maybeSingle();
    if (profile.error || !profile.data?.organization_id)
        return null;
    const orgId = profile.data.organization_id;
    const [organization, membership] = await Promise.all([
        supabaseService.from('organizations').select('name').eq('id', orgId).maybeSingle(),
        supabaseService.from('organization_memberships').select('role')
            .eq('user_profile_id', user.id).eq('organization_id', orgId).maybeSingle(),
    ]);
    if (organization.error || membership.error || !organization.data || !membership.data)
        return null;
    const orgName = organization.data.name;
    const isOwner = membership.data.role === 'Owner';
    const role = isOwner ? 'Owner' : user.app_metadata?.staff_role || 'Staff';
    const permissions = isOwner ? ['*'] : staffPermissions(user.app_metadata?.staff_permissions);
    const result = {
        user,
        organization_id: orgId,
        organization_name: orgName,
        role,
        isOwner,
        permissions,
    };
    if (userContextCache.size > 500)
        userContextCache.clear();
    userContextCache.set(user.id, {
        context: result,
        expiresAt: Date.now() + CONTEXT_CACHE_TTL_MS,
    });
    return result;
});
/**
 * Checks if a user's permissions grant access to a specific module.
 * Owners with '*' have access to everything.
 */
export function hasPermission(permissions, required) {
    if (!permissions || permissions.length === 0)
        return false;
    if (permissions.includes('*') || permissions.includes('all'))
        return true;
    return permissions.includes(required);
}
export const auth = {
    getSession,
    getCurrentUserContext,
    hasPermission,
};
const availableStaffPermissions = ['billing', 'services', 'customers', 'inventory', 'purchases', 'reports'];
export function staffPermissions(permissions) {
    if (!Array.isArray(permissions))
        return ['billing', 'services'];
    return permissions.filter((permission) => typeof permission === 'string' && availableStaffPermissions.includes(permission));
}
export function invalidateUserAccess(userId) {
    userContextCache.delete(userId);
    for (const [key, entry] of sessionTokenCache) {
        if (entry.user.id === userId)
            sessionTokenCache.delete(key);
    }
}
