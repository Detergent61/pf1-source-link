import { MODULE, isHost, readLink, resolveSource, sameActor } from "./links.mjs";
const AI_TYPE = "pf1-ai.ai";
const MENTAL = ["int", "wis", "cha"];
const MANAGED = "aggregateSource";
const AGGREGATE_UUID = "Compendium.oloringal-pf1.monster-templates.Item.VanaYvYyC1YFCnfh";
const AGGREGATE_ICON = "systems/pf1/icons/skills/violet_07.jpg";
// User-supplied template description and paragraph formatting.
const AGGREGATE_DESCRIPTION = `<p><em>"Aggregate"</em> is an acquired template that can be added to any robot (referred to hereafter as the base robot), that gains some of the characteristics of an artificial intelligence (AI) installed in it (referred to hereafter as the base AI). The base robot must have the storage capacity to house the base AI (subject to the GM's discretion). An aggregate retains all the base robot's statistics and special abilities except as noted here. The base AI is not damaged by the destruction of the aggregate, unless the AI is wholly contained within the aggregate's processors (in which case the destruction of the aggregate also destroys the base AI).</p>
<p><strong>CR:</strong> Same as the base robot + 1. When a base AI is housed entirely in an aggregate, defeating the robot is considered the same as defeating the AI-at the GM's discretion this may replace the normal XP award for an AI on its own.</p>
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


const clone = value => foundry.utils.deepClone(value);
const flag = item => item?.flags?.[MODULE]?.[MANAGED];
// Foundry may replace a synthetic Actor object while preserving its UUID.
// Serialize by document identity, not by a transient JavaScript object.
const pending = new Map();
let baseline;

export function aggregateAvailable(host, source) {
  return isHost(host) && game.modules.get("pf1-ai")?.active === true &&
    source?.type === AI_TYPE && !sameActor(host, source) &&
    source.items && !source.items.invalidDocumentIds?.size &&
    MENTAL.every(key => Number.isFinite(source.system?.abilities?.[key]?.total));
}

export function applyAggregate(host, source, state) {
  const system = host.system;
  const own = system.abilities.int;
  state.intelligence = { value: own.value, drain: own.drain ?? 0, supplied: source.system.abilities.int.total };
  for (const key of MENTAL) {
    const ability = source.system.abilities[key];
    Object.assign(system.abilities[key], { value: ability.total, base: ability.total, drain: 0,
      damage: Number(ability.damage) || 0, userPenalty: Math.abs(ability.penalty ?? ability.userPenalty ?? 0) });
  }
  system.details.alignment = source.system.details.alignment;
  system.attributes.init.ability = "int";
  system.attributes.savingThrows.will.ability = "wis";
  for (const key of ["languages", "di", "ci"]) {
    const target = system.traits[key], extra = source.system.traits?.[key];
    if (!target || !extra) continue;
    for (const id of extra.standard ?? extra.total ?? extra) target.standard.add(id);
    for (const name of extra.custom ?? []) target.custom.add(name);
  }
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

// PF1 v12 stores Changes by ID. Backups inside existing flags can still be
// v11 arrays because the system only migrates the live Item's system data.
function changeMap(changes, keep = () => true) {
  const result = {};
  for (const [key, change] of Object.entries(changes ?? {})) {
    if (!change || !keep(change, key)) continue;
    const id = Array.isArray(changes) ? change._id || ("sl" + key.padStart(6, "0")) : key;
    result[id] = { ...change, _id: id };
  }
  return result;
}

function desiredItems(host, source, templateData) {
  const originals = host.items.filter(item => !flag(item));
  const ownIdentities = new Set(originals.map(item => `${item.type}:${item.name.trim().toLowerCase()}`));
  const copies = [];
  for (const item of source.items) {
    if (flag(item) || !["feat", "attack", "buff"].includes(item.type) || item.isActive === false) continue;
    if (item.type === "feat" && ownIdentities.has(`${item.type}:${item.name.trim().toLowerCase()}`)) continue;
    const data = item.toObject();
    // Retain the AI's feats as normal PF1 items, rather than inventing a second
    // action, charge, feat, defense or special-attack implementation.
    if (data.system?.changes) data.system.changes = changeMap(data.system.changes, change =>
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
  data.system.changes = changeMap(data.system.changes, (change, key) => {
    if (["aggfeats", "aggranks"].includes(change._id ?? key)) return false;
    const target = change.target ?? change.subTarget;
    return !(replaced.has(target) || (/^skill(?:s|\.)/.test(target) && /@(?:item\.)?_source\./.test(change.formula ?? "")));
  });
  data.system.changes.aggfeats = { _id: "aggfeats", formula: String(bonusFeats), target: "bonusFeats",
    type: "untypedPerm", operator: "add" };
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


async function loadTemplate() {
  try {
    const item = await foundry.utils.fromUuid(AGGREGATE_UUID);
    if (item?.type === "feat" && item.system.subType === "template") return item.toObject();
  } catch (error) {
    console.warn("PF1 Source Link | Using bundled Aggregate template", error);
  }
}

async function synchronize(host, explicitRemoval) {
  if (!isHost(host) || !isAuthority(host) || !host.createEmbeddedDocuments) return;
  const link = readLink(host);
  let wanted = [];
  if (link?.aggregate) {
    // A missing actor, invalid document or pending AI migration is never an unlink.
    if (!aggregateAvailable(host, resolveSource(link))) return;
    const template = await (baseline ??= loadTemplate());
    const current = readLink(host);
    const source = resolveSource(current);
    if (!current?.aggregate || !isAuthority(host) || !aggregateAvailable(host, source)) return;
    wanted = desiredItems(host, source, template);
  } else if (!explicitRemoval) return;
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
    const original = flag(item).original;
    update.push(templateUpdate(item, original, null));
  }
  for (const data of wanted) {
    const marker = data.flags[MODULE][MANAGED];
    const old = existing.get(marker.uuid);
    if (!old) create.push(data);
    else if (flag(old)?.signature !== marker.signature) {
      if (marker.uuid === "aggregate-template") update.push(templateUpdate(old, data, marker));
      else {
        if (data.system.changes) data.system.changes = _replace(data.system.changes);
        update.push({ ...data, _id: old.id });
      }
    }
  }

  // Complete replacements before removing superseded copies. Never delete an adopted template.
  if (update.length) await host.updateEmbeddedDocuments("Item", update, { pf1SourceLinkSync: true });
  if (create.length) await host.createEmbeddedDocuments("Item", create, { pf1SourceLinkSync: true });
  if (remove.length) await host.deleteEmbeddedDocuments("Item", remove, { pf1SourceLinkSync: true });
  return !!(update.length || create.length || remove.length);
}

// Restrict adoption and restoration to the fields managed here. Do not
// overwrite an edited description or reintroduce unrelated pre-v12 fields.
function templateUpdate(item, data, marker) {
  return {
    _id: item.id, name: data.name, img: data.img,
    system: { crOffset: data.system.crOffset ?? "", changes: _replace(changeMap(data.system.changes)) },
    flags: { [MODULE]: { [MANAGED]: marker ?? _del } }
  };
}

// An unlinked token inherits the base actor's items unless its ActorDelta
// explicitly changes them. A token which inherits the same Aggregate source
// should inherit those managed copies as well; writing them independently
// races the base actor's synchronization and creates redundant deltas.
function inheritedBase(host) {
  if (!host.isToken) return;
  const token = host.parent;
  const base = token?.baseActor;
  const link = readLink(host), baseLink = readLink(base);
  if (!base || !link?.aggregate || !baseLink?.aggregate) return;
  if (!sameActor(resolveSource(link), resolveSource(baseLink))) return;
  return base;
}

function hasRelevantTokenItems(host, base) {
  const items = host.parent?.delta?._source?.items;
  // If the delta cannot be inspected, retain independent synchronization.
  if (!Array.isArray(items)) return true;
  return items.some(item => {
    if (item.flags?.[MODULE]?.[MANAGED]) return true;
    const type = item.type ?? base.items.get?.(item._id)?.type;
    return ["feat", "attack", "buff"].includes(type);
  });
}

export function syncAggregate(host, explicitRemoval = false) {
  if (!isHost(host) || (!readLink(host)?.aggregate && !explicitRemoval)) return;
  const key = host.uuid ?? host;
  const existing = pending.get(key);
  if (existing) {
    existing.host = host;
    existing.requested = true;
    existing.explicitRemoval ||= explicitRemoval;
    return existing.promise;
  }
  const state = { host, requested: true, explicitRemoval, promise: null };
  state.promise = Promise.resolve()
    .then(async () => {
      while (state.requested) {
        state.requested = false;
        const removal = state.explicitRemoval;
        state.explicitRemoval = false;
        // Re-resolve after earlier jobs: token deltas can replace their actor.
        const requestedHost = state.host;
        let current = requestedHost.isToken ? requestedHost.parent?.actor ?? requestedHost : requestedHost;
        const base = !removal && inheritedBase(current);
        if (base && !hasRelevantTokenItems(current, base)) continue;
        if (base) {
          // Reconcile base items first; otherwise it can delete an inherited
          // item while the synthetic Actor is trying to delete the same ID.
          await (pending.get(base.uuid ?? base)?.promise ?? syncAggregate(base));
          current = current.parent?.actor ?? current;
        }
        if (await synchronize(current, removal)) {
          Hooks.callAll("pf1SourceLinkAggregateSynchronized", current);
        }
      }
      // Drop the entry synchronously before resolving so a new request cannot
      // be attached after the loop has already finished.
      if (pending.get(key) === state) pending.delete(key);
    })
    .catch(error => {
      console.error("PF1 Source Link | Could not synchronize Aggregate", host.uuid, error);
      ui.notifications.error("Could not synchronize Aggregate features. See the console for details.");
    })
    .finally(() => { if (pending.get(key) === state) pending.delete(key); });
  pending.set(key, state);
  return state.promise;
}
