import { getState } from '../store.js';
import { findStreamForEspnEvent } from '../api.js';
import {
  escapeHtml,
  renderTeamLogo,
  formatEventKickoff,
  formatDayHeading
} from '../ui.js';

function formatShortGameDate(isoDate, timeValid) {
  if (!isoDate) return '';
  const heading = formatDayHeading(isoDate, { timeValid: timeValid !== false });
  const time = formatEventKickoff({ date: isoDate, timeValid: timeValid !== false });
  return `${heading} · ${time}`;
}

function getAllSearchEvents(state) {
  return [...(state.liveEvents || []), ...(state.scoreboardEvents || [])];
}

function nodeMatchesSearch(node, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || !node) return null;
  const hay = [
    node.bowlName,
    node.roundLabel,
    node.venueLabel,
    node.venueLocation,
    node.broadcast,
    node.topTeam?.displayName,
    node.topTeam?.shortName,
    node.topTeam?.abbreviation,
    node.bottomTeam?.displayName,
    node.bottomTeam?.shortName,
    node.bottomTeam?.abbreviation
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function renderSeedTeamRow(slotTeam, { slotRole = '' } = {}) {
  const roleAttr = slotRole ? ` data-slot-role="${escapeHtml(slotRole)}"` : '';
  const targetClass = slotRole === 'advancing' ? ' is-advancing-target' : '';
  const seedBadge = slotTeam.seed
    ? `<span class="bracket-seed-pill${slotTeam.seed <= 4 ? ' top-4' : ''}">${slotTeam.seed}</span>`
    : `<span class="bracket-seed-pill tbd">—</span>`;

  if (slotTeam.isTBD) {
    return `
      <div class="bracket-team-row is-tbd${targetClass}"${roleAttr}>
        <div class="bracket-team-left">
          ${seedBadge}
          <span class="bracket-tbd-emblem">
            <span class="material-symbols-rounded" style="font-size:15px;">help_outline</span>
          </span>
          <div class="bracket-team-text">
            <span class="bracket-team-name muted">${escapeHtml(slotTeam.shortName || 'TBD')}</span>
          </div>
        </div>
        <div class="bracket-team-right">
          <span class="bracket-team-score muted">—</span>
        </div>
      </div>
    `;
  }

  const rowClass = slotTeam.winner ? ' is-winner' : slotTeam.eliminated ? ' is-eliminated' : '';
  const logoHtml = renderTeamLogo(slotTeam, { size: 'sm' });
  const scoreDisplay =
    slotTeam.score !== '' && slotTeam.score !== undefined
      ? escapeHtml(slotTeam.score)
      : escapeHtml(slotTeam.overallRecord || '');

  return `
    <div class="bracket-team-row${rowClass}${targetClass}"${roleAttr}>
      <div class="bracket-team-left">
        ${seedBadge}
        ${logoHtml}
        <div class="bracket-team-text">
          <span
            class="bracket-team-name team-page-link"
            data-team-id="${escapeHtml(slotTeam.id)}"
            role="link"
            tabindex="0"
            title="Open ${escapeHtml(slotTeam.displayName)} team page"
          >${escapeHtml(slotTeam.shortName)}</span>
          ${
            slotTeam.overallRecord && slotTeam.score !== ''
              ? `<span class="bracket-team-record">${escapeHtml(slotTeam.overallRecord)}</span>`
              : ''
          }
        </div>
      </div>
      <div class="bracket-team-right">
        <span class="bracket-team-score tabular">${scoreDisplay || '—'}</span>
      </div>
    </div>
  `;
}

let activeBracketResizeObserver = null;

function buildSteppedConnectorPath(x1, y1, x2, y2, maxRadius = 10) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (Math.abs(dy) < 1) {
    const midY = Math.round(((y1 + y2) / 2) * 10) / 10;
    return `M ${x1.toFixed(1)} ${midY} H ${x2.toFixed(1)}`;
  }
  const midX = x1 + dx / 2;
  const r = Math.min(maxRadius, Math.abs(dx) / 2.2, Math.abs(dy) / 2);
  const dir = dy > 0 ? 1 : -1;
  return [
    `M ${x1.toFixed(1)} ${y1.toFixed(1)}`,
    `H ${(midX - r).toFixed(1)}`,
    `Q ${midX.toFixed(1)} ${y1.toFixed(1)} ${midX.toFixed(1)} ${(y1 + dir * r).toFixed(1)}`,
    `V ${(y2 - dir * r).toFixed(1)}`,
    `Q ${midX.toFixed(1)} ${y2.toFixed(1)} ${(midX + r).toFixed(1)} ${y2.toFixed(1)}`,
    `H ${x2.toFixed(1)}`
  ].join(' ');
}

function drawPlayoffBracketConnectors(container) {
  const bodyEl = container.querySelector('.bracket-tree-body');
  const svgEl = container.querySelector('#bracket-connectors-svg');
  if (!bodyEl || !svgEl) return;

  const bodyRect = bodyEl.getBoundingClientRect();
  const width = Math.max(1, bodyEl.scrollWidth || bodyRect.width);
  const height = Math.max(1, bodyEl.scrollHeight || bodyRect.height);
  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));

  const edges = [
    { from: 'fr-q1', to: 'qf-q1', role: 'advancing' },
    { from: 'fr-q2', to: 'qf-q2', role: 'advancing' },
    { from: 'fr-q3', to: 'qf-q3', role: 'advancing' },
    { from: 'fr-q4', to: 'qf-q4', role: 'advancing' },
    { from: 'qf-q1', to: 'sf1', role: 'top' },
    { from: 'qf-q2', to: 'sf1', role: 'bottom' },
    { from: 'qf-q3', to: 'sf2', role: 'top' },
    { from: 'qf-q4', to: 'sf2', role: 'bottom' },
    { from: 'sf1', to: 'championship', role: 'top' },
    { from: 'sf2', to: 'championship', role: 'bottom' }
  ];

  const svgParts = [];
  edges.forEach(({ from, to, role }) => {
    const fromCard = bodyEl.querySelector(`[data-bracket-slot="${from}"]`);
    const toCard = bodyEl.querySelector(`[data-bracket-slot="${to}"]`);
    if (!fromCard || !toCard) return;

    const toRow =
      toCard.querySelector(`[data-slot-role="${role}"]`) ||
      toCard.querySelector('.bracket-team-row');
    if (!toRow) return;

    const fromRect = fromCard.getBoundingClientRect();
    const toCardRect = toCard.getBoundingClientRect();
    const toRowRect = toRow.getBoundingClientRect();

    const x1 = fromRect.right - bodyRect.left;
    const y1 = fromRect.top + fromRect.height / 2 - bodyRect.top;
    const x2 = toCardRect.left - bodyRect.left;
    const y2 = toRowRect.top + toRowRect.height / 2 - bodyRect.top;
    const decided = Boolean(fromCard.querySelector('.bracket-team-row.is-winner'));
    const cls = decided ? ' is-decided' : '';
    const d = buildSteppedConnectorPath(x1, y1, x2, y2, role === 'advancing' ? 8 : 10);

    svgParts.push(`<path class="bracket-connector-path${cls}" d="${d}" />`);
    svgParts.push(`<circle class="bracket-connector-dot${cls}" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="3" />`);
  });

  svgEl.innerHTML = svgParts.join('');
}

function renderBracketGameCard(node, state, { isChampionship = false } = {}) {
  const hasEvent = Boolean(node?.eventId);
  const isLive = node.state === 'in';
  const isPost = node.state === 'post' || node.completed;
  const searchMatch = nodeMatchesSearch(node, state.searchQuery);
  const searchClass =
    searchMatch === true ? ' is-search-match' : searchMatch === false ? ' is-search-dimmed' : '';

  const matchedStream = node.event ? findStreamForEspnEvent(node.event, state) : null;
  const whenLabel = isLive
    ? node.statusDetail || 'LIVE'
    : isPost
      ? node.statusDetail || 'Final'
      : node.dateLabelOverride
        ? node.dateLabelOverride
        : node.date
          ? formatShortGameDate(node.date, node.timeValid)
          : 'Schedule TBD';

  const cardClasses = [
    'md-card',
    'bracket-game-card',
    isChampionship ? 'is-championship' : '',
    isLive ? 'is-live' : '',
    hasEvent ? 'is-clickable' : '',
    searchClass.trim()
  ]
    .filter(Boolean)
    .join(' ');

  const isQuarterfinal = node.roundKey === 'quarterfinals';
  const topRole = isQuarterfinal ? 'bye' : 'top';
  const bottomRole = isQuarterfinal ? 'advancing' : 'bottom';

  return `
    <article
      class="${cardClasses}"
      data-bracket-slot="${escapeHtml(node.slotKey || '')}"
      ${
        hasEvent
          ? `data-bracket-event-id="${escapeHtml(node.eventId)}" data-bracket-title="${escapeHtml(node.bowlName)}" role="button" tabindex="0" title="Click to open Game Center for ${escapeHtml(node.bowlName)}"`
          : ''
      }
    >
      <header class="bracket-card-header">
        <div class="bracket-bowl-meta">
          <span class="bracket-bowl-name" title="${escapeHtml(node.bowlName)}">${escapeHtml(node.bowlName)}</span>
          <span class="bracket-when-line${isLive ? ' is-live' : ''}">${escapeHtml(whenLabel)}</span>
        </div>
      </header>

      <div class="bracket-card-teams">
        ${renderSeedTeamRow(node.topTeam, { slotRole: topRole })}
        ${renderSeedTeamRow(node.bottomTeam, { slotRole: bottomRole })}
      </div>

      <footer class="bracket-card-footer">
        <span class="bracket-venue-text" title="${escapeHtml(node.venueLabel || node.venueLocation || '')}">
          ${escapeHtml(node.venueLabel || node.venueLocation || 'Campus Site / TBD')}
        </span>
        <div class="bracket-card-actions">
          ${
            matchedStream && node.eventId
              ? `<button class="watch-stream-link bracket-watch-btn" type="button" data-watch-event="${escapeHtml(node.eventId)}" data-watch-stream-id="${escapeHtml(matchedStream.id)}" data-watch-stream-source="${escapeHtml(matchedStream.source || '')}" title="Watch live stream">
                  <span class="material-symbols-rounded" style="font-size:13px;">live_tv</span>
                  Watch
                </button>`
              : ''
          }
          ${
            hasEvent
              ? `<span class="bracket-gc-hint">
                  Game Center
                  <span class="material-symbols-rounded" style="font-size:13px;">open_in_new</span>
                </span>`
              : ''
          }
        </div>
      </footer>
    </article>
  `;
}

function renderChampionBanner(data) {
  const champ = data.champion;
  if (!champ) return '';
  const cg = data.championship;
  const scoreSummary =
    cg?.topTeam?.score !== '' && cg?.bottomTeam?.score !== ''
      ? `${cg.topTeam.shortName} ${cg.topTeam.score} – ${cg.bottomTeam.score} ${cg.bottomTeam.shortName}`
      : '';

  return `
    <section class="md-card playoffs-champion-banner">
      <div class="playoffs-champion-left">
        <div class="playoffs-trophy-badge">
          <span class="material-symbols-rounded icon-filled" style="font-size:28px;">emoji_events</span>
        </div>
        ${renderTeamLogo(champ, { size: 'lg' })}
        <div>
          <span class="playoffs-champ-kicker">${escapeHtml(String(data.seasonYear))} CFP NATIONAL CHAMPION</span>
          <h3 class="playoffs-champ-title">
            <span class="team-page-link" data-team-id="${escapeHtml(champ.id)}" role="link" tabindex="0">
              ${escapeHtml(champ.displayName)}
            </span>
          </h3>
          <div class="muted" style="font-size:13px;">
            ${champ.seed ? `Seed #${champ.seed} · ` : ''}${escapeHtml(scoreSummary || cg?.bowlName || '')}
          </div>
        </div>
      </div>
      ${
        cg?.eventId
          ? `<button class="md-btn md-btn-filled" type="button" data-bracket-event-id="${escapeHtml(cg.eventId)}" data-bracket-title="${escapeHtml(cg.bowlName)}">
              <span class="material-symbols-rounded" style="font-size:18px;">analytics</span>
              Championship Game Center
            </button>`
          : ''
      }
    </section>
  `;
}

function renderSelectionNoticeBanner(data) {
  if (data.teamsSelected) return '';
  return `
    <section class="md-card playoffs-pending-banner">
      <div class="playoffs-pending-left">
        <span class="material-symbols-rounded" style="font-size:26px;color:var(--md-sys-color-primary);">event_upcoming</span>
        <div>
          <h3 style="margin:0 0 3px;font-size:15px;">Awaiting Selection Sunday (${escapeHtml(String(data.seasonYear))} Field)</h3>
          <p class="muted" style="margin:0;font-size:13px;line-height:1.45;">
            First-round dates and the National Championship site are set. Official 12-team seeds, campus matchups, and New Year's Six Quarterfinal &amp; Semifinal bowl/venue assignments will populate automatically after Selection Sunday — or browse the completed 2025 or 2024 brackets.
          </p>
        </div>
      </div>
      <div class="playoffs-pending-actions">
        <button class="md-btn md-btn-tonal" type="button" id="playoffs-view-cfp-rankings-btn">
          <span class="material-symbols-rounded" style="font-size:17px;">military_tech</span>
          CFP Rankings
        </button>
        <button class="md-btn md-btn-outlined" type="button" data-jump-playoff-season="2025">
          View 2025 Bracket
        </button>
      </div>
    </section>
  `;
}

function renderSeededFieldGrid(data) {
  if (!data.teamsSelected || !Array.isArray(data.seededField) || data.seededField.length === 0) {
    return '';
  }
  return `
    <section class="md-card playoffs-field-card">
      <header class="playoffs-field-header">
        <div>
          <h3 class="section-heading" style="margin-bottom:2px;">12-Team Playoff Seeded Field</h3>
          <div class="muted" style="font-size:12px;">Seeds #1–#4 receive First-Round Byes into the Quarterfinals · Click any team to view its Team Page</div>
        </div>
      </header>
      <div class="playoffs-field-grid">
        ${data.seededField
          .map(({ seed, team, hasBye, status }) => {
            const statusText =
              status === 'champion' ? 'Champion' : status === 'eliminated' ? 'Eliminated' : 'Active';
            return `
              <div
                class="playoffs-seed-tile team-page-link ${status}"
                data-team-id="${escapeHtml(team.id)}"
                role="link"
                tabindex="0"
                title="Open ${escapeHtml(team.displayName)} team page"
              >
                <span class="bracket-seed-pill${seed <= 4 ? ' top-4' : ''}">${seed <= 16 ? seed : '—'}</span>
                ${renderTeamLogo(team, { size: 'sm' })}
                <div class="playoffs-seed-tile-meta">
                  <span class="playoffs-seed-tile-name">${escapeHtml(team.shortName)}</span>
                  <span class="playoffs-seed-tile-sub">
                    ${team.overallRecord ? `${escapeHtml(team.overallRecord)} · ` : ''}${hasBye ? '1st-Rd Bye' : statusText}
                  </span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}

export function renderPlayoffsView(container, callbacks) {
  const state = getState();
  const {
    currentSeasonYear,
    playoffsSeason,
    playoffsData,
    playoffsLoading,
    playoffsError
  } = state;

  const baseYear = Math.max(Number(currentSeasonYear || new Date().getFullYear()), 2026);
  const activeSeason = Number(playoffsSeason || playoffsData?.seasonYear || baseYear);
  const seasonOptions = Array.from(new Set([baseYear, 2025, 2024, activeSeason]))
    .filter((y) => y >= 2024)
    .sort((a, b) => b - a);

  const statusPillText = !playoffsData
    ? 'Loading Bracket'
    : playoffsData.champion
      ? `Champion: ${playoffsData.champion.shortName}`
      : playoffsData.liveCount > 0
        ? `${playoffsData.liveCount} Live`
        : playoffsData.teamsSelected
          ? `${playoffsData.completedCount}/${playoffsData.totalGames || 11} Played`
          : 'Awaiting Selection Sunday';

  const statusPillClass = playoffsData?.liveCount > 0
    ? 'live'
    : playoffsData?.champion
      ? 'win'
      : playoffsData?.teamsSelected
        ? 'post'
        : 'pre';

  container.innerHTML = `
    <section class="md-card md-card-filled playoffs-controls-card">
      <div class="controls-top-row">
        <div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <h2 class="section-heading" style="margin:0;">College Football Playoff Bracket</h2>
            <span class="status-pill ${statusPillClass}">${escapeHtml(statusPillText)}</span>
          </div>
          <div class="muted" style="font-size:12px;margin-top:3px;">
            ${escapeHtml(String(activeSeason))} 12-Team Format · Click any matchup to open Game Center or any team to view its Team Page
          </div>
        </div>

        <div class="rankings-controls-right">
          <button class="md-btn md-btn-tonal" type="button" id="playoffs-cfp-rankings-btn" style="height:36px;padding:0 14px;">
            <span class="material-symbols-rounded" style="font-size:17px;">military_tech</span>
            CFP Rankings
          </button>
          <select class="md-select" id="playoffs-season-select" aria-label="Playoff season">
            ${seasonOptions
              .map(
                (yr) => `<option value="${yr}"${yr === activeSeason ? ' selected' : ''}>${yr} Season</option>`
              )
              .join('')}
          </select>
        </div>
      </div>

      <div class="playoffs-round-jumps" role="navigation" aria-label="Jump to Playoff Round">
        <button class="filter-chip" type="button" data-bracket-jump="firstRound">First Round (4)</button>
        <button class="filter-chip" type="button" data-bracket-jump="quarterfinals">Quarterfinals (4)</button>
        <button class="filter-chip" type="button" data-bracket-jump="semifinals">Semifinals (2)</button>
        <button class="filter-chip" type="button" data-bracket-jump="championship">National Championship (1)</button>
      </div>
    </section>

    ${
      playoffsLoading && !playoffsData
        ? `
      <div class="playoffs-loading-grid">
        <div class="skeleton" style="height:460px;border-radius:16px;"></div>
      </div>
    `
        : playoffsError && !playoffsData
          ? `
      <div class="md-card empty-state-card">
        <span class="material-symbols-rounded">cloud_off</span>
        <p class="empty-state-title">Unable to load Playoff Bracket</p>
        <p class="empty-state-desc">${escapeHtml(playoffsError)}</p>
        <button class="md-btn md-btn-filled" type="button" id="playoffs-retry-btn">Retry</button>
      </div>
    `
          : playoffsData
            ? `
      ${renderChampionBanner(playoffsData)}
      ${renderSelectionNoticeBanner(playoffsData)}

      <section class="md-card playoffs-bracket-shell${playoffsLoading ? ' is-loading' : ''}">
        <div class="playoffs-bracket-scroll" id="playoffs-bracket-scroll">
          <div class="playoffs-bracket-tree">
            <div class="bracket-round-headers">
              <div class="bracket-round-hdr" data-round-col="firstRound">
                <span>First Round</span>
                <small>Campus Sites · Dec 18–20</small>
              </div>
              <div class="bracket-round-hdr" data-round-col="quarterfinals">
                <span>Quarterfinals</span>
                <small>New Year's Six Bowls</small>
              </div>
              <div class="bracket-round-hdr" data-round-col="semifinals">
                <span>Semifinals</span>
                <small>Bowl Semifinals</small>
              </div>
              <div class="bracket-round-hdr" data-round-col="championship">
                <span>National Championship</span>
                <small>Title Game</small>
              </div>
            </div>

            <div class="bracket-tree-body">
              <svg class="bracket-connectors-svg" id="bracket-connectors-svg" aria-hidden="true"></svg>
              <div class="bracket-halves-col">
                <div class="bracket-half-row">
                  <div class="bracket-quadrants-pair">
                    <div class="bracket-match-row">
                      <div class="bracket-slot bracket-slot-fr">
                        ${renderBracketGameCard(playoffsData.firstRound.q1, state)}
                      </div>
                      <div class="bracket-slot bracket-slot-qf">
                        ${renderBracketGameCard(playoffsData.quarterfinals.q1, state)}
                      </div>
                    </div>
                    <div class="bracket-match-row">
                      <div class="bracket-slot bracket-slot-fr">
                        ${renderBracketGameCard(playoffsData.firstRound.q2, state)}
                      </div>
                      <div class="bracket-slot bracket-slot-qf">
                        ${renderBracketGameCard(playoffsData.quarterfinals.q2, state)}
                      </div>
                    </div>
                  </div>
                  <div class="bracket-slot bracket-slot-sf">
                    ${renderBracketGameCard(playoffsData.semifinals.sf1, state)}
                  </div>
                </div>

                <div class="bracket-half-row">
                  <div class="bracket-quadrants-pair">
                    <div class="bracket-match-row">
                      <div class="bracket-slot bracket-slot-fr">
                        ${renderBracketGameCard(playoffsData.firstRound.q3, state)}
                      </div>
                      <div class="bracket-slot bracket-slot-qf">
                        ${renderBracketGameCard(playoffsData.quarterfinals.q3, state)}
                      </div>
                    </div>
                    <div class="bracket-match-row">
                      <div class="bracket-slot bracket-slot-fr">
                        ${renderBracketGameCard(playoffsData.firstRound.q4, state)}
                      </div>
                      <div class="bracket-slot bracket-slot-qf">
                        ${renderBracketGameCard(playoffsData.quarterfinals.q4, state)}
                      </div>
                    </div>
                  </div>
                  <div class="bracket-slot bracket-slot-sf">
                    ${renderBracketGameCard(playoffsData.semifinals.sf2, state)}
                  </div>
                </div>
              </div>

              <div class="bracket-champ-col">
                <div class="bracket-slot bracket-slot-champ">
                  ${renderBracketGameCard(playoffsData.championship, state, { isChampionship: true })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      ${renderSeededFieldGrid(playoffsData)}
    `
            : ''
    }
  `;

  // Season dropdown
  const seasonSelect = container.querySelector('#playoffs-season-select');
  if (seasonSelect) {
    seasonSelect.addEventListener('change', () => {
      const yr = Number(seasonSelect.value);
      if (yr) callbacks.onChangeSeason(yr);
    });
  }

  // View CFP Rankings buttons
  container.querySelectorAll('#playoffs-cfp-rankings-btn, #playoffs-view-cfp-rankings-btn').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onOpenRankings());
  });

  // Quick season jump buttons (e.g. View 2025 Bracket)
  container.querySelectorAll('[data-jump-playoff-season]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const yr = Number(btn.dataset.jumpPlayoffSeason);
      if (yr) callbacks.onChangeSeason(yr);
    });
  });

  // Round horizontal jump pills
  container.querySelectorAll('[data-bracket-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scrollEl = container.querySelector('#playoffs-bracket-scroll');
      const targetHdr = container.querySelector(`[data-round-col="${btn.dataset.bracketJump}"]`);
      if (scrollEl && targetHdr) {
        const targetLeft = Math.max(0, targetHdr.offsetLeft - 16);
        scrollEl.scrollTo({ left: targetLeft, behavior: 'smooth' });
      }
    });
  });

  // Retry button
  const retryBtn = container.querySelector('#playoffs-retry-btn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => callbacks.onRetry());
  }

  // Click / keyboard activation on bracket game cards -> Game Center
  container.querySelectorAll('[data-bracket-event-id]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest?.('[data-team-id], [data-watch-event]')) {
        return;
      }
      const evId = card.dataset.bracketEventId;
      if (evId) {
        callbacks.onSelectGame(evId, card.dataset.bracketTitle || 'Playoff Game');
      }
    });
    card.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target.closest?.('[data-team-id], [data-watch-event]')) return;
      e.preventDefault();
      const evId = card.dataset.bracketEventId;
      if (evId) {
        callbacks.onSelectGame(evId, card.dataset.bracketTitle || 'Playoff Game');
      }
    });
  });

  if (activeBracketResizeObserver) {
    activeBracketResizeObserver.disconnect();
    activeBracketResizeObserver = null;
  }

  const treeBodyEl = container.querySelector('.bracket-tree-body');
  if (treeBodyEl) {
    drawPlayoffBracketConnectors(container);
    requestAnimationFrame(() => drawPlayoffBracketConnectors(container));
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (container.contains(treeBodyEl)) {
          drawPlayoffBracketConnectors(container);
        }
      });
    }
    if (typeof ResizeObserver !== 'undefined') {
      activeBracketResizeObserver = new ResizeObserver(() => {
        if (container.contains(treeBodyEl)) {
          drawPlayoffBracketConnectors(container);
        }
      });
      activeBracketResizeObserver.observe(treeBodyEl);
    }
  }
}
