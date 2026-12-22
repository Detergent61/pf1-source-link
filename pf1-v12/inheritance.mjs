import { MODULE, isHost, readLink, sameActor, sourceFor } from "./links.mjs";
import { aggregateAvailable, applyAggregate } from "./aggregate.mjs";

const contributions = new WeakMap();
const virtualSkills = new WeakSet();
const saves = ["fort", "ref", "will"];
const number = x => Number(x) || 0;
export const contribution = actor => contributions.get(actor);

function baseBAB(actor) {
  return Math.floor(actor.itemTypes.class.reduce((n, cls) => n + number(cls.system.babBase), 0));
}

function baseSave(actor, key) {
  let total = 0, good = false;
  for (const cls of actor.itemTypes.class) {
    const save = cls.system.savingThrows?.[key];
    total += number(save?.base);
    if (save?.good) good = true;
  }
  if (pf1.settings.fractional && good) {
    total = Math.floor(total) + pf1.dice.RollPF.safeRollSync(pf1.config.classFractionalSavingThrowFormulas.goodSaveBonus).total;
  }
  return Math.floor(total);
}

// The model has initialized traits, but no embedded skills or Changes exist yet.
export function prepareHost(actor) {
  if (!isHost(actor)) return;
  if (contributions.get(actor)?.virtual.size) {
    const list = actor.itemTypes.skill;
    for (let i = list.length - 1; i >= 0; i--) {
      if (virtualSkills.has(list[i])) list.splice(i, 1);
    }
  }
  contributions.delete(actor);
  const link = readLink(actor);
  if (!link?.aggregate && !link?.familiar) return;
  const source = sourceFor(actor);
  if (!source || sameActor(source, actor)) return;
  const state = { source, mode: link.aggregate ? "aggregate" : "familiar",
    skills: new Map(), virtual: new Set(), saves: {} };
  if (link.aggregate) {
    if (!aggregateAvailable(actor, source)) return;
    applyAggregate(actor, source, state);
  } else if (!isHost(source)) return;
  contributions.set(actor, state);
}

// The source can own a custom skill which the host lacks. Supply a temporary
// PF1 skill in the prepared type index only. Never add to the embedded collection.
function supplySkill(actor, original, state) {
  const id = original.system.fullIdentifier;
  if (actor.skills.has(id)) return;
  const { name, img, system } = original.toObject();
  const item = new CONFIG.Item.documentClass({
    _id: foundry.utils.randomID(), name, img, type: "skill", system: { ...system, rank: 0, custom: false }
  }, { parent: actor });
  item._prepareTemporary();
  virtualSkills.add(item);
  state.virtual.add(id);
  actor.skills.set(id, item);
  actor.itemTypes.skill.push(item);
}

export function prepareSkills(wrapped, ...args) {
  const actor = this.parent;
  const state = contribution(actor);
  if (!state || !state.source.skills) return wrapped(...args);
  const sourceSkills = state.source.skills;
  for (const original of sourceSkills.values()) {
    const { fullIdentifier: id, grouping, rank } = original.system;
    if (!id || !rank || original.system.subskills || actor.skills.has(id)) continue;
    if (grouping && !actor.skills.has(grouping)) {
      const parent = sourceSkills.get(grouping);
      if (!parent?.system.subskills) continue;
      supplySkill(actor, parent, state);
    }
    supplySkill(actor, original, state);
  }
  const result = wrapped(...args);
  // These are the very same SkillModels used by native rolls, rank-dependent
  // Changes and roll data. Their persisted _source.rank is left untouched.
  for (const [id, item] of actor.skills.entries()) {
    const skill = item.system;
    if (skill.subskills) continue;
    const own = number(skill.rank);
    const rank = number(sourceSkills.get(id)?.system.rank);
    if (rank <= own) continue;
    state.skills.set(id, { own, rank, difference: rank - own });
    skill.rank = rank;
  }
  return result;
}

export function addFamiliarChanges(actor, changes) {
  const state = contribution(actor);
  if (state?.mode !== "familiar") return;
  const master = state.source;
  const add = (target, formula, label, priority = 0) => changes.push(new pf1.models.components.MetaChange({
    target, formula: String(formula), type: "untypedPerm", operator: "add", priority,
    flavor: game.i18n.localize("PF1SourceLink." + label)
  }));
  const bab = baseBAB(master) - baseBAB(actor);
  if (bab > 0) add("bab", bab, "MasterBAB");
  for (const key of saves) {
    const own = baseSave(actor, key), inherited = baseSave(master, key);
    if (inherited <= own) continue;
    state.saves[key] = { own, inherited };
    add(key, inherited - own, "MasterBaseSaveBonus");
  }
  // Resolve after all normal max-HP Changes. PF1 derives current HP from
  // max + offset, so a master's update cannot heal away existing damage.
  const floor = Math.floor(number(master.system.attributes.hp?.max) / 2);
  if (floor > 0) add("mhp", "max(0, " + floor + " - @attributes.hp.max)", "FamiliarHP", -10000);
}

// Keep the host's skill allowance, even when Aggregate supplies Intelligence.
// PF1 handles FCB, per-class minimums, consolidation and skill point Changes.
export function prepareSheetSkills(wrapped, context, ...args) {
  const state = contribution(this.actor);
  if (!state) return wrapped(context, ...args);
  const own = state.intelligence;
  const system = context.system;
  let prepared = context;
  if (own) {
    const current = system.abilities.int;
    const total = Math.max(0, number(own.value) - Math.abs(own.drain) + current.total - own.supplied);
    const mod = current.mod - Math.floor((current.total - 10) / 2) + Math.floor((total - 10) / 2);
    prepared = { ...context, system: { ...system, abilities: { ...system.abilities, int: { ...current, mod } } } };
  }
  const result = wrapped(prepared, ...args);
  context.skills = prepared.skills;
  context.noSkills = prepared.noSkills;
  const { ranks, background } = context.skills;
  if (own?.value === null && !this.actor.system.mindless) {
    // The native method checks actor.system.mindless independently of the context.
    ranks.allowed = number(system.details.skills?.bonus);
    ranks.bg.allowed = 0;
    ranks.transferred = 0;
    for (const cls of this.actor.itemTypes.class) {
      if (pf1.config.favoredClassTypes.has(cls.subType)) ranks.allowed += number(cls.system.fc?.skill?.value);
    }
  }
  // Undo PF1's preliminary transfer, assign matching allowances for ranks
  // already counted as used, then transfer only genuine background overspend.
  ranks.allowed += ranks.transferred;
  ranks.bg.allowed -= ranks.transferred;
  for (const [id, grant] of state.skills) {
    const skill = this.actor.skills.get(id)?.system;
    if (background && skill?.isBackground) ranks.bg.allowed += grant.difference;
    else ranks.allowed += grant.difference;
  }
  ranks.transferred = background ? Math.max(0, ranks.bg.used - ranks.bg.allowed) : 0;
  ranks.allowed -= ranks.transferred;
  ranks.bg.allowed += ranks.transferred;
  state.budget = ranks;
  return result;
}

// PF1 12.1 has no hook between preparing the skill map and generating
// its built-in rank Changes, or before the sheet renders the skill budget.
export function installSkillWrappers() {
  const targets = [
    ["pf1.models.actor.abstract.BaseCharacterModel", pf1.models.actor.abstract.BaseCharacterModel, prepareSkills],
    ["pf1.applications.actor.abstract.BaseCharacterSheetPF", pf1.applications.actor.abstract.BaseCharacterSheetPF, prepareSheetSkills]
  ];
  for (const [path, cls, wrapper] of targets) {
    const original = cls.prototype._prepareSkills;
    if (globalThis.libWrapper?.register) {
      libWrapper.register(MODULE, path + ".prototype._prepareSkills", wrapper, "WRAPPER");
    } else {
      cls.prototype._prepareSkills = function (...args) {
        return wrapper.call(this, original.bind(this), ...args);
      };
    }
  }
}
