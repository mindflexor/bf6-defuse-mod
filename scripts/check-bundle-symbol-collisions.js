import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const bundlePath = path.join(process.cwd(), 'dist', 'bundle.ts');

if (!fs.existsSync(bundlePath)) {
    console.error(`[bundle-symbol-check] Missing file: ${bundlePath}`);
    process.exit(1);
}

const sourceText = fs.readFileSync(bundlePath, 'utf8');
const sourceFile = ts.createSourceFile(bundlePath, sourceText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

if (sourceFile.parseDiagnostics.length > 0) {
    console.error('[bundle-symbol-check] TypeScript parse errors found:');
    for (const diagnostic of sourceFile.parseDiagnostics) {
        const position = diagnostic.start === undefined
            ? undefined
            : sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
        const location = position ? `:${position.line + 1}:${position.character + 1}` : '';
        console.error(`- ${bundlePath}${location} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`);
    }
    process.exit(1);
}

const declarations = new Map();
const exportedNames = new Map();

function pushOccurrence(map, name, node) {
    const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const lineNumber = position.line + 1;
    const previous = map.get(name);
    if (previous) previous.push(lineNumber);
    else map.set(name, [lineNumber]);
}

function hasExportModifier(node) {
    return Boolean(node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));
}

function recordBindingName(name, node, exported) {
    if (ts.isIdentifier(name)) {
        pushOccurrence(declarations, name.text, node);
        if (exported) pushOccurrence(exportedNames, name.text, node);
        return;
    }

    for (const element of name.elements) {
        if (ts.isOmittedExpression(element)) continue;
        recordBindingName(element.name, node, exported);
    }
}

for (const statement of sourceFile.statements) {
    const exported = hasExportModifier(statement);

    if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
            recordBindingName(declaration.name, declaration, exported);
        }
        continue;
    }

    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
        pushOccurrence(declarations, statement.name.text, statement);
        if (exported) pushOccurrence(exportedNames, statement.name.text, statement);
        continue;
    }

    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
            pushOccurrence(exportedNames, element.name.text, element);
        }
    }
}

const duplicateDeclarations = [...declarations.entries()]
    .filter((entry) => entry[1].length > 1)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
const duplicateExportedNames = [...exportedNames.entries()]
    .filter((entry) => entry[1].length > 1)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

if (duplicateDeclarations.length > 0) {
    console.error('[bundle-symbol-check] Duplicate top-level declarations found:');
    for (const [name, lineNumbers] of duplicateDeclarations) {
        console.error(`- ${name}: lines ${lineNumbers.join(', ')}`);
    }
}

if (duplicateExportedNames.length > 0) {
    console.error('[bundle-symbol-check] Duplicate exported names found:');
    for (const [name, lineNumbers] of duplicateExportedNames) {
        console.error(`- ${name}: lines ${lineNumbers.join(', ')}`);
    }
}

if (duplicateDeclarations.length > 0 || duplicateExportedNames.length > 0) process.exit(1);

console.log('[bundle-symbol-check] OK: no duplicate top-level declarations or exported names.');
