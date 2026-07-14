import { SolidUI } from 'bf6-portal-utils/solid-ui/index.ts';
import { UI } from 'bf6-portal-utils/ui/index.ts';
import { UIContainer } from 'bf6-portal-utils/ui/components/container/index.ts';
import { UIText } from 'bf6-portal-utils/ui/components/text/index.ts';

import { WinCondition, type DefuseState, type UnitName } from './types.ts';

const MAX_ROUNDS = 6;
const COLOR_TEAM_1 = mod.CreateVector(0.1, 0.55, 1);
const COLOR_TEAM_2 = mod.CreateVector(1, 72 / 255, 58 / 255);
const COLOR_READY = mod.CreateVector(0.48, 1, 0.34);
const COLOR_PANEL = mod.CreateVector(0.02, 0.03, 0.035);

export class PlayerUI {
    private static readonly players = new Map<number, PlayerUI>();
    private static readonly playerRefs = new Map<number, mod.Player>();
    private static gameState: DefuseState;

    public static setGameState(gameState: DefuseState): void {
        this.gameState = gameState;
    }

    public static observePlayer(player: mod.Player): void {
        if (mod.IsPlayerValid(player)) this.playerRefs.set(mod.GetObjId(player), player);
    }

    public static handlePlayerJoin(player: mod.Player): void {
        if (!mod.IsPlayerValid(player)) return;
        const id = mod.GetObjId(player);
        this.observePlayer(player);
        if (this.isAi(player)) return;
        this.players.get(id)?.destroy();
        this.players.set(id, new PlayerUI(player));
    }

    public static ensureForAllHumans(): void {
        const players = mod.AllPlayers();
        for (let i = 0; i < mod.CountOf(players); i += 1) {
            const player = mod.ValueInArray(players, i);
            if (!mod.IsPlayerValid(player) || this.isAi(player)) continue;
            const id = mod.GetObjId(player);
            this.observePlayer(player);
            if (!this.players.has(id)) this.players.set(id, new PlayerUI(player));
        }
    }

    public static rebuildForAllHumans(): void {
        for (const playerUi of this.players.values()) playerUi.destroy();
        this.players.clear();
        this.playerRefs.clear();
        this.ensureForAllHumans();
    }

    public static handlePlayerLeave(playerId: number): void {
        this.players.get(playerId)?.destroy();
        this.players.delete(playerId);
        this.playerRefs.delete(playerId);
    }

    public static hideRoundTransitionForAll(): void {
        this.ensureForAllHumans();
    }

    private static isAi(player: mod.Player): boolean {
        try {
            return mod.GetSoldierState(player, mod.SoldierStateBool.IsAISoldier) === true;
        } catch {
            return false;
        }
    }

    private readonly elements: UI.Element[] = [];
    private readonly playerId: number;

    private constructor(private readonly player: mod.Player) {
        this.playerId = mod.GetObjId(player);
        this.buildPrematch();
        this.buildTopHud();
        this.buildBottomHud();
        this.buildAnnouncement();
        this.buildSpectatorHud();
        this.buildRestrictedAreaHud();
    }

    private get unit(): UnitName {
        return mod.GetObjId(mod.GetTeam(this.player)) === 2 ? 'Bravo' : 'Alpha';
    }

    private get roleKey(): string {
        void PlayerUI.gameState.uiRevision;
        return PlayerUI.gameState.attackingUnitName === this.unit ? mod.stringkeys.DefuseAttack : mod.stringkeys.DefuseDefend;
    }

    private formatClock(): mod.Message {
        void PlayerUI.gameState.uiTick;
        const seconds = Math.max(0, Math.floor(PlayerUI.gameState.clock));
        return mod.Message(mod.stringkeys.DefuseClock, Math.floor(seconds / 60), Math.floor((seconds % 60) / 10), seconds % 10);
    }

    private aliveCount(unit: UnitName): number {
        void PlayerUI.gameState.uiRevision;
        return PlayerUI.gameState.aliveCombatCountByUnit[unit];
    }

    private bombStatus(): mod.Message {
        void PlayerUI.gameState.uiRevision;
        const state = PlayerUI.gameState;
        if (state.armedSite) return mod.Message(mod.stringkeys.DefuseBombArmed, state.armedSite, state.bombFuseTimeLeft);
        if (state.bombCarrierPlayerId === this.playerId) return mod.Message(mod.stringkeys.DefuseYouHaveBomb);
        if (state.bombCarrierPlayerId !== undefined) return mod.Message(mod.stringkeys.DefuseBombCarried);
        if (state.bombState === 'dropped') return mod.Message(mod.stringkeys.DefuseBombDropped);
        if (state.bombState === 'spawned') return mod.Message(mod.stringkeys.DefuseBombAvailable);
        return mod.Message(mod.stringkeys.DefuseBombInactive);
    }

    private roundResult(): mod.Message {
        const state = PlayerUI.gameState;
        if (!state.winningUnitName || !state.winCondition) return mod.Message(mod.stringkeys.DefuseMatchDraw);
        return mod.Message(
            mod.stringkeys.DefuseRoundEnd,
            state.winningUnitName === 'Alpha' ? mod.stringkeys.Text_Team_1 : mod.stringkeys.Text_Team_2,
            this.winConditionKey(state.winCondition)
        );
    }

    private winConditionKey(condition: WinCondition): string {
        switch (condition) {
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
        }
    }

    private buildPrematch(): void {
        const visible = () => PlayerUI.gameState.phase === 'prematch' && !PlayerUI.gameState.gameEnded;
        const root = SolidUI.h(UIContainer, {
            x: -700,
            y: -120,
            width: 330,
            height: 300,
            anchor: mod.UIAnchor.Center,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.58,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(root, 28, 300, 36, () => mod.Message(mod.stringkeys.DefuseModeName), 26, () => UI.COLORS.WHITE, visible);
        this.addText(root, 78, 300, 28, () => mod.Message(mod.stringkeys.PreMatch), 18, () => UI.COLORS.BF_GREY_1, visible);
        this.addText(
            root,
            126,
            300,
            44,
            () => mod.Message(PlayerUI.gameState.prematchReadyByPlayerId[this.playerId] ? mod.stringkeys.Ready : mod.stringkeys.NotReady),
            32,
            () => (PlayerUI.gameState.prematchReadyByPlayerId[this.playerId] ? COLOR_READY : COLOR_TEAM_2),
            visible
        );
        this.addText(
            root,
            194,
            300,
            24,
            () => mod.Message(mod.stringkeys.DefusePrematchCounts, PlayerUI.gameState.prematchReadyCountByUnit.Alpha, PlayerUI.gameState.prematchReadyCountByUnit.Bravo),
            15,
            () => UI.COLORS.BF_GREY_1,
            visible
        );
        this.addText(
            root,
            242,
            300,
            34,
            () => mod.Message(PlayerUI.gameState.prematchStartBlockedReason ?? mod.stringkeys.DefusePrematchInstructions),
            13,
            () => UI.COLORS.BF_GREY_1,
            visible
        );
    }

    private buildTopHud(): void {
        const visible = () => PlayerUI.gameState.gameStarted && PlayerUI.gameState.phase !== 'prematch';
        const root = SolidUI.h(UIContainer, {
            y: 12,
            width: 760,
            height: 72,
            anchor: mod.UIAnchor.TopCenter,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.45,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(root, 8, 148, 26, () => mod.Message(mod.stringkeys.DefuseModeName), 17, () => UI.COLORS.WHITE, visible, -292);
        this.addText(root, 36, 148, 24, () => mod.Message(mod.stringkeys.DefuseRoundOf, PlayerUI.gameState.currentRoundId, MAX_ROUNDS), 13, () => UI.COLORS.BF_GREY_1, visible, -292);
        this.addText(root, 15, 130, 42, () => this.formatClock(), 34, () => UI.COLORS.WHITE, visible, 0);
        this.addText(root, 9, 150, 25, () => mod.Message(mod.stringkeys.DefuseScoreLine, PlayerUI.gameState.scores.Alpha, PlayerUI.gameState.scores.Bravo), 17, () => UI.COLORS.WHITE, visible, -112);
        this.addText(root, 40, 180, 24, () => mod.Message(mod.stringkeys.DefuseRoleLine, this.roleKey), 14, () => (this.unit === 'Alpha' ? COLOR_TEAM_1 : COLOR_TEAM_2), visible, 260);
    }

    private buildBottomHud(): void {
        const visible = () => PlayerUI.gameState.roundLive && !PlayerUI.gameState.gameEnded;
        const root = SolidUI.h(UIContainer, {
            y: 52,
            width: 520,
            height: 74,
            anchor: mod.UIAnchor.BottomCenter,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.48,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(root, 9, 500, 24, () => mod.Message(mod.stringkeys.DefuseAliveStatus, this.aliveCount('Alpha'), this.aliveCount('Bravo')), 16, () => UI.COLORS.WHITE, visible);
        this.addText(root, 39, 500, 26, () => this.bombStatus(), 18, () => (PlayerUI.gameState.armedSite ? COLOR_TEAM_2 : UI.COLORS.BF_GREY_1), visible);
    }

    private buildAnnouncement(): void {
        const visible = () => PlayerUI.gameState.phase === 'round-end' || PlayerUI.gameState.phase === 'redeploy' || PlayerUI.gameState.gameEnded;
        const root = SolidUI.h(UIContainer, {
            y: -48,
            width: 680,
            height: 136,
            anchor: mod.UIAnchor.Center,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.62,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(
            root,
            22,
            650,
            48,
            () =>
                PlayerUI.gameState.phase === 'redeploy'
                    ? PlayerUI.gameState.currentRoundId === 4
                        ? mod.Message(mod.stringkeys.DefuseSidesSwapped)
                        : mod.Message(mod.stringkeys.DefuseSideSwapOrNextRound, PlayerUI.gameState.currentRoundId)
                    : this.roundResult(),
            29,
            () => UI.COLORS.WHITE,
            visible
        );
        this.addText(root, 79, 650, 28, () => mod.Message(mod.stringkeys.DefuseCountdown, PlayerUI.gameState.clock), 18, () => UI.COLORS.BF_GREY_1, visible);
    }

    private buildSpectatorHud(): void {
        const visible = () => PlayerUI.gameState.deadSpectatorsByPlayerId[this.playerId] === true && PlayerUI.gameState.roundLive;
        const root = SolidUI.h(UIContainer, {
            y: 34,
            width: 620,
            height: 90,
            anchor: mod.UIAnchor.BottomCenter,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.5,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(root, 12, 600, 28, () => mod.Message(mod.stringkeys.DefuseSpectating), 20, () => UI.COLORS.WHITE, visible);
        this.addText(root, 45, 600, 26, () => mod.Message(mod.stringkeys.DefuseSpectatorTeamOnly), 14, () => UI.COLORS.BF_GREY_1, visible);
    }

    private buildRestrictedAreaHud(): void {
        const visible = () => PlayerUI.gameState.restrictedAreaByPlayerId[this.playerId] === true;
        const root = SolidUI.h(UIContainer, {
            y: 92,
            width: 580,
            height: 100,
            anchor: mod.UIAnchor.Center,
            bgFill: mod.UIBgFill.Blur,
            bgColor: COLOR_PANEL,
            bgAlpha: 0.7,
            depth: mod.UIDepth.AboveGameUI,
            visible,
            receiver: this.player,
        });
        this.elements.push(root);
        this.addText(root, 14, 560, 30, () => mod.Message(mod.stringkeys.DefuseRestrictedLeaveNow), 22, () => COLOR_TEAM_2, visible);
        this.addText(root, 52, 560, 34, () => mod.Message(mod.stringkeys.DefuseRestrictedCountdown, PlayerUI.gameState.restrictedAreaSecondsByPlayerId[this.playerId] ?? 0), 28, () => UI.COLORS.WHITE, visible);
    }

    private addText(
        parent: UI.Parent,
        y: number,
        width: number,
        height: number,
        message: () => mod.Message,
        textSize: number,
        textColor: () => mod.Vector,
        visible: () => boolean,
        x = 0
    ): void {
        this.elements.push(
            SolidUI.h(UIText, {
                parent,
                x,
                y,
                width,
                height,
                anchor: mod.UIAnchor.TopCenter,
                message,
                textSize,
                textColor,
                bgFill: mod.UIBgFill.None,
                visible,
            })
        );
    }

    public destroy(): void {
        for (let i = this.elements.length - 1; i >= 0; i -= 1) this.elements[i].delete();
        this.elements.length = 0;
    }
}
