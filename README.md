# PF1 Source Link

## Project versions

| System | Source | Version |
| --- | --- | --- |
| PF1 v11 | `pf1-v11/` | 0.4.4 |
| PF1 v12 | `pf1-v12/` | 0.5.0-alpha.3 |

The versioned distributions are in `dist/`. Pre-release versions are marked `alpha`.

The repository root retains the older 0.3.0 source for reference; use the version-specific directories listed above.


PF1 Source Link lets PF1 items and actors reference a source actor's roll data.

## Item-scoped source

Open a PF1 item sheet and use the Source Link block on the Advanced tab. Pick an actor from the dropdown, or drag an actor or token onto the configuration dialog.

Only that item receives the linked roll data. Its formulas can use:

```text
@item._source.attributes.hd.total
```

Because the link is stored as an item flag, a preconfigured buff can be copied or dragged to another actor or token and still point back to the configured source actor.

## Actor-wide source

Open a character or NPC sheet and use the Source Link block on its Settings tab. An actor configured there receives source roll data at:

```text
@_source.attributes.hd.total
```

PF1 builds item and action roll data from the owning actor's roll data, so this path is available throughout that actor's sheet.

Source actor changes refresh linked world actors. Updates in the same synchronous save batch share one refresh per dependent, including its open sheet; the refresh completes before code awaiting that save continues.

### Familiar rules

Actor-wide source links can also be marked as familiar links from the actor sheet Settings tab. When enabled, the source actor is treated as the actor's master.

The familiar actor uses the master's better values for:

- half the master's maximum hit points, rounded down
- base attack bonus
- base saving throw bonuses
- skill ranks

Item-scoped source links do not expose this option and are not affected by familiar rules.

## Scope

Item links are added only while PF1 builds roll data for that specific item. Actor links are added while PF1 builds the actor's roll data and are therefore inherited by its item and action rolls.

## Tests

Run `node tests/source-link.test.mjs` for regression checks using a mocked Foundry runtime. When a sibling `pf1-damage-suite` checkout exists, the runner also checks its source resolvers and damage-recording invalidation against this module. These checks do not replace testing in a running Foundry world.

## Attribution

This module was repurposed from Mana (MKAh)'s original Koboldworks Companion Link / Actor Link for Pathfinder 1e: <https://gitlab.com/koboldworks/pf1/actor-link>. Credit and thanks to Mana for the original module and roll-data linking implementation.

## License

This software is distributed under the [MIT License](./LICENSE).
