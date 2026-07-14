const fs = require('node:fs');
const path = require('node:path');

const bundlePath = path.join(process.cwd(), 'dist', 'bundle.ts');

function stripCommentsOutsideStrings(input) {
    let out = '';
    let i = 0;
    let quote = null;
    const contexts = [{ type: 'code' }];

    while (i < input.length) {
        const ch = input[i];
        const next = input[i + 1];
        const context = contexts[contexts.length - 1];

        if (quote !== null) {
            out += ch;
            if (ch === '\\' && i + 1 < input.length) {
                out += input[i + 1];
                i += 2;
                continue;
            }
            if (ch === quote) quote = null;
            i += 1;
            continue;
        }

        if (context.type === 'template') {
            out += ch;
            if (ch === '\\' && i + 1 < input.length) {
                out += input[i + 1];
                i += 2;
                continue;
            }
            if (ch === '`') {
                contexts.pop();
            } else if (ch === '$' && next === '{') {
                out += next;
                i += 2;
                contexts.push({ type: 'templateExpr', braceDepth: 1 });
                continue;
            }
            i += 1;
            continue;
        }

        if (ch === '/' && next === '/') {
            i += 2;
            while (i < input.length && input[i] !== '\n') i += 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < input.length) {
                if (input[i] === '*' && input[i + 1] === '/') {
                    i += 2;
                    break;
                }
                if (input[i] === '\n') out += '\n';
                i += 1;
            }
            continue;
        }

        if (ch === "'" || ch === '"') quote = ch;
        else if (ch === '`') contexts.push({ type: 'template' });
        else if (context.type === 'templateExpr' && ch === '{') context.braceDepth += 1;
        else if (context.type === 'templateExpr' && ch === '}') {
            context.braceDepth -= 1;
            if (context.braceDepth === 0) contexts.pop();
        }

        out += ch;
        i += 1;
    }

    return out;
}

function stripCodeWhitespace(input) {
    let out = '';
    let pendingWhitespace = '';
    let quote = null;
    const contexts = [{ type: 'code' }];
    let atLineStart = true;
    let consecutiveCodeNewlines = 0;

    for (let i = 0; i < input.length; i += 1) {
        const ch = input[i];
        const next = input[i + 1];
        const context = contexts[contexts.length - 1];

        if (quote !== null) {
            out += ch;
            if (ch === '\\' && i + 1 < input.length) {
                out += input[i + 1];
                i += 1;
                continue;
            }
            if (ch === quote) quote = null;
            atLineStart = ch === '\n';
            continue;
        }

        if (context.type === 'template') {
            out += ch;
            if (ch === '\\' && i + 1 < input.length) {
                out += input[i + 1];
                i += 1;
                continue;
            }
            if (ch === '`') contexts.pop();
            else if (ch === '$' && next === '{') {
                out += next;
                i += 1;
                contexts.push({ type: 'templateExpr', braceDepth: 1 });
            }
            atLineStart = ch === '\n';
            consecutiveCodeNewlines = 0;
            continue;
        }

        if (ch === ' ' || ch === '\t') {
            if (!atLineStart) pendingWhitespace += ch;
            continue;
        }

        if (ch === '\r') continue;

        if (ch === '\n') {
            pendingWhitespace = '';
            if (consecutiveCodeNewlines < 2) out += '\n';
            consecutiveCodeNewlines += 1;
            atLineStart = true;
            continue;
        }

        out += pendingWhitespace;
        pendingWhitespace = '';
        out += ch;
        atLineStart = false;
        consecutiveCodeNewlines = 0;

        if (ch === "'" || ch === '"') quote = ch;
        else if (ch === '`') contexts.push({ type: 'template' });
        else if (context.type === 'templateExpr' && ch === '{') context.braceDepth += 1;
        else if (context.type === 'templateExpr' && ch === '}') {
            context.braceDepth -= 1;
            if (context.braceDepth === 0) contexts.pop();
        }
    }

    return out.replace(/^\n+/, '').replace(/\n+$/, '');
}

function slimBundleText(input) {
    const withoutComments = stripCommentsOutsideStrings(input);
    const body = stripCodeWhitespace(withoutComments)
        .split('\n')
        .filter((line) => line.trim() !== '// @ts-nocheck')
        .join('\n')
        .replace(/^\n+/, '')
        .replace(/\n+$/, '');

    return `// @ts-nocheck\n${body}\n`;
}

function main() {
    if (!fs.existsSync(bundlePath)) {
        console.error(`[slim-bundle] Missing bundle file: ${bundlePath}`);
        process.exit(1);
    }

    const original = fs.readFileSync(bundlePath, 'utf8');
    const slimmed = slimBundleText(original);
    fs.writeFileSync(bundlePath, slimmed, 'utf8');

    const originalBytes = Buffer.byteLength(original, 'utf8');
    const slimmedBytes = Buffer.byteLength(slimmed, 'utf8');
    console.log(`[slim-bundle] ${originalBytes} -> ${slimmedBytes} bytes`);
    console.log(`[slim-bundle] Saved ${originalBytes - slimmedBytes} bytes`);
}

if (require.main === module) main();

module.exports = { slimBundleText };
