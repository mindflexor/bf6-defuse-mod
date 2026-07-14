import { Events } from 'bf6-portal-utils/events/index.ts';
import { Logging } from 'bf6-portal-utils/logging/index.ts';

export type BombLifecycleState =
    | 'unspawned'
    | 'spawned'
    | 'carried'
    | 'dropped'
    | 'planting'
    | 'planted'
    | 'defusing'
    | 'completed'
    | 'resetting';

export type DefuseSite = 'A' | 'B';

export type DefuseObjectiveSnapshot = {
    bombState: BombLifecycleState;
    bombCarrierPlayerId?: number;
    armedSite?: DefuseSite;
    armedMcomId?: number;
};

type DefuseObjectiveCallbacks = {
    onStateChanged: (snapshot: DefuseObjectiveSnapshot) => void;
    onArmed: (site: DefuseSite, mcomId: number) => void;
    onDefused: (site: DefuseSite, mcomId: number) => void;
    onDestroyed: (site: DefuseSite, mcomId: number) => void;
};

export class DefuseObjectives {
    private bomb?: mod.Bomb;
    private readonly mcomById = new Map<number, mod.MCOM>();
    private readonly siteByMcomId = new Map<number, DefuseSite>();
    private active = false;
    private attackingTeamId?: number;
    private snapshot: DefuseObjectiveSnapshot = { bombState: 'unspawned' };

    public constructor(
        private readonly logger: Logging,
        private readonly config: DefuseObjectives.Config,
        private readonly callbacks: DefuseObjectiveCallbacks
    ) {
        this.siteByMcomId.set(config.mcomAId, 'A');
        this.siteByMcomId.set(config.mcomBId, 'B');

        Events.OnMCOMArmed.subscribe((mcom: mod.MCOM) => this.handleMcomArmed(mcom));
        Events.OnMCOMDefused.subscribe((mcom: mod.MCOM) => this.handleMcomDefused(mcom));
        Events.OnMCOMDestroyed.subscribe((mcom: mod.MCOM) => this.handleMcomDestroyed(mcom));
    }

    public validateAndResolve(): boolean {
        let valid = true;

        try {
            this.bomb = mod.GetBomb(this.config.bombId);
            if (!this.bomb) throw new Error('Bomb resolver returned no object');
        } catch {
            this.logger.log(`Missing Bomb ObjId ${this.config.bombId}`, Logging.LogLevel.Error);
            valid = false;
        }

        for (const [site, mcomId] of [
            ['A', this.config.mcomAId],
            ['B', this.config.mcomBId],
        ] as const) {
            try {
                const mcom = mod.GetMCOM(mcomId);
                if (!mcom) throw new Error('M-COM resolver returned no object');
                this.mcomById.set(mcomId, mcom);
            } catch {
                this.logger.log(`Missing M-COM ${site} ObjId ${mcomId}`, Logging.LogLevel.Error);
                valid = false;
            }
        }

        return valid;
    }

    public prepareRound(attackingTeamId: number): void {
        this.active = false;
        this.attackingTeamId = attackingTeamId;
        this.snapshot = { bombState: 'unspawned' };

        const attackingTeam = mod.GetTeam(attackingTeamId);
        const defendingTeam = mod.GetTeam(attackingTeamId === 1 ? 2 : 1);

        if (this.bomb) {
            mod.SetBombTeam(this.bomb, attackingTeam);
            mod.SetBombWorldIconGlobalVisibility(this.bomb, false);
            mod.ForceBombReset(this.bomb);
            mod.ForceBombUnspawn(this.bomb);
        }

        for (const mcom of this.mcomById.values()) {
            mod.SetMCOMOwner(mcom, defendingTeam);
            mod.SetMCOMArmType(mcom, mod.MCOMArmType.Bomb);
            mod.SetMCOMFuseTime(mcom, this.config.fuseSeconds);
            mod.EnableGameModeObjective(mcom, false);
        }

        this.publish();
    }

    public beginLiveRound(): void {
        this.active = true;
        this.snapshot = { bombState: 'spawned' };

        for (const mcom of this.mcomById.values()) {
            mod.EnableGameModeObjective(mcom, true);
        }

        if (this.bomb) {
            mod.ForceBombReset(this.bomb);
            mod.ForceBombSpawn(this.bomb);
        }

        this.publish();
    }

    public finishRound(): void {
        this.active = false;

        for (const mcom of this.mcomById.values()) {
            mod.EnableGameModeObjective(mcom, false);
        }

        if (this.bomb) {
            mod.ForceBombReset(this.bomb);
            mod.ForceBombUnspawn(this.bomb);
        }

        this.snapshot = { bombState: 'unspawned' };
        this.publish();
    }

    public handleBombPickedUp(bomb: mod.Bomb, player: mod.Player): void {
        if (!this.active || mod.GetObjId(bomb) !== this.config.bombId) return;
        if (mod.GetObjId(mod.GetTeam(player)) !== this.attackingTeamId) {
            mod.ForceBombDrop(bomb);
            this.logger.log(`Rejected defender Bomb pickup by P-${mod.GetObjId(player)}`, Logging.LogLevel.Warning);
            return;
        }
        this.snapshot.bombState = 'carried';
        this.snapshot.bombCarrierPlayerId = mod.GetObjId(player);
        this.publish();
    }

    public handleBombDropped(bomb: mod.Bomb, player: mod.Player): void {
        if (!this.active || mod.GetObjId(bomb) !== this.config.bombId) return;
        if (this.snapshot.bombCarrierPlayerId === mod.GetObjId(player)) {
            this.snapshot.bombCarrierPlayerId = undefined;
        }
        this.snapshot.bombState = 'dropped';
        this.publish();
    }

    public handleBombStateChanged(bomb: mod.Bomb, bombState: mod.BombState): void {
        if (mod.GetObjId(bomb) !== this.config.bombId) return;

        switch (bombState) {
            case mod.BombState.Carried:
                this.snapshot.bombState = 'carried';
                break;
            case mod.BombState.Dropped:
                this.snapshot.bombState = 'dropped';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
            case mod.BombState.Planting:
                this.snapshot.bombState = 'planting';
                break;
            case mod.BombState.Planted:
                this.snapshot.bombState = 'planted';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
            case mod.BombState.Defusing:
                this.snapshot.bombState = 'defusing';
                break;
            case mod.BombState.ObjectiveCompleted:
                this.snapshot.bombState = 'completed';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
            case mod.BombState.Resetting:
                this.snapshot.bombState = 'resetting';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
            case mod.BombState.Spawned:
                this.snapshot.bombState = 'spawned';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
            case mod.BombState.Inactive:
            case mod.BombState.Unspawned:
                this.snapshot.bombState = 'unspawned';
                this.snapshot.bombCarrierPlayerId = undefined;
                break;
        }

        this.publish();
    }

    public handlePlayerLeft(playerId: number): void {
        if (!this.active || this.snapshot.armedMcomId !== undefined) return;
        if (this.snapshot.bombCarrierPlayerId !== playerId) return;

        this.snapshot.bombCarrierPlayerId = undefined;
        this.snapshot.bombState = 'resetting';
        this.publish();

        if (this.bomb) {
            mod.ForceBombReset(this.bomb);
            mod.ForceBombSpawn(this.bomb);
        }
    }

    public isArmed(): boolean {
        return this.snapshot.armedMcomId !== undefined;
    }

    public getSnapshot(): DefuseObjectiveSnapshot {
        return { ...this.snapshot };
    }

    private handleMcomArmed(mcom: mod.MCOM): void {
        if (!this.active || this.snapshot.armedMcomId !== undefined) return;
        const mcomId = mod.GetObjId(mcom);
        const site = this.siteByMcomId.get(mcomId);
        if (!site) return;

        this.snapshot.armedMcomId = mcomId;
        this.snapshot.armedSite = site;
        this.snapshot.bombState = 'planted';
        this.snapshot.bombCarrierPlayerId = undefined;

        for (const [otherId, otherMcom] of this.mcomById.entries()) {
            if (otherId !== mcomId) mod.EnableGameModeObjective(otherMcom, false);
        }

        this.publish();
        this.callbacks.onArmed(site, mcomId);
    }

    private handleMcomDefused(mcom: mod.MCOM): void {
        if (!this.active) return;
        const mcomId = mod.GetObjId(mcom);
        const site = this.siteByMcomId.get(mcomId);
        if (!site || this.snapshot.armedMcomId !== mcomId) return;
        this.snapshot.bombState = 'completed';
        this.publish();
        this.callbacks.onDefused(site, mcomId);
    }

    private handleMcomDestroyed(mcom: mod.MCOM): void {
        if (!this.active) return;
        const mcomId = mod.GetObjId(mcom);
        const site = this.siteByMcomId.get(mcomId);
        if (!site || this.snapshot.armedMcomId !== mcomId) return;
        this.snapshot.bombState = 'completed';
        this.publish();
        this.callbacks.onDestroyed(site, mcomId);
    }

    private publish(): void {
        this.callbacks.onStateChanged(this.getSnapshot());
    }
}

export namespace DefuseObjectives {
    export type Config = {
        bombId: number;
        mcomAId: number;
        mcomBId: number;
        fuseSeconds: number;
    };
}
