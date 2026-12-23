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

## Installation

- **PF1 v12:** version 0.5.3, source in [`pf1-v12/`](pf1-v12/).
- **PF1 v11:** version 0.4.4, source in `pf1-v11/`.

Download the appropriate ZIP from the repository’s [Releases](../../releases) page. Shut down Foundry and extract it. Place the extracted module folder in `Data/modules`; if the archive contains files at its root, place those files inside a `Data/modules/pf1-source-link` folder. Confirm that `Data/modules/pf1-source-link/module.json` exists. Enable the module and its required dependencies in the world. Install only the distribution matching your PF1 and Foundry versions; both release lines use the same module ID.

These repositories are private, so Foundry cannot use an unauthenticated GitHub release URL as an automatic installation or update manifest. Download the ZIP from GitHub when updating.

---

## Usage

Use **Source Link** in an actor sheet’s Toggle Controls, or **Configure Source** on an item’s Advanced tab. Choose a source actor and, when appropriate, enable Familiar or Aggregate rules. See the [PF1 v12 guide](pf1-v12/README.md) for behavior and limitations.

---

## License

See [LICENSE](LICENSE) for the MIT license.

---

## Credits

Includes code and concepts credited in the [original documentation](docs/previous-readme.md); see [LICENSE](LICENSE) for the original copyright notice.
