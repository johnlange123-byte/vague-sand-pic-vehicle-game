import { swapPop } from './engineScoring';
import {
  type computeExitPathMetrics,
  type ExitPads,
  sampleExitTailpipe,
} from './exitKinematics';
import type {
  BlockedBump,
  BlockerNudge,
  CelebrationParticle,
  CompletionFlash,
  ExhaustPuff,
  ExitingVehicle,
  GrainParticle,
  HopperSplash,
  LevelDef,
  RevealPop,
  RoadVehicle,
  ShuffleTween,
  UnblockPulse,
  VacatedBay,
} from './types';

export interface EngineFxContext {
  level: LevelDef;
  reducedMotion: boolean;
  exitPads: ExitPads;
  gutterCells: number;
  simTickCount: number;
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  exhaustPuffs: ExhaustPuff[];
  particles: GrainParticle[];
  hopperSplashes: HopperSplash[];
  celebrationParticles: CelebrationParticle[];
  blockedBumps: BlockedBump[];
  blockerNudges: BlockerNudge[];
  revealPops: RevealPop[];
  shuffleTweens: ShuffleTween[];
  unblockPulses: UnblockPulse[];
  vacatedBays: VacatedBay[];
  completionFlashes: CompletionFlash[];
  lotIntroTimer: number;
  roadPillShakeTimer: number;
  roadPillPopTimer: number;
  winFlashTimer: number;
}

export function clearEngineFx(ctx: EngineFxContext, clearVehicles = true): void {
  if (clearVehicles) {
    ctx.exitingVehicles = [];
    ctx.roadVehicles = [];
  }
  ctx.exhaustPuffs = [];
  ctx.particles = [];
  ctx.hopperSplashes = [];
  ctx.celebrationParticles = [];
  ctx.blockedBumps = [];
  ctx.blockerNudges = [];
  ctx.revealPops = [];
  ctx.shuffleTweens = [];
  ctx.unblockPulses = [];
  ctx.vacatedBays = [];
  ctx.completionFlashes = [];
}

export function updateEngineFxTimers(ctx: EngineFxContext, dt: number): void {
  ctx.lotIntroTimer = Math.min(99, ctx.lotIntroTimer + dt);
  ctx.roadPillShakeTimer = Math.max(0, ctx.roadPillShakeTimer - dt);
  ctx.roadPillPopTimer = Math.max(0, ctx.roadPillPopTimer - dt);
  ctx.winFlashTimer = Math.max(0, ctx.winFlashTimer - dt);

  for (let i = ctx.blockedBumps.length - 1; i >= 0; i--) {
    const bump = ctx.blockedBumps[i]!;
    bump.elapsed += dt;
    if (bump.elapsed >= bump.duration) swapPop(ctx.blockedBumps, i);
  }
  for (let i = ctx.blockerNudges.length - 1; i >= 0; i--) {
    const n = ctx.blockerNudges[i]!;
    n.elapsed += dt;
    if (n.elapsed >= n.delay + n.duration) swapPop(ctx.blockerNudges, i);
  }
  for (let i = ctx.revealPops.length - 1; i >= 0; i--) {
    const p = ctx.revealPops[i]!;
    p.elapsed += dt;
    if (p.elapsed >= p.duration) swapPop(ctx.revealPops, i);
  }
  for (let i = ctx.shuffleTweens.length - 1; i >= 0; i--) {
    const st = ctx.shuffleTweens[i]!;
    st.elapsed += dt;
    if (st.elapsed >= st.delay + st.duration) swapPop(ctx.shuffleTweens, i);
  }
  for (let i = ctx.unblockPulses.length - 1; i >= 0; i--) {
    const up = ctx.unblockPulses[i]!;
    up.elapsed += dt;
    if (up.elapsed >= up.duration) swapPop(ctx.unblockPulses, i);
  }
  for (let i = ctx.vacatedBays.length - 1; i >= 0; i--) {
    const vb = ctx.vacatedBays[i]!;
    vb.elapsed += dt;
    if (vb.elapsed >= vb.duration) swapPop(ctx.vacatedBays, i);
  }
  for (let i = ctx.completionFlashes.length - 1; i >= 0; i--) {
    const cf = ctx.completionFlashes[i]!;
    cf.elapsed += dt;
    if (cf.elapsed >= cf.duration) swapPop(ctx.completionFlashes, i);
  }
}

export function spawnLotExhaustPuffFx(
  ctx: EngineFxContext,
  ex: ExitingVehicle,
  metrics?: ReturnType<typeof computeExitPathMetrics>
): void {
  if (ctx.reducedMotion) return;
  const { cols, rows } = ctx.level.config;
  const tail = sampleExitTailpipe(
    ex.bus,
    ex.progress,
    cols,
    rows,
    ctx.exitPads,
    ctx.gutterCells,
    metrics
  );
  const jx = (((ctx.simTickCount * 37 + ctx.exhaustPuffs.length * 13) % 100) / 100 - 0.5) * 0.28;
  const jy = (((ctx.simTickCount * 53 + ctx.exhaustPuffs.length * 29) % 100) / 100 - 0.5) * 0.28;

  ctx.exhaustPuffs.push({
    space: 'lot',
    x: tail.gx,
    y: tail.gy,
    vx: tail.rearX * 0.85 + jx,
    vy: tail.rearY * 0.85 + jy,
    age: 0,
    maxAge: 0.36,
    size: 4.5 + (ctx.exhaustPuffs.length % 3) * 1.4,
  });
}

export function spawnVehiclePopBurstFx(
  ctx: EngineFxContext,
  roadX: number,
  color: number
): void {
  if (ctx.reducedMotion) return;
  const nx = Math.max(0.06, Math.min(0.94, 0.08 + roadX * 0.84));
  const ny = 0.43;
  for (let i = 0; i < 9; i++) {
    const ang = -Math.PI * (0.15 + (i / 8) * 0.7);
    const spd = 0.14 + (i % 3) * 0.055;
    ctx.celebrationParticles.push({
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

export function spawnWinConfettiFx(ctx: EngineFxContext): void {
  if (ctx.reducedMotion) return;
  const paletteIds = Array.from(new Set(ctx.level.buses.map((b) => b.color)));
  const colors = paletteIds.length > 0 ? paletteIds : [1, 2, 3, 4, 6, 7];
  for (let i = 0; i < 42; i++) {
    const nx = 0.1 + ((i * 29) % 80) / 100;
    const ny = 0.36;
    const spread = ((i % 9) - 4) * 0.075;
    ctx.celebrationParticles.push({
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

export function spawnDrainParticlesFx(
  ctx: EngineFxContext,
  sandWidth: number,
  outX: Int16Array,
  outShade: Int8Array,
  v: RoadVehicle,
  sandNormX: number,
  clampedOffset: number,
  maxOffset: number,
  poppedCount: number
): void {
  if (ctx.particles.length >= 140) return;
  const maxSpawns = ctx.reducedMotion ? 4 : 11;
  const stride = Math.max(1, Math.ceil(poppedCount / maxSpawns));
  const streamAnchorX = Math.max(0.01, Math.min(0.99, sandNormX + clampedOffset));
  const particleMaxOffset = Math.min(0.042, maxOffset);
  const invW = 1 / Math.max(1, sandWidth - 1);

  for (let p = 0; p < poppedCount && ctx.particles.length < 140; p += stride) {
    const rawGx = outX[p]! * invW;
    const funnelX = Math.max(
      0.01,
      Math.min(
        0.99,
        Math.max(
          sandNormX - particleMaxOffset,
          Math.min(
            sandNormX + particleMaxOffset,
            Math.max(streamAnchorX - 0.014, Math.min(streamAnchorX + 0.014, rawGx))
          )
        )
      )
    );
    const grainShade = outShade[p]!;
    ctx.particles.push({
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

export function spawnHopperSplashesFx(
  ctx: EngineFxContext,
  outShade: Int8Array,
  v: RoadVehicle,
  poppedCount: number
): void {
  if (ctx.reducedMotion || ctx.hopperSplashes.length >= 88) return;
  const splashCount = Math.min(4, Math.ceil(poppedCount / 18));
  for (let s = 0; s < splashCount && ctx.hopperSplashes.length < 88; s++) {
    const salt = Math.imul(ctx.simTickCount + s * 17, 2654435761) >>> 0;
    const ang = (s / splashCount) * Math.PI * 2 + (salt % 628) * 0.01;
    const spd = 4.5 + (s % 4) * 2.4;
    const jitterX = (((salt >>> 8) % 100) / 100 - 0.5) * 2.6;
    const jitterY = (((salt >>> 16) % 100) / 100 - 0.5) * 1.5;
    const grainShade = outShade[(s * 7) % poppedCount]!;
    ctx.hopperSplashes.push({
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

export function updateEngineParticles(ctx: EngineFxContext, dt: number): void {
  for (let i = ctx.celebrationParticles.length - 1; i >= 0; i--) {
    const cp = ctx.celebrationParticles[i]!;
    cp.age += dt;
    cp.nx += cp.vx * dt;
    cp.ny += cp.vy * dt;
    cp.vy += 0.65 * dt;
    cp.rot += cp.vrot * dt;
    if (cp.age >= cp.maxAge) swapPop(ctx.celebrationParticles, i);
  }

  for (let i = ctx.exhaustPuffs.length - 1; i >= 0; i--) {
    const puff = ctx.exhaustPuffs[i]!;
    puff.age += dt;
    puff.x += puff.vx * dt;
    puff.y += puff.vy * dt;
    if (puff.age >= puff.maxAge) swapPop(ctx.exhaustPuffs, i);
  }

  for (let i = ctx.particles.length - 1; i >= 0; i--) {
    const pt = ctx.particles[i]!;
    pt.t += dt / pt.duration;
    if (pt.t >= 1) swapPop(ctx.particles, i);
  }

  for (let i = ctx.hopperSplashes.length - 1; i >= 0; i--) {
    const sp = ctx.hopperSplashes[i]!;
    sp.age += dt;
    sp.localX += sp.vx * dt;
    sp.localY += sp.vy * dt;
    sp.vy += 52 * dt;
    if (sp.age >= sp.maxAge) swapPop(ctx.hopperSplashes, i);
  }
}
