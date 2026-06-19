import { WORLD_IDS } from './world-ids.ts';

export type ObjectiveLane = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface SquadObjectiveConfig {
    cpId: number;
    mcomId: number;
    lane: ObjectiveLane;
    defendingTeamId: 1 | 2;
    countsForRouting: boolean;
}

export const SQUAD_OBJECTIVE_CONFIGS: SquadObjectiveConfig[] = [
    {
        cpId: WORLD_IDS.capturePoints.a,
        mcomId: 7101,
        lane: 'A',
        defendingTeamId: 1,
        countsForRouting: true,
    },
    {
        cpId: WORLD_IDS.capturePoints.b,
        mcomId: 7102,
        lane: 'B',
        defendingTeamId: 1,
        countsForRouting: true,
    },
    {
        cpId: WORLD_IDS.capturePoints.c,
        mcomId: 7103,
        lane: 'C',
        defendingTeamId: 1,
        countsForRouting: true,
    },
    { cpId: WORLD_IDS.capturePoints.d, mcomId: 7201, lane: 'D', defendingTeamId: 2, countsForRouting: false },
    { cpId: WORLD_IDS.capturePoints.e, mcomId: 7202, lane: 'E', defendingTeamId: 2, countsForRouting: false },
    { cpId: WORLD_IDS.capturePoints.f, mcomId: 7203, lane: 'F', defendingTeamId: 2, countsForRouting: false },
];

export const SQUAD_ROUTING_CAPTURE_POINT_IDS: number[] = [
    WORLD_IDS.capturePoints.a,
    WORLD_IDS.capturePoints.b,
    WORLD_IDS.capturePoints.c,
];
