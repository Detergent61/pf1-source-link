# PF1 Source Link 0.5.3

For Foundry VTT 14.371 or later in v14 and Pathfinder 1e 12.1 or later in v12. Source Link works independently. It uses libWrapper when installed. Integration checks passed with PF1 Damage Suite 0.2.0-alpha.3 and 0.2.0-alpha.7. NAS is unnecessary.

## Installation

Back up your world and test on a copy. With Foundry shut down, move any old pf1-source-link folder outside Data/modules. Extract the ZIP into Data/modules so the manifest is at Data/modules/pf1-source-link/module.json. Enable PF1 Source Link and reload the world. The legacy and v12 builds share a module ID. Install one build per Foundry installation.

Keep your original v11 world backup, especially if it contains AI actors. This module cannot register or migrate the pf1-ai.ai actor type. A compatible PF1 AI release is needed to load those actors. Check your backup before allowing PF1 to migrate a world that depends on other unavailable modules.

## Using Source Link

* On an actor sheet, use **Source Link** in Toggle Controls. An actor link supplies `@_source.attributes.hd.total` throughout its rolls. Familiar and Aggregate choices are available from the same button on PC and NPC hosts.
* On an item, open Advanced and choose Configure Source. A linked buff can use `@item._source.attributes.hd.total` after it is copied to another actor. Other items keep their own sources. Both source paths can be used in the same formula.
* Choose an actor in the list or drop an owned actor or token into the picker. Click the linked portrait to open its sheet. Use the unlink button to clear the link.
* Existing flags under `flags.pf1-source-link.sourceActor` are read in place. The formula roots are unchanged. Check any formulas using PF1 fields which have changed, particularly old skill identifiers.

## Familiar rules

The familiar uses the higher of its own maximum HP and half its master's maximum HP rounded down. It takes the better class BAB, base saves and ranks. The familiar retains its own ability modifiers and class skills. PF1 calculates its attack, CMD and save modifiers from the resulting Changes.

Inherited ranks count as both assigned and allowed. The owner keeps their original investment, including background skills. In Play mode the sheet shows the effective ranks. In Edit mode editable rank fields show the host's own ranks. Skills present only on the source are temporary and read-only. Blue highlights and extended tooltips identify inherited benefits.

## Aggregate hosts

An existing Aggregate link pauses if the AI module is inactive or its actor cannot be resolved or prepared. Source Link preserves the link, managed template and inherited copies. Existing embedded items can still have their ordinary PF1 effects. A paused host does not receive live AI statistics. Leave the link in place while waiting for PF1 AI. Intentionally clearing or disabling the Aggregate link prompts for confirmation before removing managed copies and restoring an adopted template.

When a compatible AI is available, choose it as the source and select Use aggregate rules. Familiar and Aggregate modes are mutually exclusive. Aggregate supplies mental scores, alignment, Intelligence initiative, Wisdom for Will, higher ranks, languages and immunities. Physical statistics, BAB and base saves stay with the host. The host keeps its own Intelligence-based skill allowance. The template adds 1 to CR. Active AI feats, attacks and buffs are synchronized by the active GM or owner. The existing Oloringal template is preferred. Provide All-Around Vision manually with a buff when appropriate.

## Damage Suite

The updated suite handles percentages and PF1 resolves defenses. Linked periodic effects, temporary HP grants and damage recording use the same source flag. A normal attack still belongs to the actor making it unless a caller explicitly supplies a different source. There is no additional damage hook in Source Link.

## Verification

In a test world check a linked buff and familiar together, roll a skill and a save, then change the master's ranks and HP. Check that the familiar's sheet updates and unlinking restores its original ranks. For a paused Aggregate host, compare its item list and template before and after reloading.

Automated checks exercise methods from the installed PF1 12.1 source map and Foundry's Handlebars engine with simulated services. They cover selectively refreshing familiar and Aggregate dependents, inherited token items, independent token sources, synchronization feedback, and restoration. The actors and storage operations are simulated; live-world validation remains necessary.

Developer tests are in the separate v12 source tree. Run `node tests/native.test.mjs`, `node tests/ui.test.mjs`, `node tests/watch-links.test.mjs` and `node tests/aggregate-sync.test.mjs` with Node 24. The tests use the normal Windows installation paths or the PF1_V12_SYSTEM and FOUNDRY_APP environment variables. Set TEST_LIBWRAPPER=1 to exercise the wrapper registration adapter. Use `./build-dist.ps1` to build the ZIP and manifest.

## Attribution

Based on Mana (MKAh)'s Koboldworks Companion Link / Actor Link for Pathfinder 1e, https://gitlab.com/koboldworks/pf1/actor-link. Distributed under the MIT license in LICENSE.
