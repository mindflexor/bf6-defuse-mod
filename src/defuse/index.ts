import { Events } from 'bf6-portal-utils/events/index.ts';
import { Logging } from 'bf6-portal-utils/logging/index.ts';
import { Timers } from 'bf6-portal-utils/timers/index.ts';
import { SolidUI } from 'bf6-portal-utils/solid-ui/index.ts';

import { PrematchLobby } from './prematch-lobby.ts';
import { DefuseRound } from './round.ts';
import { DefuseObjectives, type DefuseObjectiveSnapshot, type DefuseSite } from './objectives.ts';
import { SpectatorManager } from './spectator.ts';
import { PlayerUI } from './player-ui.ts';
import { DefuseScoreboard } from './scoreboard.ts';
import { WinCondition, type Phase, type UnitName, type DefuseState } from './types.ts';

export namespace Defuse {
    const logger = new Logging('DEFUSE');
    type SpawnPhase = 'prematch' | 'redeploy' | 'deploy' | 'live' | 'round-end' | 'game-end';
    type Vector3 = { x: number; y: number; z: number };
    type InvisibleWallLockSource = 'inner' | 'outer';
    type PhaseDeadlineState = {
        token: number;
        phase: Phase;
        roundId?: number;
        durationSeconds: number;
        deadlineAtSec: number;
        lastRemaining: number;
        reason: string;
        nextRoundId?: number;
        matchWinner?: UnitName;
        winCondition?: WinCondition;
    };
    type PhaseDeadlineOptions = {
        roundId?: number;
        remainingSeconds?: number;
        nextRoundId?: number;
        matchWinner?: UnitName;
        winCondition?: WinCondition;
    };
    type GameEndAttemptState = {
        winningTeam: mod.Team;
        winningUnit?: UnitName;
        reason: string;
        undeployAtSec: number;
        undeploySent: boolean;
        nextAttemptAtSec: number;
        attemptsSent: number;
    };
    type TransitionWorkCost = 'normal' | 'heavy';
    type TransitionWorkItem = {
        token: number;
        name: string;
        cost: TransitionWorkCost;
        run: () => void;
    };
    type SpectatorFollowSample = {
        targetId: number;
        focus: Vector3;
        desiredPosition: Vector3;
        desiredRotation: Vector3;
    };
    type SpectatorFollowState = {
        sample?: SpectatorFollowSample;
        correctedPosition?: Vector3;
        smoothedPosition?: Vector3;
        smoothedYaw?: number;
        smoothedPitch?: number;
        lastTargetId?: number;
        lastRaycastTick: number;
        rayToken: number;
    };
    type SpectatorPendingRay = {
        unit: UnitName;
        controllerId: number;
        rayToken: number;
        focus: Vector3;
        desiredPosition: Vector3;
        requestedAtTick: number;
    };

    const MAX_PLAYERS_PER_TEAM = 5;
    const ROUND_WIN_TARGET = 6;
    const MAX_ROUNDS = 6;
    const SIDE_SWAP_ROUND = 4;
    const DEPLOY_PHASE_SECONDS = 30;
    const LIVE_ROUND_SECONDS = 180;
    const BOMB_FUSE_SECONDS = 60;
    const ROUND_RESULT_SECONDS = 5;
    const REDEPLOY_COUNTDOWN_SECONDS = 5;
    const LIVE_START_SETTLE_MS = 2_000;
    const PENDING_SPECTATOR_FALLBACK_MS = 1_000;
    const PHASE_TIMER_DEADLINE_BUFFER_MS = 250;
    const END_GAME_MODE_DELAY_MS = 2_000;
    const END_GAME_MODE_RETRY_DELAY_MS = 1_000;
    const END_GAME_MODE_MAX_ATTEMPTS = 6;
    const END_GAME_UNDEPLOY_DELAY_SECONDS = 0.1;
    const FORCE_DEPLOY_FINALIZE_SECONDS = 0.75;
    const SUPERVISOR_WORLD_SAFETY_TICKS = 30;
    const DEPLOY_LOCK_SAFETY_TICKS = 10;
    const TRANSITION_NORMAL_WORK_PER_TICK = 2;
    const TRANSITION_HEAVY_WORK_PER_TICK = 1;
    const DEFAULT_PLAYER_MAX_HEALTH = 100;
    const PREMATCH_PROTECTION_HEAL_AMOUNT = 9999;
    const LAST_PHASE_MUSIC_SECONDS = 30;
    const DEPLOY_COUNTDOWN_SFX_SECONDS = 5;
    const DEBUG_PERF = false;
    const PERF_LOG_INTERVAL_MS = 10_000;

    const READYUP_T1_HQ_ID = 8888;
    const READYUP_T2_HQ_ID = 8889;
    const READYUP_AREA_TRIGGER_ID = 889;
    const T1_CHANGE_TEAM_INTERACT_ID = 2001;
    const T1_READY_INTERACT_ID = 2002;
    const T2_CHANGE_TEAM_INTERACT_ID = 2003;
    const T2_READY_INTERACT_ID = 2004;
    const WORLDICON_T1_SWITCH = 5001;
    const WORLDICON_T1_READY = 5002;
    const WORLDICON_T2_SWITCH = 5003;
    const WORLDICON_T2_READY = 5004;
    const PREMATCH_WORLDICON_IDS = [WORLDICON_T1_SWITCH, WORLDICON_T1_READY, WORLDICON_T2_SWITCH, WORLDICON_T2_READY];
    const PREMATCH_INTERACT_IDS = [
        T1_CHANGE_TEAM_INTERACT_ID,
        T1_READY_INTERACT_ID,
        T2_CHANGE_TEAM_INTERACT_ID,
        T2_READY_INTERACT_ID,
    ];
    const PREMATCH_CLEAR_RESTRICTED_INPUTS: mod.RestrictedInputs[] = [
        mod.RestrictedInputs.MoveForwardBack,
        mod.RestrictedInputs.MoveLeftRight,
        mod.RestrictedInputs.FireWeapon,
        mod.RestrictedInputs.Reload,
        mod.RestrictedInputs.Interact,
        mod.RestrictedInputs.Prone,
        mod.RestrictedInputs.Crouch,
        mod.RestrictedInputs.Sprint,
        mod.RestrictedInputs.Jump,
        mod.RestrictedInputs.CycleFire,
        mod.RestrictedInputs.CyclePrimary,
        mod.RestrictedInputs.SelectPrimary,
        mod.RestrictedInputs.SelectSecondary,
        mod.RestrictedInputs.SelectMelee,
        mod.RestrictedInputs.SelectCharacterGadget,
        mod.RestrictedInputs.SelectOpenGadget,
        mod.RestrictedInputs.SelectThrowable,
        mod.RestrictedInputs.Zoom,
        mod.RestrictedInputs.CameraPitch,
        mod.RestrictedInputs.CameraYaw,
    ];

    const BOMB_ID = 7001;
    const MCOM_A_ID = 7101;
    const MCOM_B_ID = 7102;
    const TEAM1_SPECTATOR_ANCHOR_ID = 7201;
    const TEAM2_SPECTATOR_ANCHOR_ID = 7202;

    const TEAM1_SPECTATE_CAMERA_IDS = [9911];
    const TEAM2_SPECTATE_CAMERA_IDS = [9921];
    const SPECTATOR_FOLLOW_BACK_METERS = 4.4;
    const SPECTATOR_FOLLOW_HEIGHT_METERS = 1.05;
    const SPECTATOR_FOLLOW_RIGHT_METERS = 0.45;
    const SPECTATOR_FOLLOW_LOOK_AHEAD_METERS = 1.25;
    const SPECTATOR_FOLLOW_RAYCAST_INTERVAL_TICKS = 4;
    const SPECTATOR_FOLLOW_WALL_PADDING_METERS = 0.35;
    const SPECTATOR_FOLLOW_POSITION_SMOOTHING = 0.22;
    const SPECTATOR_FOLLOW_ROTATION_SMOOTHING = 0.24;

    // Live-phase spawn sources (HQ + PlayerSpawner only, no direct SpawnPoint ids).
    const TEAM1_LIVE_HQ_IDS = [1, 3];
    const TEAM2_LIVE_HQ_IDS = [2, 4];
    const TEAM1_SWAP_LIVE_HQ_IDS = [5, 7];
    const TEAM2_SWAP_LIVE_HQ_IDS = [6, 8];
    const TEAM1_LIVE_PLAYERSPAWNER_IDS = [11, 13];
    const TEAM2_LIVE_PLAYERSPAWNER_IDS = [12, 14];
    const TEAM1_RESTRICTED_TRIGGER_ID = 5101;
    const TEAM2_RESTRICTED_TRIGGER_ID = 5102;
    const PLAYER_INNER_INVISIBLE_WALL_TRIGGER_ID = 5201;
    const PLAYER_OUTER_INVISIBLE_WALL_TRIGGER_ID = 5202;
    const PLAYER_INVISIBLE_WALL_TRIGGER_IDS = [
        PLAYER_INNER_INVISIBLE_WALL_TRIGGER_ID,
        PLAYER_OUTER_INVISIBLE_WALL_TRIGGER_ID,
    ];
    const INVISIBLE_WALL_BACKSTEP_METERS = 1.5;
    const INVISIBLE_WALL_MIN_HORIZONTAL_SPEED = 0.03;
    const INVISIBLE_WALL_RESTRICTED_INPUTS: mod.RestrictedInputs[] = [
        mod.RestrictedInputs.MoveForwardBack,
        mod.RestrictedInputs.MoveLeftRight,
        mod.RestrictedInputs.Sprint,
        mod.RestrictedInputs.Jump,
        mod.RestrictedInputs.Crouch,
        mod.RestrictedInputs.Prone,
        mod.RestrictedInputs.FireWeapon,
    ];
    const DEPLOY_LOCK_RESTRICTED_INPUTS: mod.RestrictedInputs[] = [
        mod.RestrictedInputs.MoveForwardBack,
        mod.RestrictedInputs.MoveLeftRight,
        mod.RestrictedInputs.FireWeapon,
        mod.RestrictedInputs.Reload,
        mod.RestrictedInputs.CycleFire,
        mod.RestrictedInputs.Interact,
        mod.RestrictedInputs.Sprint,
        mod.RestrictedInputs.Crouch,
        mod.RestrictedInputs.Prone,
        mod.RestrictedInputs.Jump,
        mod.RestrictedInputs.Zoom,
        mod.RestrictedInputs.CyclePrimary,
        mod.RestrictedInputs.SelectPrimary,
        mod.RestrictedInputs.SelectSecondary,
        mod.RestrictedInputs.SelectCharacterGadget,
        mod.RestrictedInputs.SelectOpenGadget,
        mod.RestrictedInputs.SelectThrowable,
        mod.RestrictedInputs.CameraPitch,
        mod.RestrictedInputs.CameraYaw,
    ];
    const RESTRICTED_AREA_SECONDS = 3;
    const RESTRICTED_AREA_UI_ACTIVATION_DELAY_SECONDS = 0.66;
    const READYUP_HQ_IDS = [READYUP_T1_HQ_ID, READYUP_T2_HQ_ID];
    const LIVE_HQ_IDS = [
        ...TEAM1_LIVE_HQ_IDS,
        ...TEAM2_LIVE_HQ_IDS,
        ...TEAM1_SWAP_LIVE_HQ_IDS,
        ...TEAM2_SWAP_LIVE_HQ_IDS,
    ];
    type SfxCue =
        | 'deployStart'
        | 'countdownTick'
        | 'liveStart'
        | 'lastPhase'
        | 'roundResult'
        | 'readyUp'
        | 'unready'
        | 'redeploy'
        | 'bombEvent';
    const SFX_ASSETS: Record<SfxCue, mod.RuntimeSpawn_Common> = {
        deployStart: mod.RuntimeSpawn_Common.SFX_UI_Shared_Countdown_Appear_OneShot2D,
        countdownTick: mod.RuntimeSpawn_Common.SFX_UI_Shared_Countdown_Tick_OneShot2D,
        liveStart: mod.RuntimeSpawn_Common.SFX_UI_Notification_SharedGamemode_GameModeArrowsFirst_OneShot2D,
        lastPhase: mod.RuntimeSpawn_Common.SFX_UI_Notification_SharedGamemode_GameModeCritical_OneShot2D,
        roundResult: mod.RuntimeSpawn_Common.SFX_UI_Notification_ObjectiveSecured_FillIn_Positive_OneShot2D,
        readyUp: mod.RuntimeSpawn_Common.SFX_UI_SP_Collectibles_Dogtag_OneShot2D,
        unready: mod.RuntimeSpawn_Common.SFX_UI_PreRoundLobby_SquadMateRemoved_OneShot2D,
        redeploy: mod.RuntimeSpawn_Common.SFX_UI_Gamemode_Shared_Intro_FinalImpact_OneShot2D,
        bombEvent: mod.RuntimeSpawn_Common.SFX_UI_Notification_SharedGamemode_GameModeCritical_OneShot2D,
    };

    function createEmptyLiveParticipantIds(): Record<UnitName, Record<number, boolean>> {
        return { Alpha: {}, Bravo: {} };
    }

    function createEmptyUnitPlayerIds(): Record<UnitName, number[]> {
        return { Alpha: [], Bravo: [] };
    }

    function createEmptyUnitCounts(): Record<UnitName, number> {
        return { Alpha: 0, Bravo: 0 };
    }

    function createSpectatorFollowState(): SpectatorFollowState {
        return { lastRaycastTick: -SPECTATOR_FOLLOW_RAYCAST_INTERVAL_TICKS, rayToken: 0 };
    }

    const [state] = SolidUI.createStore<DefuseState>({
        gameStarted: false,
        gameEnded: false,
        roundStarted: false,
        roundLive: false,
        roundEnded: false,
        currentRoundId: 0,
        attackingUnitName: undefined,
        defendingUnitName: undefined,
        scores: { Alpha: 0, Bravo: 0 },
        clock: 0,
        redeploying: false,
        redeployTargetRoundId: undefined,
        redeploySecondsLeft: 0,
        bombState: 'unspawned',
        bombCarrierPlayerId: undefined,
        armedSite: undefined,
        armedMcomId: undefined,
        bombFuseTimeLeft: 0,
        reviveUsedByPlayerId: {},
        deployRequiredByPlayerId: {},
        deployedReadyByPlayerId: {},
        liveParticipantIdsByUnit: createEmptyLiveParticipantIds(),
        humanRosterIdsByUnit: createEmptyUnitPlayerIds(),
        combatRosterIdsByUnit: createEmptyUnitPlayerIds(),
        combatCountByUnit: createEmptyUnitCounts(),
        aliveCombatCountByUnit: createEmptyUnitCounts(),
        prematchReadyCountByUnit: createEmptyUnitCounts(),
        deployCombatTotal: 0,
        deployCombatReadyCount: 0,
        frozenByPlayerId: {},
        pendingSpectatorByPlayerId: {},
        deadSpectatorsByPlayerId: {},
        spectatorCameraIdByPlayerId: {},
        spectateTargetByPlayerId: {},
        spectatorControllerIdByUnit: { Alpha: undefined, Bravo: undefined },
        spectateTargetIdByUnit: { Alpha: undefined, Bravo: undefined },
        spectatorTargetIdsByUnit: createEmptyUnitPlayerIds(),
        restrictedAreaByPlayerId: {},
        restrictedAreaSecondsByPlayerId: {},
        prematchReadyByPlayerId: {},
        prematchStartBlockedReason: undefined,
        winningUnitName: undefined,
        matchDraw: false,
        winCondition: undefined,
        phase: 'prematch',
        uiRevision: 0,
        uiTick: 0,
        phaseStartedAtMs: Date.now(),
    });

    PlayerUI.setGameState(state);

    function applyObjectiveSnapshot(snapshot: DefuseObjectiveSnapshot): void {
        state.bombState = snapshot.bombState;
        state.bombCarrierPlayerId = snapshot.bombCarrierPlayerId;
        state.armedSite = snapshot.armedSite;
        state.armedMcomId = snapshot.armedMcomId;
        if (snapshot.armedMcomId === undefined) state.bombFuseTimeLeft = 0;
        state.uiRevision += 1;
    }

    function handleMcomArmed(site: DefuseSite): void {
        if (!state.roundLive || state.phase !== 'live' || currentRound?.hasEnded) return;

        logger.log(`M-COM ${site} armed; ${BOMB_FUSE_SECONDS}s fuse started`, Logging.LogLevel.Info);
        announceObjective(mod.Message(mod.stringkeys.DefuseMcomArmedNotice, site));
        state.bombFuseTimeLeft = BOMB_FUSE_SECONDS;
        state.phaseStartedAtMs = Date.now();
        stopPhaseTimer(`M-COM ${site} armed`);
        startPhaseDeadline('live', BOMB_FUSE_SECONDS, `M-COM ${site} armed`, { roundId: state.currentRoundId });
        startPhaseTimer(
            state.currentRoundId,
            'live',
            BOMB_FUSE_SECONDS,
            () => transitionToRoundEnd(WinCondition.McomDestroyed, `M-COM ${site} fuse expired`),
            `M-COM ${site} armed`
        );
        playSfx('bombEvent', 1);
        state.uiRevision += 1;
    }

    function announceObjective(message: mod.Message): void {
        try {
            mod.DisplayNotificationMessage(message);
            mod.DisplayHighlightedWorldLogMessage(message);
        } catch {
            logger.log('Objective announcement failed', Logging.LogLevel.Warning);
        }
    }

    const objectives = new DefuseObjectives(
        logger,
        { bombId: BOMB_ID, mcomAId: MCOM_A_ID, mcomBId: MCOM_B_ID, fuseSeconds: BOMB_FUSE_SECONDS },
        {
            onStateChanged: (snapshot) => applyObjectiveSnapshot(snapshot),
            onArmed: (site) => handleMcomArmed(site),
            onDefused: (site) => {
                announceObjective(mod.Message(mod.stringkeys.DefuseMcomDefusedNotice, site));
                transitionToRoundEnd(WinCondition.McomDefused, `M-COM ${site} defused`);
            },
            onDestroyed: (site) => {
                announceObjective(mod.Message(mod.stringkeys.DefuseMcomDestroyedNotice, site));
                transitionToRoundEnd(WinCondition.McomDestroyed, `M-COM ${site} destroyed`);
            },
        }
    );

    let lobbyCanStart = false;
    let currentRound: DefuseRound | undefined;
    let scoreboard: DefuseScoreboard | undefined;
    let activeSpawnPhase: SpawnPhase = 'prematch';
    let activeRoundId: number | undefined;
    let runtimeStarted = false;
    let phaseTimerInterval: number | undefined;
    let phaseTimerRoundId: number | undefined;
    let phaseTimerPhase: Phase | undefined;
    let phaseTimerDurationSeconds = 0;
    let phaseTimerOnExpired: (() => void) | undefined;
    let phaseTimerExpired = false;
    let phaseTimerLastRemaining: number | undefined;
    let phaseTimerDeadlineTimeout: number | undefined;
    let phaseDeadlineToken = 0;
    let phaseDeadlineState: PhaseDeadlineState | undefined;
    let phaseSupervisorTransitioning = false;
    let supervisorTickCount = 0;
    let reconcileQueued = false;
    let queuedReconcileReason = '';
    let liveStartInProgress = false;
    let liveStartFinalizeTimeout: number | undefined;
    let liveStartSettlingRoundId: number | undefined;
    let liveStartSettleUntilMs = 0;
    let liveStartSettleUntilSec = 0;
    let forceDeployPendingRoundId: number | undefined;
    let forceDeployFinalizeTimeout: number | undefined;
    let forceDeployFinalizeAtSec = 0;
    let forceDeployFinalizeReason = '';
    let gameEndAttemptState: GameEndAttemptState | undefined;
    let transitionWorkToken = 0;
    let lastPhaseMusicRoundId: number | undefined;
    let roundStartingMusicRoundId: number | undefined;
    let lastDeployCountdownSfxRoundId: number | undefined;
    let lastDeployCountdownSfxSecond: number | undefined;
    let lastDeployReadyLogRoundId: number | undefined;
    let lastDeployReadyLogRequired = -1;
    let lastDeployReadyLogReady = -1;
    let lastPerfLogAtMs = 0;
    const sfxHandles: Partial<Record<SfxCue, mod.SFX>> = {};
    const spectatorAnchorPositionByTeamId = new Map<number, mod.Vector>();
    const initialAttackers: UnitName = 'Alpha';
    const playersById = new Map<number, mod.Player>();
    const spectatorFixedCameraById = new Map<number, mod.FixedCamera>();
    const spectatorFixedCameraMissingLoggedIds = new Set<number>();
    const spectatorCameraIdByPlayerId = new Map<number, number>();
    const spectatorCameraSceneKeyByCameraId = new Map<number, string>();
    const transitionWorkQueue: TransitionWorkItem[] = [];
    let rosterRefreshQueued = false;
    let spectatorTargetRefreshQueued = false;
    let uiEnsureQueued = false;
    let lastServerWorkDrainedHeavy = 0;
    let lastServerWorkDrainedNormal = 0;
    let skippedDuplicateEngineCalls = 0;
    const hqEnabledById = new Map<number, boolean>();
    const areaTriggerEnabledById = new Map<number, boolean>();
    const deployEnabledByPlayerId = new Map<number, boolean>();
    const defaultSpawnKeyByPlayerId = new Map<number, string>();
    const prematchWorldIconStateById = new Map<number, string>();
    const interactPointEnabledById = new Map<number, boolean>();
    let livingSpectatorTargetIdsByUnit = createEmptyUnitPlayerIds();
    const spectatorFollowStateByUnit: Record<UnitName, SpectatorFollowState> = {
        Alpha: createSpectatorFollowState(),
        Bravo: createSpectatorFollowState(),
    };
    const pendingSpectatorRayByUnit: Record<UnitName, SpectatorPendingRay | undefined> = {
        Alpha: undefined,
        Bravo: undefined,
    };
    const prematchInside889ByPlayerId = new Map<number, boolean>();
    const prematchHealthAppliedMaxByPlayerId = new Map<number, number>();
    const reviveUsedPlayerIds = new Set<number>();
    const restrictedAreaActiveTriggersByPlayerId = new Map<number, Set<number>>();
    const restrictedAreaCountdownTokenByPlayerId = new Map<number, number>();
    const restrictedAreaCountdownActiveByPlayerId = new Set<number>();
    const invisibleWallLockSourcesByPlayerId = new Map<number, Set<InvisibleWallLockSource>>();
    const deployPhaseLockedPlayerIds = new Set<number>();
    const modExt = mod as unknown as {
        SetDefaultSpawnPointForPlayer?: (player: mod.Player, spawner: mod.Object) => void;
        EnableInputRestriction?: (player: mod.Player, input: mod.RestrictedInputs, enabled: boolean) => void;
    };
    const eventsExt = Events as unknown as {
        OnPlayerSwitchTeam?: { subscribe: (cb: (player: mod.Player) => void) => void };
    };

    const spectator = new SpectatorManager({
        isLiveRound: () => state.roundLive,
        getSpectatorAnchorPosition: getSpectatorAnchorPositionForTeam,
        getSpectatorSpawnHqId: (teamId) => getLiveHqIdsForTeam(teamId)[0],
        getCameraIdsForTeam: getSpectatorCameraIdsForTeam,
        getFixedCamera: getSpectatorFixedCamera,
        enqueueNormalWork: (name, run) => enqueueServerWork(name, 'normal', run),
        onCameraChanged: (playerId, cameraId) => {
            if (cameraId === undefined) {
                releaseSpectatorCameraForPlayer(playerId);
                return;
            }

            setSpectatorCameraForPlayer(playerId, cameraId);
        },
    });

    const lobby = new PrematchLobby(
        {
            playersPerTeam: MAX_PLAYERS_PER_TEAM,
            readyupAreaTriggerId: READYUP_AREA_TRIGGER_ID,
            team1ChangeTeamInteractId: T1_CHANGE_TEAM_INTERACT_ID,
            team1ReadyInteractId: T1_READY_INTERACT_ID,
            team2ChangeTeamInteractId: T2_CHANGE_TEAM_INTERACT_ID,
            team2ReadyInteractId: T2_READY_INTERACT_ID,
            onPrematchTeamSwitch: (player) => {
                prematchInside889ByPlayerId.set(mod.GetObjId(player), false);
                reassignSpectatorCameraForPlayer(player);
                routePlayerToReadyup(player);
                setupPrematchPlayer(player);
                applyPrematchReadyAreaProtectionForPlayer(player);
                refreshRosterCache();
                lobby.sync();
                state.uiRevision += 1;
            },
            onPrematchReadyAreaChanged: (player, inside) => {
                markPrematch889State(player, inside);
            },
            onPrematchReadyChanged: (player, ready) => {
                if (ready) playSfxForPlayer('readyUp', player, 0.8);
                else playSfxForPlayer('unready', player, 0.8);
            },
        },
        (canStart, snapshot) => {
            lobbyCanStart = canStart;
            state.prematchReadyByPlayerId = snapshot.readyByPlayerId;
            state.prematchStartBlockedReason = snapshot.startBlockedReason;
            refreshRosterCache();
            state.uiRevision += 1;
            if (canStart) tryStartFromPrematch();
        }
    );

    function resolveSfxHandle(spawned: unknown): mod.SFX | undefined {
        if (spawned === undefined || spawned === null) return undefined;

        if (mod.IsType(spawned, mod.Types.SFX)) {
            return spawned as mod.SFX;
        }

        if (typeof spawned === 'number' && Number.isFinite(spawned)) {
            try {
                return mod.GetSFX(spawned);
            } catch { /* ignore runtime API failures */ }
        }

        try {
            const id = Number(mod.GetObjId(spawned as mod.Object));
            if (Number.isFinite(id)) return mod.GetSFX(id);
        } catch { /* ignore runtime API failures */ }

        return undefined;
    }

    function initializeAudio(): void {
        try {
            mod.LoadMusic(mod.MusicPackages.Core);
            mod.SetMusicParam(mod.MusicParams.Core_Amplitude, 1);
        } catch {
            logger.log('Core music initialization failed', Logging.LogLevel.Warning);
        }

        const zero = mod.CreateVector(0, 0, 0);
        for (const cue of Object.keys(SFX_ASSETS) as SfxCue[]) {
            try {
                const spawned = mod.SpawnObject(SFX_ASSETS[cue], zero, zero) as unknown;
                const sfx = resolveSfxHandle(spawned);
                if (sfx) sfxHandles[cue] = sfx;
            } catch {
                logger.log(`SFX spawn failed for cue ${cue}`, Logging.LogLevel.Warning);
            }
        }
    }

    function playSfx(cue: SfxCue, amplitude = 1): void {
        const sfx = sfxHandles[cue];
        if (!sfx) return;

        try {
            mod.PlaySound(sfx, amplitude);
        } catch {
            logger.log(`SFX play failed for cue ${cue}`, Logging.LogLevel.Warning);
        }
    }

    function playSfxForPlayer(cue: SfxCue, player: mod.Player, amplitude = 1): void {
        const sfx = sfxHandles[cue];
        if (!sfx) return;

        try {
            if (mod.IsPlayerValid(player)) {
                mod.PlaySound(sfx, amplitude, player);
            }
        } catch {
            logger.log(`Targeted SFX play failed for cue ${cue}`, Logging.LogLevel.Warning);
        }
    }

    function playRoundStartingMusic(roundId: number): void {
        if (roundStartingMusicRoundId === roundId) return;
        roundStartingMusicRoundId = roundId;

        try {
            mod.SetMusicParam(mod.MusicParams.Core_Amplitude, 1);
            mod.SetMusicParam(mod.MusicParams.Core_Urgency, 0);
            mod.SetMusicParam(mod.MusicParams.Core_IsWinning, 0, mod.GetTeam(1));
            mod.SetMusicParam(mod.MusicParams.Core_IsWinning, 0, mod.GetTeam(2));
            mod.PlayMusic(mod.MusicEvents.Core_PhaseBegin);
            mod.PlayMusic(mod.MusicEvents.Core_Deploy_Loop);
        } catch {
            logger.log(`Core round-start music failed for round ${roundId}`, Logging.LogLevel.Warning);
        }
    }

    function playLastPhaseMusicIfNeeded(seconds: number): void {
        if (!state.roundLive || seconds > LAST_PHASE_MUSIC_SECONDS) return;
        if (lastPhaseMusicRoundId === state.currentRoundId) return;

        lastPhaseMusicRoundId = state.currentRoundId;
        try {
            mod.PlayMusic(mod.MusicEvents.Core_LastPhaseBegin);
        } catch {
            logger.log('Core last-phase music failed', Logging.LogLevel.Warning);
        }
        playSfx('lastPhase', 0.85);
    }

    function playRoundEndMusic(winningUnit: UnitName): void {
        const losingUnit: UnitName = winningUnit === 'Alpha' ? 'Bravo' : 'Alpha';

        try {
            mod.SetMusicParam(mod.MusicParams.Core_IsWinning, 1, mod.GetTeam(getTeamIdForUnit(winningUnit)));
            mod.SetMusicParam(mod.MusicParams.Core_IsWinning, 0, mod.GetTeam(getTeamIdForUnit(losingUnit)));
            mod.PlayMusic(mod.MusicEvents.Core_EndOfRound_Loop);
        } catch {
            logger.log('Core end-of-round music failed', Logging.LogLevel.Warning);
        }
    }  function beginTransitionWork(reason: string): number {
        transitionWorkToken += 1;
        transitionWorkQueue.length = 0;
        rosterRefreshQueued = false;
        spectatorTargetRefreshQueued = false;
        uiEnsureQueued = false;
        logPerf(`transition queue reset: ${reason}`);
        return transitionWorkToken;
    }

    function clearTransitionWorkQueue(reason: string): void {
        if (transitionWorkQueue.length > 0) {
            transitionWorkQueue.length = 0;
            rosterRefreshQueued = false;
            spectatorTargetRefreshQueued = false;
            uiEnsureQueued = false;
            logPerf(`transition queue cleared: ${reason}`);
        }

        transitionWorkToken += 1;
    }

    function enqueueTransitionWork(
        name: string,
        cost: TransitionWorkCost,
        run: () => void,
        token = transitionWorkToken
    ): void {
        transitionWorkQueue.push({ token, name, cost, run });
    }

    function enqueueServerWork(
        name: string,
        cost: TransitionWorkCost,
        run: () => void,
        token = transitionWorkToken
    ): void {
        enqueueTransitionWork(name, cost, run, token);
    }

    function queueRosterRefresh(reason: string, token = transitionWorkToken): void {
        if (rosterRefreshQueued) return;
        rosterRefreshQueued = true;
        enqueueServerWork(
            `refresh roster: ${reason}`,
            'normal',
            () => {
                rosterRefreshQueued = false;
                refreshRosterCache();
            },
            token
        );
    }

    function queueSpectatorTargetRefresh(reason: string, token = transitionWorkToken): void {
        if (spectatorTargetRefreshQueued) return;
        spectatorTargetRefreshQueued = true;
        enqueueServerWork(
            `refresh spectator targets: ${reason}`,
            'normal',
            () => {
                spectatorTargetRefreshQueued = false;
                refreshSpectatorTargetCache(reason);
            },
            token
        );
    }

    function queueUiEnsure(reason: string, token = transitionWorkToken): void {
        if (uiEnsureQueued) return;
        uiEnsureQueued = true;
        enqueueServerWork(
            `ensure UI: ${reason}`,
            'normal',
            () => {
                uiEnsureQueued = false;
                ensureUiForAllHumansWithRetries();
            },
            token
        );
    }

    function runTransitionWorkItem(item: TransitionWorkItem): void {
        try {
            item.run();
        } catch {
            logger.log(`Transition work failed: ${item.name}`, Logging.LogLevel.Warning);
        }
    }

    function takeNextTransitionWorkItem(cost: TransitionWorkCost): TransitionWorkItem | undefined {
        while (transitionWorkQueue.length > 0) {
            const index = transitionWorkQueue.findIndex((item) => item.cost === cost);
            if (index < 0) return undefined;

            const [item] = transitionWorkQueue.splice(index, 1);
            if (item.token !== transitionWorkToken) continue;
            return item;
        }

        return undefined;
    }

    function drainTransitionWorkQueue(): void {
        let normalUsed = 0;
        let heavyUsed = 0;

        while (normalUsed < TRANSITION_NORMAL_WORK_PER_TICK) {
            const normalItem = takeNextTransitionWorkItem('normal');
            if (!normalItem) break;
            normalUsed += 1;
            runTransitionWorkItem(normalItem);
        }

        while (normalUsed === 0 && heavyUsed < TRANSITION_HEAVY_WORK_PER_TICK) {
            const heavyItem = takeNextTransitionWorkItem('heavy');
            if (!heavyItem) break;
            heavyUsed += 1;
            runTransitionWorkItem(heavyItem);
        }

        lastServerWorkDrainedHeavy = heavyUsed;
        lastServerWorkDrainedNormal = normalUsed;
    }

    function hasLiveParticipants(unit: UnitName): boolean {
        return Object.keys(state.liveParticipantIdsByUnit[unit]).length > 0;
    }

    function safeGetPlayerTeamId(player: mod.Player): number | undefined {
        if (!mod.IsPlayerValid(player)) return undefined;

        try {
            const teamId = mod.GetObjId(mod.GetTeam(player));
            return teamId === 1 || teamId === 2 ? teamId : undefined;
        } catch {
            return undefined;
        }
    }

    function safeGetSoldierBool(player: mod.Player, boolType: mod.SoldierStateBool): boolean | undefined {
        if (!mod.IsPlayerValid(player)) return undefined;

        try {
            return mod.GetSoldierState(player, boolType);
        } catch {
            return undefined;
        }
    }

    function safeIsAiSoldier(player: mod.Player): boolean {
        return safeGetSoldierBool(player, mod.SoldierStateBool.IsAISoldier) === true;
    }

    function safeIsAlive(player: mod.Player): boolean {
        return safeGetSoldierBool(player, mod.SoldierStateBool.IsAlive) === true;
    }

    function safeIsDead(player: mod.Player): boolean {
        return safeGetSoldierBool(player, mod.SoldierStateBool.IsDead) === true;
    }

    function safeIsManDown(player: mod.Player): boolean {
        return safeGetSoldierBool(player, mod.SoldierStateBool.IsManDown) === true;
    }

    function markLiveParticipant(player: mod.Player, requireAlive = true): void {
        if (!mod.IsPlayerValid(player)) return;

        const teamId = safeGetPlayerTeamId(player);
        if (teamId === undefined) return;

        const playerId = mod.GetObjId(player);
        if (state.deadSpectatorsByPlayerId[playerId]) return;
        if (requireAlive && !safeIsAlive(player)) return;

        const unit = getUnitForTeamId(teamId);
        state.liveParticipantIdsByUnit[unit][playerId] = true;
        playersById.set(playerId, player);
    }

    function syncLiveParticipants(requireAlive = true): void {
        const players = mod.AllPlayers();

        for (let i = 0; i < mod.CountOf(players); i += 1) {
            markLiveParticipant(mod.ValueInArray(players, i), requireAlive);
        }
    }

    function resetLiveParticipants(): void {
        state.liveParticipantIdsByUnit = createEmptyLiveParticipantIds();
    }

    function numberArraysEqual(a: readonly number[], b: readonly number[]): boolean {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) {
            if (a[i] !== b[i]) return false;
        }
        return true;
    }

    function unitPlayerIdsEqual(a: Record<UnitName, number[]>, b: Record<UnitName, number[]>): boolean {
        return numberArraysEqual(a.Alpha, b.Alpha) && numberArraysEqual(a.Bravo, b.Bravo);
    }

    function unitCountsEqual(a: Record<UnitName, number>, b: Record<UnitName, number>): boolean {
        return a.Alpha === b.Alpha && a.Bravo === b.Bravo;
    }

    function refreshRosterCache(): void {
        const humanRosterIdsByUnit = createEmptyUnitPlayerIds();
        const combatRosterIdsByUnit = createEmptyUnitPlayerIds();
        const combatCountByUnit = createEmptyUnitCounts();
        const aliveCombatCountByUnit = createEmptyUnitCounts();
        const prematchReadyCountByUnit = createEmptyUnitCounts();
        let deployCombatTotal = 0;
        let deployCombatReadyCount = 0;

        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;

            const playerId = mod.GetObjId(player);
            const teamId = safeGetPlayerTeamId(player);
            if (teamId === undefined) continue;

            playersById.set(playerId, player);
            PlayerUI.observePlayer(player);
            const unit = getUnitForTeamId(teamId);
            const isAi = safeIsAiSoldier(player);

            combatRosterIdsByUnit[unit].push(playerId);
            combatCountByUnit[unit] += 1;
            deployCombatTotal += 1;

            if (isAi) {
                deployCombatReadyCount += 1;
            } else {
                humanRosterIdsByUnit[unit].push(playerId);
                if (state.prematchReadyByPlayerId[playerId] === true) prematchReadyCountByUnit[unit] += 1;
                if (state.deployedReadyByPlayerId[playerId] === true) deployCombatReadyCount += 1;
            }

            if (!state.roundLive) {
                aliveCombatCountByUnit[unit] += 1;
                continue;
            }

            if (state.pendingSpectatorByPlayerId[playerId]) {
                aliveCombatCountByUnit[unit] += 1;
                continue;
            }

            if (state.deadSpectatorsByPlayerId[playerId]) continue;
            if (safeIsAlive(player)) aliveCombatCountByUnit[unit] += 1;
        }

        humanRosterIdsByUnit.Alpha.sort((a, b) => a - b);
        humanRosterIdsByUnit.Bravo.sort((a, b) => a - b);
        combatRosterIdsByUnit.Alpha.sort((a, b) => a - b);
        combatRosterIdsByUnit.Bravo.sort((a, b) => a - b);

        const nextDeployReadyCount = Math.min(deployCombatReadyCount, deployCombatTotal);
        const changed =
            !unitPlayerIdsEqual(state.humanRosterIdsByUnit, humanRosterIdsByUnit) ||
            !unitPlayerIdsEqual(state.combatRosterIdsByUnit, combatRosterIdsByUnit) ||
            !unitCountsEqual(state.combatCountByUnit, combatCountByUnit) ||
            !unitCountsEqual(state.aliveCombatCountByUnit, aliveCombatCountByUnit) ||
            !unitCountsEqual(state.prematchReadyCountByUnit, prematchReadyCountByUnit) ||
            state.deployCombatTotal !== deployCombatTotal ||
            state.deployCombatReadyCount !== nextDeployReadyCount;

        if (!changed) return;

        state.humanRosterIdsByUnit = humanRosterIdsByUnit;
        state.combatRosterIdsByUnit = combatRosterIdsByUnit;
        state.combatCountByUnit = combatCountByUnit;
        state.aliveCombatCountByUnit = aliveCombatCountByUnit;
        state.prematchReadyCountByUnit = prematchReadyCountByUnit;
        state.deployCombatTotal = deployCombatTotal;
        state.deployCombatReadyCount = nextDeployReadyCount;
        state.uiRevision += 1;
    }

    function initializeDeployRosterAndRequirementsFromPlayers(reason: string): void {
        const deployRequiredByPlayerId: Record<number, boolean> = {};
        const humanRosterIdsByUnit = createEmptyUnitPlayerIds();
        const combatRosterIdsByUnit = createEmptyUnitPlayerIds();
        const combatCountByUnit = createEmptyUnitCounts();
        const aliveCombatCountByUnit = createEmptyUnitCounts();
        const prematchReadyCountByUnit = createEmptyUnitCounts();
        let deployCombatTotal = 0;
        let deployCombatReadyCount = 0;

        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;

            const teamId = safeGetPlayerTeamId(player);
            if (teamId === undefined) continue;

            const playerId = mod.GetObjId(player);
            playersById.set(playerId, player);
            PlayerUI.observePlayer(player);

            const unit = getUnitForTeamId(teamId);
            const isAi = safeIsAiSoldier(player);
            combatRosterIdsByUnit[unit].push(playerId);
            combatCountByUnit[unit] += 1;
            aliveCombatCountByUnit[unit] += 1;
            deployCombatTotal += 1;

            if (isAi) {
                deployCombatReadyCount += 1;
                continue;
            }

            humanRosterIdsByUnit[unit].push(playerId);
            deployRequiredByPlayerId[playerId] = true;
            if (state.prematchReadyByPlayerId[playerId] === true) prematchReadyCountByUnit[unit] += 1;
            if (state.deployedReadyByPlayerId[playerId] === true) deployCombatReadyCount += 1;
        }

        humanRosterIdsByUnit.Alpha.sort((a, b) => a - b);
        humanRosterIdsByUnit.Bravo.sort((a, b) => a - b);
        combatRosterIdsByUnit.Alpha.sort((a, b) => a - b);
        combatRosterIdsByUnit.Bravo.sort((a, b) => a - b);

        state.deployRequiredByPlayerId = deployRequiredByPlayerId;
        state.humanRosterIdsByUnit = humanRosterIdsByUnit;
        state.combatRosterIdsByUnit = combatRosterIdsByUnit;
        state.combatCountByUnit = combatCountByUnit;
        state.aliveCombatCountByUnit = aliveCombatCountByUnit;
        state.prematchReadyCountByUnit = prematchReadyCountByUnit;
        state.deployCombatTotal = deployCombatTotal;
        state.deployCombatReadyCount = Math.min(deployCombatReadyCount, deployCombatTotal);
        state.uiRevision += 1;

        if (deployCombatTotal <= 0) {
            logger.log(`Deploy roster initialized empty (${reason})`, Logging.LogLevel.Warning);
        }
    }

    function getLiveParticipantAliveCount(unit: UnitName): number {
        let count = 0;
        const teamId = unit === 'Alpha' ? 1 : 2;
        const participants = state.liveParticipantIdsByUnit[unit];

        for (const idText of Object.keys(participants)) {
            const playerId = Number(idText);
            const player = playersById.get(playerId);
            if (!player || !mod.IsPlayerValid(player)) continue;
            if (safeGetPlayerTeamId(player) !== teamId) continue;
            if (state.pendingSpectatorByPlayerId[playerId]) {
                count += 1;
                continue;
            }
            if (state.deadSpectatorsByPlayerId[playerId]) continue;
            if (safeIsManDown(player)) {
                count += 1;
                continue;
            }
            if (safeIsAlive(player)) count += 1;
        }

        return count;
    }

    function isTeamEliminated(unit: UnitName): boolean {
        return hasLiveParticipants(unit) && getLiveParticipantAliveCount(unit) <= 0;
    }

    function isAliveSpectateTarget(player: mod.Player): boolean {
        if (!mod.IsPlayerValid(player)) return false;
        if (!safeIsAlive(player)) return false;
        if (safeIsDead(player)) return false;
        if (safeIsManDown(player)) return false;
        return true;
    }

    function refreshSpectatorTargetCache(reason: string): void {
        if (!state.roundLive) {
            if (livingSpectatorTargetIdsByUnit.Alpha.length || livingSpectatorTargetIdsByUnit.Bravo.length) {
                livingSpectatorTargetIdsByUnit = createEmptyUnitPlayerIds();
                state.spectatorTargetIdsByUnit = createEmptyUnitPlayerIds();
                state.uiRevision += 1;
            }
            return;
        }

        const next = createEmptyUnitPlayerIds();
        for (const unit of ['Alpha', 'Bravo'] as UnitName[]) {
            for (const playerId of state.combatRosterIdsByUnit[unit]) {
                if (state.pendingSpectatorByPlayerId[playerId]) continue;
                if (state.deadSpectatorsByPlayerId[playerId]) continue;

                const player = getLatestPlayerById(playerId);
                if (!player || !mod.IsPlayerValid(player)) continue;
                if (!isAliveSpectateTarget(player)) continue;
                next[unit].push(playerId);
            }
        }

        if (!unitPlayerIdsEqual(livingSpectatorTargetIdsByUnit, next)) {
            livingSpectatorTargetIdsByUnit = next;
            state.spectatorTargetIdsByUnit = next;
            state.uiRevision += 1;
        }

        refreshTeamSpectatorState('Alpha');
        refreshTeamSpectatorState('Bravo');
        if (DEBUG_PERF) logPerf(`spectator target cache refreshed: ${reason}`);
    }

    function refreshTeamSpectatorState(unit: UnitName): void {
        refreshSpectatorControllerForUnit(unit);
        ensureSpectatorTargetForUnit(unit);
        syncSpectatorTargetForDeadPlayers(unit);
    }

    function refreshSpectatorControllerForUnit(unit: UnitName): void {
        const teamId = getTeamIdForUnit(unit);
        const order = spectator.getDeadOrderForTeam(teamId);
        let controllerId: number | undefined;
        let passiveBotControllerId: number | undefined;

        for (const playerId of order) {
            if (state.deadSpectatorsByPlayerId[playerId] !== true) continue;
            const player = getLatestPlayerById(playerId);
            if (!player || !mod.IsPlayerValid(player)) continue;
            if (!safeIsAiSoldier(player)) {
                controllerId = playerId;
                break;
            }

            if (passiveBotControllerId === undefined) passiveBotControllerId = playerId;
        }

        controllerId = controllerId ?? passiveBotControllerId;
        if (state.spectatorControllerIdByUnit[unit] === controllerId) return;
        state.spectatorControllerIdByUnit[unit] = controllerId;
        state.uiRevision += 1;
    }

    function ensureSpectatorTargetForUnit(unit: UnitName): void {
        const targets = livingSpectatorTargetIdsByUnit[unit];
        const currentTargetId = state.spectateTargetIdByUnit[unit];
        const nextTargetId = currentTargetId !== undefined && targets.includes(currentTargetId) ? currentTargetId : targets[0];

        if (state.spectateTargetIdByUnit[unit] === nextTargetId) return;
        state.spectateTargetIdByUnit[unit] = nextTargetId;
        resetSpectatorFollowState(unit);
        state.uiRevision += 1;
    }

    function syncSpectatorTargetForDeadPlayers(unit: UnitName): void {
        const teamId = getTeamIdForUnit(unit);
        const targetId = state.spectateTargetIdByUnit[unit];
        let changed = false;

        for (const playerId of spectator.getDeadOrderForTeam(teamId)) {
            if (state.deadSpectatorsByPlayerId[playerId] !== true) continue;
            if (state.spectateTargetByPlayerId[playerId] === targetId) continue;
            state.spectateTargetByPlayerId[playerId] = targetId;
            changed = true;
        }

        if (changed) state.uiRevision += 1;
    }

    function cycleSpectatorTargetForTeam(teamId: number, direction: -1 | 1, controllerId: number): void {
        if (!state.roundLive) return;

        const unit = getUnitForTeamId(teamId);
        if (state.spectatorControllerIdByUnit[unit] !== controllerId) return;

        const targets = livingSpectatorTargetIdsByUnit[unit];
        if (targets.length <= 1) return;

        const currentTargetId = state.spectateTargetIdByUnit[unit];
        const currentIndex = Math.max(0, currentTargetId === undefined ? 0 : targets.indexOf(currentTargetId));
        const nextIndex = (((currentIndex + direction) % targets.length) + targets.length) % targets.length;
        const nextTargetId = targets[nextIndex];
        if (nextTargetId === currentTargetId) return;

        state.spectateTargetIdByUnit[unit] = nextTargetId;
        syncSpectatorTargetForDeadPlayers(unit);
        resetSpectatorFollowState(unit);
        state.uiRevision += 1;
    }

    function getSpectatorCameraIdsForTeam(teamId: number): number[] {
        if (teamId === 1) return TEAM1_SPECTATE_CAMERA_IDS;
        if (teamId === 2) return TEAM2_SPECTATE_CAMERA_IDS;
        return [];
    }

    function getSharedSpectatorCameraIdForTeam(teamId: number): number | undefined {
        return getSpectatorCameraIdsForTeam(teamId)[0];
    }

    function getSpectatorFixedCamera(cameraId: number): mod.FixedCamera | undefined {
        const cached = spectatorFixedCameraById.get(cameraId);
        if (cached) return cached;

        try {
            const camera = mod.GetFixedCamera(cameraId);
            spectatorFixedCameraById.set(cameraId, camera);
            spectatorFixedCameraMissingLoggedIds.delete(cameraId);
            return camera;
        } catch {
            if (!spectatorFixedCameraMissingLoggedIds.has(cameraId)) {
                spectatorFixedCameraMissingLoggedIds.add(cameraId);
                logger.log(`Fixed spectator camera ${cameraId} unavailable`, Logging.LogLevel.Warning);
            }
            return undefined;
        }
    }

    function cacheSpectatorFixedCameras(): boolean {
        let ok = true;
        for (const cameraId of [...getSpectatorCameraIdsForTeam(1), ...getSpectatorCameraIdsForTeam(2)]) {
            if (!getSpectatorFixedCamera(cameraId)) ok = false;
        }
        return ok;
    }

    function releaseSpectatorCameraForPlayer(playerId: number): void {
        spectatorCameraIdByPlayerId.delete(playerId);
        const hadStateCamera = state.spectatorCameraIdByPlayerId[playerId] !== undefined;
        delete state.spectatorCameraIdByPlayerId[playerId];
        if (hadStateCamera) state.uiTick += 1;
    }

    function setSpectatorCameraForPlayer(playerId: number, cameraId: number): void {
        spectatorCameraIdByPlayerId.set(playerId, cameraId);
        const changed = state.spectatorCameraIdByPlayerId[playerId] !== cameraId;
        state.spectatorCameraIdByPlayerId[playerId] = cameraId;
        if (changed) state.uiTick += 1;
    }

    function assignSpectatorCameraForPlayer(player: mod.Player): number | undefined {
        if (!mod.IsPlayerValid(player)) return undefined;

        const playerId = mod.GetObjId(player);
        if (!isHumanPlayer(player)) {
            releaseSpectatorCameraForPlayer(playerId);
            return undefined;
        }

        const teamId = safeGetPlayerTeamId(player);
        if (teamId === undefined) {
            releaseSpectatorCameraForPlayer(playerId);
            return undefined;
        }
        const cameraId = getSharedSpectatorCameraIdForTeam(teamId);
        if (cameraId === undefined) {
            delete state.spectatorCameraIdByPlayerId[playerId];
            logger.log(`No shared spectator fixed camera available for P-${playerId} on T-${teamId}`, Logging.LogLevel.Warning);
            return undefined;
        }

        setSpectatorCameraForPlayer(playerId, cameraId);
        return cameraId;
    }

    function reassignSpectatorCameraForPlayer(player: mod.Player): number | undefined {
        const playerId = mod.GetObjId(player);
        releaseSpectatorCameraForPlayer(playerId);
        return assignSpectatorCameraForPlayer(player);
    }

    function getHumanPlayers(): mod.Player[] {
        const out: mod.Player[] = [];
        for (const unit of ['Alpha', 'Bravo'] as UnitName[]) {
            for (const playerId of state.humanRosterIdsByUnit[unit]) {
                const player = getLatestPlayerById(playerId);
                if (!player || !mod.IsPlayerValid(player)) continue;
                out.push(player);
            }
        }
        return out;
    }

    function isHumanPlayer(player: mod.Player): boolean {
        return !safeIsAiSoldier(player);
    }

    function isDeployPhaseActive(): boolean {
        return state.roundStarted && state.phase === 'deploy' && !state.roundLive && !state.roundEnded;
    }

    function getLatestPlayerById(playerId: number): mod.Player | undefined {
        const stored = playersById.get(playerId);
        if (stored && mod.IsPlayerValid(stored)) return stored;

        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (mod.GetObjId(player) !== playerId) continue;
            playersById.set(playerId, player);
            return player;
        }

        return undefined;
    }

    function isPrematchProtectionActive(): boolean {
        return state.phase === 'prematch' && !state.gameStarted && !state.gameEnded;
    }

    function isPrematchOutsideReadyArea(playerId: number): boolean {
        if (!isPrematchProtectionActive()) return false;

        const player = getLatestPlayerById(playerId);
        if (!player || !mod.IsPlayerValid(player)) return false;

        return prematchInside889ByPlayerId.get(playerId) !== true;
    }

    function setDefaultHealthForPrematch(player: mod.Player, playerId: number): void {
        if (prematchHealthAppliedMaxByPlayerId.get(playerId) === DEFAULT_PLAYER_MAX_HEALTH) return;

        try {
            mod.SetPlayerMaxHealth(player, DEFAULT_PLAYER_MAX_HEALTH);
            prematchHealthAppliedMaxByPlayerId.set(playerId, DEFAULT_PLAYER_MAX_HEALTH);
        } catch {
            logger.log(`Failed to normalize prematch max health for P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function forcePrematchOutsideReadyAreaFullHeal(player: mod.Player, playerId: number): void {
        if (!mod.IsPlayerValid(player)) return;
        if (!isPrematchOutsideReadyArea(playerId)) return;

        try {
            if (safeIsManDown(player)) mod.ForceRevive(player);
        } catch { /* ignore if revive is unavailable for current state */ }

        try {
            mod.Heal(player, PREMATCH_PROTECTION_HEAL_AMOUNT);
        } catch {
            logger.log(`Failed to apply prematch ready-area protection heal to P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function applyPrematchReadyAreaProtectionForPlayer(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        playersById.set(playerId, player);
        if (!prematchInside889ByPlayerId.has(playerId)) {
            prematchInside889ByPlayerId.set(playerId, false);
        }

        if (!isPrematchProtectionActive()) {
            prematchHealthAppliedMaxByPlayerId.delete(playerId);
            return;
        }

        setDefaultHealthForPrematch(player, playerId);

        if (isPrematchOutsideReadyArea(playerId)) {
            forcePrematchOutsideReadyAreaFullHeal(player, playerId);
        }
    }

    function markPrematch889State(player: mod.Player, inside: boolean): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        prematchInside889ByPlayerId.set(playerId, inside);
        applyPrematchReadyAreaProtectionForPlayer(player);
    }

    function resetPrematchReadyAreaProtectionForAllPlayers(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;

            const playerId = mod.GetObjId(player);
            try {
                mod.SetPlayerMaxHealth(player, DEFAULT_PLAYER_MAX_HEALTH);
            } catch {
                logger.log(`Failed to reset prematch max health for P-${playerId}`, Logging.LogLevel.Warning);
            }
        }

        prematchInside889ByPlayerId.clear();
        prematchHealthAppliedMaxByPlayerId.clear();
    }

    function handlePlayerDamaged(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;
        if (!isPrematchProtectionActive()) return;

        applyPrematchReadyAreaProtectionForPlayer(player);
    }  function bumpRestrictedAreaToken(playerId: number): number {
        const token = (restrictedAreaCountdownTokenByPlayerId.get(playerId) ?? 0) + 1;
        restrictedAreaCountdownTokenByPlayerId.set(playerId, token);
        return token;
    }

    function hideRestrictedAreaFeedbackForPlayer(playerId: number): void {
        restrictedAreaCountdownActiveByPlayerId.delete(playerId);
        delete state.restrictedAreaByPlayerId[playerId];
        delete state.restrictedAreaSecondsByPlayerId[playerId];
        state.uiRevision += 1;
    }

    function clearRestrictedAreaCounter(playerId: number): void {
        bumpRestrictedAreaToken(playerId);
        restrictedAreaActiveTriggersByPlayerId.delete(playerId);
        hideRestrictedAreaFeedbackForPlayer(playerId);
    }

    function clearRestrictedAreaCounters(): void {
        const playerIds = new Set<number>();
        for (const playerId of restrictedAreaActiveTriggersByPlayerId.keys()) playerIds.add(playerId);
        for (const playerId of restrictedAreaCountdownTokenByPlayerId.keys()) playerIds.add(playerId);
        for (const idText of Object.keys(state.restrictedAreaByPlayerId)) playerIds.add(Number(idText));

        for (const playerId of playerIds) {
            bumpRestrictedAreaToken(playerId);
            hideRestrictedAreaFeedbackForPlayer(playerId);
        }

        restrictedAreaActiveTriggersByPlayerId.clear();
        restrictedAreaCountdownTokenByPlayerId.clear();
        restrictedAreaCountdownActiveByPlayerId.clear();
    }

    function toVector3(vector: mod.Vector): Vector3 {
        return {
            x: mod.XComponentOf(vector),
            y: mod.YComponentOf(vector),
            z: mod.ZComponentOf(vector),
        };
    }

    function getSoldierVector(player: mod.Player, vectorType: mod.SoldierStateVector): Vector3 | undefined {
        try {
            return toVector3(mod.GetSoldierState(player, vectorType));
        } catch {
            return undefined;
        }
    }

    function toModVector(vector: Vector3): mod.Vector {
        return mod.CreateVector(vector.x, vector.y, vector.z);
    }

    function isZeroVector(vector: Vector3): boolean {
        return vector.x * vector.x + vector.y * vector.y + vector.z * vector.z <= 0.000001;
    }

    function clamp(value: number, min: number, max: number): number {
        return Math.max(min, Math.min(max, value));
    }

    function lerpNumber(from: number, to: number, amount: number): number {
        return from + (to - from) * clamp(amount, 0, 1);
    }

    function lerpVector(from: Vector3, to: Vector3, amount: number): Vector3 {
        return {
            x: lerpNumber(from.x, to.x, amount),
            y: lerpNumber(from.y, to.y, amount),
            z: lerpNumber(from.z, to.z, amount),
        };
    }

    function yawTowards(from: Vector3, to: Vector3): number {
        return Math.atan2(to.x - from.x, to.z - from.z);
    }

    function pitchTowards(from: Vector3, to: Vector3): number {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const dz = to.z - from.z;
        const horizontal = Math.max(Math.sqrt(dx * dx + dz * dz), 0.0001);
        return -Math.atan2(dy, horizontal);
    }

    function lerpAngleRad(from: number, to: number, amount: number): number {
        const wrappedDelta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
        return from + wrappedDelta * clamp(amount, 0, 1);
    }

    function resetSpectatorFollowState(unit?: UnitName): void {
        if (unit) {
            spectatorFollowStateByUnit[unit] = createSpectatorFollowState();
            pendingSpectatorRayByUnit[unit] = undefined;
            return;
        }

        spectatorFollowStateByUnit.Alpha = createSpectatorFollowState();
        spectatorFollowStateByUnit.Bravo = createSpectatorFollowState();
        pendingSpectatorRayByUnit.Alpha = undefined;
        pendingSpectatorRayByUnit.Bravo = undefined;
        spectatorCameraSceneKeyByCameraId.clear();
    }

    function getSpectatorFollowCameraId(unit: UnitName): number | undefined {
        return getSharedSpectatorCameraIdForTeam(getTeamIdForUnit(unit));
    }

    function getSpectatorFollowControllerPlayer(unit: UnitName): mod.Player | undefined {
        const controllerId = state.spectatorControllerIdByUnit[unit];
        if (controllerId === undefined) return undefined;
        const player = getLatestPlayerById(controllerId);
        if (!player || !mod.IsPlayerValid(player)) return undefined;
        return player;
    }

    function getSpectatorFollowTargetPlayer(unit: UnitName): mod.Player | undefined {
        const targetId = state.spectateTargetIdByUnit[unit];
        if (targetId === undefined) return undefined;
        const player = getLatestPlayerById(targetId);
        if (!player || !mod.IsPlayerValid(player)) return undefined;
        if (!isAliveSpectateTarget(player)) return undefined;
        return player;
    }

    function pollSpectatorControllerJumpInput(unit: UnitName): void {
        const controllerId = state.spectatorControllerIdByUnit[unit];
        if (controllerId === undefined) return;

        const controller = getLatestPlayerById(controllerId);
        if (!controller || !mod.IsPlayerValid(controller)) return;
        if (safeIsAiSoldier(controller)) return;

        spectator.pollJumpCycle(controller, (teamId, direction) => {
            cycleSpectatorTargetForTeam(teamId, direction, controllerId);
        });
    }

    function buildSpectatorFollowSample(targetId: number, target: mod.Player): SpectatorFollowSample | undefined {
        const eyePosition = getSoldierVector(target, mod.SoldierStateVector.EyePosition);
        if (!eyePosition || isZeroVector(eyePosition)) return undefined;

        const facing = getSoldierVector(target, mod.SoldierStateVector.GetFacingDirection);
        const forward = facing ? normalizeHorizontalVector(facing.x, facing.z) : undefined;
        const flatForward = forward ?? { x: 0, z: 1 };
        const right = { x: flatForward.z, z: -flatForward.x };
        const focus = {
            x: eyePosition.x + flatForward.x * SPECTATOR_FOLLOW_LOOK_AHEAD_METERS,
            y: eyePosition.y + 0.05,
            z: eyePosition.z + flatForward.z * SPECTATOR_FOLLOW_LOOK_AHEAD_METERS,
        };
        const desiredPosition = {
            x:
                eyePosition.x -
                flatForward.x * SPECTATOR_FOLLOW_BACK_METERS +
                right.x * SPECTATOR_FOLLOW_RIGHT_METERS,
            y: eyePosition.y + SPECTATOR_FOLLOW_HEIGHT_METERS,
            z:
                eyePosition.z -
                flatForward.z * SPECTATOR_FOLLOW_BACK_METERS +
                right.z * SPECTATOR_FOLLOW_RIGHT_METERS,
        };

        return {
            targetId,
            focus,
            desiredPosition,
            desiredRotation: {
                x: pitchTowards(desiredPosition, focus),
                y: yawTowards(desiredPosition, focus),
                z: 0,
            },
        };
    }

    function requestSpectatorFollowRaycast(unit: UnitName, controller: mod.Player, sample: SpectatorFollowSample): void {
        const followState = spectatorFollowStateByUnit[unit];
        if (supervisorTickCount - followState.lastRaycastTick < SPECTATOR_FOLLOW_RAYCAST_INTERVAL_TICKS) return;

        followState.lastRaycastTick = supervisorTickCount;
        followState.rayToken += 1;
        const rayToken = followState.rayToken;
        pendingSpectatorRayByUnit[unit] = {
            unit,
            controllerId: mod.GetObjId(controller),
            rayToken,
            focus: sample.focus,
            desiredPosition: sample.desiredPosition,
            requestedAtTick: supervisorTickCount,
        };

        try {
            mod.RayCast(controller, toModVector(sample.focus), toModVector(sample.desiredPosition));
        } catch {
            pendingSpectatorRayByUnit[unit] = undefined;
            logger.log(`Failed spectator follow raycast for ${unit}`, Logging.LogLevel.Warning);
        }
    }

    function findPendingSpectatorRayForPlayer(player: mod.Player): SpectatorPendingRay | undefined {
        const playerId = mod.GetObjId(player);
        const alphaRay = pendingSpectatorRayByUnit.Alpha;
        if (alphaRay && alphaRay.controllerId === playerId) return alphaRay;

        const bravoRay = pendingSpectatorRayByUnit.Bravo;
        if (bravoRay && bravoRay.controllerId === playerId) return bravoRay;

        return undefined;
    }

    function handleSpectatorRaycastHit(player: mod.Player, point: mod.Vector, normal: mod.Vector): void {
        const pendingRay = findPendingSpectatorRayForPlayer(player);
        if (!pendingRay) return;

        const followState = spectatorFollowStateByUnit[pendingRay.unit];
        if (followState.rayToken !== pendingRay.rayToken) return;

        const hitPoint = toVector3(point);
        const hitNormal = normalizeVector(toVector3(normal)) ?? { x: 0, y: 1, z: 0 };
        followState.correctedPosition = {
            x: hitPoint.x + hitNormal.x * SPECTATOR_FOLLOW_WALL_PADDING_METERS,
            y: hitPoint.y + hitNormal.y * SPECTATOR_FOLLOW_WALL_PADDING_METERS,
            z: hitPoint.z + hitNormal.z * SPECTATOR_FOLLOW_WALL_PADDING_METERS,
        };
        pendingSpectatorRayByUnit[pendingRay.unit] = undefined;
    }

    function handleSpectatorRaycastMissed(player: mod.Player): void {
        const pendingRay = findPendingSpectatorRayForPlayer(player);
        if (!pendingRay) return;

        const followState = spectatorFollowStateByUnit[pendingRay.unit];
        if (followState.rayToken !== pendingRay.rayToken) return;

        followState.correctedPosition = undefined;
        pendingSpectatorRayByUnit[pendingRay.unit] = undefined;
    }

    function sampleSpectatorFollowCamera(unit: UnitName): void {
        if (!state.roundLive || state.phase !== 'live') return;

        refreshTeamSpectatorState(unit);
        const controller = getSpectatorFollowControllerPlayer(unit);
        const target = getSpectatorFollowTargetPlayer(unit);
        if (!controller || !target) return;

        const targetId = mod.GetObjId(target);
        const sample = buildSpectatorFollowSample(targetId, target);
        if (!sample) return;

        const followState = spectatorFollowStateByUnit[unit];
        if (followState.lastTargetId !== targetId) {
            resetSpectatorFollowState(unit);
            spectatorFollowStateByUnit[unit].lastTargetId = targetId;
        }

        spectatorFollowStateByUnit[unit].sample = sample;
        requestSpectatorFollowRaycast(unit, controller, sample);
    }

    function makeSpectatorTransformKey(position: Vector3, rotation: Vector3): string {
        return `${position.x.toFixed(2)}:${position.y.toFixed(2)}:${position.z.toFixed(2)}:${rotation.x.toFixed(3)}:${rotation.y.toFixed(3)}`;
    }

    function applySpectatorFollowCamera(unit: UnitName): void {
        if (!state.roundLive || state.phase !== 'live') return;

        const cameraId = getSpectatorFollowCameraId(unit);
        if (cameraId === undefined) return;

        const camera = getSpectatorFixedCamera(cameraId);
        if (!camera) return;

        const followState = spectatorFollowStateByUnit[unit];
        const sample = followState.sample;
        if (!sample) return;

        const targetPosition = followState.correctedPosition ?? sample.desiredPosition;
        followState.smoothedPosition =
            followState.smoothedPosition === undefined || followState.lastTargetId !== sample.targetId
                ? targetPosition
                : lerpVector(followState.smoothedPosition, targetPosition, SPECTATOR_FOLLOW_POSITION_SMOOTHING);
        followState.smoothedPitch =
            followState.smoothedPitch === undefined
                ? sample.desiredRotation.x
                : lerpAngleRad(followState.smoothedPitch, sample.desiredRotation.x, SPECTATOR_FOLLOW_ROTATION_SMOOTHING);
        followState.smoothedYaw =
            followState.smoothedYaw === undefined
                ? sample.desiredRotation.y
                : lerpAngleRad(followState.smoothedYaw, sample.desiredRotation.y, SPECTATOR_FOLLOW_ROTATION_SMOOTHING);

        const rotation = { x: followState.smoothedPitch, y: followState.smoothedYaw, z: 0 };
        const transformKey = makeSpectatorTransformKey(followState.smoothedPosition, rotation);
        if (spectatorCameraSceneKeyByCameraId.get(cameraId) === transformKey) {
            skippedDuplicateEngineCalls += 1;
            return;
        }

        try {
            mod.SetObjectTransform(camera, mod.CreateTransform(toModVector(followState.smoothedPosition), toModVector(rotation)));
            spectatorCameraSceneKeyByCameraId.set(cameraId, transformKey);
        } catch {
            logger.log(`Failed spectator follow-camera transform for ${unit}`, Logging.LogLevel.Warning);
        }
    }

    function updateSpectatorFollowCameras(): void {
        if (!state.roundLive || state.phase !== 'live') {
            resetSpectatorFollowState();
            return;
        }

        const tickStage = supervisorTickCount % 4;
        if (tickStage === 0) {
            pollSpectatorControllerJumpInput('Alpha');
            return;
        }

        if (tickStage === 2) {
            pollSpectatorControllerJumpInput('Bravo');
            return;
        }

        const sampleUnit: UnitName = tickStage === 1 ? 'Alpha' : 'Bravo';
        const applyUnit: UnitName = sampleUnit === 'Alpha' ? 'Bravo' : 'Alpha';
        sampleSpectatorFollowCamera(sampleUnit);
        applySpectatorFollowCamera(applyUnit);
    }

    function getPlayerFacingYaw(player: mod.Player): number {
        const facing = getSoldierVector(player, mod.SoldierStateVector.GetFacingDirection);
        if (!facing) return 0;

        const horizontalLength = Math.sqrt(facing.x * facing.x + facing.z * facing.z);
        if (horizontalLength <= 0.0001) return 0;
        return Math.atan2(facing.x, facing.z);
    }

    function isPlayerInnerInvisibleWallTriggerId(triggerId: number): boolean {
        return triggerId === PLAYER_INNER_INVISIBLE_WALL_TRIGGER_ID;
    }

    function isPlayerOuterInvisibleWallTriggerId(triggerId: number): boolean {
        return triggerId === PLAYER_OUTER_INVISIBLE_WALL_TRIGGER_ID;
    }

    function normalizeHorizontalVector(x: number, z: number, minLength = 0.0001): { x: number; z: number } | undefined {
        const length = Math.sqrt(x * x + z * z);
        if (length < minLength) return undefined;
        return { x: x / length, z: z / length };
    }

    function normalizeVector(vector: Vector3, minLength = 0.0001): Vector3 | undefined {
        const length = Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z);
        if (length < minLength) return undefined;
        return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
    }

    function getInvisibleWallTriggerPosition(triggerId: number): Vector3 | undefined {
        try {
            return toVector3(mod.GetObjectPosition(mod.GetAreaTrigger(triggerId) as unknown as mod.Object));
        } catch {
            return undefined;
        }
    }

    function getInvisibleWallBackstepDirection(player: mod.Player, position: Vector3, triggerId: number): { x: number; z: number } | undefined {
        const velocity = getSoldierVector(player, mod.SoldierStateVector.GetLinearVelocity);
        const velocityDirection = velocity
            ? normalizeHorizontalVector(velocity.x, velocity.z, INVISIBLE_WALL_MIN_HORIZONTAL_SPEED)
            : undefined;
        if (velocityDirection) return velocityDirection;

        const facing = getSoldierVector(player, mod.SoldierStateVector.GetFacingDirection);
        const facingDirection = facing ? normalizeHorizontalVector(facing.x, facing.z) : undefined;
        if (facingDirection) return facingDirection;

        const triggerPosition = getInvisibleWallTriggerPosition(triggerId);
        if (!triggerPosition) return undefined;

        return normalizeHorizontalVector(triggerPosition.x - position.x, triggerPosition.z - position.z);
    }

    function setInvisibleWallInputRestriction(player: mod.Player, input: mod.RestrictedInputs, restricted: boolean): void {
        const playerId = mod.GetObjId(player);

        try {
            if (modExt.EnableInputRestriction) {
                modExt.EnableInputRestriction(player, input, restricted);
                return;
            }

            mod.EnableInputRestriction(player, input, restricted);
        } catch {
            logger.log(`Failed invisible-wall input update for P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function setInvisibleWallMovementLock(player: mod.Player, locked: boolean): void {
        const playerId = mod.GetObjId(player);

        try {
            mod.SetPlayerMovementSpeedMultiplier(player, locked ? 0 : 1);
        } catch {
            logger.log(`Failed invisible-wall speed update for P-${playerId}`, Logging.LogLevel.Warning);
        }

        for (const input of INVISIBLE_WALL_RESTRICTED_INPUTS) {
            setInvisibleWallInputRestriction(player, input, locked);
        }
    }

    function shouldEnforceInvisibleWallForPlayer(player: mod.Player): boolean {
        if (!state.roundLive || state.phase !== 'live') return false;
        if (!mod.IsPlayerValid(player)) return false;

        const playerId = mod.GetObjId(player);
        if (spectator.isDeadSpectator(playerId)) return false;
        return safeIsAlive(player);
    }

    function handlePlayerInvisibleWallBackstep(player: mod.Player, triggerId: number): void {
        if (!mod.IsPlayerValid(player)) return;

        const position = getSoldierVector(player, mod.SoldierStateVector.GetPosition);
        if (!position) return;

        const direction = getInvisibleWallBackstepDirection(player, position, triggerId);
        if (!direction) return;

        const destination = mod.CreateVector(
            position.x - direction.x * INVISIBLE_WALL_BACKSTEP_METERS,
            position.y,
            position.z - direction.z * INVISIBLE_WALL_BACKSTEP_METERS
        );

        try {
            mod.Teleport(player, destination, getPlayerFacingYaw(player));
        } catch {
            logger.log(`Failed invisible-wall backstep for P-${mod.GetObjId(player)}`, Logging.LogLevel.Warning);
        }
    }

    function activateInvisibleWallLock(player: mod.Player, source: InvisibleWallLockSource, triggerId: number): void {
        if (!shouldEnforceInvisibleWallForPlayer(player)) return;

        const playerId = mod.GetObjId(player);
        playersById.set(playerId, player);

        let sources = invisibleWallLockSourcesByPlayerId.get(playerId);
        const wasLocked = sources !== undefined && sources.size > 0;
        if (!sources) {
            sources = new Set<InvisibleWallLockSource>();
            invisibleWallLockSourcesByPlayerId.set(playerId, sources);
        }

        sources.add(source);
        setInvisibleWallMovementLock(player, true);
        handlePlayerInvisibleWallBackstep(player, triggerId);

        if (!wasLocked) {
            logger.log(`Invisible-wall lock applied P-${playerId} source=${source} trigger=${triggerId}`, Logging.LogLevel.Info);
        }
    }

    function releaseInvisibleWallLockSource(player: mod.Player, source: InvisibleWallLockSource): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        const sources = invisibleWallLockSourcesByPlayerId.get(playerId);
        if (!sources) return;

        sources.delete(source);
        if (sources.size > 0) {
            setInvisibleWallMovementLock(player, true);
            return;
        }

        invisibleWallLockSourcesByPlayerId.delete(playerId);
        setInvisibleWallMovementLock(player, false);
        logger.log(`Invisible-wall lock released P-${playerId} source=${source}`, Logging.LogLevel.Info);
    }

    function clearInvisibleWallLockForPlayer(playerId: number, reason: string, player = getLatestPlayerById(playerId)): void {
        if (!invisibleWallLockSourcesByPlayerId.has(playerId)) return;

        invisibleWallLockSourcesByPlayerId.delete(playerId);
        if (player && mod.IsPlayerValid(player)) {
            setInvisibleWallMovementLock(player, false);
        }
        logger.log(`Invisible-wall lock cleared P-${playerId} (${reason})`, Logging.LogLevel.Info);
    }

    function clearInvisibleWallLocks(reason: string): void {
        const playerIds = [...invisibleWallLockSourcesByPlayerId.keys()];
        for (const playerId of playerIds) {
            clearInvisibleWallLockForPlayer(playerId, reason);
        }
    }

    function reapplyInvisibleWallLockForPlayer(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        if (!invisibleWallLockSourcesByPlayerId.has(playerId)) return;

        if (!shouldEnforceInvisibleWallForPlayer(player)) {
            clearInvisibleWallLockForPlayer(playerId, 'not enforceable', player);
            return;
        }

        setInvisibleWallMovementLock(player, true);
    }

    function isRestrictedAreaTriggerId(triggerId: number): boolean {
        return triggerId === TEAM1_RESTRICTED_TRIGGER_ID || triggerId === TEAM2_RESTRICTED_TRIGGER_ID;
    }

    function getRestrictedTriggerIdForTeam(teamId: number, roundId = state.currentRoundId): number | undefined {
        if (teamId !== 1 && teamId !== 2) return undefined;

        if (isRoleSwapRound(roundId)) {
            return teamId === 1 ? TEAM1_RESTRICTED_TRIGGER_ID : TEAM2_RESTRICTED_TRIGGER_ID;
        }

        return teamId === 1 ? TEAM2_RESTRICTED_TRIGGER_ID : TEAM1_RESTRICTED_TRIGGER_ID;
    }

    function isRestrictedTriggerForPlayer(triggerId: number, player: mod.Player): boolean {
        if (!isRestrictedAreaTriggerId(triggerId)) return false;
        return getRestrictedTriggerIdForTeam(mod.GetObjId(mod.GetTeam(player))) === triggerId;
    }

    function markRestrictedTriggerActive(playerId: number, triggerId: number): void {
        if (!isRestrictedAreaTriggerId(triggerId)) return;

        let active = restrictedAreaActiveTriggersByPlayerId.get(playerId);
        if (!active) {
            active = new Set<number>();
            restrictedAreaActiveTriggersByPlayerId.set(playerId, active);
        }

        active.add(triggerId);
    }

    function clearRestrictedTriggerActive(playerId: number, triggerId: number): void {
        const active = restrictedAreaActiveTriggersByPlayerId.get(playerId);
        if (!active) return;

        active.delete(triggerId);
        if (active.size <= 0) {
            restrictedAreaActiveTriggersByPlayerId.delete(playerId);
        }
    }

    function hasAnyRestrictedSourceActive(playerId: number): boolean {
        return (restrictedAreaActiveTriggersByPlayerId.get(playerId)?.size ?? 0) > 0;
    }

    function canPlayerReceiveRestrictedAreaFeedback(playerId: number): boolean {
        if (!state.roundLive) return false;
        if (spectator.isDeadSpectator(playerId)) return false;

        const player = getLatestPlayerById(playerId);
        if (!player || !mod.IsPlayerValid(player)) return false;
        if (!hasAnyRestrictedSourceActive(playerId)) return false;
        if (!safeIsAlive(player)) return false;

        return safeGetPlayerTeamId(player) !== undefined;
    }

    function clearRestrictedCountdownIfNoSourcesRemain(playerId: number): void {
        if (canPlayerReceiveRestrictedAreaFeedback(playerId)) return;

        bumpRestrictedAreaToken(playerId);
        hideRestrictedAreaFeedbackForPlayer(playerId);
    }

    async function startRestrictedAreaCountdown(playerId: number, token: number): Promise<void> {
        await mod.Wait(RESTRICTED_AREA_UI_ACTIVATION_DELAY_SECONDS);

        if (restrictedAreaCountdownTokenByPlayerId.get(playerId) !== token) return;
        if (!canPlayerReceiveRestrictedAreaFeedback(playerId)) {
            hideRestrictedAreaFeedbackForPlayer(playerId);
            return;
        }

        state.restrictedAreaByPlayerId[playerId] = true;

        let secondsLeft = RESTRICTED_AREA_SECONDS;
        while (secondsLeft > 0) {
            if (restrictedAreaCountdownTokenByPlayerId.get(playerId) !== token) return;
            if (!canPlayerReceiveRestrictedAreaFeedback(playerId)) {
                hideRestrictedAreaFeedbackForPlayer(playerId);
                return;
            }

            state.restrictedAreaSecondsByPlayerId[playerId] = secondsLeft;
            state.uiRevision += 1;
            await mod.Wait(1);
            secondsLeft -= 1;
        }

        if (restrictedAreaCountdownTokenByPlayerId.get(playerId) !== token) return;
        if (!canPlayerReceiveRestrictedAreaFeedback(playerId)) {
            hideRestrictedAreaFeedbackForPlayer(playerId);
            return;
        }

        hideRestrictedAreaFeedbackForPlayer(playerId);

        const player = getLatestPlayerById(playerId);
        if (!player || !mod.IsPlayerValid(player)) return;
        if (!safeIsAlive(player)) return;

        try {
            mod.DealDamage(player, 9999);
            logger.log(`Restricted area breach P-${playerId}; lethal damage applied`, Logging.LogLevel.Warning);
        } catch {
            logger.log(`Failed restricted-area lethal damage for P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function startRestrictedCountdownIfNeeded(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        if (restrictedAreaCountdownActiveByPlayerId.has(playerId)) return;
        if (!canPlayerReceiveRestrictedAreaFeedback(playerId)) return;

        const token = bumpRestrictedAreaToken(playerId);
        restrictedAreaCountdownActiveByPlayerId.add(playerId);
        void startRestrictedAreaCountdown(playerId, token);
    }

    function getTeamIdForUnit(unit: UnitName | undefined): number {
        return unit === 'Bravo' ? 2 : 1;
    }

    function getSpectatorAnchorIdForTeam(teamId: number): number {
        return teamId === 1 ? TEAM1_SPECTATOR_ANCHOR_ID : TEAM2_SPECTATOR_ANCHOR_ID;
    }

    function resolveSpectatorAnchorPosition(teamId: number): mod.Vector | undefined {
        const anchorId = getSpectatorAnchorIdForTeam(teamId);

        try {
            const position = mod.GetObjectPosition(mod.GetSpatialObject(anchorId));
            spectatorAnchorPositionByTeamId.set(teamId, position);
            return position;
        } catch {
            logger.log(`Failed to resolve spectator anchor SpatialObject ${anchorId} for T-${teamId}`, Logging.LogLevel.Warning);
            return undefined;
        }
    }

    function refreshSpectatorAnchorPositions(): void {
        resolveSpectatorAnchorPosition(1);
        resolveSpectatorAnchorPosition(2);
    }

    function getSpectatorAnchorPositionForTeam(teamId: number): mod.Vector | undefined {
        const anchorId = getSpectatorAnchorIdForTeam(teamId);
        const cached = spectatorAnchorPositionByTeamId.get(teamId);
        if (cached) return cached;

        const resolved = resolveSpectatorAnchorPosition(teamId);
        if (resolved) return resolved;

        logger.log(`No spectator anchor available for T-${teamId}; SpatialObject ${anchorId} is required`, Logging.LogLevel.Warning);
        return undefined;
    }

    function getUnitForTeamId(teamId: number): UnitName {
        return teamId === 1 ? 'Alpha' : 'Bravo';
    }

    function resetTeamSpectatorState(): void {
        state.spectatorControllerIdByUnit = { Alpha: undefined, Bravo: undefined };
        state.spectateTargetIdByUnit = { Alpha: undefined, Bravo: undefined };
        state.spectateTargetByPlayerId = {};
        state.spectatorTargetIdsByUnit = createEmptyUnitPlayerIds();
        resetSpectatorFollowState();
    }

    function isRoleSwapRound(roundId: number): boolean {
        return roundId >= SIDE_SWAP_ROUND;
    }

    function getLiveHqIdsForTeam(teamId: number, roundId = state.currentRoundId): number[] {
        if (teamId === 1) {
            return isRoleSwapRound(roundId) ? TEAM1_SWAP_LIVE_HQ_IDS : TEAM1_LIVE_HQ_IDS;
        }

        return isRoleSwapRound(roundId) ? TEAM2_SWAP_LIVE_HQ_IDS : TEAM2_LIVE_HQ_IDS;
    }

    function getActiveLiveHqIdsForRound(roundId = state.currentRoundId): number[] {
        return [...getLiveHqIdsForTeam(1, roundId), ...getLiveHqIdsForTeam(2, roundId)];
    }

    function setDefaultSpawnObjectForPlayer(player: mod.Player, spawnObject: mod.Object, context: string, spawnKey?: string): boolean {
        const playerId = mod.GetObjId(player);
        if (spawnKey && defaultSpawnKeyByPlayerId.get(playerId) === spawnKey) return true;

        try {
            if (!modExt.SetDefaultSpawnPointForPlayer) return false;
            modExt.SetDefaultSpawnPointForPlayer(player, spawnObject);
            if (spawnKey) defaultSpawnKeyByPlayerId.set(playerId, spawnKey);
            return true;
        } catch {
            logger.log(`Failed to set default spawn for P-${playerId} ${context}`, Logging.LogLevel.Warning);
            return false;
        }
    }

    function setDefaultSpawnForPlayer(player: mod.Player, hqId: number): boolean {
        try {
            const hq = mod.GetHQ(hqId) as unknown as mod.Object;
            return setDefaultSpawnObjectForPlayer(player, hq, `HQ ${hqId}`, `hq:${hqId}`);
        } catch {
            logger.log(`Failed to set default spawn for P-${mod.GetObjId(player)} HQ ${hqId}`, Logging.LogLevel.Warning);
            return false;
        }
    }

    function getLiveSpawnSideForPlayer(player: mod.Player): {
        role: 'attacker' | 'defender';
        hqId: number;
        playerSpawnerId: number;
    } {
        const playerTeamId = mod.GetObjId(mod.GetTeam(player));
        const playerUnit = getUnitForTeamId(playerTeamId);
        const isAttacker = playerUnit === state.attackingUnitName;
        const hqIds = getLiveHqIdsForTeam(playerTeamId);
        const hqId = hqIds[0];

        return isAttacker
            ? { role: 'attacker', hqId, playerSpawnerId: TEAM1_LIVE_PLAYERSPAWNER_IDS[0] }
            : { role: 'defender', hqId, playerSpawnerId: TEAM2_LIVE_PLAYERSPAWNER_IDS[0] };
    }

    function setDefaultLiveSpawnForPlayer(player: mod.Player): void {
        const side = getLiveSpawnSideForPlayer(player);
        let routed = false;

        try {
            const spawner = mod.GetSpawner(side.playerSpawnerId) as unknown as mod.Object;
            routed = setDefaultSpawnObjectForPlayer(
                player,
                spawner,
                `${side.role} PlayerSpawner ${side.playerSpawnerId}`,
                `spawner:${side.playerSpawnerId}:round:${state.currentRoundId}`
            );
        } catch {
            logger.log(
                `Failed to resolve ${side.role} PlayerSpawner ${side.playerSpawnerId}; falling back to HQ ${side.hqId}`,
                Logging.LogLevel.Warning
            );
        }

        if (!routed) {
            setDefaultSpawnForPlayer(player, side.hqId);
        }
    }

    function setPlayerDeployEnabled(player: mod.Player, enabled: boolean): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        if (deployEnabledByPlayerId.get(playerId) === enabled) return;

        try {
            mod.EnablePlayerDeploy(player, enabled);
            deployEnabledByPlayerId.set(playerId, enabled);
        } catch {
            logger.log(`Failed deploy enable toggle for P-${playerId} enabled=${enabled}`, Logging.LogLevel.Warning);
        }
    }

    function setDeployEnabledForAll(enabled: boolean): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            const playerId = mod.GetObjId(player);
            const deployEnabled = state.roundLive && state.deadSpectatorsByPlayerId[playerId] ? true : enabled;
            setPlayerDeployEnabled(player, deployEnabled);
        }
    }

    function getReadyupHqIdForTeam(teamId: number): number {
        return teamId === 1 ? READYUP_T1_HQ_ID : READYUP_T2_HQ_ID;
    }

    function routePlayerToReadyup(player: mod.Player): void {
        setDefaultSpawnForPlayer(player, getReadyupHqIdForTeam(mod.GetObjId(mod.GetTeam(player))));
    }

    function routeAllPlayersToReadyup(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;
            routePlayerToReadyup(player);
        }
    }

    function clearPrematchInputRestrictions(player: mod.Player): void {
        const playerId = mod.GetObjId(player);

        try {
            mod.EnableAllInputRestrictions(player, false);
        } catch {
            logger.log(`Failed prematch all-input clear for P-${playerId}`, Logging.LogLevel.Warning);
        }

        for (const input of PREMATCH_CLEAR_RESTRICTED_INPUTS) {
            try {
                if (modExt.EnableInputRestriction) {
                    modExt.EnableInputRestriction(player, input, false);
                    continue;
                }

                mod.EnableInputRestriction(player, input, false);
            } catch {
                logger.log(`Failed prematch ready input clear for P-${playerId}`, Logging.LogLevel.Warning);
            }
        }
    }

    function setupPrematchPlayer(player: mod.Player): void {
        if (state.phase !== 'prematch' || activeSpawnPhase !== 'prematch') return;
        if (!mod.IsPlayerValid(player)) return;
        if (!isHumanPlayer(player)) return;

        const playerId = mod.GetObjId(player);
        playersById.set(playerId, player);
        routePlayerToReadyup(player);
        clearPrematchInputRestrictions(player);

        try {
            mod.SetCameraTypeForPlayer(player, mod.Cameras.FirstPerson);
        } catch { /* ignore runtime API failures */ }

        try {
            mod.SetRedeployTime(player, 0);
        } catch {
            logger.log(`Failed prematch redeploy time setup for P-${playerId}`, Logging.LogLevel.Warning);
        }

        setPlayerDeployEnabled(player, true);

        applyPrematchReadyAreaProtectionForPlayer(player);
    }

    function setupAllPrematchPlayers(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            setupPrematchPlayer(mod.ValueInArray(players, i));
        }
    }

    function routeAllPlayersToRoleSpawns(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            setDefaultLiveSpawnForPlayer(player);
        }
    }

    function routePlayerForCurrentPhase(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;

        if (activeSpawnPhase === 'deploy' || activeSpawnPhase === 'live') {
            setDefaultLiveSpawnForPlayer(player);
            const playerId = mod.GetObjId(player);
            setPlayerDeployEnabled(player, activeSpawnPhase === 'deploy' || state.deadSpectatorsByPlayerId[playerId] === true);
            return;
        }

        if (activeSpawnPhase === 'prematch') {
            routePlayerToReadyup(player);
            setPlayerDeployEnabled(player, true);
            setupPrematchPlayer(player);
            return;
        }

        setPlayerDeployEnabled(player, false);
    }

    function safeSetWorldIconTextById(iconId: number, message: mod.Message): void {
        try {
            mod.SetWorldIconText(mod.GetWorldIcon(iconId), message);
        } catch {
            logger.log(`Prematch WorldIcon ${iconId} text unavailable`, Logging.LogLevel.Warning);
        }
    }

    function safeEnableWorldIconById(iconId: number, imageEnabled: boolean, textEnabled: boolean): void {
        const nextState = `${imageEnabled ? 1 : 0}:${textEnabled ? 1 : 0}`;
        if (prematchWorldIconStateById.get(iconId) === nextState) return;

        try {
            const icon = mod.GetWorldIcon(iconId);
            mod.EnableWorldIconImage(icon, imageEnabled);
            mod.EnableWorldIconText(icon, textEnabled);
            prematchWorldIconStateById.set(iconId, nextState);
        } catch {
            logger.log(`Prematch WorldIcon ${iconId} enable unavailable`, Logging.LogLevel.Warning);
        }
    }

    function safeEnableInteractPointById(interactId: number, enabled: boolean): void {
        if (interactPointEnabledById.get(interactId) === enabled) return;

        try {
            mod.EnableInteractPoint(mod.GetInteractPoint(interactId), enabled);
            interactPointEnabledById.set(interactId, enabled);
        } catch {
            logger.log(`Prematch InteractPoint ${interactId} enable unavailable`, Logging.LogLevel.Warning);
        }
    }

    function safeEnableAreaTriggerById(triggerId: number, enabled: boolean, label: string, force = false): void {
        if (!force && areaTriggerEnabledById.get(triggerId) === enabled) return;

        try {
            mod.EnableAreaTrigger(mod.GetAreaTrigger(triggerId), enabled);
            areaTriggerEnabledById.set(triggerId, enabled);
        } catch {
            logger.log(`${label} AreaTrigger ${triggerId} enable unavailable`, Logging.LogLevel.Warning);
        }
    }    function enableInvisibleWallAreaTriggers(force = false): void {
        for (const triggerId of PLAYER_INVISIBLE_WALL_TRIGGER_IDS) {
            safeEnableAreaTriggerById(triggerId, true, 'Invisible-wall', force);
        }
    }

    function safeEnableHqById(hqId: number, enabled: boolean, context: string): void {
        if (hqEnabledById.get(hqId) === enabled) return;

        try {
            mod.EnableHQ(mod.GetHQ(hqId), enabled);
            hqEnabledById.set(hqId, enabled);
        } catch {
            logger.log(`Failed HQ enable toggle for ${context} HQ ${hqId} enabled=${enabled}`, Logging.LogLevel.Warning);
        }
    }

    function applyPrematchWorldState(enabled: boolean): void {
        safeSetWorldIconTextById(WORLDICON_T1_SWITCH, mod.Message(mod.stringkeys.SwitchTeam));
        safeSetWorldIconTextById(WORLDICON_T1_READY, mod.Message(mod.stringkeys.Ready));
        safeSetWorldIconTextById(WORLDICON_T2_SWITCH, mod.Message(mod.stringkeys.SwitchTeam));
        safeSetWorldIconTextById(WORLDICON_T2_READY, mod.Message(mod.stringkeys.Ready));

        for (const iconId of PREMATCH_WORLDICON_IDS) {
            safeEnableWorldIconById(iconId, enabled, enabled);
        }

        for (const interactId of PREMATCH_INTERACT_IDS) {
            safeEnableInteractPointById(interactId, enabled);
        }
    }

    function applySpawnState(phase: SpawnPhase): void {
        activeSpawnPhase = phase;

        const readyupEnabled = phase === 'prematch';
        const liveEnabled = phase === 'deploy' || phase === 'live';
        const deployEnabled = phase === 'prematch' || phase === 'deploy';
        const activeLiveHqIds = liveEnabled ? getActiveLiveHqIdsForRound(state.currentRoundId) : [];
        const disabledLiveHqIds = LIVE_HQ_IDS.filter((hqId) => !activeLiveHqIds.includes(hqId));

        if (phase === 'prematch') {
            try {
                mod.SetSpawnMode(mod.SpawnModes.Deploy);
            } catch {
                logger.log('Failed to set prematch spawn mode to deploy', Logging.LogLevel.Warning);
            }
        }

        for (const hqId of READYUP_HQ_IDS) {
            safeEnableHqById(hqId, readyupEnabled, 'ready-up');
        }

        for (const hqId of LIVE_HQ_IDS) {
            const hqEnabled = liveEnabled && activeLiveHqIds.includes(hqId);
            safeEnableHqById(hqId, hqEnabled, 'live');
        }

        if (phase === 'prematch') {
            routeAllPlayersToReadyup();
        } else if (phase === 'deploy' || phase === 'live') {
            routeAllPlayersToRoleSpawns();
        }

        setDeployEnabledForAll(deployEnabled);
        enableInvisibleWallAreaTriggers();
        applyPrematchWorldState(phase === 'prematch');
        state.uiRevision += 1;

        if (phase === 'prematch') {
            setupAllPrematchPlayers();
        }

        logger.log(
            `Spawn phase=${phase} readyup=[${READYUP_HQ_IDS.join(',')}] enabled=${readyupEnabled} activeLiveHQ=[${activeLiveHqIds.join(',')}] disabledLiveHQ=[${disabledLiveHqIds.join(',')}] deploy=${deployEnabled} round=${state.currentRoundId}`,
            Logging.LogLevel.Info
        );
    }

    function setClock(seconds: number): boolean {
        const next = Math.max(0, seconds);
        if (state.clock === next) return false;
        state.clock = next;
        return true;
    }

    function ensureUiForAllHumansWithRetries(): void {
        PlayerUI.ensureForAllHumans();
        state.uiRevision += 1;

        for (const delayMs of [250, 1_000]) {
            Timers.setTimeout(() => {
                PlayerUI.ensureForAllHumans();
                state.uiRevision += 1;
            }, delayMs);
        }
    }

    function hideRoundTransitionHudForLiveWithRetries(): void {
        PlayerUI.hideRoundTransitionForAll();

        for (const delayMs of [250, 750, 1_250]) {
            Timers.setTimeout(() => {
                if (!state.roundLive) return;
                PlayerUI.hideRoundTransitionForAll();
            }, delayMs);
        }
    }

    function handleDeploySecond(seconds: number): void {
        if (!isDeployPhaseActive()) return;
        setClock(seconds);
        if (seconds <= 0 || seconds > DEPLOY_COUNTDOWN_SFX_SECONDS) return;
        if (lastDeployCountdownSfxRoundId === state.currentRoundId && lastDeployCountdownSfxSecond === seconds) return;

        lastDeployCountdownSfxRoundId = state.currentRoundId;
        lastDeployCountdownSfxSecond = seconds;
        playSfx('countdownTick', seconds === 1 ? 1 : 0.7);
    }

    function handleLiveSecond(seconds: number): void {
        if (!state.roundLive || state.phase !== 'live') return;
        setClock(seconds);
        state.bombFuseTimeLeft = objectives.isArmed() ? seconds : 0;
        playLastPhaseMusicIfNeeded(seconds);
    }

    function getPhaseRemainingSeconds(totalSeconds: number, now = Date.now()): number {
        const elapsedSeconds = Math.floor(Math.max(0, now - state.phaseStartedAtMs) / 1_000);
        return Math.max(0, totalSeconds - elapsedSeconds);
    }

    function getPhaseDurationSeconds(phase: Phase): number | undefined {
        if (phase === 'redeploy') return REDEPLOY_COUNTDOWN_SECONDS;
        if (phase === 'deploy') return DEPLOY_PHASE_SECONDS;
        if (phase === 'live') return objectives.isArmed() ? BOMB_FUSE_SECONDS : LIVE_ROUND_SECONDS;
        if (phase === 'round-end') return ROUND_RESULT_SECONDS;
        return undefined;
    }

    function getPhaseRoundId(phase: Phase): number | undefined {
        if (phase === 'redeploy') return state.redeployTargetRoundId;
        if (phase === 'deploy' || phase === 'live' || phase === 'round-end') return state.currentRoundId;
        return undefined;
    }

    function getElapsedSecondsFromPhaseStart(totalSeconds: number): number {
        const elapsedMs = Math.max(0, Date.now() - state.phaseStartedAtMs);
        return Math.min(totalSeconds, Math.floor(elapsedMs / 1_000));
    }

    function clearPhaseDeadline(reason: string): void {
        phaseDeadlineState = undefined;
        phaseSupervisorTransitioning = false;
        logPerf(`phase supervisor deadline cleared: ${reason}`);
    }

    function applyPhaseSupervisorSecond(phase: Phase, remaining: number): void {
        const changed = setClock(remaining);
        const previousRedeploySeconds = state.redeploySecondsLeft;
        handlePhaseTimerSecondChanged(phase, remaining);

        if (!changed && previousRedeploySeconds === state.redeploySecondsLeft) return;
        state.uiTick += 1;
        state.uiRevision += 1;
    }

    function startPhaseDeadline(phase: Phase, durationSeconds: number, reason: string, options: PhaseDeadlineOptions = {}): void {
        const nowSec = getMatchTimeElapsedSeconds();
        const remainingSeconds = Math.max(0, options.remainingSeconds ?? durationSeconds);
        const token = phaseDeadlineToken + 1;
        const displayRemaining = Math.max(0, Math.ceil(remainingSeconds));

        phaseDeadlineToken = token;
        phaseDeadlineState = {
            token,
            phase,
            roundId: options.roundId,
            durationSeconds,
            deadlineAtSec: nowSec + remainingSeconds,
            lastRemaining: displayRemaining,
            reason,
            nextRoundId: options.nextRoundId,
            matchWinner: options.matchWinner,
            winCondition: options.winCondition,
        };

        applyPhaseSupervisorSecond(phase, displayRemaining);
        logPerf(`phase supervisor deadline started: ${phase} ${reason}`);
    }

    function phaseDeadlineMatchesState(deadline: PhaseDeadlineState): boolean {
        if (state.phase !== deadline.phase) return false;
        if (state.gameEnded && deadline.phase !== 'game-end') return false;

        const expectedRoundId = getPhaseRoundId(deadline.phase);
        if (expectedRoundId !== deadline.roundId) return false;

        if (deadline.phase === 'deploy' || deadline.phase === 'live') {
            return activeRoundId === deadline.roundId;
        }

        if (deadline.phase === 'redeploy') {
            return state.redeploying && state.redeployTargetRoundId === deadline.roundId;
        }

        return true;
    }

    function getRoundEndMatchWinnerForSupervisor(nextRoundId: number | undefined): UnitName | undefined {
        const targetWinner = getMatchWinnerUnit();
        if (nextRoundId !== undefined && nextRoundId > MAX_ROUNDS) return targetWinner;
        return undefined;
    }

    function repairMissingPhaseDeadlineIfNeeded(reason: string): void {
        const phase = state.phase;
        const duration = getPhaseDurationSeconds(phase);
        if (duration === undefined) {
            phaseDeadlineState = undefined;
            return;
        }

        if (phase === 'deploy' && forceDeployPendingRoundId === state.currentRoundId) return;

        const expectedRoundId = getPhaseRoundId(phase);
        if (phaseDeadlineState && phaseDeadlineMatchesState(phaseDeadlineState)) return;

        const elapsedSeconds = getElapsedSecondsFromPhaseStart(duration);
        const remainingSeconds = Math.max(0, duration - elapsedSeconds);
        const nextRoundId = phase === 'round-end' ? state.redeployTargetRoundId ?? state.currentRoundId + 1 : undefined;
        const matchWinner = phase === 'round-end' ? getRoundEndMatchWinnerForSupervisor(nextRoundId) : undefined;

        logger.log(`Phase supervisor repaired missing deadline phase=${phase} round=${expectedRoundId ?? 'none'} (${reason})`, Logging.LogLevel.Warning);
        startPhaseDeadline(phase, duration, `repair: ${reason}`, {
            roundId: expectedRoundId,
            remainingSeconds,
            nextRoundId,
            matchWinner,
            winCondition: state.winCondition,
        });
    }

    function expirePhaseDeadline(deadline: PhaseDeadlineState): void {
        if (phaseSupervisorTransitioning) return;
        if (phaseDeadlineState?.token !== deadline.token) return;

        phaseSupervisorTransitioning = true;
        phaseDeadlineState = undefined;

        try {
            if (deadline.phase === 'redeploy') {
                const targetRoundId = deadline.roundId;
                if (targetRoundId === undefined || !state.redeploying || state.redeployTargetRoundId !== targetRoundId) return;
                transitionToDeploy(targetRoundId, `redeploy supervisor expired: ${deadline.reason}`);
                return;
            }

            if (deadline.phase === 'deploy') {
                if (!isDeployPhaseActive() || activeRoundId !== deadline.roundId) return;
                forceDeployAndBeginLive(`deploy supervisor expired: ${deadline.reason}`);
                return;
            }

            if (deadline.phase === 'live') {
                if (!state.roundLive || state.phase !== 'live' || activeRoundId !== deadline.roundId) return;
                transitionToRoundEnd(
                    objectives.isArmed() ? WinCondition.McomDestroyed : WinCondition.TimeExpired,
                    `live supervisor expired round=${deadline.roundId}`
                );
                return;
            }

            if (deadline.phase === 'round-end') {
                if (state.phase !== 'round-end' || state.currentRoundId !== deadline.roundId || state.gameEnded) return;

                const nextRoundId = deadline.nextRoundId ?? state.currentRoundId + 1;
                const matchWinner = deadline.matchWinner ?? getRoundEndMatchWinnerForSupervisor(nextRoundId);
                if (matchWinner) {
                    transitionToGameEnd(`round result supervisor complete: ${deadline.winCondition ?? 'unknown'}`, matchWinner);
                    return;
                }

                transitionToRedeploy(nextRoundId, `round result supervisor complete: ${deadline.winCondition ?? 'unknown'}`);
            }
        } finally {
            phaseSupervisorTransitioning = false;
        }
    }

    function tickPhaseDeadline(nowSec: number): void {
        const deadline = phaseDeadlineState;
        if (!deadline) return;

        if (!phaseDeadlineMatchesState(deadline)) {
            clearPhaseDeadline(`state mismatch phase=${state.phase}`);
            return;
        }

        const remaining = Math.max(0, Math.ceil(deadline.deadlineAtSec - nowSec));
        if (remaining !== deadline.lastRemaining) {
            deadline.lastRemaining = remaining;
            applyPhaseSupervisorSecond(deadline.phase, remaining);
        }

        if (remaining > 0) return;
        logger.log(`Phase supervisor expired phase=${deadline.phase} round=${deadline.roundId ?? 'none'} (${deadline.reason})`, Logging.LogLevel.Info);
        expirePhaseDeadline(deadline);
    }

    function logPerf(reason: string): void {
        if (!DEBUG_PERF) return;

        const now = Date.now();
        if (now - lastPerfLogAtMs < PERF_LOG_INTERVAL_MS) return;

        lastPerfLogAtMs = now;
        const activeTimers =
            (phaseTimerInterval !== undefined ? 1 : 0) +
            (phaseTimerDeadlineTimeout !== undefined ? 1 : 0) +
            (reconcileQueued ? 1 : 0) +
            (liveStartFinalizeTimeout !== undefined ? 1 : 0) +
            (forceDeployFinalizeTimeout !== undefined ? 1 : 0);
        logger.log(
            `perf timers=${activeTimers} queuedWork=${transitionWorkQueue.length} drained=${lastServerWorkDrainedHeavy}h/${lastServerWorkDrainedNormal}n deadSpectators=${spectator.getDeadCount()} skippedEngineCalls=${skippedDuplicateEngineCalls} phase=${state.phase} round=${state.currentRoundId} (${reason})`,
            Logging.LogLevel.Info
        );
    }

    function stopPhaseTimer(reason: string): void {
        if (phaseTimerInterval !== undefined) {
            Timers.clearInterval(phaseTimerInterval);
        }
        Timers.clearTimeout(phaseTimerDeadlineTimeout);

        phaseTimerInterval = undefined;
        phaseTimerDeadlineTimeout = undefined;
        phaseTimerRoundId = undefined;
        phaseTimerPhase = undefined;
        phaseTimerDurationSeconds = 0;
        phaseTimerOnExpired = undefined;
        phaseTimerExpired = false;
        phaseTimerLastRemaining = undefined;
        logPerf(`phase timer stopped: ${reason}`);
    }

    function schedulePhaseTimerDeadline(roundId: number | undefined, phase: Phase, remainingSeconds: number, reason: string): void {
        Timers.clearTimeout(phaseTimerDeadlineTimeout);

        const delayMs = Math.max(0, remainingSeconds * 1_000 + PHASE_TIMER_DEADLINE_BUFFER_MS);
        phaseTimerDeadlineTimeout = Timers.setTimeout(() => {
            phaseTimerDeadlineTimeout = undefined;

            if (phaseTimerPhase !== phase || phaseTimerRoundId !== roundId || phaseTimerExpired) return;
            if (state.phase !== phase) return;

            const remaining = getPhaseRemainingSeconds(phaseTimerDurationSeconds);
            if (remaining > 0) {
                schedulePhaseTimerDeadline(roundId, phase, remaining, `deadline rescheduled: ${reason}`);
                return;
            }

            logger.log(`Phase timer deadline forced expiry phase=${phase} round=${roundId ?? 'none'} (${reason})`, Logging.LogLevel.Warning);
            tickPhaseTimer();
        }, delayMs);
    }

    function handlePhaseTimerSecondChanged(phase: Phase, remaining: number): void {
        if (phase === 'deploy') {
            handleDeploySecond(remaining);
        } else if (phase === 'live') {
            handleLiveSecond(remaining);
        }

        if (phase === 'redeploy' || phase === 'round-end' || state.redeploying) {
            state.redeploySecondsLeft = remaining;
        }
    }

    function tickPhaseTimer(): void {
        if (phaseTimerInterval === undefined || phaseTimerPhase === undefined) return;
        if (state.phase !== phaseTimerPhase) {
            stopPhaseTimer(`phase changed to ${state.phase}`);
            return;
        }

        if (
            (phaseTimerPhase === 'deploy' || phaseTimerPhase === 'live') &&
            (phaseTimerRoundId !== state.currentRoundId || activeRoundId !== state.currentRoundId)
        ) {
            stopPhaseTimer('round token mismatch');
            return;
        }

        const remaining = getPhaseRemainingSeconds(phaseTimerDurationSeconds);
        if (phaseTimerLastRemaining !== remaining) {
            phaseTimerLastRemaining = remaining;
            setClock(remaining);
            handlePhaseTimerSecondChanged(phaseTimerPhase, remaining);
            state.uiTick += 1;
            state.uiRevision += 1;
        }

        if (remaining > 0 || phaseTimerExpired) return;

        phaseTimerExpired = true;
        const onExpired = phaseTimerOnExpired;
        const expiredPhase = phaseTimerPhase;
        stopPhaseTimer(`${expiredPhase} expired`);
        onExpired?.();
    }

    function startPhaseTimer(
        roundId: number | undefined,
        phase: Phase,
        durationSeconds: number,
        onExpired: () => void,
        reason: string
    ): void {
        if (phaseTimerInterval !== undefined && phaseTimerRoundId === roundId && phaseTimerPhase === phase) {
            if (phaseTimerDeadlineTimeout === undefined) {
                schedulePhaseTimerDeadline(roundId, phase, getPhaseRemainingSeconds(phaseTimerDurationSeconds), `deadline restore: ${reason}`);
            }
            return;
        }

        stopPhaseTimer(`restart for ${phase}: ${reason}`);
        phaseTimerRoundId = roundId;
        phaseTimerPhase = phase;
        phaseTimerDurationSeconds = Math.max(0, durationSeconds);
        phaseTimerOnExpired = onExpired;
        phaseTimerExpired = false;
        phaseTimerLastRemaining = phaseTimerDurationSeconds;
        setClock(phaseTimerDurationSeconds);
        handlePhaseTimerSecondChanged(phase, phaseTimerDurationSeconds);
        state.uiTick += 1;
        state.uiRevision += 1;
        phaseTimerInterval = Timers.setInterval(() => tickPhaseTimer(), 1_000);
        schedulePhaseTimerDeadline(roundId, phase, phaseTimerDurationSeconds, reason);
        logPerf(`phase timer started: ${phase} ${reason}`);
    }

    function createLiveTimerExpiredHandler(roundId: number): () => void {
        return () => {
            if (activeRoundId !== roundId || !state.roundLive || state.phase !== 'live') return;
            logger.log(`Round ${roundId} timed out by phase timer`, Logging.LogLevel.Info);
            transitionToRoundEnd(
                objectives.isArmed() ? WinCondition.McomDestroyed : WinCondition.TimeExpired,
                `live timer expired round=${roundId}`
            );
        };
    }

    function createDeployTimerExpiredHandler(roundId: number): () => void {
        return () => {
            if (activeRoundId !== roundId || !isDeployPhaseActive()) return;
            forceDeployAndBeginLive(`deploy phase timer expired round=${roundId}`);
        };
    }

    function startDeployPhaseTimerFromElapsed(roundId: number, reason: string): void {
        if (phaseTimerInterval !== undefined && phaseTimerRoundId === roundId && phaseTimerPhase === 'deploy') return;

        stopPhaseTimer(`restore deploy timer: ${reason}`);
        phaseTimerRoundId = roundId;
        phaseTimerPhase = 'deploy';
        phaseTimerDurationSeconds = DEPLOY_PHASE_SECONDS;
        phaseTimerOnExpired = createDeployTimerExpiredHandler(roundId);
        phaseTimerExpired = false;

        const remaining = getPhaseRemainingSeconds(DEPLOY_PHASE_SECONDS);
        phaseTimerLastRemaining = remaining;
        setClock(remaining);
        handlePhaseTimerSecondChanged('deploy', remaining);
        state.uiTick += 1;
        state.uiRevision += 1;
        phaseTimerInterval = Timers.setInterval(() => tickPhaseTimer(), 1_000);
        schedulePhaseTimerDeadline(roundId, 'deploy', remaining, reason);
        logPerf(`deploy phase timer restored: ${reason}`);

        if (remaining <= 0) tickPhaseTimer();
    }

    function ensureDeployPhaseTimer(reason: string): void {
        if (!isDeployPhaseActive()) return;
        if (state.gameEnded || currentRound?.hasEnded) return;
        if (activeRoundId !== state.currentRoundId) return;
        if (phaseTimerInterval !== undefined && phaseTimerRoundId === state.currentRoundId && phaseTimerPhase === 'deploy') return;

        logger.log(`Deploy phase timer missing; restoring from elapsed time (${reason})`, Logging.LogLevel.Warning);
        startDeployPhaseTimerFromElapsed(state.currentRoundId, reason);
    }

    function startLivePhaseTimerFromElapsed(roundId: number, reason: string): void {
        if (phaseTimerInterval !== undefined && phaseTimerRoundId === roundId && phaseTimerPhase === 'live') return;

        stopPhaseTimer(`restore live timer: ${reason}`);
        phaseTimerRoundId = roundId;
        phaseTimerPhase = 'live';
        phaseTimerDurationSeconds = LIVE_ROUND_SECONDS;
        phaseTimerOnExpired = createLiveTimerExpiredHandler(roundId);
        phaseTimerExpired = false;

        const remaining = getPhaseRemainingSeconds(LIVE_ROUND_SECONDS);
        phaseTimerLastRemaining = remaining;
        setClock(remaining);
        handlePhaseTimerSecondChanged('live', remaining);
        state.uiTick += 1;
        state.uiRevision += 1;
        phaseTimerInterval = Timers.setInterval(() => tickPhaseTimer(), 1_000);
        schedulePhaseTimerDeadline(roundId, 'live', remaining, reason);
        logPerf(`live phase timer restored: ${reason}`);

        if (remaining <= 0) tickPhaseTimer();
    }

    function ensureLivePhaseTimer(reason: string): void {
        if (!state.roundLive || state.phase !== 'live') return;
        if (state.gameEnded || currentRound?.hasEnded) return;
        if (activeRoundId !== state.currentRoundId) return;
        if (phaseTimerInterval !== undefined && phaseTimerRoundId === state.currentRoundId && phaseTimerPhase === 'live') return;

        logger.log(`Live phase timer missing; restoring from elapsed time (${reason})`, Logging.LogLevel.Warning);
        startLivePhaseTimerFromElapsed(state.currentRoundId, reason);
    }

    function isLiveStartSettling(): boolean {
        const nowSec = getMatchTimeElapsedSeconds();
        return (
            state.roundLive &&
            state.phase === 'live' &&
            liveStartSettlingRoundId === state.currentRoundId &&
            (Date.now() < liveStartSettleUntilMs || nowSec < liveStartSettleUntilSec)
        );
    }

    function isLiveStartValidationSuppressed(): boolean {
        return liveStartInProgress || isLiveStartSettling();
    }

    function finishLiveStartSettle(roundId: number, reason: string): void {
        if (liveStartSettlingRoundId !== roundId) return;

        Timers.clearTimeout(liveStartFinalizeTimeout);
        liveStartFinalizeTimeout = undefined;
        liveStartSettlingRoundId = undefined;
        liveStartSettleUntilMs = 0;
        liveStartSettleUntilSec = 0;

        if (activeRoundId !== roundId || !state.roundLive || state.phase !== 'live') return;
        if (state.gameEnded || currentRound?.hasEnded) return;

        ensureLivePhaseTimer(`live start settle finalized: ${reason}`);
        requestPhaseReconcile(`live start settled: ${reason}`);
    }

    function beginLiveStartSettle(roundId: number, reason: string): void {
        Timers.clearTimeout(liveStartFinalizeTimeout);
        liveStartSettlingRoundId = roundId;
        liveStartSettleUntilMs = Date.now() + LIVE_START_SETTLE_MS;
        liveStartSettleUntilSec = getMatchTimeElapsedSeconds() + LIVE_START_SETTLE_MS / 1_000;
        liveStartFinalizeTimeout = Timers.setTimeout(() => {
            finishLiveStartSettle(roundId, reason);
        }, LIVE_START_SETTLE_MS);
    }

    function clearAllRuntimeTimers(reason: string): void {
        stopPhaseTimer(reason);
        clearPhaseDeadline(reason);
        clearTransitionWorkQueue(reason);

        reconcileQueued = false;
        queuedReconcileReason = '';
        Timers.clearTimeout(forceDeployFinalizeTimeout);
        forceDeployFinalizeTimeout = undefined;
        forceDeployPendingRoundId = undefined;
        forceDeployFinalizeAtSec = 0;
        forceDeployFinalizeReason = '';
        Timers.clearTimeout(liveStartFinalizeTimeout);
        liveStartFinalizeTimeout = undefined;
        liveStartSettlingRoundId = undefined;
        liveStartSettleUntilMs = 0;
        liveStartSettleUntilSec = 0;
        gameEndAttemptState = undefined;
        spectator.suspendCameraFollow();
        resetSpectatorFollowState();
        logPerf(`runtime timers cleared: ${reason}`);
    }

    function requestPhaseReconcile(reason: string): void {
        if (reconcileQueued) {
            if (queuedReconcileReason.indexOf(reason) < 0) queuedReconcileReason = `${queuedReconcileReason}; ${reason}`;
            return;
        }

        reconcileQueued = true;
        queuedReconcileReason = reason;
    }

    function runPhaseReconcile(reason: string): void {
        if (isDeployPhaseActive()) {
            reconcileDeployPhase(reason);
            return;
        }

        if (state.roundLive && state.phase === 'live') {
            reconcileLivePhase(reason);
        }
    }

    function runQueuedPhaseReconcileIfNeeded(): void {
        if (!reconcileQueued) return;

        const queuedReason = queuedReconcileReason;
        reconcileQueued = false;
        queuedReconcileReason = '';
        runPhaseReconcile(queuedReason);
    }

    function getRolesForRound(round: number): { attackers: UnitName; defenders: UnitName } {
        if (round < SIDE_SWAP_ROUND) {
            return {
                attackers: initialAttackers,
                defenders: initialAttackers === 'Alpha' ? 'Bravo' : 'Alpha',
            };
        }

        return {
            attackers: initialAttackers === 'Alpha' ? 'Bravo' : 'Alpha',
            defenders: initialAttackers,
        };
    }

    function setInputRestrictionForPlayer(
        player: mod.Player,
        input: mod.RestrictedInputs,
        restricted: boolean,
        context: string
    ): void {
        const playerId = mod.GetObjId(player);

        try {
            if (modExt.EnableInputRestriction) {
                modExt.EnableInputRestriction(player, input, restricted);
                return;
            }

            mod.EnableInputRestriction(player, input, restricted);
        } catch {
            logger.log(`Failed ${context} input update for P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function setPlayerMovementSpeedMultiplier(player: mod.Player, multiplier: number, context: string): void {
        const playerId = mod.GetObjId(player);

        try {
            mod.SetPlayerMovementSpeedMultiplier(player, multiplier);
        } catch {
            logger.log(`Failed ${context} speed update for P-${playerId}`, Logging.LogLevel.Warning);
        }
    }

    function freezePlayer(player: mod.Player, frozen: boolean): void {
        const playerId = mod.GetObjId(player);
        if (frozen) state.frozenByPlayerId[playerId] = true;
        else delete state.frozenByPlayerId[playerId];

        for (const input of DEPLOY_LOCK_RESTRICTED_INPUTS) {
            setInputRestrictionForPlayer(player, input, frozen, 'input freeze');
        }
    }

    function applyDeployPhaseLock(player: mod.Player, reason: string): void {
        if (!isDeployPhaseActive()) return;
        if (!mod.IsPlayerValid(player)) return;
        if (!isHumanPlayer(player)) return;

        const playerId = mod.GetObjId(player);
        deployPhaseLockedPlayerIds.add(playerId);
        freezePlayer(player, true);
        setPlayerMovementSpeedMultiplier(player, 0, `deploy lock: ${reason}`);
    }

    function releaseDeployPhaseLockForPlayer(player: mod.Player, reason: string, force = false): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        const hadLock = deployPhaseLockedPlayerIds.delete(playerId);
        if (!hadLock && !force) return;

        freezePlayer(player, false);
        setPlayerMovementSpeedMultiplier(player, 1, `deploy unlock: ${reason}`);
        reapplyInvisibleWallLockForPlayer(player);
    }

    function applyDeployPhaseLocksForPresentHumans(reason: string): void {
        if (!isDeployPhaseActive()) return;

        const players = getHumanPlayers();
        for (const player of players) {
            if (!mod.IsPlayerValid(player)) continue;
            applyDeployPhaseLock(player, reason);
        }
    }

    function setFireRestrictionForPlayer(player: mod.Player, restricted: boolean): void {
        if (!mod.IsPlayerValid(player)) return;

        try {
            if (modExt.EnableInputRestriction) {
                modExt.EnableInputRestriction(player, mod.RestrictedInputs.FireWeapon, restricted);
                return;
            }

            mod.EnableInputRestriction(player, mod.RestrictedInputs.FireWeapon, restricted);
        } catch {
            logger.log(`Failed fire restriction update for P-${mod.GetObjId(player)}`, Logging.LogLevel.Warning);
        }
    }

    function setRedeployFireRestrictionForAll(restricted: boolean): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            setFireRestrictionForPlayer(mod.ValueInArray(players, i), restricted);
        }
    }

    function startRedeployFireRestriction(): void {
        setRedeployFireRestrictionForAll(true);
    }

    function stopRedeployFireRestriction(): void {
        setRedeployFireRestrictionForAll(false);
    }

    function releaseInputRestrictionsForPlayer(player: mod.Player, includeDeadSpectators = false): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        if (!includeDeadSpectators && state.roundLive && spectator.isDeadSpectator(playerId)) return;

        deployPhaseLockedPlayerIds.delete(playerId);
        delete state.frozenByPlayerId[playerId];

        try {
            mod.EnableAllInputRestrictions(player, false);
        } catch {
            logger.log(`Failed all-input release for P-${playerId}`, Logging.LogLevel.Warning);
        }

        freezePlayer(player, false);
        setPlayerMovementSpeedMultiplier(player, 1, 'input release');

        for (const input of PREMATCH_CLEAR_RESTRICTED_INPUTS) {
            try {
                if (modExt.EnableInputRestriction) {
                    modExt.EnableInputRestriction(player, input, false);
                    continue;
                }

                mod.EnableInputRestriction(player, input, false);
            } catch {
                logger.log(`Failed explicit live input release for P-${playerId}`, Logging.LogLevel.Warning);
            }
        }

        reapplyInvisibleWallLockForPlayer(player);
    }

    function releaseInputRestrictionsForActivePlayers(includeDeadSpectators = false): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            releaseInputRestrictionsForPlayer(mod.ValueInArray(players, i), includeDeadSpectators);
        }
    }

    function scheduleLiveInputRelease(): void {
        releaseInputRestrictionsForActivePlayers(false);

        for (const delayMs of [250, 1_000, 2_000]) {
            Timers.setTimeout(() => {
                if (!state.roundLive) return;
                releaseInputRestrictionsForActivePlayers(false);
            }, delayMs);
        }
    }    function hasAllRequiredDeployersReady(): boolean {
        const requiredPlayerIds = Object.keys(state.deployRequiredByPlayerId).map((id) => Number(id));
        if (!requiredPlayerIds.length) return false;

        for (const playerId of requiredPlayerIds) {
            if (state.deployRequiredByPlayerId[playerId] !== true) continue;
            if (state.deployedReadyByPlayerId[playerId] === true) continue;
            return false;
        }

        return true;
    }

    function getDeployReadyCounts(): { required: number; ready: number } {
        let required = 0;
        let ready = 0;

        for (const idText of Object.keys(state.deployRequiredByPlayerId)) {
            const playerId = Number(idText);
            if (state.deployRequiredByPlayerId[playerId] !== true) continue;

            required += 1;
            if (state.deployedReadyByPlayerId[playerId] === true) ready += 1;
        }

        return { required, ready };
    }

    function logDeployReadyCounts(reason: string): void {
        const counts = getDeployReadyCounts();
        if (
            lastDeployReadyLogRoundId === state.currentRoundId &&
            lastDeployReadyLogRequired === counts.required &&
            lastDeployReadyLogReady === counts.ready
        ) {
            return;
        }

        lastDeployReadyLogRoundId = state.currentRoundId;
        lastDeployReadyLogRequired = counts.required;
        lastDeployReadyLogReady = counts.ready;
        logger.log(
            `Deploy ready round=${state.currentRoundId} ready=${counts.ready}/${counts.required} (${reason})`,
            Logging.LogLevel.Info
        );
    }

    function clearDeployRequirement(playerId: number): void {
        delete state.deployRequiredByPlayerId[playerId];
        delete state.deployedReadyByPlayerId[playerId];
        delete state.frozenByPlayerId[playerId];
        deployPhaseLockedPlayerIds.delete(playerId);
        refreshRosterCache();
    }

    function markPlayerDeployReady(player: mod.Player): void {
        if (!isDeployPhaseActive()) return;
        if (!isHumanPlayer(player)) return;

        const playerId = mod.GetObjId(player);
        state.deployRequiredByPlayerId[playerId] = true;
        state.deployedReadyByPlayerId[playerId] = true;
        applyDeployPhaseLock(player, 'player deploy ready');
        refreshRosterCache();

        Timers.setTimeout(() => {
            if (!isDeployPhaseActive()) return;
            const latestPlayer = playersById.get(playerId);
            if (!latestPlayer || !mod.IsPlayerValid(latestPlayer)) return;
            applyDeployPhaseLock(latestPlayer, 'player deploy ready retry');
        }, 100);
    }

    function syncDeployReadyPlayers(forceReady: boolean, reason: string): void {
        if (!isDeployPhaseActive()) return;

        refreshRosterCache();
        const presentHumanIds = new Set<number>();
        const humans = getHumanPlayers();
        for (const player of humans) {
            if (!mod.IsPlayerValid(player)) continue;
            const playerId = mod.GetObjId(player);
            presentHumanIds.add(playerId);
            if (state.deployRequiredByPlayerId[playerId] !== true) {
                state.deployRequiredByPlayerId[playerId] = true;
                try {
                    routePlayerForCurrentPhase(player);
                } catch {
                    logger.log(`Failed to route late deploy requirement P-${playerId}`, Logging.LogLevel.Warning);
                }
                logger.log(`Added deploy requirement for late/unsynced P-${playerId}`, Logging.LogLevel.Info);
            }

            applyDeployPhaseLock(player, `deploy sync: ${reason}`);

            if (forceReady && state.deployedReadyByPlayerId[playerId] !== true) {
                state.deployedReadyByPlayerId[playerId] = true;
                logger.log(`Force-marked P-${playerId} deploy-ready (${reason})`, Logging.LogLevel.Info);
            }
        }

        for (const idText of Object.keys(state.deployRequiredByPlayerId)) {
            const playerId = Number(idText);
            const player = playersById.get(playerId);
            if (!presentHumanIds.has(playerId) || !player || !mod.IsPlayerValid(player)) {
                clearDeployRequirement(playerId);
                logger.log(`Removed invalid deploy requirement for P-${playerId}`, Logging.LogLevel.Info);
                continue;
            }

        }

        refreshRosterCache();
        logDeployReadyCounts(reason);
    }

    function reconcileDeployPhase(reason: string, forceReady = false): void {
        if (!isDeployPhaseActive()) return;

        ensureDeployPhaseTimer(`deploy reconcile: ${reason}`);
        syncDeployReadyPlayers(forceReady, reason);

        if (hasAllRequiredDeployersReady()) {
            logger.log(`All required deployers ready; starting live round (${reason})`, Logging.LogLevel.Info);
            transitionToLive(state.currentRoundId, `all deployers ready: ${reason}`);
        }
    }

    function reconcileLivePhase(reason: string): void {
        if (!state.roundLive || state.phase !== 'live') return;
        if (!currentRound || currentRound.hasEnded || state.roundEnded || state.gameEnded) return;

        ensureLivePhaseTimer(`live reconcile: ${reason}`);
        if (isLiveStartValidationSuppressed()) {
            refreshRosterCache();
            refreshSpectatorTargetCache(reason);
            return;
        }

        refreshLiveStateAfterEvent(reason);
    }

    function finishForceDeployAndBeginLive(roundId: number, reason: string): void {
        if (forceDeployPendingRoundId !== roundId) return;

        forceDeployPendingRoundId = undefined;
        forceDeployFinalizeAtSec = 0;
        forceDeployFinalizeReason = '';
        Timers.clearTimeout(forceDeployFinalizeTimeout);
        forceDeployFinalizeTimeout = undefined;

        if (activeRoundId !== roundId || !isDeployPhaseActive()) return;

        syncDeployReadyPlayers(true, `${reason} finalize`);
        transitionToLive(roundId, `forced deploy: ${reason}`);
    }

    function forceDeployAndBeginLive(reason: string): void {
        if (!isDeployPhaseActive()) {
            logger.log(`Forced deploy skipped (${reason}): deploy phase inactive`, Logging.LogLevel.Info);
            return;
        }

        const roundId = state.currentRoundId;
        if (forceDeployPendingRoundId === roundId) {
            logger.log(`Forced deploy already pending round=${roundId} (${reason})`, Logging.LogLevel.Info);
            return;
        }

        forceDeployPendingRoundId = roundId;
        logger.log(`Deploy forced expiration round=${roundId} (${reason})`, Logging.LogLevel.Info);

        try {
            mod.DeployAllPlayers();
        } catch {
            logger.log(`DeployAllPlayers failed during forced deploy round=${roundId}`, Logging.LogLevel.Warning);
        }

        syncDeployReadyPlayers(true, reason);

        Timers.clearTimeout(forceDeployFinalizeTimeout);
        forceDeployFinalizeAtSec = getMatchTimeElapsedSeconds() + FORCE_DEPLOY_FINALIZE_SECONDS;
        forceDeployFinalizeReason = reason;
        forceDeployFinalizeTimeout = Timers.setTimeout(() => {
            finishForceDeployAndBeginLive(roundId, reason);
        }, FORCE_DEPLOY_FINALIZE_SECONDS * 1_000);
    }

    function getMatchTimeElapsedSeconds(): number {
        try {
            return mod.GetMatchTimeElapsed();
        } catch {
            return Date.now() / 1_000;
        }
    }

    function unitDisplayStringKey(unit: UnitName): string {
        return unit === 'Alpha' ? mod.stringkeys.Text_Team_1 : mod.stringkeys.Text_Team_2;
    }

    function winConditionDisplayStringKey(winCondition: WinCondition): string {
        switch (winCondition) {
            case WinCondition.McomDestroyed:
                return mod.stringkeys.DefuseWinMcomDestroyed;
            case WinCondition.McomDefused:
                return mod.stringkeys.DefuseWinMcomDefused;
            case WinCondition.AttackersEliminated:
                return mod.stringkeys.DefuseWinAttackersEliminated;
            case WinCondition.DefendersEliminated:
                return mod.stringkeys.DefuseWinDefendersEliminated;
            case WinCondition.TimeExpired:
                return mod.stringkeys.DefuseWinTimeExpired;
            case WinCondition.Forfeit:
                return mod.stringkeys.DefuseWinForfeit;
            default:
                return mod.stringkeys.DefuseNoWinner;
        }
    }

    function announceRoundResult(winningUnit: UnitName, winCondition: WinCondition): void {
        const message = mod.Message(
            mod.stringkeys.DefuseRoundEnd,
            unitDisplayStringKey(winningUnit),
            winConditionDisplayStringKey(winCondition)
        );

        try {
            mod.DisplayHighlightedWorldLogMessage(message);
        } catch {
            logger.log('Failed to display round result world-log message', Logging.LogLevel.Warning);
        }

        try {
            mod.DisplayNotificationMessage(message);
        } catch {
            logger.log('Failed to display round result notification message', Logging.LogLevel.Warning);
        }
    }

    function announceRoundStarted(): void {
        if (!state.attackingUnitName) return;

        const message = mod.Message(
            mod.stringkeys.DefuseRoundStarted,
            state.currentRoundId,
            unitDisplayStringKey(state.attackingUnitName)
        );

        try {
            mod.DisplayHighlightedWorldLogMessage(message);
        } catch {
            logger.log('Failed to display live-start world-log message', Logging.LogLevel.Warning);
        }

        try {
            mod.DisplayNotificationMessage(message);
        } catch {
            logger.log('Failed to display live-start notification message', Logging.LogLevel.Warning);
        }
    }

    function evaluateTeamWipes(): void {
        if (!state.roundLive || !state.attackingUnitName || !state.defendingUnitName) return;
        if (currentRound?.hasEnded) return;
        if (isLiveStartValidationSuppressed()) return;

        if (!objectives.isArmed() && isTeamEliminated(state.attackingUnitName)) {
            transitionToRoundEnd(WinCondition.AttackersEliminated, 'attackers eliminated');
            return;
        }

        if (isTeamEliminated(state.defendingUnitName)) {
            transitionToRoundEnd(WinCondition.DefendersEliminated, 'defenders eliminated');
        }
    }

    function refreshLiveStateAfterEvent(reason: string): void {
        refreshRosterCache();
        refreshSpectatorTargetCache(reason);
        evaluateTeamWipes();
    }

    function normalizeScoreValue(value: number): number {
        if (!Number.isFinite(value)) return 0;
        return Math.max(0, Math.min(ROUND_WIN_TARGET, Math.floor(value)));
    }

    function normalizeScores(): void {
        state.scores.Alpha = normalizeScoreValue(state.scores.Alpha);
        state.scores.Bravo = normalizeScoreValue(state.scores.Bravo);
    }

    function recordRoundWinScore(unit: UnitName): void {
        normalizeScores();
        state.scores[unit] = normalizeScoreValue(state.scores[unit] + 1);
        normalizeScores();
    }

    function getLeadingScoringUnit(): UnitName {
        normalizeScores();
        return state.scores.Bravo > state.scores.Alpha ? 'Bravo' : 'Alpha';
    }

    function getMatchWinnerUnit(): UnitName | undefined {
        normalizeScores();
        if (state.scores.Alpha === state.scores.Bravo) return undefined;
        return getLeadingScoringUnit();
    }

    function isMatchOver(nextRoundId: number): boolean {
        return nextRoundId > MAX_ROUNDS;
    }

    function syncNativeGameModeScore(reason: string): void {
        normalizeScores();
        try {
            mod.SetGameModeScore(mod.GetTeam(1), state.scores.Alpha);
            mod.SetGameModeScore(mod.GetTeam(2), state.scores.Bravo);
        } catch {
            logger.log(`Native game-mode score sync failed (${reason})`, Logging.LogLevel.Warning);
        }
    }

    function configureNativeGameModeScore(): void {
        try {
            mod.SetGameModeTargetScore(ROUND_WIN_TARGET);
        } catch {
            logger.log('Native game-mode target score setup failed', Logging.LogLevel.Warning);
        }

        syncNativeGameModeScore('startup');
    }

    function transitionToRoundEnd(winCondition: WinCondition, reason: string): void {
        if (!currentRound || currentRound.hasEnded) return;

        const endingRoundId = state.currentRoundId;
        logger.log(`Ending round ${endingRoundId} condition=${winCondition} (${reason})`, Logging.LogLevel.Info);
        currentRound.markEnded();
        clearAllRuntimeTimers(`round end: ${winCondition}`);
        const transitionToken = beginTransitionWork(`round end: ${winCondition}`);
        liveStartInProgress = false;
        activeRoundId = undefined;

        const attackers = state.attackingUnitName!;
        const defenders = state.defendingUnitName!;
        const winningUnit: UnitName = DefuseRound.isDefenderWinCondition(winCondition) ? defenders : attackers;

        state.roundLive = false;
        state.roundEnded = true;
        state.bombFuseTimeLeft = 0;
        state.phase = 'round-end';
        state.phaseStartedAtMs = Date.now();
        state.clock = ROUND_RESULT_SECONDS;
        state.winCondition = winCondition;
        state.winningUnitName = winningUnit;
        activeSpawnPhase = 'round-end';
        setDeployEnabledForAll(false);
        enableInvisibleWallAreaTriggers();
        recordRoundWinScore(winningUnit);
        const nextRoundId = endingRoundId + 1;
        const matchWinner = nextRoundId > MAX_ROUNDS ? getMatchWinnerUnit() : undefined;
        const roundEndsMatch = isMatchOver(nextRoundId);
        syncNativeGameModeScore(`round end: ${winCondition}`);
        state.redeploying = !roundEndsMatch;
        state.redeployTargetRoundId = roundEndsMatch ? undefined : nextRoundId;
        state.redeploySecondsLeft = ROUND_RESULT_SECONDS;
        startPhaseDeadline('round-end', ROUND_RESULT_SECONDS, `round end: ${winCondition}`, {
            roundId: endingRoundId,
            nextRoundId,
            matchWinner,
            winCondition,
        });

        startPhaseTimer(endingRoundId, 'round-end', ROUND_RESULT_SECONDS, () => {
            if (matchWinner) {
                transitionToGameEnd(`round result complete: ${winCondition}`, matchWinner);
                return;
            }

            transitionToRedeploy(nextRoundId, `round result complete: ${winCondition}`);
        }, `round end: ${winCondition}`);

        runRoundEndStep('finish Bomb objectives', () => objectives.finishRound());
        runRoundEndStep('reset live participants', () => resetLiveParticipants());
        state.pendingSpectatorByPlayerId = {};
        runRoundEndStep('reset team spectator state', () => resetTeamSpectatorState());

        runRoundEndStep('announce round result', () => announceRoundResult(winningUnit, winCondition));
        runRoundEndStep('play round-end music', () => playRoundEndMusic(winningUnit));
        runRoundEndStep('play round-end SFX', () => playSfx('roundResult', 0.95));

        runRoundEndStep('clear restricted counters', () => clearRestrictedAreaCounters());
        runRoundEndStep('clear invisible-wall locks', () => clearInvisibleWallLocks('round end'));
        runRoundEndStep('release input restrictions', () => releaseInputRestrictionsForActivePlayers(true));
        state.uiRevision += 1;
        runRoundEndStep('start redeploy fire restriction', () => startRedeployFireRestriction());

        queueRosterRefresh('round end', transitionToken);
        queueSpectatorTargetRefresh('round end', transitionToken);
        enqueueTransitionWork('apply round-end spawn state', 'heavy', () => applySpawnState('round-end'), transitionToken);
        queueUiEnsure('round end', transitionToken);
        enqueueTransitionWork('clear spectator round', 'normal', () => spectator.clearRound(false), transitionToken);
        enqueueTransitionWork(
            'refresh spectator targets after round-end cleanup',
            'normal',
            () => refreshSpectatorTargetCache('round end cleanup'),
            transitionToken
        );
    }

    function logTransitionToLiveSkipped(reason: string, skipped: string): void {
        logger.log(`transitionToLive skipped (${reason}): ${skipped}`, Logging.LogLevel.Info);
    }

    function runLiveStartStep(context: string, step: () => void): void {
        try {
            step();
        } catch {
            logger.log(`Live-start step failed: ${context}`, Logging.LogLevel.Warning);
        }
    }

    function runDeployStartStep(context: string, step: () => void): void {
        try {
            step();
        } catch {
            logger.log(`Deploy-start step failed: ${context}`, Logging.LogLevel.Warning);
        }
    }

    function runRoundEndStep(context: string, step: () => void): void {
        try {
            step();
        } catch {
            logger.log(`Round-end step failed: ${context}`, Logging.LogLevel.Warning);
        }
    }

    function runGameEndStep(context: string, step: () => void): void {
        try {
            step();
        } catch {
            logger.log(`Game-end step failed: ${context}`, Logging.LogLevel.Warning);
        }
    }

    function transitionToLive(roundId: number, reason: string): void {
        logger.log(`transitionToLive called round=${roundId} (${reason})`, Logging.LogLevel.Info);

        const round = currentRound;
        if (!round) return logTransitionToLiveSkipped(reason, 'missing currentRound');
        if (round.hasEnded) return logTransitionToLiveSkipped(reason, 'round already ended');
        if (state.gameEnded) return logTransitionToLiveSkipped(reason, 'game already ended');
        if (state.roundEnded) return logTransitionToLiveSkipped(reason, 'state.roundEnded is true');
        if (state.roundLive && state.phase === 'live' && activeRoundId === roundId) {
            return logTransitionToLiveSkipped(reason, 'round already live');
        }
        if (activeRoundId !== roundId) {
            return logTransitionToLiveSkipped(reason, `round token mismatch active=${activeRoundId} state=${roundId}`);
        }
        if (state.currentRoundId !== roundId) {
            return logTransitionToLiveSkipped(reason, `state round mismatch state=${state.currentRoundId} requested=${roundId}`);
        }
        if (liveStartInProgress) return logTransitionToLiveSkipped(reason, 'live start already in progress');

        liveStartInProgress = true;
        try {
            clearAllRuntimeTimers(`live start: ${reason}`);
            const transitionToken = beginTransitionWork(`live start round=${roundId}`);
            refreshRosterCache();

            state.roundLive = true;
            state.redeploying = false;
            state.redeployTargetRoundId = undefined;
            state.redeploySecondsLeft = 0;
            state.phase = 'live';
            state.phaseStartedAtMs = Date.now();
            state.clock = LIVE_ROUND_SECONDS;
            startPhaseDeadline('live', LIVE_ROUND_SECONDS, `live start: ${reason}`, { roundId });
            startPhaseTimer(roundId, 'live', LIVE_ROUND_SECONDS, createLiveTimerExpiredHandler(roundId), `live start: ${reason}`);
            beginLiveStartSettle(roundId, reason);

            runLiveStartStep('enable Bomb and M-COM objectives', () => objectives.beginLiveRound());
            runLiveStartStep('sync live participants', () => {
                resetLiveParticipants();
                syncLiveParticipants(false);
            });
            runLiveStartStep('apply live spawn state', () => applySpawnState('live'));
            runLiveStartStep('release live input', () => scheduleLiveInputRelease());
            runLiveStartStep('announce round started', () => announceRoundStarted());
            runLiveStartStep('play live-start SFX', () => playSfx('liveStart', 0.9));
            enqueueTransitionWork('refresh live spectator anchors', 'normal', () => refreshSpectatorAnchorPositions(), transitionToken);
            queueUiEnsure('live start', transitionToken);
            enqueueTransitionWork('hide transition HUD', 'normal', () => hideRoundTransitionHudForLiveWithRetries(), transitionToken);
            queueRosterRefresh('live start', transitionToken);
            queueSpectatorTargetRefresh('live start', transitionToken);

            requestPhaseReconcile(`live started: ${reason}`);
        } finally {
            liveStartInProgress = false;
        }
    }

    function assignRoundRoleState(roundId: number): void {
        const roles = getRolesForRound(roundId);

        state.currentRoundId = roundId;
        state.attackingUnitName = roles.attackers;
        state.defendingUnitName = roles.defenders;
    }

    function transitionToRedeploy(targetRoundId: number, reason: string): void {
        if (state.phase === 'redeploy' && state.redeployTargetRoundId === targetRoundId) return;

        if (targetRoundId > MAX_ROUNDS) {
            transitionToGameEnd(`redeploy target beyond max rounds: ${targetRoundId}`);
            return;
        }

        logger.log(`Redeploy countdown start targetRound=${targetRoundId} (${reason})`, Logging.LogLevel.Info);
        clearAllRuntimeTimers(`redeploy start round=${targetRoundId}`);
        const transitionToken = beginTransitionWork(`redeploy start round=${targetRoundId}`);
        assignRoundRoleState(targetRoundId);
        state.redeploying = true;
        state.redeployTargetRoundId = targetRoundId;
        state.redeploySecondsLeft = REDEPLOY_COUNTDOWN_SECONDS;
        state.clock = REDEPLOY_COUNTDOWN_SECONDS;
        state.phaseStartedAtMs = Date.now();
        state.roundStarted = false;
        state.roundLive = false;
        state.roundEnded = false;
        state.phase = 'redeploy';
        applySpawnState('redeploy');
        startPhaseDeadline('redeploy', REDEPLOY_COUNTDOWN_SECONDS, `redeploy start: ${reason}`, { roundId: targetRoundId });

        startRedeployFireRestriction();
        playSfx('redeploy', 0.85);
        playRoundStartingMusic(targetRoundId);
        state.uiRevision += 1;
        queueUiEnsure('redeploy', transitionToken);

        startPhaseTimer(targetRoundId, 'redeploy', REDEPLOY_COUNTDOWN_SECONDS, () => {
            if (!state.redeploying || state.redeployTargetRoundId !== targetRoundId) return;
            transitionToDeploy(targetRoundId, `redeploy timer expired: ${reason}`);
        }, `redeploy start: ${reason}`);
    }

    function resetRoundReviveEligibility(): void {
        reviveUsedPlayerIds.clear();
        state.reviveUsedByPlayerId = {};

        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;
            try {
                mod.SkipManDown(player, false);
            } catch {
                logger.log(`Failed to reset revive eligibility for P-${mod.GetObjId(player)}`, Logging.LogLevel.Warning);
            }
        }
    }

    function transitionToDeploy(roundId: number, reason: string): void {
        if (roundId > MAX_ROUNDS) return transitionToGameEnd(`deploy target beyond max rounds: ${roundId}`);
        if (state.phase === 'deploy' && activeRoundId === roundId && !state.roundEnded && !state.roundLive) return;

        logger.log(`Deploy start round=${roundId} (${reason})`, Logging.LogLevel.Info);
        clearAllRuntimeTimers(`deploy start round=${roundId}`);
        const transitionToken = beginTransitionWork(`deploy start round=${roundId}`);
        activeRoundId = roundId;
        liveStartInProgress = false;
        lastDeployReadyLogRoundId = undefined;
        lastDeployReadyLogRequired = -1;
        lastDeployReadyLogReady = -1;

        assignRoundRoleState(roundId);
        state.roundStarted = true;
        state.roundLive = false;
        state.roundEnded = false;
        state.redeploying = false;
        state.redeployTargetRoundId = undefined;
        state.redeploySecondsLeft = 0;
        state.phase = 'deploy';
        state.clock = DEPLOY_PHASE_SECONDS;
        state.winCondition = undefined;
        state.winningUnitName = undefined;
        state.matchDraw = false;
        activeSpawnPhase = 'deploy';
        setDeployEnabledForAll(true);
        enableInvisibleWallAreaTriggers();

        state.bombState = 'unspawned';
        state.bombCarrierPlayerId = undefined;
        state.armedSite = undefined;
        state.armedMcomId = undefined;
        state.bombFuseTimeLeft = 0;
        state.deployRequiredByPlayerId = {};
        state.deployedReadyByPlayerId = {};
        resetLiveParticipants();
        resetRoundReviveEligibility();
        state.frozenByPlayerId = {};
        state.pendingSpectatorByPlayerId = {};
        state.deadSpectatorsByPlayerId = {};
        state.spectatorCameraIdByPlayerId = {};
        spectatorCameraIdByPlayerId.clear();
        resetTeamSpectatorState();
        deployPhaseLockedPlayerIds.clear();
        state.restrictedAreaByPlayerId = {};
        state.restrictedAreaSecondsByPlayerId = {};
        state.humanRosterIdsByUnit = createEmptyUnitPlayerIds();
        state.combatRosterIdsByUnit = createEmptyUnitPlayerIds();
        state.combatCountByUnit = createEmptyUnitCounts();
        state.aliveCombatCountByUnit = createEmptyUnitCounts();
        state.prematchReadyCountByUnit = createEmptyUnitCounts();
        state.deployCombatTotal = 0;
        state.deployCombatReadyCount = 0;
        lastDeployCountdownSfxRoundId = undefined;
        lastDeployCountdownSfxSecond = undefined;

        state.phaseStartedAtMs = Date.now();
        initializeDeployRosterAndRequirementsFromPlayers(`deploy start round=${roundId}`);
        currentRound = new DefuseRound();
        startPhaseDeadline('deploy', DEPLOY_PHASE_SECONDS, `deploy start: ${reason}`, { roundId });
        startPhaseTimer(roundId, 'deploy', DEPLOY_PHASE_SECONDS, createDeployTimerExpiredHandler(roundId), `deploy start: ${reason}`);
        logDeployReadyCounts('deploy start');

        runDeployStartStep('stop redeploy fire restriction', () => stopRedeployFireRestriction());
        runDeployStartStep('prepare Bomb and M-COM objectives', () =>
            objectives.prepareRound(getTeamIdForUnit(state.attackingUnitName))
        );
        runDeployStartStep('clear restricted counters', () => clearRestrictedAreaCounters());
        runDeployStartStep('clear invisible-wall locks', () => clearInvisibleWallLocks('deploy start'));
        runDeployStartStep('play deploy-start SFX', () => playSfx('deployStart', 0.8));
        enqueueTransitionWork('undeploy all players for deploy', 'heavy', () => mod.UndeployAllPlayers(), transitionToken);
        enqueueTransitionWork('apply deploy spawn state', 'heavy', () => applySpawnState('deploy'), transitionToken);
        queueUiEnsure('deploy', transitionToken);
        enqueueTransitionWork('refresh spectator anchors', 'normal', () => refreshSpectatorAnchorPositions(), transitionToken);
        enqueueTransitionWork('clear spectator round', 'normal', () => spectator.clearRound(), transitionToken);
        queueSpectatorTargetRefresh('deploy start', transitionToken);

        // Bind live-phase spawn sources for this round by logical role assignment.
        const team1HqIds = getLiveHqIdsForTeam(1, roundId);
        const team2HqIds = getLiveHqIdsForTeam(2, roundId);
        const attackerTeamId = getTeamIdForUnit(state.attackingUnitName);
        const defenderTeamId = getTeamIdForUnit(state.defendingUnitName);
        const attackerHqIds = getLiveHqIdsForTeam(attackerTeamId, roundId);
        const defenderHqIds = getLiveHqIdsForTeam(defenderTeamId, roundId);
        const team1RestrictedTriggerId = getRestrictedTriggerIdForTeam(1, roundId);
        const team2RestrictedTriggerId = getRestrictedTriggerIdForTeam(2, roundId);

        logger.log(
            `Round ${roundId}: attackers=${state.attackingUnitName} defenders=${state.defendingUnitName} team1HQ=[${team1HqIds.join(',')}] team2HQ=[${team2HqIds.join(',')}] team1Restricted=${team1RestrictedTriggerId} team2Restricted=${team2RestrictedTriggerId} attackerHQ=${attackerHqIds[0]} attackerSpawner=${TEAM1_LIVE_PLAYERSPAWNER_IDS[0]} defenderHQ=${defenderHqIds[0]} defenderSpawner=${TEAM2_LIVE_PLAYERSPAWNER_IDS[0]}`,
            Logging.LogLevel.Info
        );

        queueRosterRefresh('deploy start', transitionToken);
        logDeployReadyCounts('deploy post-start');
        requestPhaseReconcile('deploy start');
    }

    function startGameEndSupervisor(winningUnit: UnitName | undefined, winningTeam: mod.Team, reason: string): void {
        const nowSec = getMatchTimeElapsedSeconds();
        gameEndAttemptState = {
            winningTeam,
            winningUnit,
            reason,
            undeployAtSec: nowSec + END_GAME_UNDEPLOY_DELAY_SECONDS,
            undeploySent: false,
            nextAttemptAtSec: nowSec + END_GAME_MODE_DELAY_MS / 1_000,
            attemptsSent: 0,
        };
    }

    function runGameEndSupervisor(nowSec: number): void {
        if (!state.gameEnded || state.phase !== 'game-end') {
            gameEndAttemptState = undefined;
            return;
        }

        if (!gameEndAttemptState) {
            const repairedWinner = state.matchDraw ? undefined : state.winningUnitName ?? getMatchWinnerUnit();
            state.winningUnitName = repairedWinner;
            startGameEndSupervisor(
                repairedWinner,
                mod.GetTeam(repairedWinner === 'Bravo' ? 2 : repairedWinner === 'Alpha' ? 1 : 0),
                'game-end supervisor repair'
            );
        }

        const attempts = gameEndAttemptState;
        if (!attempts) return;

        if (!attempts.undeploySent && nowSec >= attempts.undeployAtSec) {
            attempts.undeploySent = true;
            try {
                mod.UndeployAllPlayers();
            } catch {
                logger.log(`EndGameMode supervisor undeploy failed (${attempts.reason})`, Logging.LogLevel.Warning);
            }
        }

        if (attempts.attemptsSent >= END_GAME_MODE_MAX_ATTEMPTS) return;
        if (nowSec < attempts.nextAttemptAtSec) return;

        attempts.attemptsSent += 1;
        attempts.nextAttemptAtSec = nowSec + END_GAME_MODE_RETRY_DELAY_MS / 1_000;

        try {
            syncNativeGameModeScore(`game-end supervisor attempt=${attempts.attemptsSent}: ${attempts.reason}`);
            mod.EndGameMode(attempts.winningTeam);
            logger.log(
                `EndGameMode supervisor attempt=${attempts.attemptsSent} sent result=${attempts.winningUnit ?? 'draw'} (${attempts.reason})`,
                Logging.LogLevel.Info
            );
        } catch {
            logger.log(`EndGameMode supervisor attempt=${attempts.attemptsSent} failed (${attempts.reason})`, Logging.LogLevel.Warning);
        }
    }

    function transitionToGameEnd(reason: string, winnerOverride?: UnitName): void {
        if (state.gameEnded && state.phase === 'game-end') return;

        logger.log(`Game end transition (${reason})`, Logging.LogLevel.Info);
        clearAllRuntimeTimers(`game end: ${reason}`);
        const transitionToken = beginTransitionWork(`game end: ${reason}`);
        state.gameEnded = true;
        state.roundLive = false;
        state.redeploying = false;
        state.redeployTargetRoundId = undefined;
        state.redeploySecondsLeft = 0;
        state.phase = 'game-end';
        state.phaseStartedAtMs = Date.now();
        activeSpawnPhase = 'game-end';
        setDeployEnabledForAll(false);
        enableInvisibleWallAreaTriggers();

        const winner = winnerOverride ?? getMatchWinnerUnit();
        state.matchDraw = winner === undefined;
        state.winningUnitName = winner;
        syncNativeGameModeScore(`game end: ${reason}`);
        // Portal requires a team argument to end the mode; neutral Team 0 carries
        // a tied custom result while the equal native scores and draw HUD remain authoritative.
        const winningTeam = mod.GetTeam(winner === 'Bravo' ? 2 : winner === 'Alpha' ? 1 : 0);
        startGameEndSupervisor(winner, winningTeam, reason);

        runGameEndStep('finish Bomb objectives', () => objectives.finishRound());
        state.pendingSpectatorByPlayerId = {};
        runGameEndStep('reset team spectator state', () => resetTeamSpectatorState());
        runGameEndStep('clear restricted counters', () => clearRestrictedAreaCounters());
        runGameEndStep('clear invisible-wall locks', () => clearInvisibleWallLocks('game end'));
        runGameEndStep('release input restrictions', () => releaseInputRestrictionsForActivePlayers(true));
        enqueueTransitionWork('apply game-end spawn state', 'heavy', () => applySpawnState('game-end'), transitionToken);
        queueUiEnsure('game end', transitionToken);
        enqueueTransitionWork('clear spectator round', 'normal', () => spectator.clearRound(), transitionToken);
        queueSpectatorTargetRefresh('game end', transitionToken);
        activeRoundId = undefined;
        liveStartInProgress = false;
    }

    function runDefuseSupervisor(): void {
        if (!runtimeStarted) return;

        try {
            supervisorTickCount += 1;
            const nowSec = getMatchTimeElapsedSeconds();

            if (supervisorTickCount % SUPERVISOR_WORLD_SAFETY_TICKS === 1) {
                enableInvisibleWallAreaTriggers(true);
            }

            runQueuedPhaseReconcileIfNeeded();

            if (isDeployPhaseActive() && supervisorTickCount % DEPLOY_LOCK_SAFETY_TICKS === 0) {
                applyDeployPhaseLocksForPresentHumans('supervisor safety');
            }

            if (
                liveStartSettlingRoundId !== undefined &&
                liveStartSettleUntilSec > 0 &&
                nowSec >= liveStartSettleUntilSec
            ) {
                finishLiveStartSettle(liveStartSettlingRoundId, 'supervisor');
            }

            if (
                forceDeployPendingRoundId !== undefined &&
                forceDeployFinalizeAtSec > 0 &&
                nowSec >= forceDeployFinalizeAtSec
            ) {
                finishForceDeployAndBeginLive(forceDeployPendingRoundId, forceDeployFinalizeReason || 'supervisor');
            }

            repairMissingPhaseDeadlineIfNeeded('ongoing supervisor');
            tickPhaseDeadline(nowSec);
            runGameEndSupervisor(nowSec);
            drainTransitionWorkQueue();
            updateSpectatorFollowCameras();
        } catch {
            logger.log(`DEFUSE supervisor tick failed phase=${state.phase} round=${state.currentRoundId}`, Logging.LogLevel.Error);
        }
    }

    function tryStartFromPrematch(): void {
        if (state.gameStarted) return;
        if (!lobbyCanStart) {
            if (state.prematchStartBlockedReason) {
                logger.log(`Prematch start blocked: ${state.prematchStartBlockedReason}`, Logging.LogLevel.Info);
            }
            return;
        }

        resetPrematchReadyAreaProtectionForAllPlayers();
        state.gameStarted = true;

        lobby.lock();
        transitionToRedeploy(1, 'prematch complete');
    }

    function handlePlayerDeployed(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;
        PlayerUI.handlePlayerJoin(player);
        scoreboard?.publishPlayer(player);

        const playerId = mod.GetObjId(player);
        playersById.set(playerId, player);
        refreshRosterCache();

        if (state.phase === 'prematch') {
            setupPrematchPlayer(player);
            lobby.sync();
            state.uiRevision += 1;
            return;
        }

        if (state.roundLive && spectator.isDeadSpectator(playerId)) {
            spectator.handleDeployed(player);
            queueSpectatorTargetRefresh('dead spectator deployed');
            return;
        }

        if (state.roundLive) {
            PlayerUI.hideRoundTransitionForAll();
            setPlayerDeployEnabled(player, false);
            releaseInputRestrictionsForPlayer(player);
            requestPhaseReconcile('player deployed live');
            Timers.setTimeout(() => {
                if (!state.roundLive) return;
                if (!mod.IsPlayerValid(player)) return;
                releaseInputRestrictionsForPlayer(player);
            }, 250);
            return;
        }

        if (!state.roundStarted || state.roundLive) return;

        markPlayerDeployReady(player);
        requestPhaseReconcile('player deployed');
    }

    function enterDeadSpectatorFlow(player: mod.Player, reason: string): void {
        if (!state.roundLive) return;

        const playerId = mod.GetObjId(player);

        delete state.pendingSpectatorByPlayerId[playerId];
        state.deadSpectatorsByPlayerId[playerId] = true;
        spectator.markDead(player);
        refreshSpectatorTargetCache(`dead spectator flow immediate: ${reason}`);
        spectator.handleUndeployed(player);
        queueRosterRefresh(`dead spectator flow: ${reason}`);
        requestPhaseReconcile(`dead spectator flow: ${reason}`);
        state.uiRevision += 1;
        logger.log(`P-${playerId} entering dead spectator flow after ${reason}`, Logging.LogLevel.Info);
    }

    function handlePlayerUndeploy(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        clearInvisibleWallLockForPlayer(playerId, 'undeploy', player);

        if (state.roundLive && activeSpawnPhase === 'live') {
            if (state.pendingSpectatorByPlayerId[playerId] || spectator.isDeadSpectator(playerId)) {
                enterDeadSpectatorFlow(player, 'undeploy');
                return;
            }

            return;
        }

        if (!isDeployPhaseActive()) return;

        delete state.deployedReadyByPlayerId[playerId];
        delete state.frozenByPlayerId[playerId];
        releaseDeployPhaseLockForPlayer(player, 'deploy undeploy', true);
        refreshRosterCache();
        logger.log(`P-${playerId} undeployed during deploy phase; ready state cleared`, Logging.LogLevel.Info);
        requestPhaseReconcile('player undeployed');
    }    function schedulePendingSpectatorFallback(player: mod.Player, reason: string): void {
        const playerId = mod.GetObjId(player);

        Timers.setTimeout(() => {
            if (!state.roundLive) return;
            if (state.pendingSpectatorByPlayerId[playerId] !== true) return;
            if (state.deadSpectatorsByPlayerId[playerId]) return;
            if (!mod.IsPlayerValid(player)) return;

            if (safeIsAlive(player)) return;
            if (safeIsManDown(player)) return;

            enterDeadSpectatorFlow(player, `${reason} fallback`);
        }, PENDING_SPECTATOR_FALLBACK_MS);
    }

    function markPendingSpectator(player: mod.Player, reason: string): void {
        if (!state.roundLive) return;

        const playerId = mod.GetObjId(player);
        clearInvisibleWallLockForPlayer(playerId, reason, player);
        clearRestrictedAreaCounter(playerId);
        if (state.deadSpectatorsByPlayerId[playerId]) return;

        state.pendingSpectatorByPlayerId[playerId] = true;
        spectator.markPending(player);
        playersById.set(playerId, player);
        refreshRosterCache();
        refreshSpectatorTargetCache(`pending spectator: ${reason}`);
        requestPhaseReconcile(`pending spectator: ${reason}`);
        state.uiRevision += 1;
        logger.log(`P-${playerId} pending dead spectator after ${reason}; waiting for undeploy`, Logging.LogLevel.Info);

        if (reason === 'death' || reason === 'mandown') {
            schedulePendingSpectatorFallback(player, reason);
        }
    }

    function handlePlayerMandown(player: mod.Player): void {
        if (mod.IsPlayerValid(player) && isPrematchProtectionActive()) {
            applyPrematchReadyAreaProtectionForPlayer(player);
            return;
        }

        if (!state.roundLive) return;
        refreshLiveStateAfterEvent('player mandown');
    }

    function handlePlayerRevived(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        delete state.pendingSpectatorByPlayerId[playerId];
        spectator.clearPending(playerId);
        reviveUsedPlayerIds.add(playerId);
        state.reviveUsedByPlayerId[playerId] = true;
        try {
            mod.SkipManDown(player, true);
        } catch {
            logger.log(`Failed to enable final-death behavior for revived P-${playerId}`, Logging.LogLevel.Warning);
        }
        playersById.set(playerId, player);
        refreshRosterCache();
        refreshSpectatorTargetCache('player revived');
        requestPhaseReconcile('player revived');
        state.uiRevision += 1;
        logger.log(`P-${playerId} used their round revive; next lethal death is final`, Logging.LogLevel.Info);
    }

    function handlePlayerDied(player: mod.Player): void {
        if (mod.IsPlayerValid(player) && isPrematchProtectionActive()) {
            applyPrematchReadyAreaProtectionForPlayer(player);
            return;
        }

        if (!state.roundLive) return;

        markPendingSpectator(player, 'death');
        requestPhaseReconcile('player died');
    }

    function handlePlayerLeave(playerId: number): void {
        deployEnabledByPlayerId.delete(playerId);
        defaultSpawnKeyByPlayerId.delete(playerId);
        deployPhaseLockedPlayerIds.delete(playerId);
        prematchInside889ByPlayerId.delete(playerId);
        prematchHealthAppliedMaxByPlayerId.delete(playerId);
        clearRestrictedAreaCounter(playerId);
        clearInvisibleWallLockForPlayer(playerId, 'player left');
        objectives.handlePlayerLeft(playerId);
        reviveUsedPlayerIds.delete(playerId);
        delete state.reviveUsedByPlayerId[playerId];
        delete state.pendingSpectatorByPlayerId[playerId];
        delete state.deadSpectatorsByPlayerId[playerId];
        releaseSpectatorCameraForPlayer(playerId);
        delete state.spectateTargetByPlayerId[playerId];
        spectator.clearPlayer(playerId);
        refreshSpectatorTargetCache('player left');
        PlayerUI.handlePlayerLeave(playerId);
        clearDeployRequirement(playerId);
        if (isDeployPhaseActive()) {
            requestPhaseReconcile('player left');
        }

        if (!state.roundLive) return;
        requestPhaseReconcile('player left');
    }

    function handlePlayerTeamSwitch(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;

        const playerId = mod.GetObjId(player);
        playersById.set(playerId, player);
        deployEnabledByPlayerId.delete(playerId);
        defaultSpawnKeyByPlayerId.delete(playerId);
        releaseDeployPhaseLockForPlayer(player, 'team switch');
        clearInvisibleWallLockForPlayer(playerId, 'team switch', player);
        reassignSpectatorCameraForPlayer(player);
        routePlayerForCurrentPhase(player);
        refreshRosterCache();

        if (isDeployPhaseActive()) {
            if (isHumanPlayer(player)) state.deployRequiredByPlayerId[playerId] = true;
            delete state.deployedReadyByPlayerId[playerId];
            delete state.frozenByPlayerId[playerId];
            applyDeployPhaseLock(player, 'team switch during deploy');
        }

        if (state.roundLive) {
            clearRestrictedAreaCounter(playerId);
            if (state.deadSpectatorsByPlayerId[playerId] || spectator.isDeadSpectator(playerId)) {
                spectator.clearPlayer(playerId);
                delete state.deadSpectatorsByPlayerId[playerId];
                delete state.spectateTargetByPlayerId[playerId];
            }
        }

        refreshSpectatorTargetCache('player switched team');
        state.uiRevision += 1;
    }

    function validateConfig(): boolean {
        let valid = true;
        const requireObject = (kind: string, id: number, resolve: () => unknown): void => {
            try {
                if (!resolve()) throw new Error('resolver returned no object');
            } catch {
                logger.log(`Missing or invalid ${kind} ObjId ${id}`, Logging.LogLevel.Error);
                valid = false;
            }
        };

        for (const id of READYUP_HQ_IDS) requireObject('prematch HQ', id, () => mod.GetHQ(id));
        requireObject('prematch ready AreaTrigger', READYUP_AREA_TRIGGER_ID, () => mod.GetAreaTrigger(READYUP_AREA_TRIGGER_ID));
        for (const id of PREMATCH_WORLDICON_IDS) requireObject('prematch WorldIcon', id, () => mod.GetWorldIcon(id));
        for (const id of PREMATCH_INTERACT_IDS) requireObject('prematch InteractPoint', id, () => mod.GetInteractPoint(id));
        for (const id of LIVE_HQ_IDS) requireObject('live HQ', id, () => mod.GetHQ(id));
        for (const id of [...TEAM1_LIVE_PLAYERSPAWNER_IDS, ...TEAM2_LIVE_PLAYERSPAWNER_IDS]) {
            requireObject('live PlayerSpawner', id, () => mod.GetSpawner(id));
        }
        for (const id of [TEAM1_RESTRICTED_TRIGGER_ID, TEAM2_RESTRICTED_TRIGGER_ID]) {
            requireObject('restricted AreaTrigger', id, () => mod.GetAreaTrigger(id));
        }
        for (const id of PLAYER_INVISIBLE_WALL_TRIGGER_IDS) {
            requireObject('invisible-wall AreaTrigger', id, () => mod.GetAreaTrigger(id));
        }
        for (const id of [TEAM1_SPECTATOR_ANCHOR_ID, TEAM2_SPECTATOR_ANCHOR_ID]) {
            requireObject('spectator anchor SpatialObject', id, () => mod.GetSpatialObject(id));
        }
        for (const id of [...TEAM1_SPECTATE_CAMERA_IDS, ...TEAM2_SPECTATE_CAMERA_IDS]) {
            requireObject('spectator FixedCamera', id, () => mod.GetFixedCamera(id));
        }

        if (!objectives.validateAndResolve()) valid = false;

        if (!TEAM1_SPECTATE_CAMERA_IDS.length || !TEAM2_SPECTATE_CAMERA_IDS.length) {
            logger.log('Missing spectator camera ids', Logging.LogLevel.Error);
            return false;
        }

        if (!cacheSpectatorFixedCameras()) {
            logger.log('Fixed spectator camera IDs invalid', Logging.LogLevel.Error);
            valid = false;
        }

        return valid;
    }

    export async function start(): Promise<void> {
        if (runtimeStarted) {
            logger.log('DEFUSE already initialized; skipping duplicate start', Logging.LogLevel.Warning);
            return;
        }

        if (!validateConfig()) return;
        runtimeStarted = true;
        await mod.Wait(0);
        initializeAudio();
        configureNativeGameModeScore();
        scoreboard = new DefuseScoreboard({
            getRoundId: () => state.currentRoundId,
            isLiveRound: () => state.roundLive && state.phase === 'live',
        });

        lobby.reset();
        refreshSpectatorAnchorPositions();
        state.phase = 'prematch';
        applySpawnState('prematch');
        enableInvisibleWallAreaTriggers(true);

        const existingPlayers = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(existingPlayers); i += 1) {
            const player = mod.ValueInArray(existingPlayers, i);
            const playerId = mod.GetObjId(player);
            playersById.set(playerId, player);
            assignSpectatorCameraForPlayer(player);
            PlayerUI.handlePlayerJoin(player);
            scoreboard.publishPlayer(player);
            setupPrematchPlayer(player);
            if (!prematchInside889ByPlayerId.has(playerId)) prematchInside889ByPlayerId.set(playerId, false);
            applyPrematchReadyAreaProtectionForPlayer(player);
            state.uiRevision += 1;
        }
        refreshRosterCache();
        lobby.sync();

        Events.OngoingGlobal.subscribe(() => runDefuseSupervisor());
        Events.OnGameModeEnding.subscribe(() => {
            clearAllRuntimeTimers('game mode ending');
            clearInvisibleWallLocks('game mode ending');
            releaseInputRestrictionsForActivePlayers(true);
        });

        Events.OnPlayerJoinGame.subscribe((player: mod.Player) => {
            const playerId = mod.GetObjId(player);
            playersById.set(playerId, player);
            if (!prematchInside889ByPlayerId.has(playerId)) prematchInside889ByPlayerId.set(playerId, false);
            assignSpectatorCameraForPlayer(player);
            PlayerUI.handlePlayerJoin(player);
            scoreboard?.publishPlayer(player);
            refreshRosterCache();
            routePlayerForCurrentPhase(player);
            if (state.redeploying) setFireRestrictionForPlayer(player, true);
            applyPrematchReadyAreaProtectionForPlayer(player);
            if (isDeployPhaseActive() && isHumanPlayer(player)) {
                state.deployRequiredByPlayerId[playerId] = true;
                applyDeployPhaseLock(player, 'player joined during deploy');
                requestPhaseReconcile('player joined during deploy');
            }
            requestPhaseReconcile('OnPlayerJoinGame');
            state.uiRevision += 1;
            lobby.sync();
            tryStartFromPrematch();
        });

        Events.OnPlayerLeaveGame.subscribe((playerId: number) => {
            playersById.delete(playerId);
            handlePlayerLeave(playerId);
            refreshRosterCache();
            requestPhaseReconcile('OnPlayerLeaveGame');
            state.uiRevision += 1;
            lobby.sync();
            tryStartFromPrematch();
        });

        Events.OnPlayerDeployed.subscribe((player: mod.Player) => {
            handlePlayerDeployed(player);
            requestPhaseReconcile('OnPlayerDeployed');
            tryStartFromPrematch();
        });

        Events.OnPlayerUndeploy.subscribe((player: mod.Player) => {
            handlePlayerUndeploy(player);
            requestPhaseReconcile('OnPlayerUndeploy');
        });

        Events.OnMandown.subscribe((player: mod.Player) => {
            handlePlayerMandown(player);
            requestPhaseReconcile('OnMandown');
        });
        Events.OnRevived.subscribe((player: mod.Player) => {
            handlePlayerRevived(player);
            requestPhaseReconcile('OnRevived');
        });
        Events.OnPlayerDamaged.subscribe((player: mod.Player) => handlePlayerDamaged(player));
        Events.OnPlayerDied.subscribe((player: mod.Player) => {
            handlePlayerDied(player);
            requestPhaseReconcile('OnPlayerDied');
        });
        Events.OnPlayerEnterAreaTrigger.subscribe((player: mod.Player, areaTrigger: mod.AreaTrigger) => {
            const triggerId = mod.GetObjId(areaTrigger);
            if (isPlayerInnerInvisibleWallTriggerId(triggerId)) {
                activateInvisibleWallLock(player, 'inner', triggerId);
                return;
            }

            if (isPlayerOuterInvisibleWallTriggerId(triggerId)) {
                releaseInvisibleWallLockSource(player, 'outer');
                return;
            }

            if (!state.roundLive) return;
            if (!safeIsAlive(player)) return;

            const playerId = mod.GetObjId(player);

            if (!isRestrictedTriggerForPlayer(triggerId, player)) return;

            markRestrictedTriggerActive(playerId, triggerId);
            startRestrictedCountdownIfNeeded(player);
            requestPhaseReconcile('OnPlayerEnterAreaTrigger restricted');
        });

        Events.OnPlayerExitAreaTrigger.subscribe((player: mod.Player, areaTrigger: mod.AreaTrigger) => {
            const triggerId = mod.GetObjId(areaTrigger);
            if (isPlayerInnerInvisibleWallTriggerId(triggerId)) {
                releaseInvisibleWallLockSource(player, 'inner');
                return;
            }

            if (isPlayerOuterInvisibleWallTriggerId(triggerId)) {
                activateInvisibleWallLock(player, 'outer', triggerId);
                return;
            }

            if (!state.roundLive) return;

            if (!isRestrictedAreaTriggerId(triggerId)) return;

            const playerId = mod.GetObjId(player);
            clearRestrictedTriggerActive(playerId, triggerId);
            clearRestrictedCountdownIfNoSourcesRemain(playerId);
            requestPhaseReconcile('OnPlayerExitAreaTrigger restricted');
        });

        Events.OnRayCastHit.subscribe((player: mod.Player, point: mod.Vector, normal: mod.Vector) => {
            handleSpectatorRaycastHit(player, point, normal);
        });

        Events.OnRayCastMissed.subscribe((player: mod.Player) => {
            handleSpectatorRaycastMissed(player);
        });

        eventsExt.OnPlayerSwitchTeam?.subscribe((player: mod.Player) => {
            handlePlayerTeamSwitch(player);
            requestPhaseReconcile('OnPlayerSwitchTeam');
        });

        logger.log('DEFUSE initialized', Logging.LogLevel.Info);
    }

    export function handleBombPickedUp(bomb: mod.Bomb, player: mod.Player): void {
        if (mod.GetObjId(bomb) !== BOMB_ID) return;
        objectives.handleBombPickedUp(bomb, player);
        announceObjective(mod.Message(mod.stringkeys.DefuseBombPickedUpNotice, player));
        playSfxForPlayer('bombEvent', player, 0.9);
        requestPhaseReconcile('OnBombPickedUp');
    }

    export function handleBombDropped(bomb: mod.Bomb, player: mod.Player): void {
        if (mod.GetObjId(bomb) !== BOMB_ID) return;
        objectives.handleBombDropped(bomb, player);
        announceObjective(mod.Message(mod.stringkeys.DefuseBombDroppedNotice, player));
        playSfx('bombEvent', 0.8);
        requestPhaseReconcile('OnBombDropped');
    }

    export function handleBombStateChanged(bomb: mod.Bomb, bombState: mod.BombState): void {
        if (mod.GetObjId(bomb) !== BOMB_ID) return;
        objectives.handleBombStateChanged(bomb, bombState);
        requestPhaseReconcile('OnBombStateChanged');
    }
}
