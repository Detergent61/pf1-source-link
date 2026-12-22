import { MODULE, FLAG, isActor, isHost, readLink, resolveSource, sameActor, sourceFor } from "./links.mjs";
import { aggregateAvailable } from "./aggregate.mjs";
import { contribution } from "./inheritance.mjs";

const templatePath = "modules/" + MODULE + "/template/controls.hbs";
const pickers = new WeakMap();
const editing = new WeakSet();
const loc = key => game.i18n.localize("PF1SourceLink." + key);
const allowed = doc => doc.isOwner && (!doc.pack || !game.packs.get(doc.pack)?.locked);
const canSelect = actor => isActor(actor) && (game.user.isGM || actor.isOwner);

function contextFor(doc, editable, picker = false) {
  const host = isHost(doc);
  const link = readLink(doc);
  const source = sourceFor(doc);
  const aggregate = host && link?.aggregate === true;
  const familiar = host && !aggregate && link?.familiar === true;
  const available = host && aggregateAvailable(doc, source);
  const data = {
    host, link, aggregate, familiar, editable, picker,
    linked: !!source, broken: !!link && !source, paused: aggregate && !available,
    sourceName: source?.name ?? link?.name, img: source?.img,
    path: isActor(doc) ? "_source" : "item._source",
    scope: doc.documentName.toLowerCase(),
    canFamiliar: editable && isHost(source),
    canAggregate: editable && (available || aggregate),
    mode: "PF1SourceLink." + (aggregate ? "Aggregate" : familiar ? "Familiar" : "NormalLink")
  };
  if (picker) {
    data.instructions = loc(isActor(doc) ? "ActorInstructions" : "ItemInstructions");
    data.selected = source?.uuid ?? link?.uuid ?? "";
    data.choices = Object.fromEntries(game.actors.contents.filter(a => canSelect(a) && !sameActor(a, doc))
      .sort((a, b) => a.name.localeCompare(b.name)).map(a => [a.uuid, a.name + " [" + a.id + "]"]));
    if (data.selected && !Object.hasOwn(data.choices, data.selected)) {
      data.choices[data.selected] = data.sourceName ?? data.selected;
    }
  }
  return data;
}

async function save(doc, value) {
  if (!allowed(doc) || editing.has(doc)) return;
  editing.add(doc);
  try {
    const old = readLink(doc);
    const removing = isHost(doc) && old?.aggregate === true && !value?.aggregate;
    if (removing && !await foundry.applications.api.DialogV2.confirm({
      window: { title: loc("Title") }, content: loc("RemoveAggregate"), rejectClose: false
    })) return;
    await doc.update({ flags: { [MODULE]: { [FLAG]: value ?? _del } } }, { pf1SourceLinkRemoveAggregate: removing });
  } catch (error) {
    console.error("PF1 Source Link | Link update failed", error);
    ui.notifications.error(loc("SaveFailed"));
  } finally {
    editing.delete(doc);
    pickers.get(doc)?.render();
  }
}

async function select(doc, uuid) {
  if (!uuid) return save(doc, null);
  const actor = resolveSource({ uuid });
  if (!actor) return ui.notifications.warn(loc("ActorNotFound"));
  if (!canSelect(actor)) return ui.notifications.warn(loc("InvalidSource"));
  if (sameActor(doc, actor)) return ui.notifications.warn(loc("SelfLink"));
  const value = { uuid: actor.uuid, id: actor.id, name: actor.name };
  if (isHost(doc)) {
    const previous = readLink(doc);
    value.aggregate = !!(previous?.aggregate && aggregateAvailable(doc, actor));
    value.familiar = !value.aggregate && !!previous?.familiar && isHost(actor);
  }
  return save(doc, value);
}

function bind(root, doc, editable) {
  const identity = root.querySelector(".sl-identity");
  const open = event => {
    event.preventDefault();
    event.stopPropagation();
    const actor = sourceFor(doc);
    if (actor?.visible) actor.sheet.render({ force: true });
  };
  identity?.addEventListener("contextmenu", open);
  identity?.addEventListener("click", open);
  if (!editable) return;
  root.querySelector(".sl-configure")?.addEventListener("click", () => SourcePicker.open(doc));
  root.querySelector(".sl-clear")?.addEventListener("click", () => save(doc, null));
  root.querySelector(".sl-actors")?.addEventListener("change", event => select(doc, event.target.value));
  for (const rule of ["familiar", "aggregate"]) {
    root.querySelector(".sl-" + rule)?.addEventListener("change", async event => {
      event.stopPropagation();
      const link = readLink(doc);
      if (!link || !isHost(doc)) return;
      const checked = event.currentTarget.checked;
      if (checked && rule === "aggregate" && !aggregateAvailable(doc, sourceFor(doc))) return;
      const value = { ...link, familiar: false, aggregate: false, [rule]: checked };
      await save(doc, value);
      for (const key of ["familiar", "aggregate"]) root.querySelector(".sl-" + key).checked = !!readLink(doc)?.[key];
    });
  }
}

class SourcePicker extends foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["pf1", "pf1-source-picker"], window: { icon: "fa-solid fa-link" },
    position: { width: 490, height: "auto" }
  };
  static PARTS = { main: { template: templatePath } };

  static open(doc) {
    if (!allowed(doc)) return;
    let app = pickers.get(doc);
    if (!app) {
      app = new SourcePicker();
      app.target = doc;
      pickers.set(doc, app);
    }
    return app.render({ force: true });
  }

  get title() {
    return game.i18n.format("PF1SourceLink.TitleBar", { name: this.target?.name ?? "" });
  }

  async _prepareContext(options) {
    return { ...await super._prepareContext(options), ...contextFor(this.target, allowed(this.target), true) };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element.querySelector(".pf1-source-controls");
    bind(root, this.target, context.editable);
    root.addEventListener("dragover", event => event.preventDefault());
    root.addEventListener("drop", event => {
      event.preventDefault();
      event.stopPropagation();
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      if (data.uuid && ["Actor", "Token"].includes(data.type)) select(this.target, data.uuid);
    });
  }

  _onClose(options) {
    pickers.delete(this.target);
    return super._onClose(options);
  }
}

async function inject(app, root) {
  const doc = app.document;
  const target = root.querySelector('section.tab[data-tab="advanced"]');
  if (!target || !doc) return;
  const editable = allowed(doc) && (app.isSafeEditable ?? app.isEditable ?? true);
  const html = await foundry.applications.handlebars.renderTemplate(templatePath, contextFor(doc, editable));
  if (!root.contains(target)) return;
  target.querySelector(":scope > .pf1-source-controls")?.remove();
  target.insertAdjacentHTML("beforeend", html);
  bind(target.lastElementChild, doc, editable);
}

function decorate(sheet, root) {
  root.querySelectorAll(".sl-enhanced").forEach(el => el.classList.remove("sl-enhanced"));
  const actor = sheet.actor;
  const state = contribution(actor);
  if (!state) return;
  const mark = el => el?.classList.add("sl-enhanced");
  for (const row of root.querySelectorAll("li.skill[data-skill]")) {
    const id = row.dataset.skill;
    const grant = state.skills.get(id);
    if (grant) {
      const rank = row.querySelector(".skill-rank");
      mark(rank);
      mark(row.querySelector(".skill-mod"));
      // Direct edit controls must start from the host's actual investment.
      if (rank?.classList.contains("direct")) rank.textContent = grant.own;
    }
    if (state.virtual.has(id)) {
      row.querySelectorAll(":scope > .skill-entry .document-controls, :scope > .skill-entry .skill-rank.direct")
        .forEach(el => {
          if (el.classList.contains("document-controls")) el.hidden = true;
          else {
            el.classList.remove("direct", "allow-relative");
            el.removeAttribute("data-for");
            el.textContent = grant?.rank ?? "";
            el.dataset.tooltip = "PF1SourceLink.SourceSkill";
          }
        });
    }
  }
  for (const el of root.querySelectorAll(".saving-throw[data-save]")) {
    if (state.saves[el.dataset.save] || (state.mode === "aggregate" && el.dataset.save === "will")) mark(el);
  }
  if (state.mode === "aggregate") {
    for (const id of ["int", "wis", "cha"]) {
      root.querySelectorAll('.ability[data-ability="' + id + '"] :is(.total,.modifier)').forEach(mark);
    }
    mark(root.querySelector('[data-tooltip-extended="init"]'));
  }
  queueMicrotask(() => {
    const ranks = state.budget;
    if (contribution(actor) !== state || !ranks || ranks.allowed !== ranks.used || ranks.bg.allowed !== ranks.bg.used) return;
    root.querySelector('nav.tabs [data-tab="skills"]')?.classList.remove("lil-new-actor-tab-warning");
  });
}

function tooltip(app, id, template) {
  const state = contribution(app.actor);
  if (!state || !template?.content) return;
  const [kind, ...parts] = id.split(".");
  const rows = [];
  const key = parts.join(".");
  if (kind === "skill" && state.skills.has(key)) {
    const { own, rank, difference } = state.skills.get(key);
    const ai = state.mode === "aggregate";
    rows.push([ai ? "AggregateAIRanks" : "MasterRanks", rank], [ai ? "AggregateOwnRanks" : "FamiliarRanks", own],
      ["Difference", "+" + difference]);
    if (!own && app.actor.skills.get(key)?.system.cs) rows.push(["ClassSkillBonus", "+" + pf1.config.classSkillBonus]);
  } else if (kind === "save" && state.saves[key]) {
    const { own, inherited } = state.saves[key];
    rows.push(["MasterBaseSave", inherited], ["FamiliarBaseSave", own], ["Difference", "+" + (inherited - own)]);
  }
  if (!rows.length) return;
  const heading = document.createElement("h4");
  heading.textContent = loc("Title");
  heading.className = "sl-heading";
  template.content.append(heading);
  for (const [label, value] of rows) {
    const detail = document.createElement("span"), amount = document.createElement("span");
    detail.className = "detail";
    amount.className = "value";
    detail.textContent = loc(label);
    amount.textContent = value;
    template.content.append(detail, amount);
  }
}

export function registerUI() {
  Hooks.on("renderItemSheetPF", inject);
  Hooks.on("renderActorSheetPF", decorate);
  Hooks.on("pf1.app.tooltip.render", tooltip);
  Hooks.on("getHeaderControlsActorSheetPF", (app, controls) => {
    if (isActor(app.actor) && allowed(app.actor)) {
      controls.push({ action: MODULE, icon: "fa-solid fa-link", label: "PF1SourceLink.Title",
        onClick: () => SourcePicker.open(app.actor) });
    }
  });
}
