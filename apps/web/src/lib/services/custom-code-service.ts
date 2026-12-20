import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { resolve as resolvePath } from 'node:path';
import { existsSync } from 'node:fs';
import ts from 'typescript';
import Decimal from 'decimal.js';
import type { CodeCalculationRequest } from '@field/form-engine';
import { validateDecimalPolicy, type DecimalCalculationPolicy } from '@field/form-engine';
import { compileEasyCode, EASY_TRANSFORM_VERSION } from './easy-code';

export type CustomCodeLanguage = 'javascript' | 'typescript';
export interface CustomCodeResult { value: unknown; durationMs: number; }
export type CustomCodeOutputType = 'decimal' | 'boolean' | 'string';
export function customCodeCompilerVersion(language: CustomCodeLanguage, mode: 'easy' | 'advanced' = 'advanced'): string {
  const compiler = language === 'typescript' ? `typescript-${ts.version}` : 'javascript-es2020-v1';
  return mode === 'easy' ? `${compiler}+${EASY_TRANSFORM_VERSION}` : compiler;
}

const MAX_SOURCE_LENGTH = 32_000;
const MAX_INPUT_BYTES = 64_000;
const MAX_OUTPUT_BYTES = 64_000;
const MAX_EXECUTION_MS = 1_000;
const MEMORY_LIMIT_BYTES = 16 * 1024 * 1024;

/** Compile scripts before saving. Only a single function body is accepted; module access is unavailable. */
export function compileCustomCode(source: string, language: CustomCodeLanguage, mode: 'easy' | 'advanced' = 'advanced', parameters: string[] = []): string {
  if (typeof source !== 'string' || source.length < 1 || source.length > MAX_SOURCE_LENGTH) {
    throw new Error('Custom code must contain between 1 and 32,000 characters.');
  }
  if (!['javascript', 'typescript'].includes(language)) throw new Error('Unsupported custom code language.');
  if (/\b(import|export)\s/m.test(source)) throw new Error('Module imports and exports are not supported in the isolated runtime.');
  const prepared = mode === 'easy' ? compileEasyCode(source, language, parameters) : source;
  const transpiled = language === 'typescript' ? ts.transpileModule(prepared, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None, strict: true, noEmitHelpers: true },
    reportDiagnostics: true,
  }) : null;
  const diagnostics = transpiled?.diagnostics?.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error) ?? [];
  if (diagnostics.length) throw new Error(`TypeScript compilation failed: ${diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')).join('; ')}`);
  const compiled = transpiled?.outputText ?? prepared;
  if (/\b(import|export)\s/m.test(compiled)) throw new Error('Compiled code contains unsupported module access.');
  if (!/\bfunction\s+calculate\s*\(/.test(compiled) && !/\bconst\s+calculate\s*=\s*(?:async\s*)?\(/.test(compiled)) {
    throw new Error('Define calculate(input) as a function.');
  }
  return compiled;
}

/** Each invocation receives a fresh QuickJS runtime in a separate worker. */
export async function executeCustomCode(source: string, language: CustomCodeLanguage, inputs: Record<string, unknown>, outputType?: CustomCodeOutputType, policy?: DecimalCalculationPolicy): Promise<CustomCodeResult> {
  if (policy) validateDecimalPolicy(policy);
  const code = compileCustomCode(source, language);
  // Keep the legacy flat parameters while exposing namespaced authoring inputs.
  // Both namespaces contain only the declared JSON inputs supplied by callers.
  const input = JSON.stringify({ ...inputs, fields: inputs.fields ?? inputs, variables: inputs.variables ?? inputs });
  if (input === undefined || Buffer.byteLength(input) > MAX_INPUT_BYTES) throw new Error('Custom code inputs must be JSON under 64 KB.');
  const started = Date.now();
  return new Promise((resolve, reject) => {
    // Resolve the traced file from the Next application root. Using `new URL()`
    // here makes webpack emit a worker chunk under a synthetic path that is not
    // present in Next's standalone/serverless function output.
    const bundledWorker = resolvePath(process.cwd(), '.quickjs-runtime/quickjs-worker.mjs');
    const sourceWorker = resolvePath(process.cwd(), 'src/lib/services/quickjs-worker.mjs');
    const workerFile = process.env.NODE_ENV === 'test' && existsSync(sourceWorker)
      ? sourceWorker : existsSync(bundledWorker) ? bundledWorker : sourceWorker;
    const worker = new Worker(workerFile, {
      workerData: { code, input, memoryLimitBytes: MEMORY_LIMIT_BYTES, policy: policy ? { significantDigits: policy.significantDigits, rounding: policy.rounding } : null },
      resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 },
    });
    let settled = false;
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else {
        if (outputType === 'decimal' && (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value))) {
          reject(new Error('Decimal output must be returned as a plain decimal string.'));
          return;
        }
        if (outputType === 'boolean' && typeof value !== 'boolean') { reject(new Error('Boolean output must be a boolean.')); return; }
        if (outputType === 'string' && typeof value !== 'string') { reject(new Error('Text output must be a string.')); return; }
        const encoded = JSON.stringify(value);
        if (encoded === undefined || Buffer.byteLength(encoded) > MAX_OUTPUT_BYTES) reject(new Error('Custom code output must be JSON under 64 KB.'));
        else resolve({ value, durationMs: Date.now() - started });
      }
    };
    const timer = setTimeout(() => finish(new Error('Custom code exceeded the 1,000 ms execution limit.')), MAX_EXECUTION_MS);
    worker.once('message', (message: { ok: boolean; value?: unknown; error?: string }) =>
      message.ok ? finish(undefined, message.value) : finish(new Error(message.error ?? 'Custom code execution failed.')));
    worker.once('error', error => finish(new Error(`Custom code worker failed: ${error.message}`)));
    worker.once('exit', code => { if (!settled && code !== 0) finish(new Error(`Custom code worker exited with code ${code}.`)); });
  });
}

export async function executePinnedCode(request: CodeCalculationRequest): Promise<string | boolean> {
  const { version, inputs } = request;
  if (version.engineVersion !== 'quickjs-v1' || !version.compiledCode) throw new Error('Pinned code formula is invalid.');
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined)
      .map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
    return JSON.stringify(value);
  };
  const { contentHash: _hash, testAttestation: _test, ...content } = version as typeof version & { testAttestation?: unknown };
  if (version.contentHash !== `sha256:${createHash('sha256').update(canonical(content)).digest('hex')}`)
    throw new Error('FORMULA_INTEGRITY: Stored code or its content hash is invalid.');
  for (const parameter of version.parameters) {
    const value = inputs[parameter.key];
    if (parameter.required && (value === undefined || value === null || value === '')) throw new Error(`Missing required code input ${parameter.key}.`);
    if (value !== undefined && (parameter.required || value !== '') && (parameter.type === 'decimal' ? typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) : typeof value !== parameter.type)) throw new Error(`Invalid code input ${parameter.key}.`);
  }
  const output = (await executeCustomCode(version.compiledCode, 'javascript', inputs, version.output.type, version.output.policy)).value;
  if (version.output.type !== 'decimal') return output as string | boolean;
  const policy = version.output.policy;
  const rounding = { 'half-up': Decimal.ROUND_HALF_UP, 'half-even': Decimal.ROUND_HALF_EVEN, down: Decimal.ROUND_DOWN, floor: Decimal.ROUND_FLOOR, ceil: Decimal.ROUND_CEIL }[policy.rounding];
  return new Decimal(output as string).toFixed(policy.scale, rounding);
}
