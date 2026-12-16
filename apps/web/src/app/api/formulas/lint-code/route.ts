import { NextRequest, NextResponse } from 'next/server';
import ts from 'typescript';
import { authenticatedFormulaService } from '@/lib/services/server-formula-service';
import { formulaApiError } from '@/lib/forms/formula-api-response';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { organizationId?: string; source?: string; language?: string };
    if (!body.organizationId || typeof body.source !== 'string' || body.source.length > 50000 || !['javascript', 'typescript'].includes(body.language ?? '')) {
      return NextResponse.json({ error: 'Organization, valid language and code up to 50 KB are required.' }, { status: 400 });
    }
    const { service, userId } = await authenticatedFormulaService();
    await service.list(userId, body.organizationId);
    const source = body.source;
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
