import fs from 'fs';
import path from 'path';

const EXPECTED_OBJECTIVE_MCOM_SECTOR_ID = 200;
const EXPECTED_LEGACY_CAPTURE_POINT_SECTOR_ID = 300;
const EXPECTED_OBJECTIVE_MCOM_IDS = [7101, 7102, 7103, 7201, 7202, 7203];
const EXPECTED_LEGACY_CAPTURE_POINT_IDS = [201, 202, 203, 301, 302, 303];
const EXPECTED_HQ_PROTECTION_TRIGGER_IDS = [5101, 5102];

function parseArgs(argv) {
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--input' || arg === '-i') {
            return argv[i + 1];
        }
        if (!arg.startsWith('-')) {
            return arg;
        }
    }
    return undefined;
}

function getObjectObjId(entry) {
    const raw = entry?.ObjId;
    const value = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(value) ? value : undefined;
}

function asArray(value) {
    return Array.isArray(value) ? value : [];
}

function sortedNumeric(values) {
    return [...values].sort((a, b) => a - b);
}

function sameNumberSet(actual, expected) {
    if (actual.length !== expected.length) return false;
    const actualSorted = sortedNumeric(actual);
    const expectedSorted = sortedNumeric(expected);
    for (let i = 0; i < actualSorted.length; i++) {
        if (actualSorted[i] !== expectedSorted[i]) return false;
    }
    return true;
}

function formatObjectRef(entry) {
    const objId = getObjectObjId(entry);
    const name = typeof entry?.name === 'string' ? entry.name : 'unknown';
    const type = typeof entry?.type === 'string' ? entry.type : 'unknown';
    return `${name}/${type}/${objId ?? 'no-objid'}`;
}

function fail(errors) {
    console.error('Authored spatial validation failed:');
    for (const error of errors) {
        console.error(`- ${error}`);
    }
    process.exit(1);
}

const inputPath = parseArgs(process.argv.slice(2));
if (!inputPath) {
    console.error('Usage: node scripts/validate-authored-spatial.js --input <path-to-spatial.json>');
    process.exit(1);
}

const resolvedInputPath = path.resolve(inputPath);
if (!fs.existsSync(resolvedInputPath)) {
    console.error(`Spatial export not found: ${resolvedInputPath}`);
    process.exit(1);
}

const raw = fs.readFileSync(resolvedInputPath, 'utf8');
const parsed = JSON.parse(raw);
const objects = Array.isArray(parsed?.Portal_Dynamic) ? parsed.Portal_Dynamic : undefined;
if (!objects) {
    console.error('Spatial export is missing the Portal_Dynamic array.');
    process.exit(1);
}

const objectsByPath = new Map();
const objectsByObjId = new Map();
for (const entry of objects) {
    if (typeof entry?.id === 'string') {
        objectsByPath.set(entry.id, entry);
    }
    const objId = getObjectObjId(entry);
    if (objId === undefined) continue;
    const list = objectsByObjId.get(objId) ?? [];
    list.push(entry);
    objectsByObjId.set(objId, list);
}

const errors = [];

for (const mcomId of EXPECTED_OBJECTIVE_MCOM_IDS) {
    const matches = objectsByObjId.get(mcomId) ?? [];
    if (matches.length !== 1) {
        errors.push(`ObjId ${mcomId} must appear exactly once, found ${matches.length}.`);
        continue;
    }
    if (matches[0]?.type !== 'MCOM') {
        errors.push(`ObjId ${mcomId} must resolve to an MCOM, found ${formatObjectRef(matches[0])}.`);
    }
}

for (const capturePointId of EXPECTED_LEGACY_CAPTURE_POINT_IDS) {
    const matches = objectsByObjId.get(capturePointId) ?? [];
    if (matches.length !== 1) {
        errors.push(`Legacy capture point ObjId ${capturePointId} must appear exactly once, found ${matches.length}.`);
        continue;
    }
    if (matches[0]?.type !== 'CapturePoint') {
        errors.push(
            `Legacy capture point ObjId ${capturePointId} must resolve to a CapturePoint, found ${formatObjectRef(matches[0])}.`
        );
    }
}

for (const triggerId of EXPECTED_HQ_PROTECTION_TRIGGER_IDS) {
    const matches = objectsByObjId.get(triggerId) ?? [];
    if (matches.length !== 1) {
        errors.push(`HQ protection trigger ${triggerId} must appear exactly once, found ${matches.length}.`);
        continue;
    }
    if (matches[0]?.type !== 'AreaTrigger') {
        errors.push(
            `HQ protection trigger ${triggerId} must resolve to an AreaTrigger, found ${formatObjectRef(matches[0])}.`
        );
    }
}

const objectiveSectorMatches = objectsByObjId.get(EXPECTED_OBJECTIVE_MCOM_SECTOR_ID) ?? [];
if (objectiveSectorMatches.length !== 1 || objectiveSectorMatches[0]?.type !== 'Sector') {
    errors.push(
        `Sector ${EXPECTED_OBJECTIVE_MCOM_SECTOR_ID} must resolve exactly once as a Sector, found ${objectiveSectorMatches.length}.`
    );
}

const legacySectorMatches = objectsByObjId.get(EXPECTED_LEGACY_CAPTURE_POINT_SECTOR_ID) ?? [];
if (legacySectorMatches.length !== 1 || legacySectorMatches[0]?.type !== 'Sector') {
    errors.push(
        `Sector ${EXPECTED_LEGACY_CAPTURE_POINT_SECTOR_ID} must resolve exactly once as a Sector, found ${legacySectorMatches.length}.`
    );
}

const objectiveSector = objectiveSectorMatches[0];
if (objectiveSector) {
    const sectorCapturePointRefs = asArray(objectiveSector.CapturePoints);
    if (sectorCapturePointRefs.length > 0) {
        errors.push(
            `Sector ${EXPECTED_OBJECTIVE_MCOM_SECTOR_ID} must not contain legacy capture points, found ${sectorCapturePointRefs.length} reference(s).`
        );
    }

    const sectorMcomRefs = asArray(objectiveSector.MCOMs);
    const resolvedSectorMcomIds = sectorMcomRefs
        .map((ref) => getObjectObjId(objectsByPath.get(ref)))
        .filter((value) => value !== undefined);
    if (!sameNumberSet(resolvedSectorMcomIds, EXPECTED_OBJECTIVE_MCOM_IDS)) {
        errors.push(
            `Sector ${EXPECTED_OBJECTIVE_MCOM_SECTOR_ID} must reference MCOM ObjIds ${EXPECTED_OBJECTIVE_MCOM_IDS.join(', ')}, found ${resolvedSectorMcomIds.join(', ') || 'none'}.`
        );
    }
}

const legacySector = legacySectorMatches[0];
if (legacySector) {
    const legacyCapturePointRefs = asArray(legacySector.CapturePoints);
    const resolvedLegacyCapturePointIds = legacyCapturePointRefs
        .map((ref) => getObjectObjId(objectsByPath.get(ref)))
        .filter((value) => value !== undefined);
    if (!sameNumberSet(resolvedLegacyCapturePointIds, EXPECTED_LEGACY_CAPTURE_POINT_IDS)) {
        errors.push(
            `Sector ${EXPECTED_LEGACY_CAPTURE_POINT_SECTOR_ID} must reference legacy capture point ObjIds ${EXPECTED_LEGACY_CAPTURE_POINT_IDS.join(', ')}, found ${resolvedLegacyCapturePointIds.join(', ') || 'none'}.`
        );
    }

    const legacyMcomRefs = asArray(legacySector.MCOMs);
    if (legacyMcomRefs.length > 0) {
        errors.push(
            `Sector ${EXPECTED_LEGACY_CAPTURE_POINT_SECTOR_ID} must not contain native objective MCOM references, found ${legacyMcomRefs.length}.`
        );
    }
}

if (errors.length > 0) {
    fail(errors);
}

console.log(`Authored spatial validation passed for ${resolvedInputPath}`);
