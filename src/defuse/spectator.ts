import { Timers } from 'bf6-portal-utils/timers/index.ts';

type SpectatorCallbacks = {
    getSpectatorAnchorPosition: (teamId: number) => mod.Vector | undefined;
    getSpectatorSpawnHqId: (teamId: number) => number;
    getCameraIdsForTeam: (teamId: number) => number[];
    getFixedCamera: (cameraId: number) => mod.FixedCamera | undefined;
    isLiveRound: () => boolean;
    enqueueNormalWork?: (name: string, run: () => void) => void;
    onCameraChanged?: (playerId: number, cameraId?: number, cameraIndex?: number, cameraCount?: number) => void;
};

const SPAWN_READY_CHECK_DELAY_MS = 50;
const SPAWN_READY_MAX_ATTEMPTS = 12;
const SPECTATOR_ANCHOR_RETRY_DELAY_MS = 600;
const SPECTATOR_ANCHOR_MAX_ATTEMPTS = 8;
const SPECTATOR_CAMERA_RETRY_DELAYS_MS = [50, 150, 300];
const SPECTATOR_FORCE_DEPLOY_DELAY_MS = 100;
const SPECTATOR_DEPLOY_RETRY_DELAYS_MS = [300, 600, 1000];
const SPECTATOR_INVENTORY_STRIP_RETRY_DELAYS_MS = [100, 300, 600];
const SPECTATOR_CAMERA_CYCLE_DEBOUNCE_MS = 350;
type SpectatorCycleDirection = -1 | 1;
const SPECTATOR_RESTRICTED_INPUTS: mod.RestrictedInputs[] = [
    mod.RestrictedInputs.MoveForwardBack,
    mod.RestrictedInputs.MoveLeftRight,
    mod.RestrictedInputs.FireWeapon,
    mod.RestrictedInputs.Reload,
    mod.RestrictedInputs.Interact,
    mod.RestrictedInputs.Prone,
    mod.RestrictedInputs.Crouch,
    mod.RestrictedInputs.Sprint,
    mod.RestrictedInputs.CycleFire,
    mod.RestrictedInputs.CyclePrimary,
    mod.RestrictedInputs.SelectPrimary,
    mod.RestrictedInputs.SelectSecondary,
    mod.RestrictedInputs.SelectMelee,
    mod.RestrictedInputs.SelectThrowable,
    mod.RestrictedInputs.Zoom,
    mod.RestrictedInputs.CameraPitch,
    mod.RestrictedInputs.CameraYaw,
];
const SPECTATOR_CLEAR_RESTRICTED_INPUTS: mod.RestrictedInputs[] = [
    ...SPECTATOR_RESTRICTED_INPUTS,
    mod.RestrictedInputs.Jump,
    mod.RestrictedInputs.SelectCharacterGadget,
    mod.RestrictedInputs.SelectOpenGadget,
];
const SPECTATOR_STRIP_REMOVE_SLOTS: mod.InventorySlots[] = [
    mod.InventorySlots.PrimaryWeapon,
    mod.InventorySlots.SecondaryWeapon,
    mod.InventorySlots.Throwable,
    mod.InventorySlots.ClassGadget,
    mod.InventorySlots.GadgetOne,
    mod.InventorySlots.GadgetTwo,
    mod.InventorySlots.MiscGadget,
    mod.InventorySlots.MeleeWeapon,
    mod.InventorySlots.Callins,
];

export class SpectatorManager {
    private dead = new Set<number>();
    private deadPlayerRefByPlayerId = new Map<number, mod.Player>();
    private teamIdByPlayerId = new Map<number, number>();
    private deadOrderByTeamId = new Map<number, number[]>();
    private spawnTokenByPlayerId = new Map<number, number>();
    private settledPlayerIds = new Set<number>();
    private appliedCameraIdByPlayerId = new Map<number, number>();
    private cameraRetriesScheduledTokenByPlayerId = new Map<number, number>();
    private lastCameraCycleAtMsByPlayerId = new Map<number, number>();
    private jumpActiveByPlayerId = new Map<number, boolean>();
    private readonly modExt = mod as unknown as {
        SetDefaultSpawnPointForPlayer?: (player: mod.Player, spawner: mod.Object) => void;
    };

    public constructor(private readonly callbacks: SpectatorCallbacks) {}

    public destroy(): void {
        this.clearRound();
    }

    public clearRound(undeployDeadSpectators = false): void {
        for (const player of this.deadPlayerRefByPlayerId.values()) {
            if (!mod.IsPlayerValid(player)) continue;
            this.clearSpectatorRestrictions(player);
            this.restoreCamera(player);
            if (undeployDeadSpectators) {
                try {
                    mod.UndeployPlayer(player);
                } catch {
                    /* ignore runtime API failures */
                }
            }
        }

        for (const playerId of this.deadPlayerRefByPlayerId.keys()) {
            this.callbacks.onCameraChanged?.(playerId);
        }

        this.dead.clear();
        this.deadPlayerRefByPlayerId.clear();
        this.teamIdByPlayerId.clear();
        this.deadOrderByTeamId.clear();
        this.spawnTokenByPlayerId.clear();
        this.settledPlayerIds.clear();
        this.appliedCameraIdByPlayerId.clear();
        this.cameraRetriesScheduledTokenByPlayerId.clear();
        this.lastCameraCycleAtMsByPlayerId.clear();
        this.jumpActiveByPlayerId.clear();
    }

    public suspendCameraFollow(): void {
        this.appliedCameraIdByPlayerId.clear();
        this.cameraRetriesScheduledTokenByPlayerId.clear();
        this.lastCameraCycleAtMsByPlayerId.clear();
        this.jumpActiveByPlayerId.clear();
    }

    public isDeadSpectator(playerId: number): boolean {
        return this.dead.has(playerId);
    }

    public getDeadCount(): number {
        return this.dead.size;
    }

    public getDeadOrderForTeam(teamId: number): number[] {
        return [...(this.deadOrderByTeamId.get(teamId) ?? [])];
    }

    public getControllerIdForTeam(teamId: number): number | undefined {
        return this.deadOrderByTeamId.get(teamId)?.[0];
    }

    public markPending(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        if (this.dead.has(playerId)) return;

        const teamId = this.getTeamId(player);
        this.teamIdByPlayerId.set(playerId, teamId);
        this.addDeadToTeamOrder(teamId, playerId);
    }

    public clearPending(playerId: number): void {
        if (this.dead.has(playerId)) return;

        const teamId = this.teamIdByPlayerId.get(playerId);
        this.teamIdByPlayerId.delete(playerId);
        if (teamId !== undefined) this.removeDeadFromTeamOrder(teamId, playerId);
    }

    public clearPlayer(playerId: number): void {
        const teamId = this.teamIdByPlayerId.get(playerId);
        const player = this.deadPlayerRefByPlayerId.get(playerId);
        if (player && mod.IsPlayerValid(player)) {
            this.clearSpectatorRestrictions(player);
            this.restoreCamera(player);
        }

        this.dead.delete(playerId);
        this.deadPlayerRefByPlayerId.delete(playerId);
        this.teamIdByPlayerId.delete(playerId);
        if (teamId !== undefined) this.removeDeadFromTeamOrder(teamId, playerId);
        this.spawnTokenByPlayerId.delete(playerId);
        this.settledPlayerIds.delete(playerId);
        this.appliedCameraIdByPlayerId.delete(playerId);
        this.cameraRetriesScheduledTokenByPlayerId.delete(playerId);
        this.lastCameraCycleAtMsByPlayerId.delete(playerId);
        this.jumpActiveByPlayerId.delete(playerId);
        this.callbacks.onCameraChanged?.(playerId);
    }

    public markDead(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        const teamId = this.getTeamId(player);
        this.dead.add(playerId);
        this.deadPlayerRefByPlayerId.set(playerId, player);
        this.teamIdByPlayerId.set(playerId, teamId);
        this.addDeadToTeamOrder(teamId, playerId);
        this.settledPlayerIds.delete(playerId);
        this.appliedCameraIdByPlayerId.delete(playerId);
        this.cameraRetriesScheduledTokenByPlayerId.delete(playerId);
        this.lastCameraCycleAtMsByPlayerId.delete(playerId);
        this.jumpActiveByPlayerId.delete(playerId);
    }

    public handleUndeployed(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        if (!this.callbacks.isLiveRound()) return;
        if (!this.dead.has(playerId)) return;
        this.forceSpawnSpectator(player, this.nextSpawnToken(playerId));
    }

    public handleDeployed(player: mod.Player): void {
        const playerId = mod.GetObjId(player);
        if (!this.callbacks.isLiveRound()) return;
        if (!this.dead.has(playerId)) return;
        const token = this.spawnTokenByPlayerId.get(playerId) ?? this.nextSpawnToken(playerId);
        this.activatePostDeployCamera(player, token);
        this.waitForSpectatorSpawnReady(player, token, 0);
    }

    public pollJumpCycle(player: mod.Player, onCycle: (teamId: number, direction: SpectatorCycleDirection) => void): void {
        const playerId = mod.GetObjId(player);
        if (!this.callbacks.isLiveRound()) return;
        if (!this.dead.has(playerId)) return;
        if (!this.settledPlayerIds.has(playerId)) return;

        let jumping = false;
        try {
            jumping = mod.GetSoldierState(player, mod.SoldierStateBool.IsJumping) === true;
        } catch {
            this.jumpActiveByPlayerId.delete(playerId);
            return;
        }

        const wasJumping = this.jumpActiveByPlayerId.get(playerId) === true;
        this.jumpActiveByPlayerId.set(playerId, jumping);
        if (!jumping || wasJumping) return;

        const now = Date.now();
        const lastCycleAt = this.lastCameraCycleAtMsByPlayerId.get(playerId) ?? 0;
        if (now - lastCycleAt < SPECTATOR_CAMERA_CYCLE_DEBOUNCE_MS) return;
        this.lastCameraCycleAtMsByPlayerId.set(playerId, now);

        const teamId = this.teamIdByPlayerId.get(playerId) ?? this.getTeamId(player);
        onCycle(teamId, 1);
    }

    private getTeamId(player: mod.Player): number {
        return mod.GetObjId(mod.GetTeam(player));
    }

    private getDeadOrder(teamId: number): number[] {
        let order = this.deadOrderByTeamId.get(teamId);
        if (!order) {
            order = [];
            this.deadOrderByTeamId.set(teamId, order);
        }

        return order;
    }

    private addDeadToTeamOrder(teamId: number, playerId: number): void {
        const order = this.getDeadOrder(teamId);
        if (!order.includes(playerId)) order.push(playerId);
    }

    private removeDeadFromTeamOrder(teamId: number, playerId: number): void {
        const order = this.deadOrderByTeamId.get(teamId);
        if (!order) return;
        this.deadOrderByTeamId.set(teamId, order.filter((id) => id !== playerId));
    }

    private nextSpawnToken(playerId: number): number {
        const token = (this.spawnTokenByPlayerId.get(playerId) ?? 0) + 1;
        this.spawnTokenByPlayerId.set(playerId, token);
        return token;
    }

    private isCurrentSpawnToken(playerId: number, token: number): boolean {
        return this.spawnTokenByPlayerId.get(playerId) === token;
    }

    private queueOrRun(name: string, run: () => void): void {
        if (this.callbacks.enqueueNormalWork) {
            this.callbacks.enqueueNormalWork(name, run);
            return;
        }

        run();
    }

    private forceSpawnSpectator(player: mod.Player, token: number): void {
        this.scheduleSpectatorDeploy(player, token, SPECTATOR_FORCE_DEPLOY_DELAY_MS);

        for (const delayMs of SPECTATOR_DEPLOY_RETRY_DELAYS_MS) {
            Timers.setTimeout(() => {
                if (!this.isCurrentDeadSpectator(player, token)) return;
                if (this.safeIsAlive(player)) {
                    this.activatePostDeployCamera(player, token);
                    return;
                }

                this.deploySpectator(player, token);
            }, delayMs);
        }
    }

    private scheduleSpectatorDeploy(player: mod.Player, token: number, delayMs: number): void {
        Timers.setTimeout(() => this.deploySpectator(player, token), delayMs);
    }

    private deploySpectator(player: mod.Player, token: number): void {
        if (!this.isCurrentDeadSpectator(player, token)) return;

        const playerId = mod.GetObjId(player);
        const teamId = this.teamIdByPlayerId.get(playerId) ?? this.getTeamId(player);
        const hqId = this.callbacks.getSpectatorSpawnHqId(teamId);

        try {
            const hq = mod.GetHQ(hqId) as unknown as mod.Object;
            this.modExt.SetDefaultSpawnPointForPlayer?.(player, hq);
        } catch {
            /* ignore runtime API failures */
        }

        this.ensureSpectatorDeploy(player, true);
        this.waitForSpectatorSpawnReady(player, token, 0);
    }

    private activatePostDeployCamera(player: mod.Player, token: number): void {
        if (!this.isCurrentDeadSpectator(player, token)) return;
        if (!this.safeIsAlive(player)) return;

        this.teleportToSpectatorAnchorWithRetries(player, token, 0);
        this.applyAssignedCameraForPlayer(player);
        this.disableSpectatorDeploy(player);
        this.scheduleCameraRetries(player, token);
    }

    private isCurrentDeadSpectator(player: mod.Player, token: number): boolean {
        const playerId = mod.GetObjId(player);
        if (!this.callbacks.isLiveRound()) return false;
        if (!this.dead.has(playerId)) return false;
        if (!this.isCurrentSpawnToken(playerId, token)) return false;
        return mod.IsPlayerValid(player);
    }

    private ensureSpectatorDeploy(player: mod.Player, forceDeploy: boolean): void {
        try {
            mod.EnablePlayerDeploy(player, true);
            if (forceDeploy || !this.safeIsAlive(player)) {
                mod.DeployPlayer(player);
            }
        } catch {
            /* ignore runtime API failures */
        }
    }

    private disableSpectatorDeploy(player: mod.Player): void {
        try {
            mod.EnablePlayerDeploy(player, false);
        } catch {
            /* ignore runtime API failures */
        }
    }

    private safeIsAlive(player: mod.Player): boolean {
        try {
            return mod.GetSoldierState(player, mod.SoldierStateBool.IsAlive) === true;
        } catch {
            return false;
        }
    }

    private setSpectatorRestrictions(player: mod.Player): void {
        for (const input of SPECTATOR_RESTRICTED_INPUTS) {
            try {
                mod.EnableInputRestriction(player, input, true);
            } catch {
                /* ignore runtime API failures */
            }
        }

        try {
            mod.EnableInputRestriction(player, mod.RestrictedInputs.Jump, false);
            mod.EnableInputRestriction(player, mod.RestrictedInputs.SelectCharacterGadget, false);
            mod.EnableInputRestriction(player, mod.RestrictedInputs.SelectOpenGadget, false);
        } catch {
            /* ignore runtime API failures */
        }
    }

    private clearSpectatorRestrictions(player: mod.Player): void {
        for (const input of SPECTATOR_CLEAR_RESTRICTED_INPUTS) {
            try {
                mod.EnableInputRestriction(player, input, false);
            } catch {
                /* ignore runtime API failures */
            }
        }
    }

    private stripSpectatorInventory(player: mod.Player): void {
        for (const slot of SPECTATOR_STRIP_REMOVE_SLOTS) {
            try {
                mod.RemoveEquipment(player, slot);
            } catch {
                /* ignore runtime API failures */
            }
        }
    }

    private stripSpectatorInventoryWithRetries(player: mod.Player, token: number): void {
        this.stripSpectatorInventory(player);

        for (const delayMs of SPECTATOR_INVENTORY_STRIP_RETRY_DELAYS_MS) {
            Timers.setTimeout(() => {
                if (!this.isCurrentDeadSpectator(player, token)) return;
                if (!this.settledPlayerIds.has(mod.GetObjId(player))) return;
                this.stripSpectatorInventory(player);
            }, delayMs);
        }
    }

    private teleportToSpectatorAnchor(player: mod.Player): boolean {
        const playerId = mod.GetObjId(player);
        const teamId = this.teamIdByPlayerId.get(playerId) ?? this.getTeamId(player);
        const anchor = this.callbacks.getSpectatorAnchorPosition(teamId);
        if (!anchor) return false;

        try {
            mod.Teleport(player, anchor, 0);
            return true;
        } catch {
            return false;
        }
    }

    private restoreCamera(player: mod.Player): void {
        try {
            mod.SetCameraTypeForPlayer(player, mod.Cameras.FirstPerson);
        } catch {
            /* ignore runtime API failures */
        }
    }

    private applyAssignedCameraForPlayer(player: mod.Player): boolean {
        const playerId = mod.GetObjId(player);
        const teamId = this.teamIdByPlayerId.get(playerId) ?? this.getTeamId(player);
        const cameraIds = this.callbacks.getCameraIdsForTeam(teamId);
        if (!cameraIds.length) {
            this.callbacks.onCameraChanged?.(playerId);
            return false;
        }

        const cameraId = cameraIds[0];

        try {
            if (!this.callbacks.getFixedCamera(cameraId)) return false;
            if (this.appliedCameraIdByPlayerId.get(playerId) !== cameraId) {
                mod.SetCameraTypeForPlayer(player, mod.Cameras.Fixed, cameraId);
                this.appliedCameraIdByPlayerId.set(playerId, cameraId);
                this.callbacks.onCameraChanged?.(playerId, cameraId, 0, 1);
            }

            return true;
        } catch {
            return false;
        }
    }

    private setupSettledSpectator(player: mod.Player, token: number): void {
        const playerId = mod.GetObjId(player);
        if (this.settledPlayerIds.has(playerId)) return;
        this.settledPlayerIds.add(playerId);

        this.queueOrRun(`spectator restrictions P-${playerId}`, () => {
            if (!this.isCurrentDeadSpectator(player, token)) return;
            this.setSpectatorRestrictions(player);
        });

        this.queueOrRun(`spectator strip inventory P-${playerId}`, () => {
            if (!this.isCurrentDeadSpectator(player, token)) return;
            this.stripSpectatorInventoryWithRetries(player, token);
        });
    }

    private teleportToSpectatorAnchorWithRetries(player: mod.Player, token: number, attempt: number): void {
        if (!this.isCurrentDeadSpectator(player, token)) return;
        if (this.teleportToSpectatorAnchor(player)) return;
        if (attempt >= SPECTATOR_ANCHOR_MAX_ATTEMPTS) return;

        Timers.setTimeout(() => {
            this.teleportToSpectatorAnchorWithRetries(player, token, attempt + 1);
        }, SPECTATOR_ANCHOR_RETRY_DELAY_MS);
    }

    private waitForSpectatorSpawnReady(player: mod.Player, token: number, attempt: number): void {
        if (!this.isCurrentDeadSpectator(player, token)) return;

        const alive = this.safeIsAlive(player);
        if (!alive) {
            if (attempt >= SPAWN_READY_MAX_ATTEMPTS) return;
            Timers.setTimeout(
                () => this.waitForSpectatorSpawnReady(player, token, attempt + 1),
                SPAWN_READY_CHECK_DELAY_MS
            );
            return;
        }

        this.activatePostDeployCamera(player, token);
        this.setupSettledSpectator(player, token);
    }

    private scheduleCameraRetries(player: mod.Player, token: number): void {
        const playerId = mod.GetObjId(player);
        if (this.cameraRetriesScheduledTokenByPlayerId.get(playerId) === token) return;
        this.cameraRetriesScheduledTokenByPlayerId.set(playerId, token);

        for (const delayMs of SPECTATOR_CAMERA_RETRY_DELAYS_MS) {
            Timers.setTimeout(() => {
                if (!this.isCurrentDeadSpectator(player, token)) return;
                if (!this.settledPlayerIds.has(mod.GetObjId(player))) return;
                this.applyAssignedCameraForPlayer(player);
            }, delayMs);
        }
    }
}
