import type { ModLayer, ModProfile } from '../types/profile';

export interface MergeModLayersResult {
  profile: ModProfile | null;
  error: string | null;
}

/**
 * Merge toggleable Additional Mod layers onto a base profile.
 * All-or-nothing: any ID/name clash or dangling reference rejects the whole merge with a clear message.
 */
export function mergeModLayers(base: ModProfile, layers: ModLayer[]): MergeModLayersResult {
  if (layers.length === 0) return { profile: base, error: null };

  const items: ModProfile['items'] = { ...base.items };
  const machines: ModProfile['machines'] = { ...base.machines };
  const recipes: ModProfile['recipes'] = { ...base.recipes };
  const itemOwner = new Map<string, string>();
  const machineOwner = new Map<string, string>();
  const recipeOwner = new Map<string, string>();
  const nameOwner = new Map<string, string>();
  // Register the base profile first so layers cannot shadow or rename base records.
  for (const item of Object.values(base.items)) {
    itemOwner.set(`item:${item.id}`, base.name);
    nameOwner.set(`item:${item.name.trim().toLowerCase()}`, `${base.name}:${item.id}`);
  }
  for (const machine of Object.values(base.machines)) {
    machineOwner.set(`machine:${machine.id}`, base.name);
    nameOwner.set(`machine:${machine.name.trim().toLowerCase()}`, `${base.name}:${machine.id}`);
  }
  for (const recipe of Object.values(base.recipes)) {
    recipeOwner.set(`recipe:${recipe.id}`, base.name);
    nameOwner.set(`recipe:${recipe.name.trim().toLowerCase()}`, `${base.name}:${recipe.id}`);
  }
  const claim = (
    ownerMap: Map<string, string>,
    id: string,
    name: string,
    layerName: string,
    kind: string
  ): string | null => {
    const byId = ownerMap.get(`${kind}:${id}`);
    if (byId) return `"${layerName}" clashes with "${byId}" on ${kind} id "${id}".`;
    const key = `${kind}:${name.trim().toLowerCase()}`;
    const byName = nameOwner.get(key);
    if (byName && byName !== `${layerName}:${id}`) {
      return `"${layerName}" clashes with "${byName.split(':')[0]}" on ${kind} name "${name}".`;
    }
    ownerMap.set(`${kind}:${id}`, layerName);
    nameOwner.set(key, `${layerName}:${id}`);
    return null;
  };

  for (const layer of layers) {
    if (!layer.compatibleBaseProfiles.includes(base.id)) {
      return {
        profile: null,
        error: `"${layer.name}" does not work with ${base.name}.`,
      };
    }
    for (const item of Object.values(layer.items)) {
      // Allow two profiles/layers to reference the exact same vanilla forageable/consumable
      // (e.g. Medicinal Inhaler, Paleberry) when ID, name, and form match identically.
      const existing = items[item.id];
      if (
        existing &&
        existing.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
        existing.form === item.form
      ) {
        continue;
      }
      const err = claim(itemOwner, item.id, item.name, layer.name, 'item');
      if (err) return { profile: null, error: err };
      items[item.id] = item;
    }
    for (const machine of Object.values(layer.machines)) {
      const err = claim(machineOwner, machine.id, machine.name, layer.name, 'machine');
      if (err) return { profile: null, error: err };
      machines[machine.id] = machine;
    }
    for (const recipe of Object.values(layer.recipes)) {
      const err = claim(recipeOwner, recipe.id, recipe.name, layer.name, 'recipe');
      if (err) return { profile: null, error: err };
      recipes[recipe.id] = recipe;
    }
  }

  // Validate that every layer record references things that exist after the merge.
  for (const layer of layers) {
    for (const recipe of Object.values(layer.recipes)) {
      if (!machines[recipe.machineId]) {
        return {
          profile: null,
          error: `"${layer.name}" recipe "${recipe.name}" needs machine "${recipe.machineId}", which ${base.name} does not have.`,
        };
      }
      for (const ref of [...recipe.inputs, ...recipe.outputs]) {
        if (!items[ref.itemId]) {
          return {
            profile: null,
            error: `"${layer.name}" recipe "${recipe.name}" needs item "${ref.itemId}", which ${base.name} does not have.`,
          };
        }
      }
    }
    for (const machine of Object.values(layer.machines)) {
      for (const cost of machine.buildCost) {
        if (!items[cost.itemId]) {
          return {
            profile: null,
            error: `"${layer.name}" machine "${machine.name}" needs build item "${cost.itemId}", which ${base.name} does not have.`,
          };
        }
      }
    }
  }

  const merged: ModProfile = {
    ...base,
    name: [base.name, ...layers.map((l) => l.name)].join(' + '),
    items,
    machines,
    recipes,
  };
  return { profile: merged, error: null };
}
