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
import { el, formatMedalLabel, getPreviousUtcDateKey, wireSegmentedGroup } from './domHelpers';
import { getActiveDailyStreakCount } from './storage';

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
  const scoreCampaign = el('score-campaign');
  const scorePerfect = el('score-perfect');
  const scoreTotalPts = el('score-total-pts');
  const scoreFastest = el('score-fastest');
  const scoresList = el('scores-list');
  const dailyStreakVal = el('daily-streak-val');
  const dailyClearedVal = el('daily-cleared-val');
  const dailyScoresList = el('daily-scores-list');
  const btnScoresPlayDaily = el<HTMLButtonElement>('btn-scores-play-daily');

  let scoresTab: 'personal' | 'daily' = 'personal';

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
    const today = formatUtcDateKey();
    const activeStreak = getActiveDailyStreakCount(save.dailyStreak, today, getPreviousUtcDateKey(today));
    dailyStreakVal.textContent = `${activeStreak}d`;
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
    scoresPersonalView.hidden = !personalActive;
    scoresDailyView.hidden = !dailyActive;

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
    } else {
      scoresSubtitle.hidden = true;
      renderDailyScoresList();
    }
  }

  btnScoresPlayDaily.addEventListener('click', () => {
    deps.loadAndStartLevel(getDailyLevel());
  });
  wireSegmentedGroup('scores-tab-seg', 'tab', (val) => {
    scoresTab = val === 'daily' ? 'daily' : 'personal';
    renderScoresModal();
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
