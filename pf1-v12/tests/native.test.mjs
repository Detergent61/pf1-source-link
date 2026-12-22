// Run with Node 24 against a trusted installation, never a world database.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MODULE, FLAG, sourceFor, readLink, linkChanged, invalidate } from "../links.mjs";
import { contribution } from "../inheritance.mjs";
import { syncAggregate } from "../aggregate.mjs";

const root = process.env.PF1_V12_SYSTEM ?? path.join(process.env.LOCALAPPDATA, "FoundryVTT/Data/systems/pf1");
const map = JSON.parse(fs.readFileSync(path.join(root, "pf1.mjs.map"), "utf8"));
const pfVersion = JSON.parse(fs.readFileSync(path.join(root, "system.json"))).version;
assert.match(pfVersion, /^12\./);
function source(name) {
  const i = map.sources.findIndex(k => k.endsWith("/module/" + name + ".mjs"));
  assert.ok(i >= 0, name);
  return map.sourcesContent[i].replaceAll("\r", "");
}
function method(file, name) {
  const s = source(file), i = s.indexOf("  " + name + "(");
  assert.ok(i >= 0, name);
  return s.slice(i, s.indexOf("\n  }\n", i) + 4);
}
function extract(file, ...names) {
  return Function("return class {" + (file.endsWith("skill-model") ? "#identifier; #path;" : "") + names.map(name => method(file, name)).join("\n") + "}")();
}
const actorFile = "documents/actor", modelFile = "models/actor/abstract/base-character-model";
const sheetFile = "applications/actor/abstract/base-character-sheet";
const Actor = extract(actorFile, "getRollData", "async rollSkill", "_getSkill");
const Model = extract(modelFile, "_prepareSkills", "async rollSave", "_addReactiveValues", "get mindless");
const Sheet = extract(sheetFile, "_prepareSkills", "#prepareSkill", "_handleSkillErrors");
const Item = extract("documents/item", "getRollData");
const Action = extract("models/components/action", "getRollData");
const Skill = extract("models/item/skill-model", "async use", "get fullIdentifier", "get path");
// The SkillModel caches both slugs in private fields.
const nativeSkills = source(modelFile);
const skillChanges = Function("changes", nativeSkills.slice(nativeSkills.indexOf("    const addSkillChanges ="),
  nativeSkills.indexOf("    // Add base attack modifiers shared")));
const hooks = {};
const actors = new Map(), docs = new Map();
Object.defineProperty(actors, "contents", { get: () => [...actors.values()] });
const internal = {};
for (const name of ["callHook", "callOldHook"]) {
  const s = source("utils/internal"), start = s.indexOf("export function " + name + "(");
  internal[name] = Function("return " + s.slice(start + 7, s.indexOf("\n}", start) + 2))();
}
function setProperty(obj, key, value) {
  const path = key.split("."), last = path.pop();
  for (const k of path) obj = obj[k] ??= {};
  obj[last] = value;
}
class Change {
  constructor(data) { Object.assign(this, data); }
  get formulaPart() { return String(this.formula); }
}
let nextId = 0;
class VirtualItem {
  constructor(data, { parent }) { Object.assign(this, data, { actor: parent }); }
  _prepareTemporary() {
    const sys = this.system;
    sys.fullIdentifier = [sys.grouping, sys.identifier].filter(Boolean).join(".");
    sys._prepareDependentData = () => { sys.cs = false; };
    if (sys.subskills) sys.subSkills = {};
  }
}
Object.assign(globalThis, {
  Hooks: {
    events: hooks, on(name, fn) { (hooks[name] ??= []).push(fn); },
    once(name, fn) { this.on(name, fn); },
    callAll(name, ...args) { for (const cb of hooks[name] ?? []) cb(...args); },
    call(name, ...args) { this.callAll(name, ...args); return true; }
  },
  _loc: x => x, _replace: x => x, _del: null, ChatMessage: { getSpeaker: () => ({}) },
  CONFIG: { Item: { documentClass: VirtualItem } },
  game: {
    actors, user: { isGM: true }, system: { id: "pf1" },
    modules: new Map([[MODULE, { active: true, version: "test" }]]),
    i18n: { localize: k => k, format: k => k }
  },
  pf1: {
    utils: { internal, deepClone: structuredClone, changes: { getHighestChanges: c => c } },
    models: { actor: { abstract: { BaseCharacterModel: Model } }, components: { MetaChange: Change } },
    applications: { actor: { abstract: { BaseCharacterSheetPF: Sheet } } },
    registry: { actions: { skill: { getSkill: () => ({}) } } },
    dice: { d20Roll: o => o, RollPF: { safeRollSync: s => ({ total: Number(s) }) } },
    settings: { fractional: true },
    config: { classSkillBonus: 3, abilitiesShort: {}, movementSkills: new Set(),
      savingThrows: { fort: { label: "Fort" } }, favoredClassTypes: new Set(["base"]),
      backgroundSkillClasses: new Set(["base"]), backgroundSkillsPerLevel: 2,
      classFractionalSavingThrowFormulas: { goodSaveBonus: "2" } }
  },
  foundry: {
    applications: { api: { HandlebarsApplicationMixin: base => base, ApplicationV2: class {} } },
    utils: { fromUuidSync: uuid => docs.get(uuid), fromUuid: async () => undefined, randomID: () => String(++nextId),
      deepClone: structuredClone, mergeObject: Object.assign, setProperty,
      logCompatibilityWarning: msg => { throw Error(msg); } }
  },
  ui: { notifications: { error: msg => { throw Error(msg); } } }
});
if (process.env.TEST_LIBWRAPPER) {
  globalThis.libWrapper = { register(id, key, wrapper, type) {
    assert.equal(id, MODULE);
    assert.equal(type, "WRAPPER");
    const bits = key.split("."), name = bits.pop(), obj = bits.reduce((v, k) => v[k], globalThis);
    const original = obj[name];
    assert.equal(typeof original, "function");
    obj[name] = function(...args) { return wrapper.call(this, original.bind(this), ...args); };
  } };
}

function actor(id, token = false) {
  const a = Object.assign(new Actor(), {
    id, name: id, documentName: "Actor", uuid: token ? "Scene.s.Token." + id + ".Actor.base" : "Actor." + id,
    type: "npc", flags: {}, items: [], apps: {}, isOwner: true, isToken: token,
    itemTypes: { class: [], skill: [] }, skills: new Map(), resets: 0, builds: 0,
    getFlag(s,k) { return this.flags[s]?.[k]; },
    getContextNotesParsed: async () => [], _getContextConditions: () => [],
    getPathChanges: (...paths) => a.changes.filter(c => paths.includes("system.attributes.savingThrows." + c.target + ".total")
      || paths.includes("system.skills." + c.target.replace("skill.~","") + ".mod")),
    reset() {
      this.resets++; this._rollData = null;
      Hooks.callAll("pf1.actor.prepareBaseData", this);
      this.skills.clear();
      for (const item of this.itemTypes.skill) {
        item.system.rank = item._source.system.rank;
        this.skills.set(item.system.fullIdentifier, item);
      }
      this.system._prepareSkills();
      this.changes = [];
      skillChanges.call(this.system, this.changes);
      Hooks.callAll("pf1.change.defaults", this, this.changes);
    }
  });
  a.system = Object.assign(new Model(), {
    parent: a, details: { skills: { bonus: 0 }, alignment: "tn" }, traits: {},
    attributes: { hp: { max: 41, offset: -5 }, wounds: {}, vigor: {}, init: {}, woundThresholds: {},
      savingThrows: { fort: {}, will: {}, ref: {} } },
    abilities: { int: { mod: 0, value: 10, total: 10 }, wis: { total: 12 }, cha: { total: 12 } },
    _getDefenseNotes: () => ({}),
    getRollData() {
      a.builds++;
      return { actorId: a.id, attributes: structuredClone(a.system.attributes) };
    }
  });
  a.system._addReactiveValues();
  if (!token) actors.set(id,a);
  docs.set(a.uuid, a);
  return a;
}
function item(owner) {
  const it = Object.assign(new Item(), {
    documentName: "Item", type: "buff", id: "buff", uuid: owner.uuid + ".Item.buff",
    actor: owner, parent: owner, flags: {}, getFlag(s,k) { return this.flags[s]?.[k]; },
    system: { getRollData(options) { return { ...owner.getRollData(options), item: {} }; } }
  });
  owner.items.push(it);
  return it;
}
function link(doc, source, mode) {
  doc.flags[MODULE] = { sourceActor: { uuid: source.uuid, id: source.id, ...(mode ? { [mode]: true } : {}) } };
}
function skill(a, id, rank, extras = {}) {
  const original = { rank, identifier: id, ...extras };
  const item = { actor: a, _source: { system: original }, toObject: () => ({ name: id, system: structuredClone(original) }) };
  item.system = Object.assign(new Skill(), { parent: item, ...original });
  if (extras.subskills) item.system.subSkills = {};
  a.itemTypes.skill.push(item);
  return item;
}
function budget(a, background = false) {
  const sheet = Object.assign(new Sheet(), { actor: a, document: a, _settings: { skills: { background } } });
  a.getSkillTree = () => ({ adventure: { id: "adventure", skills: a.itemTypes.skill.map(item => ({ item, children: [] })) } });
  const context = { system: a.system, tabs: { skills: {} } };
  sheet._prepareSkills(context);
  return context.skills.ranks;
}
const suitePath = new URL("../../../pf1-damage-suite/pf1-v12/", import.meta.url);
const master = actor("master"), familiar = actor("familiar"), caster = actor("caster");
const only = actor("only"), buff = item(familiar), loneBuff = item(only);
link(familiar, master, "familiar"); link(buff, caster); link(loneBuff, caster);
const action = new Action();
Object.defineProperty(action, "item", { value: buff });
const cls = (babBase, base, good, hitDice = 1) => ({ subType: "base",
  system: { babBase, subType: "base", skillsPerLevel: 2, hitDice, savingThrows: { fort: { base, good } } } });
master.itemTypes.class.push(cls(4.5, 1.5, true), cls(1.5, 0.75, true));
familiar.itemTypes.class.push(cls(1, 1, false));
skill(master,"perception",8); skill(master,"craft",0,{subskills:true});
skill(master,"alchemy",5,{grouping:"craft",isBackground:true});
const perception = skill(familiar,"perception",2,{cs:true});
master.reset();
await import("../source-link.mjs");
Hooks.callAll("setup");
Hooks.callAll("ready");
await Promise.resolve();
assert.equal(familiar.resets,1);
assert.equal(only.resets,1);
assert.deepEqual([action.getRollData()._source.actorId, action.getRollData().item._source.actorId],["master","caster"]);
assert.equal(item(familiar).getRollData().item._source, undefined);
assert.equal(only.getRollData()._source, undefined);
assert.equal(loneBuff.getRollData().item._source.actorId, "caster");
assert.equal(familiar.changes.find(c=>c.target==="bab").formula,"5");
assert.equal(familiar.changes.find(c=>c.target==="fort").formula,"3");
assert.equal(familiar.changes.find(c=>c.target==="mhp").formula,"max(0, 20 - @attributes.hp.max)");
assert.equal(perception.system.rank,8);
assert.equal(perception._source.system.rank,2);
assert.equal(familiar.system.skills.craft.subSkills.alchemy.rank,5);
assert.equal(familiar.items.length,2);
assert.deepEqual((await familiar.rollSkill("perception",{skipDialog:true})).parts,["8","3"]);
assert.deepEqual((await familiar.system.rollSave("fort",{skipDialog:true})).parts,["3"]);
assert.deepEqual(budget(familiar,true),{ used:8,allowed:8,bg:{used:5,allowed:7},transferred:0 });
assert.equal(budget(familiar).allowed,13);
familiar.reset();
assert.equal(familiar.itemTypes.skill.length,3);
assert.equal(budget(familiar).used,13);
console.log("PASS PF1",pfVersion,"actions, native skill preparation, roll parts, saves, BAB, HP, virtual subskills and both rank pools");

const oldResets = only.resets;
let renders = 0;
only.apps = { sheet: { rendered: true, render() { renders++; } } };
for (let i=0;i<6;i++) Hooks.callAll("updateItem", item(caster), {});
Hooks.callAll("updateActiveEffect",{documentName:"ActiveEffect",parent:{parent:caster}});
await Promise.resolve();
assert.equal(only.resets, oldResets+1);
assert.equal(renders,1);
assert.ok(linkChanged({flags:{[MODULE]:{"-=sourceActor":null}}}));
assert.ok(linkChanged({"flags.pf1-source-link.sourceActor.uuid":"abc"}));
assert.equal(linkChanged({flags:{pf1:{}}}),false);
const synthetic=actor("token",true);
const syntheticItem=item(only);
link(syntheticItem,synthetic);
assert.equal(sourceFor(syntheticItem),synthetic);
docs.delete(synthetic.uuid);
invalidate(true);
assert.equal(sourceFor(syntheticItem),null);
const A=actor("A"),B=actor("B");
link(A,B);link(B,A);
for(const who of [A,B,A,B]) {
  const data=who.getRollData();
  assert.ok(data._source);
  assert.doesNotThrow(()=>JSON.stringify(data));
  assert.equal(data._source._source,undefined);
}
const self=actor("self");
link(self,self);
assert.equal(self.getRollData()._source,undefined);
const old=actor("old");
old.flags[MODULE]={sourceActor:caster.uuid};
assert.equal(old.getRollData()._source.actorId,"caster");
old.flags[MODULE].sourceActor={id:master.id};
assert.equal(old.getRollData()._source.actorId,"master");
delete old.flags[MODULE];
assert.equal(old.getRollData()._source,undefined);
console.log("PASS item-only dependent refresh, batched effects, token invalidation, circular and legacy links");


const robot=actor("robot"),ai=actor("AI");
ai.type="pf1-ai.ai";
ai.system.abilities.int.total=18;
ai.system.details.alignment="ln";
const trait = (...ids) => ({standard:new Set(ids),custom:new Set()});
robot.system.traits={languages:trait("common"),di:trait(),ci:trait()};
ai.system.traits={languages:trait("elven"),di:trait("fire"),ci:trait()};
skill(ai,"perception",9);
ai.reset();
skill(robot,"perception",2);
robot.itemTypes.class.push(cls(2,1,false));
link(robot,ai,"aggregate");
let writes=[];
const own={_id:"template",name:"Aggregate",type:"feat",system:{subType:"template",crOffset:"2",description:{value:"keep me"},
  changes:{other123:{_id:"other123",target:"ac",formula:"1"},legacy01:{_id:"legacy01",target:"int",formula:"2"}}},flags:{}};
const plain=data=>({...structuredClone(data),id:data._id,uuid:"Actor.AI.Item."+data._id,subType:data.system.subType,
  toObject(){return structuredClone(data)}});
robot.items.push(plain(own),plain({_id:"old",type:"feat",name:"Old",system:{},flags:{[MODULE]:{aggregateSource:{uuid:"Actor.AI.Item.old"}}}}));
ai.items.push(plain({_id:"feat",name:"Technologist",type:"feat",system:{subType:"feat",changes:{
  mental01:{target:"wis",formula:"2"},other234:{target:"speed",formula:"10"}
}},flags:{}}));
robot.createEmbeddedDocuments=async (t,data)=>{
  writes.push(["create",data.length]);
  robot.items.push(...data.map(d=>plain({...d,_id:"new"+(++nextId)})));
};
robot.updateEmbeddedDocuments=async(t,data)=>{
  writes.push(["update",data.length]);
  for (const d of data) {
    const index=robot.items.findIndex(i=>i.id===d._id);
    const old=robot.items[index].toObject();
    robot.items[index]=plain({...old,...d,system:{...old.system,...d.system}});
  }
};
robot.deleteEmbeddedDocuments=async(t,ids)=>{
  writes.push(["delete",ids]);
  robot.items=robot.items.filter(i=>!ids.includes(i.id));
};
const saved=JSON.stringify(robot.items);
await syncAggregate(robot);
robot.reset();
assert.equal(contribution(robot),undefined);
assert.equal(robot.system.abilities.int.value,10);
game.modules.set("pf1-ai",{active:true});
docs.delete(ai.uuid); actors.delete(ai.id);
invalidate(true);
await syncAggregate(robot);
assert.equal(JSON.stringify(robot.items),saved);
docs.set(ai.uuid,ai); actors.set(ai.id,ai);
ai.items.invalidDocumentIds=new Set(["bad"]);
await syncAggregate(robot);
ai.items.invalidDocumentIds.clear();
ai.system.abilities.wis.total=undefined;
await syncAggregate(robot);
ai.system.abilities.wis.total=12;
assert.deepEqual(writes,[]);
assert.equal(readLink(robot).aggregate,true);
console.log("PASS unavailable AI, missing UUID, invalid embedded item and incomplete AI cause zero writes");
robot.reset();
assert.equal(robot.system.abilities.int.value,18);
assert.equal(robot.system.attributes.init.ability,"int");
assert.equal(robot.system.details.alignment,"ln");
assert.deepEqual([...robot.system.traits.languages.standard],["common","elven"]);
assert.equal(robot.changes.some(c=>c.target==="bab"),false);
robot.system.abilities.int.total=18; robot.system.abilities.int.mod=4;
assert.deepEqual(budget(robot),{used:9,allowed:9,bg:{used:0,allowed:0},transferred:0});
await syncAggregate(robot);
assert.equal(robot.items.length,2);
assert.equal(robot.items[0].system.crOffset,"1");
assert.equal(robot.items[0].system.description.value,"keep me");
assert.equal(robot.items[1].flags[MODULE].sourceActor.uuid,ai.uuid);
assert.equal(robot.items[0].system.changes.aggfeats.formula,"1");
assert.deepEqual(Object.keys(robot.items[0].system.changes),["other123","aggfeats"]);
assert.deepEqual(Object.keys(robot.items[1].system.changes),["other234"]);
assert.deepEqual(writes,[["update",1],["create",1],["delete",["old"]]]);
writes=[];
await syncAggregate(robot);
assert.deepEqual(writes,[]);
game.modules.get("pf1-ai").active=false;
await syncAggregate(robot);
delete robot.flags[MODULE];
await syncAggregate(robot);
assert.deepEqual(writes,[]);
// PF1 migrates the live item, but a template snapshot saved in a v11 flag can still be an array.
const backup=robot.items[0].flags[MODULE].aggregateSource.original;
backup.system.changes=Object.values(backup.system.changes);
await syncAggregate(robot,true);
assert.equal(robot.items.length,1);
assert.equal(robot.items[0].system.crOffset,"2");
assert.deepEqual(robot.items[0].system.changes,own.system.changes);
assert.equal(robot.items[0].system.description.value,"keep me");
console.log("PASS simulated AI availability, budget, template adoption, idempotent sync and explicit restore");

if (fs.existsSync(new URL("module.json",suitePath))) {
  const hot=await import(new URL("src/health-over-time/source-link-integration.mjs",suitePath));
  const phm=await import(new URL("scripts/phm/temporary-hp.js",suitePath));
  const match=await import(new URL("scripts/damage-recorder/source-matching.js",suitePath));
  const rec=await import(new URL("scripts/damage-recorder/state.js",suitePath));
  const src=await import(new URL("scripts/phm/source-actor.js",suitePath));
  assert.equal(hot.resolveLinkedSourceActor({document:buff}),caster);
  assert.equal(phm.resolveLinkedTemporaryHpSourceActor(buff),caster);
  assert.ok(match.createDamageSourceContext(null,{item:buff}).actorUuids.has(caster.uuid));
  assert.equal(src.resolveSourceActorFromOptions({item:buff}),familiar);
  assert.equal(src.resolveSourceActorFromOptions({item:buff,sourceActor:caster}),caster);
  const counter=item(caster);
  counter.flags["pf1-damage-recorder"]={config:{enabled:true,resets:["turnStart"]}};
  Hooks.on("pf1.rollData",(doc,data)=>{if(doc.documentName==="Actor")rec.applyActorRecordedDamageRollData(doc,data)});
  caster._rollData=null;
  const total=()=>buff.getRollData().item._source.damage.record.total;
  assert.equal(total(),0);
  rec.recordDamageForActor(caster,7);
  assert.equal(total(),7);
  rec.resetTurnStart(caster);
  assert.equal(total(),0);
  console.log("PASS v12 Damage Suite linked periodic effects, temporary HP, action ownership and recorder 0 -> 7 -> 0");
} else console.warn("SKIP sibling Damage Suite v12 unavailable");

const baseCount=caster.builds;
for (let i=0;i<50;i++) buff.getRollData();
assert.ok(caster.builds-baseCount<=1);
delete familiar.flags[MODULE];
familiar.reset();
assert.equal(familiar.itemTypes.skill.length,1);
assert.equal(perception.system.rank,2);
assert.equal(familiar.getRollData()._source,undefined);
console.log("PASS burst roll caching and unlink restores owned skills");

