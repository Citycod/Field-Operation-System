import Decimal from "decimal.js";
import type { DecimalCalculationPolicy } from "../schema/calculation-contracts";

export class CalculationFailure extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
type Node =
  | { kind: "literal"; value: string | boolean; numeric?: boolean }
  | { kind: "ref"; name: string }
  | { kind: "unary"; op: string; value: Node }
  | { kind: "binary"; op: string; left: Node; right: Node }
  | { kind: "call"; name: string; args: Node[] };
const fail = (code: string, message: string): never => {
  throw new CalculationFailure(code, message);
};
const own = (o: object, key: string) =>
  Object.prototype.hasOwnProperty.call(o, key);
export function isDecimalInput(value: unknown): value is string | number {
  return (
    (typeof value === "string" || typeof value === "number") &&
    String(value).length <= 256 &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(value)) &&
    (typeof value !== "number" || Number.isFinite(value))
  );
}
export function compareDecimalInputs(a: unknown, b: unknown): number {
  if (!isDecimalInput(a) || !isDecimalInput(b))
    return fail("TYPE", "Expected decimal values for comparison.");
  return new Decimal(a).cmp(new Decimal(b));
}
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
export const validCalculationName = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
  !forbidden.has(name) &&
  !["IF", "AND", "OR", "NOT", "true", "false"].includes(name);

export function parseAdvancedExpression(source: string): {
  ast: Node;
  references: string[];
} {
  if (typeof source !== "string" || !source.trim() || source.length > 8192)
    fail("SYNTAX", "Expression must contain 1–8192 characters.");
  const tokens: string[] = [];
  const re =
    /\s*(\d+(?:\.\d*)?|\.\d+|"(?:[^"\\]|\\["\\])*"|'(?:[^'\\]|\\['\\])*'|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?|===|!==|==|!=|<=|>=|&&|\|\||[+*/(),<>!?:-])/gy;
  let offset = 0;
  while (offset < source.trimEnd().length) {
    re.lastIndex = offset;
    const m = re.exec(source);
    if (!m)
      fail("SYNTAX", `Unsupported expression at character ${offset + 1}.`);
    tokens.push(m![1]);
    offset = re.lastIndex;
    if (tokens.length > 1024) fail("LIMIT", "Expression is too complex.");
  }
  let index = 0;
  let depth = 0;
  const refs = new Set<string>();
  const precedence: Record<string, number> = {
    OR: 1,
    "||": 1,
    AND: 2,
    "&&": 2,
    "==": 3,
    "===": 3,
    "!=": 3,
    "!==": 3,
    "<": 4,
    ">": 4,
    "<=": 4,
    ">=": 4,
    "+": 5,
    "-": 5,
    "*": 6,
    "/": 6,
  };
  const take = (token: string) => {
    if (tokens[index++] !== token) fail("SYNTAX", `Expected ${token}.`);
  };
  function expression(min = 0): Node {
    if (++depth > 64) fail("LIMIT", "Expression nesting exceeds 64.");
    const token = tokens[index++];
    let left: Node;
    if (!token) fail("SYNTAX", "Expected an expression.");
    if (["+", "-", "!", "NOT"].includes(token))
      left = { kind: "unary", op: token, value: expression(7) };
    else if (token === "(") {
      left = expression();
      take(")");
    } else if (/^(?:\d|\.)/.test(token))
      left = { kind: "literal", value: token, numeric: true };
    else if (token[0] === '"' || token[0] === "'")
      left = {
        kind: "literal",
        value: token.slice(1, -1).replace(/\\([\\"'])/g, "$1"),
      };
    else if (token === "true" || token === "false")
      left = { kind: "literal", value: token === "true" };
    else if (/^[A-Za-z_]/.test(token)) {
      if (token.split(".").some((part) => forbidden.has(part)))
        fail("REFERENCE", "Unsafe reference name.");
      if (tokens[index] === "(") {
        index++;
        const args: Node[] = [];
        if (tokens[index] !== ")") {
          do {
            args.push(expression());
            if (tokens[index] !== ",") break;
            index++;
          } while (true);
        }
        take(")");
        if (!["IF", "SUM", "MIN", "MAX", "COUNT"].includes(token))
          fail("SYNTAX", `Unknown function ${token}.`);
        if (
          (token === "IF" && args.length !== 3) ||
          (token !== "IF" && args.length === 0)
        )
          fail("SYNTAX", `Invalid arguments for ${token}.`);
        left = { kind: "call", name: token, args };
      } else {
        refs.add(token);
        left = { kind: "ref", name: token };
      }
    } else return fail("SYNTAX", `Unexpected token ${token}.`);
    while (own(precedence, tokens[index]) && precedence[tokens[index]] >= min) {
      const op = tokens[index++];
      left = {
        kind: "binary",
        op,
        left,
        right: expression(precedence[op] + 1),
      };
    }
    if (min === 0 && tokens[index] === "?") {
      index++;
      const yes = expression();
      take(":");
      left = { kind: "call", name: "IF", args: [left, yes, expression()] };
    }
    depth--;
    return left;
  }
  const ast = expression();
  if (index !== tokens.length)
    fail("SYNTAX", `Unexpected token ${tokens[index]}.`);
  return { ast, references: [...refs] };
}

const modes = {
  "half-up": Decimal.ROUND_HALF_UP,
  "half-even": Decimal.ROUND_HALF_EVEN,
  down: Decimal.ROUND_DOWN,
  floor: Decimal.ROUND_FLOOR,
  ceil: Decimal.ROUND_CEIL,
};
export function validateDecimalPolicy(policy: DecimalCalculationPolicy): void {
  if (
    !policy ||
    typeof policy.id !== "string" ||
    !policy.id.trim() ||
    !Number.isInteger(policy.scale) ||
    policy.scale < 0 ||
    policy.scale > 20 ||
    !Number.isInteger(policy.significantDigits) ||
    policy.significantDigits < 18 ||
    policy.significantDigits > 100 ||
    policy.significantDigits <= policy.scale ||
    !own(modes, policy.rounding) ||
    !["each-operation", "result"].includes(policy.roundingStage)
  )
    fail("POLICY", "An explicit valid decimal policy is required.");
}
/** Strict typed evaluation. There is no JavaScript compilation or eval. */
export function evaluateAdvancedExpression(
  source: string,
  resolve: (ref: string) => unknown,
  policy: DecimalCalculationPolicy,
): string;
export function evaluateAdvancedExpression(
  source: string,
  resolve: (ref: string) => unknown,
  policy: DecimalCalculationPolicy,
  typed: true,
): Decimal | string | boolean;
export function evaluateAdvancedExpression(
  source: string,
  resolve: (ref: string) => unknown,
  policy: DecimalCalculationPolicy,
  typed = false,
): Decimal | string | boolean {
  validateDecimalPolicy(policy);
  const D = Decimal.clone({
    precision: policy.significantDigits,
    rounding: modes[policy.rounding],
  });
  type Value = Decimal | string | boolean;
  function number(value: unknown): Decimal {
    if (Decimal.isDecimal(value)) return value as Decimal;
    if (
      typeof value === "number" &&
      (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
    )
      fail("TYPE", "Unsafe numeric input; supply a decimal string.");
    if (
      !["number", "string"].includes(typeof value) ||
      !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(value))
    )
      fail("TYPE", "Expected a decimal number.");
    if (String(value).length > 256)
      fail("LIMIT", "Numeric input is too large.");
    const result = new D(String(value));
    if (result.sd() > policy.significantDigits || Math.abs(result.e) > 100)
      fail("LIMIT", "Numeric input exceeds the decimal policy.");
    return result;
  }
  const bool = (v: Value): boolean =>
    typeof v === "boolean"
      ? v
      : fail("TYPE", "Logical conditions must be boolean.");
  const bound = (v: Decimal): Decimal => {
    if (!v.isFinite() || Math.abs(v.e) > 100)
      fail("LIMIT", "Calculation exceeds numeric bounds.");
    return policy.roundingStage === "each-operation"
      ? v.toDecimalPlaces(policy.scale, modes[policy.rounding])
      : v;
  };
  function run(node: Node): Value {
    if (node.kind === "literal")
      return node.numeric ? number(node.value) : node.value;
    if (node.kind === "ref") {
      const value = resolve(node.name);
      if (value === undefined || value === null || value === "")
        fail("MISSING_VALUE", `Missing value for ${node.name}.`);
      if (typeof value === "boolean") return value;
      if (
        typeof value === "string" &&
        !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)
      )
        return value;
      return number(value);
    }
    if (node.kind === "unary") {
      const v = run(node.value);
      return ["!", "NOT"].includes(node.op)
        ? !bool(v)
        : node.op === "-"
          ? bound(number(v).neg())
          : number(v);
    }
    if (node.kind === "call") {
      if (node.name === "IF")
        return run(node.args[bool(run(node.args[0])) ? 1 : 2]);
      const values = node.args.map((arg) => number(run(arg)));
      if (node.name === "COUNT") return new D(values.length);
      if (node.name === "MIN") return D.min(...values);
      if (node.name === "MAX") return D.max(...values);
      return values.reduce((sum, v) => bound(sum.add(v)), new D(0));
    }
    const left = run(node.left);
    if (["AND", "&&"].includes(node.op))
      return bool(left) && bool(run(node.right));
    if (["OR", "||"].includes(node.op))
      return bool(left) || bool(run(node.right));
    const right = run(node.right);
    if (["==", "===", "!=", "!=="].includes(node.op)) {
      const equal =
        Decimal.isDecimal(left) && Decimal.isDecimal(right)
          ? (left as Decimal).eq(right as Decimal)
          : typeof left === typeof right && left === right;
      return ["!=", "!=="].includes(node.op) ? !equal : equal;
    }
    const a = number(left),
      b = number(right);
    switch (node.op) {
      case "<":
        return a.lt(b);
      case "<=":
        return a.lte(b);
      case ">":
        return a.gt(b);
      case ">=":
        return a.gte(b);
      case "+":
        return bound(a.add(b));
      case "-":
        return bound(a.sub(b));
      case "*":
        return bound(a.mul(b));
      case "/":
        if (b.isZero()) fail("DIVISION_BY_ZERO", "Division by zero.");
        return bound(a.div(b));
      default:
        return fail("SYNTAX", "Unsupported operation.");
    }
  }
  const result = run(parseAdvancedExpression(source).ast);
  if (typed) return result;
  return number(result).toFixed(policy.scale, modes[policy.rounding]);
}
