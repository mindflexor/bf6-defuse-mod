import { Events } from 'bf6-portal-utils/events/index.ts';

export class DefuseScoreboard {
    private readonly scoresByPlayerId = new Map<number, DefuseScoreboard.Score>();
    private readonly countedDeathRoundByPlayerId = new Map<number, number>();

    public constructor(private readonly options: DefuseScoreboard.Options) {
        this.configureScoreboard();
        this.subscribe();
    }

    public publishAllPlayers(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            this.publishPlayer(mod.ValueInArray(players, i));
        }
    }

    public publishPlayer(player: mod.Player): void {
        const playerId = this.getPlayerId(player);
        if (playerId === undefined) return;

        this.writePlayerValues(player, this.getScore(playerId));
    }

    public recordDeath(player: mod.Player): void {
        if (!this.options.isLiveRound()) return;

        const playerId = this.getPlayerId(player);
        if (playerId === undefined) return;

        const roundId = this.options.getRoundId();
        if (this.countedDeathRoundByPlayerId.get(playerId) === roundId) return;

        this.countedDeathRoundByPlayerId.set(playerId, roundId);
        const score = this.getScore(playerId);
        score.deaths += 1;
        this.writePlayerValues(player, score);
    }

    public recordRevive(player: mod.Player): void {
        if (!this.options.isLiveRound()) return;

        const playerId = this.getPlayerId(player);
        if (playerId === undefined) return;

        const score = this.getScore(playerId);
        score.revives += 1;
        this.writePlayerValues(player, score);
    }

    private configureScoreboard(): void {
        mod.SetScoreboardType(mod.ScoreboardType.CustomTwoTeams);
        mod.SetScoreboardColumnWidths(160, 160, 160);
        mod.SetScoreboardColumnNames(
            mod.Message(mod.stringkeys.DefuseScoreboardKills),
            mod.Message(mod.stringkeys.DefuseScoreboardDeaths),
            mod.Message(mod.stringkeys.DefuseScoreboardRevives)
        );
    }

    private subscribe(): void {
        Events.OnPlayerEarnedKill.subscribe((killer: mod.Player, victim: mod.Player) => {
            if (!this.options.isLiveRound()) return;
            if (mod.Equals(killer, victim)) return;

            const killerId = this.getPlayerId(killer);
            if (killerId === undefined) return;

            const score = this.getScore(killerId);
            score.kills += 1;
            this.writePlayerValues(killer, score);
        });

        Events.OnPlayerDied.subscribe((player: mod.Player) => {
            this.recordDeath(player);
        });

        Events.OnRevived.subscribe((_revivedPlayer: mod.Player, revivingPlayer: mod.Player) => {
            this.recordRevive(revivingPlayer);
        });
    }

    private getScore(playerId: number): DefuseScoreboard.Score {
        const existing = this.scoresByPlayerId.get(playerId);
        if (existing) return existing;

        const score: DefuseScoreboard.Score = { kills: 0, deaths: 0, revives: 0 };
        this.scoresByPlayerId.set(playerId, score);
        return score;
    }

    private writePlayerValues(player: mod.Player, score: DefuseScoreboard.Score): void {
        if (!mod.IsPlayerValid(player)) return;
        mod.SetScoreboardPlayerValues(player, score.kills, score.deaths, score.revives);
    }

    private getPlayerId(player: mod.Player): number | undefined {
        try {
            if (!mod.IsPlayerValid(player)) return undefined;
            return mod.GetObjId(player);
        } catch {
            return undefined;
        }
    }
}

export namespace DefuseScoreboard {
    export type Options = {
        getRoundId: () => number;
        isLiveRound: () => boolean;
    };

    export type Score = {
        kills: number;
        deaths: number;
        revives: number;
    };
}
