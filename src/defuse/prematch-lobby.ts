import { Events } from 'bf6-portal-utils/events/index.ts';
import { Timers } from 'bf6-portal-utils/timers/index.ts';

const PREMATCH_SWITCH_DEBOUNCE_MS = 200;
const PREMATCH_SWITCH_STABILIZE_MS = 350;

export type PrematchConfig = {
    playersPerTeam: number;
    readyupAreaTriggerId: number;
    team1ChangeTeamInteractId: number;
    team1ReadyInteractId: number;
    team2ChangeTeamInteractId: number;
    team2ReadyInteractId: number;
    onPrematchTeamSwitch?: (player: mod.Player) => void;
    onPrematchReadyChanged?: (player: mod.Player, ready: boolean) => void;
    onPrematchReadyAreaChanged?: (player: mod.Player, inside: boolean) => void;
};

export type PrematchSnapshot = {
    readyByPlayerId: Record<number, boolean>;
    canStart: boolean;
    startBlockedReason?: string;
};

type PrematchStartCheck = {
    canStart: boolean;
    blockedReason?: string;
};

export class PrematchLobby {
    private readyByPlayerId = new Map<number, boolean>();
    private inReadyAreaByPlayerId = new Map<number, boolean>();
    private switchLastHandledAtMsByPlayerId = new Map<number, number>();
    private lastSwitchAtMs = -Number.MAX_SAFE_INTEGER;
    private stabilizationSyncTimer: number | undefined;
    private active = true;

    public constructor(
        private readonly config: PrematchConfig,
        private readonly onCanStartChanged: (canStart: boolean, snapshot: PrematchSnapshot) => void
    ) {
        Events.OnPlayerInteract.subscribe((player: mod.Player, interactPoint: mod.InteractPoint) => {
            this.handleInteract(player, interactPoint);
        });

        Events.OnPlayerLeaveGame.subscribe((playerId: number) => {
            this.readyByPlayerId.delete(playerId);
            this.inReadyAreaByPlayerId.delete(playerId);
            this.notifyStateChanged();
        });
        Events.OnPlayerEnterAreaTrigger.subscribe((player: mod.Player, trigger: mod.AreaTrigger) => {
            if (!this.active) return;
            if (mod.GetObjId(trigger) !== this.config.readyupAreaTriggerId) return;
            this.inReadyAreaByPlayerId.set(mod.GetObjId(player), true);
            this.config.onPrematchReadyAreaChanged?.(player, true);
        });
        Events.OnPlayerExitAreaTrigger.subscribe((player: mod.Player, trigger: mod.AreaTrigger) => {
            if (!this.active) return;
            if (mod.GetObjId(trigger) !== this.config.readyupAreaTriggerId) return;
            this.inReadyAreaByPlayerId.set(mod.GetObjId(player), false);
            this.config.onPrematchReadyAreaChanged?.(player, false);
        });
    }

    public reset(): void {
        this.readyByPlayerId.clear();
        this.inReadyAreaByPlayerId.clear();
        this.switchLastHandledAtMsByPlayerId.clear();
        this.lastSwitchAtMs = -Number.MAX_SAFE_INTEGER;
        Timers.clearTimeout(this.stabilizationSyncTimer);
        this.stabilizationSyncTimer = undefined;
        this.active = true;
        this.notifyStateChanged();
    }

    public lock(): void {
        this.active = false;
        Timers.clearTimeout(this.stabilizationSyncTimer);
        this.stabilizationSyncTimer = undefined;
    }

    public sync(): void {
        this.notifyStateChanged();
    }

    public isReady(playerId: number): boolean {
        return this.readyByPlayerId.get(playerId) === true;
    }

    public isInReadyArea(playerId: number): boolean {
        return this.inReadyAreaByPlayerId.get(playerId) === true;
    }

    public getReadyCount(teamId: number): number {
        let count = 0;
        const players = mod.AllPlayers();

        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;
            const playerId = mod.GetObjId(player);
            if (mod.GetObjId(mod.GetTeam(player)) !== teamId) continue;
            if (this.readyByPlayerId.get(playerId) === true) count += 1;
        }

        return count;
    }

    public getReadySnapshot(): Record<number, boolean> {
        const out: Record<number, boolean> = {};
        for (const [playerId, ready] of this.readyByPlayerId.entries()) {
            out[playerId] = ready;
        }
        return out;
    }

    private notifyStateChanged(): void {
        const startCheck = this.getStartCheck();

        this.onCanStartChanged(startCheck.canStart, {
            readyByPlayerId: this.getReadySnapshot(),
            canStart: startCheck.canStart,
            startBlockedReason: startCheck.blockedReason,
        });
    }

    private scheduleStabilizationSync(remainingMs: number): void {
        if (this.stabilizationSyncTimer !== undefined) return;

        this.stabilizationSyncTimer = Timers.setTimeout(() => {
            this.stabilizationSyncTimer = undefined;
            if (!this.active) return;
            this.notifyStateChanged();
        }, Math.max(0, remainingMs + 10));
    }

    private isSwitchDebounced(playerId: number): boolean {
        const now = Date.now();
        const lastHandledAt = this.switchLastHandledAtMsByPlayerId.get(playerId) ?? -Number.MAX_SAFE_INTEGER;
        if (now - lastHandledAt < PREMATCH_SWITCH_DEBOUNCE_MS) return true;

        this.switchLastHandledAtMsByPlayerId.set(playerId, now);
        return false;
    }

    private getTeamPopulation(teamId: number): number {
        let count = 0;
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const candidate = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(candidate)) continue;
            if (mod.GetObjId(mod.GetTeam(candidate)) === teamId) count += 1;
        }
        return count;
    }

    private handleInteract(player: mod.Player, interactPoint: mod.InteractPoint): void {
        if (!this.active) return;
        if (!mod.IsPlayerValid(player)) return;

        const interactId = mod.GetObjId(interactPoint);
        const playerId = mod.GetObjId(player);
        const teamId = mod.GetObjId(mod.GetTeam(player));
        if (teamId !== 1 && teamId !== 2) return;
        if (mod.GetSoldierState(player, mod.SoldierStateBool.IsAISoldier)) return;

        const isSwitchInteract = interactId === this.config.team1ChangeTeamInteractId || interactId === this.config.team2ChangeTeamInteractId;
        const isReadyInteract = interactId === this.config.team1ReadyInteractId || interactId === this.config.team2ReadyInteractId;
        if (!isSwitchInteract && !isReadyInteract) return;

        if (isSwitchInteract) {
            if (this.isSwitchDebounced(playerId)) return;

            const nextTeamId = teamId === 1 ? 2 : 1;
            if (this.getTeamPopulation(nextTeamId) >= this.config.playersPerTeam) return;
            const nextTeam = mod.GetTeam(nextTeamId);
            mod.UndeployPlayer(player);
            mod.SetTeam(player, nextTeam);
            mod.SetRedeployTime(player, 0);
            this.readyByPlayerId.delete(playerId);
            this.lastSwitchAtMs = Date.now();
            this.config.onPrematchTeamSwitch?.(player);
            this.notifyStateChanged();
            return;
        }

        if (isReadyInteract) {
            const ready = !(this.readyByPlayerId.get(playerId) === true);
            this.readyByPlayerId.set(playerId, ready);
            this.config.onPrematchReadyChanged?.(player, ready);
            this.notifyStateChanged();
        }
    }

    public canStart(): boolean {
        return this.getStartCheck().canStart;
    }

    private pruneMissingPlayers(presentPlayerIds: Set<number>): void {
        for (const playerId of this.readyByPlayerId.keys()) {
            if (!presentPlayerIds.has(playerId)) this.readyByPlayerId.delete(playerId);
        }

        for (const playerId of this.inReadyAreaByPlayerId.keys()) {
            if (!presentPlayerIds.has(playerId)) this.inReadyAreaByPlayerId.delete(playerId);
        }
    }

    private getStartCheck(): PrematchStartCheck {
        const players = mod.AllPlayers();
        const presentPlayerIds = new Set<number>();
        let humanTotal = 0;
        let humanReadyTotal = 0;

        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player)) continue;
            const playerId = mod.GetObjId(player);
            const isAi = mod.GetSoldierState(player, mod.SoldierStateBool.IsAISoldier);
            const teamId = mod.GetObjId(mod.GetTeam(player));
            if (teamId !== 1 && teamId !== 2) continue;

            presentPlayerIds.add(playerId);

            if (isAi) {
                continue;
            }

            humanTotal += 1;

            if (this.readyByPlayerId.get(playerId) === true) {
                humanReadyTotal += 1;
            }
        }

        this.pruneMissingPlayers(presentPlayerIds);

        if (humanTotal < 1) {
            return { canStart: false, blockedReason: mod.stringkeys.DefusePrematchNeedHuman };
        }

        if (humanReadyTotal < humanTotal) {
            return { canStart: false };
        }

        const remainingSwitchStabilizeMs = PREMATCH_SWITCH_STABILIZE_MS - (Date.now() - this.lastSwitchAtMs);
        if (remainingSwitchStabilizeMs > 0) {
            this.scheduleStabilizationSync(remainingSwitchStabilizeMs);
            return { canStart: false };
        }

        Timers.clearTimeout(this.stabilizationSyncTimer);
        this.stabilizationSyncTimer = undefined;
        return { canStart: true };
    }
}
