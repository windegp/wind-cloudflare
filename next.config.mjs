if (process.argv.includes("dev")) {
  const { initOpenNextCloudflareForDev } = await import("@opennextjs/cloudflare");
  initOpenNextCloudflareForDev();
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // ============================================
  // 🌐 LEGACY BROWSER COMPATIBILITY
  // ============================================
  transpilePackages: ['firebase', '@firebase/app', '@firebase/auth', '@firebase/database', '@firebase/firestore', '@firebase/storage', '@firebase/component', '@firebase/util', 'swr'],
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error'] } : false,
  },

  // ============================================
  // 🖼️ IMAGE OPTIMIZATION CONFIGURATION
  // ============================================
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.imagekit.io',
      },
      {
        protocol: 'https',
        hostname: 'media.windeg.com',
      },
      {
        protocol: 'https',
        hostname: '**.firebasestorage.googleapis.com',
      },
      {
        protocol: 'https',
        hostname: 'firebasestorage.googleapis.com',
      },
    ],
  },

  // ============================================
  // 🛡️ SECURITY HEADERS
  // (CSP مؤجلة عمداً: الموقع بيحمّل سكريبتات Meta/TikTok/Kashier وتحتاج قائمة دقيقة أولاً)
  // ============================================
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
    ];
  },

  // ============================================
  // 🔄 REDIRECTS FOR SEO
  // ============================================
  async redirects() {
    return [
      {
        // /collections/all رابط قديم كان بيرجع 404؛ كل المنتجات عايشة في shop-all.
        source: '/collections/all',
        destination: '/collections/shop-all',
        permanent: true,
      },
      {
        source: '/product/:path*',
        destination: '/products/:path*',
        permanent: true, // مهم جداً للـ SEO
      },
      {
        // روابط متجر قديمة من نوع /collections/<أي قسم>/products/<handle>
        // (نمط Shopify): بتتحول لصفحة المنتج نفسها. القاعدة عامة لأي قسم.
        source: '/collections/:collection/products/:handle',
        destination: '/products/:handle',
        permanent: true,
      },
      {
        // روابط أقسام قديمة كانت بترجع 404 (بدون /collections):
        // /new-arrivals و/women's-winter-collection (مع أو بدون ترميز %27).
        // القايمة في الرابط واحد، فأي قسم تاني يتضاف بنفس الشكل.
        source: "/:slug(new-arrivals|women(?:%27|')?s-winter-collection)",
        destination: '/collections/:slug',
        permanent: true,
      },
      {
        // صفحات قديمة بنمط /pages/<slug> → /policies/<slug>.
        // محصورة في الـslug اللي له صفحة سياسة فعلية، مش كل /pages/*.
        source: '/pages/:slug(terms-of-service)',
        destination: '/policies/:slug',
        permanent: true,
      },
    ];
  },

  // ============================================
  // 🔥 FIREBASE EDGE COMPATIBILITY (Cloudflare Pages)
  // ============================================
  webpack: (config, { isServer, nextRuntime }) => {
    if (isServer && nextRuntime === 'edge') {
      config.resolve.alias = {
        ...config.resolve.alias,
        '@firebase/firestore': '@firebase/firestore/dist/index.cjs.js',
      };
    }
    return config;
  },
};

export default nextConfig;
