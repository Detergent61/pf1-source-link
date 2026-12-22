import { createAggregateSupport } from "./aggregate.mjs";

const CFG = {
	module: "pf1-source-link",
	flagKey: "sourceActor",
	rollDataRoot: "_source",
};

const EMPTY_ROLL_DATA_PATHS = Object.freeze([]);
const ROLL_DATA_PATHS = Object.freeze({
	item: Object.freeze([`item.${CFG.rollDataRoot}`]),
	actor: Object.freeze([CFG.rollDataRoot]),
});
const FAMILIAR_SAVE_KEYS = Object.freeze(["fort", "ref", "will"]);
const FAMILIAR_HP_RATIO = 0.5;
const SOURCE_ROLL_DATA_CACHE_TTL_MS = 500;
const signedNumberFormatter = new Intl.NumberFormat("en", { signDisplay: "always" });

let sourceActorResolutionCache = new WeakMap();
let sourceRollDataCache = new WeakMap();
let sourceRollDataClearTimeout = null;
let sourceRollDataExpiresAt = 0;
let sourceRollDataRecursions = 0;
let familiarRollOverrideRegistered = false;
let actorSourceLinks = null;
const pendingSourceActorRefreshes = new Set();
const pendingLinkedSkillWarnings = new WeakMap();

const cloneData = (value) => {
	const clone = globalThis.foundry?.utils?.deepClone ?? globalThis.duplicate;
	if (typeof clone === "function") return clone(value);
	if (typeof structuredClone === "function") return structuredClone(value);
	return JSON.parse(JSON.stringify(value));
};

function documentName(doc) {
	return game.user?.isGM ? `${doc.name} [${doc.id}]` : `${doc.id}`;
}

function getDocumentScope(doc) {
	if (globalThis.Item && doc instanceof Item) return "item";
	if (globalThis.Actor && doc instanceof Actor) return "actor";
	if (doc?.documentName === "Item" || doc?.constructor?.documentName === "Item") return "item";
	if (doc?.documentName === "Actor" || doc?.constructor?.documentName === "Actor") return "actor";
	return null;
}

function isActorDocument(doc) {
	return (globalThis.Actor && doc instanceof Actor) || doc?.documentName === "Actor" || doc?.constructor?.documentName === "Actor";
}

function sameActor(left, right) {
	return !!left && !!right && (left === right || (!!left.uuid && left.uuid === right.uuid));
}

function isTokenDocument(doc) {
	return typeof TokenDocument !== "undefined"
		? doc instanceof TokenDocument
		: doc?.documentName === "Token" || doc?.constructor?.documentName === "Token";
}

function normalizeSourceLink(flag) {
	if (typeof flag === "string") {
		const uuid = flag.trim();
		return uuid ? { uuid } : null;
	}

	if (!flag || typeof flag !== "object") return null;
	if (flag.uuid || flag.id) return flag;
	return null;
}

function readSourceLink(doc) {
	const moduleFlags = doc?.flags?.[CFG.module] ?? doc?._source?.flags?.[CFG.module];
	if (moduleFlags && Object.prototype.hasOwnProperty.call(moduleFlags, CFG.flagKey)) {
		return normalizeSourceLink(moduleFlags[CFG.flagKey]);
	}

	return normalizeSourceLink(doc?.getFlag?.(CFG.module, CFG.flagKey));
}

function getSourceLink(doc) {
	const flag = readSourceLink(doc);
	if (flag) return cloneData(flag);
}

function isFamiliarSourceLink(doc, linkData = readSourceLink(doc)) {
	return isActorDocument(doc) && linkData?.familiar === true && linkData?.aggregate !== true;
}

function isActorSourceLink(doc, linkData = readSourceLink(doc)) {
	return isActorDocument(doc) && !!(linkData?.uuid || linkData?.id);
}

async function setSourceLink(doc, linkData) {
	if (linkData.aggregate) linkData.familiar = false;
	sourceActorResolutionCache.delete(doc);
	clearSourceRollDataCache();
	const result = await doc.setFlag(CFG.module, CFG.flagKey, linkData);
	if (isActorDocument(doc)) await aggregate.sync(doc);
	return result;
}

async function delSourceLink(doc) {
	sourceActorResolutionCache.delete(doc);
	clearSourceRollDataCache();
	const result = await doc.unsetFlag(CFG.module, CFG.flagKey);
	if (isActorDocument(doc)) await aggregate.sync(doc);
	return result;
}

function fromUuidSyncSafe(uuid) {
	if (!uuid || typeof uuid !== "string") return null;

	try {
		return globalThis.foundry?.utils?.fromUuidSync?.(uuid)
			?? globalThis.fromUuidSync?.(uuid)
			?? null;
	}
	catch (_error) {
		return null;
	}
}

function resolveActorFromUuid(uuid) {
	const doc = fromUuidSyncSafe(uuid);
	if (isActorDocument(doc)) return doc;
	if (isTokenDocument(doc)) return doc.actor ?? null;
	if (isActorDocument(doc?.actor)) return doc.actor;

	return null;
}

function resolveSourceActor(linkData) {
	if (!linkData) return null;

	const actor = resolveActorFromUuid(linkData.uuid);
	if (actor) return actor;

	if (linkData.id) {
		const actor = game.actors?.get?.(linkData.id);
		if (isActorDocument(actor)) return actor;
	}

	return null;
}

function resolveCachedSourceActor(doc, linkData) {
	const { uuid, id } = linkData;
	const cached = sourceActorResolutionCache.get(doc);
	if (cached && cached.uuid === uuid && cached.id === id) return cached.actor;

	const actor = resolveSourceActor(linkData);
	sourceActorResolutionCache.set(doc, { uuid, id, actor });
	return actor;
}

function getActorImage(actor) {
	return actor?.img
		?? actor?.prototypeToken?.texture?.src
		?? actor?.token?.texture?.src
		?? actor?.token?.img
		?? CONST.DEFAULT_TOKEN;
}

function getHtmlElement(html) {
	if (globalThis.HTMLElement && html instanceof HTMLElement) return html;
	if (Array.isArray(html)) return html[0];
	return html?.[0] ?? html;
}

function isSheetEditable(sheet, doc) {
	return sheet.isEditable ?? sheet.editable ?? doc.isOwner;
}

function getSourceRollDataPaths(doc) {
	return ROLL_DATA_PATHS[getDocumentScope(doc)] ?? EMPTY_ROLL_DATA_PATHS;
}

function clearSourceRollData(scope, rollData) {
	if (!rollData || typeof rollData !== "object") return;

	if (scope === "item") {
		if (rollData.item?.[CFG.rollDataRoot] !== undefined) delete rollData.item[CFG.rollDataRoot];
	}
	else if (scope === "actor" && rollData[CFG.rollDataRoot] !== undefined) {
		delete rollData[CFG.rollDataRoot];
	}
}

function setSourceRollData(scope, rollData, sourceRollData) {
	if (scope === "item") {
		rollData.item ??= {};
		rollData.item[CFG.rollDataRoot] = sourceRollData;
	}
	else if (scope === "actor") {
		rollData[CFG.rollDataRoot] = sourceRollData;
	}
}

function clearSourceRollDataCache() {
	sourceRollDataCache = new WeakMap();
	sourceRollDataExpiresAt = 0;
	if (sourceRollDataClearTimeout !== null) {
		clearTimeout(sourceRollDataClearTimeout);
		sourceRollDataClearTimeout = null;
	}
}

function scheduleSourceRollDataCacheClear() {
	if (sourceRollDataClearTimeout !== null) return;

	sourceRollDataExpiresAt = performance.now() + SOURCE_ROLL_DATA_CACHE_TTL_MS;
	sourceRollDataClearTimeout = setTimeout(clearSourceRollDataCache, SOURCE_ROLL_DATA_CACHE_TTL_MS);
}

function getActorRollDataRef(actor) {
	return actor?._rollData?.deref?.() ?? null;
}

function getRollDataContextStamp() {
	const combat = game.combat ?? game.combats?.viewed;
	return `${combat?.id ?? ""}:${combat?.round ?? ""}:${combat?.turn ?? ""}`;
}

function getCachedSourceRollData(actor) {
	if (!actor?.getRollData) return {};
	if (SourceLink.activeDocuments.has(actor)) {
		sourceRollDataRecursions++;
		return actor.getRollData();
	}
	// Timers cannot expire a cache while a long synchronous roll workflow is running.
	if (sourceRollDataExpiresAt && performance.now() >= sourceRollDataExpiresAt) clearSourceRollDataCache();

	const ref = getActorRollDataRef(actor);
	const stamp = getRollDataContextStamp();
	const cached = sourceRollDataCache.get(actor);
	if (ref && cached?.ref === ref && cached.stamp === stamp) return cached.data;

	const cache = sourceRollDataCache;
	const recursions = sourceRollDataRecursions;
	const data = actor.getRollData();
	const nextRef = getActorRollDataRef(actor);
	// A cycle produces a partial tree specific to the current caller. Do not reuse it.
	if (nextRef && recursions === sourceRollDataRecursions && cache === sourceRollDataCache) {
		sourceRollDataCache.set(actor, {
			data,
			ref: nextRef,
			stamp,
		});
		scheduleSourceRollDataCacheClear();
	}

	return data;
}

function invalidateActorRollData(doc) {
	const actor = isActorDocument(doc) ? doc : doc.actor;
	if (actor && "_rollData" in actor) actor._rollData = null;
	clearSourceRollDataCache();
}

function getOwningActor(doc) {
	if (isActorDocument(doc)) return doc;
	if (isActorDocument(doc?.actor)) return doc.actor;
	if (isActorDocument(doc?.parent)) return doc.parent;
	if (isActorDocument(doc?.parent?.actor)) return doc.parent.actor;
	return null;
}

function refreshActorData(actor) {
	if (!isActorDocument(actor)) return;

	invalidateActorRollData(actor);
	if (typeof actor.reset === "function") actor.reset();
	else if (typeof actor.prepareData === "function") actor.prepareData();
	invalidateActorRollData(actor);

	if (actor.sheet?.rendered) actor.sheet.render(false);
}

function getActorCollection() {
	if (!game.actors) return [];
	if (Array.isArray(game.actors)) return game.actors;
	return game.actors.contents ?? Array.from(game.actors);
}

function refreshActorSourceDependents(sourceActor = null) {
	actorSourceLinks ??= getActorCollection().filter((actor) => isActorSourceLink(actor));
	for (const actor of actorSourceLinks) {
		const linkData = readSourceLink(actor);
		if (!isActorSourceLink(actor, linkData)) continue;

		if (sourceActor) {
			const linkedActor = resolveCachedSourceActor(actor, linkData);
			if (!sameActor(linkedActor, sourceActor)) continue;
		}

		refreshActorData(actor);
	}
}

function refreshAllActorSourceLinks() {
	refreshActorSourceDependents();
}

function scheduleActorSourceDependents(sourceActor = null) {
	const scheduled = pendingSourceActorRefreshes.size > 0;
	pendingSourceActorRefreshes.add(sourceActor);
	if (scheduled) return;

	// Embedded-document batches fire a hook per item/effect. Prepare dependents once
	// after those synchronous hooks finish, before callers awaiting the save resume.
	queueMicrotask(() => {
		const sources = Array.from(pendingSourceActorRefreshes);
		pendingSourceActorRefreshes.clear();
		if (sources.includes(null)) refreshAllActorSourceLinks();
		else for (const actor of sources) refreshActorSourceDependents(actor);
	});
}

function numberOrZero(value) {
	const number = Number(value);
	return Number.isFinite(number) ? number : 0;
}

function signNumber(value) {
	return signedNumberFormatter.format(numberOrZero(value));
}

function getActorClassItems(actor) {
	if (!actor) return [];
	if (actor.itemTypes?.class) return Array.from(actor.itemTypes.class);
	return actor.items?.filter?.((item) => item.type === "class") ?? [];
}

function safeRollTotal(formula, data = {}) {
	const numeric = Number(formula);
	if (Number.isFinite(numeric)) return numeric;

	const roller = globalThis.RollPF ?? globalThis.Roll?.defaultImplementation;
	try {
		const roll = roller?.safeRollSync?.(formula || "0", data);
		return numberOrZero(roll?.total);
	}
	catch (_error) {
		return 0;
	}
}

function getClassBaseSave(cls, saveKey) {
	const preparedBase = cls?.system?.savingThrows?.[saveKey]?.base;
	if (Number.isFinite(Number(preparedBase))) return Number(preparedBase);

	const saveData = cls?.system?.savingThrows?.[saveKey];
	const saveType = saveData?.value;
	const classType = cls?.subType || cls?.system?.subType || "base";
	const formulas = globalThis.pf1?.settings?.fractional
		? globalThis.pf1?.config?.classFractionalSavingThrowFormulas
		: globalThis.pf1?.config?.classSavingThrowFormulas;
	const formula = saveType === "custom"
		? saveData?.custom || "0"
		: formulas?.[classType]?.[saveType] ?? "0";

	return safeRollTotal(formula, {
		level: cls?.system?.level ?? 0,
		hitDice: cls?.system?.hitDice ?? cls?.hitDice ?? 0,
	});
}

function hasFractionalPart(value) {
	const number = Number(value);
	return Number.isFinite(number) && !Number.isInteger(number);
}

function classHasFractionalGoodSave(cls, saveKey) {
	const saveData = cls?.system?.savingThrows?.[saveKey];
	if (saveData?.good === true) return true;

	const classType = cls?.subType || cls?.system?.subType || "base";
	const formulaConfig = globalThis.pf1?.config?.classFractionalSavingThrowFormulas?.[classType];
	return formulaConfig?.goodSave === true && saveData?.value === "high";
}

function usesFractionalBaseBonuses(classes, saveKey) {
	if (globalThis.pf1?.settings?.fractional === true) return true;

	return classes.some((cls) => {
		const base = cls?.system?.savingThrows?.[saveKey]?.base;
		return hasFractionalPart(base) || cls?.system?.savingThrows?.[saveKey]?.good === true;
	});
}

function getFractionalGoodSaveBonus() {
	const formula = globalThis.pf1?.config?.classFractionalSavingThrowFormulas?.goodSaveBonus ?? "2";
	return safeRollTotal(formula);
}

function getActorBaseSave(actor, saveKey) {
	const classes = getActorClassItems(actor);
	const useFractional = usesFractionalBaseBonuses(classes, saveKey);
	let total = 0;
	let hasGoodSave = false;

	for (const cls of classes) {
		total += getClassBaseSave(cls, saveKey);
		if (useFractional && classHasFractionalGoodSave(cls, saveKey)) hasGoodSave = true;
	}

	if (useFractional) {
		total = Math.floor(total);
		if (hasGoodSave) total += getFractionalGoodSaveBonus();
	}

	return Math.floor(total);
}

function getActorBaseAttackBonus(actor) {
	const total = getActorClassItems(actor)
		.reduce((sum, cls) => sum + numberOrZero(cls?.system?.babBase), 0);
	return Math.floor(total);
}

function getFamiliarMasterHp(master) {
	const masterMax = numberOrZero(master?.system?.attributes?.hp?.max);
	return Math.floor(masterMax * FAMILIAR_HP_RATIO);
}

function getActorSkillInfo(actor, skillId) {
	try {
		return actor?.getSkillInfo?.(skillId) ?? null;
	}
	catch (_error) {
		return null;
	}
}

function getActorSkillData(actor, skillId) {
	const [skillKey, subSkillKey] = String(skillId).split(".");
	const skill = actor?.system?.skills?.[skillKey];
	if (!subSkillKey) return skill ?? null;
	return skill?.subSkills?.[subSkillKey] ?? null;
}

function getFamiliarMaster(familiar) {
	const linkData = readSourceLink(familiar);
	if (!isFamiliarSourceLink(familiar, linkData)) return null;
	const master = resolveCachedSourceActor(familiar, linkData);
	if (!master || sameActor(master, familiar)) return null;
	return master;
}

function getFamiliarBaseSaveDiff(familiar, master, saveKey) {
	return getActorBaseSave(master, saveKey) - getActorBaseSave(familiar, saveKey);
}

function getFamiliarSkillDiff(familiar, master, skillId) {
	const masterSkill = getActorSkillData(master, skillId) ?? getActorSkillInfo(master, skillId);
	const familiarSkill = getActorSkillData(familiar, skillId) ?? getActorSkillInfo(familiar, skillId);
	const inherited = aggregate.getContributions(familiar);
	const ranks = inherited?.mode === "familiar" ? inherited.skills[skillId] : null;
	if (ranks) return getFamiliarSkillDiffFromInfo(masterSkill, { ...familiarSkill, rank: ranks.ownRank });
	return getFamiliarSkillDiffFromInfo(masterSkill, familiarSkill);
}

function getFamiliarSkillDiffFromInfo(masterSkill, familiarSkill) {
	const masterRank = numberOrZero(masterSkill?.rank);
	const familiarRank = numberOrZero(familiarSkill?.rank);
	const diff = masterRank - familiarRank;
	const classSkillBonus = familiarSkill?.cs && familiarRank === 0
		? numberOrZero(globalThis.pf1?.config?.classSkillBonus ?? 3)
		: 0;

	return {
		masterSkill,
		familiarSkill,
		masterRank,
		familiarRank,
		diff,
		classSkillBonus,
	};
}


function applyFamiliarHp(familiar, master) {
	const hp = familiar.system?.attributes?.hp;
	if (!hp) return;

	const masterHp = getFamiliarMasterHp(master);
	if (masterHp > numberOrZero(hp.max)) hp.max = masterHp;
}

function applyFamiliarBaseAttackBonus(familiar, master) {
	const bab = familiar.system?.attributes?.bab;
	if (!bab) return;

	const diff = getActorBaseAttackBonus(master) - getActorBaseAttackBonus(familiar);
	if (diff <= 0) return;

	bab.total = numberOrZero(bab.total) + diff;

	const cmd = familiar.system?.attributes?.cmd;
	if (cmd) {
		cmd.total = numberOrZero(cmd.total) + diff;
		cmd.flatFootedTotal = numberOrZero(cmd.flatFootedTotal) + diff;
	}
}

function applyFamiliarSavingThrows(familiar, master) {
	const saves = familiar.system?.attributes?.savingThrows;
	if (!saves) return;

	for (const saveKey of FAMILIAR_SAVE_KEYS) {
		const save = saves[saveKey];
		if (!save) continue;

		const diff = getFamiliarBaseSaveDiff(familiar, master, saveKey);
		if (diff > 0) save.total = numberOrZero(save.total) + diff;
	}
}


function getSpeakerActor(speaker) {
	return globalThis.ChatMessage?.getSpeakerActor?.(speaker)
		?? globalThis.ChatMessage?.implementation?.getSpeakerActor?.(speaker)
		?? game.actors?.get?.(speaker?.actor)
		?? null;
}

function addRollProperty(rollOptions, text) {
	const properties = Array.isArray(rollOptions.properties)
		? rollOptions.properties
		: Array.isArray(rollOptions.chatTemplateData?.properties)
			? rollOptions.chatTemplateData.properties
			: [];

	rollOptions.properties = properties;
	rollOptions.chatTemplateData ??= {};
	rollOptions.chatTemplateData.properties = properties;

	properties.push({
		id: "pf1-source-link-familiar",
		header: game.i18n.localize("PF1SourceLink.Title"),
		value: [{ text }],
	});
}


function overrideFamiliarSaveRoll(saveKey, familiar, master, rollOptions) {
	const diff = getFamiliarBaseSaveDiff(familiar, master, saveKey);
	if (diff <= 0) return;

	const parts = Array.isArray(rollOptions.parts) ? [...rollOptions.parts] : [];
	parts.unshift(`${diff}[${game.i18n.localize("PF1SourceLink.MasterBaseSaveBonus")}]`);
	rollOptions.parts = parts;
	addRollProperty(
		rollOptions,
		game.i18n.format("PF1SourceLink.MasterBaseSaveRollNote", { value: signNumber(diff) }),
	);
}


function overrideFamiliarRollOptions(rollOptions = {}) {
	const subject = rollOptions.subject ?? {};
	const saveKey = subject.save;
	if (subject.skill || !saveKey) return;

	const familiar = getSpeakerActor(rollOptions.speaker);
	const master = getFamiliarMaster(familiar);
	if (!master) return;

	if (saveKey) overrideFamiliarSaveRoll(saveKey, familiar, master, rollOptions);
}

function sourceLinkD20RollOverride(wrapped, rollOptions = {}) {
	overrideFamiliarRollOptions(rollOptions);
	return wrapped.call(this, rollOptions);
}

function registerFamiliarRollOverride() {
	if (familiarRollOverrideRegistered) return;

	const dice = globalThis.pf1?.dice;
	if (typeof dice?.d20Roll !== "function") return;
	if (dice.d20Roll._pf1SourceLinkFamiliarWrapped) {
		familiarRollOverrideRegistered = true;
		return;
	}

	if (globalThis.libWrapper?.register) {
		globalThis.libWrapper.register(CFG.module, "pf1.dice.d20Roll", sourceLinkD20RollOverride, "WRAPPER");
	}
	else {
		const wrapped = dice.d20Roll;
		dice.d20Roll = function sourceLinkD20Roll(rollOptions = {}) {
			return sourceLinkD20RollOverride.call(this, wrapped, rollOptions);
		};
	}

	dice.d20Roll._pf1SourceLinkFamiliarWrapped = true;
	familiarRollOverrideRegistered = true;
}

function reconcileLinkedSkillWarning(sheet, html, context) {
	const actor = sheet.actor ?? sheet.object ?? sheet.document;
	const root = getHtmlElement(html);
	const ranks = context?.skillRanks;
	if (!root || !ranks || !aggregate.getContributions(actor)) {
		pendingLinkedSkillWarnings.delete(sheet);
		return;
	}

	const queued = pendingLinkedSkillWarnings.has(sheet);
	pendingLinkedSkillWarnings.set(sheet, { actor, root, ranks });
	if (queued) return;
	// Little Helper's guide independently counts prepared inherited ranks. Wait
	// until all render hooks finish, then use PF1's corrected sheet budget.
	queueMicrotask(() => {
		const pending = pendingLinkedSkillWarnings.get(sheet);
		pendingLinkedSkillWarnings.delete(sheet);
		if (!pending || !aggregate.getContributions(pending.actor)) return;
		const { allowed, used, bgAllowed = 0, bgUsed = 0 } = pending.ranks;
		if (![allowed, used, bgAllowed, bgUsed].every(Number.isFinite)) return;
		if (allowed !== used || bgAllowed !== bgUsed) return;
		// Remove only the guide's false Skills-tab marker. Other tabs, warnings
		// and genuinely unspent or overspent allocations keep their indicators.
		pending.root.querySelector('.sheet-navigation [data-tab="skills"]')
			?.classList.remove("lil-new-actor-tab-warning");
	});
}

function enhanceFamiliarSheet(sheet, html) {
	const root = getHtmlElement(html);
	const familiar = sheet.actor ?? sheet.object ?? sheet.document;
	const master = getFamiliarMaster(familiar);
	if (!root || !master) return;

	for (const el of root.querySelectorAll(".skill[data-skill]")) {
		const skillId = el.dataset.subSkill ? `${el.dataset.skill}.${el.dataset.subSkill}` : el.dataset.skill;
		const { masterRank, diff } = getFamiliarSkillDiff(familiar, master, skillId);
		if (masterRank <= 0 || diff <= 0) continue;

		const skillInfo = getActorSkillData(familiar, skillId);
		const mod = el.querySelector(".skill-mod");
		if (mod) {
			mod.classList.add("koboldworks", "familiar", "skill-mod", "master-enhanced");
			mod.textContent = signNumber(skillInfo?.mod);
		}

		el.querySelector(".skill-rank")
			?.classList.add("koboldworks", "familiar", "skill-rank", "master-enhanced");
	}

	for (const el of root.querySelectorAll(".saving-throw[data-save], .saving-throw[data-savingthrow]")) {
		const saveKey = el.dataset.save ?? el.dataset.savingthrow;
		const diff = getFamiliarBaseSaveDiff(familiar, master, saveKey);
		if (diff <= 0) continue;

		el.classList.add("koboldworks", "familiar", "save-mod", "master-enhanced");
		const value = el.querySelector(".value");
		if (value) value.textContent = signNumber(familiar.system?.attributes?.savingThrows?.[saveKey]?.total);
	}
}

function enhanceAggregateSheet(sheet, html) {
	const root = getHtmlElement(html);
	const actor = sheet.actor ?? sheet.object ?? sheet.document;
	if (!root) return;
	// Sheets can retain their DOM across refreshes. Clear the previous contribution
	// markers before applying those recorded during this actor's latest preparation.
	for (const el of root.querySelectorAll(".koboldworks.aggregate.source-enhanced")) {
		el.classList.remove("aggregate", "source-enhanced");
	}
	const inherited = aggregate.getContributions(actor);
	if (inherited?.mode !== "aggregate") return;
	const mark = el => el?.classList.add("koboldworks", "aggregate", "source-enhanced");
	for (const row of root.querySelectorAll(".skill[data-skill]")) {
		const id = row.dataset.subSkill ? `${row.dataset.skill}.${row.dataset.subSkill}` : row.dataset.skill;
		if (!inherited.skills[id]) continue;
		mark(row.querySelector(".skill-mod"));
		mark(row.querySelector(".skill-rank"));
	}
	for (const key of inherited.abilities) {
		for (const el of root.querySelectorAll(`.ability[data-ability="${key}"] .total, .ability[data-ability="${key}"] .modifier`)) mark(el);
	}
	for (const el of root.querySelectorAll('.initiative .value, .saving-throw[data-save="will"] .value, .saving-throw[data-savingthrow="will"] .value')) mark(el);
}

function appendFamiliarTooltipSection(template, rows) {
	if (!rows.length) return;

	const fragment = document.createDocumentFragment();
	const header = document.createElement("h4");
	header.classList.add("source-link-familiar");
	header.textContent = game.i18n.localize("PF1SourceLink.Title");
	fragment.append(header);

	for (const [label, value] of rows) {
		const detail = document.createElement("span");
		detail.classList.add("detail", "source-link-familiar");
		detail.textContent = label;

		const valueEl = document.createElement("span");
		valueEl.classList.add("value", "source-link-familiar");
		valueEl.textContent = value;

		fragment.append(detail, valueEl);
	}

	template.content.append(fragment);
}

function enhanceFamiliarTooltip(app, id, template) {
	const familiar = app.actor;
	const master = getFamiliarMaster(familiar);
	if (!master) return;

	const parts = id.split(".");
	const type = parts.shift();
	if (!["save", "skill"].includes(type)) return;

	if (type === "save") {
		const saveKey = parts.pop();
		const masterBase = getActorBaseSave(master, saveKey);
		const familiarBase = getActorBaseSave(familiar, saveKey);
		const diff = masterBase - familiarBase;
		if (diff <= 0) return;

		appendFamiliarTooltipSection(template, [
			[game.i18n.localize("PF1SourceLink.MasterBaseSave"), `${masterBase}`],
			[game.i18n.localize("PF1SourceLink.FamiliarBaseSave"), `${familiarBase}`],
			[game.i18n.localize("PF1SourceLink.Difference"), signNumber(diff)],
		]);
	}
	else if (type === "skill") {
		const skillId = parts.join(".");
		const { masterRank, familiarRank, diff, classSkillBonus } = getFamiliarSkillDiff(familiar, master, skillId);
		if (masterRank <= 0 || diff <= 0) return;

		const rows = [
			[game.i18n.localize("PF1SourceLink.MasterRanks"), `${masterRank}`],
			[game.i18n.localize("PF1SourceLink.FamiliarRanks"), `${familiarRank}`],
			[game.i18n.localize("PF1SourceLink.Difference"), signNumber(diff)],
		];
		if (classSkillBonus) {
			rows.push([game.i18n.localize("PF1SourceLink.ClassSkillBonus"), signNumber(classSkillBonus)]);
		}

		appendFamiliarTooltipSection(template, rows);
	}
}

function enhanceAggregateTooltip(app, id, template) {
	const inherited = aggregate.getContributions(app.actor);
	if (inherited?.mode !== "aggregate" || !id.startsWith("skill.")) return;
	const ranks = inherited.skills[id.slice("skill.".length)];
	if (!ranks) return;
	appendFamiliarTooltipSection(template, [
		[game.i18n.localize("PF1SourceLink.AggregateAIRanks"), String(ranks.sourceRank)],
		[game.i18n.localize("PF1SourceLink.AggregateOwnRanks"), String(ranks.ownRank)],
		[game.i18n.localize("PF1SourceLink.Difference"), signNumber(ranks.difference)],
	]);
}

class SourceLinkUI extends FormApplication {
	target;
	sourceActor = undefined;
	sourceData = undefined;
	sourceUuid = undefined;
	familiar = false;
	aggregate = false;

	constructor(target, options) {
		super(target, options);
		this.target = target;
		this.options.title = game.i18n.format("PF1SourceLink.TitleBar", { name: target.name });
		this.options.classes.push(`source-link-document-${target.id}`);
	}

	get template() {
		return `modules/${CFG.module}/template/source-link-dialog.hbs`;
	}

	static open(target) {
		new SourceLinkUI(target).render(true, { focus: true });
	}

	static get defaultOptions() {
		return mergeObject(super.defaultOptions, {
			classes: ["koboldworks-source-link"],
			renderUpdateKeys: ["sourceUuid", "sourceActor", "sourceImg"],
			width: 480,
			dragDrop: [{ dropSelector: null }],
			closeOnSubmit: true,
		});
	}

	async getData(options = {}) {
		const data = super.getData(options);
		const scope = getDocumentScope(this.target);
		const isItem = scope === "item";
		const isActor = scope === "actor";

		this.sourceData = getSourceLink(this.target);
		this.sourceActor = resolveSourceActor(this.sourceData);
		this.sourceUuid = this.sourceData?.uuid;
		this.familiar = isActor && this.sourceData?.familiar === true;
		this.aggregate = isActor && this.sourceData?.aggregate === true;

		const sourcePaths = getSourceRollDataPaths(this.target);
		const actorChoices = { "": "" };
		game.actors
			.filter((actor) => {
				if (!game.user.isGM && !actor.isOwner) return false;
				return !(isActor && sameActor(actor, this.target));
			})
			.forEach((actor) => actorChoices[actor.uuid] = `${actor.name} [${actor.id}]`);

		data.target = this.target;
		data.sourceActor = this.sourceActor;
		data.sourceUuid = this.sourceUuid;
		data.sourceId = this.sourceData?.id;
		data.sourceImg = getActorImage(this.sourceActor);
		data.sourcePaths = sourcePaths;
		data.examplePath = `${sourcePaths[0]}.attributes.hd.total`;
		data.instructions = game.i18n.localize(
			isItem ? "PF1SourceLink.ItemInstructions" : "PF1SourceLink.ActorInstructions",
		);
		data.isLinked = !!this.sourceActor;
		data.brokenSource = !!this.sourceData && !this.sourceActor;
		data.validActorChoices = actorChoices;
		data.showFamiliarOption = isActor;
		data.isFamiliar = this.familiar;
		data.isAggregate = this.aggregate;
		data.canUseAggregateOption = isActor && (this.aggregate || aggregate.canUse(this.target, this.sourceActor));

		return data;
	}

	async _linkActor(uuid) {
		const sourceActor = resolveActorFromUuid(uuid);
		if (!sourceActor) {
			console.warn("PF1 Source Link | Actor could not be resolved from UUID:", uuid);
			ui.notifications.warn(game.i18n.localize("PF1SourceLink.ActorNotFound"));
			return;
		}

		if (isActorDocument(this.target) && sameActor(sourceActor, this.target)) {
			console.warn("PF1 Source Link | An actor cannot source itself:", documentName(this.target));
			ui.notifications.warn(game.i18n.localize("PF1SourceLink.SelfLink"));
			return;
		}

		this.sourceActor = sourceActor;
		this.sourceUuid = sourceActor.uuid ?? uuid;
		this.sourceData = {
			uuid: this.sourceUuid,
			id: sourceActor.id,
			name: sourceActor.name,
		};
		if (isActorDocument(this.target)) {
			this.sourceData.aggregate = this.aggregate && aggregate.canUse(this.target, sourceActor);
			this.sourceData.familiar = this.familiar && !this.sourceData.aggregate;
		}

		invalidateActorRollData(this.target);
		await setSourceLink(this.target, this.sourceData);
		if (!isActorDocument(this.target)) invalidateActorRollData(this.target);
		return this.render(false);
	}

	async _onUnlink(event) {
		event?.preventDefault();
		event?.stopPropagation();

		if (!readSourceLink(this.target)) return;

		invalidateActorRollData(this.target);
		await delSourceLink(this.target);
		if (!isActorDocument(this.target)) invalidateActorRollData(this.target);

		this.sourceActor = undefined;
		this.sourceUuid = undefined;
		this.sourceData = undefined;
		this.familiar = false;
		this.aggregate = false;

		return this.render(true);
	}

	async _onFamiliarToggle(event) {
		event?.preventDefault();
		event?.stopPropagation();

		if (!isActorDocument(this.target)) return;

		this.familiar = event.currentTarget.checked;
		const linkData = getSourceLink(this.target);
		if (!linkData) return this.render(false);

		linkData.familiar = this.familiar;
		if (this.familiar) linkData.aggregate = false;
		this.sourceData = linkData;

		await setSourceLink(this.target, linkData);
		return this.render(false);
	}

	async _onAggregateToggle(event) {
		event?.preventDefault();
		event?.stopPropagation();
		if (!isActorDocument(this.target)) return;
		const linkData = getSourceLink(this.target);
		if (!linkData || (event.currentTarget.checked && !aggregate.canUse(this.target, resolveSourceActor(linkData)))) return;
		this.aggregate = event.currentTarget.checked;
		linkData.aggregate = this.aggregate;
		if (this.aggregate) linkData.familiar = this.familiar = false;
		this.sourceData = linkData;
		await setSourceLink(this.target, linkData);
		return this.render(false);
	}

	_canDragDrop() {
		return this.isEditable;
	}

	async _onDrop(event) {
		if (!this.isEditable) return;

		const data = TextEditor.getDragEventData(event);
		if (["Actor", "Token"].includes(data.type)) return this._linkActor(data.uuid);
	}

	_openSource(event) {
		event?.preventDefault();
		event?.stopPropagation();

		const sheet = this.sourceActor?.sheet;
		if (!sheet) return;

		if (sheet.rendered) {
			sheet.maximize();
			sheet.bringToTop();
		}
		else sheet.render(true);
	}

	_onSelectChange(event) {
		const newUuid = event.target.value;
		if (newUuid) return this._linkActor(newUuid);
		return this._onUnlink(event);
	}

	activateListeners(html) {
		super.activateListeners(html);

		html.find(".source-link-unlink").on("click", this._onUnlink.bind(this));
		html.find(".source-link-img").on("click", this._openSource.bind(this));
		html.find("select[name=actor]").on("change", this._onSelectChange.bind(this));
		html.find("input[name=familiar]").on("change", this._onFamiliarToggle.bind(this));
		html.find("input[name=aggregate]").on("change", this._onAggregateToggle.bind(this));
	}
}

function showSourceLinkUI(target) {
	const activeWindow = Object.values(ui.windows)
		.find((app) => app instanceof SourceLinkUI && app.object === target);
	if (activeWindow) activeWindow.bringToTop();
	else SourceLinkUI.open(target);
}

const configTemplatePaths = {
	item: `modules/${CFG.module}/template/item-source-config.hbs`,
	actor: `modules/${CFG.module}/template/actor-source-config.hbs`,
};
const configTemplates = {};
const configTemplatePromises = {};
const configSchedules = new WeakMap();
const configStates = new WeakMap();

function loadConfigTemplate(scope) {
	configTemplatePromises[scope] ??= getTemplate(configTemplatePaths[scope])
		.then((template) => configTemplates[scope] = template);
	return configTemplatePromises[scope];
}

Hooks.once("setup", () => Promise.all(Object.keys(configTemplatePaths).map(loadConfigTemplate)));

function findItemConfigTarget(root) {
	if (root.matches?.('.tab[data-tab="advanced"]')) return root;
	return root.querySelector('.tab[data-tab="advanced"]');
}

function findActorConfigTarget(root) {
	if (root.matches?.('.tab.settings[data-tab="settings"]')) return root;
	return root.querySelector('.tab.settings[data-tab="settings"]');
}

function getSheetRoot(sheet, html, findTarget) {
	const candidates = [
		getHtmlElement(html),
		getHtmlElement(sheet.element),
		sheet.window?.content,
		sheet.form,
	];

	for (const candidate of candidates) {
		if (candidate && findTarget(candidate)) return candidate;
	}

	return candidates.find((candidate) => !!candidate) ?? null;
}

function positionSourceLinkConfig(target, config) {
	if (target.lastElementChild !== config) target.append(config);
}

function createSourceLinkConfig(sheet, doc, scope, existing = null) {
	const configTemplate = configTemplates[scope];
	if (!configTemplate) return null;

	const sourceData = readSourceLink(doc);
	const sourceActor = sourceData ? resolveCachedSourceActor(doc, sourceData) : null;
	const sourcePaths = getSourceRollDataPaths(doc);
	const editable = isSheetEditable(sheet, doc);
	const templateData = {
		editable,
		isLinked: !!sourceActor,
		brokenSource: !!sourceData && !sourceActor,
		sourceUuid: sourceData?.uuid,
		sourceId: sourceData?.id,
		sourceName: sourceActor?.name ?? sourceData?.name,
		sourceImg: getActorImage(sourceActor),
		sourcePaths,
		showFamiliarOption: scope === "actor",
		canUseFamiliarOption: editable && !!sourceActor,
		isFamiliar: scope === "actor" && sourceData?.familiar === true,
		isAggregate: scope === "actor" && sourceData?.aggregate === true,
		canUseAggregateOption: scope === "actor" && editable && (sourceData?.aggregate === true || aggregate.canUse(doc, sourceActor)),
		linkKind: scope === "actor" && sourceData?.aggregate ? "PF1SourceLink.Aggregate" : sourceData?.familiar ? "PF1SourceLink.Familiar" : "PF1SourceLink.NormalLink",
	};

	const previous = configStates.get(existing);
	if (previous?.doc === doc && previous.sourceActor === sourceActor
		&& Object.keys(templateData).every((key) => templateData[key] === previous.data[key])) return existing;

	const template = document.createElement("template");
	template.innerHTML = configTemplate(templateData, {
		allowProtoMethodsByDefault: true,
		allowProtoPropertiesByDefault: true,
	});

	const config = template.content.querySelector(`.source-link-config[data-source-scope="${scope}"]`);
	if (!config) return null;
	existing?.remove();
	configStates.set(config, { doc, sourceActor, data: templateData });

	config.querySelector(".identity")
		?.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
			sourceActor?.sheet?.render(true, { focus: true });
		});

	config.querySelector("button.source-link-dialog")
		?.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			showSourceLinkUI(doc);
		});

	config.querySelector("input.source-link-familiar")
		?.addEventListener("change", async (event) => {
			event.preventDefault();
			event.stopPropagation();

			if (!isActorDocument(doc)) return;

			const linkData = getSourceLink(doc);
			if (!linkData) return;

			linkData.familiar = event.currentTarget.checked;
			if (linkData.familiar) linkData.aggregate = false;
			await setSourceLink(doc, linkData);
		});

	config.querySelector("input.source-link-aggregate")
		?.addEventListener("change", async (event) => {
			event.preventDefault(); event.stopPropagation();
			const linkData = getSourceLink(doc);
			if (!isActorDocument(doc) || !linkData || (event.currentTarget.checked && !aggregate.canUse(doc, sourceActor))) return;
			linkData.aggregate = event.currentTarget.checked;
			if (linkData.aggregate) linkData.familiar = false;
			await setSourceLink(doc, linkData);
		});

	return config;
}

function ensureSourceLinkConfig(sheet, root, { scope, documentClass, findTarget }) {
	const doc = scope === "item"
		? sheet.item ?? sheet.object ?? sheet.document
		: sheet.actor ?? sheet.object ?? sheet.document;
	if (!(doc instanceof documentClass) || !root) return false;

	const target = findTarget(root);
	if (!target) return false;

	const selector = `.source-link-config[data-source-scope="${scope}"]`;
	let config = root.querySelector(selector);
	if (!config && !configTemplates[scope]) {
		loadConfigTemplate(scope).then(() => ensureSourceLinkConfig(sheet, root, { scope, documentClass, findTarget }));
		return false;
	}

	config = createSourceLinkConfig(sheet, doc, scope, config);
	if (!config) return false;

	positionSourceLinkConfig(target, config);
	return true;
}

function scheduleSourceLinkConfig(sheet, html, options) {
	const root = getSheetRoot(sheet, html, options.findTarget);
	if (!root) return;

	const previous = configSchedules.get(sheet);
	if (previous !== undefined) {
		cancelAnimationFrame(previous);
		configSchedules.delete(sheet);
	}

	const ensure = () => ensureSourceLinkConfig(sheet, root, options);
	if (ensure()) return;

	if (globalThis.requestAnimationFrame) {
		const schedule = requestAnimationFrame(() => {
			configSchedules.delete(sheet);
			ensure();
		});
		configSchedules.set(sheet, schedule);
	}
}

function injectItemSourceLinkConfig(sheet, html) {
	scheduleSourceLinkConfig(sheet, html, {
		scope: "item",
		documentClass: Item,
		findTarget: findItemConfigTarget,
	});
}

function injectActorSourceLinkConfig(sheet, html) {
	scheduleSourceLinkConfig(sheet, html, {
		scope: "actor",
		documentClass: Actor,
		findTarget: findActorConfigTarget,
	});
}

class SourceLink {
	static lastWarning = {
		NotFound: null,
		Recursion: null,
		SelfLink: null,
	};

	static activeDocuments = new WeakSet();

	static applyFamiliarRules(actor) {
		if (!isFamiliarSourceLink(actor)) return;

		const linkData = readSourceLink(actor);
		if (SourceLink.activeDocuments.has(actor)) {
			const key = actor.uuid ?? actor.id;
			if (SourceLink.lastWarning.Recursion !== key) {
				console.error("PF1 Source Link | Familiar recursion guard for:", documentName(actor));
				SourceLink.lastWarning.Recursion = key;
			}
			return;
		}

		const sourceActor = resolveCachedSourceActor(actor, linkData);
		if (!sourceActor) {
			const key = `${actor.uuid ?? actor.id}:${linkData.uuid ?? linkData.id}`;
			if (SourceLink.lastWarning.NotFound !== key) {
				console.warn(
					"PF1 Source Link | Familiar master actor not found:",
					documentName(actor),
					"->",
					linkData.uuid ?? linkData.id,
				);
				SourceLink.lastWarning.NotFound = key;
			}
			return;
		}

		if (sameActor(sourceActor, actor)) {
			const key = actor.uuid ?? actor.id;
			if (SourceLink.lastWarning.SelfLink !== key) {
				console.error("PF1 Source Link | Familiar actor linked to itself:", documentName(actor));
				SourceLink.lastWarning.SelfLink = key;
			}
			return;
		}

		SourceLink.activeDocuments.add(actor);
		try {
			applyFamiliarHp(actor, sourceActor);
			applyFamiliarBaseAttackBonus(actor, sourceActor);
			applyFamiliarSavingThrows(actor, sourceActor);
		}
		finally {
			SourceLink.activeDocuments.delete(actor);
		}
	}

	static getRollData(doc, rollData) {
		const scope = getDocumentScope(doc);
		if (!scope || !rollData || typeof rollData !== "object") return;

		const linkData = readSourceLink(doc);
		clearSourceRollData(scope, rollData);

		if (!linkData?.uuid && !linkData?.id) return;

		if (SourceLink.activeDocuments.has(doc)) {
			sourceRollDataRecursions++;
			const key = doc.uuid ?? doc.id;
			if (SourceLink.lastWarning.Recursion !== key) {
				console.error("PF1 Source Link | Recursion guard for:", documentName(doc));
				SourceLink.lastWarning.Recursion = key;
			}
			return;
		}

		const sourceActor = resolveCachedSourceActor(doc, linkData);
		if (!sourceActor) {
			const key = `${doc.uuid ?? doc.id}:${linkData.uuid ?? linkData.id}`;
			if (SourceLink.lastWarning.NotFound !== key) {
				console.warn(
					"PF1 Source Link | Source actor not found:",
					documentName(doc),
					"->",
					linkData.uuid ?? linkData.id,
				);
				SourceLink.lastWarning.NotFound = key;
			}
			return;
		}

		if (scope === "actor" && sameActor(sourceActor, doc)) {
			const key = doc.uuid ?? doc.id;
			if (SourceLink.lastWarning.SelfLink !== key) {
				console.error("PF1 Source Link | Actor linked to itself:", documentName(doc));
				SourceLink.lastWarning.SelfLink = key;
			}
			return;
		}

		SourceLink.activeDocuments.add(doc);
		try {
			setSourceRollData(scope, rollData, getCachedSourceRollData(sourceActor));
		}
		finally {
			SourceLink.activeDocuments.delete(doc);
		}
	}
}

function hasSourceLinkFlagChange(changed = {}, prefix = "") {
	if (!changed || typeof changed !== "object") return false;

	const flagPath = `flags.${CFG.module}.${CFG.flagKey}`;
	for (const [key, value] of Object.entries(changed)) {
		const path = prefix + key.replace(/(^|\.)-=/g, "$1");
		if (path === flagPath || path.startsWith(`${flagPath}.`)) return true;
		if (!flagPath.startsWith(`${path}.`)) continue;
		if (key.startsWith("-=") || key.includes(".-=") || value === null) return true;
		if (hasSourceLinkFlagChange(value, `${path}.`)) return true;
	}
	return false;
}

function clearSourceCaches(doc = null) {
	if (doc) sourceActorResolutionCache.delete(doc);
	else sourceActorResolutionCache = new WeakMap();

	clearSourceRollDataCache();
}

function onUpdateSourceDocument(doc, changed) {
	const sourceLinkChanged = hasSourceLinkFlagChange(changed);
	if (sourceLinkChanged) sourceActorResolutionCache.delete(doc);
	clearSourceRollDataCache();

	if (isActorDocument(doc)) {
		if (sourceLinkChanged) actorSourceLinks = null;
		// Foundry already prepared this actor with its updated source-link flags.
		scheduleActorSourceDependents(doc);
	}
	else {
		const actor = getOwningActor(doc);
		if (actor) scheduleActorSourceDependents(actor);
	}
}

function registerCacheInvalidation() {
	Hooks.on("updateActor", onUpdateSourceDocument);
	Hooks.on("updateItem", onUpdateSourceDocument);

	Hooks.on("createActor", () => {
		actorSourceLinks = null;
		clearSourceCaches();
		scheduleActorSourceDependents();
	});
	Hooks.on("deleteActor", () => {
		actorSourceLinks = null;
		clearSourceCaches();
		scheduleActorSourceDependents();
	});
	Hooks.on("createItem", (item) => {
		clearSourceCaches(item);
		if (item.actor) scheduleActorSourceDependents(item.actor);
	});
	Hooks.on("deleteItem", (item) => {
		clearSourceCaches(item);
		if (item.actor) scheduleActorSourceDependents(item.actor);
	});

	Hooks.on("createActiveEffect", (effect) => {
		clearSourceCaches(effect);
		const actor = getOwningActor(effect);
		if (actor) scheduleActorSourceDependents(actor);
	});
	Hooks.on("updateActiveEffect", (effect) => {
		clearSourceCaches(effect);
		const actor = getOwningActor(effect);
		if (actor) scheduleActorSourceDependents(actor);
	});
	Hooks.on("deleteActiveEffect", (effect) => {
		clearSourceCaches(effect);
		const actor = getOwningActor(effect);
		if (actor) scheduleActorSourceDependents(actor);
	});

	Hooks.on("createToken", () => clearSourceCaches());
	Hooks.on("updateToken", () => clearSourceCaches());
	Hooks.on("deleteToken", () => clearSourceCaches());
	Hooks.on("targetToken", (user) => {
		if (user === game.user) clearSourceRollDataCache();
	});
	Hooks.on("controlToken", clearSourceRollDataCache);
	Hooks.on("canvasReady", clearSourceRollDataCache);
	Hooks.on("updateCombat", clearSourceRollDataCache);
}

const aggregate = createAggregateSupport({
	readLink: readSourceLink, resolveSource: resolveSourceActor,
	actorCollection: getActorCollection, sameActor, refreshActor: refreshActorData,
	hasLinkChange: hasSourceLinkFlagChange,
});

Hooks.once("pf1PostInit", registerFamiliarRollOverride);

Hooks.once("ready", () => {
	registerCacheInvalidation();
	registerFamiliarRollOverride();
	Hooks.on("pf1GetRollData", SourceLink.getRollData);
	Hooks.on("pf1PrepareDerivedActorData", SourceLink.applyFamiliarRules);

	Hooks.on("renderItemSheet", injectItemSourceLinkConfig);
	Hooks.on("renderItemSheetV2", injectItemSourceLinkConfig);
	Hooks.on("renderItemSheetPF", injectItemSourceLinkConfig);

	Hooks.on("renderActorSheet", injectActorSourceLinkConfig);
	Hooks.on("renderActorSheetV2", injectActorSourceLinkConfig);
	Hooks.on("renderActorSheetPF", injectActorSourceLinkConfig);
	Hooks.on("renderActorSheet", enhanceFamiliarSheet);
	Hooks.on("renderActorSheetV2", enhanceFamiliarSheet);
	Hooks.on("renderActorSheetPF", enhanceFamiliarSheet);
	Hooks.on("renderPF1ExtendedTooltip", enhanceFamiliarTooltip);
	Hooks.on("renderActorSheet", enhanceAggregateSheet);
	Hooks.on("renderActorSheetV2", enhanceAggregateSheet);
	Hooks.on("renderActorSheetPF", enhanceAggregateSheet);
	Hooks.on("renderActorSheet", reconcileLinkedSkillWarning);
	Hooks.on("renderActorSheetV2", reconcileLinkedSkillWarning);
	Hooks.on("renderActorSheetPF", reconcileLinkedSkillWarning);
	Hooks.on("renderPF1ExtendedTooltip", enhanceAggregateTooltip);

	refreshAllActorSourceLinks();

	console.log("PF1 Source Link |", game.modules.get(CFG.module).version, "| Ready");
});
