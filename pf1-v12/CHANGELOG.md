# Changelog

## 0.5.0-alpha.3

- Refresh cached synthetic actors after a token's ActorDelta replaces them.

## 0.5.0-alpha.2

- Moved actor source configuration to a dedicated sheet-header control; item configuration remains on Advanced.
- Avoided duplicate Aggregate item writes on unlinked tokens which inherit the base actor's Aggregate link and items, and serialized token-specific reconciliation against the base actor.
- Coalesced synchronization requests, filtered self-generated document events, and limited reconciliation to changes that affect copied features. Retained dependent refresh on other clients.
- Avoided familiar and Aggregate recalculation for display-only changes while continuing to refresh mechanical changes and skill ranks.

## 0.5.0-alpha.1

- Added a separate PF1 12.1 distribution for Foundry 14.371, based on 0.4.4.
- Kept actor and item source flags and formula paths. Updated the roll-data and tooltip hooks, isolated cached roots and refreshed item-only dependents.
- Moved actor configuration to Character Settings and rebuilt the picker with ApplicationV2. Item configuration stays in Advanced.
- Applied familiar bonuses with PF1 Changes and supplied inherited ranks through PF1 skill items. Preserved owned ranks, subskills, background pools, highlights and genuine skill warnings.
- Paused Aggregate synchronization for unavailable AI sources. Added support for keyed PF1 Changes and v11 template backups. Confirmed unlinking restores an adopted template.
- Verified source resolution and recording with PF1 Damage Suite 0.2.0-alpha.3 and 0.2.0-alpha.7. No NAS dependency.

## 0.4.4

- Use the corrected PF1 sheet rank budget to clear Little Helper's false Skills-tab guide alert for familiar and aggregate links.
- Preserve genuine missing/excess adventure or background ranks, other tab alerts and per-skill warnings.
- Reconcile after render hooks in either module order, coalescing overlapping sheet hooks.

## 0.4.3

- Inherit familiar skill ranks before PF1 computes modifiers, class-skill bonuses and rank-dependent Changes.
- Count only inherited leaf-rank differences, preserving the host's own Intelligence-based allowance and separate background-skill pool.
- Retire the managed Aggregate bonus-skill-point Change, so inherited ranks cannot create spare spendable points.

## 0.4.2

- Align familiar and aggregate configuration controls consistently in the dialog and actor Settings.
- Remove the sensor-coverage toggle and retire its generated All-Around Vision feature; use a buff manually.
- Highlight aggregate skill ranks, mental scores, initiative and Will using the familiar benefit colors, with skill-rank source breakdowns.

## Unreleased

- Batch linked-actor preparation and open-sheet refreshes across actor, item, and effect save hooks in the same synchronous update batch.
- Use Foundry's existing preparation after actor source-link edits instead of resetting the saved actor a second time.
- Read prepared familiar skill ranks without building the master's roll data for every skill.
- Reuse a list of linked world actors for dependent refreshes and retain actor resolution across roll-data invalidation.
- Expire the source roll-data cache after a fixed 500 ms window without restarting a timer on every hit. Respect PF1 and Damage Suite cache invalidation.
- Do not cache partial roll-data trees produced by circular source links.
- Compare actor UUIDs so distinct token actors sharing a base actor ID are handled correctly.
- Remove duplicate actor refreshes after source-picker edits and handle nested, flattened, and deleted source flags.
- Reuse unchanged sheet controls across overlapping render hooks and avoid opening duplicate source dialogs.
- Add regression tests, including optional integration checks against the local Damage Suite checkout.

## 0.3.0

- Added actor-wide familiar rules for source links marked as familiars.
- Familiar actors now use the master's better familiar HP, base attack bonus, base saving throws, and skill ranks.
- Added an actor Settings-tab familiar toggle; item-scoped source links are unchanged.
- Familiar saving throw and skill rolls now patch the d20 roll parts using the same strategy as Mana's original Actor Link module.
- Added visual highlighting and extended tooltip details for familiar-enhanced saves and skills.
- Rounded fractional familiar save comparisons the same way PF1 finalizes fractional base saves.
- Reduced repeated roll-data lookups during familiar skill highlighting.
- Refreshed actor-level source links after world startup so prepared PF1 formulas using `@_source` resolve without manual edits.
- Kept source roll data cached briefly during roll workflows to reduce repeated source actor rebuilds in damage rolls.

## 0.2.0

- Changed item source roll data to the item-local `@item._source` path.
- Removed identifier-derived source keys and their related cleanup logic.
- Restored source linking on the actor Settings tab.
- Added actor-wide source roll data at `@_source`.
- Reused the same source picker, UUID flag format, and recursion protection for item and actor links.

## 0.1.0

- Repurposed Companion Link / Actor Link into PF1 Source Link.
- Added item-scoped source actor configuration.
- Added identifier-specific source roll data such as `_source.superBurning`.
- Removed the generic source actor path from `_source` to avoid collisions across items.
- Moved source configuration to the item Advanced tab.
- Kept the Advanced-tab source configuration visible when other modules also inject into or rebuild that tab, including PF1 v13 / Little Helper item sheet render hooks.
- Appended the Advanced-tab source configuration at the bottom and restored enough row height for the source actor controls.
- Matched the Advanced-tab insertion style used by other modules and made the source block a non-shrinking PF1 tab section.
- Resolved the sheet root from the render hook that actually contains the Advanced tab before scheduling insertion.
- Updated module description and README attribution for Mana's original Actor Link / Companion Link work.
- Removed actor-wide linked roll data and familiar save/skill overrides.
# 0.4.1

- Use the campaign Aggregate template as baseline, with the supplied description and icon as fallback.
- Reuse an existing Aggregate item instead of adding another template; restore an adopted item when unlinked.

# 0.4.0

- Added mutually exclusive aggregate and familiar modes, with a visible link type label.
- Added Aggregate template statistics, inherited PF1 items, CR and bonus allocation, source synchronization and cleanup.
- Added conditional camera/sensor coverage and retained the source refresh caching behavior.
- Targeted Foundry VTT 13 and PF1 11.11.

