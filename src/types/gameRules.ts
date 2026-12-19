/**
 * Official Satisfactory 1.2 Game Modes & Creative Mode rules that affect
 * recipe ingredient costs, building power consumption, fuel costs, build costs,
 * and Space Elevator phase deliverables.
 */
export interface GameRulesSettings {
  /** FG.GameMode.PartsCostMultiplier — scales recipe input amounts (1.2 presets: 0.25x..2x). */
  partsCostMultiplier: number;
  /** FG.GameMode.EnergyCostMultiplier — scales power consumption of all machines & sinks (1.2 presets: 0.25x..5x). */
  powerCostMultiplier: number;
  /** FG.GameMode.SpacePartsCostMultiplier — scales Space Elevator deliverable quotas (1.2 presets: 0.25x..100x). */
  spacePartsCostMultiplier: number;
  /** FG.GameRules.NoPower — Creative rule: all consuming machines & sinks draw 0 MW. */
  noPower: boolean;
  /** FG.GameRules.NoFuelCost — Creative rule: power generators & boilers require 0 fuel inputs. */
  noFuelCost: boolean;
  /** FG.GameRules.NoCost — Creative rule: buildings have 0 construction cost in BOM. */
  noBuildCost: boolean;
  /** Disallow underclocking below 100%; auto-setup, Wizard, Quick-Connect, Round, and Layout round up to whole machines at >=100%. */
  noUnderclocking: boolean;
  /** Disallow overclocking above 100%; auto-setup and Target Output add machines instead of power shards. */
  noOverclocking: boolean;
  /** Disallow Somersloops across solver, layout, and building settings (0 sloop slots). */
  noSomersloops: boolean;
}

export const DEFAULT_GAME_RULES: GameRulesSettings = {
  partsCostMultiplier: 1,
  powerCostMultiplier: 1,
  spacePartsCostMultiplier: 1,
  noPower: false,
  noFuelCost: false,
  noBuildCost: false,
  noUnderclocking: false,
  noOverclocking: false,
  noSomersloops: false,
};

export const PARTS_COST_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const POWER_COST_PRESETS = [0.25, 0.5, 0.75, 1, 2, 5] as const;
export const SPACE_PARTS_COST_PRESETS = [0.25, 0.5, 0.75, 1, 2, 5, 10, 25, 50, 100] as const;
