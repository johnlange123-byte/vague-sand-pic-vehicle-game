export type Dir = 'N' | 'S' | 'E' | 'W';

export type SandColorId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const PALETTE_COUNT = 7;

export const SAVE_SCHEMA_VERSION = 2;

export const SCORE_PENALTIES = {
  extraSlot: 25,
  lift: 15,
  shuffle: 10,
  undo: 5,
  minScore: 10,
} as const;

export const DAILY_LEVEL_ID_BASE = 1_000_000;

export const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type MedalTier = 'none' | 'bronze' | 'silver' | 'gold';

export type BoardKey = string;

export type DifficultyTag = 'chill' | 'standard' | 'tight' | 'boss';

export interface RunAssists {
  extraSlots: number;
  lifts: number;
  shuffles: number;
  undos: number;
}

export interface RunMetrics {
  blockedTaps: number;
  roadFullTaps: number;
  roadWraps: number;
  assists: RunAssists;
  medal: MedalTier;
  score: number;
  durationMs: number;
  ironman: boolean;
  parWraps: number;
  parTimeSec: number;
  boardKey?: BoardKey;
  comboMax?: number;
}

export interface DailyBestEntry {
  score: number;
  medal: MedalTier;
  wraps: number;
  blockedTaps: number;
  timeSec: number;
  ironman: boolean;
}

export interface DailyStreakState {
  count: number;
  lastDate: string;
}

export type VehicleKind = 'car' | 'pickup' | 'bus';

export type GameStatus = 'playing' | 'won' | 'gridlocked';

export type ChapterName =
  | 'Coastal'
  | 'Nature & Play'
  | 'Gallery'
  | 'Mega Lots'
  | 'Master Lots'
  | 'Grand Lots'
  | 'Colossus Lots'
  | 'Botanicals'
  | 'Night Markets';

export interface ColorDef {
  id: number; // 1..7
  name: string;
  hex: string;
  lightHex: string;
  darkHex: string;
  inkHex: string;
  rgb: readonly [number, number, number];
}

export interface Bus {
  id: string;
  x: number; // grid column (0-based top-left)
  y: number; // grid row (0-based top-left)
  length: 2 | 3;
  dir: Dir;
  color: number; // 1..7
  capacity: number; // exact grain capacity
  kind: VehicleKind;
  hidden?: boolean;
}

export interface ExitingVehicle {
  bus: Bus;
  mode: 'drive' | 'lift';
  progress: number; // 0..1
  duration: number; // seconds
  distanceCells: number;
  lastPuffProgress: number;
}

export interface RoadVehicle {
  id: string;
  bus: Bus;
  roadX: number; // normalized road coordinate (0..1 spans sand basin)
  speed: number; // road widths per second
  filled: number;
  displayFilled: number; // smoothly tweened fill for fluid hopper & % gauge
  completed: boolean;
  laneProgress: number; // 0 = upper sand lane, 1 = lower passing lane
  vacuumTimer: number;
  pourStrength: number; // 0..1 active vertical sand waterfall intensity
  pourOffsetX: number; // smoothed normalized X offset of drain stream within hopper mouth
  completePopTimer: number;
  turboPuffTimer: number;
}

export interface ExhaustPuff {
  space: 'lot' | 'road';
  x: number; // lot grid x OR roadX
  y: number; // lot grid y OR normalized road vertical fraction (0..1)
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size: number;
}

export interface GrainParticle {
  sx: number; // normalized sand x (0..1)
  sy: number; // normalized sand y (0..1)
  targetVehicleId: string;
  fallbackTx: number; // normalized road x fallback if vehicle despawns
  t: number; // 0..1
  duration: number;
  color: number;
  size: number;
  arcOffset: number; // subtle horizontal scatter in px
  shadeDelta: number; // subtle per-grain mineral tone variation
}

export interface HopperSplash {
  vehicleId: string;
  localX: number; // px offset from hopper landing point along road X
  localY: number; // px offset across road Y
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  color: number;
  size: number;
  shadeDelta: number;
}

export interface CelebrationParticle {
  nx: number; // normalized stage x (0..1)
  ny: number; // normalized stage y (0..1)
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  color: number;
  size: number;
  rot: number;
  vrot: number;
}

export interface BlockedBump {
  busId: string;
  dir: Dir;
  elapsed: number;
  duration: number;
}

export interface BlockerNudge {
  busId: string;
  dir: Dir;
  delay: number;
  elapsed: number;
  duration: number;
}

export interface RevealPop {
  busId: string;
  elapsed: number;
  duration: number;
}

export interface ShuffleTween {
  busId: string;
  fromColor: number;
  fromKind: VehicleKind;
  delay: number;
  elapsed: number;
  duration: number;
}

export interface UnblockPulse {
  busId: string;
  elapsed: number;
  duration: number;
}

export interface VacatedBay {
  x: number;
  y: number;
  length: 2 | 3;
  dir: Dir;
  color: number;
  elapsed: number;
  duration: number;
}

export interface CompletionFlash {
  roadX: number;
  laneProgress: number;
  color: number;
  elapsed: number;
  duration: number;
}

export interface LevelScoreResult {
  score: number;
  perfect: boolean;
  extraSlotsUsed: number;
  medal?: MedalTier;
  assists?: RunAssists;
}

export interface LevelConfig {
  cols: number;
  rows: number;
  colorCount: number;
  maxDockSlots: number;
}

export interface LevelDef {
  id: number;
  name: string;
  chapter?: ChapterName;
  isCustom?: boolean;
  width: number;
  height: number;
  sandCells: Uint8Array;
  buses: Bus[];
  config: LevelConfig;
  parWraps?: number;
  parTimeSec?: number;
  isBoss?: boolean;
  dailyDate?: string;
  boardKey?: BoardKey;
  difficultyTag?: DifficultyTag;
}

export interface BoosterCounts {
  lift: number;
  extraSlot: number;
  shuffle: number;
}

export interface GameSnapshot {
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
  medal: MedalTier;
  combo: number;
  comboMax: number;
  ironman: boolean;
  parWraps: number;
  parTimeSec: number;
  dailyDate?: string;
  boardKey?: BoardKey;
  isBoardCleared: boolean;
  hasWonCommitted: boolean;
}

export interface SavedRunState {
  schemaVersion?: number;
  levelId: number;
  width: number;
  height: number;
  sandRle: string;
  parkedBuses: Bus[];
  exitingVehicles: ExitingVehicle[];
  roadVehicles: RoadVehicle[];
  boosters: BoosterCounts;
  maxRoadSlots: number;
  extraSlotsUsed: number;
  moves: number;
  elapsedSeconds: number;
  initialGrains: number;
  ironman?: boolean;
  dailyDate?: string;
  boardKey?: BoardKey;
  blockedTaps?: number;
  roadFullTaps?: number;
  roadWraps?: number;
  assists?: RunAssists;
  combo?: number;
  comboMax?: number;
  runSeed?: number;
}

export interface SaveData {
  schemaVersion?: number;
  highestUnlocked: number;
  completedLevels: number[];
  perfectLevels: number[];
  hapticsEnabled: boolean;
  iosHapticsEnabled: boolean;
  reducedMotion: boolean;
  colorblindMarks?: boolean;
  ironmanMode?: boolean;
  bestMovesByLevel: Record<number, number>;
  bestTimeByLevel: Record<number, number>;
  bestScoreByLevel: Record<number, number>;
  bestMedalByLevel?: Record<number, MedalTier>;
  bestWrapsByLevel?: Record<number, number>;
  bestBlockedByLevel?: Record<number, number>;
  ironmanClearedLevels?: number[];
  dailyBestByDate?: Record<string, DailyBestEntry>;
  dailyStreak?: DailyStreakState;
  puristStreak?: number;
  playerDisplayName?: string;
  totalLevelsCleared: number;
  highestEndlessCleared: number;
  currentLevelId?: number;
  updatedAt?: number;
}
