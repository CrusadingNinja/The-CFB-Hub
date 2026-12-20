// ESPN College Football API client & normalizers
import { parseGameNotes, getLocalDateKey } from './ui.js';

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football';
const clientCache = new Map();

async function fetchJson(url, ttlMs = 12000, { force = false } = {}) {
  const now = Date.now();
  if (!force) {
    const cached = clientCache.get(url);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  let data;
  const proxyUrl = `/api/espn?target=${encodeURIComponent(url)}`;
  try {
    const proxyRes = await fetch(proxyUrl);
    if (!proxyRes.ok) {
      throw new Error(`HTTP ${proxyRes.status}`);
    }
    data = await proxyRes.json();
  } catch (proxyErr) {
    const directRes = await fetch(url, { mode: 'cors' });
    if (!directRes.ok) {
      throw new Error(`ESPN request failed (${directRes.status || proxyErr.message})`);
    }
    data = await directRes.json();
  }

  if (clientCache.size > 150) {
    clientCache.clear();
  }
  clientCache.set(url, {
    data,
    expiresAt: Date.now() + ttlMs
  });

  return data;
}

async function fetchOptionalJson(url, ttlMs = 60000, { force = false } = {}) {
  const cacheKey = `optional:${url}`;
  const now = Date.now();
  if (!force) {
    const cached = clientCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  let data = null;
  try {
    const proxyUrl = `/api/espn?target=${encodeURIComponent(url)}&optional=1`;
    const res = await fetch(proxyUrl);
    if (res.ok) {
      const parsed = await res.json();
      data = parsed && parsed.empty ? null : parsed;
    }
  } catch (err) {
    data = null;
  }

  if (clientCache.size > 150) {
    clientCache.clear();
  }
  clientCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + ttlMs
  });

  return data;
}

function extractScore(rawScore) {
  if (rawScore === undefined || rawScore === null) return '';
  if (typeof rawScore === 'object') {
    if (rawScore.displayValue !== undefined && rawScore.displayValue !== null) {
      return String(rawScore.displayValue);
    }
    if (rawScore.value !== undefined && rawScore.value !== null) {
      return String(rawScore.value);
    }
    return '';
  }
  return String(rawScore);
}

function extractImageUrl(val) {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof val.href === 'string') return val.href;
  return '';
}

function getLogoUrls(team) {
  const logos = Array.isArray(team?.logos) ? team.logos : [];
  const rawDefaultLogo =
    extractImageUrl(
      logos.find((l) => Array.isArray(l.rel) && l.rel.includes('default') && !l.rel.includes('dark'))
    ) ||
    extractImageUrl(team?.logo) ||
    extractImageUrl(logos.find((l) => !Array.isArray(l.rel) || !l.rel.includes('dark'))) ||
    extractImageUrl(logos[0]) ||
    '';
  const defaultLogo = rawDefaultLogo.replace(/\/500-dark\//gi, '/500/');
  return { logo: defaultLogo, logoDark: defaultLogo };
}

function normalizeRank(rawRank) {
  const num = Number(rawRank);
  return Number.isFinite(num) && num >= 1 && num <= 25 ? num : null;
}

function pickRecord(records, typeName) {
  if (!Array.isArray(records)) return '';
  const match = records.find((r) => r.type === typeName);
  return match?.summary || match?.displayValue || '';
}

function normalizeCompetitor(raw, fallbackLeaders = []) {
  const team = raw?.team || {};
  const { logo, logoDark } = getLogoUrls(team);
  const records = raw?.records || raw?.record || [];
  const rank = normalizeRank(raw?.curatedRank?.current ?? raw?.rank);

  return {
    id: String(raw?.id || team.id || ''),
    homeAway: raw?.homeAway || '',
    abbreviation: team.abbreviation || team.shortDisplayName || 'TBD',
    displayName: team.displayName || team.location || 'TBD',
    shortName: team.shortDisplayName || team.nickname || team.location || 'TBD',
    location: team.location || '',
    color: team.color ? `#${String(team.color).replace(/^#/, '')}` : null,
    alternateColor: team.alternateColor ? `#${String(team.alternateColor).replace(/^#/, '')}` : null,
    logo,
    logoDark,
    conferenceId: team.conferenceId ? String(team.conferenceId) : (team.groups?.id ? String(team.groups.id) : null),
    score: extractScore(raw?.score),
    winner: Boolean(raw?.winner),
    possession: Boolean(raw?.possession),
    rank,
    overallRecord: pickRecord(records, 'total'),
    confRecord: pickRecord(records, 'vsconf'),
    linescores: Array.isArray(raw?.linescores)
      ? raw.linescores.map((ls) => ls.displayValue ?? String(ls.value ?? '0'))
      : [],
    leaders: normalizeCompetitorLeaders(raw?.leaders || fallbackLeaders)
  };
}

function normalizeCompetitorLeaders(rawLeaders) {
  if (!Array.isArray(rawLeaders)) return [];
  return rawLeaders
    .map((cat) => {
      const top = Array.isArray(cat.leaders) ? cat.leaders[0] : null;
      if (!top) return null;
      return {
        category: cat.shortDisplayName || cat.displayName || cat.name || '',
        displayName: cat.displayName || '',
        athleteName: top.athlete?.displayName || top.athlete?.shortName || '',
        headshot: extractImageUrl(top.athlete?.headshot),
        jersey: top.athlete?.jersey || '',
        position: top.athlete?.position?.abbreviation || '',
        displayValue: top.displayValue || ''
      };
    })
    .filter(Boolean);
}

function normalizeEvent(ev) {
  const comp = ev?.competitions?.[0] || {};
  const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
  const awayRaw = competitors.find((c) => c.homeAway === 'away') || competitors[1] || competitors[0] || {};
  const homeRaw = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};

  const away = normalizeCompetitor(awayRaw);
  const home = normalizeCompetitor(homeRaw);

  const statusObj = ev?.status || comp.status || {};
  const state = statusObj.type?.state || 'pre';
  const seasonTypeRaw = ev?.seasonType?.id ?? ev?.seasonType?.type ?? ev?.season?.type ?? '2';
  const seasonTypeId = String(seasonTypeRaw || '2');
  const broadcastNames = comp.broadcasts?.[0]?.names;
  const broadcast =
    (Array.isArray(broadcastNames) && broadcastNames.length > 0 ? broadcastNames.join(' / ') : '') ||
    comp.broadcast ||
    comp.geoBroadcasts?.[0]?.media?.shortName ||
    '';

  const sit = comp.situation || null;
  const situation = sit
    ? {
        possession: sit.possession ? String(sit.possession) : null,
        down: typeof sit.down === 'number' ? sit.down : null,
        distance: typeof sit.distance === 'number' ? sit.distance : null,
        downDistanceText: sit.downDistanceText || '',
        shortDownDistanceText: sit.shortDownDistanceText || '',
        possessionText: sit.possessionText || '',
        yardLine: typeof sit.yardLine === 'number' ? sit.yardLine : null,
        isRedZone: Boolean(sit.isRedZone),
        homeTimeouts: sit.homeTimeouts ?? null,
        awayTimeouts: sit.awayTimeouts ?? null,
        lastPlay: sit.lastPlay?.text || ''
      }
    : null;

  const rawStatusText = `${statusObj.type?.shortDetail || ''} ${statusObj.type?.detail || ''}`;
  const timeValid = comp.timeValid !== false && !/\b(?:tbd|tba)\b/i.test(rawStatusText);
  const { flexTimeSlot, headline } = parseGameNotes(comp.notes);

  return {
    id: String(ev.id),
    name: ev.name || `${away.shortName} at ${home.shortName}`,
    shortName: ev.shortName || `${away.abbreviation} @ ${home.abbreviation}`,
    date: ev.date || comp.date || '',
    timeValid,
    flexTimeSlot,
    seasonTypeId,
    seasonTypeName: ev?.seasonType?.name || (seasonTypeId === '3' ? 'Postseason' : 'Regular Season'),
    weekNumber: ev?.week?.number ? Number(ev.week.number) : null,
    weekText: ev?.week?.text || (ev?.week?.number ? `Week ${ev.week.number}` : ''),
    state,
    statusDetail: statusObj.type?.shortDetail || statusObj.type?.detail || '',
    statusDescription: statusObj.type?.description || '',
    completed: Boolean(statusObj.type?.completed),
    period: statusObj.period || 0,
    displayClock: statusObj.displayClock || '',
    neutralSite: Boolean(comp.neutralSite),
    conferenceCompetition: Boolean(comp.conferenceCompetition),
    playByPlayAvailable: Boolean(comp.playByPlayAvailable),
    broadcast,
    headline,
    venue: {
      name: comp.venue?.fullName || '',
      city: comp.venue?.address?.city || '',
      state: comp.venue?.address?.state || ''
    },
    odds: comp.odds?.[0]
      ? {
          details: comp.odds[0].details || '',
          overUnder: comp.odds[0].overUnder ?? null
        }
      : null,
    away,
    home,
    situation
  };
}

function normalizeCalendar(rawCalendar) {
  const sections = Array.isArray(rawCalendar) ? rawCalendar : [];
  const regSection = sections.find((s) => String(s.value) === '2') || sections[0];
  const postSection = sections.find((s) => String(s.value) === '3');

  const mapEntries = (sec) =>
    (sec?.entries || []).map((entry) => ({
      label: entry.label || entry.alternateLabel || `Week ${entry.value}`,
      detail: entry.detail || '',
      value: String(entry.value),
      startDate: entry.startDate || '',
      endDate: entry.endDate || ''
    }));

  return {
    regular: mapEntries(regSection),
    postseason: mapEntries(postSection)
  };
}

export async function getScoreboard({ seasonType = null, week = null, group = '80', force = false } = {}) {
  const params = new URLSearchParams({
    groups: String(group || '80'),
    limit: '200'
  });
  if (seasonType) {
    params.set('seasontype', String(seasonType));
  }
  if (week) {
    params.set('week', String(week));
  }

  const url = `${BASE}/scoreboard?${params.toString()}`;
  const raw = await fetchJson(url, 12000, { force });

  const calendar = normalizeCalendar(raw?.leagues?.[0]?.calendar);
  const events = Array.isArray(raw?.events) ? raw.events.map(normalizeEvent) : [];

  // Sort: live first, then chronological kickoff (with TBD slots after confirmed times on the same day), then final
  const stateOrder = { in: 0, pre: 1, post: 2 };
  events.sort((a, b) => {
    const orderDiff = (stateOrder[a.state] ?? 1) - (stateOrder[b.state] ?? 1);
    if (orderDiff !== 0) return orderDiff;
    if (a.state === 'pre') {
      const dayA = getLocalDateKey(a.date, { timeValid: a.timeValid });
      const dayB = getLocalDateKey(b.date, { timeValid: b.timeValid });
      if (dayA !== dayB) return dayA.localeCompare(dayB);
      const aTbd = a.timeValid === false ? 1 : 0;
      const bTbd = b.timeValid === false ? 1 : 0;
      if (aTbd !== bTbd) return aTbd - bTbd;
      if (aTbd && bTbd) {
        const aHasFlex = a.flexTimeSlot ? 0 : 1;
        const bHasFlex = b.flexTimeSlot ? 0 : 1;
        if (aHasFlex !== bHasFlex) return aHasFlex - bHasFlex;
      }
    }
    return new Date(a.date).getTime() - new Date(b.date).getTime();
  });

  return {
    season: {
      year: raw?.season?.year || new Date().getFullYear(),
      type: String(raw?.season?.type || seasonType || '2')
    },
    week: {
      number: raw?.week?.number ? String(raw.week.number) : String(week || '1')
    },
    calendar,
    events
  };
}

function normalizePlay(play) {
  return {
    id: String(play.id || Math.random()),
    sequenceNumber: Number(play.sequenceNumber || 0),
    period: play.period?.number || 1,
    clock: play.clock?.displayValue || '',
    text: play.text || '',
    awayScore: play.awayScore ?? 0,
    homeScore: play.homeScore ?? 0,
    scoringPlay: Boolean(play.scoringPlay),
    isTurnover: Boolean(play.isTurnover),
    isPenalty: Boolean(play.isPenalty),
    statYardage: typeof play.statYardage === 'number' ? play.statYardage : null,
    typeText: play.type?.text || '',
    downDistanceText: play.start?.downDistanceText || play.end?.downDistanceText || '',
    shortDownDistance: play.start?.shortDownDistanceText || '',
    possessionText: play.start?.possessionText || play.end?.possessionText || '',
    yardLine: typeof play.start?.yardLine === 'number' ? play.start.yardLine : null,
    yardsToEndzone: typeof play.start?.yardsToEndzone === 'number' ? play.start.yardsToEndzone : null,
    end: play.end
      ? {
          down: typeof play.end.down === 'number' ? play.end.down : null,
          distance: typeof play.end.distance === 'number' ? play.end.distance : null,
          yardLine: typeof play.end.yardLine === 'number' ? play.end.yardLine : null,
          yardsToEndzone: typeof play.end.yardsToEndzone === 'number' ? play.end.yardsToEndzone : null,
          downDistanceText: play.end.downDistanceText || '',
          shortDownDistanceText: play.end.shortDownDistanceText || '',
          possessionText: play.end.possessionText || '',
          teamId: play.end.team?.id ? String(play.end.team.id) : null
        }
      : null
  };
}

function normalizeDrive(drive, isCurrent = false) {
  const { logo, logoDark } = getLogoUrls(drive.team || {});
  const plays = Array.isArray(drive.plays) ? drive.plays.map(normalizePlay) : [];
  const lastPlay = plays.length > 0 ? plays[plays.length - 1] : null;

  return {
    id: String(drive.id || `drive-${Math.random()}`),
    isCurrent,
    description: drive.description || '',
    team: {
      id: String(drive.team?.id || ''),
      abbreviation: drive.team?.abbreviation || '',
      displayName: drive.team?.displayName || drive.team?.name || '',
      logo,
      logoDark
    },
    result: drive.result || '',
    displayResult: drive.displayResult || drive.shortDisplayResult || (isCurrent ? 'In Progress' : 'Drive'),
    isScore: Boolean(drive.isScore),
    yards: drive.yards ?? 0,
    offensivePlays: drive.offensivePlays ?? plays.length,
    timeElapsed: drive.timeElapsed?.displayValue || '',
    startText: drive.start?.text || '',
    endText: drive.end?.text || '',
    awayScore: lastPlay ? Number(lastPlay.awayScore ?? 0) : 0,
    homeScore: lastPlay ? Number(lastPlay.homeScore ?? 0) : 0,
    plays
  };
}

function normalizeBoxscore(boxscoreTeams, awayId, homeId) {
  if (!Array.isArray(boxscoreTeams) || boxscoreTeams.length < 2) {
    return null;
  }

  const awayTeam = boxscoreTeams.find((t) => String(t.team?.id) === String(awayId)) || boxscoreTeams[0];
  const homeTeam = boxscoreTeams.find((t) => String(t.team?.id) === String(homeId)) || boxscoreTeams[1];

  const getMap = (stats) => {
    const map = {};
    (stats || []).forEach((s) => {
      map[s.name] = {
        label: s.label || s.name,
        displayValue: s.displayValue ?? '0'
      };
    });
    return map;
  };

  const awayStats = getMap(awayTeam.statistics);
  const homeStats = getMap(homeTeam.statistics);

  const metricSpecs = [
    { key: 'totalYards', label: 'Total Yards' },
    { key: 'netPassingYards', label: 'Passing Yards' },
    { key: 'completionAttempts', label: 'Completions / Att' },
    { key: 'rushingYards', label: 'Rushing Yards' },
    { key: 'rushingAttempts', label: 'Rushing Attempts' },
    { key: 'firstDowns', label: '1st Downs' },
    { key: 'thirdDownEff', label: '3rd Down Efficiency' },
    { key: 'fourthDownEff', label: '4th Down Efficiency' },
    { key: 'turnovers', label: 'Turnovers' },
    { key: 'totalPenaltiesYards', label: 'Penalties - Yards' },
    { key: 'possessionTime', label: 'Time of Possession' }
  ];

  const rows = metricSpecs
    .map((spec) => {
      const a = awayStats[spec.key];
      const h = homeStats[spec.key];
      if (!a && !h) return null;
      return {
        key: spec.key,
        label: a?.label || h?.label || spec.label,
        awayValue: a?.displayValue || '0',
        homeValue: h?.displayValue || '0'
      };
    })
    .filter(Boolean);

  return rows;
}

export async function getGameSummary(eventId, { force = false } = {}) {
  const url = `${BASE}/summary?event=${encodeURIComponent(String(eventId))}`;
  const raw = await fetchJson(url, 10000, { force });

  const comp = raw?.header?.competitions?.[0] || {};
  const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
  const awayRaw = competitors.find((c) => c.homeAway === 'away') || competitors[1] || competitors[0] || {};
  const homeRaw = competitors.find((c) => c.homeAway === 'home') || competitors[0] || {};

  const away = normalizeCompetitor(awayRaw);
  const home = normalizeCompetitor(homeRaw);

  const statusObj = comp.status || {};
  const state = statusObj.type?.state || 'pre';

  const broadcastNames = comp.broadcasts?.[0]?.media?.shortName || comp.broadcasts?.[0]?.names?.join(' / ') || '';
  const venueInfo = raw?.gameInfo?.venue || {};

  const currentDrive = raw?.drives?.current ? normalizeDrive(raw.drives.current, true) : null;
  const rawPrevDrives = Array.isArray(raw?.drives?.previous) ? raw.drives.previous : [];
  const previousDrives = rawPrevDrives
    .filter((d, idx) => {
      if (!currentDrive) return true;
      if (d?.id && currentDrive.id && String(d.id) === String(currentDrive.id)) return false;
      if (
        idx === rawPrevDrives.length - 1 &&
        !d?.result &&
        !d?.displayResult &&
        String(d?.team?.id || '') === String(currentDrive.team?.id || '') &&
        String(d?.description || '') === String(currentDrive.description || '')
      ) {
        return false;
      }
      return true;
    })
    .map((d) => normalizeDrive(d, false));

  let runningAwayScore = 0;
  let runningHomeScore = 0;
  const chronologicalDrives = currentDrive ? [...previousDrives, currentDrive] : [...previousDrives];
  chronologicalDrives.forEach((d) => {
    d.startAwayScore = runningAwayScore;
    d.startHomeScore = runningHomeScore;
    d.plays.forEach((p) => {
      const pAway = Number(p.awayScore);
      const pHome = Number(p.homeScore);
      if (Number.isFinite(pAway) && pAway >= runningAwayScore) runningAwayScore = pAway;
      if (Number.isFinite(pHome) && pHome >= runningHomeScore) runningHomeScore = pHome;
      p.awayScore = runningAwayScore;
      p.homeScore = runningHomeScore;
    });
    d.awayScore = runningAwayScore;
    d.homeScore = runningHomeScore;
  });

  const scoringPlays = Array.isArray(raw?.scoringPlays)
    ? raw.scoringPlays.map((sp) => {
        const { logo, logoDark } = getLogoUrls(sp.team || {});
        return {
          id: String(sp.id || Math.random()),
          period: sp.period?.number || 1,
          clock: sp.clock?.displayValue || '',
          text: sp.text || '',
          awayScore: sp.awayScore ?? 0,
          homeScore: sp.homeScore ?? 0,
          teamId: String(sp.team?.id || ''),
          teamAbbr: sp.team?.abbreviation || '',
          teamName: sp.team?.displayName || '',
          teamLogo: logo,
          teamLogoDark: logoDark,
          scoringType: sp.scoringType?.abbreviation || sp.type?.abbreviation || 'SCORE',
          scoringLabel: sp.scoringType?.displayName || sp.type?.text || 'Score'
        };
      })
    : [];

  const leaders = Array.isArray(raw?.leaders)
    ? raw.leaders.map((teamBlock) => ({
        teamId: String(teamBlock.team?.id || ''),
        teamAbbr: teamBlock.team?.abbreviation || '',
        teamName: teamBlock.team?.displayName || '',
        categories: normalizeCompetitorLeaders(teamBlock.leaders)
      }))
    : [];

  const oddsRaw = raw?.pickcenter?.[0] || raw?.odds?.[0] || null;
  const odds = oddsRaw
    ? {
        details: oddsRaw.details || '',
        overUnder: oddsRaw.overUnder ?? null
      }
    : null;

  const rawStatusText = `${statusObj.type?.shortDetail || ''} ${statusObj.type?.detail || ''}`;
  const timeValid = comp.timeValid !== false && !/\b(?:tbd|tba)\b/i.test(rawStatusText);
  const { flexTimeSlot, headline } = parseGameNotes(comp.notes, raw?.header?.gameNote || '');

  return {
    id: String(eventId),
    date: comp.date || '',
    timeValid,
    flexTimeSlot,
    headline,
    state,
    statusDetail: statusObj.type?.shortDetail || statusObj.type?.detail || '',
    period: statusObj.period || 0,
    displayClock: statusObj.displayClock || '',
    broadcast: broadcastNames,
    venue: {
      name: venueInfo.fullName || '',
      city: venueInfo.address?.city || '',
      state: venueInfo.address?.state || '',
      attendance: raw?.gameInfo?.attendance || null
    },
    away,
    home,
    currentDrive,
    previousDrives,
    scoringPlays,
    boxscoreRows: normalizeBoxscore(raw?.boxscore?.teams, away.id, home.id),
    leaders,
    odds
  };
}

function getStat(stats, typeName) {
  if (!Array.isArray(stats)) return null;
  return stats.find((s) => s.type === typeName) || null;
}

function normalizeStandingEntries(entries, rankMap) {
  const rows = (entries || []).map((entry) => {
    const team = entry.team || {};
    const { logo, logoDark } = getLogoUrls(team);
    const stats = entry.stats || [];

    const seedStat = getStat(stats, 'playoffseed');
    const seedVal = seedStat && Number(seedStat.value) > 0 ? Number(seedStat.value) : 999;

    const confRecStat = getStat(stats, 'vsconf');
    const confPctStat = getStat(stats, 'vsconf_leaguewinpercent');
    const ovrRecStat = getStat(stats, 'total');
    const homeRecStat = getStat(stats, 'homerecord');
    const awayRecStat = getStat(stats, 'awayrecord');
    const pfStat = getStat(stats, 'pointsfor');
    const paStat = getStat(stats, 'pointsagainst');
    const diffStat = getStat(stats, 'pointdifferential');
    const streakStat = getStat(stats, 'streak');
    const winsStat = getStat(stats, 'wins');
    const ovrPctStat = getStat(stats, 'leaguewinpercent');

    const teamId = String(team.id || '');
    const rank = rankMap[teamId] || null;
    const diffVal = Number(diffStat?.value ?? 0);

    return {
      teamId,
      name: team.displayName || team.shortDisplayName || 'Team',
      shortName: team.shortDisplayName || team.location || 'Team',
      abbreviation: team.abbreviation || '',
      logo,
      logoDark,
      rank,
      seed: seedVal,
      seedDisplay: seedVal < 999 ? String(seedVal) : '-',
      confRecord: confRecStat?.summary || confRecStat?.displayValue || '0-0',
      confWinPct: Number(confPctStat?.value ?? 0),
      confWinPctDisplay: confPctStat?.displayValue || '.000',
      overallRecord: ovrRecStat?.summary || ovrRecStat?.displayValue || '0-0',
      overallWins: Number(winsStat?.value ?? 0),
      overallWinPct: Number(ovrPctStat?.value ?? 0),
      homeRecord: homeRecStat?.summary || homeRecStat?.displayValue || '0-0',
      awayRecord: awayRecStat?.summary || awayRecStat?.displayValue || '0-0',
      pointsFor: Number(pfStat?.value ?? 0),
      pointsAgainst: Number(paStat?.value ?? 0),
      pointDiff: diffVal,
      pointDiffDisplay: diffStat?.displayValue || (diffVal > 0 ? `+${diffVal}` : String(diffVal)),
      streak: streakStat?.displayValue || '-',
      streakValue: Number(streakStat?.value ?? 0)
    };
  });

  // ESPN returns entries sorted by overall wins, so re-sort cleanly by conference seed -> confWinPct -> overallWins
  rows.sort((a, b) => {
    if (a.seed !== b.seed) return a.seed - b.seed;
    if (b.confWinPct !== a.confWinPct) return b.confWinPct - a.confWinPct;
    return b.overallWins - a.overallWins;
  });

  return rows;
}

function normalizeStandingsConferences(rawChildren, rankMap = {}, priorityOrder = []) {
  const conferenceMap = {};
  const conferences = (Array.isArray(rawChildren) ? rawChildren : []).map((conf) => {
    const id = String(conf.id || '');
    const shortName = conf.shortName || conf.name || 'Conference';
    conferenceMap[id] = {
      id,
      name: conf.name || shortName,
      shortName,
      abbreviation: conf.abbreviation || shortName
    };

    const groups = [];
    if (conf.standings && Array.isArray(conf.standings.entries)) {
      groups.push({
        name: null,
        entries: normalizeStandingEntries(conf.standings.entries, rankMap)
      });
    } else if (Array.isArray(conf.children)) {
      conf.children.forEach((sub) => {
        if (sub.standings && Array.isArray(sub.standings.entries)) {
          groups.push({
            name: sub.name || sub.shortName || 'Division',
            entries: normalizeStandingEntries(sub.standings.entries, rankMap)
          });
        }
      });
    }

    return {
      id,
      name: conf.name || shortName,
      shortName,
      abbreviation: conf.abbreviation || shortName,
      groups
    };
  });

  if (priorityOrder.length > 0) {
    conferences.sort((a, b) => {
      const ia = priorityOrder.indexOf(a.id);
      const ib = priorityOrder.indexOf(b.id);
      const pa = ia === -1 ? 99 : ia;
      const pb = ib === -1 ? 99 : ib;
      if (pa !== pb) return pa - pb;
      return a.shortName.localeCompare(b.shortName);
    });
  } else {
    conferences.sort((a, b) => a.shortName.localeCompare(b.shortName));
  }

  return { conferences, conferenceMap };
}

export async function getStandingsAndRankings({ force = false } = {}) {
  const [standingsRaw, rankingsRaw] = await Promise.all([
    fetchJson('https://site.api.espn.com/apis/v2/sports/football/college-football/standings', 60000, { force }),
    fetchJson(`${BASE}/rankings`, 60000, { force }).catch(() => ({ rankings: [] }))
  ]);

  const polls = Array.isArray(rankingsRaw?.rankings) ? rankingsRaw.rankings : [];
  const preferredPoll =
    polls.find((p) => /Playoff/i.test(p.name) && Array.isArray(p.ranks) && p.ranks.length > 0) ||
    polls.find((p) => /AP Top 25/i.test(p.name) && Array.isArray(p.ranks) && p.ranks.length > 0) ||
    polls.find((p) => Array.isArray(p.ranks) && p.ranks.length > 0) ||
    null;

  const rankMap = {};
  if (preferredPoll) {
    preferredPoll.ranks.forEach((entry) => {
      const tid = String(entry.team?.id || '');
      const rank = normalizeRank(entry.current);
      if (tid && rank) {
        rankMap[tid] = rank;
      }
    });
  }

  // Sort conferences logically: Power 4 + Pac-12 + American + Mountain West + Sun Belt + MAC + CUSA + Indep
  const priorityOrder = ['8', '5', '1', '4', '9', '151', '17', '37', '15', '12', '18'];
  const { conferences, conferenceMap } = normalizeStandingsConferences(
    standingsRaw?.children,
    rankMap,
    priorityOrder
  );

  return {
    conferences,
    conferenceMap,
    rankMap,
    pollName: preferredPoll?.name || 'Top 25'
  };
}

function normalizeRankingsWeeks(rawWeeks) {
  const seen = new Set();
  const result = [];
  (Array.isArray(rawWeeks) ? rawWeeks : []).forEach((w) => {
    const week = String(w?.week || '');
    const seasonType = String(w?.type || '2');
    if (!week) return;
    const key = `${seasonType}:${week}`;
    if (seen.has(key)) return;
    seen.add(key);

    const label =
      w?.display ||
      (seasonType === '1'
        ? 'Preseason'
        : seasonType === '3'
          ? 'Final Rankings'
          : `Week ${week}`);
    const shortLabel =
      seasonType === '1'
        ? 'Preseason'
        : seasonType === '3'
          ? 'Final'
          : `Week ${week}`;

    result.push({
      key,
      week,
      seasonType,
      label,
      shortLabel
    });
  });
  return result;
}

function normalizePollTeamEntry(entry, { isInitialRelease = false, isDroppedOut = false } = {}) {
  const team = entry?.team || {};
  const { logo, logoDark } = getLogoUrls(team);
  const current = Number(entry?.current || 0);
  const previous = Number(entry?.previous || 0);
  const points = Number(entry?.points || 0);
  const firstPlaceVotes = Number(entry?.firstPlaceVotes || 0);
  const rawRecord = entry?.recordSummary || '';
  const recordSummary = rawRecord === '0-0' && (isDroppedOut || current <= 0) ? '' : rawRecord;
  const firstRoundBye = Boolean(entry?.firstRoundBye);

  const locationName = team.location || '';
  const teamNickname = team.name || '';
  const displayName =
    team.displayName ||
    [locationName, teamNickname].filter(Boolean).join(' ') ||
    team.nickname ||
    team.abbreviation ||
    'Team';
  const shortName =
    team.shortDisplayName ||
    team.nickname ||
    locationName ||
    displayName;

  const conferenceId = team.groups?.id ? String(team.groups.id) : null;
  const conferenceShortName = entry?.conference || team.groups?.shortName || '';

  let movement = 'same';
  let delta = 0;
  let trendDisplay = '—';
  let previousDisplay = previous > 0 ? `#${previous}` : '—';

  if (isDroppedOut) {
    movement = 'dropped';
    trendDisplay = previous > 0 ? `was #${previous}` : 'Dropped';
    previousDisplay = previous > 0 ? `#${previous}` : '—';
  } else if (current <= 0) {
    movement = 'rv';
    trendDisplay = points > 0 ? `${points} pts` : 'RV';
    previousDisplay = previous > 0 ? `#${previous}` : 'NR';
  } else if (isInitialRelease) {
    movement = 'initial';
    trendDisplay = '—';
    previousDisplay = '—';
  } else if (!previous || previous === 0) {
    movement = 'new';
    trendDisplay = 'NEW';
    previousDisplay = 'NR';
  } else if (previous > current) {
    movement = 'up';
    delta = previous - current;
    trendDisplay = `+${delta}`;
    previousDisplay = `#${previous}`;
  } else if (previous < current) {
    movement = 'down';
    delta = current - previous;
    trendDisplay = `-${delta}`;
    previousDisplay = `#${previous}`;
  }

  return {
    id: String(team.id || ''),
    displayName,
    shortName,
    abbreviation: team.abbreviation || shortName.slice(0, 4).toUpperCase(),
    color: team.color ? `#${String(team.color).replace(/^#/, '')}` : null,
    logo,
    logoDark,
    conferenceId,
    conferenceShortName,
    current,
    previous,
    points,
    firstPlaceVotes,
    recordSummary,
    firstRoundBye,
    movement,
    delta,
    trendDisplay,
    previousDisplay
  };
}

function normalizeSinglePoll(rawPoll, { isPreseasonCarryover = false } = {}) {
  if (!rawPoll || !Array.isArray(rawPoll.ranks) || rawPoll.ranks.length === 0) {
    return null;
  }

  const isInitialRelease = rawPoll.ranks.every((r) => !Number(r?.previous));
  const ranks = rawPoll.ranks.map((entry) =>
    normalizePollTeamEntry(entry, { isInitialRelease })
  );
  const others = Array.isArray(rawPoll.others)
    ? rawPoll.others.map((entry) => normalizePollTeamEntry(entry, { isInitialRelease }))
    : [];
  const droppedOut = Array.isArray(rawPoll.droppedOut)
    ? rawPoll.droppedOut.map((entry) => normalizePollTeamEntry(entry, { isDroppedOut: true }))
    : [];

  return {
    id: String(rawPoll.id || ''),
    type: rawPoll.type || '',
    name: rawPoll.name || '',
    shortName: rawPoll.shortName || rawPoll.name || '',
    headline: rawPoll.headline || '',
    date: rawPoll.date || '',
    lastUpdated: rawPoll.lastUpdated || '',
    occurrenceLabel: rawPoll.occurrence?.displayValue || '',
    occurrenceWeek: rawPoll.occurrence?.number ? String(rawPoll.occurrence.number) : '',
    isInitialRelease,
    isPreseasonCarryover,
    ranks,
    others,
    droppedOut
  };
}

const CFP_POWER_4_IDS = new Set(['1', '4', '5', '8']);
const CFP_GROUP_OF_6_IDS = new Set(['9', '12', '15', '17', '37', '151']);

function pollHasRankedGroupOf6Team(ranks) {
  return (Array.isArray(ranks) ? ranks : []).some((r) => {
    if (!(Number(r?.current) > 0)) return false;
    const cid = String(r.conferenceId || '').trim();
    if (cid) {
      if (CFP_GROUP_OF_6_IDS.has(cid)) return true;
      return !CFP_POWER_4_IDS.has(cid) && cid !== '18';
    }
    return /^(Pac-12|American|AAC|Mountain West|MWC|Sun Belt|SBC|MAC|Mid-American|CUSA|Conf\.?\s*USA)$/i.test(
      String(r.conferenceShortName || '').trim()
    );
  });
}

export async function getCfpCommitteeG6Selection({
  season = '',
  week = '',
  pollDate = '',
  force = false
} = {}) {
  const params = new URLSearchParams();
  if (season) params.set('season', String(season));
  if (week) params.set('week', String(week));
  if (pollDate) params.set('date', String(pollDate));
  const qs = params.toString();
  const baseUrl = `/api/cfp-g6-selection${qs ? `?${qs}` : ''}`;

  if (!force) {
    const cached = clientCache.get(baseUrl);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  try {
    const fetchUrl = force ? `${baseUrl}${qs ? '&' : '?'}force=1` : baseUrl;
    const res = await fetch(fetchUrl);
    if (!res.ok) return null;
    const data = await res.json();
    if (clientCache.size > 150) clientCache.clear();
    clientCache.set(baseUrl, {
      data,
      expiresAt: Date.now() + 600000
    });
    return data;
  } catch (err) {
    return null;
  }
}

export async function getWeeklyRankings({ season = null, week = null, seasonType = null, force = false } = {}) {
  const params = new URLSearchParams();
  if (season) params.set('seasons', String(season));
  if (week) params.set('weeks', String(week));
  if (seasonType) params.set('seasontypes', String(seasonType));

  const qs = params.toString();
  const url = qs ? `${BASE}/rankings?${qs}` : `${BASE}/rankings`;
  const raw = await fetchJson(url, 60000, { force });

  const seasonYear = Number(
    raw?.requestedSeason?.year || raw?.latestSeason?.year || season || new Date().getFullYear()
  );
  const weeks = normalizeRankingsWeeks(raw?.weeks);
  const polls = Array.isArray(raw?.rankings) ? raw.rankings : [];

  const rawCfp =
    polls.find((p) => p.type === 'cfp' || String(p.id) === '21' || /Playoff Committee/i.test(p.name)) ||
    null;
  let rawAp =
    polls.find((p) => p.type === 'ap' || String(p.id) === '1' || /AP Top 25/i.test(p.name)) ||
    null;

  let isPreseasonCarryover = false;
  if (!rawAp && String(week) === '1' && String(seasonType) === '2') {
    const preUrl = `${BASE}/rankings?seasons=${encodeURIComponent(String(seasonYear))}&weeks=1&seasontypes=1`;
    const preRaw = await fetchJson(preUrl, 60000, { force }).catch(() => null);
    const prePolls = Array.isArray(preRaw?.rankings) ? preRaw.rankings : [];
    const preAp =
      prePolls.find((p) => p.type === 'ap' || String(p.id) === '1' || /AP Top 25/i.test(p.name)) ||
      null;
    if (preAp) {
      rawAp = preAp;
      isPreseasonCarryover = true;
    }
  }

  const cfpPoll = normalizeSinglePoll(rawCfp);
  const apPoll = normalizeSinglePoll(rawAp, { isPreseasonCarryover });

  if (cfpPoll && cfpPoll.ranks.length >= 12 && !pollHasRankedGroupOf6Team(cfpPoll.ranks)) {
    const committeeG6 = await getCfpCommitteeG6Selection({
      season: seasonYear,
      week: cfpPoll.occurrenceWeek || week || '',
      pollDate: cfpPoll.date || '',
      force
    });
    cfpPoll.committeeUnrankedG6 =
      committeeG6 && committeeG6.found && committeeG6.teamName ? committeeG6 : null;
  }

  let activeWeekKey = '';
  if (week && seasonType) {
    activeWeekKey = `${String(seasonType)}:${String(week)}`;
  } else {
    const occ = (rawCfp || rawAp)?.occurrence;
    const occDisplay = occ?.displayValue || raw?.latestWeek?.displayValue || '';
    if (/Preseason/i.test(occDisplay)) {
      activeWeekKey = '1:1';
    } else if (/Final/i.test(occDisplay) || (occ?.last && weeks.some((w) => w.seasonType === '3'))) {
      const postEntry = weeks.find((w) => w.seasonType === '3');
      activeWeekKey = postEntry ? postEntry.key : `3:${String(occ?.number || raw?.latestWeek?.number || '1')}`;
    } else {
      const wkNum = String(occ?.number || raw?.latestWeek?.number || '1');
      activeWeekKey = `2:${wkNum}`;
    }

    if (weeks.length > 0 && !weeks.some((w) => w.key === activeWeekKey)) {
      activeWeekKey = weeks[weeks.length - 1].key;
    }
  }

  const matchedWeek = weeks.find((w) => w.key === activeWeekKey);
  const activeWeekLabel =
    matchedWeek?.label ||
    rawCfp?.occurrence?.displayValue ||
    rawAp?.occurrence?.displayValue ||
    (week ? `Week ${week}` : 'Latest');

  return {
    seasonYear,
    activeWeekKey,
    activeWeekLabel,
    weeks,
    cfpPoll,
    apPoll
  };
}

export async function getTeamsDirectory({ force = false } = {}) {
  const [teamsRawRes, fcsStandingsRes] = await Promise.all([
    fetchJson(`${BASE}/teams?limit=1000`, 300000, { force }),
    fetchJson('https://site.api.espn.com/apis/v2/sports/football/college-football/standings?group=81', 300000, { force })
      .catch(() => ({ children: [] }))
  ]);

  const rawEntries = teamsRawRes?.sports?.[0]?.leagues?.[0]?.teams || [];
  const rawTeams = rawEntries
    .map((item) => item?.team || item)
    .filter((t) => t && t.id)
    .map((t) => {
      const { logo, logoDark } = getLogoUrls(t);
      return {
        id: String(t.id),
        displayName: t.displayName || t.location || 'Team',
        shortName: t.shortDisplayName || t.nickname || t.location || t.displayName || 'Team',
        location: t.location || '',
        nickname: t.name || t.nickname || '',
        abbreviation: t.abbreviation || '',
        color: t.color ? `#${String(t.color).replace(/^#/, '')}` : null,
        alternateColor: t.alternateColor ? `#${String(t.alternateColor).replace(/^#/, '')}` : null,
        logo,
        logoDark,
        slug: t.slug || ''
      };
    });

  const { conferences: fcsConferences } = normalizeStandingsConferences(fcsStandingsRes?.children, {});

  return { rawTeams, fcsConferences };
}

export function buildTeamsCatalog(rawTeams = [], fbsConferences = [], fcsConferences = [], rankMap = {}) {
  const metaByTeamId = {};

  const indexConferences = (confs, division) => {
    (confs || []).forEach((conf) => {
      (conf.groups || []).forEach((grp) => {
        (grp.entries || []).forEach((entry) => {
          if (!entry.teamId) return;
          metaByTeamId[entry.teamId] = {
            division,
            conferenceId: conf.id,
            conferenceName: conf.name,
            conferenceShortName: conf.shortName,
            overallRecord: entry.overallRecord || '',
            confRecord: entry.confRecord || '',
            rank: entry.rank || rankMap[entry.teamId] || null
          };
        });
      });
    });
  };

  indexConferences(fcsConferences, 'FCS');
  indexConferences(fbsConferences, 'FBS');

  const divOrder = { FBS: 0, FCS: 1, 'D2/D3': 2 };
  const teamsDirectory = (rawTeams || []).map((t) => {
    const meta = metaByTeamId[t.id];
    const rank = meta?.rank || rankMap[t.id] || null;
    const division = meta?.division || (rank ? 'FBS' : 'D2/D3');
    return {
      ...t,
      division,
      conferenceId: meta?.conferenceId || (division === 'D2/D3' ? 'd2-d3' : ''),
      conferenceName: meta?.conferenceName || (division === 'D2/D3' ? 'Division II / III' : ''),
      conferenceShortName: meta?.conferenceShortName || (division === 'D2/D3' ? 'Div II / III' : division),
      overallRecord: meta?.overallRecord || '',
      confRecord: meta?.confRecord || '',
      rank
    };
  });

  // Ensure any team present in standings but missing from teams list is still reachable
  const seenIds = new Set(teamsDirectory.map((t) => t.id));
  const appendMissingFrom = (confs, division) => {
    (confs || []).forEach((conf) => {
      (conf.groups || []).forEach((grp) => {
        (grp.entries || []).forEach((entry) => {
          if (!entry.teamId || seenIds.has(entry.teamId)) return;
          seenIds.add(entry.teamId);
          teamsDirectory.push({
            id: entry.teamId,
            displayName: entry.name,
            shortName: entry.shortName,
            location: entry.shortName,
            nickname: '',
            abbreviation: entry.abbreviation,
            color: null,
            alternateColor: null,
            logo: entry.logo,
            logoDark: entry.logoDark,
            slug: '',
            division,
            conferenceId: conf.id,
            conferenceName: conf.name,
            conferenceShortName: conf.shortName,
            overallRecord: entry.overallRecord || '',
            confRecord: entry.confRecord || '',
            rank: entry.rank || rankMap[entry.teamId] || null
          });
        });
      });
    });
  };

  appendMissingFrom(fbsConferences, 'FBS');
  appendMissingFrom(fcsConferences, 'FCS');

  teamsDirectory.sort((a, b) => {
    const da = divOrder[a.division] ?? 9;
    const db = divOrder[b.division] ?? 9;
    if (da !== db) return da - db;
    const ra = a.rank || 999;
    const rb = b.rank || 999;
    if (ra !== rb) return ra - rb;
    return a.displayName.localeCompare(b.displayName);
  });

  const teamsById = {};
  teamsDirectory.forEach((t) => {
    teamsById[t.id] = t;
  });

  return { teamsDirectory, teamsById };
}

function mapTeamStatGroupKey(categoryName) {
  switch (categoryName) {
    case 'passing':
      return 'passing';
    case 'rushing':
      return 'rushing';
    case 'receiving':
      return 'receiving';
    case 'defensive':
    case 'defensiveInterceptions':
      return 'defensive';
    case 'miscellaneous':
    case 'general':
      return 'miscellaneous';
    case 'returning':
    case 'kicking':
    case 'punting':
      return 'special';
    case 'scoring':
      return 'scoring';
    default:
      return 'miscellaneous';
  }
}

const CORE_BASE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football';

export const TEAM_STAT_COMPARISON_SPECS = [
  { key: 'passing:netPassingYards', label: 'Passing Yards' },
  { key: 'passing:completionPct', label: 'Completion %' },
  { key: 'rushing:rushingYards', label: 'Rushing Yards' },
  { key: 'rushing:yardsPerRushAttempt', label: 'Yards Per Rush' },
  { key: 'miscellaneous:firstDowns', label: 'Total 1st Downs' },
  { key: 'miscellaneous:thirdDownConvPct', label: '3rd Down %' },
  { key: 'scoring:totalTouchdowns', label: 'Total Touchdowns' },
  { key: 'defensive:sacks', label: 'Sacks' },
  { key: 'defensiveInterceptions:interceptions', label: 'Interceptions' },
  { key: 'kicking:fieldGoalPct', label: 'Field Goal %' }
];

const POST_GAME_STAT_ALIASES = {
  'miscellaneous:fumblesLost': 'general:fumblesLost',
  'passing:totalPoints': 'scoring:totalPoints',
  'rushing:totalPoints': 'scoring:totalPoints',
  'receiving:totalPoints': 'scoring:totalPoints',
  'passing:totalTouchdowns': 'scoring:totalTouchdowns',
  'rushing:totalTouchdowns': 'scoring:totalTouchdowns',
  'receiving:totalTouchdowns': 'scoring:totalTouchdowns'
};

const SIGNED_COUNTING_KEYS = new Set([
  'passing:sackYardsLost',
  'miscellaneous:turnOverDifferential'
]);

const GAMES_PLAYED_STAT_NAMES = new Set(['gamesPlayed', 'teamGamesPlayed']);

const LONG_MAX_STAT_NAMES = new Set([
  'longPassing',
  'longRushing',
  'longReception',
  'longInterception',
  'longKickReturn',
  'longPuntReturn',
  'longFieldGoalMade',
  'longPunt'
]);

const COMPOUND_STAT_SPECS = {
  'passing:completionAttempts': ['passing:completions', 'passing:passingAttempts'],
  'passing:sacksYardsLost': ['passing:sacks', 'passing:sackYardsLost'],
  'miscellaneous:thirdDownEff': ['miscellaneous:thirdDownConvs', 'miscellaneous:thirdDownAttempts'],
  'miscellaneous:fourthDownEff': ['miscellaneous:fourthDownConvs', 'miscellaneous:fourthDownAttempts'],
  'miscellaneous:totalPenaltiesYards': ['miscellaneous:totalPenalties', 'miscellaneous:totalPenaltyYards'],
  'defensiveInterceptions:totalInterceptionsYards': ['defensiveInterceptions:interceptions', 'defensiveInterceptions:interceptionYards'],
  'general:fumblesAndLost': ['general:fumbles', 'general:fumblesLost'],
  'returning:totalPuntReturnsYards': ['returning:puntReturns', 'returning:puntReturnYards'],
  'kicking:totalKickoffYards': ['kicking:kickoffReturns', 'kicking:kickoffReturnYards'],
  'kicking:totalGoalsVsAttemps': ['kicking:fieldGoalsMade', 'kicking:fieldGoalAttempts'],
  'punting:totalPuntsYards': ['punting:punts', 'punting:puntYards']
};

const PER_GAME_STAT_NUMERATORS = {
  'passing:netPassingYardsPerGame': 'passing:netPassingYards',
  'passing:passingYardsPerGame': 'passing:passingYards',
  'passing:yardsPerGame': 'rushing:totalYards',
  'rushing:rushingYardsPerGame': 'rushing:rushingYards',
  'receiving:receivingYardsPerGame': 'receiving:receivingYards'
};

const RATIO_STAT_SPECS = {
  'passing:completionPct': { num: 'passing:completions', den: 'passing:passingAttempts', scale: 100, decimals: 1 },
  'passing:interceptionPct': { num: 'passing:interceptions', den: 'passing:passingAttempts', scale: 100, decimals: 2 },
  'passing:passingTouchdownPct': { num: 'passing:passingTouchdowns', den: 'passing:passingAttempts', scale: 100, decimals: 2 },
  'passing:yardsPerPassAttempt': { num: 'passing:netPassingYards', den: 'passing:passingAttempts', scale: 1, decimals: 1 },
  'rushing:yardsPerRushAttempt': { num: 'rushing:rushingYards', den: 'rushing:rushingAttempts', scale: 1, decimals: 1 },
  'receiving:yardsPerReception': { num: 'receiving:receivingYards', den: 'receiving:receptions', scale: 1, decimals: 1 },
  'miscellaneous:thirdDownConvPct': { num: 'miscellaneous:thirdDownConvs', den: 'miscellaneous:thirdDownAttempts', scale: 100, decimals: 2 },
  'miscellaneous:fourthDownConvPct': { num: 'miscellaneous:fourthDownConvs', den: 'miscellaneous:fourthDownAttempts', scale: 100, decimals: 2 },
  'defensive:avgInterceptionYards': { num: 'defensiveInterceptions:interceptionYards', den: 'defensiveInterceptions:interceptions', scale: 1, decimals: 1 },
  'returning:yardsPerKickReturn': { num: 'returning:kickReturnYards', den: 'returning:kickReturns', scale: 1, decimals: 1 },
  'returning:yardsPerPuntReturn': { num: 'returning:puntReturnYards', den: 'returning:puntReturns', scale: 1, decimals: 1 },
  'kicking:fieldGoalPct': { num: 'kicking:fieldGoalsMade', den: 'kicking:fieldGoalAttempts', scale: 100, decimals: 1 },
  'kicking:extraPointPct': { num: 'kicking:extraPointsMade', den: 'kicking:extraPointAttempts', scale: 100, decimals: 1 },
  'kicking:avgKickoffReturnYards': { num: 'kicking:kickoffReturnYards', den: 'kicking:kickoffReturns', scale: 1, decimals: 1 },
  'punting:grossAvgPuntYards': { num: 'punting:puntYards', den: 'punting:punts', scale: 1, decimals: 1 },
  'punting:avgPuntReturnYards': { num: 'punting:puntReturnYards', den: 'punting:puntReturns', scale: 1, decimals: 1 }
};

export function isPostseasonOrConfChampEvent(ev) {
  if (!ev) return false;
  if (String(ev.seasonTypeId || '') === '3') return true;
  const h = String(ev.headline || '');
  if (!h) return false;
  if (/\bchampionship\b/i.test(h) && !/\b(classic|kickoff)\b/i.test(h)) return true;
  if (Number(ev.weekNumber) >= 13 && /\btitle game\b/i.test(h)) return true;
  return false;
}

async function fetchTeamPostseasonGameStats(teamId, completedPostEvents, { force = false } = {}) {
  if (!Array.isArray(completedPostEvents) || completedPostEvents.length === 0) {
    return { gameStatMaps: [], loadedCount: 0 };
  }
  const encodedTeamId = encodeURIComponent(String(teamId));
  const responses = await Promise.all(
    completedPostEvents.map((ev) => {
      const eid = encodeURIComponent(String(ev.id));
      const url = `${CORE_BASE}/events/${eid}/competitions/${eid}/competitors/${encodedTeamId}/statistics`;
      return fetchOptionalJson(url, 300000, { force });
    })
  );

  const gameStatMaps = [];
  responses.forEach((raw) => {
    const cats = raw?.splits?.categories;
    if (!Array.isArray(cats) || cats.length === 0) return;
    const map = {};
    cats.forEach((cat) => {
      const catName = cat?.name || '';
      (cat?.stats || []).forEach((s) => {
        if (!s?.name) return;
        const val = typeof s.value === 'number' ? s.value : Number(s.value);
        if (Number.isFinite(val)) {
          map[`${catName}:${s.name}`] = val;
        }
      });
    });
    gameStatMaps.push(map);
  });

  return {
    gameStatMaps,
    loadedCount: gameStatMaps.length
  };
}

function cleanZero(num) {
  if (!Number.isFinite(num)) return null;
  return Math.abs(num) < 1e-9 ? 0 : num;
}

function formatSplitNumber(val, decimals = 1, { trimZeroDecimals = false } = {}) {
  const n = cleanZero(val);
  if (n === null) return '—';
  const rounded = decimals === 0 ? Math.round(n) : Number(n.toFixed(decimals));
  const safe = Math.abs(rounded) < 1e-9 ? 0 : rounded;
  if (decimals === 0) {
    return safe.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: trimZeroDecimals ? 0 : decimals,
    maximumFractionDigits: decimals
  });
}

function formatPossessionMMSS(totalSeconds) {
  const n = cleanZero(totalSeconds);
  if (n === null || n < 0) return '—';
  const rounded = Math.round(n);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function normalizeTeamStatistics(statsRaw, splitContext = null) {
  const catsRaw = statsRaw?.results?.stats?.categories;
  if (!Array.isArray(catsRaw) || catsRaw.length === 0) {
    return null;
  }

  // Raw season numeric map keyed by `${cat.name}:${stat.name}`
  const seasonNumericMap = {};
  const seasonDisplayMap = {};
  catsRaw.forEach((cat) => {
    const catName = cat?.name || 'general';
    (cat?.stats || []).forEach((s) => {
      const statKey = s?.name || '';
      if (!statKey) return;
      const key = `${catName}:${statKey}`;
      if (seasonNumericMap[key] !== undefined) return;
      const num = typeof s.value === 'number' ? s.value : Number(s.value);
      seasonNumericMap[key] = Number.isFinite(num) ? num : NaN;
      seasonDisplayMap[key] = s.displayValue ?? String(s.value ?? '0');
    });
  });

  const regGames = Number(splitContext?.regularGames) || 0;
  const postGames = Number(splitContext?.postseasonGames) || 0;
  const totalGames = regGames + postGames;
  const postGameStatMaps = Array.isArray(splitContext?.postGameStatMaps) ? splitContext.postGameStatMaps : [];
  const loadedPostGames = Number(splitContext?.loadedPostGames) || 0;
  const postseasonGameLabels = Array.isArray(splitContext?.postseasonGameLabels)
    ? splitContext.postseasonGameLabels
    : [];
  const hasAllPostStats = postGames === 0 || (loadedPostGames === postGames && postGameStatMaps.length === postGames);
  const hasSplitContext = Boolean(splitContext && totalGames > 0);

  const getSeasonNum = (key) => {
    if (Number.isFinite(seasonNumericMap[key])) return seasonNumericMap[key];
    const alias = POST_GAME_STAT_ALIASES[key];
    if (alias && Number.isFinite(seasonNumericMap[alias])) return seasonNumericMap[alias];
    return null;
  };

  const getPostGameVal = (gameMap, key) => {
    if (Number.isFinite(gameMap[key])) return gameMap[key];
    const alias = POST_GAME_STAT_ALIASES[key];
    if (alias && Number.isFinite(gameMap[alias])) return gameMap[alias];
    return null;
  };

  // Returns { seasonVal, postTotal, regTotal, okPost, okReg } for an additive counting stat key
  const getAdditiveSplit = (key) => {
    const seasonVal = getSeasonNum(key);
    if (seasonVal === null || !hasSplitContext) {
      return { seasonVal, postTotal: null, regTotal: null, okPost: false, okReg: false };
    }
    if (postGames === 0) {
      return { seasonVal, postTotal: null, regTotal: seasonVal, okPost: false, okReg: regGames > 0 };
    }
    if (!hasAllPostStats) {
      return { seasonVal, postTotal: null, regTotal: null, okPost: false, okReg: false };
    }
    let sum = 0;
    let foundAny = false;
    for (const gm of postGameStatMaps) {
      const v = getPostGameVal(gm, key);
      if (v !== null) {
        sum += v;
        foundAny = true;
      }
    }
    if (!foundAny && seasonVal !== 0) {
      return { seasonVal, postTotal: null, regTotal: null, okPost: false, okReg: false };
    }
    const postTotal = cleanZero(sum);
    let regTotal = cleanZero(seasonVal - postTotal);
    if (!SIGNED_COUNTING_KEYS.has(key) && regTotal !== null && regTotal < 0) {
      regTotal = 0;
    }
    return { seasonVal, postTotal, regTotal, okPost: true, okReg: regGames > 0 };
  };

  const buildPasserRating = (yards, tds, comps, ints, atts) => {
    if (
      yards === null ||
      tds === null ||
      comps === null ||
      ints === null ||
      atts === null ||
      atts <= 0
    ) {
      return null;
    }
    return ((8.4 * yards) + (330 * tds) + (100 * comps) - (200 * ints)) / atts;
  };

  const computeSplitFields = (catName, statKey, seasonVal) => {
    const fullKey = `${catName}:${statKey}`;
    const empty = {
      regPerGameValue: '—',
      regPerGameNumeric: null,
      postValue: '—',
      postNumeric: null,
      postPerGameValue: '—',
      postTooltip: '',
      totalPerGameValue: '—',
      totalPerGameNumeric: null
    };

    if (!hasSplitContext) {
      return empty;
    }

    const withPostTooltip = (postNum, decimals = 1, isTime = false) => {
      if (postNum === null || postGames <= 1) return '';
      const totalStr = isTime ? formatPossessionMMSS(postNum) : formatSplitNumber(postNum, decimals, { trimZeroDecimals: decimals === 0 });
      const perGmStr = isTime
        ? formatPossessionMMSS(postNum / postGames)
        : formatSplitNumber(postNum / postGames, 1);
      return `${totalStr} total (${perGmStr}/gm across ${postGames} postseason games)`;
    };

    // 1. Games Played
    if (GAMES_PLAYED_STAT_NAMES.has(statKey)) {
      return {
        regPerGameValue: String(regGames),
        regPerGameNumeric: regGames,
        postValue: String(postGames),
        postNumeric: postGames,
        postPerGameValue: String(postGames),
        postTooltip: postGames > 0 && postseasonGameLabels.length ? postseasonGameLabels.join(', ') : '',
        totalPerGameValue: '—',
        totalPerGameNumeric: null
      };
    }

    // 2. Compound a-b stats
    const compoundKeys = COMPOUND_STAT_SPECS[fullKey];
    if (compoundKeys) {
      const a = getAdditiveSplit(compoundKeys[0]);
      const b = getAdditiveSplit(compoundKeys[1]);
      const regPerGameValue =
        a.okReg && b.okReg
          ? `${formatSplitNumber(a.regTotal / regGames, 1)}-${formatSplitNumber(b.regTotal / regGames, 1)}`
          : '—';
      const postValue =
        a.okPost && b.okPost
          ? `${formatSplitNumber(a.postTotal, 0)}-${formatSplitNumber(b.postTotal, 0)}`
          : '—';
      const postPerGameValue =
        a.okPost && b.okPost && postGames > 0
          ? `${formatSplitNumber(a.postTotal / postGames, 1)}-${formatSplitNumber(b.postTotal / postGames, 1)}`
          : '—';
      const totalPerGameValue =
        a.seasonVal !== null && b.seasonVal !== null && totalGames > 0
          ? `${formatSplitNumber(a.seasonVal / totalGames, 1)}-${formatSplitNumber(b.seasonVal / totalGames, 1)}`
          : '—';
      return {
        regPerGameValue,
        regPerGameNumeric: a.okReg ? cleanZero(a.regTotal / regGames) : null,
        postValue,
        postNumeric: a.okPost ? a.postTotal : null,
        postPerGameValue,
        postTooltip:
          a.okPost && b.okPost && postGames > 1
            ? `${postValue} total (${postPerGameValue}/gm across ${postGames} postseason games)`
            : '',
        totalPerGameValue,
        totalPerGameNumeric: a.seasonVal !== null && totalGames > 0 ? cleanZero(a.seasonVal / totalGames) : null
      };
    }

    // 3. Already-per-game stats
    const perGameNumerator =
      statKey === 'totalPointsPerGame' ? 'scoring:totalPoints' : PER_GAME_STAT_NUMERATORS[fullKey];
    if (perGameNumerator) {
      const numSplit = getAdditiveSplit(perGameNumerator);
      const regNum = numSplit.okReg ? cleanZero(numSplit.regTotal / regGames) : null;
      const postNum = numSplit.okPost && postGames > 0 ? cleanZero(numSplit.postTotal / postGames) : null;
      const totNum = numSplit.seasonVal !== null && totalGames > 0 ? cleanZero(numSplit.seasonVal / totalGames) : null;
      return {
        regPerGameValue: formatSplitNumber(regNum, 1),
        regPerGameNumeric: regNum,
        postValue: formatSplitNumber(postNum, 1),
        postNumeric: postNum,
        postPerGameValue: formatSplitNumber(postNum, 1),
        postTooltip:
          numSplit.okPost && postGames > 1
            ? `${formatSplitNumber(numSplit.postTotal, 0)} total (${formatSplitNumber(postNum, 1)}/gm across ${postGames} postseason games)`
            : '',
        totalPerGameValue: formatSplitNumber(totNum, 1),
        totalPerGameNumeric: totNum
      };
    }

    // 4a. Ratio / Percentage stats
    const ratioSpec = RATIO_STAT_SPECS[fullKey];
    if (ratioSpec) {
      const numSplit = getAdditiveSplit(ratioSpec.num);
      const denSplit = getAdditiveSplit(ratioSpec.den);
      const computeRate = (n, d) => {
        if (n === null || d === null || d <= 0) return null;
        return cleanZero((n / d) * ratioSpec.scale);
      };
      const regRate = numSplit.okReg && denSplit.okReg ? computeRate(numSplit.regTotal, denSplit.regTotal) : null;
      const postRate = numSplit.okPost && denSplit.okPost ? computeRate(numSplit.postTotal, denSplit.postTotal) : null;
      const totRate =
        numSplit.seasonVal !== null && denSplit.seasonVal !== null
          ? computeRate(numSplit.seasonVal, denSplit.seasonVal)
          : Number.isFinite(seasonVal)
            ? cleanZero(seasonVal)
            : null;
      return {
        regPerGameValue: formatSplitNumber(regRate, ratioSpec.decimals),
        regPerGameNumeric: regRate,
        postValue: formatSplitNumber(postRate, ratioSpec.decimals),
        postNumeric: postRate,
        postPerGameValue: formatSplitNumber(postRate, ratioSpec.decimals),
        postTooltip:
          postRate !== null && postGames > 1
            ? `Combined rate across ${postGames} postseason games`
            : '',
        totalPerGameValue: formatSplitNumber(totRate, ratioSpec.decimals),
        totalPerGameNumeric: totRate
      };
    }

    // 4b. NCAA Passer Rating (QBRating)
    if (fullKey === 'passing:QBRating') {
      const yds = getAdditiveSplit('passing:netPassingYards');
      const tds = getAdditiveSplit('passing:passingTouchdowns');
      const comps = getAdditiveSplit('passing:completions');
      const ints = getAdditiveSplit('passing:interceptions');
      const atts = getAdditiveSplit('passing:passingAttempts');
      const regQb =
        yds.okReg && tds.okReg && comps.okReg && ints.okReg && atts.okReg
          ? buildPasserRating(yds.regTotal, tds.regTotal, comps.regTotal, ints.regTotal, atts.regTotal)
          : null;
      const postQb =
        yds.okPost && tds.okPost && comps.okPost && ints.okPost && atts.okPost
          ? buildPasserRating(yds.postTotal, tds.postTotal, comps.postTotal, ints.postTotal, atts.postTotal)
          : null;
      const totQb = Number.isFinite(seasonVal)
        ? cleanZero(seasonVal)
        : buildPasserRating(yds.seasonVal, tds.seasonVal, comps.seasonVal, ints.seasonVal, atts.seasonVal);
      return {
        regPerGameValue: formatSplitNumber(regQb, 1),
        regPerGameNumeric: cleanZero(regQb),
        postValue: formatSplitNumber(postQb, 1),
        postNumeric: cleanZero(postQb),
        postPerGameValue: formatSplitNumber(postQb, 1),
        postTooltip:
          postQb !== null && postGames > 1
            ? `Combined passer rating across ${postGames} postseason games`
            : '',
        totalPerGameValue: formatSplitNumber(totQb, 1),
        totalPerGameNumeric: cleanZero(totQb)
      };
    }

    // 4c. Weighted Net Punt Average
    if (fullKey === 'punting:netAvgPuntYards') {
      const totPunts = getSeasonNum('punting:punts');
      const seasonNet = Number.isFinite(seasonVal) ? seasonVal : null;
      let postNet = null;
      let regNet = null;
      if (postGames === 0) {
        regNet = seasonNet;
      } else if (hasAllPostStats && totPunts !== null && seasonNet !== null) {
        let weightedPostSum = 0;
        let postPuntsSum = 0;
        postGameStatMaps.forEach((gm) => {
          const p = getPostGameVal(gm, 'punting:punts');
          const net = getPostGameVal(gm, 'punting:netAvgPuntYards');
          if (p !== null && p > 0 && net !== null) {
            weightedPostSum += net * p;
            postPuntsSum += p;
          }
        });
        if (postPuntsSum > 0) {
          postNet = cleanZero(weightedPostSum / postPuntsSum);
        }
        const regPunts = totPunts - postPuntsSum;
        if (regPunts > 0) {
          regNet = cleanZero((seasonNet * totPunts - weightedPostSum) / regPunts);
        }
      }
      return {
        regPerGameValue: formatSplitNumber(regNet, 1),
        regPerGameNumeric: regNet,
        postValue: formatSplitNumber(postNet, 1),
        postNumeric: postNet,
        postPerGameValue: formatSplitNumber(postNet, 1),
        postTooltip:
          postNet !== null && postGames > 1
            ? `Weighted net punt average across ${postGames} postseason games`
            : '',
        totalPerGameValue: formatSplitNumber(seasonNet, 1),
        totalPerGameNumeric: seasonNet
      };
    }

    // 4d. Touchback % & Red Zone % (no direct denominator exposed by ESPN)
    if (fullKey === 'kicking:touchbackPct' || /^miscellaneous:redzone.*Pct$/.test(fullKey)) {
      const decimals = fullKey === 'kicking:touchbackPct' ? 0 : 2;
      const totVal = Number.isFinite(seasonVal) ? cleanZero(seasonVal) : null;
      let postVals = [];
      if (postGames > 0 && hasAllPostStats) {
        postVals = postGameStatMaps
          .map((gm) => getPostGameVal(gm, fullKey))
          .filter((v) => v !== null);
      }
      const allPostZero = postVals.length === 0 || postVals.every((v) => Math.abs(v) < 1e-9);
      const isAllZero = totVal === 0 && allPostZero;
      const postRate =
        postGames > 0 && hasAllPostStats && postVals.length > 0
          ? cleanZero(postVals.reduce((a, b) => a + b, 0) / postVals.length)
          : null;
      const regRate = postGames === 0 ? totVal : isAllZero ? 0 : null;
      return {
        regPerGameValue: formatSplitNumber(regRate, decimals),
        regPerGameNumeric: regRate,
        postValue: formatSplitNumber(postRate, decimals),
        postNumeric: postRate,
        postPerGameValue: formatSplitNumber(postRate, decimals),
        postTooltip:
          postRate !== null && postGames > 1
            ? `Average across ${postGames} postseason games`
            : '',
        totalPerGameValue: formatSplitNumber(totVal, decimals),
        totalPerGameNumeric: totVal
      };
    }

    // 5. Max / Long stats
    if (LONG_MAX_STAT_NAMES.has(statKey)) {
      const totLong = Number.isFinite(seasonVal) ? cleanZero(seasonVal) : null;
      let postMax = null;
      if (postGames > 0 && hasAllPostStats) {
        const vals = postGameStatMaps
          .map((gm) => getPostGameVal(gm, fullKey))
          .filter((v) => v !== null);
        if (vals.length > 0) {
          postMax = cleanZero(Math.max(...vals));
        }
      }
      const regLong =
        totLong !== null && (postGames === 0 || (postMax !== null && postMax < totLong))
          ? totLong
          : null;
      return {
        regPerGameValue: formatSplitNumber(regLong, 0),
        regPerGameNumeric: regLong,
        postValue: formatSplitNumber(postMax, 0),
        postNumeric: postMax,
        postPerGameValue: formatSplitNumber(postMax, 0),
        postTooltip: postMax !== null ? 'Longest play in postseason / conference championship' : '',
        totalPerGameValue: '—',
        totalPerGameNumeric: null
      };
    }

    // 6. Possession Time (formatted as MM:SS)
    if (fullKey === 'miscellaneous:possessionTimeSeconds') {
      const sp = getAdditiveSplit(fullKey);
      const regSec = sp.okReg ? cleanZero(sp.regTotal / regGames) : null;
      const postSec = sp.okPost ? sp.postTotal : null;
      const totSec = sp.seasonVal !== null && totalGames > 0 ? cleanZero(sp.seasonVal / totalGames) : null;
      return {
        regPerGameValue: formatPossessionMMSS(regSec),
        regPerGameNumeric: regSec,
        postValue: formatPossessionMMSS(postSec),
        postNumeric: postSec,
        postPerGameValue: postSec !== null && postGames > 0 ? formatPossessionMMSS(postSec / postGames) : '—',
        postTooltip: withPostTooltip(postSec, 0, true),
        totalPerGameValue: formatPossessionMMSS(totSec),
        totalPerGameNumeric: totSec
      };
    }

    // 7. Additive counting stats
    const sp = getAdditiveSplit(fullKey);
    const regNum = sp.okReg ? cleanZero(sp.regTotal / regGames) : null;
    const postNum = sp.okPost ? sp.postTotal : null;
    const totNum = sp.seasonVal !== null && totalGames > 0 ? cleanZero(sp.seasonVal / totalGames) : null;
    return {
      regPerGameValue: formatSplitNumber(regNum, 1),
      regPerGameNumeric: regNum,
      postValue: formatSplitNumber(postNum, 0),
      postNumeric: postNum,
      postPerGameValue: postNum !== null && postGames > 0 ? formatSplitNumber(postNum / postGames, 1) : '—',
      postTooltip: withPostTooltip(postNum, 0, false),
      totalPerGameValue: formatSplitNumber(totNum, 1),
      totalPerGameNumeric: totNum
    };
  };

  const statLookup = {};
  const categories = catsRaw.map((cat) => {
    const catName = cat.name || 'general';
    const seenStatNames = new Set();
    const items = [];

    (cat.stats || []).forEach((s) => {
      const statKey = s?.name || '';
      if (!statKey || seenStatNames.has(statKey)) return;
      seenStatNames.add(statKey);

      const rawNum = typeof s.value === 'number' ? s.value : Number(s.value ?? 0);
      const safeNum = Number.isFinite(rawNum) ? rawNum : 0;
      const splitFields = computeSplitFields(catName, statKey, safeNum);
      const item = {
        name: statKey,
        label: s.displayName || statKey,
        shortLabel: s.shortDisplayName || s.abbreviation || s.displayName || statKey,
        description: s.description || '',
        teamValue: s.displayValue ?? String(s.value ?? '0'),
        teamNumeric: safeNum,
        rankDisplayValue: s.rankDisplayValue || '',
        ...splitFields
      };
      items.push(item);

      if (!statLookup[`${catName}:${statKey}`]) {
        statLookup[`${catName}:${statKey}`] = item;
      }
    });

    return {
      name: catName,
      displayName: cat.displayName || catName || 'Team Stats',
      groupKey: mapTeamStatGroupKey(catName),
      items
    };
  });

  return {
    seasonYear: statsRaw?.requestedSeason?.year || statsRaw?.season?.year || null,
    categories,
    statLookup,
    splitMeta: {
      totalGames,
      regularGames: regGames,
      postseasonGames: postGames,
      postseasonGameLabels,
      hasPostseasonStats: hasAllPostStats && (postGames === 0 || loadedPostGames === postGames)
    }
  };
}

export function buildTeamStatsComparison(statsA, statsB, splitMode = 'total') {
  if (!statsA?.statLookup || !statsB?.statLookup) {
    return [];
  }
  const getModeValues = (item) => {
    switch (splitMode) {
      case 'regPerGame':
        return { value: item.regPerGameValue, numeric: item.regPerGameNumeric };
      case 'post':
        return { value: item.postValue, numeric: item.postNumeric };
      case 'totalPerGame':
        return { value: item.totalPerGameValue, numeric: item.totalPerGameNumeric };
      case 'total':
      default:
        return { value: item.teamValue, numeric: item.teamNumeric };
    }
  };
  return TEAM_STAT_COMPARISON_SPECS.map((spec) => {
    const aItem = statsA.statLookup[spec.key];
    const bItem = statsB.statLookup[spec.key];
    if (!aItem || !bItem) return null;
    const a = getModeValues(aItem);
    const b = getModeValues(bItem);
    const aMissing = !a.value || a.value === '—' || a.numeric === null;
    const bMissing = !b.value || b.value === '—' || b.numeric === null;
    if (aMissing && bMissing) return null;
    return {
      label: spec.label,
      teamAValue: a.value || '—',
      teamANumeric: Number.isFinite(a.numeric) ? a.numeric : 0,
      teamBValue: b.value || '—',
      teamBNumeric: Number.isFinite(b.numeric) ? b.numeric : 0
    };
  }).filter(Boolean);
}

function buildSplitEventsFromRaw(schedRegRes, schedPostRes) {
  const rawEvents = [
    ...(Array.isArray(schedRegRes?.events) ? schedRegRes.events : []),
    ...(Array.isArray(schedPostRes?.events) ? schedPostRes.events : [])
  ];
  const seen = new Set();
  const completedRegEvents = [];
  const completedPostEvents = [];
  rawEvents.forEach((rawEv) => {
    const eid = String(rawEv?.id || '');
    if (!eid || seen.has(eid)) return;
    seen.add(eid);
    const ev = normalizeEvent(rawEv);
    if (!(ev.state === 'post' || ev.completed)) return;
    if (isPostseasonOrConfChampEvent(ev)) {
      completedPostEvents.push(ev);
    } else {
      completedRegEvents.push(ev);
    }
  });
  return { completedRegEvents, completedPostEvents };
}

export async function getTeamComparisonStatistics(teamId, { season = null, force = false } = {}) {
  const id = String(teamId);
  const encodedId = encodeURIComponent(id);
  const seasonYear = Number(season) || new Date().getFullYear();

  const [teamInfoRes, schedRegRes, schedPostRes, statsRes] = await Promise.all([
    fetchOptionalJson(`${BASE}/teams/${encodedId}`, 60000, { force }),
    fetchJson(`${BASE}/teams/${encodedId}/schedule?season=${seasonYear}&seasontype=2`, 30000, { force }).catch(() => ({ events: [] })),
    fetchOptionalJson(`${BASE}/teams/${encodedId}/schedule?season=${seasonYear}&seasontype=3`, 60000, { force }),
    fetchOptionalJson(`${BASE}/teams/${encodedId}/statistics?season=${seasonYear}`, 60000, { force })
  ]);

  const rawTeam = teamInfoRes?.team || schedRegRes?.team || {};
  const { logo, logoDark } = getLogoUrls(rawTeam);
  const parentGroupId = String(rawTeam.groups?.parent?.id || '');
  const division = parentGroupId === '80' ? 'FBS' : parentGroupId === '81' ? 'FCS' : 'D2/D3';

  const team = {
    id: String(rawTeam.id || id),
    displayName: rawTeam.displayName || rawTeam.location || 'Team',
    shortName: rawTeam.shortDisplayName || rawTeam.nickname || rawTeam.location || 'Team',
    abbreviation: rawTeam.abbreviation || '',
    color: rawTeam.color ? `#${String(rawTeam.color).replace(/^#/, '')}` : null,
    alternateColor: rawTeam.alternateColor ? `#${String(rawTeam.alternateColor).replace(/^#/, '')}` : null,
    logo,
    logoDark,
    division
  };

  let stats = null;
  if (Array.isArray(statsRes?.results?.stats?.categories) && statsRes.results.stats.categories.length > 0) {
    const { completedRegEvents, completedPostEvents } = buildSplitEventsFromRaw(schedRegRes, schedPostRes);
    const { gameStatMaps, loadedCount } = await fetchTeamPostseasonGameStats(id, completedPostEvents, { force });
    const splitContext = {
      regularGames: completedRegEvents.length,
      postseasonGames: completedPostEvents.length,
      postseasonGameLabels: completedPostEvents.map((ev) => ev.headline || ev.shortName || 'Postseason Game'),
      postGameStatMaps: gameStatMaps,
      loadedPostGames: loadedCount
    };
    stats = normalizeTeamStatistics(statsRes, splitContext);
  }

  return {
    team,
    seasonYear,
    stats
  };
}

function parseRecordGames(recStr) {
  const parts = String(recStr || '').split('-').map((n) => Number(n));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return -1;
  return parts.reduce((sum, n) => sum + n, 0);
}

function computeSeasonSummary(teamId, games) {
  let wins = 0;
  let losses = 0;
  let ties = 0;
  let confWins = 0;
  let confLosses = 0;
  let latestRegularConfRecord = '';
  let latestRegularConfTotal = -1;
  let latestAnyConfRecord = '';
  let latestAnyConfTotal = -1;
  let homeWins = 0;
  let homeLosses = 0;
  let awayWins = 0;
  let awayLosses = 0;
  let pointsFor = 0;
  let pointsAgainst = 0;
  let completedCount = 0;
  const resultsSeq = [];

  games.forEach((g) => {
    if (!g.isPast) return;
    completedCount += 1;
    const pf = Number(g.teamComp.score);
    const pa = Number(g.opponent.score);
    if (Number.isFinite(pf)) pointsFor += pf;
    if (Number.isFinite(pa)) pointsAgainst += pa;

    const compConfRec = String((g.teamComp && g.teamComp.confRecord) || '').trim();
    if (/^\d+-\d+(?:-\d+)?$/.test(compConfRec)) {
      const confTotal = parseRecordGames(compConfRec);
      if (confTotal >= latestAnyConfTotal) {
        latestAnyConfTotal = confTotal;
        latestAnyConfRecord = compConfRec;
      }
      if (String(g.seasonTypeId || '') !== '3' && confTotal >= latestRegularConfTotal) {
        latestRegularConfTotal = confTotal;
        latestRegularConfRecord = compConfRec;
      }
    }

    if (g.result === 'W') {
      wins += 1;
      resultsSeq.push('W');
      if (g.conferenceCompetition) confWins += 1;
      if (!g.neutralSite) {
        if (g.isHome) homeWins += 1;
        else awayWins += 1;
      }
    } else if (g.result === 'L') {
      losses += 1;
      resultsSeq.push('L');
      if (g.conferenceCompetition) confLosses += 1;
      if (!g.neutralSite) {
        if (g.isHome) homeLosses += 1;
        else awayLosses += 1;
      }
    } else {
      ties += 1;
      resultsSeq.push('T');
    }
  });

  let streak = '-';
  if (resultsSeq.length > 0) {
    const last = resultsSeq[resultsSeq.length - 1];
    let count = 0;
    for (let i = resultsSeq.length - 1; i >= 0; i--) {
      if (resultsSeq[i] === last) count += 1;
      else break;
    }
    streak = `${last}${count}`;
  }

  const pointDiff = pointsFor - pointsAgainst;
  const confRecord = latestRegularConfRecord || latestAnyConfRecord || `${confWins}-${confLosses}`;
  return {
    completedCount,
    record: ties > 0 ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`,
    confRecord,
    homeRecord: `${homeWins}-${homeLosses}`,
    awayRecord: `${awayWins}-${awayLosses}`,
    pointsFor,
    pointsAgainst,
    ppg: completedCount > 0 ? (pointsFor / completedCount).toFixed(1) : '-',
    oppPpg: completedCount > 0 ? (pointsAgainst / completedCount).toFixed(1) : '-',
    pointDiff,
    pointDiffDisplay: completedCount > 0 ? (pointDiff > 0 ? `+${pointDiff}` : String(pointDiff)) : '-',
    streak
  };
}

export async function getTeamPageData(teamId, { season = null, force = false } = {}) {
  const id = String(teamId);
  const encodedId = encodeURIComponent(id);
  const seasonYear = Number(season) || new Date().getFullYear();

  const [teamInfoRes, schedRegRes, schedPostRes, statsRes] = await Promise.all([
    fetchJson(`${BASE}/teams/${encodedId}`, 60000, { force }),
    fetchJson(`${BASE}/teams/${encodedId}/schedule?season=${seasonYear}&seasontype=2`, 30000, { force }).catch(() => ({ events: [] })),
    fetchOptionalJson(`${BASE}/teams/${encodedId}/schedule?season=${seasonYear}&seasontype=3`, 60000, { force }),
    fetchOptionalJson(`${BASE}/teams/${encodedId}/statistics?season=${seasonYear}`, 60000, { force })
  ]);

  const rawTeam = teamInfoRes?.team || schedRegRes?.team || {};
  const { logo, logoDark } = getLogoUrls(rawTeam);
  const parentGroupId = String(rawTeam.groups?.parent?.id || '');
  const division = parentGroupId === '80' ? 'FBS' : parentGroupId === '81' ? 'FCS' : 'D2/D3';

  const currentSeasonYear =
    schedRegRes?.season?.year ||
    statsRes?.season?.year ||
    new Date().getFullYear();

  const team = {
    id: String(rawTeam.id || id),
    displayName: rawTeam.displayName || rawTeam.location || 'Team',
    shortName: rawTeam.shortDisplayName || rawTeam.nickname || rawTeam.location || 'Team',
    location: rawTeam.location || '',
    nickname: rawTeam.name || rawTeam.nickname || '',
    abbreviation: rawTeam.abbreviation || '',
    color: rawTeam.color ? `#${String(rawTeam.color).replace(/^#/, '')}` : null,
    alternateColor: rawTeam.alternateColor ? `#${String(rawTeam.alternateColor).replace(/^#/, '')}` : null,
    logo,
    logoDark,
    standingSummary: rawTeam.standingSummary || schedRegRes?.team?.standingSummary || '',
    recordSummary: rawTeam.record?.items?.find((r) => r.type === 'total')?.summary || schedRegRes?.team?.recordSummary || '',
    conferenceId: rawTeam.groups?.id ? String(rawTeam.groups.id) : null,
    division
  };

  // Merge Regular Season (seasontype=2) + Postseason (seasontype=3) events uniquely
  const rawEvents = [
    ...(Array.isArray(schedRegRes?.events) ? schedRegRes.events : []),
    ...(Array.isArray(schedPostRes?.events) ? schedPostRes.events : [])
  ];
  const seenEventIds = new Set();
  const mergedEvents = [];

  rawEvents.forEach((rawEv) => {
    const eid = String(rawEv?.id || '');
    if (!eid || seenEventIds.has(eid)) return;
    seenEventIds.add(eid);
    const ev = normalizeEvent(rawEv);
    const isHome = ev.home.id === id;
    const teamComp = isHome ? ev.home : ev.away;
    const opponent = isHome ? ev.away : ev.home;
    const isPast = ev.state === 'post' || ev.completed;
    const isLive = ev.state === 'in';
    const isFuture = !isPast && !isLive;

    let result = '';
    if (isPast) {
      const ts = Number(teamComp.score);
      const os = Number(opponent.score);
      if (teamComp.winner || (Number.isFinite(ts) && Number.isFinite(os) && ts > os)) {
        result = 'W';
      } else if (opponent.winner || (Number.isFinite(ts) && Number.isFinite(os) && ts < os)) {
        result = 'L';
      } else if (Number.isFinite(ts) && Number.isFinite(os)) {
        result = 'T';
      }
    }

    mergedEvents.push({
      ...ev,
      isHome,
      teamComp,
      opponent,
      venuePrefix: ev.neutralSite ? 'vs' : isHome ? 'vs' : '@',
      venueTag: ev.neutralSite ? 'Neutral' : isHome ? 'Home' : 'Away',
      isPast,
      isLive,
      isFuture,
      result
    });
  });

  mergedEvents.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const completedEvents = mergedEvents.filter((e) => e.isPast);
  const completedPostEvents = completedEvents.filter((e) => isPostseasonOrConfChampEvent(e));
  const completedRegEvents = completedEvents.filter((e) => !isPostseasonOrConfChampEvent(e));

  const seasonSummary = computeSeasonSummary(id, mergedEvents);
  const regularSeasonSummary = computeSeasonSummary(id, completedRegEvents);
  const postseasonSummary = computeSeasonSummary(id, completedPostEvents);

  let stats = null;
  if (Array.isArray(statsRes?.results?.stats?.categories) && statsRes.results.stats.categories.length > 0) {
    const { gameStatMaps, loadedCount } = await fetchTeamPostseasonGameStats(id, completedPostEvents, { force });
    const splitContext = {
      regularGames: completedRegEvents.length,
      postseasonGames: completedPostEvents.length,
      postseasonGameLabels: completedPostEvents.map((ev) => ev.headline || ev.shortName || 'Postseason Game'),
      postGameStatMaps: gameStatMaps,
      loadedPostGames: loadedCount
    };
    stats = normalizeTeamStatistics(statsRes, splitContext);
  }

  return {
    team,
    seasonYear,
    currentSeasonYear,
    events: mergedEvents,
    seasonSummary,
    regularSeasonSummary,
    postseasonSummary,
    stats
  };
}

// ==================== LIVE STREAMS (PPV.ST, TIM-STREAMS.COM & STRMFREE.PK) & ESPN MATCHING ====================

export const STREAM_SOURCES = [
  { id: 'ppv', label: 'ppv.st', url: 'https://ppv.st' },
  { id: 'timstreams', label: 'tim-streams.com', url: 'https://tim-streams.com' },
  { id: 'strmfree', label: 'strmfree.pk', url: 'https://strmfree.pk' }
];

const ppvCache = { data: null, expiresAt: 0 };
const timStreamsCache = { data: null, expiresAt: 0 };
const strmFreeCache = { data: null, expiresAt: 0 };

const TEAM_MATCH_ALIASES = {
  'ole miss': ['mississippi', 'ole miss rebels'],
  'mississippi': ['ole miss', 'ole miss rebels'],
  'miami fl': ['miami', 'miami hurricanes'],
  'miami': ['miami fl', 'miami hurricanes'],
  'nc state': ['north carolina state', 'nc state wolfpack'],
  'north carolina state': ['nc state'],
  'uconn': ['connecticut', 'uconn huskies'],
  'connecticut': ['uconn', 'uconn huskies'],
  'app state': ['appalachian state', 'appalachian state mountaineers'],
  'appalachian state': ['app state'],
  'pitt': ['pittsburgh', 'pittsburgh panthers'],
  'pittsburgh': ['pitt'],
  'usc': ['southern california', 'southern cal', 'usc trojans'],
  'southern cal': ['usc', 'southern california'],
  'southern california': ['usc', 'southern cal'],
  'utsa': ['texas san antonio', 'utsa roadrunners'],
  'ul monroe': ['louisiana monroe', 'ulm'],
  'ulm': ['ul monroe', 'louisiana monroe'],
  'louisiana monroe': ['ul monroe', 'ulm'],
  'sam houston': ['sam houston state', 'shsu'],
  'usf': ['south florida', 'usf bulls'],
  'south florida': ['usf'],
  'fiu': ['florida international', 'fiu panthers'],
  'florida international': ['fiu'],
  'fau': ['florida atlantic', 'fau owls'],
  'florida atlantic': ['fau'],
  'smu': ['southern methodist', 'smu mustangs'],
  'tcu': ['texas christian', 'tcu horned frogs'],
  'byu': ['brigham young', 'byu cougars'],
  'ucf': ['central florida', 'ucf knights'],
  'unlv': ['nevada las vegas', 'unlv rebels'],
  'uab': ['alabama birmingham', 'uab blazers'],
  'lsu': ['louisiana state', 'lsu tigers'],
  'texas a m': ['texas a&m', 'texas am', 'tamu', 'ta&m', 'texas a m aggies'],
  'tamu': ['texas a m', 'texas a m aggies'],
  'ta m': ['texas a m', 'texas a m aggies'],
  'unc': ['north carolina', 'north carolina tar heels'],
  'north carolina': ['unc'],
  'fsu': ['florida state', 'florida state seminoles'],
  'florida state': ['fsu'],
  'uga': ['georgia', 'georgia bulldogs'],
  'bama': ['alabama', 'alabama crimson tide'],
  'umass': ['massachusetts', 'umass minutemen'],
  'massachusetts': ['umass'],
  'niu': ['northern illinois', 'niu huskies'],
  'bgsu': ['bowling green', 'bowling green falcons'],
  'ecu': ['east carolina', 'ecu pirates'],
  'wsu': ['washington state'],
  'osu': ['ohio state', 'oklahoma state', 'oregon state'],
  'csu': ['colorado state'],
  'sdsu': ['san diego state'],
  'sjsu': ['san jose state'],
  'utep': ['texas el paso']
};

function normalizeTeamMatchText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\(([^)]*)\)/g, ' $1 ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandTeamNameVariants(rawName) {
  const norm = normalizeTeamMatchText(rawName);
  if (!norm) return [];
  const variants = new Set([norm]);
  if (/\bst\b/.test(norm)) {
    variants.add(norm.replace(/\bst\b/g, 'state'));
  }
  if (/\bstate\b/.test(norm)) {
    variants.add(norm.replace(/\bstate\b/g, 'st'));
  }
  Array.from(variants).forEach((v) => {
    const directAliases = TEAM_MATCH_ALIASES[v];
    if (Array.isArray(directAliases)) {
      directAliases.forEach((a) => {
        const na = normalizeTeamMatchText(a);
        if (na) variants.add(na);
      });
    }
  });
  return Array.from(variants);
}

function scoreTeamTextMatch(rawTeamName, comp) {
  if (!rawTeamName || !comp) return 0;
  const targetVariants = expandTeamNameVariants(rawTeamName);
  if (targetVariants.length === 0) return 0;

  const compCandidates = [comp.displayName, comp.shortName, comp.location, comp.abbreviation]
    .flatMap(expandTeamNameVariants)
    .filter(Boolean);

  let bestScore = 0;
  targetVariants.forEach((target) => {
    compCandidates.forEach((cand) => {
      if (target === cand) {
        bestScore = Math.max(bestScore, 3);
      } else if (cand.length >= 4 && target.startsWith(`${cand} `)) {
        bestScore = Math.max(bestScore, 2);
      } else if (target.length >= 4 && cand.startsWith(`${target} `)) {
        bestScore = Math.max(bestScore, 2);
      }
    });
  });

  return bestScore;
}

function splitStreamMatchupParts(streamName) {
  const parts = String(streamName || '').split(/\s+(?:at|vs\.?|@)\s+/i);
  if (parts.length === 2) {
    return [parts[0].trim(), parts[1].trim()];
  }
  return null;
}

export function matchStreamToEspnEvent(stream, events) {
  if (!stream || !Array.isArray(events) || events.length === 0) {
    return null;
  }

  if (stream.espnEventId) {
    const exactIdMatch = events.find((ev) => String(ev?.id || '') === String(stream.espnEventId));
    if (exactIdMatch) return exactIdMatch;
  }

  if (!stream.name) {
    return null;
  }

  const parts = splitStreamMatchupParts(stream.name);
  if (!parts) return null;

  const [teamA, teamB] = parts;
  let bestEvent = null;
  let bestScore = 0;

  events.forEach((ev) => {
    const fwdA = scoreTeamTextMatch(teamA, ev.away);
    const fwdB = scoreTeamTextMatch(teamB, ev.home);
    const fwdTotal = fwdA > 0 && fwdB > 0 ? fwdA + fwdB : 0;

    const flipA = scoreTeamTextMatch(teamA, ev.home);
    const flipB = scoreTeamTextMatch(teamB, ev.away);
    const flipTotal = flipA > 0 && flipB > 0 ? flipA + flipB : 0;

    const total = Math.max(fwdTotal, flipTotal);
    if (total > bestScore) {
      bestScore = total;
      bestEvent = ev;
    }
  });

  return bestEvent;
}

function findBestStreamInListForEvent(event, streams) {
  if (!event || !event.away || !event.home || !Array.isArray(streams) || streams.length === 0) {
    return null;
  }

  if (event.id) {
    const directIdStream = streams.find(
      (s) =>
        s &&
        s.espnEventId &&
        String(s.espnEventId) === String(event.id) &&
        Array.isArray(s.feeds) &&
        s.feeds.length > 0
    );
    if (directIdStream) return directIdStream;
  }

  let bestStream = null;
  let bestScore = 0;

  streams.forEach((stream) => {
    if (!stream || !stream.name || !Array.isArray(stream.feeds) || stream.feeds.length === 0) {
      return;
    }
    const parts = splitStreamMatchupParts(stream.name);
    if (!parts) return;

    const [teamA, teamB] = parts;
    const fwdA = scoreTeamTextMatch(teamA, event.away);
    const fwdB = scoreTeamTextMatch(teamB, event.home);
    const fwdTotal = fwdA > 0 && fwdB > 0 ? fwdA + fwdB : 0;

    const flipA = scoreTeamTextMatch(teamA, event.home);
    const flipB = scoreTeamTextMatch(teamB, event.away);
    const flipTotal = flipA > 0 && flipB > 0 ? flipA + flipB : 0;

    const total = Math.max(fwdTotal, flipTotal);
    if (total === 0) return;

    if (
      total > bestScore ||
      (total === bestScore && stream.isLiveNow && bestStream && !bestStream.isLiveNow)
    ) {
      bestScore = total;
      bestStream = stream;
    }
  });

  return bestStream;
}

export function findStreamForEspnEvent(event, state) {
  if (!event || !state) return null;
  const preferred = state.watchSource || 'ppv';
  const orderedSources = [
    preferred,
    ...STREAM_SOURCES.map((s) => s.id).filter((id) => id !== preferred)
  ];
  const getList = (srcId) => {
    if (srcId === 'timstreams') return state.timStreams || [];
    if (srcId === 'strmfree') return state.strmFreeStreams || [];
    return state.ppvStreams || [];
  };

  for (const srcId of orderedSources) {
    const match = findBestStreamInListForEvent(event, getList(srcId));
    if (match) return match;
  }
  return null;
}

function scoreDirectTeamPairMatch(rawA, rawB) {
  const varsA = expandTeamNameVariants(rawA);
  const varsB = expandTeamNameVariants(rawB);
  let best = 0;
  varsA.forEach((a) => {
    varsB.forEach((b) => {
      if (a === b) {
        best = Math.max(best, 3);
      } else if (a.length >= 4 && b.startsWith(`${a} `)) {
        best = Math.max(best, 2);
      } else if (b.length >= 4 && a.startsWith(`${b} `)) {
        best = Math.max(best, 2);
      }
    });
  });
  return best;
}

export function findMatchingStreamInSource(referenceStreamOrSlot, candidateStreams, allEvents = []) {
  if (!referenceStreamOrSlot || !Array.isArray(candidateStreams) || candidateStreams.length === 0) {
    return null;
  }

  const refEvent = allEvents.length > 0 ? matchStreamToEspnEvent(referenceStreamOrSlot, allEvents) : null;
  if (refEvent) {
    const byEvent = candidateStreams.find((cand) => {
      const candEvent = matchStreamToEspnEvent(cand, allEvents);
      return candEvent && String(candEvent.id) === String(refEvent.id);
    });
    if (byEvent) return byEvent;
  }

  const refParts = splitStreamMatchupParts(referenceStreamOrSlot.name);
  if (refParts) {
    let bestCand = null;
    let bestScore = 0;
    candidateStreams.forEach((cand) => {
      const candParts = splitStreamMatchupParts(cand.name);
      if (!candParts) return;

      const fwdA = scoreDirectTeamPairMatch(refParts[0], candParts[0]);
      const fwdB = scoreDirectTeamPairMatch(refParts[1], candParts[1]);
      const fwdTotal = fwdA > 0 && fwdB > 0 ? fwdA + fwdB : 0;

      const flipA = scoreDirectTeamPairMatch(refParts[0], candParts[1]);
      const flipB = scoreDirectTeamPairMatch(refParts[1], candParts[0]);
      const flipTotal = flipA > 0 && flipB > 0 ? flipA + flipB : 0;

      const total = Math.max(fwdTotal, flipTotal);
      if (total > bestScore) {
        bestScore = total;
        bestCand = cand;
      }
    });
    if (bestCand) return bestCand;
  }

  const refNameNorm = normalizeTeamMatchText(referenceStreamOrSlot.name);
  if (refNameNorm) {
    const exactTitle = candidateStreams.find((c) => normalizeTeamMatchText(c.name) === refNameNorm);
    if (exactTitle) return exactTitle;
  }

  return null;
}

export async function getPpvStreams({ force = false } = {}) {
  if (!force && ppvCache.data && ppvCache.expiresAt > Date.now()) {
    return ppvCache.data;
  }

  const proxyUrl = `/api/ppv/streams${force ? '?force=1' : ''}`;
  let raw;
  try {
    const res = await fetch(proxyUrl);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    raw = await res.json();
  } catch (proxyErr) {
    const directRes = await fetch('https://api.ppv.st/api/streams');
    if (!directRes.ok) {
      throw new Error(proxyErr?.message || `HTTP ${directRes.status}`);
    }
    raw = await directRes.json();
  }

  const nowTs = Number(raw?.timestamp) || Math.floor(Date.now() / 1000);
  const rawCats = Array.isArray(raw?.streams) ? raw.streams : [];
  const categories = [];
  const streams = [];
  const seenIds = new Set();

  rawCats.forEach((cat) => {
    const catName = String(cat?.category || 'Other');
    const catStreams = Array.isArray(cat?.streams) ? cat.streams : [];
    categories.push({
      id: String(cat?.id || catName),
      name: catName,
      alwaysLive: Boolean(cat?.always_live),
      count: catStreams.length
    });

    catStreams.forEach((s) => {
      const sid = String(s?.id || '');
      if (!sid || seenIds.has(sid)) return;
      seenIds.add(sid);

      const primaryFeed = s?.iframe
        ? {
            id: sid,
            label: s.source_tag || s.tag || 'HD | Main',
            iframe: s.iframe,
            uriName: s.uri_name || '',
            source: 'ppv'
          }
        : null;

      const subFeeds = Array.isArray(s?.substreams)
        ? s.substreams
            .filter((sub) => Boolean(sub?.iframe))
            .map((sub) => ({
              id: String(sub.id || `${sid}-${sub.uri_name || sub.uri || Math.random()}`),
              label: sub.source_tag || sub.name || 'Alt Feed',
              iframe: sub.iframe,
              uriName: sub.uri_name || sub.uri || '',
              source: 'ppv'
            }))
        : [];

      const seenFeedUrls = new Set();
      const feeds = [primaryFeed, ...subFeeds].filter((f) => {
        if (!f || !f.iframe || seenFeedUrls.has(f.iframe)) return false;
        seenFeedUrls.add(f.iframe);
        return true;
      });

      if (feeds.length === 0) return;

      const uriName = String(s.uri_name || '');
      const tag = String(s.tag || '');
      const isCfb = tag === 'College Football' || uriName.startsWith('cfb/');
      const isFootball = catName === 'American Football' || isCfb;
      const startsAt = Number(s.starts_at || 0);
      const endsAt = Number(s.ends_at || 0);
      const alwaysLive = Boolean(s.always_live);
      const isLiveNow =
        alwaysLive || (startsAt > 0 && startsAt <= nowTs && (endsAt === 0 || nowTs <= endsAt));
      const viewers = Number(String(s.viewers || '0').replace(/,/g, '')) || 0;
      const externalUrl = uriName ? `https://ppv.st/live/${uriName}` : 'https://ppv.st';

      streams.push({
        id: sid,
        source: 'ppv',
        sourceLabel: 'ppv.st',
        name: String(s.name || 'Live Stream'),
        tag,
        category: catName,
        sourceTag: String(s.source_tag || tag || feeds[0].label || 'HD'),
        broadcast: '',
        poster: String(s.poster || ''),
        colors: Array.isArray(s.colors) && s.colors.length >= 2 ? s.colors : ['#006c47', '#3c6472'],
        uriName,
        ppvUrl: externalUrl,
        externalUrl,
        startsAt,
        endsAt,
        timeLabel: '',
        alwaysLive,
        isLiveNow,
        isCfb,
        isFootball,
        viewers,
        viewersDisplay: String(s.viewers || '0'),
        iframe: feeds[0].iframe,
        feeds
      });
    });
  });

  streams.sort((a, b) => {
    if (a.isCfb !== b.isCfb) return a.isCfb ? -1 : 1;
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    if (b.viewers !== a.viewers) return b.viewers - a.viewers;
    return (a.startsAt || 0) - (b.startsAt || 0);
  });

  const payload = { timestamp: nowTs, categories, streams };
  ppvCache.data = payload;
  ppvCache.expiresAt = Date.now() + 15000;
  return payload;
}

export async function getTimStreams({ force = false } = {}) {
  if (!force && timStreamsCache.data && timStreamsCache.expiresAt > Date.now()) {
    return timStreamsCache.data;
  }

  const res = await fetch(`/api/timstreams/streams${force ? '?force=1' : ''}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const raw = await res.json();
  const nowTs = Number(raw?.timestamp) || Math.floor(Date.now() / 1000);
  const rawStreams = Array.isArray(raw?.streams) ? raw.streams : [];
  const categories = Array.isArray(raw?.categories) ? raw.categories : [];

  const streams = rawStreams
    .map((s) => {
      const feeds = (Array.isArray(s.feeds) ? s.feeds : [])
        .filter((f) => Boolean(f?.iframe))
        .map((f) => ({
          id: String(f.id),
          label: String(f.label || 'Stream 1'),
          iframe: String(f.iframe),
          uriName: String(f.uriName || s.uriName || ''),
          source: 'timstreams'
        }));

      if (feeds.length === 0) return null;

      const externalUrl = String(s.externalUrl || 'https://tim-streams.com');
      return {
        id: String(s.id),
        source: 'timstreams',
        sourceLabel: 'tim-streams.com',
        name: String(s.name || 'Live Stream'),
        tag: String(s.tag || 'College Football'),
        category: String(s.category || 'College Football'),
        sourceTag: String(s.sourceTag || 'tim-streams.com'),
        broadcast: String(s.broadcast || ''),
        poster: String(s.poster || ''),
        colors: ['#006c47', '#1d4ed8'],
        uriName: String(s.uriName || ''),
        espnEventId: String(s.espnEventId || ''),
        ppvUrl: externalUrl,
        externalUrl,
        startsAt: Number(s.startsAt || 0),
        endsAt: Number(s.endsAt || 0),
        timeLabel: String(s.timeLabel || ''),
        alwaysLive: Boolean(s.alwaysLive),
        isLiveNow: Boolean(s.isLiveNow),
        isCfb: Boolean(s.isCfb),
        isFootball: Boolean(s.isFootball),
        viewers: Number(s.viewers || 0),
        viewersDisplay: String(s.viewersDisplay || ''),
        iframe: feeds[0].iframe,
        feeds
      };
    })
    .filter(Boolean);

  streams.sort((a, b) => {
    if (a.isCfb !== b.isCfb) return a.isCfb ? -1 : 1;
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    return (a.startsAt || Number.MAX_SAFE_INTEGER) - (b.startsAt || Number.MAX_SAFE_INTEGER);
  });

  const payload = { timestamp: nowTs, categories, streams };
  timStreamsCache.data = payload;
  timStreamsCache.expiresAt = Date.now() + 15000;
  return payload;
}

export async function getStrmFreeStreams({ force = false } = {}) {
  if (!force && strmFreeCache.data && strmFreeCache.expiresAt > Date.now()) {
    return strmFreeCache.data;
  }

  const res = await fetch(`/api/strmfree/streams${force ? '?force=1' : ''}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const raw = await res.json();
  const nowTs = Number(raw?.timestamp) || Math.floor(Date.now() / 1000);
  const rawStreams = Array.isArray(raw?.streams) ? raw.streams : [];
  const categories = Array.isArray(raw?.categories) ? raw.categories : [];

  const streams = rawStreams
    .map((s) => {
      const feeds = (Array.isArray(s.feeds) ? s.feeds : [])
        .filter((f) => Boolean(f?.iframe))
        .map((f) => ({
          id: String(f.id),
          label: String(f.label || 'Direct · FHD'),
          iframe: String(f.iframe),
          uriName: String(f.uriName || s.uriName || ''),
          source: 'strmfree'
        }));

      if (feeds.length === 0) return null;

      const externalUrl = String(s.externalUrl || 'https://strmfree.pk');
      const viewers = Number(s.viewers || 0);
      return {
        id: String(s.id),
        source: 'strmfree',
        sourceLabel: 'strmfree.pk',
        name: String(s.name || 'Live Stream'),
        tag: String(s.tag || 'College Football'),
        category: String(s.category || 'College Football'),
        sourceTag: String(s.sourceTag || 'strmfree.pk'),
        broadcast: String(s.broadcast || ''),
        poster: String(s.poster || ''),
        colors: ['#6b3fa0', '#1d4ed8'],
        uriName: String(s.uriName || ''),
        ppvUrl: externalUrl,
        externalUrl,
        startsAt: Number(s.startsAt || 0),
        endsAt: Number(s.endsAt || 0),
        timeLabel: String(s.timeLabel || ''),
        alwaysLive: Boolean(s.alwaysLive),
        isLiveNow: Boolean(s.isLiveNow),
        isCfb: Boolean(s.isCfb),
        isFootball: Boolean(s.isFootball),
        hasActiveSources: Boolean(s.hasActiveSources),
        viewers,
        viewersDisplay: viewers > 0 ? String(viewers) : '',
        iframe: feeds[0].iframe,
        feeds
      };
    })
    .filter(Boolean);

  streams.sort((a, b) => {
    if (a.isCfb !== b.isCfb) return a.isCfb ? -1 : 1;
    if (a.hasActiveSources !== b.hasActiveSources) return a.hasActiveSources ? -1 : 1;
    if (a.isLiveNow !== b.isLiveNow) return a.isLiveNow ? -1 : 1;
    if (b.viewers !== a.viewers) return b.viewers - a.viewers;
    return (a.startsAt || Number.MAX_SAFE_INTEGER) - (b.startsAt || Number.MAX_SAFE_INTEGER);
  });

  const payload = { timestamp: nowTs, categories, streams };
  strmFreeCache.data = payload;
  strmFreeCache.expiresAt = Date.now() + 15000;
  return payload;
}

async function fetchSeasonResultsClientFallback(season = null, force = false) {
  const seasonSuffix = /^\d{4}$/.test(String(season || '')) ? `&dates=${season}` : '';
  const [s80, s81] = await Promise.all([
    fetchJson(`${BASE}/scoreboard?groups=80&limit=5${seasonSuffix}`, 60000, { force }),
    fetchJson(`${BASE}/scoreboard?groups=81&limit=5${seasonSuffix}`, 60000, { force }).catch(() => ({}))
  ]);

  const seasonYear = Number(
    (/^\d{4}$/.test(String(season || '')) ? season : null) ||
      s80?.season?.year ||
      s80?.leagues?.[0]?.season?.year ||
      new Date().getFullYear()
  );
  const cutoffMs = Date.now() + 86400000;

  const collectTasks = (calRes, grp) => {
    const out = [];
    const calendar = calRes?.leagues?.[0]?.calendar || [];
    calendar.forEach((sec) => {
      const st = String(sec?.value || '');
      if (st !== '2' && st !== '3') return;
      (sec.entries || []).forEach((en) => {
        if (!en || en.value === undefined) return;
        const startMs = en.startDate ? new Date(en.startDate).getTime() : 0;
        if (!startMs || Number.isNaN(startMs) || startMs <= cutoffMs) {
          out.push({ grp, st, wk: String(en.value), label: en.label || `Week ${en.value}` });
        }
      });
    });
    if (out.length === 0) {
      for (let wk = 1; wk <= 16; wk += 1) {
        out.push({ grp, st: '2', wk: String(wk), label: `Week ${wk}` });
      }
    }
    return out;
  };

  const allTasks = [...collectTasks(s80, '80'), ...collectTasks(s81, '81')];
  const pages = await Promise.all(
    allTasks.map((tk) =>
      fetchJson(
        `${BASE}/scoreboard?groups=${tk.grp}&dates=${seasonYear}&seasontype=${tk.st}&week=${tk.wk}&limit=300`,
        300000,
        { force }
      )
        .then((d) => ({ tk, events: d?.events || [] }))
        .catch(() => ({ tk, events: [] }))
    )
  );

  const seenIds = new Set();
  const teams = {};
  const games = [];

  pages.forEach(({ tk, events }) => {
    events.forEach((ev) => {
      if (!ev?.id) return;
      const evId = String(ev.id);
      if (seenIds.has(evId)) return;
      seenIds.add(evId);

      const comp = ev.competitions?.[0] || {};
      const stType = ev.status?.type || comp.status?.type || {};
      if (stType.name === 'STATUS_CANCELED' || stType.name === 'STATUS_POSTPONED') return;
      if (!stType.completed && stType.state !== 'post') return;

      const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
      if (competitors.length < 2) return;
      const cAway = competitors.find((c) => c?.homeAway === 'away') || competitors[1];
      const cHome = competitors.find((c) => c?.homeAway === 'home') || competitors[0];
      const awayTeam = cAway?.team || {};
      const homeTeam = cHome?.team || {};
      const awayId = String(cAway?.id || awayTeam.id || '');
      const homeId = String(cHome?.id || homeTeam.id || '');
      if (!awayId || !homeId || awayId === homeId || /^-\d+$/.test(awayId) || /^-\d+$/.test(homeId)) return;

      const awayScore = Number(extractScore(cAway?.score));
      const homeScore = Number(extractScore(cHome?.score));
      if (!Number.isFinite(awayScore) || !Number.isFinite(homeScore) || awayScore === homeScore) return;

      const homeWon = cHome?.winner === true ? true : cAway?.winner === true ? false : homeScore > awayScore;
      const winnerId = homeWon ? homeId : awayId;
      const loserId = homeWon ? awayId : homeId;
      const winnerScore = homeWon ? homeScore : awayScore;
      const loserScore = homeWon ? awayScore : homeScore;

      [
        { id: awayId, raw: awayTeam },
        { id: homeId, raw: homeTeam }
      ].forEach(({ id, raw }) => {
        const existing = teams[id];
        const { logo } = getLogoUrls(raw);
        if (!existing || (!existing.logo && logo)) {
          teams[id] = {
            id,
            displayName: raw.displayName || raw.location || 'Team',
            shortName: raw.shortDisplayName || raw.nickname || raw.location || 'Team',
            location: raw.location || '',
            abbreviation: raw.abbreviation || raw.shortDisplayName || '',
            color: raw.color ? `#${String(raw.color).replace(/^#/, '')}` : null,
            alternateColor: raw.alternateColor ? `#${String(raw.alternateColor).replace(/^#/, '')}` : null,
            logo: logo || existing?.logo || ''
          };
        }
      });

      const weekNum = ev.week?.number ? Number(ev.week.number) : Number(tk.wk) || null;
      const seasonType = String(ev.seasonType?.id || ev.seasonType?.type || ev.season?.type || tk.st || '2');
      const weekLabel =
        ev.week?.text ||
        (ev.week?.number ? `Week ${ev.week.number}` : '') ||
        tk.label ||
        (seasonType === '3' ? 'Postseason' : weekNum ? `Week ${weekNum}` : '');

      games.push({
        id: evId,
        date: ev.date || comp.date || '',
        seasonType,
        weekNumber: weekNum,
        weekLabel,
        shortName: ev.shortName || `${teams[awayId].abbreviation || 'AWAY'} @ ${teams[homeId].abbreviation || 'HOME'}`,
        neutralSite: Boolean(comp.neutralSite),
        winnerId,
        loserId,
        winnerScore,
        loserScore,
        margin: winnerScore - loserScore,
        homeId,
        awayId,
        homeScore,
        awayScore
      });
    });
  });

  return {
    seasonYear,
    generatedAt: Date.now(),
    completedCount: games.length,
    teamCount: Object.keys(teams).length,
    games,
    teams
  };
}

export async function getSeasonResultsGraph({ season = null, force = false } = {}) {
  const validSeason = /^\d{4}$/.test(String(season || '')) ? String(season) : '';
  const cacheKey = `seasonResults:${validSeason || 'current'}`;
  const now = Date.now();
  if (!force) {
    const cached = clientCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }
  }

  const params = new URLSearchParams();
  if (validSeason) params.set('season', validSeason);
  if (force) params.set('force', '1');
  const qs = params.toString();

  let data = null;
  try {
    const res = await fetch(`/api/season-results${qs ? `?${qs}` : ''}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    data = await res.json();
  } catch (err) {
    data = await fetchSeasonResultsClientFallback(validSeason || null, force);
  }

  clientCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + 300000
  });
  return data;
}

// ==================== COLLEGE FOOTBALL PLAYOFF BRACKET ====================

function isRealPlayoffTeam(team) {
  if (!team) return false;
  const id = String(team.id || '').trim();
  const abbr = String(team.abbreviation || '').trim().toUpperCase();
  return Boolean(id && id !== '0' && !/^-\d+$/.test(id) && abbr !== 'TBD' && abbr !== '');
}

function cleanPlayoffBowlName(rawHeadline, fallbackLabel) {
  let label = String(rawHeadline || '').trim();
  if (!label) return fallbackLabel;
  if (/National Championship/i.test(label)) {
    return 'CFP National Championship';
  }
  const atMatch = label.match(/(?:Quarterfinal|Semifinal)\s+at\s+(?:the\s+)?(.+?)(?:\s*-\s*Rescheduled.*)?$/i);
  if (atMatch && atMatch[1]) {
    return atMatch[1].trim();
  }
  if (/First Round/i.test(label)) {
    return 'CFP First Round';
  }
  return label
    .replace(/^College Football Playoff\s*/i, '')
    .trim() || fallbackLabel;
}

function getGameTeamIds(ev) {
  const ids = new Set();
  if (ev && isRealPlayoffTeam(ev.home)) ids.add(String(ev.home.id));
  if (ev && isRealPlayoffTeam(ev.away)) ids.add(String(ev.away.id));
  return ids;
}

function makeBracketTeamSlot(rawTeam, fallbackSeed, placeholderLabel, isWinner, isLoser) {
  const isReal = isRealPlayoffTeam(rawTeam);
  const seed = rawTeam?.rank || fallbackSeed || null;
  return {
    isTBD: !isReal,
    id: isReal ? String(rawTeam.id) : '',
    seed,
    displayName: isReal ? rawTeam.displayName : placeholderLabel,
    shortName: isReal ? rawTeam.shortName : placeholderLabel,
    abbreviation: isReal ? rawTeam.abbreviation : seed ? `#${seed}` : 'TBD',
    logo: isReal ? rawTeam.logo : '',
    logoDark: isReal ? rawTeam.logoDark : '',
    color: isReal ? rawTeam.color : null,
    overallRecord: isReal ? rawTeam.overallRecord || '' : '',
    score: isReal ? String(rawTeam.score ?? '') : '',
    winner: Boolean(isReal && isWinner),
    eliminated: Boolean(isReal && isLoser)
  };
}

function buildBracketGameNode({
  slotKey,
  roundKey,
  roundLabel,
  event,
  metaMatchup = null,
  topSeedHint = null,
  bottomSeedHint = null,
  topPlaceholder = 'TBD',
  bottomPlaceholder = 'TBD',
  topPreferenceIds = null,
  bottomPreferenceIds = null
}) {
  if (!event) {
    return {
      slotKey,
      roundKey,
      roundLabel,
      bowlName: roundLabel,
      event: null,
      eventId: '',
      state: 'pre',
      completed: false,
      date: '',
      timeValid: false,
      flexTimeSlot: '',
      broadcast: '',
      venueLabel: '',
      topTeam: makeBracketTeamSlot(null, topSeedHint, topPlaceholder, false, false),
      bottomTeam: makeBracketTeamSlot(null, bottomSeedHint, bottomPlaceholder, false, false)
    };
  }

  const rawTeams = [event.home, event.away].filter(Boolean);
  let topRaw = event.home || rawTeams[0] || null;
  let bottomRaw = event.away || rawTeams[1] || null;

  const homeIsReal = isRealPlayoffTeam(event.home);
  const awayIsReal = isRealPlayoffTeam(event.away);
  if (homeIsReal && awayIsReal) {
    const prefTopHit = (t) =>
      topPreferenceIds && isRealPlayoffTeam(t) && topPreferenceIds.has(String(t.id));
    const prefBottomHit = (t) =>
      bottomPreferenceIds && isRealPlayoffTeam(t) && bottomPreferenceIds.has(String(t.id));

    if (prefTopHit(event.away) || prefBottomHit(event.home)) {
      topRaw = event.away;
      bottomRaw = event.home;
    } else if (prefTopHit(event.home) || prefBottomHit(event.away)) {
      topRaw = event.home;
      bottomRaw = event.away;
    } else if (
      Number.isFinite(event.away?.rank) &&
      Number.isFinite(event.home?.rank) &&
      event.away.rank < event.home.rank
    ) {
      topRaw = event.away;
      bottomRaw = event.home;
    }
  }

  const isPost = event.state === 'post' || event.completed;
  const topScoreNum = Number(topRaw?.score);
  const bottomScoreNum = Number(bottomRaw?.score);
  const hasNumericScores = Number.isFinite(topScoreNum) && Number.isFinite(bottomScoreNum);
  const topWinner = Boolean(isPost && (topRaw?.winner || (hasNumericScores && topScoreNum > bottomScoreNum)));
  const bottomWinner = Boolean(isPost && (bottomRaw?.winner || (hasNumericScores && bottomScoreNum > topScoreNum)));

  const venueParts = [event.venue?.name, event.venue?.city, event.venue?.state].filter(Boolean);
  const metaBroadcasts = Array.isArray(metaMatchup?.broadcasts) ? metaMatchup.broadcasts.join(' / ') : '';

  return {
    slotKey,
    roundKey,
    roundLabel,
    bowlName: cleanPlayoffBowlName(event.headline || event.name, roundLabel),
    event,
    eventId: event.id,
    state: event.state || 'pre',
    completed: Boolean(event.completed),
    statusDetail: event.statusDetail || metaMatchup?.statusDetail || '',
    date: event.date || metaMatchup?.date || '',
    timeValid: event.timeValid !== false && metaMatchup?.timeValid !== false,
    flexTimeSlot: event.flexTimeSlot || '',
    broadcast: event.broadcast || metaBroadcasts || '',
    venueLabel: event.venue?.name || metaMatchup?.location || (venueParts[0] || ''),
    venueLocation: [event.venue?.city, event.venue?.state].filter(Boolean).join(', ') || metaMatchup?.location || '',
    topTeam: makeBracketTeamSlot(topRaw, topSeedHint, topPlaceholder, topWinner, bottomWinner),
    bottomTeam: makeBracketTeamSlot(bottomRaw, bottomSeedHint, bottomPlaceholder, bottomWinner, topWinner)
  };
}

export function buildCfpBracketModel({ seasonYear, events = [], espnBracketMeta = null } = {}) {
  const cfpEvents = (Array.isArray(events) ? events : []).filter((ev) => {
    const text = `${ev?.headline || ''} ${ev?.name || ''}`;
    return /College Football Playoff|\bCFP\b|National Championship/i.test(text);
  });

  const metaByEventId = new Map();
  if (
    espnBracketMeta &&
    espnBracketMeta.available &&
    Array.isArray(espnBracketMeta.matchups) &&
    (!espnBracketMeta.season || Number(espnBracketMeta.season) === Number(seasonYear))
  ) {
    espnBracketMeta.matchups.forEach((m) => {
      if (m && m.id && !m.bye) {
        metaByEventId.set(String(m.id), m);
      }
    });
  }

  const firstRoundPool = [];
  const quarterfinalPool = [];
  const semifinalPool = [];
  let champEvent = null;

  cfpEvents.forEach((ev) => {
    const text = `${ev.headline || ''} ${ev.name || ''}`;
    const meta = metaByEventId.get(String(ev.id));
    if (/National Championship/i.test(text) || meta?.roundId === 4) {
      champEvent = ev;
    } else if (/Semifinal/i.test(text) || meta?.roundId === 3) {
      semifinalPool.push(ev);
    } else if (/Quarterfinal/i.test(text) || meta?.roundId === 2) {
      quarterfinalPool.push(ev);
    } else {
      firstRoundPool.push(ev);
    }
  });

  const getEventSeeds = (ev) => {
    const meta = metaByEventId.get(String(ev.id));
    const seeds = new Set();
    [ev.home?.rank, ev.away?.rank, meta?.competitorOne?.seed, meta?.competitorTwo?.seed].forEach((s) => {
      const n = Number(s);
      if (Number.isFinite(n) && n >= 1 && n <= 16) seeds.add(n);
    });
    return seeds;
  };

  // Canonical quadrants:
  // q1: #8 vs #9 -> QF vs #1
  // q2: #5 vs #12 -> QF vs #4
  // q3: #7 vs #10 -> QF vs #2
  // q4: #6 vs #11 -> QF vs #3
  const frDefs = [
    { key: 'q1', topSeed: 8, bottomSeed: 9, byeSeed: 1, loc: 3 },
    { key: 'q2', topSeed: 5, bottomSeed: 12, byeSeed: 4, loc: 1 },
    { key: 'q3', topSeed: 7, bottomSeed: 10, byeSeed: 2, loc: 7 },
    { key: 'q4', topSeed: 6, bottomSeed: 11, byeSeed: 3, loc: 5 }
  ];

  const assignedFr = new Map();
  const usedFrIds = new Set();

  frDefs.forEach((def) => {
    const match = firstRoundPool.find((ev) => {
      if (usedFrIds.has(ev.id)) return false;
      const seeds = getEventSeeds(ev);
      if (seeds.has(def.topSeed) || seeds.has(def.bottomSeed)) return true;
      const meta = metaByEventId.get(String(ev.id));
      return Boolean(meta && meta.bracketLocation === def.loc);
    });
    if (match) {
      assignedFr.set(def.key, match);
      usedFrIds.add(match.id);
    }
  });

  frDefs.forEach((def) => {
    if (assignedFr.has(def.key)) return;
    const next = firstRoundPool.find((ev) => !usedFrIds.has(ev.id));
    if (next) {
      assignedFr.set(def.key, next);
      usedFrIds.add(next.id);
    }
  });

  const qfDefs = [
    { key: 'q1', byeSeed: 1, loc: 2, frLabel: '#8/#9 Winner' },
    { key: 'q2', byeSeed: 4, loc: 1, frLabel: '#5/#12 Winner' },
    { key: 'q3', byeSeed: 2, loc: 4, frLabel: '#7/#10 Winner' },
    { key: 'q4', byeSeed: 3, loc: 3, frLabel: '#6/#11 Winner' }
  ];

  const assignedQf = new Map();
  const usedQfIds = new Set();

  qfDefs.forEach((def) => {
    const frEv = assignedFr.get(def.key);
    const frIds = getGameTeamIds(frEv);
    const match = quarterfinalPool.find((ev) => {
      if (usedQfIds.has(ev.id)) return false;
      const qfIds = getGameTeamIds(ev);
      for (const tid of frIds) {
        if (qfIds.has(tid)) return true;
      }
      const seeds = getEventSeeds(ev);
      if (seeds.has(def.byeSeed)) return true;
      const meta = metaByEventId.get(String(ev.id));
      return Boolean(meta && meta.bracketLocation === def.loc);
    });
    if (match) {
      assignedQf.set(def.key, match);
      usedQfIds.add(match.id);
    }
  });

  qfDefs.forEach((def) => {
    if (assignedQf.has(def.key)) return;
    const next = quarterfinalPool.find((ev) => !usedQfIds.has(ev.id));
    if (next) {
      assignedQf.set(def.key, next);
      usedQfIds.add(next.id);
    }
  });

  const topHalfIds = new Set([...getGameTeamIds(assignedQf.get('q1')), ...getGameTeamIds(assignedQf.get('q2'))]);
  const bottomHalfIds = new Set([...getGameTeamIds(assignedQf.get('q3')), ...getGameTeamIds(assignedQf.get('q4'))]);

  const assignedSf = new Map();
  const usedSfIds = new Set();

  semifinalPool.forEach((ev) => {
    const sfIds = getGameTeamIds(ev);
    let hitsTop = false;
    let hitsBottom = false;
    sfIds.forEach((tid) => {
      if (topHalfIds.has(tid)) hitsTop = true;
      if (bottomHalfIds.has(tid)) hitsBottom = true;
    });
    if (hitsTop && !assignedSf.has('sf1')) {
      assignedSf.set('sf1', ev);
      usedSfIds.add(ev.id);
    } else if (hitsBottom && !assignedSf.has('sf2')) {
      assignedSf.set('sf2', ev);
      usedSfIds.add(ev.id);
    }
  });

  ['sf1', 'sf2'].forEach((sfKey, idx) => {
    if (assignedSf.has(sfKey)) return;
    const targetLoc = idx + 1;
    const byLoc = semifinalPool.find((ev) => {
      if (usedSfIds.has(ev.id)) return false;
      const meta = metaByEventId.get(String(ev.id));
      return meta && meta.bracketLocation === targetLoc;
    });
    const fallback = byLoc || semifinalPool.find((ev) => !usedSfIds.has(ev.id));
    if (fallback) {
      assignedSf.set(sfKey, fallback);
      usedSfIds.add(fallback.id);
    }
  });

  const teamsSelected = cfpEvents.some(
    (ev) => isRealPlayoffTeam(ev.home) || isRealPlayoffTeam(ev.away)
  );

  const frNodes = {};
  frDefs.forEach((def) => {
    const ev = assignedFr.get(def.key) || null;
    frNodes[def.key] = buildBracketGameNode({
      slotKey: `fr-${def.key}`,
      roundKey: 'firstRound',
      roundLabel: 'First Round',
      event: ev,
      metaMatchup: ev ? metaByEventId.get(String(ev.id)) : null,
      topSeedHint: def.topSeed,
      bottomSeedHint: def.bottomSeed,
      topPlaceholder: `Seed #${def.topSeed} · TBD`,
      bottomPlaceholder: `Seed #${def.bottomSeed} · TBD`
    });
  });

  const qfNodes = {};
  qfDefs.forEach((def) => {
    const ev = assignedQf.get(def.key) || null;
    const frIds = getGameTeamIds(assignedFr.get(def.key));
    const node = buildBracketGameNode({
      slotKey: `qf-${def.key}`,
      roundKey: 'quarterfinals',
      roundLabel: 'Quarterfinal',
      event: ev,
      metaMatchup: ev ? metaByEventId.get(String(ev.id)) : null,
      topSeedHint: def.byeSeed,
      bottomSeedHint: null,
      topPlaceholder: `Seed #${def.byeSeed} · First-Round Bye`,
      bottomPlaceholder: `Winner · ${def.frLabel}`,
      bottomPreferenceIds: frIds
    });
    if (!teamsSelected) {
      node.bowlName = 'CFP Quarterfinal';
      node.venueLabel = 'NY6 Bowl Site · TBD';
      node.venueLocation = '';
      node.broadcast = '';
      node.dateLabelOverride = 'Dec 30 – Jan 1 · TBD';
    }
    qfNodes[def.key] = node;
  });

  const q1Ids = getGameTeamIds(assignedQf.get('q1'));
  const q2Ids = getGameTeamIds(assignedQf.get('q2'));
  const q3Ids = getGameTeamIds(assignedQf.get('q3'));
  const q4Ids = getGameTeamIds(assignedQf.get('q4'));

  const sf1Ev = assignedSf.get('sf1') || null;
  const sf2Ev = assignedSf.get('sf2') || null;

  const sf1Node = buildBracketGameNode({
    slotKey: 'sf1',
    roundKey: 'semifinals',
    roundLabel: 'Semifinal',
    event: sf1Ev,
    metaMatchup: sf1Ev ? metaByEventId.get(String(sf1Ev.id)) : null,
    topPlaceholder: teamsSelected ? `Winner · ${qfNodes.q1.bowlName}` : 'Winner · Quarterfinal 1',
    bottomPlaceholder: teamsSelected ? `Winner · ${qfNodes.q2.bowlName}` : 'Winner · Quarterfinal 2',
    topPreferenceIds: q1Ids,
    bottomPreferenceIds: q2Ids
  });
  const sf2Node = buildBracketGameNode({
    slotKey: 'sf2',
    roundKey: 'semifinals',
    roundLabel: 'Semifinal',
    event: sf2Ev,
    metaMatchup: sf2Ev ? metaByEventId.get(String(sf2Ev.id)) : null,
    topPlaceholder: teamsSelected ? `Winner · ${qfNodes.q3.bowlName}` : 'Winner · Quarterfinal 3',
    bottomPlaceholder: teamsSelected ? `Winner · ${qfNodes.q4.bowlName}` : 'Winner · Quarterfinal 4',
    topPreferenceIds: q3Ids,
    bottomPreferenceIds: q4Ids
  });

  if (!teamsSelected) {
    [sf1Node, sf2Node].forEach((node) => {
      node.bowlName = 'CFP Semifinal';
      node.venueLabel = 'NY6 Bowl Site · TBD';
      node.venueLocation = '';
      node.broadcast = '';
      node.dateLabelOverride = 'Jan 14 – 15 · TBD';
    });
  }

  const sfNodes = { sf1: sf1Node, sf2: sf2Node };

  const champNode = buildBracketGameNode({
    slotKey: 'championship',
    roundKey: 'championship',
    roundLabel: 'National Championship',
    event: champEvent,
    metaMatchup: champEvent ? metaByEventId.get(String(champEvent.id)) : null,
    topPlaceholder: teamsSelected ? `Winner · ${sfNodes.sf1.bowlName}` : 'Winner · Semifinal 1',
    bottomPlaceholder: teamsSelected ? `Winner · ${sfNodes.sf2.bowlName}` : 'Winner · Semifinal 2',
    topPreferenceIds: getGameTeamIds(sf1Ev),
    bottomPreferenceIds: getGameTeamIds(sf2Ev)
  });

  const allNodes = [
    frNodes.q1,
    frNodes.q2,
    frNodes.q3,
    frNodes.q4,
    qfNodes.q1,
    qfNodes.q2,
    qfNodes.q3,
    qfNodes.q4,
    sfNodes.sf1,
    sfNodes.sf2,
    champNode
  ];

  const champion =
    champNode.state === 'post' || champNode.completed
      ? champNode.topTeam.winner
        ? champNode.topTeam
        : champNode.bottomTeam.winner
          ? champNode.bottomTeam
          : null
      : null;

  // Build 12-team Seeded Field summary
  const eliminatedIds = new Set();
  const teamEntryById = new Map();
  allNodes.forEach((node) => {
    [node.topTeam, node.bottomTeam].forEach((slotTeam) => {
      if (slotTeam.isTBD || !slotTeam.id) return;
      if (slotTeam.eliminated) eliminatedIds.add(slotTeam.id);
      const prev = teamEntryById.get(slotTeam.id);
      if (!prev || (!prev.seed && slotTeam.seed)) {
        teamEntryById.set(slotTeam.id, slotTeam);
      }
    });
  });

  const seededField = Array.from(teamEntryById.values())
    .map((team) => ({
      seed: team.seed || 99,
      team,
      hasBye: Boolean(team.seed && team.seed <= 4),
      status:
        champion && champion.id === team.id
          ? 'champion'
          : eliminatedIds.has(team.id)
            ? 'eliminated'
            : 'alive'
    }))
    .sort((a, b) => a.seed - b.seed || a.team.shortName.localeCompare(b.team.shortName));

  return {
    seasonYear: Number(seasonYear),
    teamsSelected,
    champion,
    liveCount: allNodes.filter((n) => n.state === 'in').length,
    completedCount: allNodes.filter((n) => n.state === 'post' || n.completed).length,
    totalGames: cfpEvents.length,
    roundsMeta: espnBracketMeta?.rounds || [],
    firstRound: frNodes,
    quarterfinals: qfNodes,
    semifinals: sfNodes,
    championship: champNode,
    seededField,
    events: cfpEvents
  };
}

export async function getPlayoffBracket({ season = null, force = false } = {}) {
  const validSeason = /^\d{4}$/.test(String(season || '')) ? Number(season) : null;
  const fallbackYear = new Date().getFullYear();
  const targetYear = validSeason || fallbackYear;

  const sbUrl = `${BASE}/scoreboard?groups=80&dates=${targetYear}&seasontype=3&limit=200`;
  const [sbRaw, bracketMeta] = await Promise.all([
    fetchJson(sbUrl, 15000, { force }),
    fetchOptionalBracketMetadata(force)
  ]);

  const resolvedSeasonYear = validSeason || sbRaw?.season?.year || targetYear;
  const normalizedEvents = Array.isArray(sbRaw?.events) ? sbRaw.events.map(normalizeEvent) : [];

  return buildCfpBracketModel({
    seasonYear: resolvedSeasonYear,
    events: normalizedEvents,
    espnBracketMeta: bracketMeta
  });
}

async function fetchOptionalBracketMetadata(force = false) {
  const cacheKey = 'local:playoff-bracket';
  if (!force) {
    const cached = clientCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }
  try {
    const res = await fetch(`/api/playoff-bracket${force ? '?force=1' : ''}`);
    if (!res.ok) return null;
    const data = await res.json();
    clientCache.set(cacheKey, {
      data,
      expiresAt: Date.now() + 60000
    });
    return data;
  } catch (err) {
    return null;
  }
}
