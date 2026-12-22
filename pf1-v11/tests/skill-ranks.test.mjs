import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createAggregateSupport } from "../aggregate.mjs";

const reference = process.env.PF1_REFERENCE
  ? pathToFileURL(resolve(process.env.PF1_REFERENCE, "module/applications/actor/actor-sheet.mjs"))
  : new URL("../../../../pf1-power-systems/.references/pf1/module/applications/actor/actor-sheet.mjs", import.meta.url);
let nativeSource;
try { nativeSource = await readFile(reference, "utf8"); } catch {}
test("inherited ranks preserve PF1's owned allowance and native rank pools", { skip: !nativeSource }, () => {
  const clone = value => JSON.parse(JSON.stringify(value));
  globalThis.foundry = { utils: { deepClone: clone } };
  globalThis.Hooks = { on() {}, once() {} };
  globalThis.game = { settings: { get: () => false }, user: { isGM: true } };
  globalThis.pf1 = { config: { favoredClassTypes: ["base"], backgroundSkillClasses: ["base"], backgroundSkillsPerLevel: 2 } };
  const start = nativeSource.indexOf("  _prepareSkills(context) {");
  const end = nativeSource.indexOf("\n  /*", start);
  assert.ok(start >= 0 && end > start);
  const body = nativeSource.slice(start, end).trim().replace(/^_prepareSkills/, "function _prepareSkills");
  const prepareNative = new Function("game", "pf1", "return " + body)(game, pf1);
  function fixture(mode, ownInt, ownRanks, sourceRanks, perLevel = 4) {
    const source = { uuid: "Actor.ai", documentName: "Actor", type: "pf1-ai.ai",
      system: { abilities: { int: { total: 14 }, wis: { total: 12 }, cha: { total: 10 } },
        skills: clone(sourceRanks), details: { alignment: "tn" }, traits: {} } };
    const actor = { uuid: "Actor.host", documentName: "Actor", type: "npc",
      flags: { link: { uuid: source.uuid, [mode]: true } },
      system: { abilities: { int: { value: ownInt, total: ownInt }, wis: { value: 10 }, cha: { value: 10 } },
        attributes: { init: {}, savingThrows: { will: {} } }, skills: clone(ownRanks),
        details: { skills: { bonus: 0 } }, traits: {} },
      itemTypes: { class: [{ subType: "base", hitDice: 5, system: { subType: "base", skillsPerLevel: perLevel } }] } };
    actor._source = { system: clone(actor.system) };
    const support = createAggregateSupport({ readLink: a => a.flags?.link, resolveSource: () => source,
      actorCollection: () => [actor], sameActor: (a, b) => a === b, refreshActor() {}, hasLinkChange: () => false });
    function prepare() {
      actor.system = clone(actor._source.system); support.prepare(actor);
      actor.system.abilities.int.total = actor.system.abilities.int.value;
      actor.system.abilities.int.mod = ownInt === null && mode === "familiar" ? 0 : Math.floor((actor.system.abilities.int.total - 10) / 2);
    }
    function budget(background = false) {
      game.settings.get = () => background;
      const context = { system: actor.system, rollData: { skills: actor.system.skills } };
      support.prepareSheetSkills.call({ actor }, c => prepareNative.call({ actor }, c), context);
      return context.skillRanks;
    }
    return { actor, support, prepare, budget };
  }
  for (const rank of [8, 10, 12]) {
    const f = fixture("aggregate", 10, { per: { rank: 10 }, ste: { rank: 10 } }, { per: { rank }, ste: { rank: 10 } });
    f.prepare(); const ranks = f.budget();
    assert.equal(ranks.allowed, Math.max(10, rank) + 10);
    assert.equal(ranks.allowed - ranks.used, 0);
  }
  const familiar = fixture("familiar", 10, { per: { rank: 2, cs: true }, ste: { rank: 3 } }, { per: { rank: 8 }, ste: { rank: 3 } }, 1);
  familiar.prepare();
  assert.equal(familiar.actor.system.skills.per.rank, 8);
  assert.equal(familiar.actor._source.system.skills.per.rank, 2);
  assert.equal(familiar.budget().allowed, 11);
  assert.equal(familiar.budget().used, 11);
  familiar.prepare(); assert.equal(familiar.budget().allowed, 11);
  const bg = fixture("aggregate", 10,
    { per: { rank: 15 }, lor: { rank: 88, background: true, subSkills: { a: { rank: 10 } } } },
    { per: { rank: 15 }, lor: { rank: 99, background: true, subSkills: { a: { rank: 13 } } } }, 3);
  bg.prepare(); const ranks = bg.budget(true);
  assert.deepEqual([ranks.allowed, ranks.used, ranks.bgAllowed, ranks.bgUsed, ranks.sentToBG], [15, 15, 13, 13, 0]);
  const mindless = fixture("aggregate", null, { per: { rank: 0 } }, { per: { rank: 8 } }, 6);
  mindless.prepare(); assert.equal(mindless.budget().allowed, 8); assert.equal(mindless.budget().used, 8);
});
