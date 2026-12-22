# PF1 Source Link

PF1 Source Link lets PF1 items and actors reference a source actor's roll data.

Version 0.4.3 prepares inherited familiar and aggregate ranks before PF1 calculates skill modifiers and rank-dependent Changes. The native sheet receives the higher rank for each skill while the actor's own saved ranks are preserved. Inherited ranks are already assigned, so they add matching used and allowed ranks; they do not create extra spendable points. Background skills stay in their own pool, and an aggregate's inherited Intelligence does not unlock additional unassigned points.

Version 0.4.4 reconciles Little Helper's Skills-tab guide alert with the corrected PF1 sheet totals for familiar and aggregate links. Genuine missing or excess ranks, including background ranks, retain their warning. Other tabs and per-skill warnings are unchanged.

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

## Aggregate rules (0.4.1)

Select an Artificial Intelligence actor as a robot's actor-wide source, then enable **Use aggregate rules** beside the familiar option. The heading identifies normal, familiar and aggregate source links. Familiar and aggregate rules are mutually exclusive.

Aggregate preparation uses the AI's mental scores and alignment, Intelligence initiative, the higher rank in each skill, and additional languages. PF1 recalculates the robot's saves and skills using those scores while retaining its own physical statistics, BAB and base saves. Edit the AI actor for its mental scores and mental damage/drain.

An automatically maintained Aggregate template adds CR +1 and accounts for bonus feats and ranks. Active AI feats, special attacks and buffs are copied as ordinary PF1 items. Updates to the AI refresh its hosts; disabling aggregate mode or clearing its link removes only managed copies. Robot-owned items remain intact.

The Aggregate baseline is `Compendium.oloringal-pf1.monster-templates.Item.VanaYvYyC1YFCnfh`. Its description and other unrelated data are retained; the fallback uses the user-supplied paragraph formatting and violet_07 icon. An existing robot Aggregate template is adopted rather than duplicated and restored when aggregate mode is disabled.

Manage All-Around Vision manually with a buff. The sensor-coverage checkbox and its previously generated feature are removed. The GM determines whether destruction of a robot also destroys a wholly contained AI and replaces the AI's XP award.

Familiar and aggregate configuration use matching left-aligned checkbox rows and descriptions. Aggregate skill ranks and modifiers supplied by the AI use the same blue highlighting as familiar benefits. Skill tooltips compare AI ranks with the robot's own ranks. Mental scores, initiative and Will are highlighted as AI-supplied values.

The AI module is needed to select an Artificial Intelligence source. Standard source links and familiar rules continue to work without it.

Reference: <https://legacy.aonprd.com/technologyGuide/ai.html>.

## Scope

Item links are added only while PF1 builds roll data for that specific item. Actor links are added while PF1 builds the actor's roll data and are therefore inherited by its item and action rolls.

## Tests

Run `node tests/skill-ranks.test.mjs` with `PF1_REFERENCE` pointing to a PF1 11.11 source checkout for native rank-budget regressions.

Run `node tests/source-link.test.mjs` for regression checks using a mocked Foundry runtime. When a sibling `pf1-damage-suite` checkout exists, the runner also checks its source resolvers and damage-recording invalidation against this module. These checks do not replace testing in a running Foundry world.

## Attribution

This module was repurposed from Mana (MKAh)'s original Koboldworks Companion Link / Actor Link for Pathfinder 1e: <https://gitlab.com/koboldworks/pf1/actor-link>. Credit and thanks to Mana for the original module and roll-data linking implementation.

## License

This software is distributed under the [MIT License](./LICENSE).
