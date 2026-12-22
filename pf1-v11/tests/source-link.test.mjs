import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../source-link.mjs", import.meta.url), "utf8").replace(/^import .*createAggregateSupport.*;\r?\n/m, "");
const aggregateSource = readFileSync(new URL("../aggregate.mjs", import.meta.url), "utf8").replace("export function createAggregateSupport", "function createAggregateSupport");
const moduleId = "pf1-source-link";

function harness() {
	const callbacks = new Map();
	const timers = new Map();
	const counts = { timers: 0, resolutions: 0, templates: 0, dialogs: 0 };
	let now = 1;
	const Hooks = {
		on(name, callback) {
			const entries = callbacks.get(name) ?? [];
			entries.push(callback);
			callbacks.set(name, entries);
		},
		once(name, callback) { this.on(name, callback); },
		callAll(name, ...args) {
			for (const callback of callbacks.get(name) ?? []) callback(...args);
		},
	};
	class Actor {
		constructor(id, uuid = `Actor.${id}`) {
			Object.assign(this, {
				id, uuid, name: id, documentName: "Actor", flags: {}, _rollData: null,
				calls: 0, resets: 0, preparations: 0, skillReads: 0, isOwner: true, items: [],
				system: { attributes: { hp: { value: 20, max: 20 } }, skills: {} },
			});
		}
		getFlag(scope, key) { return this.flags[scope]?.[key]; }
		async setFlag(scope, key, value) {
			this.flags[scope] ??= {};
			this.flags[scope][key] = value;
			this.prepareData();
			Hooks.callAll("updateActor", this, { [`flags.${scope}.${key}`]: value });
		}
		async unsetFlag(scope, key) {
			delete this.flags[scope]?.[key];
			this.prepareData();
			Hooks.callAll("updateActor", this, { [`flags.${scope}.-=${key}`]: null });
		}
		getRollData() {
			assert.ok(++this.calls < 1000, "roll-data recursion must terminate");
			// PF1 shallow-copies its cached data, dispatches every hook, then stores a WeakRef.
			const result = { ...(this._rollData?.deref() ?? structuredClone(this.system)), actorId: this.uuid };
			Hooks.callAll("pf1GetRollData", this, result);
			this._rollData = new WeakRef(result);
			return result;
		}
		getSkillInfo(id) {
			this.skillReads++;
			const [key, sub] = id.split(".");
			const data = this.getRollData();
			return sub ? data.skills[key]?.subSkills?.[sub] : data.skills[key];
		}
		prepareData() {
			this.preparations++;
			this._rollData = null;
			Hooks.callAll("pf1PrepareDerivedActorData", this);
		}
		reset() { this.resets++; this.prepareData(); }
	}
	class Item {
		constructor(actor = null) {
			Object.assign(this, { id: "item", uuid: "Item.item", documentName: "Item", actor, flags: {}, isOwner: true });
		}
		getFlag(scope, key) { return this.flags[scope]?.[key]; }
		getRollData() {
			const result = { ...this.actor?.getRollData(), item: {} };
			Hooks.callAll("pf1GetRollData", this, result);
			return result;
		}
	}
	class FormApplication {
		constructor(object) { this.object = object; this.options = { classes: [] }; }
		render() { counts.dialogs++; return this; }
		bringToTop() {}
	}
	const game = {
		actors: new Map(), user: { isGM: true },
		modules: new Map([[moduleId, { active: true, version: "test" }]]),
		i18n: { localize: (key) => key, format: (key) => key },
	};
	Object.defineProperty(game.actors, "contents", { get: () => [...game.actors.values()] });
	const documents = new Map();
	const context = vm.createContext({
		Actor, Item, FormApplication, Hooks, game, WeakRef, structuredClone, queueMicrotask,
		ui: { windows: {}, notifications: { warn() {} } },
		console: { log() {}, warn() {}, error() {} },
		CONST: { DEFAULT_TOKEN: "default.png" },
		performance: { now: () => now },
		setTimeout(callback) { const id = ++counts.timers; timers.set(id, callback); return id; },
		clearTimeout(id) { timers.delete(id); },
		fromUuidSync(uuid) {
			counts.resolutions++;
			return documents.get(uuid) ?? [...game.actors.values()].find((actor) => actor.uuid === uuid) ?? null;
		},
		pf1: { config: { classSkillBonus: 3 } },
		document: {
			createElement() {
				counts.templates++;
				const config = { removed: false, remove() { this.removed = true; }, querySelector() { return null; } };
				return { content: { querySelector: () => config } };
			},
		},
	});
	vm.runInContext(aggregateSource + "\n" + source + `\n globalThis.testApi = {
		SourceLinkUI, showSourceLinkUI, getFamiliarMaster,
		aggregate, enhanceAggregateSheet, enhanceAggregateTooltip,
		hasSourceLinkFlagChange, refreshActorSourceDependents, createSourceLinkConfig,
		getCachedSourceRollData, setTemplates() { configTemplates.item = configTemplates.actor = () => ''; }
	};`, context);
	Hooks.callAll("ready");
	function actor(id, uuid) {
		const actor = new Actor(id, uuid);
		game.actors.set(id, actor);
		Hooks.callAll("createActor", actor);
		return actor;
	}
	function link(doc, sourceActor, extra = {}) {
		doc.flags[moduleId] = { sourceActor: { uuid: sourceActor.uuid, id: sourceActor.id, name: sourceActor.name, ...extra } };
		if (doc instanceof Actor) Hooks.callAll("updateActor", doc, { [`flags.${moduleId}.sourceActor`]: doc.flags[moduleId].sourceActor });
		return doc;
	}
	return { context, api: context.testApi, Hooks, game, actor, Actor, Item, link, timers, counts, documents, advance: (ms) => { now += ms; } };
}

function linkedSkillWarningFixture(h, mode) {
	const actor = h.actor("skill-warning");
	let active = mode;
	h.api.aggregate.getContributions = document => document === actor && active ? { mode: active } : undefined;
	const classes = new Set(["lil-new-actor-tab-warning", "unrelated-warning"]);
	let reads = 0;
	const tab = { classList: { remove(...names) { names.forEach(name => classes.delete(name)); } } };
	const root = { querySelector(selector) {
		assert.equal(selector, '.sheet-navigation [data-tab="skills"]');
		reads++;
		return tab;
	} };
	return { actor, sheet: { actor }, root, classes, reads: () => reads, unlink: () => { active = null; } };
}

test("linked Skills guide warnings use corrected PF1 totals after either render-hook order", async () => {
	for (const mode of ["aggregate", "familiar"]) {
		for (const ranks of [
			{ allowed: 8, used: 8, bgAllowed: 0, bgUsed: 0 },
			{ allowed: 8, used: 8, bgAllowed: 6, bgUsed: 6 },
			{ allowed: 0, used: 0 },
		]) {
			const h = harness(), f = linkedSkillWarningFixture(h, mode);
			const reconcile = h.context.reconcileLinkedSkillWarning;
			// PF1 dispatches overlapping class render hooks; Little Helper may run later.
			for (let i = 0; i < 3; i++) reconcile(f.sheet, f.root, { skillRanks: ranks });
			f.classes.add("lil-new-actor-tab-warning");
			await Promise.resolve();
			assert.equal(f.classes.has("lil-new-actor-tab-warning"), false, mode);
			assert.equal(f.classes.has("unrelated-warning"), true);
			assert.equal(f.reads(), 1, "overlapping render hooks share one reconciliation");
		}
	}
});

test("linked Skills guide keeps real adventure/background allocation warnings", async () => {
	for (const mode of ["aggregate", "familiar"]) {
		for (const ranks of [
			{ allowed: 9, used: 8, bgAllowed: 0, bgUsed: 0 },
			{ allowed: 7, used: 8, bgAllowed: 0, bgUsed: 0 },
			{ allowed: 8, used: 8, bgAllowed: 7, bgUsed: 6 },
			{ allowed: 8, used: 8, bgAllowed: 5, bgUsed: 6 },
			{ allowed: NaN, used: 8 },
		]) {
			const h = harness(), f = linkedSkillWarningFixture(h, mode);
			h.context.reconcileLinkedSkillWarning(f.sheet, f.root, { skillRanks: ranks });
			await Promise.resolve();
			assert.equal(f.classes.has("lil-new-actor-tab-warning"), true, mode);
			assert.equal(f.reads(), 0, "genuine or unknown budgets leave Little Helper untouched");
		}
	}
});

test("Skills guide reconciliation ignores normal links, unlinks and superseded renders", async () => {
	const h = harness(), f = linkedSkillWarningFixture(h, null);
	const reconcile = h.context.reconcileLinkedSkillWarning;
	const balanced = { skillRanks: { allowed: 8, used: 8 } };
	reconcile(f.sheet, f.root, balanced);
	await Promise.resolve();
	assert.equal(f.classes.has("lil-new-actor-tab-warning"), true);

	const linked = linkedSkillWarningFixture(h, "aggregate");
	reconcile(linked.sheet, linked.root, balanced);
	linked.unlink();
	await Promise.resolve();
	assert.equal(linked.classes.has("lil-new-actor-tab-warning"), true);

	const latest = linkedSkillWarningFixture(h, "familiar");
	reconcile(latest.sheet, latest.root, balanced);
	reconcile(latest.sheet, latest.root, { skillRanks: { allowed: 9, used: 8 } });
	await Promise.resolve();
	assert.equal(latest.classes.has("lil-new-actor-tab-warning"), true);
	assert.equal(latest.reads(), 0, "the latest render context wins");
});

test("linked bursts reuse one source build and one timer, with a firm expiry", () => {
	const h = harness();
	const sourceActor = h.actor("source");
	const item = h.link(new h.Item(), sourceActor);
	for (let i = 0; i < 100; i++) assert.equal(item.getRollData().item._source.attributes.hp.value, 20);
	assert.equal(sourceActor.calls, 1);
	assert.equal(h.counts.resolutions, 1);
	assert.equal(h.counts.timers, 1);
	h.advance(499);
	item.getRollData();
	assert.equal(sourceActor.calls, 1);
	h.advance(2);
	item.getRollData();
	assert.equal(sourceActor.calls, 2, "expiry also works before the timer callback can run");
	for (const callback of [...h.timers.values()]) callback();
	item.getRollData();
	assert.equal(sourceActor.calls, 3);
});

test("PF1 cache invalidation and changes in combat or targeting refresh source data", () => {
	const h = harness();
	const actor = h.actor("source");
	const item = h.link(new h.Item(), actor);
	item.getRollData();
	actor.system.attributes.hp.value = 8;
	actor._rollData = null;
	assert.equal(item.getRollData().item._source.attributes.hp.value, 8);
	h.game.combat = { id: "combat", round: 1, turn: 0 };
	item.getRollData();
	h.game.combat.turn++;
	item.getRollData();
	h.Hooks.callAll("targetToken", h.game.user);
	item.getRollData();
	assert.equal(actor.calls, 5);
});

test("actors without a usable PF1 cache cannot hide later invalidation", () => {
	const h = harness();
	const actor = h.actor("source");
	actor.getRollData = () => ({ value: ++actor.calls });
	const item = h.link(new h.Item(), actor);
	assert.equal(item.getRollData().item._source.value, 1);
	assert.equal(item.getRollData().item._source.value, 2);
});

test("actor-wide and item links coexist and action hooks preserve both paths", () => {
	const h = harness();
	const owner = h.link(h.actor("owner"), h.actor("actor-source"));
	const item = h.link(new h.Item(owner), h.actor("item-source"));
	const data = item.getRollData();
	h.Hooks.callAll("pf1GetRollData", { item }, data);
	assert.equal(data._source.actorId, "Actor.actor-source");
	assert.equal(data.item._source.actorId, "Actor.item-source");
	delete item.flags[moduleId];
	h.Hooks.callAll("pf1GetRollData", item, data);
	assert.equal(data.item._source, undefined);
	assert.equal(data._source.actorId, "Actor.actor-source");
});

test("cyclic links never reuse a tree truncated for a different root", () => {
	const h = harness();
	const a = h.actor("a"), b = h.actor("b");
	h.link(a, b);
	h.link(b, a);
	for (const root of [a, b, a, b]) {
		const data = root.getRollData();
		assert.equal(data.actorId, root.uuid);
		assert.equal(data._source._source.actorId, root.uuid);
		assert.equal(data._source._source._source, undefined);
	}
});

test("distinct token actors sharing a base actor ID are not self links", () => {
	const h = harness();
	const world = h.actor("base");
	const tokenActor = new h.Actor("base", "Scene.scene.Token.token.Actor.base");
	h.link(tokenActor, world, { familiar: true });
	assert.equal(tokenActor.getRollData()._source.actorId, world.uuid);
	assert.equal(h.api.getFamiliarMaster(tokenActor), world);
	const dependent = h.link(h.actor("dependent"), tokenActor);
	h.documents.set(tokenActor.uuid, tokenActor);
	h.Hooks.callAll("updateToken", {}, {});
	dependent.resets = 0;
	h.api.refreshActorSourceDependents(world);
	assert.equal(dependent.resets, 0);
	h.api.refreshActorSourceDependents(tokenActor);
	assert.equal(dependent.resets, 1);
});

test("ID fallbacks and replacement tokens resolve after lifecycle invalidation", () => {
	const h = harness();
	const source = h.actor("source");
	const item = h.link(new h.Item(), source);
	item.flags[moduleId].sourceActor.uuid = "Scene.scene.Token.token";
	assert.equal(item.getRollData().item._source.actorId, source.uuid);
	const replacement = new h.Actor("other", "Scene.scene.Token.token.Actor.other");
	h.documents.set("Scene.scene.Token.token", { actor: replacement });
	h.Hooks.callAll("updateToken", {}, { actorId: "other" });
	assert.equal(item.getRollData().item._source.actorId, replacement.uuid);
});

test("familiar skills use prepared ranks with no getRollData or getSkillInfo calls", () => {
	const h = harness();
	const master = h.actor("master"), familiar = h.actor("familiar");
	for (let i = 0; i < 40; i++) {
		master.system.skills[`s${i}`] = { rank: 5 };
		familiar.system.skills[`s${i}`] = { rank: 0, cs: true, mod: 2 };
	}
	master.system.skills.crf = { rank: 0, subSkills: { art: { rank: 8 } } };
	familiar.system.skills.crf = { rank: 0, subSkills: { art: { rank: 2, cs: true, mod: 6 } } };
	h.link(familiar, master, { familiar: true });
	h.api.aggregate.prepare(familiar);
	assert.equal(master.skillReads, 0);
	assert.equal(master.calls, 0);
	assert.equal(familiar.system.skills.s0.rank, 5);
	assert.equal(familiar.system.skills.crf.subSkills.art.rank, 8);
});

test("nested, flattened, and deleted source flags trigger a refresh", () => {
	const h = harness();
	for (const changed of [
		{ "flags.pf1-source-link.sourceActor": { uuid: "Actor.a" } },
		{ "flags.pf1-source-link.sourceActor.familiar": false },
		{ "flags.pf1-source-link.-=sourceActor": null },
		{ flags: { "pf1-source-link": { "-=sourceActor": null } } },
		{ flags: { "pf1-source-link": { sourceActor: { familiar: true } } } },
		{ "flags.pf1-source-link": { "sourceActor.uuid": "Actor.a" } },
		{ flags: { "-=pf1-source-link": null } },
	]) assert.equal(h.api.hasSourceLinkFlagChange(changed), true, JSON.stringify(changed));
	assert.equal(h.api.hasSourceLinkFlagChange({ "system.attributes.hp.value": 4 }), false);
	assert.equal(h.api.hasSourceLinkFlagChange({ flags: { other: { sourceActor: {} } } }), false);
});

test("aggregate highlighting follows inherited ranks after preparation and clears stale markers", () => {
	const h = harness();
	const ai = h.actor("ai"); ai.type = "pf1-ai.ai";
	ai.system = { abilities: { int: { total: 16 }, wis: { total: 14 }, cha: { total: 12 } }, details: { alignment: "tn" },
		skills: { per: { rank: 8 }, ste: { rank: 3 }, crf: { rank: 0, subSkills: { art: { rank: 6 } } } }, traits: {} };
	const robot = h.link(h.actor("robot"), ai, { aggregate: true }); robot.type = "npc";
	const own = { abilities: { int: { value: 10 }, wis: { value: 10 }, cha: { value: 10 } }, details: {},
		attributes: { init: { ability: "dex" }, savingThrows: { will: { ability: "wis" } } },
		skills: { per: { rank: 2 }, ste: { rank: 9 }, crf: { rank: 0, subSkills: { art: { rank: 1 } } } }, traits: {} };
	robot.system = structuredClone(own);
	h.api.aggregate.prepare(robot);
	assert.equal(robot.system.skills.per.rank, 8);
	assert.equal(robot.system.skills.ste.rank, 9);
	const cells = [];
	function cell() {
		const classes = new Set();
		const result = { textContent: "native", classList: { add: (...names) => names.forEach(n => classes.add(n)), remove: (...names) => names.forEach(n => classes.delete(n)), contains: n => classes.has(n) } };
		cells.push(result); return result;
	}
	function skill(id, subSkill) {
		const mod = cell(), rank = cell();
		return { dataset: { skill: id, subSkill }, mod, rank, querySelector: selector => selector === ".skill-mod" ? mod : rank };
	}
	const rows = [skill("per"), skill("ste"), skill("crf", "art")];
	const abilities = { int: [cell(), cell()], wis: [cell(), cell()], cha: [cell(), cell()] };
	const initiative = cell(), will = cell();
	const root = { querySelectorAll(selector) {
		if (selector === ".koboldworks.aggregate.source-enhanced") return cells.filter(c => c.classList.contains("source-enhanced"));
		if (selector === ".skill[data-skill]") return rows;
		if (selector.startsWith(".ability[")) return abilities[selector.match(/data-ability="(\w+)"/)[1]];
		return [initiative, will];
	} };
	const before = structuredClone(robot.system);
	h.api.enhanceAggregateSheet({ actor: robot }, root);
	for (const row of [rows[0], rows[2]]) {
		assert.equal(row.mod.classList.contains("source-enhanced"), true);
		assert.equal(row.rank.classList.contains("source-enhanced"), true);
	}
	assert.equal(rows[1].mod.classList.contains("source-enhanced"), false);
	assert.equal(initiative.classList.contains("source-enhanced"), true);
	assert.equal(will.classList.contains("source-enhanced"), true);
	assert.equal(abilities.int[0].classList.contains("source-enhanced"), true);
	assert.deepEqual(structuredClone(robot.system), before, "highlighting must preserve native prepared statistics");
	assert.equal(rows[0].mod.textContent, "native");
	const node = () => ({ children: [], classList: { add() {} }, append(...nodes) { this.children.push(...nodes); } });
	h.context.document.createDocumentFragment = node;
	h.context.document.createElement = node;
	const tooltip = { content: node() };
	h.api.enhanceAggregateTooltip({ actor: robot }, "skill.per", tooltip);
	assert.deepEqual(tooltip.content.children[0].children.map(c => c.textContent), ["PF1SourceLink.Title", "PF1SourceLink.AggregateAIRanks", "8", "PF1SourceLink.AggregateOwnRanks", "2", "PF1SourceLink.Difference", "+6"]);
	ai.system.skills.per.rank = 1;
	robot.system = structuredClone(own);
	h.api.aggregate.prepare(robot);
	h.api.enhanceAggregateSheet({ actor: robot }, root);
	assert.equal(rows[0].mod.classList.contains("source-enhanced"), false);
	assert.equal(rows[0].rank.classList.contains("source-enhanced"), false);
	rows[2].mod.classList.add("familiar", "master-enhanced");
	robot.flags[moduleId].sourceActor.aggregate = false;
	h.api.enhanceAggregateSheet({ actor: robot }, root);
	assert.equal(rows[2].mod.classList.contains("source-enhanced"), false);
	assert.equal(rows[2].mod.classList.contains("koboldworks"), true, "preserve the shared marker when switching to familiar highlighting");
	assert.equal(rows[2].mod.classList.contains("master-enhanced"), true);
	assert.equal(ai.calls + ai.skillReads, 0, "highlighting reads prepared contributions without rebuilding source data");
});

test("UI link, familiar toggle, and unlink use Foundry's existing actor preparation", async () => {
	const h = harness();
	const actor = h.actor("target");
	const source = h.actor("source");
	await Promise.resolve();
	const baseSystem = { attributes: { hp: { value: 4, max: 4 } }, skills: {} };
	actor.prepareData = function () {
		this.system = structuredClone(baseSystem);
		this.preparations++;
		this._rollData = null;
		h.Hooks.callAll("pf1PrepareDerivedActorData", this);
	};
	const dialog = new h.api.SourceLinkUI(actor);
	await dialog._linkActor(source.uuid);
	assert.equal(actor.preparations, 1);
	assert.equal(actor.getRollData()._source.actorId, source.uuid);
	await dialog._onFamiliarToggle({ currentTarget: { checked: true }, preventDefault() {}, stopPropagation() {} });
	assert.equal(actor.preparations, 2);
	assert.equal(actor.system.attributes.hp.max, 10);
	await dialog._onFamiliarToggle({ currentTarget: { checked: false }, preventDefault() {}, stopPropagation() {} });
	assert.equal(actor.preparations, 3);
	assert.equal(actor.system.attributes.hp.max, 4);
	await dialog._onUnlink();
	assert.equal(actor.preparations, 4);
	assert.equal(actor.resets, 0, "the update hook must not repeat Foundry's actor reset");
	assert.equal(actor.getRollData()._source, undefined);
});

test("duplicate render hooks reuse controls while relevant changes rebuild them", () => {
	const h = harness();
	h.api.setTemplates();
	const actor = h.actor("target"), source = h.actor("source");
	h.link(actor, source);
	const sheet = { isEditable: true };
	const first = h.api.createSourceLinkConfig(sheet, actor, "actor");
	assert.equal(h.api.createSourceLinkConfig(sheet, actor, "actor", first), first);
	assert.equal(h.counts.templates, 1);
	source.name = "Renamed";
	const second = h.api.createSourceLinkConfig(sheet, actor, "actor", first);
	assert.notEqual(second, first);
	assert.equal(first.removed, true);
	actor.flags[moduleId].sourceActor.familiar = true;
	const third = h.api.createSourceLinkConfig(sheet, actor, "actor", second);
	assert.notEqual(third, second);
	sheet.isEditable = false;
	assert.notEqual(h.api.createSourceLinkConfig(sheet, actor, "actor", third), third);
});

test("aggregate and familiar UI modes exclude one another and normal links remain available", async () => {
	const h = harness();
	const robot = h.actor("robot"), ai = h.actor("ai");
	robot.type = "npc"; ai.type = "pf1-ai.ai";
	await Promise.resolve();
	const dialog = new h.api.SourceLinkUI(robot);
	await dialog._linkActor(ai.uuid);
	const toggle = checked => ({ currentTarget: { checked }, preventDefault() {}, stopPropagation() {} });
	await dialog._onAggregateToggle(toggle(true));
	assert.equal(robot.flags[moduleId].sourceActor.aggregate, true);
	assert.equal(robot.flags[moduleId].sourceActor.familiar, false);
	assert.equal(h.api.getFamiliarMaster(robot), null);
	await dialog._onFamiliarToggle(toggle(true));
	assert.equal(robot.flags[moduleId].sourceActor.aggregate, false);
	assert.equal(robot.flags[moduleId].sourceActor.familiar, true);
	await dialog._onFamiliarToggle(toggle(false));
	assert.equal(robot.flags[moduleId].sourceActor.aggregate, false);
	assert.equal(robot.flags[moduleId].sourceActor.familiar, false);
});

test("focusing an existing link dialog does not open another", () => {
	const h = harness();
	const target = h.actor("target");
	h.context.ui.windows.existing = new h.api.SourceLinkUI(target);
	h.api.showSourceLinkUI(target);
	assert.equal(h.counts.dialogs, 0);
});

test("routine item updates scan only linked actors, and link edits update that list", async () => {
	const h = harness();
	const sourceActor = h.actor("source");
	const dependent = h.link(h.actor("dependent"), sourceActor);
	const unrelated = Array.from({ length: 100 }, (_, i) => h.actor(`unlinked-${i}`));
	await Promise.resolve();
	let unrelatedReads = 0;
	for (const actor of unrelated) actor.getFlag = () => { unrelatedReads++; };
	const item = new h.Item(sourceActor);
	h.Hooks.callAll("updateItem", item, {});
	await Promise.resolve();
	const resets = dependent.resets;
	const resolutions = h.counts.resolutions;
	for (let i = 0; i < 10; i++) h.Hooks.callAll("updateItem", item, { "system.uses.value": i });
	await Promise.resolve();
	assert.equal(unrelatedReads, 0);
	assert.equal(dependent.resets - resets, 1);
	assert.equal(h.counts.resolutions, resolutions, "roll invalidation does not discard actor resolution");
	await unrelated[0].setFlag(moduleId, "sourceActor", { uuid: sourceActor.uuid, id: sourceActor.id });
	const before = unrelated[0].resets;
	h.Hooks.callAll("updateItem", item, {});
	await Promise.resolve();
	assert.equal(unrelated[0].resets, before + 1);
	await unrelated[0].unsetFlag(moduleId, "sourceActor");
	const unlinkedResets = unrelated[0].resets;
	h.Hooks.callAll("updateItem", item, {});
	await Promise.resolve();
	assert.equal(unrelated[0].resets, unlinkedResets);
});

test("a bulk actor save refreshes each dependent and its open sheet once before await resumes", async () => {
	const h = harness();
	const source = h.actor("source");
	const dependent = h.link(h.actor("dependent"), source);
	const otherSource = h.actor("other-source");
	const otherDependent = h.link(h.actor("other-dependent"), otherSource);
	await Promise.resolve();
	dependent.resets = otherDependent.resets = 0;
	let renders = 0;
	let preparedHp;
	dependent.sheet = { rendered: true, render() { renders++; } };
	dependent.prepareData = function () {
		this._rollData = null;
		preparedHp = this.getRollData()._source.attributes.hp.value;
	};
	dependent.getRollData();
	otherDependent.getRollData();
	const resolutions = h.counts.resolutions;
	async function save() {
		source.system.attributes.hp.value = 8;
		source.prepareData();
		for (let i = 0; i < 100; i++) {
			h.Hooks.callAll("updateItem", new h.Item(source), { "system.uses.value": i });
		}
		h.Hooks.callAll("updateActor", source, { system: { attributes: { hp: { value: 8 } } } });
	}
	await save();
	assert.equal(dependent.resets, 1);
	assert.equal(otherDependent.resets, 0);
	assert.equal(renders, 1);
	assert.equal(preparedHp, 8, "derived data must use the final saved source values");
	assert.equal(h.counts.resolutions, resolutions, "batching must retain resolved actors");
	await save();
	assert.equal(dependent.resets, 2, "a later save must get its own refresh");
});

test("item and nested effect lifecycle hooks share one dependent refresh per source", async () => {
	const h = harness();
	const sources = [h.actor("first"), h.actor("second")];
	const dependents = sources.map((source, i) => h.link(h.actor(`dependent-${i}`), source));
	await Promise.resolve();
	for (const dependent of dependents) dependent.resets = 0;
	for (const source of sources) {
		const item = new h.Item(source);
		const effect = { parent: item };
		for (const event of ["createItem", "updateItem", "deleteItem"]) h.Hooks.callAll(event, item, {});
		for (const event of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
			h.Hooks.callAll(event, effect, {});
		}
	}
	await Promise.resolve();
	assert.deepEqual(dependents.map((actor) => actor.resets), [1, 1]);
});

test("actor lifecycle refreshes absorb pending source refreshes and skip deleted dependents", async () => {
	const h = harness();
	const source = h.actor("source");
	const dependent = h.link(h.actor("dependent"), source);
	const deleted = h.link(h.actor("deleted"), source);
	await Promise.resolve();
	dependent.resets = deleted.resets = 0;
	h.Hooks.callAll("updateItem", new h.Item(source), {});
	h.actor("new-actor");
	h.game.actors.delete(deleted.id);
	h.Hooks.callAll("deleteActor", deleted);
	await Promise.resolve();
	assert.equal(dependent.resets, 1);
	assert.equal(deleted.resets, 0);
});

test("Damage Suite resolves links and recorder changes reach linked roll data immediately", {
	skip: !existsSync(new URL("../../pf1-damage-suite/package.json", import.meta.url)),
}, async () => {
	const h = harness();
	const globals = {
		game: h.game, Hooks: h.Hooks, fromUuidSync: h.context.fromUuidSync,
		foundry: { utils: { fromUuidSync: h.context.fromUuidSync } },
	};
	const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	Object.assign(globalThis, globals);
	try {
		const hot = await import("../../pf1-damage-suite/src/health-over-time/source-link-integration.mjs");
		const phm = await import("../../pf1-damage-suite/scripts/phm/temporary-hp.js");
		const matching = await import("../../pf1-damage-suite/scripts/damage-recorder/source-matching.js");
		const recorder = await import("../../pf1-damage-suite/scripts/damage-recorder/state.js");
		const sourceActor = h.actor("source");
		const linkedItem = h.link(new h.Item(), sourceActor);
		assert.equal(hot.resolveLinkedSourceActor({ document: linkedItem }), sourceActor);
		assert.equal(phm.resolveLinkedTemporaryHpSourceActor(linkedItem), sourceActor);
		assert.equal(matching.createDamageSourceContext(null, { item: linkedItem }).actorUuids.has(sourceActor.uuid), true);
		const recordingItem = new h.Item(sourceActor);
		recordingItem.flags["pf1-damage-recorder"] = { config: { enabled: true, resets: ["turnStart"] } };
		sourceActor.items.push(recordingItem);
		h.Hooks.on("pf1GetRollData", (doc, data) => {
			if (doc.documentName === "Actor") recorder.applyActorRecordedDamageRollData(doc, data);
		});
		assert.equal(linkedItem.getRollData().item._source.damage.record.total, 0);
		recorder.recordDamageForActor(sourceActor, 7);
		assert.equal(linkedItem.getRollData().item._source.damage.record.total, 7);
		recorder.resetTurnStart(sourceActor);
		assert.equal(linkedItem.getRollData().item._source.damage.record.total, 0);
	} finally {
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete globalThis[key];
		}
	}
});
