# PF1 Source Link

Link an actor to a source actor for the `@_source` roll-data namespace, or configure an item’s own source for `@item._source`. The two links can be used independently.

---

## Requirements

- Pathfinder 1e 12.1 on Foundry VTT 14 for the current release.
- PF1 AI is needed for live Aggregate links to AI actors. libWrapper is used when available.

---

## Actor and Item Sources

Link an actor to a source actor for the `@_source` roll-data namespace, or configure an item’s own source for `@item._source`. The two links can be used independently.

---

## Familiars

Familiar links apply the applicable master-derived hit points, base attack bonus, saves, and skill ranks while retaining the familiar’s own ability modifiers and class skills.

---

## Aggregates

Links an AI to a host, supplying its applicable mental statistics, skills, languages, immunities, and synchronized features. Existing links are preserved when the AI is unavailable.

---

> The following usage reference describes the PF1 v12 release. For PF1 v11, see the [earlier documentation](pf1-v11/README.md).

## Linking Sources

### Actor and item roll data

On an actor, open **Toggle Controls → Source Link**, select or drop the source actor, and save. Actor-wide formulas can then read its roll data through `@_source`. For an item-specific link, open the item's **Advanced → Configure Source** control; its formulas use `@item._source`.

| Scope | Example | Use |
| --- | --- | --- |
| Actor-wide | `@_source.attributes.hd.total` | Read the linked actor's Hit Dice |
| Item-specific | `@item._source.attributes.hd.total` | Read the source attached to that item |

The two paths are independent, so a linked buff can retain its own source after it is copied to another actor. The linked portrait opens the source sheet; unlinking clears that link. Formula paths after `_source` follow the linked actor's PF1 roll data and can change with PF1 versions.

### Familiar and Aggregate rules

Select **Familiar** rules for a familiar's link to apply the higher of its own maximum HP and half its master's maximum HP, rounded down, and the better eligible base attack bonus, base saves and skill ranks. The familiar keeps its own ability modifiers and class skills. The sheet highlights inherited values and shows editable owned ranks in Edit mode.

Select **Aggregate** rules for a host linked to a compatible AI. The AI supplies its applicable mental scores, alignment, languages, immunities, skill ranks, initiative and Will calculations; the host keeps its physical statistics, BAB and base saves. The Aggregate template adds 1 to CR. Active AI features, attacks and buffs are synchronized. Familiar and Aggregate modes are mutually exclusive. If an AI source is unavailable, the existing Aggregate link is paused and preserved. See the [PF1 v12 guide](pf1-v12/README.md) for details, including template handling and unlinked tokens.

---

## Installation

- **PF1 v12:** version 0.5.3, source in [`pf1-v12/`](pf1-v12/).
- **PF1 v11:** version 0.4.4, source in `pf1-v11/`.

To install through Foundry, open **Add-on Modules → Install Module** and paste the appropriate manifest URL:

- **PF1 v12 / Foundry 14:** `https://raw.githubusercontent.com/Detergent61/pf1-source-link/main/pf1-v12/module.json`
- **PF1 v11:** `https://raw.githubusercontent.com/Detergent61/pf1-source-link/main/pf1-v11/module.json`

Enable the module and its required dependencies in the world. Foundry uses this manifest to check the corresponding release line for updates. Install only the distribution matching your PF1 and Foundry versions; the two lines use the same module ID. When moving to the other PF1 release line, install using its manifest URL.

Existing copies installed from an older ZIP may not have update metadata. To enable updates, install the appropriate manifest or replace the module once with the matching `-foundry.zip` from [Releases](../../releases). For manual installation, shut down Foundry and ensure the extracted files are in `Data/modules/pf1-source-link/` with `module.json` directly inside that folder.

For maintainers, see [Publishing Foundry releases](RELEASING.md) for the steps required when publishing a new version.

---

## Usage

Use **Source Link** in an actor sheet’s Toggle Controls, or **Configure Source** on an item’s Advanced tab. Choose a source actor and, when appropriate, enable Familiar or Aggregate rules. See the [PF1 v12 guide](pf1-v12/README.md) for behavior and limitations.

---

## License

See [LICENSE](LICENSE) for the MIT license.

---

## Credits

Based on [Mana (MKAh)'s Koboldworks Companion Link / Actor Link for Pathfinder 1e](https://gitlab.com/koboldworks/pf1/actor-link). See [LICENSE](LICENSE) for the original MIT copyright notice.
