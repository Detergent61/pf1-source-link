export const MODULE = "pf1-source-link";
export const FLAG = "sourceActor";
export const isActor = doc => doc?.documentName === "Actor";
export const sameActor = (a, b) => !!a && !!b && (a === b || !!a.uuid && a.uuid === b.uuid);
export const isHost = actor => isActor(actor) && ["character", "npc"].includes(actor.type);

export function readLink(doc) {
  const value = doc?.flags ? doc.flags[MODULE]?.[FLAG] : doc?.getFlag?.(MODULE, FLAG);
  if (typeof value === "string") return value.trim() ? { uuid: value.trim() } : null;
  return value?.uuid || value?.id ? value : null;
}

export function resolveSource(link) {
  if (!link) return null;
  if (typeof link.uuid === "string" && link.uuid) {
    try {
      const doc = foundry.utils.fromUuidSync(link.uuid);
      if (isActor(doc)) return doc;
      if (doc?.documentName === "Token" && isActor(doc.actor)) return doc.actor;
    } catch { /* The UUID can belong to a missing scene or an older world. */ }
    // A missing synthetic actor must never silently become its base actor.
    if (link.uuid.startsWith("Scene.")) return null;
  }
  const actor = link.id && game.actors?.get(link.id);
  return isActor(actor) ? actor : null;
}

let resolutions = new WeakMap();
export function sourceFor(doc) {
  const link = readLink(doc);
  if (!link) return null;
  const cached = resolutions.get(doc);
  if (cached && cached.uuid === link.uuid && cached.id === link.id) {
    const source = cached.actor;
    // An ActorDelta may replace a synthetic actor while keeping its UUID.
    // The token owns the current instance; never return an obsolete one.
    if (!source.isToken || source.parent?.documentName !== "Token" || source.parent.actor === source) return source;
    resolutions.delete(doc);
  }
  const actor = resolveSource(link);
  if (actor) resolutions.set(doc, { uuid: link.uuid, id: link.id, actor });
  return actor;
}

let snapshots = new WeakMap();
const active = new Set();
let recursions = 0;

export function invalidate(structural = false) {
  snapshots = new WeakMap();
  if (structural) resolutions = new WeakMap();
}

function snapshot(actor) {
  const key = actor.uuid ?? actor;
  if (active.has(key)) {
    recursions++;
    return;
  }
  const combat = game.combat ?? game.combats?.viewed;
  const stamp = [combat?.id, combat?.round, combat?.turn].join("/");
  const ref = actor._rollData?.deref?.();
  const cached = snapshots.get(actor);
  if (ref && cached?.ref === ref && cached.stamp === stamp && performance.now() < cached.until) {
    return cached.data;
  }
  const generation = snapshots;
  const before = recursions;
  // PF1 reuses the same actor object and runs pf1.rollData on cache hits.
  // Keep an independent root so future hook calls cannot form an A -> B -> A cycle.
  const data = { ...actor.getRollData() };
  const next = actor._rollData?.deref?.();
  if (next && before === recursions && generation === snapshots) {
    snapshots.set(actor, { data, ref: next, stamp, until: performance.now() + 500 });
  }
  return data;
}

export function addSourceData(doc, data) {
  const actor = isActor(doc);
  if ((!actor && doc?.documentName !== "Item") || !data) return;
  // The action hook receives both roots from its owning item.
  const holder = actor ? data : data.item;
  const link = readLink(doc);
  if (!link && !Object.hasOwn(holder ?? {}, "_source")) return;
  if (holder && (holder === doc.system || (foundry.abstract?.DataModel && holder instanceof foundry.abstract.DataModel))) return;
  const key = doc.uuid ?? doc;
  if (active.has(key)) {
    recursions++;
    return;
  }
  if (holder) delete holder._source;
  if (!link) return;
  active.add(key);
  try {
    const source = sourceFor(doc);
    if (!source?.getRollData || (actor && sameActor(source, doc))) return;
    const result = snapshot(source);
    if (result) (actor ? data : (data.item ??= {}))._source = result;
  } finally {
    active.delete(key);
  }
}

export function linkChanged(change, prefix = "") {
  const target = "flags." + MODULE + "." + FLAG;
  for (const [key, value] of Object.entries(change ?? {})) {
    const path = prefix + key.replace(/(^|\.)-=/g, "$1");
    if (path === target || path.startsWith(target + ".")) return true;
    if (!target.startsWith(path + ".")) continue;
    if (value === null || key.includes("-=") || linkChanged(value, path + ".")) return true;
  }
  return false;
}

export function refresh(actor) {
  actor.reset();
  // Checking .sheet instantiates a new sheet for actors with no open windows.
  for (const app of Object.values(actor.apps ?? {})) {
    if (app.rendered) app.render({ force: false });
  }
}

// A reverse index covers both actor links and items owned by otherwise unlinked
// actors. Rebuild only after structural edits, never for every roll or movement.
export function watchLinks(sync) {
  let dependents;
  const pending = new Map();
  const extra = new Map();

  function track(actor) {
    if (!actor?.isToken || !actor.uuid || extra.get(actor.uuid)?.deref() === actor) return;
    extra.set(actor.uuid, new WeakRef(actor));
    dependents = null;
  }

  function actors() {
    const all = [...game.actors.contents];
    for (const [uuid, ref] of extra) {
      let actor = ref.deref();
      if (!actor) { extra.delete(uuid); continue; }
      // An ActorDelta can replace its synthetic Actor without changing the
      // UUID. Never refresh or write to the stale object retained by a hook.
      if (actor.parent?.documentName === "Token") {
        actor = actor.parent.actor;
        if (!actor) { extra.delete(uuid); continue; }
        extra.set(uuid, new WeakRef(actor));
      }
      all.push(actor);
    }
    return all;
  }

  function index() {
    const map = new Map();
    for (const actor of actors()) {
      for (const doc of [actor, ...actor.items]) {
        if (!readLink(doc)) continue;
        const source = sourceFor(doc);
        if (!source || sameActor(actor, source)) continue;
        if (!map.has(source.uuid)) map.set(source.uuid, new Set());
        map.get(source.uuid).add(actor);
      }
    }
    return map;
  }

  function schedule(actor = null, reconcile = false, refreshNeeded = true) {
    const queued = pending.size;
    const prior = pending.get(actor);
    pending.set(actor, { reconcile: !!(reconcile || prior?.reconcile), refresh: !!(refreshNeeded || prior?.refresh) });
    if (queued) return;
    queueMicrotask(() => {
      const all = pending.has(null);
      const sources = [...pending];
      pending.clear();
      const ordered = new Set();
      const toSync = new Set();
      const toRefresh = new Set();
      const seen = new Set();
      if (all) {
        // Visit masters first on startup, even when their hosts sort first.
        const visit = actor => {
          if (seen.has(actor)) return;
          seen.add(actor);
          for (const doc of [actor, ...actor.items]) {
            if (!readLink(doc)) continue;
            const source = sourceFor(doc);
            if (source && !sameActor(actor, source)) visit(source);
            ordered.add(actor);
            toRefresh.add(actor);
            if (readLink(actor)?.aggregate) toSync.add(actor);
          }
        };
        for (const actor of actors()) visit(actor);
      } else {
        dependents ??= index();
        // Collect in dependency order. A cycle visits each dependent once.
        const visit = (actor, synchronizeDirect) => {
          if (seen.has(actor)) {
            // Multiple changed documents may share a source. Preserve an
            // item-change request even if another event visited it first.
            if (synchronizeDirect) for (const host of dependents.get(actor.uuid) ?? []) {
              if (readLink(host)?.aggregate && sameActor(sourceFor(host), actor)) toSync.add(host);
            }
            return;
          }
          seen.add(actor);
          for (const host of dependents.get(actor.uuid) ?? []) {
            if (synchronizeDirect && readLink(host)?.aggregate && sameActor(sourceFor(host), actor)) toSync.add(host);
            visit(host, false);
            ordered.add(host);
            toRefresh.add(host);
          }
        };
        for (const [source, request] of sources) {
          if (request.refresh) visit(source, request.reconcile);
          else if (request.reconcile) {
            // A cosmetic AI feature edit changes its Aggregate copy but not
            // the AI's roll data or a familiar's derived statistics.
            for (const host of dependents.get(source.uuid) ?? []) {
              if (readLink(host)?.aggregate && sameActor(sourceFor(host), source)) {
                ordered.add(host);
                toSync.add(host);
              }
            }
          }
        }
      }
      for (const actor of all ? ordered : [...ordered].reverse()) {
        let current = actor;
        if (!actor.isToken && game.actors.get(actor.id) !== actor) continue;
        if (actor.isToken && actor.parent?.documentName === "Token") {
          current = actor.parent.actor;
          if (!current) continue;
        }
        if (toRefresh.has(actor)) refresh(current);
        if (toSync.has(actor) && readLink(current)?.aggregate) sync(current);
      }
    });
  }

  function displayOnlyItemUpdate(changes) {
    const paths = [];
    const visit = (value, prefix = "") => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value)) visit(child, prefix ? `${prefix}.${key}` : key);
      } else if (prefix) paths.push(prefix);
    };
    visit(changes);
    return paths.length > 0 && paths.every(path => /^(?:img|sort|folder|system\.(?:description|summary)(?:\..*)?)$/.test(path));
  }

  function internalChange(doc) {
    let actor = doc;
    while (actor && !isActor(actor)) actor = actor.parent ?? actor.actor;
    if (!actor) return;
    // The writing client issues one completion event after the batch. Other
    // clients do not receive that local hook, so refresh their downstream
    // links from the tagged document events instead.
    const isAuthority = actor.isOwner && (game.users?.activeGM
      ? game.users.activeGM.isSelf
      : (actor.activeOwner?.isSelf ?? game.user?.isGM));
    if (isAuthority) return;
    invalidate();
    dependents = null;
    schedule(actor, true);
  }

  function changed(doc, changes = {}, options = {}, structural = false) {
    if (options.pf1SourceLinkSync) return internalChange(doc);
    let actor = doc;
    while (actor && !isActor(actor)) actor = actor.parent ?? actor.actor;
    invalidate();
    if (!actor) return;
    track(actor);
    const relinked = linkChanged(changes);
    if (relinked || (isActor(doc) && "items" in changes)) dependents = null;
    const item = doc.documentName === "Item" ? doc : doc.documentName === "ActiveEffect" && doc.parent?.documentName === "Item" ? doc.parent : null;
    const featureChanged = !!item && ["feat", "attack", "buff"].includes(item.type);
    if (isActor(doc) && relinked) sync(doc, options.pf1SourceLinkRemoveAggregate === true);
    // Host-owned features affect the copied-feature plan only when their
    // presence, type or name changes (the duplicate check uses those fields).
    // Editing their actions, descriptions, charges, etc. is already handled
    // by PF1 and does not require reconciling every inherited AI feature.
    const ownIdentityChanged = structural || (doc === item && ("name" in changes || "type" in changes));
    if (!isActor(doc) && featureChanged && ownIdentityChanged && !item.flags?.[MODULE]?.aggregateSource && readLink(actor)?.aggregate) sync(actor);
    if (isActor(doc) && !relinked && Object.keys(changes).length &&
      Object.keys(changes).every(key => ["name", "img", "folder", "sort", "ownership"].includes(key))) return;
    const cosmetic = !structural && doc === item && displayOnlyItemUpdate(changes);
    schedule(actor, featureChanged || (isActor(doc) && "items" in changes), !cosmetic);
  }
  for (const kind of ["Actor", "Item", "ActiveEffect"]) {
    Hooks.on("update" + kind, (doc, changes, options) => changed(doc, changes, options));
    for (const op of ["create", "delete"]) {
      Hooks.on(op + kind, (doc, options = {}) => {
        if (options.pf1SourceLinkSync) return internalChange(doc);
        if (kind === "Actor") {
          invalidate(true);
          dependents = null;
          schedule();
        } else {
          if (kind === "Item" && readLink(doc)) dependents = null;
          changed(doc, {}, options, true);
        }
      });
    }
  }

  for (const event of ["createToken", "deleteToken", "updateToken"]) {
    Hooks.on(event, (token, changes = {}, options = {}) => {
      if (options.pf1SourceLinkSync) return internalChange(token.actor);
      if (event === "updateToken" && !("actorId" in changes || "actorLink" in changes || "delta" in changes)) return;
      if (event === "updateToken" && !("actorId" in changes || "actorLink" in changes)) {
        if (token.actor) changed(token.actor, changes.delta, options);
        return;
      }
      for (const id of extra.keys()) if (id.startsWith(token.uuid + ".")) extra.delete(id);
      invalidate(true);
      dependents = null;
      schedule();
    });
  }
  for (const event of ["targetToken", "controlToken", "updateCombat", "canvasReady"]) {
    Hooks.on(event, () => invalidate());
  }
  Hooks.on("pf1.actor.prepareBaseData", track);
  Hooks.on("pf1SourceLinkAggregateSynchronized", actor => {
    invalidate();
    dependents = null;
    schedule(actor, true);
  });
  for (const token of globalThis.canvas?.tokens?.placeables ?? []) if (token.document?.actorLink === false) track(token.actor);
  schedule();
}
