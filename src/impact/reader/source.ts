import ts from 'typescript';

/** Structural identifiers only. Never use a source expression or inferred value as a label. */
export function label(value: string): string | undefined {
  return /^[\w@.$:/#*+-]{1,180}$/.test(value) && !value.includes('://') ? value : undefined;
}

export function identifier(node: ts.Node | undefined): string | undefined {
  if (!node) return;
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  if (ts.isStringLiteralLike(node)) return label(node.text);
  if (ts.isPropertyAccessExpression(node) || ts.isQualifiedName(node)) {
    return identifier(ts.isQualifiedName(node) ? node.right : node.name);
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return label(node.argumentExpression.text);
  }
  if (ts.isNewExpression(node)) return identifier(node.expression);
  return;
}
export function unwrap(expr: ts.Expression): ts.Expression {
  while (
    ts.isAsExpression(expr) ||
    ts.isParenthesizedExpression(expr) ||
    ts.isNonNullExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isTypeAssertionExpression(expr)
  )
    expr = expr.expression;
  return expr;
}
export function symbolAt(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const symbol = checker.getSymbolAtLocation(node);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
    const real = checker.getAliasedSymbol(symbol);
    return real.declarations?.length ? real : symbol;
  }
  return symbol;
}

export function valueOf(
  checker: ts.TypeChecker,
  node: ts.Expression,
  seen = new Set<ts.Node>(),
): ts.Expression {
  const expr = unwrap(node);
  if (!seen.has(expr) && (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr))) {
    seen.add(expr);
    const target = symbolAt(checker, expr)?.valueDeclaration;
    if (
      target &&
      (ts.isPropertyAssignment(target) ||
        (ts.isVariableDeclaration(target) && (target.parent.flags & ts.NodeFlags.Const) !== 0) ||
        (ts.isPropertyDeclaration(target) &&
          (ts.getCombinedModifierFlags(target) & ts.ModifierFlags.Readonly) !== 0) ||
        ts.isEnumMember(target)) &&
      target.initializer
    ) {
      return valueOf(checker, target.initializer, seen);
    }
  }
  return expr;
}
export function property(obj: ts.ObjectLiteralExpression, key: string) {
  for (const entry of obj.properties) {
    if (identifier(entry.name) !== key) continue;
    if (ts.isPropertyAssignment(entry)) return entry.initializer;
    if (ts.isShorthandPropertyAssignment(entry)) return entry.name;
  }
  return;
}
export function strings(
  checker: ts.TypeChecker,
  node: ts.Expression,
  seen = new Set<ts.Expression>(),
): string[] {
  const value = valueOf(checker, node);
  if (ts.isArrayLiteralExpression(value)) {
    if (seen.has(value)) return [];
    seen.add(value);
    return value.elements.flatMap((item) =>
      strings(checker, ts.isSpreadElement(item) ? item.expression : item, seen),
    );
  }
  if (ts.isStringLiteralLike(value) && (!value.text || label(value.text))) return [value.text];
  return [];
}

export function decorators(node: ts.Node, checker: ts.TypeChecker) {
  if (!ts.canHaveDecorators(node)) return [];
  return (ts.getDecorators(node) ?? []).map((dec) => {
    const expr = dec.expression;
    const name = ts.isCallExpression(expr) ? expr.expression : expr;
    const declaration = checker.getSymbolAtLocation(name)?.declarations?.[0];
    const alias =
      declaration && ts.isImportSpecifier(declaration) ? declaration.propertyName : undefined;
    return {
      name: identifier(alias ?? name),
      args: ts.isCallExpression(expr) ? [...expr.arguments] : [],
      at: dec,
    };
  });
}
export type Decorator = ReturnType<typeof decorators>[number];

function allowedEffect(value: string) {
  const http = /^(?:http:)?(?:(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS) )?[\w.-]*\/[\w./:*+-]*$/;
  return (
    label(value) ??
    (value.length <= 200 && http.test(value) && !value.includes('://') ? value : undefined)
  );
}
function declaredName(
  checker: ts.TypeChecker,
  expr: ts.Expression,
  needs: boolean,
): string | undefined {
  const value = valueOf(checker, expr);
  if (needs) {
    const name = unwrap(expr);
    if (ts.isIdentifier(name)) return symbolAt(checker, name)?.name ?? name.text;
    return identifier(name);
  }
  if (ts.isStringLiteralLike(value)) return allowedEffect(value.text);
  if (ts.isIdentifier(value) && (value.text === 'clock' || value.text === 'random'))
    return value.text;
  if (!ts.isCallExpression(value)) return;
  const kind = identifier(value.expression);
  if (!kind || !/^(table|topic|event|env|http|clock|random)$/.test(kind)) return;
  if ((kind === 'clock' || kind === 'random') && !value.arguments.length) return kind;
  if (!value.arguments.length || value.arguments.length > (kind === 'http' ? 2 : 1)) return;
  const parts = value.arguments.map((part) => valueOf(checker, part));
  if (!parts.every(ts.isStringLiteralLike)) return;
  return allowedEffect(kind + ':' + parts.map((part) => part.text).join(' '));
}

export function declarations(
  checker: ts.TypeChecker,
  node: ts.Node,
  unresolved: (at: ts.Node, reason: string) => void,
) {
  const result: { needs?: string[]; reaches?: string[] } = {};
  for (const decorator of decorators(node, checker)) {
    if (decorator.name !== 'Needs' && decorator.name !== 'Reaches') continue;
    const selected = decorator.name === 'Needs' ? 'needs' : 'reaches';
    const entries = (result[selected] ??= []);
    const expanded = new Set<ts.Node>();
    function add(expr: ts.Expression): void {
      const value = valueOf(checker, expr);
      if (ts.isArrayLiteralExpression(value) && !expanded.has(value)) {
        expanded.add(value);
        for (const item of value.elements) add(ts.isSpreadElement(item) ? item.expression : item);
        expanded.delete(value);
      } else {
        const name = declaredName(checker, expr, selected === 'needs');
        if (!name) unresolved(expr, 'Dynamic @' + decorator.name + ' entry');
        else if (!entries.includes(name)) entries.push(name);
      }
    }
    decorator.args.forEach(add);
  }
  return result;
}
