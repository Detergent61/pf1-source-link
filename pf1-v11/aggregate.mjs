const MODULE = "pf1-source-link";
const AI_TYPE = "pf1-ai.ai";
const MENTAL = ["int", "wis", "cha"];
const MANAGED = "aggregateSource";
const AGGREGATE_UUID = "Compendium.oloringal-pf1.monster-templates.Item.VanaYvYyC1YFCnfh";
const AGGREGATE_ICON = "systems/pf1/icons/skills/violet_07.jpg";
// User-supplied template description and paragraph formatting.
const AGGREGATE_DESCRIPTION = `<p><em>"Aggregate"</em> is an acquired template that can be added to any robot (referred to hereafter as the base robot), that gains some of the characteristics of an artificial intelligence (AI) installed in it (referred to hereafter as the base AI). The base robot must have the storage capacity to house the base AI (subject to the GM's discretion). An aggregate retains all the base robot's statistics and special abilities except as noted here. The base AI is not damaged by the destruction of the aggregate, unless the AI is wholly contained within the aggregate's processors (in which case the destruction of the aggregate also destroys the base AI).</p>
<p><strong>CR:</strong> Same as the base robot + 1. When a base AI is housed entirely in an aggregate, defeating the robot is considered the same as defeating the AI—at the GM's discretion this may replace the normal XP award for an AI on its own.</p>
<p><strong>Alignment:</strong> The aggregate's alignment changes to match the base AI's alignment.</p>
<p><strong>Initiative:</strong> The aggregate modifies initiative with the base AI Intelligence modifier instead of the base robot's Dexterity. This stacks with any other modifiers the base robot possesses.</p>
<p><strong>Senses:</strong> An aggregate retains all of the base robot's senses. An aggregate gains all-around vision when it is located in an area fitted with cameras or other sensors that are under the control of the base AI.</p>
<p><strong>Saves:</strong> An aggregate uses the base robot's saves, though adjust its Will save to account for its new Wisdom score.</p>
<p><strong>Defensive Abilities:</strong> An aggregate retains all of the base robot's defensive abilities and gains those possessed by the base AI.</p>
<p><strong>Attacks:</strong> An aggregate uses the base robot's BAB and retains all of the base robot's natural attacks.</p>
<p><strong>Special Attacks:</strong> An aggregate retains all of its special attacks and gains those possessed by the base AI.</p>
<p><strong>Abilities:</strong> An aggregate uses the base AI's Intelligence, Wisdom, and Charisma scores.</p>
<p><strong>Skills:</strong> An aggregate retains all the base robot's skills (recalculated as appropriate for its new Intelligence, Wisdom, and Charisma scores), and gains all of the base AI's skill ranks as bonus skill ranks. These bonus skill ranks do not stack with skill ranks the base robot already has; use the higher of the two for each skill.</p>
<p><strong>Feats:</strong> An aggregate retains its feats, and gains all of the base AI's feats as bonus feats.</p>
<p><strong>Languages:</strong> An aggregate retains all of the base robot's languages, and gains any additional languages known by the base AI as bonus languages.</p>`;

/** Aggregate statistics enter PF1's normal preparation before ability/skill Changes. */
export function createAggregateSupport({ readLink, resolveSource, actorCollection, sameActor, refreshActor, hasLinkChange }) {
  const preparing = new WeakSet();
  const contributions = new WeakMap();
  const pending = new WeakMap();
  let aggregateHosts = null;
  let baseline;
  const clone = value => foundry.utils.deepClone(value);
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const flag = item => item?.getFlag?.(MODULE, MANAGED) ?? item?.flags?.[MODULE]?.[MANAGED];
  const isAggregate = actor => actor?.documentName === "Actor" && readLink(actor)?.aggregate === true;
  const isFamiliar = actor => actor?.documentName === "Actor" && readLink(actor)?.familiar === true && !isAggregate(actor);
  const canUse = (host, source) => ["npc", "character"].includes(host?.type) && source?.type === AI_TYPE && !sameActor(host, source);
  const union = (own, extra) => [...new Set([...(Array.isArray(own) ? own : []), ...(extra?.total ?? extra ?? [])])];

  function inheritRanks(host, source, inherited) {
    if (!host.system.skills) return;
    for (const [id, sourceSkill] of Object.entries(source.system.skills ?? {})) {
      if (!sourceSkill) continue;
      const hostSkill = host.system.skills[id] ??= { ...clone(sourceSkill), rank: 0, mod: 0, cs: false, subSkills: sourceSkill.subSkills == null ? null : {} };
      const inherit = (target, origin, key) => {
        const ownRank = number(target.rank), sourceRank = number(origin.rank);
        if (sourceRank > ownRank) {
          inherited.skills[key] = { ownRank, sourceRank, difference: sourceRank - ownRank };
          target.rank = sourceRank;
        }
      };
      // PF1 counts only leaf ranks. Arbitrary-skill categories are not allocations.
      if (sourceSkill.subSkills == null) inherit(hostSkill, sourceSkill, id);
      for (const [subId, subSkill] of Object.entries(sourceSkill.subSkills ?? {})) {
        if (!subSkill) continue;
        const sub = (hostSkill.subSkills ??= {})[subId] ??= { ...clone(subSkill), rank: 0, mod: 0, cs: hostSkill.cs };
        inherit(sub, subSkill, `${id}.${subId}`);
      }
    }
  }

  function prepare(actor) {
    if (preparing.has(actor)) return;
    contributions.delete(actor);
    const aggregate = isAggregate(actor), familiar = isFamiliar(actor);
    if (!aggregate && !familiar) return;
    const source = resolveSource(readLink(actor));
    if (!source || sameActor(actor, source) || (aggregate && !canUse(actor, source))) return;
    preparing.add(actor);
    try {
      const system = actor.system;
      const inherited = { mode: aggregate ? "aggregate" : "familiar", skills: {}, abilities: [] };
      if (aggregate) {
        const own = system.abilities.int;
        inherited.intelligence = { value: own.value, total: Math.max(0, number(own.value) - Math.abs(number(own.drain))),
          suppliedTotal: source.system.abilities.int.total };
        for (const key of MENTAL) {
          const ability = source.system.abilities[key];
          if (!Number.isFinite(ability?.total)) continue;
          inherited.abilities.push(key);
          Object.assign(system.abilities[key], { value: ability.total, drain: 0,
            damage: number(ability.damage), userPenalty: Math.abs(number(ability.penalty ?? ability.userPenalty)) });
        }
        system.details.alignment = source.system.details.alignment;
        system.attributes.init.ability = "int";
        system.attributes.savingThrows.will.ability = "wis";
      }
      // Inherit before PF1 applies skill modifiers, rank-dependent Changes and CS bonuses.
      inheritRanks(actor, source, inherited);
      if (aggregate) for (const key of ["languages", "di", "ci"]) {
        const hostTrait = system.traits[key], sourceTrait = source.system.traits[key];
        if (hostTrait?.standard && hostTrait?.custom) {
          for (const id of sourceTrait?.standard ?? []) hostTrait.standard.add(id);
          for (const name of sourceTrait?.custom ?? []) hostTrait.custom.add(name);
        } else system.traits[key] = union(hostTrait, sourceTrait);
      }
      contributions.set(actor, inherited);
    } finally { preparing.delete(actor); }
  }

  function prepareSheetSkills(wrapped, context) {
    const inherited = contributions.get(this.actor);
    if (!inherited || (!isAggregate(this.actor) && !isFamiliar(this.actor))) return wrapped(context);
    const skills = clone(context.rollData.skills);
    const ownContext = { ...context, rollData: { ...context.rollData, skills } };
    if (inherited.intelligence) {
      const own = inherited.intelligence, current = context.system.abilities.int;
      // Preserve the host's native skill-point budget, including its own active ability Changes.
      const finalTotal = number(current.total);
      const ownTotal = Math.max(0, number(own.total) + finalTotal - number(own.suppliedTotal));
      const directMod = number(current.mod) - Math.floor((finalTotal - 10) / 2);
      ownContext.system = { ...context.system, abilities: { ...context.system.abilities,
        int: { ...current, value: own.value, mod: Math.floor((ownTotal - 10) / 2) + directMod } } };
    }
    for (const [id, ranks] of Object.entries(inherited.skills)) {
      const [main, sub] = id.split(".");
      const skill = sub ? skills[main]?.subSkills?.[sub] : skills[main];
      if (skill) skill.rank = ranks.ownRank;
    }
    const result = wrapped(ownContext);
    context.useBGSkills = ownContext.useBGSkills;
    context.skillRanks = ownContext.skillRanks;
    // Inherited ranks are already assigned to specific skills, not spendable points.
    for (const [id, ranks] of Object.entries(inherited.skills)) {
      const background = context.useBGSkills && skills[id.split(".")[0]]?.background;
      context.skillRanks[background ? "bgAllowed" : "allowed"] += ranks.difference;
      context.skillRanks[background ? "bgUsed" : "used"] += ranks.difference;
    }
    return result;
  }

  function registerSkillRankSheet() {
    const proto = globalThis.pf1?.applications?.actor?.ActorSheetPF?.prototype;
    if (typeof proto?._prepareSkills !== "function" || proto._prepareSkills._pf1SourceLinkRanks) return;
    if (globalThis.libWrapper?.register) {
      globalThis.libWrapper.register(MODULE, "pf1.applications.actor.ActorSheetPF.prototype._prepareSkills", prepareSheetSkills, "WRAPPER");
    } else {
      const original = proto._prepareSkills;
      proto._prepareSkills = function(context) { return prepareSheetSkills.call(this, original.bind(this), context); };
    }
    proto._prepareSkills._pf1SourceLinkRanks = true;
  }

  function signature(value) {
    const text = JSON.stringify(value);
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16);
  }

  function managedData(data, uuid) {
    const result = clone(data);
    delete result._id;
    // Host consumption and normal item editing remain native PF1 operations.
    foundry.utils.setProperty(result, `flags.${MODULE}.${MANAGED}`, { uuid, signature: signature(data) });
    return result;
  }

  function desiredItems(host, source, link, templateData) {
    const originals = host.items.filter(item => !flag(item));
    const ownIdentities = new Set(originals.map(item => `${item.type}:${item.name.trim().toLowerCase()}`));
    const copies = [];
    for (const item of source.items) {
      if (!["feat", "attack", "buff"].includes(item.type) || item.isActive === false) continue;
      if (item.type === "feat" && ownIdentities.has(`${item.type}:${item.name.trim().toLowerCase()}`)) continue;
      const data = item.toObject();
      // Retain the AI's feats as normal PF1 items, rather than inventing a second
      // action, charge, feat, defense or special-attack implementation.
      if (data.system?.changes) data.system.changes = data.system.changes.filter(change =>
        !MENTAL.some(key => [key, `${key}Pen`].includes(change.target ?? change.subTarget)));
      if (data.system?.subType === "template") data.system.crOffset = "";
      foundry.utils.setProperty(data, `flags.${MODULE}.sourceActor`, { uuid: source.uuid, id: source.id, name: source.name });
      copies.push(managedData(data, item.uuid));
    }
    const bonusFeats = copies.filter(item => item.type === "feat" && item.system?.subType === "feat").length;
    const installed = host.items.find(item => flag(item)?.uuid === "aggregate-template");
    const ownTemplate = originals.find(item => item.type === "feat" && item.subType === "template" &&
      (item._stats?.compendiumSource === AGGREGATE_UUID || item.name.trim().toLowerCase() === "aggregate"));
    const original = flag(installed)?.original ?? ownTemplate?.toObject();
    const data = clone(original ?? templateData ?? { name: "Aggregate", type: "feat", img: AGGREGATE_ICON,
      system: { subType: "template", abilityType: "na", acquired: true, simple: false, summons: false, description: { value: AGGREGATE_DESCRIPTION } } });
    data.name = "Aggregate";
    data.img = AGGREGATE_ICON;
    data.system.crOffset = "1";
    // These contributions are supplied once by native host preparation. Keep
    // unrelated template automation and replace old duplicate link adjustments.
    const replaced = new Set(["int", "wis", "cha", "intMod", "wisMod", "chaMod", "intPen", "wisPen", "chaPen", "init", "fort", "ref", "will", "allSavingThrows", "bonusFeats", "bonusSkillRanks"]);
    data.system.changes = (data.system.changes ?? []).filter(change => {
      if (["aggfeats", "aggranks"].includes(change._id)) return false;
      const target = change.target ?? change.subTarget;
      return !(replaced.has(target) || (/^skill(?:s|\.)/.test(target) && /@(?:item\.)?_source\./.test(change.formula ?? "")));
    });
    data.system.changes.push(
        { _id: "aggfeats", formula: String(bonusFeats), target: "bonusFeats", type: "untypedPerm", operator: "add", flavor: "Aggregate bonus feats" },
    );
    const template = managedData(data, "aggregate-template");
    if (original) template.flags[MODULE][MANAGED].original = clone(original);
    copies.push(template);
    return copies;
  }

  function isAuthority(actor) {
    if (!actor.isOwner) return false;
    if (game.users?.activeGM) return game.users.activeGM.isSelf;
    return actor.activeOwner?.isSelf ?? game.user.isGM;
  }

  async function synchronize(host) {
    if (!isAuthority(host) || !host.createEmbeddedDocuments) return;
    const link = readLink(host);
    const source = link?.aggregate ? resolveSource(link) : null;
    const active = canUse(host, source) && link?.aggregate;
    if (active) baseline ??= (async () => {
      try { const item = await globalThis.fromUuid?.(AGGREGATE_UUID); return item?.type === "feat" && item.system?.subType === "template" ? item.toObject() : undefined; }
      catch { return undefined; }
    })();
    const wanted = active ? desiredItems(host, source, link, await baseline) : [];
    const managed = host.items.filter(item => flag(item));
    const existing = new Map(managed.map(item => [flag(item).uuid, item]));
    const adopted = wanted.find(data => data.flags[MODULE][MANAGED].original);
    let adoptedId;
    if (adopted) {
      const own = host.items.find(item => item.id === adopted.flags[MODULE][MANAGED].original._id);
      if (own) { existing.set("aggregate-template", own); adoptedId = own.id; }
    }
    const wantedKeys = new Set(wanted.map(data => data.flags[MODULE][MANAGED].uuid));
    const removed = managed.filter(item => !wantedKeys.has(flag(item).uuid) || (adoptedId && flag(item).uuid === "aggregate-template" && item.id !== adoptedId));
    const remove = removed.filter(item => !flag(item).original).map(item => item.id);
    const create = [], update = [];
    for (const item of removed.filter(item => flag(item).original)) {
      const original = clone(flag(item).original);
      foundry.utils.setProperty(original, `flags.${MODULE}.-=${MANAGED}`, null);
      update.push({ ...original, _id: item.id });
    }
    for (const data of wanted) {
      const marker = data.flags[MODULE][MANAGED];
      const old = existing.get(marker.uuid);
      if (!old) create.push(data);
      else if (flag(old)?.signature !== marker.signature) update.push({ ...data, _id: old.id });
    }
    if (remove.length) await host.deleteEmbeddedDocuments("Item", remove);
    if (update.length) await host.updateEmbeddedDocuments("Item", update);
    if (create.length) await host.createEmbeddedDocuments("Item", create);
    if (remove.length || update.length || create.length) refreshActor(host);
  }

  function sync(host) {
    const next = (pending.get(host) ?? Promise.resolve()).catch(() => {}).then(() => synchronize(host));
    pending.set(host, next);
    return next.finally(() => { if (pending.get(host) === next) pending.delete(host); });
  }

  function schedule(source = null) {
    aggregateHosts ??= actorCollection().filter(actor => isAggregate(actor) || actor.items?.some?.(item => flag(item)));
    for (const actor of aggregateHosts) {
      if (source && !sameActor(source, actor) && !sameActor(resolveSource(readLink(actor)), source)) continue;
      sync(actor).catch(error => {
        console.error("PF1 Source Link | Could not synchronize aggregate", actor.uuid, error);
        ui.notifications?.error("Could not synchronize aggregate features. See the console for details.");
      });
    }
  }

  Hooks.on("pf1PrepareBaseActorData", prepare);
  Hooks.once("pf1PostInit", registerSkillRankSheet);
  Hooks.once("ready", () => {
    registerSkillRankSheet();
    schedule();
    for (const actor of actorCollection()) if (isAggregate(actor)) refreshActor(actor);
    Hooks.on("updateActor", (actor, changed) => { if (hasLinkChange(changed)) aggregateHosts = null; schedule(actor); });
    for (const hook of ["createActor", "deleteActor"]) Hooks.on(hook, actor => { aggregateHosts = null; schedule(actor); });
    for (const hook of ["updateItem", "createItem", "deleteItem"]) Hooks.on(hook, item => { if (item.actor && !flag(item)) schedule(item.actor); });
  });
  return { isAggregate, canUse, prepare, sync, desiredItems, schedule, prepareSheetSkills, registerSkillRankSheet,
    getContributions: actor => isAggregate(actor) || isFamiliar(actor) ? contributions.get(actor) : undefined };
}
