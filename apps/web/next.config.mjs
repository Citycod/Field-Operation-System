/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['quickjs-emscripten'],
  outputFileTracingIncludes: {
    '/api/formulas/test-code': ['./src/lib/services/quickjs-worker.mjs', './node_modules/quickjs-emscripten/dist/**', './node_modules/.pnpm/quickjs-emscripten*/node_modules/quickjs-emscripten/dist/**', './node_modules/decimal.js/**'],
    '/api/forms/*/submissions': ['./src/lib/services/quickjs-worker.mjs', './node_modules/quickjs-emscripten/dist/**', './node_modules/.pnpm/quickjs-emscripten*/node_modules/quickjs-emscripten/dist/**', './node_modules/decimal.js/**'],
  },
  transpilePackages: ['@field/ui', '@field/types', '@field/config', '@field/form-engine', '@field/form-renderer', '@field/form-builder'],
  images: {
    remotePatterns: [
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '8055',
      },
    ],
  },
};

export default nextConfig;
