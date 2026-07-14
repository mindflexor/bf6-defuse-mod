import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const sourceRoot = path.join(process.cwd(), 'src');
const findings = [];

function collectTypeScriptFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'archive' || entry.name === 'vendor') continue;
      files.push(...collectTypeScriptFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath);
    }
  }
  return files;
}

function auditFile(sourcePath) {
  const sourceText = fs.readFileSync(sourcePath, 'utf8');
  const source = ts.createSourceFile(sourcePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  function functionName(node) {
    for (let current = node; current; current = current.parent) {
      if (ts.isFunctionDeclaration(current) && current.name) return current.name.text;
      if (ts.isMethodDeclaration(current) && current.name) return current.name.getText(source);
      if (ts.isVariableDeclaration(current) && current.name) return current.name.getText(source);
    }
    return '<module>';
  }

  function fanoutKind(node) {
    for (let current = node.parent; current; current = current.parent) {
      if (
        ts.isForStatement(current) || ts.isForOfStatement(current) || ts.isForInStatement(current) ||
        ts.isWhileStatement(current) || ts.isDoStatement(current)
      ) return 'loop';
      if (ts.isCallExpression(current)) {
        const callee = current.expression.getText(source);
        if (callee.endsWith('.forEach')) return 'forEach';
        if (
          callee === 'Timers.setTimeout' || callee === 'Timers.setInterval' || callee === 'mod.Wait' ||
          callee.endsWith('.then')
        ) return 'scheduled';
      }
      if (ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) break;
    }
    return undefined;
  }

  function visit(node) {
    if (
      ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(source) === 'mod'
    ) {
      const kind = fanoutKind(node);
      if (kind) {
        const position = source.getLineAndCharacterOfPosition(node.getStart(source));
        findings.push({
          file: path.relative(process.cwd(), sourcePath).replaceAll('\\', '/'),
          function: functionName(node),
          kind,
          api: node.expression.name.text,
          line: position.line + 1,
        });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
}

for (const sourcePath of collectTypeScriptFiles(sourceRoot)) auditFile(sourcePath);

const grouped = new Map();
for (const finding of findings) {
  const key = `${finding.file}:${finding.function}/${finding.kind}`;
  grouped.set(key, (grouped.get(key) ?? 0) + 1);
}

console.log(`[mod-call-audit] ${findings.length} direct mod.* call sites occur inside loops, fan-outs, or scheduled callbacks.`);
for (const [key, count] of [...grouped.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) {
  console.log(`  ${key}: ${count}`);
}
if (process.argv.includes('--verbose')) {
  for (const finding of findings) {
    console.log(`  ${finding.file}:${finding.line}: ${finding.function}/${finding.kind} -> mod.${finding.api}`);
  }
}
console.log('[mod-call-audit] Frame safety is verified by explicit subsystem cursors and npm run modsim.');
