import ts from 'typescript';

export const EASY_TRANSFORM_VERSION = 'easy-decimal-v1';
export const EASY_HELPERS = ['percent', 'min', 'max', 'round', 'sum', 'between', 'bands', 'ifBlank'] as const;
const helpers = new Set<string>(EASY_HELPERS);
const name = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const reserved = new Set(['input', '__easy', 'calculate', 'Decimal', 'process', 'globalThis', 'require', 'fetch', 'Math', 'Number', 'JSON']);
const forbidden = new Set([...reserved, 'parseFloat', 'parseInt', 'eval', 'Function', 'Date']);

function parse(source: string, language: 'javascript' | 'typescript') {
  const file = ts.createSourceFile(`formula.${language === 'typescript' ? 'ts' : 'js'}`, source, ts.ScriptTarget.ES2020, true,
    language === 'typescript' ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const diagnostic = (file as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
  if (diagnostic) {
    const line = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
    throw new Error(`Line ${line}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')} Check the punctuation on this line.`);
  }
  return file;
}

export function detectEasyInputs(source: string, language: 'javascript' | 'typescript') {
  const file = parse(source, language);
  const declared = new Set<string>();
  const assigned = new Set<string>();
  const used = new Map<string, { text: boolean; boolean: boolean }>();
  const add = (key: string, hint?: 'text' | 'boolean') => {
    if (helpers.has(key) || reserved.has(key)) return;
    const prior = used.get(key) ?? { text: false, boolean: false };
    if (hint) prior[hint] = true;
    used.set(key, prior);
  };
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declared.add(node.name.text);
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) assigned.add(node.left.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const reference = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      if (ts.isVariableDeclaration(parent) && parent.name === node) return;
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) return;
      if (ts.isPropertyAssignment(parent) && parent.name === node) return;
      if (ts.isCallExpression(parent) && parent.expression === node && helpers.has(node.text)) return;
      if (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) return;
      if (ts.isTypeReferenceNode(parent)) return;
      add(node.text, ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken ? 'boolean'
        : ts.isIfStatement(parent) && parent.expression === node ? 'boolean'
        : ts.isBinaryExpression(parent) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind) ? 'boolean'
          : ts.isBinaryExpression(parent) && (ts.isStringLiteral(parent.left) || ts.isStringLiteral(parent.right)) ? 'text' : undefined);
    }
    ts.forEachChild(node, reference);
  };
  reference(file);
  return { inputs: [...used].filter(([key]) => !declared.has(key) && !assigned.has(key)).map(([key, hint]) => ({ key,
    type: hint.boolean ? 'boolean' as const : hint.text ? 'string' as const : 'decimal' as const })),
    assigned: [...assigned].filter(key => !declared.has(key)) };
}

export function compileEasyCode(source: string, language: 'javascript' | 'typescript', parameterNames: string[]): string {
  const file = parse(source, language);
  const detected = detectEasyInputs(source, language);
  const supplied = new Set(parameterNames);
  for (const key of parameterNames) if (!name.test(key) || reserved.has(key) || helpers.has(key)) throw new Error(`${key} cannot be used as an Easy-mode input name. Rename the input.`);
  for (const input of detected.inputs) if (!supplied.has(input.key)) throw new Error(`${input.key} is not defined. Add it as an input?`);
  const factory = ts.factory;
  const fail = (node: ts.Node, message: string): never => {
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    throw new Error(`Line ${line}: ${message}`);
  };
  const checkNames = (node: ts.Node) => {
    if (ts.isIdentifier(node) && forbidden.has(node.text)) fail(node, `${node.text} is not available in Easy mode. Use a declared input or the built-in helpers.`);
    if ((ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && helpers.has(node.name.text)) ||
        (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && helpers.has(node.left.text)))
      fail(node, 'A built-in helper name cannot be changed. Rename this variable.');
    ts.forEachChild(node, checkNames);
  };
  checkNames(file);
  const call = (method: string, args: ts.Expression[]) => factory.createCallExpression(
    factory.createPropertyAccessExpression(factory.createIdentifier('__easy'), method), undefined, args);
  const operations = new Map<ts.SyntaxKind, string>([
    [ts.SyntaxKind.PlusToken, 'plus'], [ts.SyntaxKind.MinusToken, 'minus'],
    [ts.SyntaxKind.AsteriskToken, 'times'], [ts.SyntaxKind.SlashToken, 'div'], [ts.SyntaxKind.PercentToken, 'mod'],
    [ts.SyntaxKind.GreaterThanToken, 'gt'], [ts.SyntaxKind.GreaterThanEqualsToken, 'gte'],
    [ts.SyntaxKind.LessThanToken, 'lt'], [ts.SyntaxKind.LessThanEqualsToken, 'lte'],
    [ts.SyntaxKind.EqualsEqualsToken, 'eq'], [ts.SyntaxKind.EqualsEqualsEqualsToken, 'eq'],
    [ts.SyntaxKind.ExclamationEqualsToken, 'neq'], [ts.SyntaxKind.ExclamationEqualsEqualsToken, 'neq'],
  ]);
  const transformer: ts.TransformerFactory<ts.SourceFile> = context => root => {
    const visit: ts.Visitor = node => {
      if (ts.isNumericLiteral(node)) return call('literal', [factory.createStringLiteral(node.text)]);
      if (ts.isBinaryExpression(node)) {
        const op = operations.get(node.operatorToken.kind);
        if (op) return call(op, [ts.visitNode(node.left, visit) as ts.Expression, ts.visitNode(node.right, visit) as ts.Expression]);
        if (![ts.SyntaxKind.EqualsToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))
          return fail(node, 'This operator is not available for money. Use a normal assignment and +, -, *, / or %.');
      }
      if (ts.isPrefixUnaryExpression(node) && [ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken].includes(node.operator))
        return call(node.operator === ts.SyntaxKind.MinusToken ? 'neg' : 'literal', [ts.visitNode(node.operand, visit) as ts.Expression]);
      if (ts.isPostfixUnaryExpression(node) || (ts.isPrefixUnaryExpression(node) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)))
        return fail(node, 'Increment and decrement are not available for money. Use an explicit assignment.');
      if (ts.isNewExpression(node) || ts.isElementAccessExpression(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))
        return fail(node, 'This construct is not available in Easy mode. Use the listed helpers or switch to Advanced.');
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !helpers.has(node.expression.text))
        return fail(node, `Use one of the listed helpers instead of ${node.expression.text}().`);
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression))
        return fail(node, 'Method calls are not available in Easy mode. Switch to Advanced if needed.');
      if (ts.isWhileStatement(node) || ts.isForStatement(node) || ts.isDoStatement(node) || ts.isForOfStatement(node))
        return fail(node, 'Loops are not available in Easy mode. Use sum(list) or switch to Advanced.');
      if (ts.isReturnStatement(node) && node.expression)
        return factory.updateReturnStatement(node, call('result', [ts.visitNode(node.expression, visit) as ts.Expression]));
      return ts.visitEachChild(node, visit, context);
    };
    return ts.visitNode(root, visit) as ts.SourceFile;
  };
  const transformed = ts.transform(file, [transformer]);
  try {
    const body = ts.createPrinter().printFile(transformed.transformed[0]);
    const bindings = parameterNames.map(key => `const ${key} = input[${JSON.stringify(key)}];`).join('\n');
    const locals = detected.assigned.map(key => `let ${key};`).join('\n');
    return `function calculate(input) {\n${bindings}\n${locals}\n${body}\n}`;
  } finally { transformed.dispose(); }
}
