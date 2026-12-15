import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: workspaceRoot,
  serverExternalPackages: ['quickjs-emscripten', 'quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync', '@jitl/quickjs-wasmfile-release-asyncify', 'decimal.js'],
  outputFileTracingIncludes: {
    '/api/formulas/test-code': ['./src/lib/services/quickjs-worker.mjs', './node_modules/quickjs-emscripten/**', './node_modules/quickjs-emscripten-core/**', '../../node_modules/.pnpm/quickjs-emscripten*/node_modules/quickjs-emscripten/**', '../../node_modules/.pnpm/quickjs-emscripten-core*/node_modules/quickjs-emscripten-core/**', '../../node_modules/.pnpm/@jitl+quickjs-wasmfile-release-sync*/node_modules/@jitl/quickjs-wasmfile-release-sync/**', '../../node_modules/.pnpm/@jitl+quickjs-wasmfile-release-asyncify*/node_modules/@jitl/quickjs-wasmfile-release-asyncify/**', './node_modules/decimal.js/**', '../../node_modules/.pnpm/decimal.js*/node_modules/decimal.js/**'],
    '/api/forms/*/submissions': ['./src/lib/services/quickjs-worker.mjs', './node_modules/quickjs-emscripten/**', './node_modules/quickjs-emscripten-core/**', '../../node_modules/.pnpm/quickjs-emscripten*/node_modules/quickjs-emscripten/**', '../../node_modules/.pnpm/quickjs-emscripten-core*/node_modules/quickjs-emscripten-core/**', '../../node_modules/.pnpm/@jitl+quickjs-wasmfile-release-sync*/node_modules/@jitl/quickjs-wasmfile-release-sync/**', '../../node_modules/.pnpm/@jitl+quickjs-wasmfile-release-asyncify*/node_modules/@jitl/quickjs-wasmfile-release-asyncify/**', './node_modules/decimal.js/**', '../../node_modules/.pnpm/decimal.js*/node_modules/decimal.js/**'],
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
