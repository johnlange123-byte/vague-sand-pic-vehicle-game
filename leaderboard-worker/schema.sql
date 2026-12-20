-- Experimental Wave 3 Global Leaderboard Schema (Cloudflare D1 / SQLite)
-- 14-day kill rule: drop/delete Worker + D1 if used <3x in 14 days.

CREATE TABLE IF NOT EXISTS scores (
  board_key TEXT NOT NULL,
  player_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  medal_tier INTEGER NOT NULL CHECK (medal_tier BETWEEN 1 AND 3),
  score INTEGER NOT NULL CHECK (score BETWEEN 10 AND 100),
  road_wraps INTEGER NOT NULL CHECK (road_wraps >= 0),
  blocked_taps INTEGER NOT NULL CHECK (blocked_taps >= 0),
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  extra_slots INTEGER NOT NULL CHECK (extra_slots BETWEEN 0 AND 2),
  lifts INTEGER NOT NULL CHECK (lifts >= 0),
  shuffles INTEGER NOT NULL CHECK (shuffles >= 0),
  undos INTEGER NOT NULL CHECK (undos >= 0),
  app_version TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board_key, player_id)
);

CREATE INDEX IF NOT EXISTS idx_scores_rank
  ON scores (board_key, medal_tier DESC, score DESC, road_wraps ASC, blocked_taps ASC, duration_ms ASC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_scores_player
  ON scores (player_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expires
  ON rate_limits (expires_at);
