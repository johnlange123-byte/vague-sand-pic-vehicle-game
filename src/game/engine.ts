import { dispatchParkedBus, executeShuffleAction } from './engineActions';
import { clearEngineFx, spawnVehiclePopBurstFx, updateEngineFxTimers, updateEngineParticles } from './engineFx';
import { evaluateWinAndGridlock, stepExitingVehicles, stepRoadVehicles, stepSandDrainAndPhysicsTick } from './engineRoad';
import { buildSavedRunState, cloneUndoSnapshotEntities, computeLevelParTimeSec, computeLevelParWraps, createUndoSnapshot, parseSavedRunState } from './engineRunState';
import {
  AUTO_FINISH_SPEED_MULT, cloneLevelDef, type CompactUndoSnapshot, computeInitialRunState,
  computeLevelScore, computeMedalTier, computeRunScore, computeRunSeed,
  type DispatchResult, EMPTY_ASSISTS, type EngineLoadOptions, getHopperBackFraction, getMonotonicNowMs,
  MANUAL_SPEED_MULT, MAX_SCALED_SIM_STEPS, MAX_SIM_STEPS, MAX_UNDO_STEPS,
  SIM_DT, STACKED_SPEED_MULT,
} from './engineScoring';
import { DEFAULT_EXIT_PADS, type ExitPads } from './exitKinematics';
import { HapticsEngine } from './haptics';
import { SandGrid } from './sandGrid';
import type {
  BlockedBump, BlockerNudge, BoosterCounts, Bus, CelebrationParticle, CompletionFlash,
  ExhaustPuff, ExitingVehicle, GameStatus, GrainParticle, HopperSplash,
  LevelDef, LevelScoreResult, RevealPop, RoadVehicle, RunAssists, RunMetrics,
  SavedRunState, ShuffleTween, UnblockPulse, VacatedBay,
} from './types';

export {
  AUTO_FINISH_SPEED_MULT, computeLevelScore, computeMedalTier, computeRunScore,
  getHopperBackFraction, MANUAL_SPEED_MULT, STACKED_SPEED_MULT,
  type CompactUndoSnapshot, type DispatchResult, type EngineLoadOptions,
};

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
  manualSpeedUp = false;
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

  idleSettleTimer = 0;
  simTickCount = 0;
  drainedSinceWrap = new Set<string>();
  private simAccum = 0;
  private hasCustomStageMetrics = false;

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
    return computeLevelParWraps(this.level);
  }

  getParTimeSec(): number {
    return computeLevelParTimeSec(this.level, this.initialGrains);
  }

  loadLevel(level: LevelDef, options?: EngineLoadOptions): void {
    if (options && typeof options.ironman === 'boolean') this.ironman = options.ironman;
    this.level = cloneLevelDef(level);
    this.runSeed = computeRunSeed(this.level.id, this.ironman);
    this.sand = new SandGrid(this.level.width, this.level.height, this.level.sandCells, this.level.id * 131 + 17);
    this.sand.settleCompletely(120);
    this.initialGrains = Math.max(1, this.sand.getTotalGrainsFast());
    if (!this.hasCustomStageMetrics) {
      this.roadCellNorm = Math.min(0.115, Math.max(0.074, 0.9 / Math.max(7, this.level.config.cols)));
      this.exitPads = { ...DEFAULT_EXIT_PADS };
    }
    this.parkedBuses = this.level.buses.map((b) => ({ ...b }));
    clearEngineFx(this, true);
    this.undoStack = [];
    this.drainedSinceWrap.clear();
    Object.assign(this, computeInitialRunState(this.level.config.maxDockSlots, this.ironman, this.reducedMotion));
    this.simAccum = 0;
    this.haptics.resetTick();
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
    return {
      blockedTaps: this.blockedTaps,
      roadFullTaps: this.roadFullTaps,
      roadWraps: this.roadWraps,
      assists: { ...this.assists },
      medal: computeMedalTier(this.assists, this.blockedTaps),
      score: computeRunScore(this.assists),
      durationMs: Math.round(this.elapsedSeconds * 1000),
      ironman: this.ironman,
      parWraps: this.getParWraps(),
      parTimeSec: this.getParTimeSec(),
      boardKey: this.level.boardKey,
      comboMax: this.comboMax,
    };
  }

  markWonCommitted(): void {
    this.hasWonCommitted = true;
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

  getAssistCount(): number {
    return (
      this.assists.extraSlots +
      this.assists.lifts +
      this.assists.shuffles +
      this.assists.undos
    );
  }

  hasRunProgress(): boolean {
    if (this.status !== 'playing') return false;
    return (
      this.moves > 0 ||
      this.getClearedPercent() > 0 ||
      this.getAssistCount() > 0 ||
      Boolean(this.level.isCustom)
    );
  }

  exportRunState(): SavedRunState | null {
    if (this.level.isCustom || this.status !== 'playing' || this.isBoardCleared()) return null;
    if (this.moves === 0 && this.getClearedPercent() === 0 && this.getAssistCount() === 0) return null;
    return buildSavedRunState({ ...this, sandWidth: this.sand.width, sandHeight: this.sand.height, sandCells: this.sand.cells });
  }

  private resetTransientTimers(): void {
    clearEngineFx(this, false);
    this.drainedSinceWrap.clear();
    this.lotIntroTimer = 99;
    this.roadPillShakeTimer = 0;
    this.roadPillPopTimer = 0;
    this.winFlashTimer = 0;
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.simAccum = 0;
    this.haptics.resetTick();
  }

  restoreRunState(state: SavedRunState): boolean {
    const parsed = parseSavedRunState(state, this.level, this.sand.width, this.sand.height, this.baseRoadSlots);
    if (!parsed) return false;
    const { cells, ...rest } = parsed;
    this.sand.loadCells(cells, this.level.id * 131 + 17);
    Object.assign(this, rest);
    this.hasWonCommitted = false;
    this.undoStack = [];
    this.liftMode = false;
    this.manualSpeedUp = false;
    this.simTickCount = 0;
    this.resetTransientTimers();
    return true;
  }

  pushUndoSnapshot(): void {
    if (this.ironman) return;
    this.undoStack.push(
      createUndoSnapshot(
        this.sand.exportCompactSnapshot(),
        this.parkedBuses,
        this.exitingVehicles,
        this.roadVehicles,
        this.boosters,
        this.maxRoadSlots,
        this.extraSlotsUsed,
        this.moves
      )
    );
    if (this.undoStack.length > MAX_UNDO_STEPS) this.undoStack.shift();
  }

  tapBus(busId: string): DispatchResult {
    return dispatchParkedBus(this, busId);
  }

  undo(): boolean {
    if (this.ironman || this.isBoardCleared() || this.hasWonCommitted || this.status === 'won') return false;
    const snap = this.undoStack.pop();
    if (!snap) return false;

    this.sand.restoreCompactSnapshot(snap.sandSnap);
    Object.assign(this, cloneUndoSnapshotEntities(snap));
    this.liftMode = false;
    // Anti-laundering: Undo never rewinds elapsedSeconds, assistsUsed, blockedTaps, roadFullTaps, or roadWraps.
    this.assists.undos++;
    this.combo = 0;
    this.resetTransientTimers();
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
    return executeShuffleAction(this);
  }

  markVehicleCompleted(v: RoadVehicle): void {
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
    spawnVehiclePopBurstFx(this, v.roadX, v.bus.color);
    this.haptics.queueEvent('busFull');
  }

  setManualSpeedUp(active: boolean): void {
    this.manualSpeedUp = Boolean(active) && this.status === 'playing';
  }

  isAutoSpeedUpActive(): boolean {
    return (
      this.status === 'playing' &&
      this.parkedBuses.length === 0 &&
      (this.roadVehicles.length > 0 || this.exitingVehicles.length > 0)
    );
  }

  getSpeedMultiplier(): number {
    if (this.status !== 'playing') return 1;
    const auto = this.isAutoSpeedUpActive();
    if (auto && this.manualSpeedUp) return STACKED_SPEED_MULT;
    if (auto) return AUTO_FINISH_SPEED_MULT;
    if (this.manualSpeedUp) return MANUAL_SPEED_MULT;
    return 1;
  }

  getSimTimeMs(): number {
    return this.simTickCount * SIM_DT * 1000;
  }

  hasActiveWinFx(): boolean {
    return (
      this.winFlashTimer > 0 ||
      this.celebrationParticles.length > 0 ||
      this.completionFlashes.length > 0
    );
  }

  stepWinFx(dtRaw: number): void {
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    if (dt === 0) return;
    this.simAccum = Math.min(MAX_SIM_STEPS * SIM_DT, this.simAccum + dt);
    let steps = 0;
    while (this.simAccum + 1e-6 >= SIM_DT && steps < MAX_SIM_STEPS) {
      this.simAccum = Math.max(0, this.simAccum - SIM_DT);
      updateEngineFxTimers(this, SIM_DT);
      updateEngineParticles(this, SIM_DT);
      steps++;
    }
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

    const speedMult = this.getSpeedMultiplier();
    const scaledDt = dt * speedMult;
    const maxSteps = Math.min(
      MAX_SCALED_SIM_STEPS,
      Math.max(MAX_SIM_STEPS, Math.ceil(MAX_SIM_STEPS * speedMult))
    );

    this.simAccum = Math.min(maxSteps * SIM_DT, this.simAccum + scaledDt);
    let steps = 0;
    while (this.simAccum + 1e-6 >= SIM_DT && steps < maxSteps) {
      this.simAccum = Math.max(0, this.simAccum - SIM_DT);
      this.stepFixed(SIM_DT, clockMs);
      steps++;
      if (this.status !== 'playing') {
        this.manualSpeedUp = false;
      }
    }
    this.haptics.flushQueued();
  }

  private ensurePopBuffers(minCap: number): void {
    if (this.popOutX.length < minCap) {
      const cap = Math.max(minCap, 256);
      this.popOutX = new Int16Array(cap);
      this.popOutY = new Int16Array(cap);
      this.popOutShade = new Int8Array(cap);
    }
  }

  private stepFixed(dt: number, nowMs: number): void {
    this.simTickCount++;
    if (this.status === 'playing' && !this.isBoardCleared()) {
      this.elapsedSeconds += dt;
    }

    updateEngineFxTimers(this, dt);
    stepExitingVehicles(this, dt);
    stepRoadVehicles(this, dt);

    const resScale = Math.max(1, (this.sand.width * this.sand.height) / (160 * 124));
    const maxPopPerSubTick = Math.max(1, Math.round(17 * resScale)); // 68/subtick @ 120Hz == 136/frame @ 60Hz
    this.ensurePopBuffers(maxPopPerSubTick);
    const anyPopped = stepSandDrainAndPhysicsTick(
      this,
      dt,
      nowMs,
      maxPopPerSubTick,
      this.popOutX,
      this.popOutY,
      this.popOutShade
    );

    updateEngineParticles(this, dt);
    evaluateWinAndGridlock(this, dt, anyPopped);
  }
}
