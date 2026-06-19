import { WORLD_IDS } from './world-ids.ts';

export const BOMB_CONFIG = {
    pickupTriggerId: WORLD_IDS.areaTriggers.bombPickup,
    anchorSectorId: 3100,
    anchorCapturePointIds: [3101, 3102, 3103, 3104, 3105],
    quadBikeSpawnCapturePointId: 3106,
    liveStartInitialSpawnDelaySeconds: 30,
    objectiveDestroyRespawnDelaySeconds: 30,
    playerDroppedRelocationDelaySeconds: 30,
    playerDroppedExplosionRespawnDelaySeconds: 5,
    playerDroppedExplosionDamageRadiusMeters: 4,
    playerDroppedExplosionDamage: 100,
    dynamicSpawnRetryDelaySeconds: 2,
} as const;
