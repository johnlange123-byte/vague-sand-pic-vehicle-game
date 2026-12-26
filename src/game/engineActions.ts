import { type EngineFxContext, spawnLotExhaustPuffFx } from './engineFx';
import { type DispatchResult, EXIT_CRUISE_CELLS_PER_SEC } from './engineScoring';
import { computeExitPathMetrics } from './exitKinematics';
import type { HapticsEngine } from './haptics';
import {
  buildOccupancyGrid,
  checkBusPath,
  isRayClearInGrid,
  rebalanceAndShuffleParkedBuses,
  writeBusOccupancy,
} from './parkingLot';
import type { SandGrid } from './sandGrid';
import type {
  BoosterCounts,
  Bus,
  ExitingVehicle,
  GameStatus,
  RunAssists,
} from './types';

export interface EngineActionsContext extends EngineFxContext {
  sand: SandGrid;
  parkedBuses: Bus[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  liftMode: boolean;
  ironman: boolean;
  hasWonCommitted: boolean;
  status: GameStatus;
  moves: number;
  blockedTaps: number;
  roadFullTaps: number;
  assists: RunAssists;
  combo: number;
  comboMax: number;
  runSeed: number;
  idleSettleTimer: number;
  haptics: HapticsEngine;
  isBoardCleared: () => boolean;
  getActiveRoadCount: () => number;
  pushUndoSnapshot: () => void;
}

function revealUnblockedBuses(
  ctx: EngineActionsContext,
  emitPop = true
): boolean {
  const { cols, rows } = ctx.level.config;
  const occGrid = buildOccupancyGrid(ctx.parkedBuses, cols, rows);
  let anyRevealed = false;
  for (const b of ctx.parkedBuses) {
    if (!b.hidden) continue;
    if (isRayClearInGrid(b, occGrid, cols, rows)) {
      b.hidden = false;
      anyRevealed = true;
      if (emitPop) {
        ctx.revealPops = ctx.revealPops.filter((p) => p.busId !== b.id);
        ctx.revealPops.push({ busId: b.id, elapsed: 0, duration: 0.34 });
      }
    }
  }
  if (anyRevealed && emitPop) {
    ctx.haptics.queueEvent('reveal');
  }
  return anyRevealed;
}

export function dispatchParkedBus(
  ctx: EngineActionsContext,
  busId: string
): DispatchResult {
  if (ctx.status !== 'playing' || ctx.isBoardCleared()) {
    return { ok: false, reason: 'not_playing' };
  }
  const idx = ctx.parkedBuses.findIndex((b) => b.id === busId);
  if (idx < 0) return { ok: false, reason: 'not_found' };

  if (ctx.getActiveRoadCount() >= ctx.maxRoadSlots) {
    ctx.roadFullTaps++;
    ctx.combo = 0;
    ctx.roadPillShakeTimer = 0.26;
    ctx.haptics.queueEvent('blocked');
    ctx.haptics.flushQueued();
    return { ok: false, reason: 'road_full' };
  }

  const { cols, rows } = ctx.level.config;
  const bus = ctx.parkedBuses[idx]!;
  const occGrid = buildOccupancyGrid(ctx.parkedBuses, cols, rows);

  if (!ctx.liftMode && !isRayClearInGrid(bus, occGrid, cols, rows)) {
    const path = checkBusPath(bus, ctx.parkedBuses, cols, rows);
    ctx.blockedTaps++;
    ctx.combo = 0;
    ctx.blockedBumps = ctx.blockedBumps.filter((b) => b.busId !== bus.id);
    ctx.blockedBumps.push({
      busId: bus.id,
      dir: bus.dir,
      elapsed: 0,
      duration: 0.24,
    });
    if (path.blockerId) {
      ctx.blockerNudges = ctx.blockerNudges.filter((n) => n.busId !== path.blockerId);
      ctx.blockerNudges.push({
        busId: path.blockerId,
        dir: bus.dir,
        delay: 0.045,
        elapsed: 0,
        duration: 0.2,
      });
    }
    ctx.haptics.queueEvent('blocked');
    ctx.haptics.flushQueued();
    return { ok: false, reason: 'blocked' };
  }

  ctx.pushUndoSnapshot();

  const usedLift = ctx.liftMode;
  if (usedLift) {
    ctx.boosters.lift = Math.max(0, ctx.boosters.lift - 1);
    ctx.assists.lifts++;
    ctx.liftMode = false;
    ctx.haptics.queueEvent('booster');
  } else {
    ctx.haptics.queueEvent('tap');
  }

  // Track flow combo: dispatching a vehicle whose color is currently reachable at the drain lip
  if (ctx.sand.hasReachableColor(bus.color)) {
    ctx.combo++;
    if (ctx.combo > ctx.comboMax) ctx.comboMax = ctx.combo;
  } else {
    ctx.combo = 0;
  }

  // Record previously-blocked IDs in one pass before removing the dispatched bus
  const wasBlocked = new Set<string>();
  for (const b of ctx.parkedBuses) {
    if (b.id !== bus.id && !isRayClearInGrid(b, occGrid, cols, rows)) {
      wasBlocked.add(b.id);
    }
  }

  const dispatchedBus: Bus = { ...bus, hidden: false };
  ctx.parkedBuses.splice(idx, 1);
  writeBusOccupancy(occGrid, bus, cols, rows, -1);

  ctx.vacatedBays.push({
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
  for (const b of ctx.parkedBuses) {
    if (!wasBlocked.has(b.id) && !b.hidden) continue;
    if (!isRayClearInGrid(b, occGrid, cols, rows)) continue;
    if (b.hidden) {
      b.hidden = false;
      anyRevealed = true;
      ctx.revealPops = ctx.revealPops.filter((p) => p.busId !== b.id);
      ctx.revealPops.push({ busId: b.id, elapsed: 0, duration: 0.34 });
    } else {
      anyUnblocked = true;
      ctx.unblockPulses = ctx.unblockPulses.filter((p) => p.busId !== b.id);
      ctx.unblockPulses.push({ busId: b.id, elapsed: 0, duration: 0.28 });
    }
  }
  if (anyRevealed) ctx.haptics.queueEvent('reveal');
  else if (anyUnblocked) ctx.haptics.queueEvent('unblock');

  ctx.moves++;
  ctx.idleSettleTimer = 0;

  const metrics = computeExitPathMetrics(dispatchedBus, cols, rows, ctx.exitPads);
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
  ctx.exitingVehicles.push(ex);
  if (ex.mode === 'drive') {
    spawnLotExhaustPuffFx(ctx, ex, metrics);
  }

  if (ctx.getActiveRoadCount() >= ctx.maxRoadSlots) {
    ctx.haptics.queueEvent('lastSlot');
  }
  ctx.haptics.flushQueued();
  return { ok: true };
}

export function executeShuffleAction(ctx: EngineActionsContext): boolean {
  if (
    ctx.ironman ||
    ctx.hasWonCommitted ||
    ctx.isBoardCleared() ||
    ctx.boosters.shuffle <= 0 ||
    ctx.parkedBuses.length <= 1 ||
    ctx.status === 'won'
  ) {
    return false;
  }

  ctx.pushUndoSnapshot();
  ctx.boosters.shuffle--;
  ctx.assists.shuffles++;
  ctx.combo = 0;

  const prevById = new Map(
    ctx.parkedBuses.map((b) => [b.id, { color: b.color, kind: b.kind }])
  );

  const sandCounts = ctx.sand.countByColor();
  const inFlightOrRoad: Record<number, number> = {};
  for (const ex of ctx.exitingVehicles) {
    inFlightOrRoad[ex.bus.color] = (inFlightOrRoad[ex.bus.color] ?? 0) + ex.bus.capacity;
  }
  for (const rv of ctx.roadVehicles) {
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
    (ctx.runSeed ^
      Math.imul(ctx.moves + 1, 2654435761) ^
      Math.imul(ctx.assists.shuffles + 1, 1597334677)) >>>
    0;

  const exposed = ctx.sand.getReachableColors();
  ctx.parkedBuses = rebalanceAndShuffleParkedBuses(
    ctx.parkedBuses,
    neededByColor,
    ctx.level.config.cols,
    ctx.level.config.rows,
    exposed,
    shuffleSeed
  );

  ctx.shuffleTweens = ctx.reducedMotion
    ? []
    : ctx.parkedBuses.map((b) => {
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

  ctx.haptics.queueEvent('booster');
  revealUnblockedBuses(ctx, true);
  ctx.status = 'playing';
  ctx.idleSettleTimer = 0;
  ctx.haptics.flushQueued();
  return true;
}
