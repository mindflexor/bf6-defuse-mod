import fs from 'node:fs';
import path from 'node:path';

const bundlePath = path.join(process.cwd(), 'dist', 'bundle.ts');
const stringsPath = path.join(process.cwd(), 'dist', 'bundle.strings.json');

if (!fs.existsSync(bundlePath)) {
    console.error(`[bundle-stringkey-check] Missing file: ${bundlePath}`);
    process.exit(1);
}

if (!fs.existsSync(stringsPath)) {
    console.error(`[bundle-stringkey-check] Missing file: ${stringsPath}`);
    process.exit(1);
}

const bundle = fs.readFileSync(bundlePath, 'utf8');
const strings = JSON.parse(fs.readFileSync(stringsPath, 'utf8'));
const availableKeys = new Set(Object.keys(strings));
const referencedKeys = new Set();

for (const match of bundle.matchAll(/\bmod\.stringkeys\.([A-Za-z_$][A-Za-z0-9_$]*)/g)) {
    referencedKeys.add(match[1]);
}

for (const match of bundle.matchAll(/\b_spectatorMessage\(\s*['"]([^'"]+)['"]/g)) {
    referencedKeys.add(match[1]);
}

const missingKeys = [...referencedKeys]
    .filter((key) => !availableKeys.has(key))
    .sort((a, b) => a.localeCompare(b));

if (missingKeys.length > 0) {
    console.error('[bundle-stringkey-check] Missing string keys referenced by bundle:');
    for (const key of missingKeys) {
        console.error(`- ${key}`);
    }
    process.exit(1);
}

console.log(`[bundle-stringkey-check] OK: ${referencedKeys.size} referenced keys found in bundle strings.`);
