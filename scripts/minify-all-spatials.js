/**
 * Build the vendored PortalSpatialMinifier and use it to regenerate every
 * repository spatial under dist/spatials.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '..');
const spatialsDirectory = path.join(repositoryRoot, 'spatials');
const distDirectory = path.join(repositoryRoot, 'dist');
const outputDirectory = path.join(distDirectory, 'spatials');
const stagingDirectory = path.join(distDirectory, `.spatials-stage-${process.pid}`);
const backupDirectory = path.join(distDirectory, `.spatials-backup-${process.pid}`);
const toolDirectory = path.join(repositoryRoot, 'tools', 'portal-spatial-minifier');
const projectFile = path.join(toolDirectory, 'JsonMinifier.csproj');
const minifierDll = path.join(toolDirectory, 'bin', 'Release', 'net10.0', 'JsonMinifier.dll');

function fail(message, cause) {
    const detail = cause instanceof Error ? `\n${cause.message}` : '';
    throw new Error(`${message}${detail}`);
}

function runDotnet(arguments_, label, captureOutput = false) {
    const result = spawnSync('dotnet', arguments_, {
        cwd: repositoryRoot,
        encoding: captureOutput ? 'utf8' : undefined,
        stdio: captureOutput ? 'pipe' : 'inherit',
        windowsHide: true,
    });

    if (result.error) {
        fail(`${label} could not start. Install the .NET 10 SDK and ensure \`dotnet\` is on PATH.`, result.error);
    }

    if (result.status !== 0) {
        const stderr = captureOutput && result.stderr ? `\n${result.stderr.trim()}` : '';
        fail(`${label} failed with exit code ${result.status}.${stderr}`);
    }

    return captureOutput ? result.stdout.trim() : '';
}

function verifyDotnetVersion() {
    const version = runDotnet(['--version'], '.NET SDK version check', true);
    const majorVersion = Number.parseInt(version.split('.')[0], 10);

    if (!Number.isInteger(majorVersion) || majorVersion < 10) {
        fail(`PortalSpatialMinifier requires .NET SDK 10 or newer; found "${version}".`);
    }

    console.log(`Using .NET SDK ${version}`);
}

function buildMinifier() {
    if (!fs.existsSync(projectFile)) {
        fail(`Vendored minifier project is missing: ${projectFile}`);
    }

    runDotnet(
        [
            'restore',
            projectFile,
            '--ignore-failed-sources',
            '--nologo',
            '-p:PublishAot=false',
            '-p:NuGetAudit=false',
        ],
        'PortalSpatialMinifier restore',
    );
    runDotnet(
        ['build', projectFile, '-c', 'Release', '--no-restore', '--nologo', '-p:PublishAot=false'],
        'PortalSpatialMinifier build',
    );

    if (!fs.existsSync(minifierDll)) {
        fail(`PortalSpatialMinifier build succeeded without producing ${minifierDll}.`);
    }
}

function listSpatialFiles() {
    if (!fs.existsSync(spatialsDirectory)) {
        fail(`Spatial source directory is missing: ${spatialsDirectory}`);
    }

    const files = fs
        .readdirSync(spatialsDirectory, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.spatial.json'))
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right));

    if (files.length === 0) {
        fail(`No *.spatial.json files were found in ${spatialsDirectory}.`);
    }

    return files;
}

function minifySpatial(fileName) {
    const inputPath = path.join(spatialsDirectory, fileName);
    const outputPath = path.join(stagingDirectory, fileName);

    runDotnet([minifierDll, '--out', outputPath, inputPath], `Minifying ${fileName}`);

    if (!fs.existsSync(outputPath)) {
        fail(`Minifier did not produce the expected output: ${outputPath}`);
    }

    try {
        JSON.parse(fs.readFileSync(outputPath, 'utf8'));
    } catch (error) {
        fail(`Minifier produced invalid JSON for ${fileName}.`, error);
    }

    const inputSize = fs.statSync(inputPath).size;
    const outputSize = fs.statSync(outputPath).size;
    const reduction = (((inputSize - outputSize) / inputSize) * 100).toFixed(1);
    console.log(`Validated ${fileName}: ${inputSize} -> ${outputSize} bytes (${reduction}% smaller)`);
}

function installStagedOutputs() {
    fs.rmSync(backupDirectory, { recursive: true, force: true });
    const hadPreviousOutput = fs.existsSync(outputDirectory);

    if (hadPreviousOutput) {
        fs.renameSync(outputDirectory, backupDirectory);
    }

    try {
        fs.renameSync(stagingDirectory, outputDirectory);
    } catch (error) {
        if (hadPreviousOutput && !fs.existsSync(outputDirectory) && fs.existsSync(backupDirectory)) {
            fs.renameSync(backupDirectory, outputDirectory);
        }
        fail('Could not install the newly minified spatial outputs.', error);
    }

    fs.rmSync(backupDirectory, { recursive: true, force: true });
}

function main() {
    verifyDotnetVersion();
    const files = listSpatialFiles();
    buildMinifier();

    fs.mkdirSync(distDirectory, { recursive: true });
    fs.rmSync(stagingDirectory, { recursive: true, force: true });
    fs.mkdirSync(stagingDirectory, { recursive: true });

    try {
        for (const file of files) {
            minifySpatial(file);
        }

        installStagedOutputs();
    } catch (error) {
        fs.rmSync(stagingDirectory, { recursive: true, force: true });
        throw error;
    }

    console.log(`Generated ${files.length} minified spatial files in ${outputDirectory}`);
}

try {
    main();
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
