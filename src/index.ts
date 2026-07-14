import { Events } from 'bf6-portal-utils/events/index.ts';

import { Defuse } from './defuse/index.ts';

Events.OnGameModeStarted.subscribe(async () => {
    await Defuse.start();
});

export function OnBombPickedUp(bomb: mod.Bomb, player: mod.Player): void {
    Defuse.handleBombPickedUp(bomb, player);
}

export function OnBombDropped(bomb: mod.Bomb, player: mod.Player): void {
    Defuse.handleBombDropped(bomb, player);
}

export function OnBombStateChanged(bomb: mod.Bomb, bombState: mod.BombState): void {
    Defuse.handleBombStateChanged(bomb, bombState);
}
