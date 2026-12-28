import { createClient } from '@supabase/supabase-js'

const {
  NEXT_PUBLIC_SUPABASE_URL: url,
  SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  GNAPIKA_OWNER_EMAIL: email,
  GNAPIKA_OWNER_PASSWORD: password,
  GNAPIKA_OWNER_NAME: name,
  GNAPIKA_ORGANIZATION_ID: selectedShop,
} = process.env

if (!url || !serviceKey || !email || !name || !password || password.length < 12) {
  console.error('Set Supabase server credentials, the owner email and name, and a password of at least 12 characters.')
  process.exit(1)
}

const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })

async function main() {
  const shops = await db.from('organizations').select('id, name').limit(2)
  if (shops.error) throw shops.error
  let shopId = selectedShop
  if (shopId) {
    const shop = await db.from('organizations').select('id').eq('id', shopId).single()
    if (shop.error) throw shop.error
  } else if (shops.data.length === 1) {
    shopId = shops.data[0].id
  } else if (shops.data.length === 0) {
    const shop = await db.from('organizations').insert({ name: 'Gnapika Computer Shopee' }).select('id').single()
    if (shop.error) throw shop.error
    shopId = shop.data.id
  } else {
    throw new Error('Set GNAPIKA_ORGANIZATION_ID to select the correct shop.')
  }

  const { data, error } = await db.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: name },
  })
  if (error) throw new Error('Owner account was not created: ' + error.message)
  const userId = data.user.id
  const profile = await db.from('user_profiles').insert({
    id: userId, organization_id: shopId, email: email.toLowerCase(), full_name: name,
  })
  if (profile.error) {
    await db.auth.admin.deleteUser(userId)
    throw profile.error
  }
  const membership = await db.from('organization_memberships').insert({
    user_profile_id: userId, organization_id: shopId, role: 'Owner',
  })
  if (membership.error) {
    await db.from('user_profiles').delete().eq('id', userId)
    await db.auth.admin.deleteUser(userId)
    throw membership.error
  }
  console.log('Owner account created.')
}

main().catch(error => {
  console.error(error.message || 'Could not provision the owner.')
  process.exitCode = 1
})
