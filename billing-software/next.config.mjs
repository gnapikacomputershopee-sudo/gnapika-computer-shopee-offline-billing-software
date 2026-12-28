/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      {
        source: '/signup',
        destination: '/auth/signup',
        permanent: false,
      },
      {
        source: '/login',
        destination: '/auth/login',
        permanent: false,
      },
      {
        source: '/dashboard/products',
        destination: '/dashboard/purchases',
        permanent: false,
      },
      {
        source: '/dashboard/products/new',
        destination: '/dashboard/purchases',
        permanent: false,
      },
    ]
  },
}

export default nextConfig
