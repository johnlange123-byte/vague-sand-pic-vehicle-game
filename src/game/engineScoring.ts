import { type CompactSandSnapshot } from './sandGrid';
import {
  type BoosterCounts,
  type Bus,
  type ExitingVehicle,
  type LevelScoreResult,
  type MedalTier,
  type RoadVehicle,
  type RunAssists,
  SCORE_PENALTIES,
  type VehicleKind,
} from './types';

export const EMPTY_ASSISTS: RunAssists = {
  extraSlots: 0,
  lifts: 0,
  shuffles: 0,
  undos: 0,
};

export const SIM_DT = 1 / 120;
export const MAX_SIM_STEPS = 6;
export const MAX_SCALED_SIM_STEPS = 24;
export const MANUAL_SPEED_MULT = 2.5;
export const AUTO_FINISH_SPEED_MULT = 2.5;
export const STACKED_SPEED_MULT = 3.5;
export const ROAD_BASE_SPEED = 0.25; // road widths per second (~4s calm sweep)
export const ROAD_EXIT_SPEED = 0.82;
export const EXIT_CRUISE_CELLS_PER_SEC = 18.0;
export const MAX_UNDO_STEPS = 50;

export interface CompactUndoSnapshot {
  sandSnap: CompactSandSnapshot;
  parkedBuses: Bus[];
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  extraSlotsUsed: number;
  moves: number;
  liftMode: boolean;
}

export interface EngineLoadOptions {
  ironman?: boolean;
}

export type DispatchResult =
  | { ok: true }
  | { ok: false; reason: 'not_playing' | 'not_found' | 'road_full' | 'blocked' };

export function computeRunScore(assists: Partial<RunAssists>): number {
  const extraSlots = Math.max(0, Math.floor(assists.extraSlots ?? 0));
  const lifts = Math.max(0, Math.floor(assists.lifts ?? 0));
  const shuffles = Math.max(0, Math.floor(assists.shuffles ?? 0));
  const undos = Math.max(0, Math.floor(assists.undos ?? 0));
  const raw =
    100 -
    extraSlots * SCORE_PENALTIES.extraSlot -
    lifts * SCORE_PENALTIES.lift -
    shuffles * SCORE_PENALTIES.shuffle -
    undos * SCORE_PENALTIES.undo;
  return Math.max(SCORE_PENALTIES.minScore, raw);
}

export function computeMedalTier(assists: Partial<RunAssists>, blockedTaps = 0): MedalTier {
  const extraSlots = Math.max(0, Math.floor(assists.extraSlots ?? 0));
  const lifts = Math.max(0, Math.floor(assists.lifts ?? 0));
  const shuffles = Math.max(0, Math.floor(assists.shuffles ?? 0));
  const undos = Math.max(0, Math.floor(assists.undos ?? 0));
  const blocked = Math.max(0, Math.floor(blockedTaps));

  if (extraSlots === 0 && lifts === 0 && shuffles === 0 && undos === 0 && blocked === 0) {
    return 'gold';
  }
  if (extraSlots === 0 && lifts + shuffles + undos <= 1) {
    return 'silver';
  }
  return 'bronze';
}

export function computeLevelScore(
  extraSlotsUsed: number,
  assists?: Partial<RunAssists>,
  blockedTaps = 0
): LevelScoreResult {
  const used = Math.max(0, Math.floor(extraSlotsUsed));
  const fullAssists: RunAssists = {
    extraSlots: Math.max(used, Math.floor(assists?.extraSlots ?? used)),
    lifts: Math.max(0, Math.floor(assists?.lifts ?? 0)),
    shuffles: Math.max(0, Math.floor(assists?.shuffles ?? 0)),
    undos: Math.max(0, Math.floor(assists?.undos ?? 0)),
  };
  const medal = computeMedalTier(fullAssists, blockedTaps);
  return {
    score: computeRunScore(fullAssists),
    perfect: medal === 'gold',
    extraSlotsUsed: used,
    medal,
    assists: fullAssists,
  };
}

export function getHopperBackFraction(kind: VehicleKind): number {
  if (kind === 'pickup') return 0.24;
  if (kind === 'car') return 0.11;
  return 0.06;
}

export function computeHopperHalfNorm(kind: VehicleKind, halfLen: number): number {
  return Math.max(0.068, Math.min(0.112, halfLen * (kind === 'pickup' ? 0.68 : 0.82)));
}

export function getMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export function swapPop<T>(arr: T[], index: number): void {
  const last = arr.length - 1;
  if (index !== last) {
    arr[index] = arr[last]!;
  }
  arr.pop();
}

export function sanitizeNonNegInt(value: unknown, fallback = 0, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

export function computeInitialRunState(
  maxDockSlots: number,
  ironman: boolean,
  reducedMotion: boolean
) {
  return {
    baseRoadSlots: maxDockSlots,
    boosters: ironman
      ? { lift: 0, extraSlot: 0, shuffle: 0 }
      : { lift: 2, extraSlot: 2, shuffle: 2 },
    maxRoadSlots: ironman ? Math.max(3, maxDockSlots - 1) : maxDockSlots,
    extraSlotsUsed: 0,
    liftMode: false,
    manualSpeedUp: false,
    status: 'playing' as const,
    moves: 0,
    elapsedSeconds: 0,
    blockedTaps: 0,
    roadFullTaps: 0,
    roadWraps: 0,
    assists: { ...EMPTY_ASSISTS },
    combo: 0,
    comboMax: 0,
    hasWonCommitted: false,
    idleSettleTimer: 0,
    simTickCount: 0,
    lotIntroTimer: reducedMotion ? 99 : 0,
    roadPillShakeTimer: 0,
    roadPillPopTimer: 0,
    winFlashTimer: 0,
  };
}

export function cloneLevelDef<T extends { sandCells: Uint8Array; buses: Bus[]; config: object }>(
  level: T
): T {
  return {
    ...level,
    sandCells: new Uint8Array(level.sandCells),
    buses: level.buses.map((b) => ({ ...b })),
    config: { ...level.config },
  };
}

export function computeRunSeed(levelId: number, ironman: boolean): number {
  return (Math.imul(levelId ^ 0x9e3779b9, 2654435761) ^ (ironman ? 0x517cc1b7 : 0)) >>> 0 || 1;
}
