import type { BombLifecycleState, DefuseSite } from './objectives.ts';

export enum WinCondition {
    McomDestroyed = 'mcomDestroyed',
    McomDefused = 'mcomDefused',
    AttackersEliminated = 'attackersEliminated',
    DefendersEliminated = 'defendersEliminated',
    TimeExpired = 'timeExpired',
    Forfeit = 'forfeit',
}

export type UnitName = 'Alpha' | 'Bravo';

export type Phase = 'prematch' | 'redeploy' | 'deploy' | 'live' | 'round-end' | 'game-end';

export type UnitPlayerIds = Record<UnitName, number[]>;
export type UnitCounts = Record<UnitName, number>;

export type DefuseState = {
    gameStarted: boolean;
    gameEnded: boolean;
    roundStarted: boolean;
    roundLive: boolean;
    roundEnded: boolean;
    currentRoundId: number;
    attackingUnitName?: UnitName;
    defendingUnitName?: UnitName;
    scores: Record<UnitName, number>;
    clock: number;
    redeploying: boolean;
    redeployTargetRoundId?: number;
    redeploySecondsLeft: number;
    bombState: BombLifecycleState;
    bombCarrierPlayerId?: number;
    armedSite?: DefuseSite;
    armedMcomId?: number;
    bombFuseTimeLeft: number;
    reviveUsedByPlayerId: Record<number, boolean>;
    deployRequiredByPlayerId: Record<number, boolean>;
    deployedReadyByPlayerId: Record<number, boolean>;
    liveParticipantIdsByUnit: Record<UnitName, Record<number, boolean>>;
    humanRosterIdsByUnit: UnitPlayerIds;
    combatRosterIdsByUnit: UnitPlayerIds;
    combatCountByUnit: UnitCounts;
    aliveCombatCountByUnit: UnitCounts;
    prematchReadyCountByUnit: UnitCounts;
    deployCombatTotal: number;
    deployCombatReadyCount: number;
    frozenByPlayerId: Record<number, boolean>;
    pendingSpectatorByPlayerId: Record<number, boolean>;
    deadSpectatorsByPlayerId: Record<number, boolean>;
    spectatorCameraIdByPlayerId: Record<number, number | undefined>;
    spectateTargetByPlayerId: Record<number, number | undefined>;
    spectatorControllerIdByUnit: Record<UnitName, number | undefined>;
    spectateTargetIdByUnit: Record<UnitName, number | undefined>;
    spectatorTargetIdsByUnit: UnitPlayerIds;
    restrictedAreaByPlayerId: Record<number, boolean>;
    restrictedAreaSecondsByPlayerId: Record<number, number>;
    prematchReadyByPlayerId: Record<number, boolean>;
    prematchStartBlockedReason?: string;
    winningUnitName?: UnitName;
    matchDraw: boolean;
    winCondition?: WinCondition;
    phase: Phase;
    uiRevision: number;
    uiTick: number;
    phaseStartedAtMs: number;
};
