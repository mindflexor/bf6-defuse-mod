# DEFUSE spatial object contract

The runtime will not initialize until every object below exists with the exact `ObjId` and expected Portal object type. The current spatial exports are retained only as source material; they do not satisfy this contract yet.

## Prematch

| Purpose | Type | ObjId |
|---|---|---:|
| Team 1 ready HQ | HQ | 8888 |
| Team 2 ready HQ | HQ | 8889 |
| Ready zone | AreaTrigger | 889 |
| Team 1 switch / ready | InteractPoint | 2001 / 2002 |
| Team 2 switch / ready | InteractPoint | 2003 / 2004 |
| Lobby switch / ready icons | WorldIcon | 5001–5004 |

## Round spawns and boundaries

| Purpose | Type | ObjIds |
|---|---|---|
| Team 1 first-half HQ group | HQ | 1, 3 |
| Team 2 first-half HQ group | HQ | 2, 4 |
| Team 1 swapped HQ group | HQ | 5, 7 |
| Team 2 swapped HQ group | HQ | 6, 8 |
| Team 1 player spawners | PlayerSpawner | 11, 13 |
| Team 2 player spawners | PlayerSpawner | 12, 14 |
| Restricted zones | AreaTrigger | 5101, 5102 |
| Invisible-wall triggers | AreaTrigger | 5201, 5202 |
| Team spectator cameras | FixedCamera | 9911, 9921 |
| Team spectator anchors | SpatialObject | 7201, 7202 |

The inner/outer invisible-wall triggers should be thin polyvolumes without physical collision geometry so projectiles can pass through. Fixed cameras follow living teammates selected by the team spectator controller.

## Native DEFUSE objectives

| Purpose | Type | ObjId | Initial spatial state |
|---|---|---:|---|
| Carried Bomb | Bomb | 7001 | Unspawned; linked to its allowed playspace |
| M-COM A | MCOM | 7101 | Disabled |
| M-COM B | MCOM | 7102 | Disabled |

At deployment the script assigns Bomb ownership to the attacking team, assigns both M-COMs to the defenders, selects Bomb arming, and configures a 60-second fuse. Live start enables both sites and spawns the Bomb. Arming one site disables its sibling. Round/game teardown resets and unspawns the Bomb and disables both M-COMs.

Plant and defuse hold durations remain native SDK behavior; SDK 1.3.3 exposes fuse configuration but no hold-duration setter.

## Match contract

- Five-player capacity per team; bots and uneven test teams are allowed.
- All present human players must ready. Switching into a team already at capacity is rejected.
- Six rounds are always played. Team 1 attacks rounds 1–3 and Team 2 attacks rounds 4–6.
- Timers: 30s deploy, 180s live, 60s armed fuse, 5s result, 5s redeploy.
- Missing or mistyped objects produce individual `Missing or invalid <type> ObjId <id>` log entries and prevent startup.
