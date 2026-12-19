import type { Bus } from './types';

export interface ExitPads {
  left: number;
  right: number;
  bottom: number;
  apronGy: number;
}

export interface ExitPose {
  gx: number;
  gy: number;
  angle: number;
}

export interface ExitPathMetrics {
  startGx: number;
  startGy: number;
  targetGx: number;
  targetGy: number;
  apronGy: number;
  turnRadiusCells: number;
  straightUpEndGy: number;
  turnEndGx: number;
  turnRight: boolean;
  d1: number;
  d2: number;
  d3: number;
  totalDistCells: number;
}

export const DEFAULT_EXIT_PADS: ExitPads = {
  left: 3.4,
  right: 3.4,
  bottom: 3.4,
  apronGy: -0.32,
};

export const EXIT_EASE_KNEE = 0.18;

/**
 * C1-smooth acceleration ramp from rest into constant cruise speed.
 * Satisfies e(0) = 0, e'(0) = 0, e(1) = 1, and continuous velocity across EXIT_EASE_KNEE.
 */
export function easeExitProgress(tRaw: number): number {
  if (tRaw <= 0) return 0;
  if (tRaw >= 1) return 1;
  const t = tRaw;
  const t0 = EXIT_EASE_KNEE;
  const accel = 1 / (t0 * (2 - t0));
  if (t <= t0) {
    return accel * t * t;
  }
  const vCruise = 2 * accel * t0;
  return Math.min(1, accel * t0 * t0 + vCruise * (t - t0));
}

/**
 * Computes exact arc-length exit path metrics in lot-grid cell coordinates.
 * Shared between GameEngine (timing & exhaust puffs) and GameRenderer (drawing)
 * so vehicle motion and tailpipe exhaust never diverge.
 */
export function computeExitPathMetrics(
  bus: Pick<Bus, 'x' | 'y' | 'length' | 'dir'>,
  cols: number,
  rows: number,
  pads: ExitPads = DEFAULT_EXIT_PADS
): ExitPathMetrics {
  const vertical = bus.dir === 'N' || bus.dir === 'S';
  const startGx = bus.x + (vertical ? 0.5 : bus.length * 0.5);
  const startGy = bus.y + (vertical ? bus.length * 0.5 : 0.5);
  const leftPad = Math.max(1.8, pads.left);
  const rightPad = Math.max(1.8, pads.right);
  const bottomPad = Math.max(1.8, pads.bottom);

  if (bus.dir === 'E') {
    const targetGx = cols + rightPad;
    const totalDistCells = Math.max(1, targetGx - startGx);
    return {
      startGx,
      startGy,
      targetGx,
      targetGy: startGy,
      apronGy: pads.apronGy,
      turnRadiusCells: 0,
      straightUpEndGy: startGy,
      turnEndGx: startGx,
      turnRight: false,
      d1: totalDistCells,
      d2: 0,
      d3: 0,
      totalDistCells,
    };
  }

  if (bus.dir === 'W') {
    const targetGx = -leftPad;
    const totalDistCells = Math.max(1, startGx - targetGx);
    return {
      startGx,
      startGy,
      targetGx,
      targetGy: startGy,
      apronGy: pads.apronGy,
      turnRadiusCells: 0,
      straightUpEndGy: startGy,
      turnEndGx: startGx,
      turnRight: false,
      d1: totalDistCells,
      d2: 0,
      d3: 0,
      totalDistCells,
    };
  }

  if (bus.dir === 'S') {
    const targetGy = rows + bottomPad;
    const totalDistCells = Math.max(1, targetGy - startGy);
    return {
      startGx,
      startGy,
      targetGx: startGx,
      targetGy,
      apronGy: pads.apronGy,
      turnRadiusCells: 0,
      straightUpEndGy: startGy,
      turnEndGx: startGx,
      turnRight: false,
      d1: totalDistCells,
      d2: 0,
      d3: 0,
      totalDistCells,
    };
  }

  // 'N': Straight up -> smooth quarter-circle turn toward nearest side edge -> straight off-screen.
  // Right half of the lot exits right so rightmost vehicles never rocket across the entire apron.
  // Clamp turn radius strictly below (startGy - apronGy) so d1 >= 0 is guaranteed even at row 0.
  const turnRight = bus.x + 0.5 > cols * 0.5;
  const apronGy = Math.min(startGy - 0.55, pads.apronGy);
  const verticalSpan = Math.max(0.55, startGy - apronGy);
  const turnRadiusCells = Math.min(0.72, verticalSpan * 0.65);
  const straightUpEndGy = apronGy + turnRadiusCells;
  const d1 = Math.max(0, startGy - straightUpEndGy);
  const d2 = Math.PI * 0.5 * turnRadiusCells;
  const turnEndGx = turnRight ? startGx + turnRadiusCells : startGx - turnRadiusCells;
  const targetGx = turnRight ? cols + rightPad : -leftPad;
  const d3 = Math.max(0, turnRight ? targetGx - turnEndGx : turnEndGx - targetGx);
  const totalDistCells = Math.max(1, d1 + d2 + d3);

  return {
    startGx,
    startGy,
    targetGx,
    targetGy: apronGy,
    apronGy,
    turnRadiusCells,
    straightUpEndGy,
    turnEndGx,
    turnRight,
    d1,
    d2,
    d3,
    totalDistCells,
  };
}

/**
 * Samples vehicle center (gx, gy) and heading angle along the exit path for raw progress in [0, 1].
 * Accepts precomputed `metrics` to avoid recomputing path geometry on every frame.
 */
export function sampleExitPose(
  bus: Pick<Bus, 'x' | 'y' | 'length' | 'dir'>,
  progress: number,
  cols: number,
  rows: number,
  pads: ExitPads = DEFAULT_EXIT_PADS,
  metrics?: ExitPathMetrics
): ExitPose {
  const m = metrics ?? computeExitPathMetrics(bus, cols, rows, pads);
  const dist = easeExitProgress(progress) * m.totalDistCells;

  if (bus.dir === 'E') {
    return { gx: m.startGx + dist, gy: m.startGy, angle: Math.PI * 0.5 };
  }
  if (bus.dir === 'W') {
    return { gx: m.startGx - dist, gy: m.startGy, angle: -Math.PI * 0.5 };
  }
  if (bus.dir === 'S') {
    return { gx: m.startGx, gy: m.startGy + dist, angle: Math.PI };
  }

  if (dist <= m.d1 || m.d2 <= 0) {
    return { gx: m.startGx, gy: m.startGy - dist, angle: 0 };
  }
  if (dist <= m.d1 + m.d2) {
    const theta = ((dist - m.d1) / m.d2) * (Math.PI * 0.5);
    if (m.turnRight) {
      return {
        gx: m.startGx + m.turnRadiusCells - Math.cos(theta) * m.turnRadiusCells,
        gy: m.straightUpEndGy - Math.sin(theta) * m.turnRadiusCells,
        angle: theta,
      };
    }
    return {
      gx: m.startGx - m.turnRadiusCells + Math.cos(theta) * m.turnRadiusCells,
      gy: m.straightUpEndGy - Math.sin(theta) * m.turnRadiusCells,
      angle: -theta,
    };
  }
  const rem = dist - m.d1 - m.d2;
  return {
    gx: m.turnRight ? m.turnEndGx + rem : m.turnEndGx - rem,
    gy: m.apronGy,
    angle: m.turnRight ? Math.PI * 0.5 : -Math.PI * 0.5,
  };
}

/**
 * Computes the vehicle's rear tailpipe position and unit rear vector in lot-grid cells.
 * Pass `gutterCells` (`gutter / cellSize`) to align exhaust tightly to rendered vehicle length.
 */
export function sampleExitTailpipe(
  bus: Pick<Bus, 'x' | 'y' | 'length' | 'dir'>,
  progress: number,
  cols: number,
  rows: number,
  pads: ExitPads = DEFAULT_EXIT_PADS,
  gutterCells = 0,
  metrics?: ExitPathMetrics
): { gx: number; gy: number; rearX: number; rearY: number } {
  const pose = sampleExitPose(bus, progress, cols, rows, pads, metrics);
  // Canonical angle 0 = North (0, -1), so forward = (sin(a), -cos(a)), rear = (-sin(a), cos(a))
  const rearX = -Math.sin(pose.angle);
  const rearY = Math.cos(pose.angle);
  const effectiveLen = Math.max(0.5, bus.length - Math.max(0, gutterCells));
  const tailDist = effectiveLen * 0.48;
  return {
    gx: pose.gx + rearX * tailDist,
    gy: pose.gy + rearY * tailDist,
    rearX,
    rearY,
  };
}
