import {
  computeExitPathMetrics,
  DEFAULT_EXIT_PADS,
  type ExitPads,
  sampleExitTailpipe,
} from './exitKinematics';
import { HapticsEngine } from './haptics';
import { checkBusPath, rebalanceAndShuffleParkedBuses } from './parkingLot';
import { SandGrid } from './sandGrid';
import { decodeSandRle, encodeSandRle } from '../ui/storage';
import type {
  BlockedBump,
  BlockerNudge,
  BoosterCounts,
  Bus,
  CelebrationParticle,
  CompletionFlash,
  ExhaustPuff,
  ExitingVehicle,
  GameSnapshot,
  GameStatus,
  GrainParticle,
  HopperSplash,
  LevelDef,
  LevelScoreResult,
  RevealPop,
  RoadVehicle,
  SavedRunState,
  ShuffleTween,
  UnblockPulse,
  VacatedBay,
  VehicleKind,
} from './types';

export function computeLevelScore(extraSlotsUsed: number): LevelScoreResult {
  const used = Math.max(0, Math.floor(extraSlotsUsed));
  return {
    score: Math.max(25, 100 - used * 25),
    perfect: used === 0,
    extraSlotsUsed: used,
  };
}

export function getHopperBackFraction(kind: VehicleKind): number {
  if (kind === 'pickup') return 0.24;
  if (kind === 'car') return 0.11;
  return 0.06;
}

function pHash(id: string, salt: number): number {
  let h = salt * 2654435761;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export type DispatchResult =
  | { ok: true }
  | { ok: false; reason: 'not_playing' | 'not_found' | 'road_full' | 'blocked' };

const ROAD_BASE_SPEED = 0.25; // road widths per second (~4s calm sweep)
const ROAD_EXIT_SPEED = 0.82;
const EXIT_CRUISE_CELLS_PER_SEC = 18.0;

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
  undoStack: GameSnapshot[] = [];

  boosters: BoosterCounts = { lift: 2, extraSlot: 2, shuffle: 2 };
  baseRoadSlots = 5;
  maxRoadSlots = 5;
  extraSlotsUsed = 0;
  liftMode = false;
  reducedMotion = false;
  status: GameStatus = 'playing';
  moves = 0;
  elapsedSeconds = 0;
  initialGrains = 0;

  /** Ratio of one parking-lot cellSize to sandInner.w, driving exact 1:1 road spacing. */
  roadCellNorm = 0.095;
  exitPads: ExitPads = { ...DEFAULT_EXIT_PADS };

  private idleSettleTimer = 0;
  private hasCustomStageMetrics = false;
  readonly haptics: HapticsEngine;

  constructor(level: LevelDef, haptics = new HapticsEngine(true)) {
    this.haptics = haptics;
    this.loadLevel(level);
  }

  /**
   * Syncs live viewport-derived metrics from computeStageLayout so road bumper clearance
   * and off-screen exit distances match the actual rendered canvas 1:1.
   */
  setStageMetrics(roadCellNorm: number, exitPads: ExitPads): void {
    this.roadCellNorm = Math.max(0.032, Math.min(0.18, roadCellNorm));
    this.exitPads = { ...exitPads };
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

  loadLevel(level: LevelDef): void {
    this.level = {
      ...level,
      sandCells: new Uint8Array(level.sandCells),
      buses: level.buses.map((b) => ({ ...b })),
      config: { ...level.config },
    };
    this.sand = new SandGrid(
      this.level.width,
      this.level.height,
      this.level.sandCells,
      this.level.id * 131 + 17
    );
    this.sand.settleCompletely(120);
    this.initialGrains = Math.max(1, this.sand.totalGrains());

    if (!this.hasCustomStageMetrics) {
      this.roadCellNorm = Math.min(
        0.115,
        Math.max(0.074, 0.90 / Math.max(7, this.level.config.cols))
      );
      this.exitPads = { ...DEFAULT_EXIT_PADS };
    }

    this.parkedBuses = this.level.buses.map((b) => ({ ...b }));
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
    this.lotIntroTimer = this.reducedMotion ? 99 : 0;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.undoStack = [];

    this.boosters = { lift: 2, extraSlot: 2, shuffle: 2 };
    this.baseRoadSlots = this.level.config.maxDockSlots;
    this.maxRoadSlots = this.baseRoadSlots;
    this.extraSlotsUsed = 0;
    this.liftMode = false;
    this.status = 'playing';
    this.moves = 0;
    this.elapsedSeconds = 0;
    this.idleSettleTimer = 0;
  }

  canAddExtraSlot(): boolean {
    return (
      this.boosters.extraSlot > 0 &&
      this.maxRoadSlots < this.baseRoadSlots + 2 &&
      this.status !== 'won'
    );
  }

  getLevelScore(): LevelScoreResult {
    return computeLevelScore(this.extraSlotsUsed);
  }

  restartLevel(): void {
    this.loadLevel(this.level);
  }

  getClearedPercent(): number {
    const rem = this.sand.totalGrains();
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
        this.sand.totalGrains() === 0 &&
        this.exitingVehicles.length === 0)
    );
  }

  exportRunState(): SavedRunState | null {
    if (this.level.isCustom || this.status !== 'playing') return null;
    if (this.moves === 0 && this.getClearedPercent() === 0) return null;
    return {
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
    };
  }

  restoreRunState(state: SavedRunState): boolean {
    if (
      state.levelId !== this.level.id ||
      state.width !== this.sand.width ||
      state.height !== this.sand.height
    ) {
      return false;
    }
    const cells = decodeSandRle(state.sandRle, this.sand.width * this.sand.height);
    if (!cells) return false;

    this.sand.loadCells(cells, this.level.id * 131 + 17);
    this.parkedBuses = state.parkedBuses.map((b) => ({ ...b }));
    this.exitingVehicles = state.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } }));
    this.roadVehicles = state.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } }));
    this.boosters = { ...state.boosters };
    this.maxRoadSlots = Math.max(this.baseRoadSlots, Math.floor(state.maxRoadSlots));
    this.extraSlotsUsed = Math.max(0, Math.floor(state.extraSlotsUsed));
    this.moves = Math.max(0, Math.floor(state.moves));
    this.elapsedSeconds = Math.max(0, state.elapsedSeconds);
    this.initialGrains = Math.max(1, state.initialGrains);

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
    this.undoStack = [];
    this.liftMode = false;
    this.lotIntroTimer = 99;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.status = 'playing';
    this.idleSettleTimer = 0;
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
    const sandSnap = this.sand.cloneState();
    this.undoStack.push({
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
      liftMode: false,
    });
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
  }

  private revealNewlyUnblockedBuses(emitPop = true): void {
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
      this.haptics.tapDispatch();
    }
  }

  tapBus(busId: string): DispatchResult {
    if (this.status !== 'playing') return { ok: false, reason: 'not_playing' };
    const idx = this.parkedBuses.findIndex((b) => b.id === busId);
    if (idx < 0) return { ok: false, reason: 'not_found' };

    if (this.getActiveRoadCount() >= this.maxRoadSlots) {
      this.roadPillShakeTimer = 0.26;
      this.haptics.blockedBump();
      return { ok: false, reason: 'road_full' };
    }

    const bus = this.parkedBuses[idx]!;
    const path = checkBusPath(
      bus,
      this.parkedBuses,
      this.level.config.cols,
      this.level.config.rows
    );

    if (!this.liftMode && !path.unblocked) {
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
          duration: 0.20,
        });
      }
      this.haptics.blockedBump();
      return { ok: false, reason: 'blocked' };
    }

    this.pushUndoSnapshot();

    const usedLift = this.liftMode;
    if (usedLift) {
      this.boosters.lift = Math.max(0, this.boosters.lift - 1);
      this.liftMode = false;
      this.haptics.boosterUse();
    } else {
      this.haptics.tapDispatch();
    }

    const { cols, rows } = this.level.config;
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

    for (const b of this.parkedBuses) {
      if (wasBlocked.has(b.id) && !b.hidden && checkBusPath(b, this.parkedBuses, cols, rows).unblocked) {
        this.unblockPulses = this.unblockPulses.filter((p) => p.busId !== b.id);
        this.unblockPulses.push({ busId: b.id, elapsed: 0, duration: 0.28 });
      }
    }

    this.revealNewlyUnblockedBuses(true);
    this.moves++;
    this.idleSettleTimer = 0;

    const metrics = computeExitPathMetrics(dispatchedBus, cols, rows, this.exitPads);
    const driveDuration = Math.max(
      0.20,
      Math.min(0.62, metrics.totalDistCells / EXIT_CRUISE_CELLS_PER_SEC)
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
      this.spawnLotExhaustPuff(ex);
    }

    return { ok: true };
  }

  undo(): boolean {
    const snap = this.undoStack.pop();
    if (!snap) return false;

    this.sand.restoreState(snap.sandCells, snap.sandShade);
    this.parkedBuses = snap.parkedBuses.map((b) => ({ ...b }));
    this.exitingVehicles = snap.exitingVehicles.map((e) => ({ ...e, bus: { ...e.bus } }));
    this.roadVehicles = snap.roadVehicles.map((v) => ({ ...v, bus: { ...v.bus } }));
    this.boosters = { ...snap.boosters };
    this.maxRoadSlots = snap.maxRoadSlots;
    this.extraSlotsUsed = snap.extraSlotsUsed;
    this.moves = snap.moves;
    this.elapsedSeconds = snap.elapsedSeconds;
    this.liftMode = false;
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
    this.lotIntroTimer = 99;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.tapDispatch();
    return true;
  }

  toggleLiftMode(): boolean {
    if (this.status !== 'playing') return false;
    if (!this.liftMode && this.boosters.lift <= 0) return false;
    if (this.parkedBuses.length === 0) return false;
    this.liftMode = !this.liftMode;
    this.haptics.tapDispatch();
    return true;
  }

  useExtraSlot(): boolean {
    if (!this.canAddExtraSlot()) return false;

    this.pushUndoSnapshot();
    this.boosters.extraSlot--;
    this.maxRoadSlots++;
    this.extraSlotsUsed++;
    this.roadPillPopTimer = 0.26;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.boosterUse();
    return true;
  }

  useShuffle(): boolean {
    if (this.boosters.shuffle <= 0) return false;
    if (this.parkedBuses.length <= 1) return false;
    if (this.status === 'won') return false;

    this.pushUndoSnapshot();
    this.boosters.shuffle--;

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

    const exposed = this.sand.getReachableColors();
    this.parkedBuses = rebalanceAndShuffleParkedBuses(
      this.parkedBuses,
      neededByColor,
      this.level.config.cols,
      this.level.config.rows,
      exposed,
      Date.now() + this.moves * 37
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
            duration: 0.30,
          };
        });

    this.revealNewlyUnblockedBuses(true);
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.boosterUse();
    return true;
  }

  private spawnLotExhaustPuff(ex: ExitingVehicle): void {
    if (this.reducedMotion) return;
    const { cols, rows } = this.level.config;
    const tail = sampleExitTailpipe(ex.bus, ex.progress, cols, rows, this.exitPads);

    this.exhaustPuffs.push({
      space: 'lot',
      x: tail.gx,
      y: tail.gy,
      vx: tail.rearX * 0.85 + (Math.random() - 0.5) * 0.28,
      vy: tail.rearY * 0.85 + (Math.random() - 0.5) * 0.28,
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
      const nx = 0.10 + ((i * 29) % 80) / 100;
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
    v.completePopTimer = 0.30;
    v.turboPuffTimer = 0;
    this.completionFlashes.push({
      roadX: v.roadX,
      laneProgress: v.laneProgress,
      color: v.bus.color,
      elapsed: 0,
      duration: 0.28,
    });
    this.spawnVehiclePopBurst(v.roadX, v.bus.color);
    this.haptics.busFull();
  }

  /**
   * Advances sand physics, drive-off exits, length-aware looping road sweeps, animations, and win/gridlock state.
   */
  update(dtRaw: number, nowMs = Date.now()): void {
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    if (dt === 0) return;

    if (this.status === 'playing') {
      this.elapsedSeconds += dt;
    }
    this.lotIntroTimer = Math.min(99, this.lotIntroTimer + dt);
    this.roadPillShakeTimer = Math.max(0, this.roadPillShakeTimer - dt);
    this.roadPillPopTimer = Math.max(0, this.roadPillPopTimer - dt);
    this.winFlashTimer = Math.max(0, this.winFlashTimer - dt);

    // Advance blocked bumps, delayed blocker nudges, reveal pops, and shuffle wave tweens
    for (let i = this.blockedBumps.length - 1; i >= 0; i--) {
      const bump = this.blockedBumps[i]!;
      bump.elapsed += dt;
      if (bump.elapsed >= bump.duration) this.blockedBumps.splice(i, 1);
    }
    for (let i = this.blockerNudges.length - 1; i >= 0; i--) {
      const n = this.blockerNudges[i]!;
      n.elapsed += dt;
      if (n.elapsed >= n.delay + n.duration) this.blockerNudges.splice(i, 1);
    }
    for (let i = this.revealPops.length - 1; i >= 0; i--) {
      const p = this.revealPops[i]!;
      p.elapsed += dt;
      if (p.elapsed >= p.duration) this.revealPops.splice(i, 1);
    }
    for (let i = this.shuffleTweens.length - 1; i >= 0; i--) {
      const st = this.shuffleTweens[i]!;
      st.elapsed += dt;
      if (st.elapsed >= st.delay + st.duration) this.shuffleTweens.splice(i, 1);
    }
    for (let i = this.unblockPulses.length - 1; i >= 0; i--) {
      const up = this.unblockPulses[i]!;
      up.elapsed += dt;
      if (up.elapsed >= up.duration) this.unblockPulses.splice(i, 1);
    }
    for (let i = this.vacatedBays.length - 1; i >= 0; i--) {
      const vb = this.vacatedBays[i]!;
      vb.elapsed += dt;
      if (vb.elapsed >= vb.duration) this.vacatedBays.splice(i, 1);
    }
    for (let i = this.completionFlashes.length - 1; i >= 0; i--) {
      const cf = this.completionFlashes[i]!;
      cf.elapsed += dt;
      if (cf.elapsed >= cf.duration) this.completionFlashes.splice(i, 1);
    }

    // Advance celebration confetti particles
    for (let i = this.celebrationParticles.length - 1; i >= 0; i--) {
      const cp = this.celebrationParticles[i]!;
      cp.age += dt;
      cp.nx += cp.vx * dt;
      cp.ny += cp.vy * dt;
      cp.vy += 0.65 * dt;
      cp.rot += cp.vrot * dt;
      if (cp.age >= cp.maxAge) {
        this.celebrationParticles.splice(i, 1);
      }
    }

    // Advance exhaust puffs
    for (let i = this.exhaustPuffs.length - 1; i >= 0; i--) {
      const puff = this.exhaustPuffs[i]!;
      puff.age += dt;
      puff.x += puff.vx * dt;
      puff.y += puff.vy * dt;
      if (puff.age >= puff.maxAge) {
        this.exhaustPuffs.splice(i, 1);
      }
    }

    // Advance exiting vehicles off-screen -> enter left edge of road
    for (let i = this.exitingVehicles.length - 1; i >= 0; i--) {
      const ex = this.exitingVehicles[i]!;
      ex.progress += dt / ex.duration;
      if (ex.mode === 'drive' && ex.progress < 0.88 && ex.progress - ex.lastPuffProgress >= 0.13) {
        ex.lastPuffProgress = ex.progress;
        this.spawnLotExhaustPuff(ex);
      }
      if (ex.progress >= 1) {
        this.exitingVehicles.splice(i, 1);
        this.roadVehicles.push({
          id: ex.bus.id,
          bus: ex.bus,
          roadX: this.computeSafeSpawnX(ex.bus),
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

    // Advance active road vehicles in front-to-back convoy order with length-aware bumper clearance
    const activeRoad = this.roadVehicles
      .filter((v) => !v.completed)
      .sort((a, b) => b.roadX - a.roadX);

    const { rightWrap, period } = this.getRoadBounds(activeRoad);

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
      v.displayFilled += (v.filled - v.displayFilled) * Math.min(1, dt * 16);
      v.vacuumTimer = Math.max(0, v.vacuumTimer - dt);
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);

      if (v.roadX > rightWrap) {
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

    // Completed vehicles bank smoothly into the lower passing lane and accelerate off-screen
    for (let i = this.roadVehicles.length - 1; i >= 0; i--) {
      const v = this.roadVehicles[i]!;
      if (!v.completed) continue;
      v.speed += (ROAD_EXIT_SPEED - v.speed) * Math.min(1, dt * 11);
      v.laneProgress = Math.min(1, v.laneProgress + dt / 0.24);
      v.displayFilled += (v.bus.capacity - v.displayFilled) * Math.min(1, dt * 22);
      v.roadX += v.speed * dt;
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);
      v.turboPuffTimer += dt;
      if (!this.reducedMotion && v.turboPuffTimer >= 0.075) {
        v.turboPuffTimer = 0;
        const p = v.laneProgress;
        const smoothLane = p * p * (3 - 2 * p);
        const rearX = v.roadX - this.getVehicleRoadLength(v.bus) * 0.52;
        this.exhaustPuffs.push({
          space: 'road',
          x: rearX,
          y: smoothLane + (Math.random() - 0.5) * 0.12,
          vx: -0.26,
          vy: (Math.random() - 0.5) * 0.35,
          age: 0,
          maxAge: 0.25,
          size: 3.8,
        });
      }
      const despawnX = 1 + this.getVehicleRoadLength(v.bus) * 0.5 + 0.14;
      if (v.roadX > despawnX) {
        this.roadVehicles.splice(i, 1);
      }
    }

    // Hopper-aligned vertical funnel vacuuming directly above each active vehicle's open cargo bed
    const sandCounts = this.sand.countByColor();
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
      const hopperRoadX = this.getVehicleHopperCenterRoadX(v);
      const hopperHalfNorm = Math.max(
        0.036,
        Math.min(0.064, halfLen * (v.bus.kind === 'pickup' ? 0.36 : 0.46))
      );

      let poppedCount = 0;
      if (hopperRoadX >= -hopperHalfNorm && hopperRoadX <= 1 + hopperHalfNorm) {
        const sandNormX = Math.max(0, Math.min(1, hopperRoadX));
        const resScale = Math.max(1, (this.sand.width * this.sand.height) / (160 * 124));
        const maxPop = Math.round(34 * resScale);
        const popped = this.sand.popReachableGrainsNearX(
          v.bus.color,
          Math.min(maxPop, remainingNeed),
          sandNormX,
          hopperHalfNorm
        );

        if (popped.length > 0) {
          poppedCount = popped.length;
          anyPopped = true;
          v.filled += popped.length;
          v.vacuumTimer = 0.14;
          v.pourStrength = Math.min(1, v.pourStrength + dt * 24);

          // Track exact center of draining funnel clamped neatly inside the open hopper mouth
          let sumX = 0;
          for (const g of popped) sumX += g.x;
          const meanNormX = sumX / popped.length / Math.max(1, this.sand.width - 1);
          const clampedOffset = Math.max(
            -hopperHalfNorm * 0.32,
            Math.min(hopperHalfNorm * 0.32, meanNormX - sandNormX)
          );
          v.pourOffsetX += (clampedOffset - v.pourOffsetX) * Math.min(1, dt * 18);

          // Emit crisp vertical falling grains right from the bottom basin lip directly over the bed
          const maxSpawns = this.reducedMotion ? 4 : 8;
          const stride = Math.max(1, Math.ceil(popped.length / maxSpawns));
          for (let p = 0; p < popped.length; p += stride) {
            const grain = popped[p]!;
            const rawGx = grain.x / Math.max(1, this.sand.width - 1);
            // Keep grain spawn strictly within the vertical pour funnel above the hopper (zero sideways zipping)
            const funnelX = Math.max(
              0.01,
              Math.min(
                0.99,
                Math.max(
                  sandNormX - hopperHalfNorm * 0.18,
                  Math.min(sandNormX + hopperHalfNorm * 0.18, rawGx)
                )
              )
            );
            this.particles.push({
              sx: funnelX,
              sy: 0.94 + (p % 4) * 0.018,
              targetVehicleId: v.id,
              fallbackTx: sandNormX,
              t: 0,
              duration: 0.07 + (p % 3) * 0.01,
              color: v.bus.color,
              size: 1.5 + (p % 3) * 0.3,
              arcOffset: ((p % 5) - 2) * 0.35,
              shadeDelta: ((p % 3) - 1) * 12,
            });
          }

          // Emit tiny tactile landing splash grains inside the open cargo bed
          if (!this.reducedMotion && this.hopperSplashes.length < 64) {
            const splashCount = Math.min(3, Math.ceil(popped.length / 10));
            for (let s = 0; s < splashCount; s++) {
              const ang = (s / splashCount) * Math.PI * 2 + (nowMs * 0.013 + pHash(v.id, s));
              const spd = 5 + (s % 3) * 2.5;
              this.hopperSplashes.push({
                vehicleId: v.id,
                localX: (Math.random() - 0.5) * 2.2,
                localY: (Math.random() - 0.5) * 1.4,
                vx: Math.cos(ang) * spd * 0.75,
                vy: Math.sin(ang) * spd * 0.35 - 3.5,
                age: 0,
                maxAge: 0.11 + (s % 2) * 0.035,
                color: v.bus.color,
                size: 1.2 + (s % 2) * 0.3,
                shadeDelta: s % 2 === 0 ? 18 : -12,
              });
            }
          }

          this.haptics.sandTick(nowMs);
        }
      }

      if (poppedCount === 0) {
        v.pourStrength = Math.max(0, v.pourStrength - dt * 11);
      }

      const remColorInGrid = sandCounts[v.bus.color] ?? 0;
      if (v.filled >= v.bus.capacity || (remColorInGrid === 0 && !anyPopped)) {
        this.markVehicleCompleted(v);
      }
    }

    // Advance pouring grain particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i]!;
      pt.t += dt / pt.duration;
      if (pt.t >= 1) {
        this.particles.splice(i, 1);
      }
    }

    // Advance landing splash grains inside active hoppers
    for (let i = this.hopperSplashes.length - 1; i >= 0; i--) {
      const sp = this.hopperSplashes[i]!;
      sp.age += dt;
      sp.localX += sp.vx * dt;
      sp.localY += sp.vy * dt;
      sp.vy += 48 * dt;
      if (sp.age >= sp.maxAge) {
        this.hopperSplashes.splice(i, 1);
      }
    }

    // Step cohesive kinetic-sand physics AFTER draining so cavities refill smoothly on the same frame
    this.sand.stepPhysics(this.sand.height >= 200 ? 4 : 3);

    // Win check
    const totalLeft = this.sand.totalGrains();
    if (this.status === 'playing' && totalLeft === 0 && this.exitingVehicles.length === 0) {
      for (const v of this.roadVehicles) {
        if (!v.completed) {
          this.markVehicleCompleted(v);
        }
      }
      if (this.roadVehicles.length === 0) {
        this.status = 'won';
        this.winFlashTimer = 0.55;
        this.spawnWinConfetti();
        this.haptics.levelWin();
        return;
      }
    }

    // Gridlock check
    if (this.status === 'playing' && totalLeft > 0) {
      const reachable = this.sand.getReachableColors();
      const anyRoadMatches = this.roadVehicles.some(
        (v) => !v.completed && reachable.has(v.bus.color)
      );
      const anyCompletedExiting = this.roadVehicles.some((v) => v.completed);
      const roadIsFull = this.getActiveRoadCount() >= this.maxRoadSlots;
      const noParkedLeft = this.parkedBuses.length === 0;

      if (
        this.exitingVehicles.length === 0 &&
        !anyCompletedExiting &&
        !anyPopped &&
        this.particles.length === 0 &&
        this.sand.lastMovedCount === 0 &&
        !anyRoadMatches &&
        (roadIsFull || noParkedLeft)
      ) {
        this.idleSettleTimer += dt;
        if (this.idleSettleTimer >= 0.55) {
          this.status = 'gridlocked';
          this.haptics.gridlockFail();
        }
      } else {
        this.idleSettleTimer = 0;
      }
    }
  }
}
