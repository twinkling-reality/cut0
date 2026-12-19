// The names a file uses and nowhere makes: no declaration, parameter or import of that name is in reach of
// the place that uses it. Run as node --expose-internals test/free-names.cjs <file>..., for the parser Node
// itself carries; prints {file: {name: [line]}}. `typeof name` is no use: it is how one asks whether it is there.
const fs = require('node:fs');
const { parse } = require('internal/deps/acorn/acorn/dist/acorn');

const isNode = (x) => x && typeof x === 'object' && typeof x.type === 'string';
const kids = (n, but = []) => Object.keys(n).filter((k) => !but.includes(k)).flatMap((k) => n[k]).filter(isNode);
const isFn = (n) => /^(Function|ArrowFunction)/.test(n.type);

// The names a pattern makes.
function made(p) {
  if (!p) return [];
  if (p.type === 'Identifier') return [p.name];
  if (p.type === 'ObjectPattern') return p.properties.flatMap((x) => made(x.type === 'RestElement' ? x.argument : x.value));
  if (p.type === 'ArrayPattern') return p.elements.flatMap(made);
  return made(p.type === 'RestElement' ? p.argument : p.left);
}
// What a pattern uses: its defaults and its computed keys.
function used(p, see) {
  if (!p || p.type === 'Identifier') return;
  if (p.type === 'AssignmentPattern') { used(p.left, see); see(p.right); }
  else if (p.type === 'ObjectPattern') for (const x of p.properties) { if (x.computed) see(x.key); used(x.type === 'RestElement' ? x.argument : x.value, see); }
  else if (p.type === 'ArrayPattern') for (const x of p.elements) used(x, see);
  else if (p.type === 'RestElement') used(p.argument, see);
}
// Every `var` below a function's body, not those of a function within it.
const vars = (n) => (isFn(n) ? [] : [...(n.type === 'VariableDeclaration' && n.kind === 'var' ? n.declarations.flatMap((d) => made(d.id)) : []), ...kids(n).flatMap(vars)]);
// What a list of statements makes for all of it.
const own = (list) => list.map((s) => (/^Export(Named|Default)Declaration$/.test(s.type) && s.declaration ? s.declaration : s)).flatMap((s) => {
  if (s.type === 'VariableDeclaration') return s.declarations.flatMap((d) => made(d.id));
  if (s.type === 'ImportDeclaration') return s.specifiers.map((x) => x.local.name);
  return /^(Function|Class)Declaration$/.test(s.type) && s.id ? [s.id.name] : [];
});

function freeNames(code) {
  const free = {};
  const see = (n, reach) => {
    const inside = (names) => [new Set(names), ...reach];
    const go = (x, r = reach) => { if (x) see(x, r); };
    if (n.type === 'Identifier') { if (!reach.some((s) => s.has(n.name))) (free[n.name] ??= []).push(n.loc.start.line); return; }
    if (isFn(n)) {
      const names = [...n.params.flatMap(made), ...(n.type === 'FunctionExpression' && n.id ? [n.id.name] : []), ...(n.type === 'ArrowFunctionExpression' ? [] : ['arguments']), ...kids(n.body).flatMap(vars)];
      const r = inside(names);
      for (const p of n.params) used(p, (x) => go(x, r));
      return go(n.body, r);
    }
    switch (n.type) {
      case 'Program': case 'BlockStatement': case 'StaticBlock': { const r = inside([...own(n.body), ...(n.type === 'Program' ? n.body.flatMap(vars) : [])]); for (const s of n.body) go(s, r); return; }
      case 'SwitchStatement': { go(n.discriminant); const r = inside(own(n.cases.flatMap((c) => c.consequent))); for (const c of n.cases) { go(c.test, r); for (const s of c.consequent) go(s, r); } return; }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': { const r = inside(own([n.init ?? n.left].filter(Boolean))); for (const k of kids(n)) go(k, r); return; }
      case 'CatchClause': used(n.param, go); return go(n.body, inside(made(n.param)));
      case 'VariableDeclarator': used(n.id, go); return go(n.init);
      case 'ClassDeclaration': case 'ClassExpression': { const r = inside(n.id ? [n.id.name] : []); go(n.superClass, r); return go(n.body, r); }
      case 'MemberExpression': go(n.object); return n.computed ? go(n.property) : undefined;
      case 'Property': case 'MethodDefinition': case 'PropertyDefinition': if (n.computed) go(n.key); return go(n.value);
      case 'LabeledStatement': return go(n.body);
      case 'UnaryExpression': return n.operator === 'typeof' && n.argument.type === 'Identifier' ? undefined : go(n.argument);
      case 'ExportNamedDeclaration': go(n.declaration); if (!n.source) for (const x of n.specifiers) go(x.local); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': case 'ImportDeclaration': case 'ExportAllDeclaration': return;
      default: for (const k of kids(n)) go(k);
    }
  };
  see(parse(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true }), []);
  return free;
}

process.stdout.write(JSON.stringify(Object.fromEntries(process.argv.slice(2).map((f) => [f, freeNames(fs.readFileSync(f, 'utf8'))]))));
