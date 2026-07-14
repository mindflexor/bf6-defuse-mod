import { WinCondition } from './types.ts';

export class DefuseRound {
    private ended = false;

    public markEnded(): void {
        this.ended = true;
    }

    public get hasEnded(): boolean {
        return this.ended;
    }

    public static isDefenderWinCondition(win: WinCondition): boolean {
        return (
            win === WinCondition.McomDefused ||
            win === WinCondition.AttackersEliminated ||
            win === WinCondition.TimeExpired ||
            win === WinCondition.Forfeit
        );
    }
}
