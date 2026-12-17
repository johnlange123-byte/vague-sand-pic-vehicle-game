import { HapticsEngine } from './haptics';
import { checkBusPath, getDirDelta, rebalanceAndShuffleParkedBuses } from './parkingLot';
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
} from './types';

export type DispatchResult =
  | { ok: true }
  | { ok: false; reason: 'not_playing' | 'not_found' | 'road_full' | 'blocked' };

const ROAD_LEFT_EDGE = -0.14;
const ROAD_RIGHT_WRAP = 1.14;
const ROAD_PERIOD = ROAD_RIGHT_WRAP - ROAD_LEFT_EDGE; // 1.28
const ROAD_MIN_GAP = 0.17;
const ROAD_BASE_SPEED = 0.42; // road widths per second
const ROAD_EXIT_SPEED = 0.98;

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
  undoStack: GameSnapshot[] = [];

  boosters: BoosterCounts = { lift: 2, extraSlot: 1, shuffle: 2 };
  maxRoadSlots = 5;
  liftMode = false;
  status: GameStatus = 'playing';
  moves = 0;
  elapsedSeconds = 0;
  initialGrains = 0;

  private idleSettleTimer = 0;
  readonly haptics: HapticsEngine;

  constructor(level: LevelDef, haptics = new HapticsEngine(true)) {
    this.haptics = haptics;
    this.loadLevel(level);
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

    this.parkedBuses = this.level.buses.map((b) => ({ ...b }));
    this.exitingVehicles = [];
    this.roadVehicles = [];
    this.exhaustPuffs = [];
    this.particles = [];
    this.celebrationParticles = [];
    this.blockedBumps = [];
    this.blockerNudges = [];
    this.revealPops = [];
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

  private computeSafeSpawnX(): number {
    let spawnX = -0.10;
    const active = this.roadVehicles.filter((v) => !v.completed);
    let safety = 0;
    while (safety < 12) {
      safety++;
      const blocker = active.find((v) => {
        const d = Math.abs(v.roadX - spawnX);
        const cyclicD = Math.min(d, Math.abs(d - ROAD_PERIOD));
        return d < ROAD_MIN_GAP || (spawnX >= ROAD_LEFT_EDGE && cyclicD < ROAD_MIN_GAP);
      });
      if (!blocker) break;
      spawnX = Math.min(spawnX, blocker.roadX) - ROAD_MIN_GAP;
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
          this.revealPops.push({ busId: b.id, elapsed: 0, duration: 0.30 });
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
        duration: 0.22,
      });
      if (path.blockerId) {
        this.blockerNudges = this.blockerNudges.filter((n) => n.busId !== path.blockerId);
        this.blockerNudges.push({
          busId: path.blockerId,
          dir: bus.dir,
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
    const distanceCells =
      bus.dir === 'E'
        ? cols - bus.x + 2
        : bus.dir === 'W'
          ? bus.x + bus.length + 2
          : bus.dir === 'S'
            ? rows - bus.y + 2
            : bus.y + 1 + bus.x + bus.length + 2;

    this.exitingVehicles.push({
      bus: dispatchedBus,
      mode: usedLift ? 'lift' : 'drive',
      progress: 0,
      duration: usedLift ? 0.36 : Math.max(0.24, Math.min(0.62, distanceCells / 16)),
      distanceCells,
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

    this.revealNewlyUnblockedBuses(true);
    this.status = 'playing';
    this.idleSettleTimer = 0;
    this.haptics.boosterUse();
    return true;
  }

  private spawnLotExhaustPuff(ex: ExitingVehicle): void {
    const { bus, progress } = ex;
    const vertical = bus.dir === 'N' || bus.dir === 'S';
    const cx = bus.x + (vertical ? 0.5 : bus.length * 0.5);
    const cy = bus.y + (vertical ? bus.length * 0.5 : 0.5);

    let gx = cx;
    let gy = cy;
    let vx = 0;
    let vy = 0;

    if (bus.dir === 'N') {
      const apronGy = -0.35;
      if (progress < 0.52) {
        const p = progress / 0.52;
        gy = cy + (apronGy - cy) * p + bus.length * 0.45;
        vy = 0.7;
      } else {
        const p = (progress - 0.52) / 0.48;
        gx = cx + (-2.5 - cx) * p + bus.length * 0.45;
        gy = apronGy;
        vx = 0.7;
      }
    } else {
      const { dx, dy } = getDirDelta(bus.dir);
      const travelCells =
        progress * (Math.max(this.level.config.cols, this.level.config.rows) + 2.5);
      const rearOffset = -(bus.length * 0.45);
      gx = cx + dx * (travelCells + rearOffset);
      gy = cy + dy * (travelCells + rearOffset);
      vx = -dx * 0.7;
      vy = -dy * 0.7;
    }

    this.exhaustPuffs.push({
      space: 'lot',
      x: gx,
      y: gy,
      vx: vx + (Math.random() - 0.5) * 0.35,
      vy: vy + (Math.random() - 0.5) * 0.35,
      age: 0,
      maxAge: 0.38,
      size: 6 + (this.exhaustPuffs.length % 3) * 2,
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
    v.completePopTimer = 0.28;
    v.turboPuffTimer = 0;
    this.spawnVehiclePopBurst(v.roadX, v.bus.color);
    this.haptics.busFull();
  }

  /**
   * Advances sand physics, drive-off exits, looping road sweeps, animations, and win/gridlock state.
   */
  update(dtRaw: number, nowMs = Date.now()): void {
    const dt = Math.min(0.05, Math.max(0, dtRaw));
    if (dt === 0) return;

    if (this.status === 'playing') {
      this.elapsedSeconds += dt;
    }

    // Advance blocked bumps, blocker nudges, and reveal pops
    for (let i = this.blockedBumps.length - 1; i >= 0; i--) {
      const bump = this.blockedBumps[i]!;
      bump.elapsed += dt;
      if (bump.elapsed >= bump.duration) this.blockedBumps.splice(i, 1);
    }
    for (let i = this.blockerNudges.length - 1; i >= 0; i--) {
      const n = this.blockerNudges[i]!;
      n.elapsed += dt;
      if (n.elapsed >= n.duration) this.blockerNudges.splice(i, 1);
    }
    for (let i = this.revealPops.length - 1; i >= 0; i--) {
      const p = this.revealPops[i]!;
      p.elapsed += dt;
      if (p.elapsed >= p.duration) this.revealPops.splice(i, 1);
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
      if (ex.mode === 'drive' && ex.progress < 0.86 && ex.progress - ex.lastPuffProgress >= 0.14) {
        ex.lastPuffProgress = ex.progress;
        this.spawnLotExhaustPuff(ex);
      }
      if (ex.progress >= 1) {
        this.exitingVehicles.splice(i, 1);
        this.roadVehicles.push({
          id: ex.bus.id,
          bus: ex.bus,
          roadX: this.computeSafeSpawnX(),
          speed: ROAD_BASE_SPEED,
          filled: 0,
          completed: false,
          laneProgress: 0,
          vacuumTimer: 0,
          completePopTimer: 0,
          turboPuffTimer: 0,
        });
      }
    }

    // Advance active road vehicles in front-to-back convoy order
    const activeRoad = this.roadVehicles
      .filter((v) => !v.completed)
      .sort((a, b) => b.roadX - a.roadX);

    for (const v of activeRoad) {
      let step = v.speed * dt;
      let minDistAhead = Infinity;
      for (const other of activeRoad) {
        if (other.id === v.id) continue;
        // Vehicles queued off-screen (< ROAD_LEFT_EDGE) only check linearly ahead
        const d =
          v.roadX < ROAD_LEFT_EDGE
            ? other.roadX > v.roadX
              ? other.roadX - v.roadX
              : Infinity
            : other.roadX < ROAD_LEFT_EDGE
              ? Infinity
              : (other.roadX - v.roadX + ROAD_PERIOD) % ROAD_PERIOD;
        if (d > 0.001 && d < minDistAhead) {
          minDistAhead = d;
        }
      }
      if (minDistAhead < ROAD_MIN_GAP + step) {
        step = Math.max(0, minDistAhead - ROAD_MIN_GAP);
      }
      v.roadX += step;
      v.vacuumTimer = Math.max(0, v.vacuumTimer - dt);
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);
      if (v.roadX > ROAD_RIGHT_WRAP) {
        const wrappedX = v.roadX - ROAD_PERIOD;
        const canWrap = activeRoad.every(
          (o) => o.id === v.id || Math.abs(o.roadX - wrappedX) >= ROAD_MIN_GAP
        );
        if (canWrap) {
          v.roadX = wrappedX;
        } else {
          // Wait smoothly at exit edge until space clears behind the queue
          v.roadX = ROAD_RIGHT_WRAP;
        }
      }
    }

    // Completed vehicles merge smoothly into the lower passing lane and accelerate off-screen
    for (let i = this.roadVehicles.length - 1; i >= 0; i--) {
      const v = this.roadVehicles[i]!;
      if (!v.completed) continue;
      v.speed += (ROAD_EXIT_SPEED - v.speed) * Math.min(1, dt * 8);
      v.laneProgress = Math.min(1, v.laneProgress + dt / 0.24);
      v.roadX += v.speed * dt;
      v.completePopTimer = Math.max(0, v.completePopTimer - dt);
      v.turboPuffTimer += dt;
      if (v.turboPuffTimer >= 0.08) {
        v.turboPuffTimer = 0;
        this.exhaustPuffs.push({
          space: 'road',
          x: v.roadX - 0.07,
          y: 0.2 + (Math.random() - 0.5) * 3,
          vx: -0.25,
          vy: (Math.random() - 0.5) * 4,
          age: 0,
          maxAge: 0.26,
          size: 4,
        });
      }
      if (v.roadX > 1.24) {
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

      if (v.roadX >= -0.05 && v.roadX <= 1.05) {
        const sandNormX = Math.max(0, Math.min(1, v.roadX));
        const popped = this.sand.popReachableGrainsNearX(
          v.bus.color,
          Math.min(36, remainingNeed),
          sandNormX,
          0.14
        );

        if (popped.length > 0) {
          anyPopped = true;
          v.filled += popped.length;
          v.vacuumTimer = 0.14;
          const stride = Math.max(1, Math.ceil(popped.length / 7));
          for (let p = 0; p < popped.length; p += stride) {
            const grain = popped[p]!;
            this.particles.push({
              sx: grain.x / this.sand.width,
              sy: grain.y / this.sand.height,
              targetVehicleId: v.id,
              fallbackTx: sandNormX,
              t: 0,
              duration: 0.16 + (p % 3) * 0.025,
              color: v.bus.color,
              size: 2.5,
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
