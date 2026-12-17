import {
  computeExitPathMetrics,
  DEFAULT_EXIT_PADS,
  type ExitPads,
  sampleExitTailpipe,
} from './exitKinematics';
import { HapticsEngine } from './haptics';
import { checkBusPath, rebalanceAndShuffleParkedBuses } from './parkingLot';
import { SandGrid } from './sandGrid';
import type {
  BlockedBump,
  BlockerNudge,
  BoosterCounts,
  Bus,
  CelebrationParticle,
  ExhaustPuff,
  ExitingVehicle,
  GameSnapshot,
  GameStatus,
  GrainParticle,
  LevelDef,
  RevealPop,
  RoadVehicle,
  ShuffleTween,
} from './types';

export type DispatchResult =
  | { ok: true }
  | { ok: false; reason: 'not_playing' | 'not_found' | 'road_full' | 'blocked' };

const ROAD_BASE_SPEED = 0.42; // road widths per second
const ROAD_EXIT_SPEED = 1.02;
const EXIT_CRUISE_CELLS_PER_SEC = 15.5;

export class GameEngine {
  level!: LevelDef;
  sand!: SandGrid;
  parkedBuses: Bus[] = [];
  exitingVehicles: ExitingVehicle[] = [];
  roadVehicles: RoadVehicle[] = [];
  exhaustPuffs: ExhaustPuff[] = [];
  particles: GrainParticle[] = [];
  celebrationParticles: CelebrationParticle[] = [];
  blockedBumps: BlockedBump[] = [];
  blockerNudges: BlockerNudge[] = [];
  revealPops: RevealPop[] = [];
  shuffleTweens: ShuffleTween[] = [];
  undoStack: GameSnapshot[] = [];

  boosters: BoosterCounts = { lift: 2, extraSlot: 1, shuffle: 2 };
  maxRoadSlots = 5;
  liftMode = false;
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
    this.roadCellNorm = Math.max(0.045, Math.min(0.18, roadCellNorm));
    this.exitPads = { ...exitPads };
    this.hasCustomStageMetrics = true;
  }

  getVehicleRoadLength(bus: Pick<Bus, 'length'>): number {
    return bus.length * this.roadCellNorm;
  }

  getRoadBumperGap(): number {
    return Math.max(0.045, this.roadCellNorm * 0.52);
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
    this.celebrationParticles = [];
    this.blockedBumps = [];
    this.blockerNudges = [];
    this.revealPops = [];
    this.shuffleTweens = [];
    this.undoStack = [];

    this.boosters = { lift: 2, extraSlot: 1, shuffle: 2 };
    this.maxRoadSlots = this.level.config.maxDockSlots;
    this.liftMode = false;
    this.status = 'playing';
    this.moves = 0;
    this.elapsedSeconds = 0;
    this.idleSettleTimer = 0;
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

    const dispatchedBus: Bus = { ...bus, hidden: false };
    this.parkedBuses.splice(idx, 1);
    this.revealNewlyUnblockedBuses(true);
    this.moves++;
    this.idleSettleTimer = 0;

    const { cols, rows } = this.level.config;
    const metrics = computeExitPathMetrics(dispatchedBus, cols, rows, this.exitPads);
    const driveDuration = Math.max(
      0.26,
      Math.min(0.75, metrics.totalDistCells / EXIT_CRUISE_CELLS_PER_SEC)
    );

    this.exitingVehicles.push({
      bus: dispatchedBus,
      mode: usedLift ? 'lift' : 'drive',
      progress: 0,
      duration: usedLift ? 0.36 : driveDuration,
      distanceCells: metrics.totalDistCells,
      lastPuffProgress: -0.2,
    });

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
    this.moves = snap.moves;
    this.elapsedSeconds = snap.elapsedSeconds;
    this.liftMode = false;
    this.exhaustPuffs = [];
    this.particles = [];
    this.celebrationParticles = [];
    this.blockedBumps = [];
    this.blockerNudges = [];
    this.revealPops = [];
    this.shuffleTweens = [];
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
    if (this.boosters.extraSlot <= 0) return false;
    if (this.maxRoadSlots >= 6) return false;
    if (this.status === 'won') return false;

    this.pushUndoSnapshot();
    this.boosters.extraSlot--;
    this.maxRoadSlots++;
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

    this.shuffleTweens = this.parkedBuses.map((b) => {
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
    const nx = Math.max(0.06, Math.min(0.94, 0.08 + roadX * 0.84));
    const ny = 0.43;
    for (let i = 0; i < 7; i++) {
      const ang = -Math.PI * (0.2 + (i / 6) * 0.6);
      const spd = 0.14 + (i % 3) * 0.05;
      this.celebrationParticles.push({
        nx,
        ny,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        age: 0,
        maxAge: 0.52,
        color,
        size: 4 + (i % 2),
        rot: i * 0.5,
        vrot: (i % 2 === 0 ? 1 : -1) * 5,
      });
    }
  }

  private spawnWinConfetti(): void {
    const paletteIds = Array.from(new Set(this.level.buses.map((b) => b.color)));
    const colors = paletteIds.length > 0 ? paletteIds : [1, 2, 3, 4, 6, 7];
    for (let i = 0; i < 28; i++) {
      const nx = 0.15 + ((i * 37) % 70) / 100;
      const ny = 0.36;
      const spread = ((i % 7) - 3) * 0.09;
      this.celebrationParticles.push({
        nx,
        ny,
        vx: spread,
        vy: -0.28 - (i % 4) * 0.07,
        age: 0,
        maxAge: 0.95,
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
    v.completePopTimer = 0.30;
    v.turboPuffTimer = 0;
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

    // Step falling sand physics (3 passes/frame for responsive fine-grain cascades)
    this.sand.stepPhysics(3);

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
      v.speed += (ROAD_EXIT_SPEED - v.speed) * Math.min(1, dt * 7);
      v.laneProgress = Math.min(1, v.laneProgress + dt / 0.28);
      v.displayFilled += (v.bus.capacity - v.displayFilled) * Math.min(1, dt * 22);
      v.roadX += v.speed * dt;
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);
      v.turboPuffTimer += dt;
      if (v.turboPuffTimer >= 0.075) {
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

    // Localized sand vacuuming directly beneath each active road vehicle
    const sandCounts = this.sand.countByColor();
    let anyPopped = false;

    for (const v of this.roadVehicles) {
      if (v.completed) continue;

      const remainingNeed = v.bus.capacity - v.filled;
      if (remainingNeed <= 0) {
        this.markVehicleCompleted(v);
        continue;
      }

      const halfLen = this.getVehicleRoadLength(v.bus) * 0.5;
      if (v.roadX >= -halfLen && v.roadX <= 1 + halfLen) {
        const sandNormX = Math.max(0, Math.min(1, v.roadX));
        const reachRadius = Math.max(0.12, Math.min(0.18, halfLen * 1.15));
        const popped = this.sand.popReachableGrainsNearX(
          v.bus.color,
          Math.min(36, remainingNeed),
          sandNormX,
          reachRadius
        );

        if (popped.length > 0) {
          anyPopped = true;
          v.filled += popped.length;
          v.vacuumTimer = 0.14;
          const stride = Math.max(1, Math.ceil(popped.length / 8));
          for (let p = 0; p < popped.length; p += stride) {
            const grain = popped[p]!;
            this.particles.push({
              sx: grain.x / this.sand.width,
              sy: grain.y / this.sand.height,
              targetVehicleId: v.id,
              fallbackTx: sandNormX,
              t: 0,
              duration: 0.15 + (p % 3) * 0.024,
              color: v.bus.color,
              size: 2.4 + (p % 2) * 0.6,
              arcOffset: ((p % 5) - 2) * 3.2,
              shadeDelta: ((p % 3) - 1) * 14,
            });
          }
          this.haptics.sandTick(nowMs);
        }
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
