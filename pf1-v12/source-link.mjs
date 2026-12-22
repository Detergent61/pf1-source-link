import { MODULE, addSourceData, watchLinks } from "./links.mjs";
import { syncAggregate } from "./aggregate.mjs";
import { prepareHost, installSkillWrappers, addFamiliarChanges } from "./inheritance.mjs";
import { registerUI } from "./ui.mjs";

Hooks.once("setup", () => {
  if (game.system.id !== "pf1") return;
  installSkillWrappers();
  registerUI();
  // Wait until world actor and token documents are available before resolving
  // UUIDs. The initial refresh includes item-only links and dependency chains.
  Hooks.once("ready", () => {
    Hooks.on("pf1.rollData", addSourceData);
    Hooks.on("pf1.actor.prepareBaseData", prepareHost);
    Hooks.on("pf1.change.defaults", addFamiliarChanges);
    watchLinks(syncAggregate);
    console.log("PF1 Source Link |", game.modules.get(MODULE).version, "| Ready");
  });
});
