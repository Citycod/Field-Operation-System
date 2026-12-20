import { NextRequest, NextResponse } from 'next/server';
import ts from 'typescript';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';
import { detectEasyInputs } from '@/lib/services/easy-code';
import { compileCustomCode } from '@/lib/services/custom-code-service';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: string; source?: string; language?: string; authoringMode?: string; fields?: string[]; variables?: string[] };
    if (!body.organizationId || typeof body.source !== 'string' || body.source.length > 50000 || !['javascript', 'typescript'].includes(body.language ?? '')) {
      return NextResponse.json({ error: 'Organization, valid language and code up to 50 KB are required.' }, { status: 400 });
    }
    const { service, userId } = await authenticatedFormulaService();
    await service.list(userId, body.organizationId);
    const source = body.source;
    if (body.authoringMode === 'easy') {
      const language = body.language as 'javascript' | 'typescript';
      try {
        const detected = detectEasyInputs(source, language);
        const supplied = [...(body.fields ?? []), ...(body.variables ?? [])];
        const suggestedInputs = detected.inputs.filter(item => !supplied.includes(item.key));
        compileCustomCode(source, language, 'easy', [...supplied, ...suggestedInputs.map(item => item.key)]);
        return NextResponse.json({ diagnostics: [], suggestedInputs });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Check this formula.';
        const line = Number(/^Line (\d+):/.exec(message)?.[1] ?? 1);
        const start = source.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
        return NextResponse.json({ diagnostics: [{ from: start, to: Math.min(source.length, start + 1), severity: 'error', message }], suggestedInputs: [] });
      }
    }
    const isTs = body.language === 'typescript';
    const filename = isTs ? 'formula.ts' : 'formula.js';
    const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, noEmit: true,
      allowJs: !isTs, checkJs: false, strict: false, skipLibCheck: true };
    const prelude = isTs ? 'declare const Decimal: any;\n' : '';
    const host = ts.createCompilerHost(options);
    const originalGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (file, version, onError, shouldCreateNewSourceFile) => file === filename
      ? ts.createSourceFile(file, `${prelude}${source}`, version, true, isTs ? ts.ScriptKind.TS : ts.ScriptKind.JS)
      : originalGetSourceFile(file, version, onError, shouldCreateNewSourceFile);
    host.fileExists = ((original) => (file: string) => file === filename || original(file))(host.fileExists.bind(host));
    host.readFile = ((original) => (file: string) => file === filename ? `${prelude}${source}` : original(file))(host.readFile.bind(host));
    const program = ts.createProgram([filename], options, host);
    const file = program.getSourceFile(filename);
    const offset = prelude.length;
    const diagnostics = file ? [...program.getSyntacticDiagnostics(file), ...(isTs ? program.getSemanticDiagnostics(file) : [])]
      .filter(item => item.start !== undefined && item.start >= offset)
      .map(item => ({ from: Math.max(0, (item.start ?? 0) - offset), to: Math.min(source.length, (item.start ?? 0) - offset + Math.max(1, item.length ?? 1)),
        severity: 'error', message: ts.flattenDiagnosticMessageText(item.messageText, '\n'), line: file.getLineAndCharacterOfPosition(item.start ?? 0).line })) : [];
    return NextResponse.json({ diagnostics });
  } catch (error) { return formulaApiError(error); }
}
