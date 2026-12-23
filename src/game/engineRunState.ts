import {
  type CompactUndoSnapshot,
  computeMedalTier,
  computeRunSeed,
  ROAD_BASE_SPEED,
  sanitizeNonNegInt,
} from './engineScoring';
import { decodeSandRle, encodeSandRle, MAX_SAND_CELLS, MAX_SAND_DIMENSION } from './sandSnapshot';
import {
  type BoosterCounts,
  type Bus,
  DATE_KEY_RE,
  type Dir,
  type ExitingVehicle,
  type GameSnapshot,
  type LevelDef,
  PALETTE_COUNT,
  type RoadVehicle,
  type RunAssists,
  SAVE_SCHEMA_VERSION,
  type SavedRunState,
  type VehicleKind,
} from './types';

const MAX_RUN_VEHICLES = 256;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeExitingVehicle(
  ex: unknown,
  bounds?: { cols: number; rows: number }
): ExitingVehicle | null {
  if (!isPlainObject(ex) || !isValidBus(ex.bus, bounds)) return null;
  const mode = ex.mode === 'lift' ? 'lift' : 'drive';
  const progress =
    typeof ex.progress === 'number' && Number.isFinite(ex.progress)
      ? Math.max(0, Math.min(1, ex.progress))
      : 0;
  const duration =
    typeof ex.duration === 'number' && Number.isFinite(ex.duration) && ex.duration > 0
      ? Math.min(2, ex.duration)
      : 0.36;
  const distanceCells =
    typeof ex.distanceCells === 'number' &&
    Number.isFinite(ex.distanceCells) &&
    ex.distanceCells >= 0
      ? ex.distanceCells
      : 4;
  const lastPuffProgress =
    typeof ex.lastPuffProgress === 'number' && Number.isFinite(ex.lastPuffProgress)
      ? Math.max(0, Math.min(1, ex.lastPuffProgress))
      : 0;
  return { bus: { ...ex.bus }, mode, progress, duration, distanceCells, lastPuffProgress };
}

function normalizeRoadVehicle(
  rv: unknown,
  bounds?: { cols: number; rows: number }
): RoadVehicle | null {
  if (!isPlainObject(rv) || !isValidBus(rv.bus, bounds)) return null;
  if (typeof rv.roadX !== 'number' || !Number.isFinite(rv.roadX)) return null;
  const filled =
    typeof rv.filled === 'number' && Number.isFinite(rv.filled)
      ? Math.max(0, Math.min(rv.bus.capacity, Math.floor(rv.filled)))
      : 0;
  const displayFilled =
    typeof rv.displayFilled === 'number' && Number.isFinite(rv.displayFilled)
      ? Math.max(0, Math.min(rv.bus.capacity, rv.displayFilled))
      : filled;
  const speed =
    typeof rv.speed === 'number' && Number.isFinite(rv.speed) && rv.speed >= 0
      ? Math.min(2, rv.speed)
      : ROAD_BASE_SPEED;
  const laneProgress =
    typeof rv.laneProgress === 'number' && Number.isFinite(rv.laneProgress)
      ? Math.max(0, Math.min(1, rv.laneProgress))
      : rv.completed
        ? 1
        : 0;
  return {
    id: typeof rv.id === 'string' && rv.id.length > 0 ? rv.id : rv.bus.id,
    bus: { ...rv.bus },
    roadX: Math.max(-5, Math.min(5, rv.roadX)),
    speed,
    filled,
    displayFilled,
    completed: Boolean(rv.completed),
    laneProgress,
    vacuumTimer:
      typeof rv.vacuumTimer === 'number' && Number.isFinite(rv.vacuumTimer)
        ? Math.max(0, rv.vacuumTimer)
        : 0,
    pourStrength:
      typeof rv.pourStrength === 'number' && Number.isFinite(rv.pourStrength)
        ? Math.max(0, Math.min(1, rv.pourStrength))
        : 0,
    pourOffsetX:
      typeof rv.pourOffsetX === 'number' && Number.isFinite(rv.pourOffsetX)
        ? Math.max(-0.2, Math.min(0.2, rv.pourOffsetX))
        : 0,
    completePopTimer:
      typeof rv.completePopTimer === 'number' && Number.isFinite(rv.completePopTimer)
        ? Math.max(0, rv.completePopTimer)
        : 0,
    turboPuffTimer:
      typeof rv.turboPuffTimer === 'number' && Number.isFinite(rv.turboPuffTimer)
        ? Math.max(0, rv.turboPuffTimer)
        : 0,
  };
}

function normalizeRunAssists(raw: unknown, minExtraSlots: number): RunAssists {
  const a = isPlainObject(raw) ? raw : {};
  return {
    extraSlots: Math.max(minExtraSlots, sanitizeNonNegInt(a.extraSlots, minExtraSlots, 999)),
    lifts: sanitizeNonNegInt(a.lifts, 0, 999),
    shuffles: sanitizeNonNegInt(a.shuffles, 0, 999),
    undos: sanitizeNonNegInt(a.undos, 0, 999),
  };
}

/**
 * Single-source structural validator and normalizer for persisted `SavedRunState`
 * payloads (used by both `storage.ts` on load/hydrate and kept aligned with `parseSavedRunState`).
 */
export function validateSavedRunState(val: unknown): SavedRunState | null {
  if (!isPlainObject(val)) return null;
  if (
    typeof val.levelId !== 'number' ||
    !Number.isInteger(val.levelId) ||
    val.levelId < 1 ||
    typeof val.width !== 'number' ||
    !Number.isInteger(val.width) ||
    val.width <= 0 ||
    val.width > MAX_SAND_DIMENSION ||
    typeof val.height !== 'number' ||
    !Number.isInteger(val.height) ||
    val.height <= 0 ||
    val.height > MAX_SAND_DIMENSION ||
    val.width * val.height > MAX_SAND_CELLS ||
    typeof val.sandRle !== 'string' ||
    val.sandRle.length === 0 ||
    !Array.isArray(val.parkedBuses) ||
    val.parkedBuses.length > MAX_RUN_VEHICLES ||
    !Array.isArray(val.exitingVehicles) ||
    val.exitingVehicles.length > MAX_RUN_VEHICLES ||
    !Array.isArray(val.roadVehicles) ||
    val.roadVehicles.length > MAX_RUN_VEHICLES ||
    !isPlainObject(val.boosters)
  ) {
    return null;
  }

  const parkedBuses: Bus[] = [];
  for (const b of val.parkedBuses) {
    if (!isValidBus(b)) return null;
    parkedBuses.push({ ...b });
  }
  const exitingVehicles: ExitingVehicle[] = [];
  for (const ex of val.exitingVehicles) {
    const normalized = normalizeExitingVehicle(ex);
    if (!normalized) return null;
    exitingVehicles.push(normalized);
  }
  const roadVehicles: RoadVehicle[] = [];
  for (const rv of val.roadVehicles) {
    const normalized = normalizeRoadVehicle(rv);
    if (!normalized) return null;
    roadVehicles.push(normalized);
  }

  const expectedLen = val.width * val.height;
  const ironman = Boolean(val.ironman);
  const extraSlotsUsed = ironman ? 0 : sanitizeNonNegInt(val.extraSlotsUsed, 0, 2);
  const maxRoadSlots = sanitizeNonNegInt(val.maxRoadSlots, 5, 7);
  const clampedMaxSlots = Math.max(3, Math.min(7, maxRoadSlots));
  const elapsedSeconds =
    typeof val.elapsedSeconds === 'number' && Number.isFinite(val.elapsedSeconds)
      ? Math.max(0, val.elapsedSeconds)
      : 0;
  const initialGrains =
    typeof val.initialGrains === 'number' &&
    Number.isFinite(val.initialGrains) &&
    val.initialGrains > 0
      ? Math.max(1, Math.min(expectedLen, Math.floor(val.initialGrains)))
      : Math.max(1, expectedLen);
  const combo = sanitizeNonNegInt(val.combo, 0, 10_000);
  const comboMax = Math.max(combo, sanitizeNonNegInt(val.comboMax, combo, 10_000));
  const out: SavedRunState = {
    schemaVersion:
      typeof val.schemaVersion === 'number' && Number.isInteger(val.schemaVersion)
        ? val.schemaVersion
        : SAVE_SCHEMA_VERSION,
    levelId: val.levelId,
    width: val.width,
    height: val.height,
    sandRle: val.sandRle,
    parkedBuses,
    exitingVehicles,
    roadVehicles,
    boosters: ironman
      ? { lift: 0, extraSlot: 0, shuffle: 0 }
      : {
          lift: sanitizeNonNegInt(val.boosters.lift, 0, 99),
          extraSlot: sanitizeNonNegInt(val.boosters.extraSlot, 0, 99),
          shuffle: sanitizeNonNegInt(val.boosters.shuffle, 0, 99),
        },
    maxRoadSlots: clampedMaxSlots,
    extraSlotsUsed,
    moves: sanitizeNonNegInt(val.moves, 0, 10_000),
    elapsedSeconds,
    initialGrains,
    ironman,
    blockedTaps: sanitizeNonNegInt(val.blockedTaps, 0, 100_000),
    roadFullTaps: sanitizeNonNegInt(val.roadFullTaps, 0, 100_000),
    roadWraps: sanitizeNonNegInt(val.roadWraps, 0, 100_000),
    assists: normalizeRunAssists(val.assists, extraSlotsUsed),
    combo,
    comboMax,
  };
  if (typeof val.runSeed === 'number' && Number.isFinite(val.runSeed) && val.runSeed !== 0) {
    out.runSeed = val.runSeed >>> 0;
  }
  if (typeof val.dailyDate === 'string' && DATE_KEY_RE.test(val.dailyDate)) {
    out.dailyDate = val.dailyDate;
  }
  if (typeof val.boardKey === 'string') {
    out.boardKey = val.boardKey;
  }
  return out;
}

const VALID_DIRS: ReadonlySet<string> = new Set<Dir>(['N', 'S', 'E', 'W']);
const VALID_KINDS: ReadonlySet<string> = new Set<VehicleKind>(['car', 'pickup', 'bus']);

export function isValidBus(
  b: unknown,
  bounds?: { cols: number; rows: number }
): b is Bus {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
  const o = b as Partial<Bus>;
  return (
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    typeof o.x === 'number' &&
    Number.isInteger(o.x) &&
    o.x >= 0 &&
    (!bounds || o.x < bounds.cols) &&
    typeof o.y === 'number' &&
    Number.isInteger(o.y) &&
    o.y >= 0 &&
    (!bounds || o.y < bounds.rows) &&
    (o.length === 2 || o.length === 3) &&
    typeof o.dir === 'string' &&
    VALID_DIRS.has(o.dir) &&
    typeof o.color === 'number' &&
    Number.isInteger(o.color) &&
    o.color >= 1 &&
    o.color <= PALETTE_COUNT &&
    typeof o.capacity === 'number' &&
    Number.isInteger(o.capacity) &&
    o.capacity >= 1 &&
    typeof o.kind === 'string' &&
    VALID_KINDS.has(o.kind) &&
    (o.hidden === undefined || typeof o.hidden === 'boolean')
  );
}

export interface ExportRunInput {
  level: LevelDef;
  sandWidth: number;
  sandHeight: number;
  sandCells: Uint8Array;
  parkedBuses: Bus[];
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  extraSlotsUsed: number;
  moves: number;
  elapsedSeconds: number;
  initialGrains: number;
  ironman: boolean;
  blockedTaps: number;
  roadFullTaps: number;
  roadWraps: number;
  assists: RunAssists;
  combo: number;
  comboMax: number;
  runSeed: number;
}

export function buildSavedRunState(input: ExportRunInput): SavedRunState {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    levelId: input.level.id,
    width: input.sandWidth,
    height: input.sandHeight,
    sandRle: encodeSandRle(input.sandCells),
    parkedBuses: input.parkedBuses.map((b) => ({ ...b })),
    exitingVehicles: input.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
    roadVehicles: input.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
    boosters: { ...input.boosters },
    maxRoadSlots: input.maxRoadSlots,
    extraSlotsUsed: input.extraSlotsUsed,
    moves: input.moves,
    elapsedSeconds: input.elapsedSeconds,
    initialGrains: input.initialGrains,
    ironman: input.ironman,
    dailyDate: input.level.dailyDate,
    boardKey: input.level.boardKey,
    blockedTaps: input.blockedTaps,
    roadFullTaps: input.roadFullTaps,
    roadWraps: input.roadWraps,
    assists: { ...input.assists },
    combo: input.combo,
    comboMax: input.comboMax,
    runSeed: input.runSeed,
  };
}

export interface ParsedRestoredRun {
  cells: Uint8Array;
  parkedBuses: Bus[];
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  extraSlotsUsed: number;
  moves: number;
  elapsedSeconds: number;
  initialGrains: number;
  ironman: boolean;
  blockedTaps: number;
  roadFullTaps: number;
  roadWraps: number;
  assists: RunAssists;
  combo: number;
  comboMax: number;
  runSeed: number;
}

export function parseSavedRunState(
  state: SavedRunState,
  level: LevelDef,
  sandWidth: number,
  sandHeight: number,
  baseRoadSlots: number
): ParsedRestoredRun | null {
  if (
    !state ||
    typeof state !== 'object' ||
    !Number.isInteger(state.levelId) ||
    state.levelId !== level.id ||
    state.width !== sandWidth ||
    state.height !== sandHeight
  ) {
    return null;
  }

  const expectedLen = sandWidth * sandHeight;
  const cells = decodeSandRle(state.sandRle, expectedLen);
  if (!cells) return null;

  const { cols, rows } = level.config;
  if (
    !Array.isArray(state.parkedBuses) ||
    !Array.isArray(state.exitingVehicles) ||
    !Array.isArray(state.roadVehicles)
  ) {
    return null;
  }

  const bounds = { cols, rows };
  const parkedBuses: Bus[] = [];
  for (const b of state.parkedBuses) {
    if (!isValidBus(b, bounds)) return null;
    parkedBuses.push({ ...b });
  }

  const exitingVehicles: ExitingVehicle[] = [];
  for (const ex of state.exitingVehicles) {
    const normalized = normalizeExitingVehicle(ex, bounds);
    if (!normalized) return null;
    exitingVehicles.push(normalized);
  }

  const roadVehicles: RoadVehicle[] = [];
  for (const rv of state.roadVehicles) {
    const normalized = normalizeRoadVehicle(rv, bounds);
    if (!normalized) return null;
    roadVehicles.push(normalized);
  }

  const ironman = Boolean(state.ironman);
  const minSlots = ironman ? Math.max(3, baseRoadSlots - 1) : baseRoadSlots;
  const maxAllowedSlots = ironman ? minSlots : baseRoadSlots + 2;
  const rawMaxSlots = sanitizeNonNegInt(state.maxRoadSlots, minSlots, maxAllowedSlots);
  const rawInitialGrains =
    typeof state.initialGrains === 'number' &&
    Number.isFinite(state.initialGrains) &&
    state.initialGrains > 0
      ? Math.max(1, Math.floor(state.initialGrains))
      : Math.max(1, expectedLen);
  const elapsedSeconds =
    typeof state.elapsedSeconds === 'number' && Number.isFinite(state.elapsedSeconds)
      ? Math.max(0, state.elapsedSeconds)
      : 0;
  const extraSlotsUsed = ironman ? 0 : sanitizeNonNegInt(state.extraSlotsUsed, 0, 2);
  const combo = sanitizeNonNegInt(state.combo, 0, 10_000);
  const comboMax = Math.max(combo, sanitizeNonNegInt(state.comboMax, combo, 10_000));
  const runSeed =
    typeof state.runSeed === 'number' && Number.isFinite(state.runSeed) && state.runSeed !== 0
      ? state.runSeed >>> 0
      : computeRunSeed(level.id, ironman);

  return {
    cells,
    parkedBuses,
    exitingVehicles,
    roadVehicles,
    boosters: ironman
      ? { lift: 0, extraSlot: 0, shuffle: 0 }
      : {
          lift: sanitizeNonNegInt(state.boosters?.lift, 0, 99),
          extraSlot: sanitizeNonNegInt(state.boosters?.extraSlot, 0, 99),
          shuffle: sanitizeNonNegInt(state.boosters?.shuffle, 0, 99),
        },
    maxRoadSlots: Math.max(minSlots, Math.min(maxAllowedSlots, rawMaxSlots)),
    extraSlotsUsed,
    moves: sanitizeNonNegInt(state.moves, 0, 10_000),
    elapsedSeconds,
    initialGrains: rawInitialGrains,
    ironman,
    blockedTaps: sanitizeNonNegInt(state.blockedTaps, 0, 100_000),
    roadFullTaps: sanitizeNonNegInt(state.roadFullTaps, 0, 100_000),
    roadWraps: sanitizeNonNegInt(state.roadWraps, 0, 100_000),
    assists: normalizeRunAssists(state.assists, extraSlotsUsed),
    combo,
    comboMax,
    runSeed,
  };
}

export function computeLevelParWraps(level: LevelDef): number {
  if (typeof level.parWraps === 'number' && Number.isFinite(level.parWraps)) {
    return Math.max(0, Math.floor(level.parWraps));
  }
  return Math.max(1, Math.round(level.buses.length * 0.1));
}

export function computeLevelParTimeSec(level: LevelDef, initialGrains: number): number {
  if (typeof level.parTimeSec === 'number' && Number.isFinite(level.parTimeSec)) {
    return Math.max(10, Math.round(level.parTimeSec));
  }
  const resScale = Math.max(1, (level.width * level.height) / (160 * 124));
  const maxPopPerSec = Math.max(1, Math.round(17 * resScale)) * 120;
  return Math.max(
    15,
    Math.round(initialGrains / Math.max(1, maxPopPerSec * 1.4) + level.buses.length * 1.5)
  );
}

export interface SnapshotSource {
  sandCells: Uint8Array;
  sandShade: Int8Array;
  parkedBuses: Bus[];
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  extraSlotsUsed: number;
  moves: number;
  elapsedSeconds: number;
  liftMode: boolean;
  blockedTaps: number;
  roadFullTaps: number;
  roadWraps: number;
  assists: RunAssists;
  combo: number;
  comboMax: number;
  ironman: boolean;
  parWraps: number;
  parTimeSec: number;
  dailyDate?: string;
  boardKey?: string;
  isBoardCleared: boolean;
  hasWonCommitted: boolean;
}

export function buildGameSnapshot(src: SnapshotSource): GameSnapshot {
  return {
    sandCells: src.sandCells,
    sandShade: src.sandShade,
    parkedBuses: src.parkedBuses.map((b) => ({ ...b })),
    exitingVehicles: src.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
    roadVehicles: src.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
    boosters: { ...src.boosters },
    maxRoadSlots: src.maxRoadSlots,
    extraSlotsUsed: src.extraSlotsUsed,
    moves: src.moves,
    elapsedSeconds: src.elapsedSeconds,
    liftMode: src.liftMode,
    blockedTaps: src.blockedTaps,
    roadFullTaps: src.roadFullTaps,
    roadWraps: src.roadWraps,
    assists: { ...src.assists },
    medal: computeMedalTier(src.assists, src.blockedTaps),
    combo: src.combo,
    comboMax: src.comboMax,
    ironman: src.ironman,
    parWraps: src.parWraps,
    parTimeSec: src.parTimeSec,
    dailyDate: src.dailyDate,
    boardKey: src.boardKey,
    isBoardCleared: src.isBoardCleared,
    hasWonCommitted: src.hasWonCommitted,
  };
}

export function createUndoSnapshot(
  sandSnap: CompactUndoSnapshot['sandSnap'],
  parkedBuses: Bus[],
  exitingVehicles: ExitingVehicle[],
  roadVehicles: RoadVehicle[],
  boosters: BoosterCounts,
  maxRoadSlots: number,
  extraSlotsUsed: number,
  moves: number
): CompactUndoSnapshot {
  return {
    sandSnap,
    parkedBuses: parkedBuses.map((b) => ({ ...b })),
    exitingVehicles: exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
    roadVehicles: roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
    boosters: { ...boosters },
    maxRoadSlots,
    extraSlotsUsed,
    moves,
    liftMode: false,
  };
}

export function cloneUndoSnapshotEntities(snap: CompactUndoSnapshot) {
  return {
    parkedBuses: snap.parkedBuses.map((b) => ({ ...b })),
    exitingVehicles: snap.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
    roadVehicles: snap.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
    boosters: { ...snap.boosters },
    maxRoadSlots: snap.maxRoadSlots,
    extraSlotsUsed: snap.extraSlotsUsed,
    moves: snap.moves,
  };
}
