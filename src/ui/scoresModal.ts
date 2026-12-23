import type { GameEngine } from '../game/engine';
import {
  CAMPAIGN_LEVEL_COUNT,
  formatUtcDateKey,
  getDailyLevel,
  getLevel,
  isDailyLevelId,
  listCampaignMeta,
} from '../game/levels';
import type { LevelDef, MedalTier, SaveData } from '../game/types';
import { el, formatMedalLabel, formatMedalShort, wireSegmentedGroup } from './domHelpers';
import {
  buildBoardKey,
  fetchLeaderboard,
  getPlayerPublicId,
  isLeaderboardConfigured,
  type LeaderboardFetchResult,
  type LeaderboardRow,
  type SubmitScoreResult,
} from './leaderboard';

export function formatRivalDelta(res: SubmitScoreResult): string {
  if (res.rank === 1) return 'Leading';
  const self = res.personalBest;
  const rival = res.rival;
  if (!self || !rival) return '';
  if (rival.medalTier > self.medalTier) {
    return `${formatMedalLabel(rival.medal)} needed for #${rival.rank}`;
  }
  if (rival.score > self.score) {
    return `+${rival.score - self.score} pts to #${rival.rank}`;
  }
  if (rival.roadWraps < self.roadWraps) {
    return `-${self.roadWraps - rival.roadWraps}w to #${rival.rank}`;
  }
  if (rival.blockedTaps < self.blockedTaps) {
    return `-${self.blockedTaps - rival.blockedTaps} blocked to #${rival.rank}`;
  }
  const secDiff = Math.max(1, Math.round((self.durationMs - rival.durationMs) / 1000));
  return `-${secDiff}s to #${rival.rank}`;
}

export interface ScoresControllerDeps {
  engine: GameEngine;
  getSave: () => SaveData;
  openModal: (modal: HTMLElement) => void;
  closeModal: (modal: HTMLElement) => void;
  loadAndStartLevel: (def: LevelDef) => void;
}

export function createScoresController(deps: ScoresControllerDeps) {
  const modalScores = el('modal-scores');
  const btnCloseScores = el<HTMLButtonElement>('btn-close-scores');
  const scoresSubtitle = el('scores-subtitle');
  const scoresPersonalView = el('scores-personal-view');
  const scoresDailyView = el('scores-daily-view');
  const scoresGlobalView = el('scores-global-view');
  const btnLbIronman = el<HTMLButtonElement>('btn-lb-ironman');
  const lbBoardTitle = el('lb-board-title');
  const lbBoardCount = el('lb-board-count');
  const lbContent = el('lb-content');
  const scoreCampaign = el('score-campaign');
  const scorePerfect = el('score-perfect');
  const scoreTotalPts = el('score-total-pts');
  const scoreFastest = el('score-fastest');
  const scoresList = el('scores-list');
  const dailyStreakVal = el('daily-streak-val');
  const dailyClearedVal = el('daily-cleared-val');
  const dailyScoresList = el('daily-scores-list');
  const btnScoresPlayDaily = el<HTMLButtonElement>('btn-scores-play-daily');

  let scoresTab: 'personal' | 'daily' | 'global' = 'personal';
  let lbScope: 'stage' | 'daily' = 'stage';
  let lbIronman = false;
  let lbFetchSeq = 0;

  function resolveGlobalBoardTarget(): { boardKey: string | null; label: string } {
    const imSuffix = lbIronman ? ' · IM' : '';
    if (lbScope === 'daily') {
      const today = formatUtcDateKey();
      return {
        boardKey: `daily:${today}${lbIronman ? ':ironman' : ''}`,
        label: `Daily ${today}${imSuffix}`,
      };
    }
    const key = buildBoardKey(deps.engine.level, lbIronman);
    if (!key) {
      return {
        boardKey: null,
        label: `${deps.engine.level.isCustom ? 'Custom photo' : `Endless #${deps.engine.level.id}`}${imSuffix}`,
      };
    }
    const baseLabel = deps.engine.level.dailyDate
      ? `Daily ${deps.engine.level.dailyDate}`
      : `Campaign #${deps.engine.level.id}`;
    return { boardKey: key, label: `${baseLabel}${imSuffix}` };
  }

  function renderLbMessage(message: string, showRetry = false): void {
    lbContent.textContent = '';
    const box = document.createElement('div');
    box.className = 'scores-future-note';
    const msg = document.createElement('span');
    msg.textContent = message;
    box.appendChild(msg);
    if (showRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn-secondary lb-retry-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', () => {
        void refreshGlobalLeaderboard();
      });
      box.appendChild(retryBtn);
    }
    lbContent.appendChild(box);
  }

  function createLbRowEl(row: LeaderboardRow, isSelf: boolean, isPinned: boolean): HTMLElement {
    const elRow = document.createElement('div');
    elRow.className = `lb-row${isSelf ? ' is-self' : ''}${isPinned ? ' is-pinned' : ''}`;

    const left = document.createElement('span');
    left.className = 'lb-row-left';
    const rankEl = document.createElement('span');
    rankEl.className = 'lb-rank';
    rankEl.textContent = `#${row.rank}`;
    const nameEl = document.createElement('span');
    nameEl.className = 'lb-name';
    nameEl.textContent = isPinned ? `${row.displayName} (You)` : row.displayName;
    left.append(rankEl, nameEl);

    const metricsEl = document.createElement('span');
    metricsEl.className = 'lb-metrics';
    const secs = Math.max(1, Math.round(row.durationMs / 1000));
    metricsEl.textContent = `${formatMedalShort(row.medal)} · ${row.score} · ${row.roadWraps}w · ${secs}s`;

    elRow.append(left, metricsEl);
    return elRow;
  }

  function renderLbData(res: LeaderboardFetchResult, selfPlayerId: string | null): void {
    lbContent.textContent = '';
    lbBoardCount.textContent =
      res.totalPlayers === 1 ? '1 player' : `${res.totalPlayers} players`;

    if (res.top.length === 0) {
      renderLbMessage('No scores posted yet — be the first!');
      return;
    }

    const list = document.createElement('div');
    list.className = 'lb-list';
    let selfInTop = false;
    for (const row of res.top) {
      const isSelf = Boolean(
        (selfPlayerId && row.playerId === selfPlayerId) ||
          (res.self && row.playerId === res.self.playerId)
      );
      if (isSelf) selfInTop = true;
      list.appendChild(createLbRowEl(row, isSelf, false));
    }
    if (res.self && !selfInTop) {
      list.appendChild(createLbRowEl(res.self, true, true));
    }
    lbContent.appendChild(list);
  }

  async function refreshGlobalLeaderboard(): Promise<void> {
    const seq = ++lbFetchSeq;
    const target = resolveGlobalBoardTarget();
    lbBoardTitle.textContent = target.label;
    lbBoardCount.textContent = '';

    if (!target.boardKey) {
      renderLbMessage('Global rankings cover Campaign #1–81 and Daily puzzles only.');
      return;
    }
    if (!isLeaderboardConfigured()) {
      renderLbMessage("Global leaderboard isn't connected yet. Scores stay local on this device.");
      return;
    }

    renderLbMessage('Loading rankings...');
    const [selfId, res] = await Promise.all([
      getPlayerPublicId(false),
      fetchLeaderboard(target.boardKey, 25),
    ]);
    if (seq !== lbFetchSeq) return;

    if (!res.ok) {
      if (res.errorKind === 'unconfigured') {
        renderLbMessage("Global leaderboard isn't connected yet. Scores stay local on this device.");
      } else if (res.errorKind === 'rate_limited') {
        renderLbMessage('Too many requests right now. Try again shortly.', true);
      } else {
        renderLbMessage("Couldn't reach leaderboard. Retry?", true);
      }
      return;
    }
    renderLbData(res, selfId);
  }

  function renderPersonalScoresList(): void {
    const save = deps.getSave();
    scoresList.textContent = '';
    const metaMap = new Map(listCampaignMeta().map((m) => [m.id, m.name]));
    const recordedIds = Array.from(
      new Set([
        ...save.completedLevels,
        ...Object.keys(save.bestMovesByLevel).map(Number),
        ...Object.keys(save.bestTimeByLevel).map(Number),
        ...Object.keys(save.bestScoreByLevel).map(Number),
      ])
    )
      .filter((id) => Number.isInteger(id) && id >= 1 && !isDailyLevelId(id))
      .sort((a, b) => a - b);

    if (recordedIds.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'scores-empty';
      empty.textContent = 'Clear a stage with zero assists for a 100 Gold score.';
      scoresList.appendChild(empty);
      return;
    }

    for (const id of recordedIds) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'score-row';
      const name = metaMap.get(id) ?? `Endless Mosaic #${id}`;
      const bestWraps = save.bestWrapsByLevel?.[id];
      const bestTime = save.bestTimeByLevel[id];
      const bestScore = save.bestScoreByLevel[id];
      const medal: MedalTier =
        save.bestMedalByLevel?.[id] ??
        (save.perfectLevels.includes(id) || (bestScore !== undefined && bestScore >= 100)
          ? 'gold'
          : 'bronze');
      const isIronman = Boolean(save.ironmanClearedLevels?.includes(id));

      const left = document.createElement('span');
      left.className = 'score-row-left';
      const idEl = document.createElement('span');
      idEl.className = 'score-row-id';
      idEl.textContent = `#${id}`;
      const nameEl = document.createElement('span');
      nameEl.className = 'score-row-name';
      nameEl.textContent = isIronman ? `${name} · IM` : name;
      left.append(idEl, nameEl);

      const right = document.createElement('span');
      right.className = 'score-row-right';
      const metricsEl = document.createElement('span');
      metricsEl.className = 'score-row-metrics';
      const parts: string[] = [];
      if (bestWraps !== undefined) parts.push(`${bestWraps}w`);
      if (bestTime !== undefined) parts.push(`${bestTime}s`);
      metricsEl.textContent = parts.join(' · ') || 'Cleared';
      right.appendChild(metricsEl);

      if (bestScore !== undefined) {
        const badge = document.createElement('span');
        badge.className =
          medal === 'gold'
            ? 'perfect-pill is-compact is-gold'
            : medal === 'silver'
              ? 'perfect-pill is-compact'
              : 'score-pts-badge';
        badge.textContent =
          medal === 'gold' ? `${bestScore} · Gold` : `${bestScore} pts`;
        right.appendChild(badge);
      }

      row.append(left, right);
      row.addEventListener('click', () => {
        deps.loadAndStartLevel(getLevel(id));
      });
      scoresList.appendChild(row);
    }
  }

  function renderDailyScoresList(): void {
    const save = deps.getSave();
    dailyScoresList.textContent = '';
    const entries = Object.entries(save.dailyBestByDate ?? {}).sort((a, b) =>
      b[0].localeCompare(a[0])
    );
    dailyStreakVal.textContent = `${save.dailyStreak?.count ?? 0}d`;
    dailyClearedVal.textContent = String(entries.length);

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'scores-empty';
      empty.textContent = "Play today's daily puzzle to start a streak.";
      dailyScoresList.appendChild(empty);
      return;
    }

    for (const [dateKey, entry] of entries) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'score-row';

      const left = document.createElement('span');
      left.className = 'score-row-left';
      const dateEl = document.createElement('span');
      dateEl.className = 'score-row-name';
      dateEl.textContent = entry.ironman ? `${dateKey} · IM` : dateKey;
      left.appendChild(dateEl);

      const right = document.createElement('span');
      right.className = 'score-row-right';
      const metricsEl = document.createElement('span');
      metricsEl.className = 'score-row-metrics';
      metricsEl.textContent = `${entry.wraps}w · ${entry.blockedTaps}b · ${entry.timeSec}s`;
      const badge = document.createElement('span');
      badge.className =
        entry.medal === 'gold'
          ? 'perfect-pill is-compact is-gold'
          : entry.medal === 'silver'
            ? 'perfect-pill is-compact'
            : 'score-pts-badge';
      badge.textContent = `${entry.score} · ${formatMedalLabel(entry.medal)}`;
      right.append(metricsEl, badge);

      row.append(left, right);
      row.addEventListener('click', () => {
        deps.loadAndStartLevel(getDailyLevel(dateKey));
      });
      dailyScoresList.appendChild(row);
    }
  }

  function renderScoresModal(): void {
    const save = deps.getSave();
    const personalActive = scoresTab === 'personal';
    const dailyActive = scoresTab === 'daily';
    const globalActive = scoresTab === 'global';
    scoresPersonalView.hidden = !personalActive;
    scoresDailyView.hidden = !dailyActive;
    scoresGlobalView.hidden = !globalActive;

    const clearedCampaign = save.completedLevels.filter(
      (id) => id >= 1 && id <= CAMPAIGN_LEVEL_COUNT
    ).length;
    const goldCampaign = save.completedLevels.filter((id) => {
      if (id < 1 || id > CAMPAIGN_LEVEL_COUNT) return false;
      const m = save.bestMedalByLevel?.[id];
      return m === 'gold' || (!m && save.perfectLevels.includes(id));
    }).length;
    const totalScore = Object.values(save.bestScoreByLevel).reduce((sum, v) => sum + v, 0);

    scoreCampaign.textContent = `${clearedCampaign} / ${CAMPAIGN_LEVEL_COUNT}`;
    scorePerfect.textContent = String(goldCampaign);
    scorePerfect.classList.toggle('is-perfect', goldCampaign > 0);
    scoreTotalPts.textContent = String(totalScore);

    const times = Object.values(save.bestTimeByLevel).filter((t) => t > 0);
    scoreFastest.textContent = times.length > 0 ? `${Math.min(...times)}s` : '—';

    if (personalActive) {
      if (save.highestEndlessCleared > CAMPAIGN_LEVEL_COUNT) {
        scoresSubtitle.textContent = `Best endless mosaic: #${save.highestEndlessCleared} · Total clears: ${save.totalLevelsCleared}`;
        scoresSubtitle.hidden = false;
      } else if (save.totalLevelsCleared > 0) {
        scoresSubtitle.textContent = `Total clears: ${save.totalLevelsCleared}`;
        scoresSubtitle.hidden = false;
      } else {
        scoresSubtitle.hidden = true;
      }
      renderPersonalScoresList();
    } else if (dailyActive) {
      scoresSubtitle.hidden = true;
      renderDailyScoresList();
    } else {
      scoresSubtitle.hidden = true;
      void refreshGlobalLeaderboard();
    }
  }

  btnScoresPlayDaily.addEventListener('click', () => {
    deps.loadAndStartLevel(getDailyLevel());
  });
  wireSegmentedGroup('scores-tab-seg', 'tab', (val) => {
    scoresTab = val === 'daily' ? 'daily' : val === 'global' ? 'global' : 'personal';
    renderScoresModal();
  });
  wireSegmentedGroup('lb-scope-seg', 'scope', (val) => {
    lbScope = val === 'daily' ? 'daily' : 'stage';
    void refreshGlobalLeaderboard();
  });
  btnLbIronman.addEventListener('click', () => {
    lbIronman = !lbIronman;
    btnLbIronman.setAttribute('aria-pressed', String(lbIronman));
    void refreshGlobalLeaderboard();
  });
  btnCloseScores.addEventListener('click', () => {
    deps.closeModal(modalScores);
  });
  modalScores.addEventListener('click', (e) => {
    if (e.target === modalScores) deps.closeModal(modalScores);
  });

  return {
    modalScores,
    openScoresModal: () => {
      renderScoresModal();
      deps.openModal(modalScores);
    },
  };
}
