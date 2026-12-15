import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appRoot = path.join(repoRoot, 'apps', 'web');
const outputDir = path.join(appRoot, '.quickjs-runtime');

export async function buildQuickJsWorker() {
  const packageStore = path.join(repoRoot, 'node_modules', '.pnpm');
  const esbuildEntry = readdirSync(packageStore).find(name => name.startsWith('esbuild@'));
  if (!esbuildEntry) throw new Error('esbuild is required to bundle the isolated QuickJS worker.');
  const requireFromEsbuild = createRequire(path.join(packageStore, esbuildEntry, 'node_modules', 'esbuild', 'package.json'));
  const { build } = requireFromEsbuild('esbuild');
  const requireFromApp = createRequire(path.join(appRoot, 'package.json'));
  const syncWasmPackage = readdirSync(packageStore).find(name => name.startsWith('@jitl+quickjs-wasmfile-release-sync@'));
  if (!syncWasmPackage) throw new Error('QuickJS release WASM package is missing from the frozen dependency installation.');

  mkdirSync(outputDir, { recursive: true });
  await build({
    entryPoints: [path.join(appRoot, 'src', 'lib', 'services', 'quickjs-worker.mjs')],
    outfile: path.join(outputDir, 'quickjs-worker.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    loader: { '.wasm': 'file' },
    assetNames: 'quickjs-[name]-[hash]',
    sourcemap: false,
    minify: true,
  });
  copyFileSync(requireFromApp.resolve('decimal.js'), path.join(outputDir, 'decimal.js'));
  copyFileSync(path.join(packageStore, syncWasmPackage, 'node_modules', '@jitl', 'quickjs-wasmfile-release-sync', 'dist', 'emscripten-module.wasm'), path.join(outputDir, 'emscripten-module.wasm'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildQuickJsWorker();
  console.log('QuickJS worker bundle and WASM assets written to apps/web/.quickjs-runtime.');
}
