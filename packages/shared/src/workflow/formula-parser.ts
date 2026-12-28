/** 工作流公式表达式解析器：无依赖、无动态代码执行，把公式文本解析为受限 AST。 */

export interface LiteralNode {
  type: 'L';
  value: unknown;
}
export interface IdentifierNode {
  type: 'I';
  name: string;
}
export interface CallNode {
  type: 'C';
  callee: FormulaNode;
  arguments: FormulaNode[];
}
export interface MemberNode {
  type: 'M';
  object: FormulaNode;
  property: FormulaNode;
}
export interface ArrayNode {
  type: 'A';
  elements: FormulaNode[];
}
export interface UnaryNode {
  type: 'U';
  operator: string;
  argument: FormulaNode;
}
export interface BinaryNode {
  type: 'B';
  operator: string;
  left: FormulaNode;
  right: FormulaNode;
}
export interface LogicalNode {
  type: 'G';
  operator: string;
  left: FormulaNode;
  right: FormulaNode;
}
export interface ConditionalNode {
  type: 'Q';
  test: FormulaNode;
  consequent: FormulaNode;
  alternate: FormulaNode;
}

export type FormulaNode =
  | LiteralNode
  | IdentifierNode
  | CallNode
  | MemberNode
  | ArrayNode
  | UnaryNode
  | BinaryNode
  | LogicalNode
  | ConditionalNode;

interface Token {
  type: 'number' | 'string' | 'identifier' | 'operator' | 'eof';
  value: string | number;
}

const BINARY_PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '|': 3,
  '^': 4,
  '&': 5,
  '==': 6,
  '!=': 6,
  '===': 6,
  '!==': 6,
  '<': 7,
  '<=': 7,
  '>': 7,
  '>=': 7,
  '+': 8,
  '-': 8,
  '*': 9,
  '/': 9,
  '%': 9,
  '**': 10,
};

const MULTI_CHAR_OPERATORS = ['===', '!==', '**', '==', '!=', '<=', '>=', '&&', '||'];
const SINGLE_CHAR_OPERATORS = new Set('+-*/%<>!~&|^?:,()[]'.split(''));

function readString(source: string, start: number): { value: string; next: number } {
  const quote = source[start];
  let value = '';
  let index = start + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === quote) return { value, next: index + 1 };
    if (char !== '\\') {
      value += char;
      index += 1;
      continue;
    }
    index += 1;
    if (index >= source.length) throw new Error();
    const escaped = source[index];
    if (escaped === 'n') value += '\n';
    else if (escaped === 'r') value += '\r';
    else if (escaped === 't') value += '\t';
    else if (escaped === 'b') value += '\b';
    else if (escaped === 'f') value += '\f';
    else if (escaped === 'v') value += '\v';
    else if (escaped === '0') value += '\0';
    else if (escaped === 'x') {
      const hex = source.slice(index + 1, index + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error();
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 2;
    } else if (escaped === 'u') {
      const hex = source.slice(index + 1, index + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error();
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 4;
    } else {
      value += escaped;
    }
    index += 1;
  }
  throw new Error();
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '"' || char === "'") {
      const { value, next } = readString(source, index);
      tokens.push({ type: 'string', value });
      index = next;
      continue;
    }
    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
      const raw = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(source.slice(index))?.[0];
      if (!raw) throw new Error();
      const value = Number(raw);
      if (!Number.isFinite(value)) throw new Error();
      tokens.push({ type: 'number', value });
      index += raw.length;
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let end = index + 1;
      while (end < source.length && /[A-Za-z0-9_$]/.test(source[end])) end += 1;
      tokens.push({ type: 'identifier', value: source.slice(index, end) });
      index = end;
      continue;
    }
    const multi = MULTI_CHAR_OPERATORS.find((operator) => source.startsWith(operator, index));
    if (multi) {
      tokens.push({ type: 'operator', value: multi });
      index += multi.length;
      continue;
    }
    if (SINGLE_CHAR_OPERATORS.has(char)) {
      tokens.push({ type: 'operator', value: char });
      index += 1;
      continue;
    }
    throw new Error();
  }
  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

/** 解析表达式为受限 AST；语法错误或非法字符返回 null。 */
export function parseFormulaAst(source: string): FormulaNode | null {
  try {
    const tokens = tokenize(source);
    let index = 0;
    const fail = (): never => {
      throw new Error();
    };
    const peek = (): Token => tokens[index]!;
    const next = (): Token => tokens[index++]!;
    const matchOp = (operator: string): boolean => {
      const token = peek();
      if (token.type !== 'operator' || token.value !== operator) return false;
      index += 1;
      return true;
    };
    const expectOp = (operator: string): void => {
      if (!matchOp(operator)) fail();
    };
    const parseBinary = (minPrecedence: number): FormulaNode => {
      let left = parseUnary();
      for (;;) {
        const token = peek();
        if (token.type !== 'operator') break;
        const operator = String(token.value);
        const precedence = BINARY_PRECEDENCE[operator];
        if (precedence === undefined || precedence < minPrecedence) break;
        next();
        const right = parseBinary(operator === '**' ? precedence : precedence + 1);
        left =
          operator === '&&' || operator === '||'
            ? { type: 'G', operator, left, right }
            : { type: 'B', operator, left, right };
      }
      return left;
    };
    const parseConditional = (): FormulaNode => {
      const test = parseBinary(1);
      if (!matchOp('?')) return test;
      const consequent = parseConditional();
      expectOp(':');
      return { type: 'Q', test, consequent, alternate: parseConditional() };
    };
    const parsePostfix = (): FormulaNode => {
      let node = parsePrimary();
      for (;;) {
        if (matchOp('(')) {
          const args: FormulaNode[] = [];
          if (!matchOp(')')) {
            do {
              args.push(parseConditional());
              if (matchOp(')')) break;
              expectOp(',');
              if (matchOp(')')) break;
            } while (true);
          }
          node = { type: 'C', callee: node, arguments: args };
        } else if (matchOp('[')) {
          const property = parseConditional();
          expectOp(']');
          node = { type: 'M', object: node, property };
        } else {
          break;
        }
      }
      return node;
    };
    const parseUnary = (): FormulaNode => {
      const token = peek();
      if (token.type === 'operator' && ['!', '+', '-', '~'].includes(String(token.value))) {
        next();
        return { type: 'U', operator: String(token.value), argument: parseUnary() };
      }
      return parsePostfix();
    };
    const parsePrimary = (): FormulaNode => {
      const token = next();
      if (token.type === 'number' || token.type === 'string') return { type: 'L', value: token.value };
      if (token.type === 'identifier') {
        const name = String(token.value);
        if (name === 'true') return { type: 'L', value: true };
        if (name === 'false') return { type: 'L', value: false };
        return { type: 'I', name };
      }
      if (token.type === 'operator' && token.value === '(') {
        const node = parseConditional();
        expectOp(')');
        return node;
      }
      if (token.type === 'operator' && token.value === '[') {
        const elements: FormulaNode[] = [];
        if (!matchOp(']')) {
          do {
            elements.push(parseConditional());
            if (matchOp(']')) break;
            expectOp(',');
            if (matchOp(']')) break;
          } while (true);
        }
        return { type: 'A', elements };
      }
      return fail();
    };
    const ast = parseConditional();
    if (peek().type !== 'eof') fail();
    return ast;
  } catch {
    return null;
  }
}
