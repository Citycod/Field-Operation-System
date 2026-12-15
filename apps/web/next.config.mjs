import { buildQuickJsWorker } from '../../tools/build-quickjs-worker.mjs';

await buildQuickJsWorker();

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['decimal.js'],
  outputFileTracingIncludes: {
    '/api/formulas/test-code': ['./.quickjs-runtime/**'],
    '/api/forms/*/submissions': ['./.quickjs-runtime/**'],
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
