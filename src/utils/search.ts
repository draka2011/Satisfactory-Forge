import {
  machineSupportsPurity,
  type ModProfile,
  type ProfileItem,
  type ProfileRecipe,
} from '../types/profile';

/**
 * Matches a search query against primary name and any bilingual aliases.
 */
export function matchesBilingualQuery(
  query: string,
  name: string,
  aliases?: string[]
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (name.toLowerCase().includes(q)) return true;
  if (aliases && aliases.some((a) => a.toLowerCase().includes(q))) return true;
  return false;
}

export function formatItemRateUnit(item?: ProfileItem): string {
  if (!item) return '/min';
  return item.form === 'solid' ? '/min' : ' m³/min';
}

export function getDisplayAlias(aliases?: string[]): string | null {
  if (!aliases || aliases.length === 0) return null;
  return aliases[0];
}

export function searchItems(profile: ModProfile, query: string): ProfileItem[] {
  return Object.values(profile.items)
    .filter((item) => matchesBilingualQuery(query, item.name, item.aliases))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function filterRecipes(
  profile: ModProfile,
  query: string,
  maxTier: number,
  allowAlternates: boolean
): ProfileRecipe[] {
  const q = query.trim().toLowerCase();
  return Object.values(profile.recipes)
    .filter((recipe) => {
      if (recipe.tier > maxTier) return false;
      if (!allowAlternates && recipe.isAlternate) return false;
      if (!q) return true;

      if (matchesBilingualQuery(q, recipe.name, recipe.aliases)) return true;

      const machine = profile.machines[recipe.machineId];
      if (machine && matchesBilingualQuery(q, machine.name, machine.aliases)) {
        return true;
      }
      if (
        machine &&
        machineSupportsPurity(machine) &&
        ('impure'.includes(q) || 'normal'.includes(q) || 'pure'.includes(q) || 'purity'.includes(q))
      ) {
        return true;
      }

      for (const io of [...recipe.inputs, ...recipe.outputs]) {
        const item = profile.items[io.itemId];
        if (item && matchesBilingualQuery(q, item.name, item.aliases)) {
          return true;
        }
      }
      return false;
    })
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.isAlternate !== b.isAlternate) return a.isAlternate ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
}

export function getMaxProfileTier(profile: ModProfile): number {
  let max = 0;
  for (const r of Object.values(profile.recipes)) {
    if (r.tier > max) max = r.tier;
  }
  return Math.max(max, 9);
}
