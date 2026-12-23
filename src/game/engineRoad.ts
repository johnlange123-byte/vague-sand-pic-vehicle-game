import {
  type EngineFxContext,
  spawnDrainParticlesFx,
  spawnHopperSplashesFx,
  spawnLotExhaustPuffFx,
  spawnWinConfettiFx,
} from './engineFx';
import {
  computeHopperHalfNorm,
  computeMedalTier,
  getHopperBackFraction,
  ROAD_BASE_SPEED,
  ROAD_EXIT_SPEED,
  swapPop,
} from './engineScoring';
import type { HapticsEngine } from './haptics';
import { checkBusPath } from './parkingLot';
import type { SandGrid } from './sandGrid';
import type { Bus, GameStatus, RoadVehicle, RunAssists } from './types';

export interface EngineRoadContext extends EngineFxContext {
  sand: SandGrid;
  parkedBuses: Bus[];
  drainedSinceWrap: Set<string>;
  haptics: HapticsEngine;
  status: GameStatus;
  hasWonCommitted: boolean;
  idleSettleTimer: number;
  roadWraps: number;
  combo: number;
  assists: RunAssists;
  blockedTaps: number;
  maxRoadSlots: number;
  roadCellNorm: number;
  getVehicleRoadLength: (bus: Pick<Bus, 'length'>) => number;
  getRoadBumperGap: () => number;
  getMinPairGap: (a: Pick<Bus, 'length'>, b: Pick<Bus, 'length'>) => number;
  getActiveRoadCount: () => number;
  markVehicleCompleted: (v: RoadVehicle) => void;
}

function getRoadBoundsForConvoy(
  ctx: Pick<EngineRoadContext, 'roadCellNorm' | 'getRoadBumperGap' | 'getVehicleRoadLength'>,
  active: readonly RoadVehicle[]
): { leftEdge: number; rightWrap: number; period: number } {
  let maxHalf = ctx.roadCellNorm * 1.5;
  let convoyLen = 0;
  const bumper = ctx.getRoadBumperGap();
  for (const v of active) {
    const len = ctx.getVehicleRoadLength(v.bus);
    if (len * 0.5 > maxHalf) maxHalf = len * 0.5;
    convoyLen += len + bumper;
  }
  const leftEdge = -maxHalf - 0.08;
  const rightWrap = 1 + maxHalf + 0.08;
  const basePeriod = rightWrap - leftEdge;
  const period = Math.max(basePeriod, convoyLen + 0.16);
  return { leftEdge, rightWrap, period };
}

function computeSafeRoadSpawnX(
  ctx: Pick<EngineRoadContext, 'roadVehicles' | 'getVehicleRoadLength' | 'getMinPairGap'>,
  bus: Bus
): number {
  const active = ctx.roadVehicles.filter((v) => !v.completed);
  let spawnX = -ctx.getVehicleRoadLength(bus) * 0.5 - 0.08;
  let safety = 0;
  while (safety < 16) {
    safety++;
    let adjusted = false;
    for (const other of active) {
      const minGap = ctx.getMinPairGap(bus, other.bus);
      if (Math.abs(other.roadX - spawnX) < minGap) {
        spawnX = Math.min(spawnX, other.roadX - minGap);
        adjusted = true;
      }
    }
    if (!adjusted) break;
  }
  return spawnX;
}

export function stepExitingVehicles(ctx: EngineRoadContext, dt: number): void {
  for (let i = ctx.exitingVehicles.length - 1; i >= 0; i--) {
    const ex = ctx.exitingVehicles[i]!;
    ex.progress += dt / ex.duration;
    if (ex.mode === 'drive' && ex.progress < 0.88 && ex.progress - ex.lastPuffProgress >= 0.13) {
      ex.lastPuffProgress = ex.progress;
      spawnLotExhaustPuffFx(ctx, ex);
    }
    if (ex.progress >= 1) {
      const overflowSec = Math.max(0, (ex.progress - 1) * ex.duration);
      ctx.exitingVehicles.splice(i, 1);
      ctx.roadVehicles.push({
        id: ex.bus.id,
        bus: ex.bus,
        roadX: computeSafeRoadSpawnX(ctx, ex.bus) + ROAD_BASE_SPEED * overflowSec,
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

export function stepRoadVehicles(ctx: EngineRoadContext, dt: number): void {
  const activeRoad = ctx.roadVehicles
    .filter((v) => !v.completed)
    .sort((a, b) => b.roadX - a.roadX);

  const { rightWrap, period } = getRoadBoundsForConvoy(ctx, activeRoad);
  const fillLerp = 1 - Math.exp(-16 * dt);
  const speedLerp = 1 - Math.exp(-11 * dt);
  const doneFillLerp = 1 - Math.exp(-22 * dt);

  for (const v of activeRoad) {
    let step = v.speed * dt;
    for (const other of activeRoad) {
      if (other.id === v.id) continue;
      if (other.roadX <= v.roadX) continue;
      const requiredGap = ctx.getMinPairGap(v.bus, other.bus);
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
      ctx.roadWraps++;
      if (!ctx.drainedSinceWrap.has(v.id)) {
        ctx.combo = 0;
      }
      ctx.drainedSinceWrap.delete(v.id);

      let wrappedX = v.roadX - period;
      let safety = 0;
      while (safety < 16) {
        safety++;
        let adjusted = false;
        for (const other of activeRoad) {
          if (other.id === v.id) continue;
          const minGap = ctx.getMinPairGap(v.bus, other.bus);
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

  for (let i = ctx.roadVehicles.length - 1; i >= 0; i--) {
    const v = ctx.roadVehicles[i]!;
    if (!v.completed) continue;
    v.speed += (ROAD_EXIT_SPEED - v.speed) * speedLerp;
    v.laneProgress = Math.min(1, v.laneProgress + dt / 0.24);
    v.displayFilled += (v.bus.capacity - v.displayFilled) * doneFillLerp;
    v.roadX += v.speed * dt;
    v.completePopTimer = Math.max(0, v.completePopTimer - dt);
    v.turboPuffTimer += dt;
    if (!ctx.reducedMotion && v.turboPuffTimer >= 0.075) {
      v.turboPuffTimer = 0;
      const p = v.laneProgress;
      const smoothLane = p * p * (3 - 2 * p);
      const rearX = v.roadX - ctx.getVehicleRoadLength(v.bus) * 0.52;
      const jy = (((ctx.simTickCount * 19 + i * 7) % 100) / 100 - 0.5) * 0.12;
      const jvy = (((ctx.simTickCount * 29 + i * 11) % 100) / 100 - 0.5) * 0.35;
      ctx.exhaustPuffs.push({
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
    const despawnX = 1 + ctx.getVehicleRoadLength(v.bus) * 0.5 + 0.14;
    if (v.roadX > despawnX) {
      ctx.drainedSinceWrap.delete(v.id);
      swapPop(ctx.roadVehicles, i);
    }
  }
}

export function stepSandDrainAndPhysicsTick(
  ctx: EngineRoadContext,
  dt: number,
  nowMs: number,
  maxPopPerSubTick: number,
  outX: Int16Array,
  outY: Int16Array,
  outShade: Int8Array
): boolean {
  const offsetLerp = 1 - Math.exp(-26 * dt);
  const emitFxTick = (ctx.simTickCount & 1) === 0; // fixed 60Hz particle/splash cadence at all display Hz
  let anyPopped = false;

  for (const v of ctx.roadVehicles) {
    if (v.completed) {
      v.pourStrength = Math.max(0, v.pourStrength - dt * 14);
      continue;
    }

    const remainingNeed = v.bus.capacity - v.filled;
    if (remainingNeed <= 0) {
      ctx.markVehicleCompleted(v);
      continue;
    }

    const halfLen = ctx.getVehicleRoadLength(v.bus) * 0.5;
    const hopperRoadX = v.roadX - halfLen * getHopperBackFraction(v.bus.kind);
    const hopperHalfNorm = computeHopperHalfNorm(v.bus.kind, halfLen);
    let poppedCount = 0;

    const edgeOverhang = Math.min(0.025, hopperHalfNorm * 0.3);
    const canPull = hopperRoadX >= -edgeOverhang && hopperRoadX <= 1 + edgeOverhang;
    const sandNormX = Math.max(0.015, Math.min(0.985, hopperRoadX));
    if (canPull) {
      poppedCount = ctx.sand.popReachableGrainsNearXInto(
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
      ctx.drainedSinceWrap.add(v.id);
      v.vacuumTimer = 0.14;
      v.pourStrength = Math.min(1, v.pourStrength + dt * 24);

      let sumX = 0;
      for (let i = 0; i < poppedCount; i++) sumX += outX[i]!;
      const meanNormX = sumX / poppedCount / Math.max(1, ctx.sand.width - 1);
      const maxOffset = Math.min(0.052, hopperHalfNorm * 0.65);
      const clampedOffset = Math.max(-maxOffset, Math.min(maxOffset, meanNormX - sandNormX));
      v.pourOffsetX += (clampedOffset - v.pourOffsetX) * offsetLerp;

      if (emitFxTick) {
        spawnDrainParticlesFx(ctx, ctx.sand.width, outX, outShade, v, sandNormX, clampedOffset, maxOffset, poppedCount);
        spawnHopperSplashesFx(ctx, outShade, v, poppedCount);
      }

      const fillRatio = v.filled / Math.max(1, v.bus.capacity);
      ctx.haptics.sandTick(nowMs, fillRatio);
    } else {
      v.pourStrength = Math.max(0, v.pourStrength - dt * 11);
    }
  }

  // Drain-before-physics same-tick refill keeps the bottom lip flush (3 substeps on active drain, 2 while settling)
  if (anyPopped || ctx.sand.lastMovedCount > 0 || (ctx.simTickCount & 3) === 0) {
    const substeps =
      ctx.sand.height >= 200
        ? anyPopped
          ? 3
          : ctx.sand.lastMovedCount > 0
            ? 2
            : 1
        : 1;
    ctx.sand.stepPhysics(substeps, ctx.sand.initVisuals);
  }

  for (const v of ctx.roadVehicles) {
    if (v.completed) continue;
    const remColorInGrid = ctx.sand.getColorCount(v.bus.color);
    if (v.filled >= v.bus.capacity || (remColorInGrid === 0 && !anyPopped)) {
      ctx.markVehicleCompleted(v);
    }
  }

  return anyPopped;
}

export function evaluateWinAndGridlock(
  ctx: EngineRoadContext,
  dt: number,
  anyPopped: boolean
): void {
  if (ctx.status !== 'playing') return;
  const totalLeft = ctx.sand.getTotalGrainsFast();

  if (totalLeft === 0 && ctx.exitingVehicles.length === 0) {
    ctx.hasWonCommitted = true;
    for (const v of ctx.roadVehicles) {
      if (!v.completed) ctx.markVehicleCompleted(v);
    }
    if (ctx.roadVehicles.length === 0) {
      ctx.status = 'won';
      ctx.winFlashTimer = 0.55;
      spawnWinConfettiFx(ctx);
      const medal = computeMedalTier(ctx.assists, ctx.blockedTaps);
      ctx.haptics.queueEvent(medal === 'gold' ? 'perfectWin' : 'win');
      return;
    }
    return;
  }

  if (totalLeft <= 0) return;

  const anyCompletedExiting = ctx.roadVehicles.some((v) => v.completed);
  const roadIsFull = ctx.getActiveRoadCount() >= ctx.maxRoadSlots;
  const noParkedLeft = ctx.parkedBuses.length === 0;

  let anyRoadMatches = false;
  for (const v of ctx.roadVehicles) {
    if (!v.completed && ctx.sand.hasReachableColor(v.bus.color)) {
      anyRoadMatches = true;
      break;
    }
  }

  let allParkedBlocked = false;
  if (!noParkedLeft && !roadIsFull && !anyRoadMatches && !anyPopped && ctx.exitingVehicles.length === 0) {
    const { cols, rows } = ctx.level.config;
    allParkedBlocked = ctx.parkedBuses.every(
      (b) => !checkBusPath(b, ctx.parkedBuses, cols, rows).unblocked
    );
  }

  if (
    ctx.exitingVehicles.length === 0 &&
    !anyCompletedExiting &&
    !anyPopped &&
    ctx.particles.length === 0 &&
    ctx.sand.lastMovedCount === 0 &&
    !anyRoadMatches &&
    (roadIsFull || noParkedLeft || allParkedBlocked)
  ) {
    ctx.idleSettleTimer += dt;
    if (ctx.idleSettleTimer >= 0.55) {
      ctx.status = 'gridlocked';
      ctx.haptics.queueEvent('gridlock');
    }
  } else {
    ctx.idleSettleTimer = 0;
  }
}
