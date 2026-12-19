import {
  computeExitPathMetrics,
  DEFAULT_EXIT_PADS,
  type ExitPads,
  sampleExitTailpipe,
} from './exitKinematics';
import { HapticsEngine } from './haptics';
import { checkBusPath, rebalanceAndShuffleParkedBuses } from './parkingLot';
import { type CompactSandSnapshot, SandGrid } from './sandGrid';
import {
  type BoosterCounts,
  type Bus,
  type BlockedBump,
  type BlockerNudge,
  type CelebrationParticle,
  type CompletionFlash,
  type Dir,
  type ExhaustPuff,
  type ExitingVehicle,
  type GameSnapshot,
  type GameStatus,
  type GrainParticle,
  type HopperSplash,
  type LevelDef,
  type LevelScoreResult,
  type MedalTier,
  PALETTE_COUNT,
  type RevealPop,
  type RoadVehicle,
  type RunAssists,
  type RunMetrics,
  type SavedRunState,
  SAVE_SCHEMA_VERSION,
  SCORE_PENALTIES,
  type ShuffleTween,
  type UnblockPulse,
  type VacatedBay,
  type VehicleKind,
} from './types';
import { decodeSandRle, encodeSandRle } from '../ui/storage';

const EMPTY_ASSISTS: RunAssists = {
  extraSlots: 0,
  lifts: 0,
  shuffles: 0,
  undos: 0,
};

const VALID_DIRS: ReadonlySet<string> = new Set<Dir>(['N', 'S', 'E', 'W']);
const VALID_KINDS: ReadonlySet<string> = new Set<VehicleKind>(['car', 'pickup', 'bus']);

const SIM_DT = 1 / 120;
const MAX_SIM_STEPS = 6;
const ROAD_BASE_SPEED = 0.25; // road widths per second (~4s calm sweep)
const ROAD_EXIT_SPEED = 0.82;
const EXIT_CRUISE_CELLS_PER_SEC = 18.0;
const MAX_UNDO_STEPS = 50;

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

function computeHopperHalfNorm(kind: VehicleKind, halfLen: number): number {
  return Math.max(0.036, Math.min(0.064, halfLen * (kind === 'pickup' ? 0.36 : 0.46)));
}

function getMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function swapPop<T>(arr: T[], index: number): void {
  const last = arr.length - 1;
  if (index !== last) {
    arr[index] = arr[last]!;
  }
  arr.pop();
}

function sanitizeNonNegInt(value: unknown, fallback = 0, max = 1_000_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function isValidBus(b: unknown, cols: number, rows: number): b is Bus {
  if (!b || typeof b !== 'object') return false;
  const o = b as Partial<Bus>;
  return (
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    typeof o.x === 'number' &&
    Number.isInteger(o.x) &&
    o.x >= 0 &&
    o.x < cols &&
    typeof o.y === 'number' &&
    Number.isInteger(o.y) &&
    o.y >= 0 &&
    o.y < rows &&
    (o.length === 2 || o.length === 3) &&
    typeof o.dir === 'string' &&
    VALID_DIRS.has(o.dir) &&
    typeof o.color === 'number' &&
    Number.isInteger(o.color) &&
    o.color >= 1 &&
    o.color <= PALETTE_COUNT &&
    typeof o.capacity === 'number' &&
    Number.isFinite(o.capacity) &&
    o.capacity > 0 &&
    typeof o.kind === 'string' &&
    VALID_KINDS.has(o.kind)
  );
}

export class GameEngine {
  level!: LevelDef;
  sand!: SandGrid;
  parkedBuses: Bus[] = [];
  exitingVehicles: ExitingVehicle[] = [];
  roadVehicles: RoadVehicle[] = [];
  exhaustPuffs: ExhaustPuff[] = [];
  particles: GrainParticle[] = [];
  hopperSplashes: HopperSplash[] = [];
  celebrationParticles: CelebrationParticle[] = [];
  blockedBumps: BlockedBump[] = [];
  blockerNudges: BlockerNudge[] = [];
  revealPops: RevealPop[] = [];
  shuffleTweens: ShuffleTween[] = [];
  unblockPulses: UnblockPulse[] = [];
  vacatedBays: VacatedBay[] = [];
  completionFlashes: CompletionFlash[] = [];
  lotIntroTimer = 0;
  roadPillShakeTimer = 0;
  roadPillPopTimer = 0;
  winFlashTimer = 0;
  undoStack: CompactUndoSnapshot[] = [];

  boosters: BoosterCounts = { lift: 2, extraSlot: 2, shuffle: 2 };
  baseRoadSlots = 5;
  maxRoadSlots = 5;
  extraSlotsUsed = 0;
  liftMode = false;
  reducedMotion = false;
  ironman = false;
  status: GameStatus = 'playing';
  moves = 0;
  elapsedSeconds = 0;
  initialGrains = 0;

  blockedTaps = 0;
  roadFullTaps = 0;
  roadWraps = 0;
  assists: RunAssists = { ...EMPTY_ASSISTS };
  combo = 0;
  comboMax = 0;
  hasWonCommitted = false;
  runSeed = 0;

  /** Ratio of one parking-lot cellSize to sandInner.w, driving exact 1:1 road spacing. */
  roadCellNorm = 0.095;
  gutterCells = 0;
  exitPads: ExitPads = { ...DEFAULT_EXIT_PADS };

  private idleSettleTimer = 0;
  private simAccum = 0;
  private simTickCount = 0;
  private hasCustomStageMetrics = false;
  private drainedSinceWrap = new Set<string>();

  // Pre-allocated typed buffers for zero-allocation grain popping
  private popOutX = new Int16Array(256);
  private popOutY = new Int16Array(256);
  private popOutShade = new Int8Array(256);

  readonly haptics: HapticsEngine;

  constructor(level: LevelDef, haptics = new HapticsEngine(true), options?: EngineLoadOptions) {
    this.haptics = haptics;
    this.loadLevel(level, options);
  }

  /**
   * Syncs live viewport-derived metrics from computeStageLayout so road bumper clearance
   * and off-screen exit distances match the actual rendered canvas 1:1.
   */
  setStageMetrics(roadCellNorm: number, exitPads: ExitPads, gutterCells = 0): void {
    this.roadCellNorm = Math.max(0.032, Math.min(0.18, roadCellNorm));
    this.exitPads = { ...exitPads };
    this.gutterCells = Math.max(0, Math.min(0.5, gutterCells));
    this.hasCustomStageMetrics = true;
  }

  getVehicleRoadLength(bus: Pick<Bus, 'length'>): number {
    return bus.length * this.roadCellNorm;
  }

  getVehicleHopperCenterRoadX(v: Pick<RoadVehicle, 'roadX' | 'bus'>): number {
    const halfLen = this.getVehicleRoadLength(v.bus) * 0.5;
    return v.roadX - halfLen * getHopperBackFraction(v.bus.kind);
  }

  getRoadBumperGap(): number {
    return Math.max(0.032, this.roadCellNorm * 0.42);
  }

  getMinPairGap(a: Pick<Bus, 'length'>, b: Pick<Bus, 'length'>): number {
    return (
      (this.getVehicleRoadLength(a) + this.getVehicleRoadLength(b)) * 0.5 +
      this.getRoadBumperGap()
    );
  }

  getParWraps(): number {
    if (typeof this.level.parWraps === 'number' && Number.isFinite(this.level.parWraps)) {
      return Math.max(0, Math.floor(this.level.parWraps));
    }
    return Math.max(1, Math.round(this.level.buses.length * 0.1));
  }

  getParTimeSec(): number {
    if (typeof this.level.parTimeSec === 'number' && Number.isFinite(this.level.parTimeSec)) {
      return Math.max(10, Math.round(this.level.parTimeSec));
    }
    const resScale = Math.max(1, (this.level.width * this.level.height) / (160 * 124));
    const maxPopPerSec = Math.max(1, Math.round(17 * resScale)) * 120;
    return Math.max(
      15,
      Math.round(this.initialGrains / Math.max(1, maxPopPerSec * 1.4) + this.level.buses.length * 1.5)
    );
  }

  setIronman(enabled: boolean): void {
    this.ironman = Boolean(enabled);
  }

  loadLevel(level: LevelDef, options?: EngineLoadOptions): void {
    if (options && typeof options.ironman === 'boolean') {
      this.ironman = options.ironman;
    }

    this.level = {
      ...level,
      sandCells: new Uint8Array(level.sandCells),
      buses: level.buses.map((b) => ({ ...b })),
      config: { ...level.config },
    };
    this.runSeed =
      (Math.imul(this.level.id ^ 0x9e3779b9, 2654435761) ^ (this.ironman ? 0x517cc1b7 : 0)) >>> 0 ||
      1;
    this.sand = new SandGrid(
      this.level.width,
      this.level.height,
      this.level.sandCells,
      this.level.id * 131 + 17
    );
    this.sand.settleCompletely(120);
    this.initialGrains = Math.max(1, this.sand.getTotalGrainsFast());

    if (!this.hasCustomStageMetrics) {
      this.roadCellNorm = Math.min(
        0.115,
        Math.max(0.074, 0.9 / Math.max(7, this.level.config.cols))
      );
      this.exitPads = { ...DEFAULT_EXIT_PADS };
    }

    this.parkedBuses = this.level.buses.map((b) => ({ ...b }));
    this.clearFxArrays();
    this.undoStack = [];
    this.drainedSinceWrap.clear();

    this.baseRoadSlots = this.level.config.maxDockSlots;
    if (this.ironman) {
      this.boosters = { lift: 0, extraSlot: 0, shuffle: 0 };
      this.maxRoadSlots = Math.max(3, this.baseRoadSlots - 1);
    } else {
      this.boosters = { lift: 2, extraSlot: 2, shuffle: 2 };
      this.maxRoadSlots = this.baseRoadSlots;
    }
    this.extraSlotsUsed = 0;
    this.liftMode = false;
    this.status = 'playing';
    this.moves = 0;
    this.elapsedSeconds = 0;
    this.blockedTaps = 0;
    this.roadFullTaps = 0;
    this.roadWraps = 0;
    this.assists = { ...EMPTY_ASSISTS };
    this.combo = 0;
    this.comboMax = 0;
    this.hasWonCommitted = false;
    this.idleSettleTimer = 0;
    this.simAccum = 0;
    this.simTickCount = 0;
    this.lotIntroTimer = this.reducedMotion ? 99 : 0;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.haptics.resetTick();
  }

  private clearFxArrays(): void {
    this.exitingVehicles = [];
    this.roadVehicles = [];
    this.exhaustPuffs = [];
    this.particles = [];
    this.hopperSplashes = [];
    this.celebrationParticles = [];
    this.blockedBumps = [];
    this.blockerNudges = [];
    this.revealPops = [];
    this.shuffleTweens = [];
    this.unblockPulses = [];
    this.vacatedBays = [];
    this.completionFlashes = [];
  }

  canAddExtraSlot(): boolean {
    return (
      !this.ironman &&
      !this.hasWonCommitted &&
      !this.isBoardCleared() &&
      this.boosters.extraSlot > 0 &&
      this.maxRoadSlots < this.baseRoadSlots + 2 &&
      this.status !== 'won'
    );
  }

  getLevelScore(): LevelScoreResult {
    return computeLevelScore(this.assists.extraSlots, this.assists, this.blockedTaps);
  }

  getRunMetrics(): RunMetrics {
    const score = computeRunScore(this.assists);
    const medal = computeMedalTier(this.assists, this.blockedTaps);
    return {
      blockedTaps: this.blockedTaps,
      roadFullTaps: this.roadFullTaps,
      roadWraps: this.roadWraps,
      assists: { ...this.assists },
      medal,
      score,
      durationMs: Math.round(this.elapsedSeconds * 1000),
      ironman: this.ironman,
      parWraps: this.getParWraps(),
      parTimeSec: this.getParTimeSec(),
      boardKey: this.level.boardKey,
      comboMax: this.comboMax,
    };
  }

  getSnapshot(): GameSnapshot {
    const sandSnap = this.sand.cloneState();
    return {
      sandCells: sandSnap.cells,
      sandShade: sandSnap.shade,
      parkedBuses: this.parkedBuses.map((b) => ({ ...b })),
      exitingVehicles: this.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
      roadVehicles: this.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
      boosters: { ...this.boosters },
      maxRoadSlots: this.maxRoadSlots,
      extraSlotsUsed: this.extraSlotsUsed,
      moves: this.moves,
      elapsedSeconds: this.elapsedSeconds,
      liftMode: this.liftMode,
      blockedTaps: this.blockedTaps,
      roadFullTaps: this.roadFullTaps,
      roadWraps: this.roadWraps,
      assists: { ...this.assists },
      medal: computeMedalTier(this.assists, this.blockedTaps),
      combo: this.combo,
      comboMax: this.comboMax,
      ironman: this.ironman,
      parWraps: this.getParWraps(),
      parTimeSec: this.getParTimeSec(),
      dailyDate: this.level.dailyDate,
      boardKey: this.level.boardKey,
      isBoardCleared: this.isBoardCleared(),
      hasWonCommitted: this.hasWonCommitted,
    };
  }

  markWonCommitted(): void {
    this.hasWonCommitted = true;
  }

  restartLevel(): void {
    this.loadLevel(this.level, { ironman: this.ironman });
  }

  getClearedPercent(): number {
    const rem = this.sand.getTotalGrainsFast();
    const pct = Math.round(((this.initialGrains - rem) / this.initialGrains) * 100);
    return Math.max(0, Math.min(100, pct));
  }

  getActiveRoadCount(): number {
    let active = this.exitingVehicles.length;
    for (const v of this.roadVehicles) {
      if (!v.completed) active++;
    }
    return active;
  }

  isBoardCleared(): boolean {
    return (
      this.status === 'won' ||
      (this.status === 'playing' &&
        this.sand.getTotalGrainsFast() === 0 &&
        this.exitingVehicles.length === 0)
    );
  }

  exportRunState(): SavedRunState | null {
    if (this.level.isCustom || this.status !== 'playing' || this.isBoardCleared()) return null;
    if (this.moves === 0 && this.getClearedPercent() === 0) return null;
    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      levelId: this.level.id,
      width: this.sand.width,
      height: this.sand.height,
      sandRle: encodeSandRle(this.sand.cells),
      parkedBuses: this.parkedBuses.map((b) => ({ ...b })),
      exitingVehicles: this.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
      roadVehicles: this.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
      boosters: { ...this.boosters },
      maxRoadSlots: this.maxRoadSlots,
      extraSlotsUsed: this.extraSlotsUsed,
      moves: this.moves,
      elapsedSeconds: this.elapsedSeconds,
      initialGrains: this.initialGrains,
      ironman: this.ironman,
      dailyDate: this.level.dailyDate,
      boardKey: this.level.boardKey,
      blockedTaps: this.blockedTaps,
      roadFullTaps: this.roadFullTaps,
      roadWraps: this.roadWraps,
      assists: { ...this.assists },
      combo: this.combo,
      comboMax: this.comboMax,
      runSeed: this.runSeed,
    };
  }

  restoreRunState(state: SavedRunState): boolean {
    if (
      !state ||
      typeof state !== 'object' ||
      !Number.isInteger(state.levelId) ||
      state.levelId !== this.level.id ||
      state.width !== this.sand.width ||
      state.height !== this.sand.height
    ) {
      return false;
    }

    const expectedLen = this.sand.width * this.sand.height;
    const cells = decodeSandRle(state.sandRle, expectedLen);
    if (!cells) return false;

    const { cols, rows } = this.level.config;
    if (
      !Array.isArray(state.parkedBuses) ||
      !Array.isArray(state.exitingVehicles) ||
      !Array.isArray(state.roadVehicles)
    ) {
      return false;
    }

    const parked: Bus[] = [];
    for (const b of state.parkedBuses) {
      if (!isValidBus(b, cols, rows)) return false;
      parked.push({ ...b });
    }

    const exiting: ExitingVehicle[] = [];
    for (const ex of state.exitingVehicles) {
      if (!ex || typeof ex !== 'object' || !isValidBus(ex.bus, cols, rows)) return false;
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
      exiting.push({ bus: { ...ex.bus }, mode, progress, duration, distanceCells, lastPuffProgress });
    }

    const road: RoadVehicle[] = [];
    for (const rv of state.roadVehicles) {
      if (!rv || typeof rv !== 'object' || !isValidBus(rv.bus, cols, rows)) return false;
      if (typeof rv.roadX !== 'number' || !Number.isFinite(rv.roadX)) return false;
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
      road.push({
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
      });
    }

    const ironman = Boolean(state.ironman);
    const minSlots = ironman ? Math.max(3, this.baseRoadSlots - 1) : this.baseRoadSlots;
    const maxAllowedSlots = ironman ? minSlots : this.baseRoadSlots + 2;
    const rawMaxSlots = sanitizeNonNegInt(state.maxRoadSlots, minSlots, maxAllowedSlots);
    const rawInitialGrains =
      typeof state.initialGrains === 'number' &&
      Number.isFinite(state.initialGrains) &&
      state.initialGrains > 0
        ? Math.max(1, Math.floor(state.initialGrains))
        : Math.max(1, expectedLen);
    const rawElapsed =
      typeof state.elapsedSeconds === 'number' && Number.isFinite(state.elapsedSeconds)
        ? Math.max(0, state.elapsedSeconds)
        : 0;

    this.ironman = ironman;
    this.sand.loadCells(cells, this.level.id * 131 + 17);
    this.clearFxArrays();
    this.parkedBuses = parked;
    this.exitingVehicles = exiting;
    this.roadVehicles = road;
    this.boosters = ironman
      ? { lift: 0, extraSlot: 0, shuffle: 0 }
      : {
          lift: sanitizeNonNegInt(state.boosters?.lift, 0, 99),
          extraSlot: sanitizeNonNegInt(state.boosters?.extraSlot, 0, 99),
          shuffle: sanitizeNonNegInt(state.boosters?.shuffle, 0, 99),
        };
    this.maxRoadSlots = Math.max(minSlots, Math.min(maxAllowedSlots, rawMaxSlots));
    this.extraSlotsUsed = ironman ? 0 : sanitizeNonNegInt(state.extraSlotsUsed, 0, 2);
    this.moves = sanitizeNonNegInt(state.moves, 0, 10_000);
    this.elapsedSeconds = rawElapsed;
    this.initialGrains = rawInitialGrains;
    this.blockedTaps = sanitizeNonNegInt(state.blockedTaps, 0, 100_000);
    this.roadFullTaps = sanitizeNonNegInt(state.roadFullTaps, 0, 100_000);
    this.roadWraps = sanitizeNonNegInt(state.roadWraps, 0, 100_000);
    this.assists = {
      extraSlots: Math.max(
        this.extraSlotsUsed,
        sanitizeNonNegInt(state.assists?.extraSlots, this.extraSlotsUsed, 999)
      ),
      lifts: sanitizeNonNegInt(state.assists?.lifts, 0, 999),
      shuffles: sanitizeNonNegInt(state.assists?.shuffles, 0, 999),
      undos: sanitizeNonNegInt(state.assists?.undos, 0, 999),
    };
    this.combo = sanitizeNonNegInt(state.combo, 0, 10_000);
    this.comboMax = Math.max(this.combo, sanitizeNonNegInt(state.comboMax, this.combo, 10_000));
    this.runSeed =
      typeof state.runSeed === 'number' && Number.isFinite(state.runSeed) && state.runSeed !== 0
        ? state.runSeed >>> 0
        : (Math.imul(this.level.id ^ 0x9e3779b9, 2654435761) ^ (ironman ? 0x517cc1b7 : 0)) >>> 0 ||
          1;
    this.hasWonCommitted = false;

    this.undoStack = [];
    this.drainedSinceWrap.clear();
    this.liftMode = false;
    this.lotIntroTimer = 99;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.simAccum = 0;
    this.simTickCount = 0;
    this.haptics.resetTick();
    return true;
  }

  private getRoadBounds(active: readonly RoadVehicle[]): {
    leftEdge: number;
    rightWrap: number;
    period: number;
  } {
    let maxHalf = this.roadCellNorm * 1.5;
    let convoyLen = 0;
    const bumper = this.getRoadBumperGap();
    for (const v of active) {
      const len = this.getVehicleRoadLength(v.bus);
      if (len * 0.5 > maxHalf) maxHalf = len * 0.5;
      convoyLen += len + bumper;
    }
    const leftEdge = -maxHalf - 0.08;
    const rightWrap = 1 + maxHalf + 0.08;
    const basePeriod = rightWrap - leftEdge;
    const period = Math.max(basePeriod, convoyLen + 0.16);
    return { leftEdge, rightWrap, period };
  }

  private computeSafeSpawnX(bus: Bus): number {
    const active = this.roadVehicles.filter((v) => !v.completed);
    let spawnX = -this.getVehicleRoadLength(bus) * 0.5 - 0.08;
    let safety = 0;
    while (safety < 16) {
      safety++;
      let adjusted = false;
      for (const other of active) {
        const minGap = this.getMinPairGap(bus, other.bus);
        if (Math.abs(other.roadX - spawnX) < minGap) {
          spawnX = Math.min(spawnX, other.roadX - minGap);
          adjusted = true;
        }
      }
      if (!adjusted) break;
    }
    return spawnX;
  }

  private pushUndoSnapshot(): void {
    if (this.ironman) return;
    this.undoStack.push({
      sandSnap: this.sand.exportCompactSnapshot(),
      parkedBuses: this.parkedBuses.map((b) => ({ ...b })),
      exitingVehicles: this.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } })),
      roadVehicles: this.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } })),
      boosters: { ...this.boosters },
      maxRoadSlots: this.maxRoadSlots,
      extraSlotsUsed: this.extraSlotsUsed,
      moves: this.moves,
      liftMode: false,
    });
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
  }

  private revealNewlyUnblockedBuses(emitPop = true): boolean {
    const { cols, rows } = this.level.config;
    let anyRevealed = false;
    for (const b of this.parkedBuses) {
      if (!b.hidden) continue;
      if (checkBusPath(b, this.parkedBuses, cols, rows).unblocked) {
        b.hidden = false;
        anyRevealed = true;
        if (emitPop) {
          this.revealPops = this.revealPops.filter((p) => p.busId !== b.id);
          this.revealPops.push({ busId: b.id, elapsed: 0, duration: 0.34 });
        }
      }
    }
    if (anyRevealed && emitPop) {
      this.haptics.queueEvent('reveal');
    }
    return anyRevealed;
  }

  tapBus(busId: string): DispatchResult {
    if (this.status !== 'playing' || this.isBoardCleared()) {
      return { ok: false, reason: 'not_playing' };
    }
    const idx = this.parkedBuses.findIndex((b) => b.id === busId);
    if (idx < 0) return { ok: false, reason: 'not_found' };

    if (this.getActiveRoadCount() >= this.maxRoadSlots) {
      this.roadFullTaps++;
      this.combo = 0;
      this.roadPillShakeTimer = 0.26;
      this.haptics.queueEvent('blocked');
      this.haptics.flushQueued();
      return { ok: false, reason: 'road_full' };
    }

    const { cols, rows } = this.level.config;
    const bus = this.parkedBuses[idx]!;
    const path = checkBusPath(bus, this.parkedBuses, cols, rows);

    if (!this.liftMode && !path.unblocked) {
      this.blockedTaps++;
      this.combo = 0;
      this.blockedBumps = this.blockedBumps.filter((b) => b.busId !== bus.id);
      this.blockedBumps.push({
        busId: bus.id,
        dir: bus.dir,
        elapsed: 0,
        duration: 0.24,
      });
      if (path.blockerId) {
        this.blockerNudges = this.blockerNudges.filter((n) => n.busId !== path.blockerId);
        this.blockerNudges.push({
          busId: path.blockerId,
          dir: bus.dir,
          delay: 0.045,
          elapsed: 0,
          duration: 0.2,
        });
      }
      this.haptics.queueEvent('blocked');
      this.haptics.flushQueued();
      return { ok: false, reason: 'blocked' };
    }

    this.pushUndoSnapshot();

    const usedLift = this.liftMode;
    if (usedLift) {
      this.boosters.lift = Math.max(0, this.boosters.lift - 1);
      this.assists.lifts++;
      this.liftMode = false;
      this.haptics.queueEvent('booster');
    } else {
      this.haptics.queueEvent('tap');
    }

    // Track flow combo: dispatching a vehicle whose color is currently reachable at the drain lip
    if (this.sand.hasReachableColor(bus.color)) {
      this.combo++;
      if (this.combo > this.comboMax) this.comboMax = this.combo;
    } else {
      this.combo = 0;
    }

    // Record previously-blocked IDs in one pass before removing the dispatched bus
    const wasBlocked = new Set<string>();
    for (const b of this.parkedBuses) {
      if (b.id !== bus.id && !checkBusPath(b, this.parkedBuses, cols, rows).unblocked) {
        wasBlocked.add(b.id);
      }
    }

    const dispatchedBus: Bus = { ...bus, hidden: false };
    this.parkedBuses.splice(idx, 1);

    this.vacatedBays.push({
      x: bus.x,
      y: bus.y,
      length: bus.length,
      dir: bus.dir,
      color: bus.color,
      elapsed: 0,
      duration: 0.22,
    });

    // Single pass after removal for both unblock rim pulses and Mystery '?' reveals
    let anyUnblocked = false;
    let anyRevealed = false;
    for (const b of this.parkedBuses) {
      if (!wasBlocked.has(b.id) && !b.hidden) continue;
      if (!checkBusPath(b, this.parkedBuses, cols, rows).unblocked) continue;
      if (b.hidden) {
        b.hidden = false;
        anyRevealed = true;
        this.revealPops = this.revealPops.filter((p) => p.busId !== b.id);
        this.revealPops.push({ busId: b.id, elapsed: 0, duration: 0.34 });
      } else {
        anyUnblocked = true;
        this.unblockPulses = this.unblockPulses.filter((p) => p.busId !== b.id);
        this.unblockPulses.push({ busId: b.id, elapsed: 0, duration: 0.28 });
      }
    }
    if (anyRevealed) this.haptics.queueEvent('reveal');
    else if (anyUnblocked) this.haptics.queueEvent('unblock');

    this.moves++;
    this.idleSettleTimer = 0;

    const metrics = computeExitPathMetrics(dispatchedBus, cols, rows, this.exitPads);
    const driveDuration = Math.max(
      0.2,
      Math.min(0.85, metrics.totalDistCells / EXIT_CRUISE_CELLS_PER_SEC)
    );

    const ex: ExitingVehicle = {
      bus: dispatchedBus,
      mode: usedLift ? 'lift' : 'drive',
      progress: 0,
      duration: usedLift ? 0.36 : driveDuration,
      distanceCells: metrics.totalDistCells,
      lastPuffProgress: 0,
    };
    this.exitingVehicles.push(ex);
    if (ex.mode === 'drive') {
      this.spawnLotExhaustPuff(ex, metrics);
    }

    if (this.getActiveRoadCount() >= this.maxRoadSlots) {
      this.haptics.queueEvent('lastSlot');
    }
    this.haptics.flushQueued();
    return { ok: true };
  }

  undo(): boolean {
    if (this.ironman || this.isBoardCleared() || this.hasWonCommitted || this.status === 'won') {
      return false;
    }
    const snap = this.undoStack.pop();
    if (!snap) return false;

    this.sand.restoreCompactSnapshot(snap.sandSnap);
    this.parkedBuses = snap.parkedBuses.map((b) => ({ ...b }));
    this.exitingVehicles = snap.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } }));
    this.roadVehicles = snap.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } }));
    this.boosters = { ...snap.boosters };
    this.maxRoadSlots = snap.maxRoadSlots;
    this.extraSlotsUsed = snap.extraSlotsUsed;
    this.moves = snap.moves;
    this.liftMode = false;
    // Anti-laundering: Undo never rewinds elapsedSeconds, assistsUsed, blockedTaps, roadFullTaps, or roadWraps.
    this.assists.undos++;
    this.combo = 0;

    this.exhaustPuffs = [];
    this.particles = [];
    this.hopperSplashes = [];
    this.celebrationParticles = [];
    this.blockedBumps = [];
    this.blockerNudges = [];
    this.revealPops = [];
    this.shuffleTweens = [];
    this.unblockPulses = [];
    this.vacatedBays = [];
    this.completionFlashes = [];
    this.drainedSinceWrap.clear();
    this.lotIntroTimer = 99;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.simAccum = 0;
    this.haptics.resetTick();
    this.haptics.queueEvent('tap');
    this.haptics.flushQueued();
    return true;
  }

  toggleLiftMode(): boolean {
    if (this.ironman || this.status !== 'playing' || this.isBoardCleared() || this.hasWonCommitted) {
      return false;
    }
    if (!this.liftMode && this.boosters.lift <= 0) return false;
    if (this.parkedBuses.length === 0) return false;
    this.liftMode = !this.liftMode;
    this.haptics.queueEvent('tap');
    this.haptics.flushQueued();
    return true;
  }

  useExtraSlot(): boolean {
    if (!this.canAddExtraSlot()) return false;

    this.pushUndoSnapshot();
    this.boosters.extraSlot--;
    this.assists.extraSlots++;
    this.maxRoadSlots++;
    this.extraSlotsUsed++;
    this.roadPillPopTimer = 0.26;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.queueEvent('booster');
    this.haptics.flushQueued();
    return true;
  }

  useShuffle(): boolean {
    if (
      this.ironman ||
      this.hasWonCommitted ||
      this.isBoardCleared() ||
      this.boosters.shuffle <= 0 ||
      this.parkedBuses.length <= 1 ||
      this.status === 'won'
    ) {
      return false;
    }

    this.pushUndoSnapshot();
    this.boosters.shuffle--;
    this.assists.shuffles++;
    this.combo = 0;

    const prevById = new Map(
      this.parkedBuses.map((b) => [b.id, { color: b.color, kind: b.kind }])
    );

    const sandCounts = this.sand.countByColor();
    const inFlightOrRoad: Record<number, number> = {};
    for (const ex of this.exitingVehicles) {
      inFlightOrRoad[ex.bus.color] = (inFlightOrRoad[ex.bus.color] ?? 0) + ex.bus.capacity;
    }
    for (const rv of this.roadVehicles) {
      if (!rv.completed) {
        const rem = Math.max(0, rv.bus.capacity - rv.filled);
        inFlightOrRoad[rv.bus.color] = (inFlightOrRoad[rv.bus.color] ?? 0) + rem;
      }
    }

    const neededByColor: Record<number, number> = {};
    for (const [cStr, cnt] of Object.entries(sandCounts)) {
      const c = Number(cStr);
      neededByColor[c] = Math.max(0, cnt - (inFlightOrRoad[c] ?? 0));
    }

    // Deterministic shuffle seed derived strictly from run state (replay-safe, no Date.now())
    const shuffleSeed =
      (this.runSeed ^
        Math.imul(this.moves + 1, 2654435761) ^
        Math.imul(this.assists.shuffles + 1, 1597334677)) >>>
      0;

    const exposed = this.sand.getReachableColors();
    this.parkedBuses = rebalanceAndShuffleParkedBuses(
      this.parkedBuses,
      neededByColor,
      this.level.config.cols,
      this.level.config.rows,
      exposed,
      shuffleSeed
    );

    this.shuffleTweens = this.reducedMotion
      ? []
      : this.parkedBuses.map((b) => {
          const prev = prevById.get(b.id);
          return {
            busId: b.id,
            fromColor: prev?.color ?? b.color,
            fromKind: prev?.kind ?? b.kind,
            delay: Math.min(0.18, (b.x + b.y) * 0.014),
            elapsed: 0,
            duration: 0.3,
          };
        });

    this.haptics.queueEvent('booster');
    this.revealNewlyUnblockedBuses(true);
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.flushQueued();
    return true;
  }

  private spawnLotExhaustPuff(
    ex: ExitingVehicle,
    metrics?: ReturnType<typeof computeExitPathMetrics>
  ): void {
    if (this.reducedMotion) return;
    const { cols, rows } = this.level.config;
    const tail = sampleExitTailpipe(
      ex.bus,
      ex.progress,
      cols,
      rows,
      this.exitPads,
      this.gutterCells,
      metrics
    );
    const jx = (((this.simTickCount * 37 + this.exhaustPuffs.length * 13) % 100) / 100 - 0.5) * 0.28;
    const jy = (((this.simTickCount * 53 + this.exhaustPuffs.length * 29) % 100) / 100 - 0.5) * 0.28;

    this.exhaustPuffs.push({
      space: 'lot',
      x: tail.gx,
      y: tail.gy,
      vx: tail.rearX * 0.85 + jx,
      vy: tail.rearY * 0.85 + jy,
      age: 0,
      maxAge: 0.36,
      size: 4.5 + (this.exhaustPuffs.length % 3) * 1.4,
    });
  }

  private spawnVehiclePopBurst(roadX: number, color: number): void {
    if (this.reducedMotion) return;
    const nx = Math.max(0.06, Math.min(0.94, 0.08 + roadX * 0.84));
    const ny = 0.43;
    for (let i = 0; i < 9; i++) {
      const ang = -Math.PI * (0.15 + (i / 8) * 0.7);
      const spd = 0.14 + (i % 3) * 0.055;
      this.celebrationParticles.push({
        nx,
        ny,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        age: 0,
        maxAge: 0.56,
        color,
        size: 4 + (i % 2),
        rot: i * 0.5,
        vrot: (i % 2 === 0 ? 1 : -1) * 5,
      });
    }
  }

  private spawnWinConfetti(): void {
    if (this.reducedMotion) return;
    const paletteIds = Array.from(new Set(this.level.buses.map((b) => b.color)));
    const colors = paletteIds.length > 0 ? paletteIds : [1, 2, 3, 4, 6, 7];
    for (let i = 0; i < 42; i++) {
      const nx = 0.1 + ((i * 29) % 80) / 100;
      const ny = 0.36;
      const spread = ((i % 9) - 4) * 0.075;
      this.celebrationParticles.push({
        nx,
        ny,
        vx: spread,
        vy: -0.28 - (i % 5) * 0.065,
        age: 0,
        maxAge: 1.0,
        color: colors[i % colors.length] ?? 1,
        size: 4 + (i % 3),
        rot: i * 0.4,
        vrot: (i % 2 === 0 ? 1 : -1) * 7,
      });
    }
  }

  private markVehicleCompleted(v: RoadVehicle): void {
    if (v.completed) return;
    v.completed = true;
    v.pourStrength = 0;
    v.completePopTimer = 0.3;
    v.turboPuffTimer = 0;
    this.drainedSinceWrap.delete(v.id);
    this.completionFlashes.push({
      roadX: v.roadX,
      laneProgress: v.laneProgress,
      color: v.bus.color,
      elapsed: 0,
      duration: 0.28,
    });
    this.spawnVehiclePopBurst(v.roadX, v.bus.color);
    this.haptics.queueEvent('busFull');
  }

  /**
   * Advances the entire simulation on a strict fixed 120Hz step so 60Hz, 120Hz,
   * and 144Hz displays execute the exact same sequence of ticks (0% drift).
   */
  update(dtRaw: number, nowMs?: number): void {
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    if (dt === 0) return;

    const clockMs =
      typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : getMonotonicNowMs();

    this.simAccum = Math.min(MAX_SIM_STEPS * SIM_DT, this.simAccum + dt);
    let steps = 0;
    while (this.simAccum + 1e-6 >= SIM_DT && steps < MAX_SIM_STEPS) {
      this.simAccum = Math.max(0, this.simAccum - SIM_DT);
      this.stepFixed(SIM_DT, clockMs);
      steps++;
    }
    this.haptics.flushQueued();
  }

  private stepFixed(dt: number, nowMs: number): void {
    this.simTickCount++;
    if (this.status === 'playing' && !this.isBoardCleared()) {
      this.elapsedSeconds += dt;
    }

    this.updateFxTimers(dt);
    this.updateExitingVehicles(dt);
    this.updateRoadVehicles(dt);
    const anyPopped = this.stepSandDrainAndPhysics(dt, nowMs);
    this.updateParticles(dt);
    this.checkWinAndGridlock(dt, anyPopped);
  }

  private updateFxTimers(dt: number): void {
    this.lotIntroTimer = Math.min(99, this.lotIntroTimer + dt);
    this.roadPillShakeTimer = Math.max(0, this.roadPillShakeTimer - dt);
    this.roadPillPopTimer = Math.max(0, this.roadPillPopTimer - dt);
    this.winFlashTimer = Math.max(0, this.winFlashTimer - dt);

    for (let i = this.blockedBumps.length - 1; i >= 0; i--) {
      const bump = this.blockedBumps[i]!;
      bump.elapsed += dt;
      if (bump.elapsed >= bump.duration) swapPop(this.blockedBumps, i);
    }
    for (let i = this.blockerNudges.length - 1; i >= 0; i--) {
      const n = this.blockerNudges[i]!;
      n.elapsed += dt;
      if (n.elapsed >= n.delay + n.duration) swapPop(this.blockerNudges, i);
    }
    for (let i = this.revealPops.length - 1; i >= 0; i--) {
      const p = this.revealPops[i]!;
      p.elapsed += dt;
      if (p.elapsed >= p.duration) swapPop(this.revealPops, i);
    }
    for (let i = this.shuffleTweens.length - 1; i >= 0; i--) {
      const st = this.shuffleTweens[i]!;
      st.elapsed += dt;
      if (st.elapsed >= st.delay + st.duration) swapPop(this.shuffleTweens, i);
    }
    for (let i = this.unblockPulses.length - 1; i >= 0; i--) {
      const up = this.unblockPulses[i]!;
      up.elapsed += dt;
      if (up.elapsed >= up.duration) swapPop(this.unblockPulses, i);
    }
    for (let i = this.vacatedBays.length - 1; i >= 0; i--) {
      const vb = this.vacatedBays[i]!;
      vb.elapsed += dt;
      if (vb.elapsed >= vb.duration) swapPop(this.vacatedBays, i);
    }
    for (let i = this.completionFlashes.length - 1; i >= 0; i--) {
      const cf = this.completionFlashes[i]!;
      cf.elapsed += dt;
      if (cf.elapsed >= cf.duration) swapPop(this.completionFlashes, i);
    }
  }

  private updateExitingVehicles(dt: number): void {
    for (let i = this.exitingVehicles.length - 1; i >= 0; i--) {
      const ex = this.exitingVehicles[i]!;
      ex.progress += dt / ex.duration;
      if (ex.mode === 'drive' && ex.progress < 0.88 && ex.progress - ex.lastPuffProgress >= 0.13) {
        ex.lastPuffProgress = ex.progress;
        this.spawnLotExhaustPuff(ex);
      }
      if (ex.progress >= 1) {
        const overflowSec = Math.max(0, (ex.progress - 1) * ex.duration);
        this.exitingVehicles.splice(i, 1);
        this.roadVehicles.push({
          id: ex.bus.id,
          bus: ex.bus,
          roadX: this.computeSafeSpawnX(ex.bus) + ROAD_BASE_SPEED * overflowSec,
          speed: ROAD_BASE_SPEED,
          filled: 0,
          displayFilled: 0,
          completed: false,
          laneProgress: 0,
          vacuumTimer: 0,
          pourStrength: 0,
          pourOffsetX: 0,
          completePopTimer: 0,
          turboPuffTimer: 0,
        });
      }
    }
  }

  private updateRoadVehicles(dt: number): void {
    const activeRoad = this.roadVehicles
      .filter((v) => !v.completed)
      .sort((a, b) => b.roadX - a.roadX);

    const { rightWrap, period } = this.getRoadBounds(activeRoad);
    const fillLerp = 1 - Math.exp(-16 * dt);
    const speedLerp = 1 - Math.exp(-11 * dt);
    const doneFillLerp = 1 - Math.exp(-22 * dt);

    for (const v of activeRoad) {
      let step = v.speed * dt;
      for (const other of activeRoad) {
        if (other.id === v.id) continue;
        if (other.roadX <= v.roadX) continue;
        const requiredGap = this.getMinPairGap(v.bus, other.bus);
        const linearDist = other.roadX - v.roadX;
        if (linearDist < requiredGap + step) {
          step = Math.max(0, linearDist - requiredGap);
        }
      }
      v.roadX += step;
      v.displayFilled += (v.filled - v.displayFilled) * fillLerp;
      v.vacuumTimer = Math.max(0, v.vacuumTimer - dt);
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);

      if (v.roadX > rightWrap) {
        this.roadWraps++;
        if (!this.drainedSinceWrap.has(v.id)) {
          this.combo = 0;
        }
        this.drainedSinceWrap.delete(v.id);

        let wrappedX = v.roadX - period;
        let safety = 0;
        while (safety < 16) {
          safety++;
          let adjusted = false;
          for (const other of activeRoad) {
            if (other.id === v.id) continue;
            const minGap = this.getMinPairGap(v.bus, other.bus);
            if (Math.abs(other.roadX - wrappedX) < minGap) {
              wrappedX = Math.min(wrappedX, other.roadX - minGap);
              adjusted = true;
            }
          }
          if (!adjusted) break;
        }
        v.roadX = wrappedX;
      }
    }

    for (let i = this.roadVehicles.length - 1; i >= 0; i--) {
      const v = this.roadVehicles[i]!;
      if (!v.completed) continue;
      v.speed += (ROAD_EXIT_SPEED - v.speed) * speedLerp;
      v.laneProgress = Math.min(1, v.laneProgress + dt / 0.24);
      v.displayFilled += (v.bus.capacity - v.displayFilled) * doneFillLerp;
      v.roadX += v.speed * dt;
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);
      v.turboPuffTimer += dt;
      if (!this.reducedMotion && v.turboPuffTimer >= 0.075) {
        v.turboPuffTimer = 0;
        const p = v.laneProgress;
        const smoothLane = p * p * (3 - 2 * p);
        const rearX = v.roadX - this.getVehicleRoadLength(v.bus) * 0.52;
        const jy = (((this.simTickCount * 19 + i * 7) % 100) / 100 - 0.5) * 0.12;
        const jvy = (((this.simTickCount * 29 + i * 11) % 100) / 100 - 0.5) * 0.35;
        this.exhaustPuffs.push({
          space: 'road',
          x: rearX,
          y: smoothLane + jy,
          vx: -0.26,
          vy: jvy,
          age: 0,
          maxAge: 0.25,
          size: 3.8,
        });
      }
      const despawnX = 1 + this.getVehicleRoadLength(v.bus) * 0.5 + 0.14;
      if (v.roadX > despawnX) {
        this.drainedSinceWrap.delete(v.id);
        swapPop(this.roadVehicles, i);
      }
    }
  }

  private ensurePopBuffers(minCap: number): void {
    if (this.popOutX.length < minCap) {
      const cap = Math.max(minCap, 256);
      this.popOutX = new Int16Array(cap);
      this.popOutY = new Int16Array(cap);
      this.popOutShade = new Int8Array(cap);
    }
  }

  private stepSandDrainAndPhysics(dt: number, nowMs: number): boolean {
    const resScale = Math.max(1, (this.sand.width * this.sand.height) / (160 * 124));
    const maxPopPerSubTick = Math.max(1, Math.round(17 * resScale)); // 68/subtick @ 120Hz == 136/frame @ 60Hz
    this.ensurePopBuffers(maxPopPerSubTick);

    const outX = this.popOutX;
    const outY = this.popOutY;
    const outShade = this.popOutShade;
    const offsetLerp = 1 - Math.exp(-26 * dt);
    const emitFxTick = (this.simTickCount & 1) === 0; // fixed 60Hz particle/splash cadence at all display Hz
    let anyPopped = false;

    for (const v of this.roadVehicles) {
      if (v.completed) {
        v.pourStrength = Math.max(0, v.pourStrength - dt * 14);
        continue;
      }

      const remainingNeed = v.bus.capacity - v.filled;
      if (remainingNeed <= 0) {
        this.markVehicleCompleted(v);
        continue;
      }

      const halfLen = this.getVehicleRoadLength(v.bus) * 0.5;
      const hopperRoadX = v.roadX - halfLen * getHopperBackFraction(v.bus.kind);
      const hopperHalfNorm = computeHopperHalfNorm(v.bus.kind, halfLen);
      let poppedCount = 0;

      const hopperMargin = hopperHalfNorm;
      const canPull = hopperRoadX >= hopperMargin && hopperRoadX <= 1 - hopperMargin;
      if (canPull) {
        const sandNormX = Math.max(0, Math.min(1, hopperRoadX));
        poppedCount = this.sand.popReachableGrainsNearXInto(
          v.bus.color,
          Math.min(maxPopPerSubTick, remainingNeed),
          sandNormX,
          hopperHalfNorm,
          outX,
          outY,
          outShade
        );
      }

      if (poppedCount > 0) {
        anyPopped = true;
        v.filled += poppedCount;
        this.drainedSinceWrap.add(v.id);
        v.vacuumTimer = 0.14;
        v.pourStrength = Math.min(1, v.pourStrength + dt * 24);

        const sandNormX = Math.max(0, Math.min(1, hopperRoadX));
        let sumX = 0;
        for (let i = 0; i < poppedCount; i++) sumX += outX[i]!;
        const meanNormX = sumX / poppedCount / Math.max(1, this.sand.width - 1);
        const maxOffset = Math.min(0.032, hopperHalfNorm * 0.72);
        const clampedOffset = Math.max(-maxOffset, Math.min(maxOffset, meanNormX - sandNormX));
        v.pourOffsetX += (clampedOffset - v.pourOffsetX) * offsetLerp;

        if (emitFxTick) {
          this.spawnDrainParticles(v, sandNormX, clampedOffset, maxOffset, poppedCount);
          this.spawnHopperSplashes(v, poppedCount);
        }

        const fillRatio = v.filled / Math.max(1, v.bus.capacity);
        this.haptics.sandTick(nowMs, fillRatio);
      } else {
        v.pourStrength = Math.max(0, v.pourStrength - dt * 11);
      }
    }

    // Drain-before-physics same-tick refill keeps the bottom lip flush (extra substep on active drain)
    if (anyPopped || this.sand.lastMovedCount > 0 || (this.simTickCount & 3) === 0) {
      const substeps = this.sand.height >= 200 ? (anyPopped ? 3 : 2) : anyPopped ? 2 : 1;
      this.sand.stepPhysics(substeps, this.sand.initVisuals);
    }

    for (const v of this.roadVehicles) {
      if (v.completed) continue;
      const remColorInGrid = this.sand.getColorCount(v.bus.color);
      if (v.filled >= v.bus.capacity || (remColorInGrid === 0 && !anyPopped)) {
        this.markVehicleCompleted(v);
      }
    }

    return anyPopped;
  }

  private spawnDrainParticles(
    v: RoadVehicle,
    sandNormX: number,
    clampedOffset: number,
    maxOffset: number,
    poppedCount: number
  ): void {
    if (this.particles.length >= 140) return;
    const outX = this.popOutX;
    const outShade = this.popOutShade;
    const maxSpawns = this.reducedMotion ? 4 : 11;
    const stride = Math.max(1, Math.ceil(poppedCount / maxSpawns));
    const streamAnchorX = Math.max(0.01, Math.min(0.99, sandNormX + clampedOffset));
    const particleMaxOffset = Math.min(0.022, maxOffset);
    const invW = 1 / Math.max(1, this.sand.width - 1);

    for (let p = 0; p < poppedCount && this.particles.length < 140; p += stride) {
      const rawGx = outX[p]! * invW;
      const funnelX = Math.max(
        0.01,
        Math.min(
          0.99,
          Math.max(
            sandNormX - particleMaxOffset,
            Math.min(
              sandNormX + particleMaxOffset,
              Math.max(streamAnchorX - 0.008, Math.min(streamAnchorX + 0.008, rawGx))
            )
          )
        )
      );
      const grainShade = outShade[p]!;
      this.particles.push({
        sx: funnelX,
        sy: 0.972 + (p % 3) * 0.01,
        targetVehicleId: v.id,
        fallbackTx: sandNormX,
        t: 0,
        duration: 0.065 + (p % 4) * 0.01,
        color: v.bus.color,
        size: 1.35 + (p % 3) * 0.35,
        arcOffset: ((p % 5) - 2) * 0.36,
        shadeDelta: grainShade !== 0 ? grainShade : ((p % 3) - 1) * 16,
      });
    }
  }

  private spawnHopperSplashes(v: RoadVehicle, poppedCount: number): void {
    if (this.reducedMotion || this.hopperSplashes.length >= 88) return;
    const outShade = this.popOutShade;
    const splashCount = Math.min(4, Math.ceil(poppedCount / 18));
    for (let s = 0; s < splashCount && this.hopperSplashes.length < 88; s++) {
      const salt = Math.imul(this.simTickCount + s * 17, 2654435761) >>> 0;
      const ang = (s / splashCount) * Math.PI * 2 + (salt % 628) * 0.01;
      const spd = 4.5 + (s % 4) * 2.4;
      const jitterX = (((salt >>> 8) % 100) / 100 - 0.5) * 2.6;
      const jitterY = (((salt >>> 16) % 100) / 100 - 0.5) * 1.5;
      const grainShade = outShade[(s * 7) % poppedCount]!;
      this.hopperSplashes.push({
        vehicleId: v.id,
        localX: jitterX,
        localY: jitterY,
        vx: Math.cos(ang) * spd * 0.78,
        vy: Math.sin(ang) * spd * 0.36 - 3.8,
        age: 0,
        maxAge: 0.13 + (s % 3) * 0.035,
        color: v.bus.color,
        size: 1.15 + (s % 3) * 0.28,
        shadeDelta: grainShade !== 0 ? grainShade : s % 2 === 0 ? 24 : -18,
      });
    }
  }

  private updateParticles(dt: number): void {
    for (let i = this.celebrationParticles.length - 1; i >= 0; i--) {
      const cp = this.celebrationParticles[i]!;
      cp.age += dt;
      cp.nx += cp.vx * dt;
      cp.ny += cp.vy * dt;
      cp.vy += 0.65 * dt;
      cp.rot += cp.vrot * dt;
      if (cp.age >= cp.maxAge) swapPop(this.celebrationParticles, i);
    }

    for (let i = this.exhaustPuffs.length - 1; i >= 0; i--) {
      const puff = this.exhaustPuffs[i]!;
      puff.age += dt;
      puff.x += puff.vx * dt;
      puff.y += puff.vy * dt;
      if (puff.age >= puff.maxAge) swapPop(this.exhaustPuffs, i);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i]!;
      pt.t += dt / pt.duration;
      if (pt.t >= 1) swapPop(this.particles, i);
    }

    for (let i = this.hopperSplashes.length - 1; i >= 0; i--) {
      const sp = this.hopperSplashes[i]!;
      sp.age += dt;
      sp.localX += sp.vx * dt;
      sp.localY += sp.vy * dt;
      sp.vy += 52 * dt;
      if (sp.age >= sp.maxAge) swapPop(this.hopperSplashes, i);
    }
  }

  private checkWinAndGridlock(dt: number, anyPopped: boolean): void {
    if (this.status !== 'playing') return;
    const totalLeft = this.sand.getTotalGrainsFast();

    if (totalLeft === 0 && this.exitingVehicles.length === 0) {
      this.hasWonCommitted = true;
      for (const v of this.roadVehicles) {
        if (!v.completed) this.markVehicleCompleted(v);
      }
      if (this.roadVehicles.length === 0) {
        this.status = 'won';
        this.winFlashTimer = 0.55;
        this.spawnWinConfetti();
        const medal = computeMedalTier(this.assists, this.blockedTaps);
        this.haptics.queueEvent(medal === 'gold' ? 'perfectWin' : 'win');
        return;
      }
      return;
    }

    if (totalLeft <= 0) return;

    const anyCompletedExiting = this.roadVehicles.some((v) => v.completed);
    const roadIsFull = this.getActiveRoadCount() >= this.maxRoadSlots;
    const noParkedLeft = this.parkedBuses.length === 0;

    let anyRoadMatches = false;
    for (const v of this.roadVehicles) {
      if (!v.completed && this.sand.hasReachableColor(v.bus.color)) {
        anyRoadMatches = true;
        break;
      }
    }

    let allParkedBlocked = false;
    if (!noParkedLeft && !roadIsFull && !anyRoadMatches && !anyPopped && this.exitingVehicles.length === 0) {
      const { cols, rows } = this.level.config;
      allParkedBlocked = this.parkedBuses.every(
        (b) => !checkBusPath(b, this.parkedBuses, cols, rows).unblocked
      );
    }

    if (
      this.exitingVehicles.length === 0 &&
      !anyCompletedExiting &&
      !anyPopped &&
      this.particles.length === 0 &&
      this.sand.lastMovedCount === 0 &&
      !anyRoadMatches &&
      (roadIsFull || noParkedLeft || allParkedBlocked)
    ) {
      this.idleSettleTimer += dt;
      if (this.idleSettleTimer >= 0.55) {
        this.status = 'gridlocked';
        this.haptics.queueEvent('gridlock');
      }
    } else {
      this.idleSettleTimer = 0;
    }
  }
}
