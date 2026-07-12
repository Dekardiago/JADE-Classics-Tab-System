/*
  JADE Classics Tab - zero-dependency Node server
  Run: npm start
*/

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const STORE_PATH = process.env.STORE_PATH || path.join(DATA_DIR, 'store.json');

// Optional hosted database storage. If these are set on Render, the app stores
// the whole tournament state in Supabase/Postgres instead of the local JSON file.
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
const SUPABASE_TABLE = process.env.SUPABASE_TABLE || 'jade_app_state';
const SUPABASE_STATE_ID = process.env.SUPABASE_STATE_ID || 'main';
const STORAGE_BACKEND = process.env.STORAGE_BACKEND || (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY ? 'supabase' : 'file');
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const EMAIL_PROVIDER = String(process.env.EMAIL_PROVIDER || (RESEND_API_KEY ? 'resend' : 'gmail')).trim().toLowerCase();
const SMTP_HOST = process.env.SMTP_HOST || (EMAIL_PROVIDER === 'gmail' ? 'smtp.gmail.com' : EMAIL_PROVIDER === 'outlook' ? 'smtp.office365.com' : '');
const SMTP_PORT = Number(process.env.SMTP_PORT || (EMAIL_PROVIDER === 'gmail' ? 465 : 587));
const SMTP_SECURE = String(process.env.SMTP_SECURE ?? (SMTP_PORT === 465 ? 'true' : 'false')).toLowerCase() === 'true';
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS_RAW = process.env.SMTP_PASS || '';
// Google displays App Passwords in four groups. Remove accidental spaces only for Gmail.
const SMTP_PASS = EMAIL_PROVIDER === 'gmail' ? SMTP_PASS_RAW.replace(/\s+/g, '') : SMTP_PASS_RAW;
const EMAIL_FROM = process.env.EMAIL_FROM || (SMTP_USER ? `JADE Classics <${SMTP_USER}>` : '');
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO || '';
const APP_BASE_URL = (process.env.APP_BASE_URL || '').replace(/\/$/, '');

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_SESSION_SECRET = process.env.ADMIN_SESSION_SECRET || crypto.createHash('sha256').update(`jade-admin:${ADMIN_PASSWORD || 'not-configured'}`).digest('hex');
const ADMIN_SESSION_HOURS = Math.max(1, Number(process.env.ADMIN_SESSION_HOURS || 12));
const ADMIN_COOKIE_NAME = 'jade_admin_session';
const GOOGLE_FORM_SECRET = process.env.GOOGLE_FORM_SECRET || '';
const LOGIN_MAX_ATTEMPTS = Math.max(3, Number(process.env.LOGIN_MAX_ATTEMPTS || 8));
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginAttempts = new Map();
let smtpTransport = null;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function token(bytes = 9) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function defaultFormats() {
  return {
    britishParliamentary: {
      key: 'britishParliamentary',
      name: 'British Parliamentary',
      shortName: 'BP',
      teamSize: 2,
      teamsPerDebate: 4,
      sideLabels: ['Opening Government', 'Opening Opposition', 'Closing Government', 'Closing Opposition'],
      speakerPositions: ['Prime Minister / Deputy Prime Minister', 'Leader of Opposition / Deputy Leader of Opposition', 'Member of Government / Government Whip', 'Member of Opposition / Opposition Whip'],
      notes: 'Four teams of two. Individuals are paired into temporary teams for the round.'
    },
    worldSchools: {
      key: 'worldSchools',
      name: 'World Schools',
      shortName: 'WSDC',
      teamSize: 3,
      teamsPerDebate: 2,
      sideLabels: ['Proposition', 'Opposition'],
      speakerPositions: ['Speaker 1', 'Speaker 2', 'Speaker 3'],
      notes: 'Two teams of three. Reply speeches can be tracked in notes if needed.'
    },
    americanParliamentary: {
      key: 'americanParliamentary',
      name: 'American Parliamentary',
      shortName: 'AP',
      teamSize: 2,
      teamsPerDebate: 2,
      sideLabels: ['Government', 'Opposition'],
      speakerPositions: ['Constructive Speaker', 'Rebuttal Speaker'],
      notes: 'Two teams of two. Useful for Government/Opposition formats.'
    },
    ironPersonVP: {
      key: 'ironPersonVP',
      name: 'Iron Person VP',
      shortName: 'Iron VP',
      teamSize: 1,
      teamsPerDebate: 2,
      sideLabels: ['Proposition', 'Opposition'],
      speakerPositions: ['Solo Speaker'],
      notes: 'Solo format. No teammate-repeat constraint applies.'
    },
    agalian: {
      key: 'agalian',
      name: 'Agalian',
      shortName: 'Agalian',
      teamSize: 3,
      teamsPerDebate: 2,
      sideLabels: ['Government', 'Opposition'],
      speakerPositions: ['Speaker 1', 'Speaker 2', 'Speaker 3'],
      notes: 'Editable placeholder format. Adjust team size, side labels, and speaker roles if your Agalian rules differ.'
    }
  };
}

function defaultState() {
  return {
    meta: {
      appName: 'JADE Classics Tab',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: '0.2.0-room-ballots-public-links'
    },
    settings: {
      discordWebhookUrl: '',
      judgePanelSize: 0,
      avoidInstitutionClashesWithinTeams: false,
      avoidAllPastTeamMates: true,
      publishLatestDraw: true,
      publishStandings: false,
      showBallotFeedbackOnSpeakerPages: false
    },
    participants: [],
    judges: [],
    rooms: [],
    formats: defaultFormats(),
    rounds: [],
    ballots: [],
    ballotBatches: [],
    emailHistory: [],
    auditLog: []
  };
}


function ballotParticipantId(ballot, state, participantNameMap) {
  const directId = String(ballot?.participantId || '').trim();
  if (directId && (state.participants || []).some(p => p.id === directId)) return directId;
  const normalizedName = String(ballot?.speakerName || '').trim().toLowerCase();
  return normalizedName ? (participantNameMap.get(normalizedName) || '') : '';
}

function reconcileByeStatuses(state) {
  const participantNameMap = new Map(
    (state.participants || []).map(p => [String(p.name || '').trim().toLowerCase(), p.id])
  );
  const ballotsByRound = new Map();

  for (const ballot of state.ballots || []) {
    const roundId = String(ballot?.roundId || '').trim();
    if (!roundId) continue;
    const participantId = ballotParticipantId(ballot, state, participantNameMap);
    if (!participantId) continue;
    if (!ballotsByRound.has(roundId)) ballotsByRound.set(roundId, new Set());
    ballotsByRound.get(roundId).add(participantId);
  }

  for (const round of state.rounds || []) {
    const recordedParticipants = ballotsByRound.get(String(round.id || '')) || new Set();
    const originalByes = Array.isArray(round.byes) ? round.byes : [];
    round.byes = [...new Set(originalByes.filter(Boolean))]
      .filter(participantId => !recordedParticipants.has(participantId));

    const nonByeWarnings = (Array.isArray(round.warnings) ? round.warnings : [])
      .filter(warning => !/speaker\(s\).*(received|remain marked with).*bye/i.test(String(warning)));
    if (round.byes.length) {
      nonByeWarnings.push(`${round.byes.length} speaker(s) remain marked with a bye because no scored ballot is recorded for them in this round.`);
    }
    round.warnings = nonByeWarnings;
  }

  return state;
}

function migrateState(input) {
  const state = input && typeof input === 'object' ? input : defaultState();
  state.meta ||= {};
  state.settings ||= {};
  state.participants ||= [];
  state.judges ||= [];
  state.rooms ||= [];
  state.formats ||= defaultFormats();
  state.rounds ||= [];
  state.ballots ||= [];
  state.ballotBatches ||= [];
  state.emailHistory ||= [];
  state.auditLog ||= [];
  state.settings.publishLatestDraw ??= true;
  state.settings.publishStandings ??= false;
  state.settings.showBallotFeedbackOnSpeakerPages ??= false;

  for (const p of state.participants) {
    p.id ||= crypto.randomUUID();
    p.status ||= 'active';
    p.publicToken ||= token();
    p.email ||= '';
    p.discord ||= '';
    p.discordUserId ||= '';
  }
  for (const j of state.judges) {
    j.id ||= crypto.randomUUID();
    j.status ||= 'active';
    j.ballotToken ||= token();
    j.chairCapable ??= true;
    j.email ||= '';
    j.discord ||= '';
    j.discordUserId ||= '';
  }
  for (const r of state.rooms) {
    r.id ||= crypto.randomUUID();
    r.status ||= 'active';
  }
  reconcileByeStatuses(state);
  state.meta.updatedAt = new Date().toISOString();
  state.meta.version = '0.4.4-ballot-management';
  return state;
}

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) fs.writeFileSync(STORE_PATH, JSON.stringify(defaultState(), null, 2));
}

function readStoreLocal() {
  ensureStore();
  try {
    return migrateState(JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')));
  } catch (err) {
    console.error('Local store read error:', err);
    return defaultState();
  }
}

function writeStoreLocal(state) {
  ensureStore();
  const safeState = migrateState(state);
  const tmpPath = `${STORE_PATH}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(safeState, null, 2));
  fs.renameSync(tmpPath, STORE_PATH);
  return safeState;
}

async function supabaseRequest(method, restPath, body = undefined, extraHeaders = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase storage is selected, but SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.');
  }
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${restPath}`, {
    method,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extraHeaders
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
  if (!response.ok) {
    const msg = typeof payload === 'string' ? payload : JSON.stringify(payload);
    throw new Error(`Supabase ${method} ${restPath} failed: ${response.status} ${msg}`);
  }
  return payload;
}

async function readStoreSupabase() {
  const encodedId = encodeURIComponent(SUPABASE_STATE_ID);
  const rows = await supabaseRequest('GET', `${SUPABASE_TABLE}?id=eq.${encodedId}&select=state`);
  if (Array.isArray(rows) && rows[0]?.state) return migrateState(rows[0].state);
  return await writeStoreSupabase(defaultState());
}

async function writeStoreSupabase(state) {
  const safeState = migrateState(state);
  const updatedAt = new Date().toISOString();
  const rows = await supabaseRequest(
    'POST',
    `${SUPABASE_TABLE}?on_conflict=id`,
    { id: SUPABASE_STATE_ID, state: safeState, updated_at: updatedAt },
    { Prefer: 'resolution=merge-duplicates,return=representation' }
  );
  const saved = Array.isArray(rows) && rows[0]?.state ? rows[0].state : safeState;
  return migrateState(saved);
}

async function readStore() {
  if (STORAGE_BACKEND === 'supabase') return await readStoreSupabase();
  return readStoreLocal();
}

async function writeStore(state) {
  if (STORAGE_BACKEND === 'supabase') return await writeStoreSupabase(state);
  return writeStoreLocal(state);
}

function securityHeaders(contentType = '') {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  };
  if (contentType.includes('text/html')) {
    headers['Content-Security-Policy'] = "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  }
  return headers;
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...securityHeaders('application/json'),
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    ...securityHeaders(contentType),
    ...extraHeaders
  });
  res.end(text);
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

function safeEqualText(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function signSessionPayload(payload) {
  return crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(payload).digest('base64url');
}

function createAdminSession(username) {
  const payload = Buffer.from(JSON.stringify({
    u: username,
    exp: Date.now() + ADMIN_SESSION_HOURS * 60 * 60 * 1000,
    n: token(8)
  })).toString('base64url');
  return `${payload}.${signSessionPayload(payload)}`;
}

function readAdminSession(req) {
  const raw = parseCookies(req)[ADMIN_COOKIE_NAME] || '';
  const [payload, signature] = raw.split('.');
  if (!payload || !signature || !safeEqualText(signSessionPayload(payload), signature)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.u || Number(data.exp) < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function isSecureRequest(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function sessionCookie(req, value, maxAgeSeconds) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  return `${ADMIN_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function requestIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}

function loginRateState(req) {
  const ip = requestIp(req);
  const now = Date.now();
  const current = loginAttempts.get(ip);
  if (!current || now - current.startedAt > LOGIN_WINDOW_MS) {
    const fresh = { startedAt: now, attempts: 0 };
    loginAttempts.set(ip, fresh);
    return { ip, state: fresh };
  }
  return { ip, state: current };
}

function recordLoginFailure(req) {
  const { ip, state } = loginRateState(req);
  state.attempts += 1;
  loginAttempts.set(ip, state);
  return Math.max(0, LOGIN_MAX_ATTEMPTS - state.attempts);
}

function clearLoginFailures(req) {
  loginAttempts.delete(requestIp(req));
}

function sameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function requireAdmin(req, res) {
  if (!ADMIN_PASSWORD) {
    sendJson(res, 503, { ok: false, error: 'Admin login is not configured. Add ADMIN_PASSWORD in Render.' });
    return null;
  }
  const session = readAdminSession(req);
  if (!session || session.u !== ADMIN_USERNAME) {
    sendJson(res, 401, { ok: false, error: 'Admin authentication required.' });
    return null;
  }
  return session;
}

function requireAdminMutation(req, res) {
  const session = requireAdmin(req, res);
  if (!session) return null;
  if (!sameOriginRequest(req) || req.headers['x-jade-admin'] !== '1') {
    sendJson(res, 403, { ok: false, error: 'Rejected unsafe admin request.' });
    return null;
  }
  return session;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
      if (body.length > 5_000_000) {
        req.destroy();
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (jsonErr) {
        try {
          const params = new URLSearchParams(body);
          resolve(Object.fromEntries(params.entries()));
        } catch {
          reject(jsonErr);
        }
      }
    });
    req.on('error', reject);
  });
}

function safeJoinStatic(urlPath) {
  const rawPath = decodeURIComponent(urlPath.split('?')[0]);
  const normalized = path.normalize(rawPath === '/' ? '/index.html' : rawPath);
  const filePath = path.join(PUBLIC_DIR, normalized);
  if (!filePath.startsWith(PUBLIC_DIR)) return null;
  return filePath;
}

function latestRound(state) {
  return [...(state.rounds || [])].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber)).at(-1) || null;
}

function publicRound(round, state) {
  if (!round) return null;
  const getSpeaker = id => {
    const p = state.participants.find(x => x.id === id);
    return p ? { id: p.id, name: p.name, institution: p.institution || '' } : { id, name: 'Unknown speaker', institution: '' };
  };
  const getJudge = id => {
    const j = state.judges.find(x => x.id === id);
    return j ? { id: j.id, name: j.name, institution: j.institution || '' } : { id, name: 'Unallocated', institution: '' };
  };
  return {
    id: round.id,
    roundNumber: round.roundNumber,
    name: round.name,
    formatKey: round.formatKey,
    formatName: round.formatName,
    motion: round.motion || '',
    warnings: round.warnings || [],
    byes: (round.byes || []).map(getSpeaker),
    divisions: (round.divisions || []).map(div => ({
      id: div.id,
      roomId: div.roomId,
      roomName: div.roomName,
      location: div.location || '',
      judges: {
        chair: div.judges?.chairId ? getJudge(div.judges.chairId) : null,
        panel: (div.judges?.panelIds || []).map(getJudge)
      },
      teams: (div.teams || []).map(team => ({
        id: team.id,
        label: team.label,
        members: (team.members || []).map(getSpeaker)
      }))
    }))
  };
}

function statsForSpeaker(participant, state) {
  const ballots = (state.ballots || []).filter(b => b.participantId === participant.id || String(b.speakerName || '').trim().toLowerCase() === participant.name.trim().toLowerCase());
  const roundsDebated = [];
  for (const round of state.rounds || []) {
    for (const div of round.divisions || []) {
      for (const team of div.teams || []) {
        if ((team.members || []).includes(participant.id)) {
          roundsDebated.push({
            roundId: round.id,
            roundName: round.name || `Round ${round.roundNumber}`,
            roundNumber: round.roundNumber,
            formatName: round.formatName,
            motion: round.motion || '',
            roomName: div.roomName,
            side: team.label,
            teammates: team.members.filter(id => id !== participant.id).map(id => state.participants.find(p => p.id === id)?.name || 'Unknown speaker'),
            judges: [div.judges?.chairId, ...(div.judges?.panelIds || [])].filter(Boolean).map(id => state.judges.find(j => j.id === id)?.name || 'Unknown judge')
          });
        }
      }
    }
  }
  const recordedRoundIds = new Set(roundsDebated.map(entry => entry.roundId));
  for (const ballot of ballots) {
    const roundId = String(ballot.roundId || '').trim();
    if (!roundId || recordedRoundIds.has(roundId)) continue;
    const round = (state.rounds || []).find(r => r.id === roundId);
    const judgeName = ballot.judgeName || (ballot.judgeId ? state.judges.find(j => j.id === ballot.judgeId)?.name || '' : '');
    roundsDebated.push({
      roundId,
      roundName: round?.name || ballot.roundName || 'Supplemental round',
      roundNumber: round?.roundNumber ?? null,
      formatName: ballot.formatName || round?.formatName || 'Supplemental / Iron-person',
      motion: round?.motion || ballot.motion || '',
      roomName: ballot.roomName || 'Supplemental debate',
      side: ballot.teamSide || 'Solo / supplemental',
      teammates: [],
      judges: judgeName ? [judgeName] : [],
      supplemental: true
    });
    recordedRoundIds.add(roundId);
  }
  roundsDebated.sort((a, b) => {
    const aNumber = Number.isFinite(Number(a.roundNumber)) ? Number(a.roundNumber) : Number.POSITIVE_INFINITY;
    const bNumber = Number.isFinite(Number(b.roundNumber)) ? Number(b.roundNumber) : Number.POSITIVE_INFINITY;
    return aNumber - bNumber || String(a.roundName || '').localeCompare(String(b.roundName || ''));
  });

  const scores = ballots.map(b => Number(b.speakerScore)).filter(n => !Number.isNaN(n));
  const ranks = ballots.map(b => Number(b.rank)).filter(n => !Number.isNaN(n) && n > 0);
  return {
    speaker: {
      id: participant.id,
      name: participant.name,
      institution: participant.institution || ''
    },
    summary: {
      ballots: ballots.length,
      roundsDebated: roundsDebated.length,
      byes: (state.rounds || []).filter(r => (r.byes || []).includes(participant.id)).length,
      total: scores.reduce((a, b) => a + b, 0),
      average: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0,
      best: scores.length ? Math.max(...scores) : null,
      averageRank: ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null
    },
    rounds: roundsDebated,
    ballots: ballots.map(b => ({
      id: b.id,
      createdAt: b.createdAt,
      roundId: b.roundId,
      roundName: state.rounds.find(r => r.id === b.roundId)?.name || b.roundName || '',
      roomName: b.roomName || '',
      side: b.teamSide || '',
      score: Number(b.speakerScore) || 0,
      rank: b.rank || null,
      judgeName: b.judgeName || (b.judgeId ? state.judges.find(j => j.id === b.judgeId)?.name || '' : ''),
      result: b.teamResult || '',
      notes: state.settings.showBallotFeedbackOnSpeakerPages ? (b.notes || '') : ''
    }))
  };
}

function publicStandings(state) {
  const rows = (state.participants || []).map(participant => {
    const ballots = (state.ballots || []).filter(b => b.participantId === participant.id || String(b.speakerName || '').trim().toLowerCase() === String(participant.name || '').trim().toLowerCase());
    const scores = ballots.map(b => Number(b.speakerScore)).filter(Number.isFinite);
    const ranks = ballots.map(b => Number(b.rank)).filter(n => Number.isFinite(n) && n > 0);
    return {
      id: participant.id,
      name: participant.name,
      institution: participant.institution || '',
      rounds: scores.length,
      total: scores.reduce((sum, score) => sum + score, 0),
      average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0,
      best: scores.length ? Math.max(...scores) : null,
      averageRank: ranks.length ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : null,
      byes: (state.rounds || []).filter(r => (r.byes || []).includes(participant.id)).length
    };
  }).sort((a, b) => {
    // Primary ranking: higher average speaker score.
    const averageDifference = b.average - a.average;
    if (averageDifference !== 0) return averageDifference;

    // First tie-break: lower average room/speaker rank is better (1st before 2nd).
    const aAverageRank = Number.isFinite(a.averageRank) ? a.averageRank : Number.POSITIVE_INFINITY;
    const bAverageRank = Number.isFinite(b.averageRank) ? b.averageRank : Number.POSITIVE_INFINITY;
    if (aAverageRank !== bAverageRank) return aAverageRank - bAverageRank;

    // Remaining tie-breaks keep the ordering deterministic.
    const totalDifference = b.total - a.total;
    if (totalDifference !== 0) return totalDifference;
    const aBest = Number.isFinite(a.best) ? a.best : Number.NEGATIVE_INFINITY;
    const bBest = Number.isFinite(b.best) ? b.best : Number.NEGATIVE_INFINITY;
    if (aBest !== bBest) return bBest - aBest;
    return a.name.localeCompare(b.name);
  });

  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

function getJudgeAssignments(judge, state) {
  const assignments = [];
  for (const round of state.rounds || []) {
    for (const div of round.divisions || []) {
      const isChair = div.judges?.chairId === judge.id;
      const isPanel = (div.judges?.panelIds || []).includes(judge.id);
      if (!isChair && !isPanel) continue;
      const format = state.formats?.[round.formatKey] || {};
      assignments.push({
        roundId: round.id,
        roundNumber: round.roundNumber,
        roundName: round.name || `Round ${round.roundNumber}`,
        formatName: round.formatName,
        motion: round.motion || '',
        divisionId: div.id,
        roomId: div.roomId,
        roomName: div.roomName,
        location: div.location || '',
        judgeRole: isChair ? 'Chair' : 'Panelist',
        speakerPositions: format.speakerPositions || [],
        sideLabels: format.sideLabels || [],
        existingBatchCount: (state.ballotBatches || []).filter(b => b.roundId === round.id && b.divisionId === div.id && b.judgeId === judge.id).length,
        teams: (div.teams || []).map(team => ({
          id: team.id,
          label: team.label,
          members: (team.members || []).map((id, index) => {
            const p = state.participants.find(x => x.id === id);
            return {
              id,
              name: p?.name || 'Unknown speaker',
              institution: p?.institution || '',
              position: (format.speakerPositions || [])[index] || `Speaker ${index + 1}`
            };
          })
        }))
      });
    }
  }
  return assignments.sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber));
}

function findField(map, ...keys) {
  for (const key of keys) {
    const value = map[String(key).trim().toLowerCase()];
    if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
  }
  return '';
}

function lowerCaseObject(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) out[String(key).trim().toLowerCase()] = Array.isArray(value) ? value[0] : value;
  return out;
}

function normalizeGoogleBallots(raw, state) {
  const map = lowerCaseObject(raw);
  const roundName = findField(map, 'round', 'round name', 'round number');
  const roomName = findField(map, 'room', 'venue');
  const judgeName = findField(map, 'judge', 'adjudicator', 'chair');
  const round = (state.rounds || []).find(r => String(r.roundNumber) === roundName || String(r.name || '').toLowerCase() === roundName.toLowerCase()) || latestRound(state);
  const division = (round?.divisions || []).find(d => String(d.roomName || '').toLowerCase() === roomName.toLowerCase()) || null;
  const judge = (state.judges || []).find(j => j.name.toLowerCase() === judgeName.toLowerCase());
  const shared = {
    createdAt: new Date().toISOString(),
    source: 'google-form',
    roundId: findField(map, 'roundId', 'round id') || round?.id || '',
    roundName: round?.name || roundName || '',
    roomId: findField(map, 'roomId', 'room id') || division?.roomId || '',
    roomName: division?.roomName || roomName || '',
    judgeId: findField(map, 'judgeId', 'judge id') || judge?.id || '',
    judgeName: judge?.name || judgeName || ''
  };

  const ballots = [];
  const directSpeaker = findField(map, 'speaker', 'speaker name', 'debater', 'debater name', 'participant', 'participant name');
  if (directSpeaker) {
    const participant = (state.participants || []).find(p => p.name.toLowerCase() === directSpeaker.toLowerCase());
    ballots.push({
      id: crypto.randomUUID(),
      ...shared,
      participantId: findField(map, 'participantId', 'participant id') || participant?.id || '',
      speakerName: directSpeaker,
      teamSide: findField(map, 'team side', 'side', 'bench'),
      rank: Number(findField(map, 'rank', 'speaker rank', 'placing')) || null,
      speakerScore: Number(findField(map, 'score', 'speaker score', 'speaker points', 'points')) || 0,
      teamResult: findField(map, 'team result', 'result', 'win/loss'),
      notes: findField(map, 'notes', 'comments', 'feedback'),
      raw
    });
    return ballots;
  }

  // Room-level Google Form style: Speaker 1, Score 1, Rank 1, Notes 1 ... Speaker 12, Score 12 ...
  for (let i = 1; i <= 24; i++) {
    const speakerName = findField(map, `speaker ${i}`, `speaker${i}`, `debater ${i}`, `participant ${i}`);
    if (!speakerName) continue;
    const participant = (state.participants || []).find(p => p.name.toLowerCase() === speakerName.toLowerCase());
    ballots.push({
      id: crypto.randomUUID(),
      ...shared,
      participantId: participant?.id || '',
      speakerName,
      teamSide: findField(map, `side ${i}`, `team side ${i}`, `bench ${i}`),
      rank: Number(findField(map, `rank ${i}`, `speaker rank ${i}`, `placing ${i}`)) || null,
      speakerScore: Number(findField(map, `score ${i}`, `speaker score ${i}`, `points ${i}`)) || 0,
      teamResult: findField(map, `result ${i}`, `team result ${i}`),
      notes: findField(map, `notes ${i}`, `comments ${i}`, `feedback ${i}`),
      raw
    });
  }
  return ballots;
}

function findTeamSideForParticipant(division, participantId) {
  for (const team of division?.teams || []) {
    if ((team.members || []).includes(participantId)) return { teamId: team.id, side: team.label };
  }
  return { teamId: '', side: '' };
}


function appOrigin(req) {
  if (APP_BASE_URL) return APP_BASE_URL;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers.host}`;
}

function escapeEmailHtml(value = '') {
  return String(value).replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#039;'}[ch]));
}

function emailProviderStatus() {
  const provider = ['gmail', 'outlook', 'smtp', 'resend'].includes(EMAIL_PROVIDER) ? EMAIL_PROVIDER : 'smtp';
  const configured = provider === 'resend'
    ? Boolean(RESEND_API_KEY && EMAIL_FROM)
    : Boolean(SMTP_HOST && SMTP_PORT && SMTP_USER && SMTP_PASS && EMAIL_FROM);
  return {
    provider,
    configured,
    from: EMAIL_FROM,
    smtpHost: provider === 'resend' ? '' : SMTP_HOST,
    note: configured ? 'Ready' : provider === 'resend'
      ? 'Add RESEND_API_KEY and EMAIL_FROM in Render.'
      : 'Add SMTP_USER, SMTP_PASS, EMAIL_FROM, and the SMTP host/port settings in Render.'
  };
}

async function sendEmailViaResend({ to, subject, html, text }) {
  if (!RESEND_API_KEY) throw new Error('Resend is not configured. Add RESEND_API_KEY in Render.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: EMAIL_FROM,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      text,
      ...(EMAIL_REPLY_TO ? { reply_to: EMAIL_REPLY_TO } : {})
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || `Email provider returned ${response.status}.`);
  return { id: payload.id || '', provider: 'resend' };
}

function friendlySmtpError(err) {
  const code = String(err?.code || '');
  const responseCode = Number(err?.responseCode || 0);
  const response = String(err?.response || err?.message || 'Unknown SMTP error');

  if (code === 'EAUTH' || responseCode === 534 || responseCode === 535 || /application-specific password|username and password not accepted|invalid credentials/i.test(response)) {
    return new Error(`Gmail authentication failed. Confirm SMTP_USER is the full Gmail address and SMTP_PASS is a Google App Password—not the normal Gmail password. Google response: ${response}`);
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET' || /timed out|connection refused|socket/i.test(response)) {
    return new Error(`The app could not connect to ${SMTP_HOST}:${SMTP_PORT}. Check SMTP_HOST, SMTP_PORT and SMTP_SECURE in Render. Technical detail: ${response}`);
  }
  if (code === 'EENVELOPE' || /recipient|mailbox|address/i.test(response)) {
    return new Error(`The recipient or sender email address was rejected. Technical detail: ${response}`);
  }
  return new Error(`SMTP send failed${code ? ` (${code})` : ''}. ${response}`);
}

async function sendEmailViaSmtp({ to, subject, html, text }) {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !EMAIL_FROM) {
    throw new Error('SMTP email is not configured. Check SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and EMAIL_FROM in Render.');
  }
  const nodemailer = require('nodemailer');
  smtpTransport ||= nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_SECURE,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    pool: true,
    maxConnections: 2,
    maxMessages: 100,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    tls: { servername: SMTP_HOST }
  });
  try {
    const result = await smtpTransport.sendMail({
      from: EMAIL_FROM,
      to,
      subject,
      html,
      text,
      ...(EMAIL_REPLY_TO ? { replyTo: EMAIL_REPLY_TO } : {})
    });
    return { id: result.messageId || '', provider: EMAIL_PROVIDER };
  } catch (err) {
    console.error('SMTP send failed:', {
      provider: EMAIL_PROVIDER,
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      user: SMTP_USER,
      code: err?.code,
      command: err?.command,
      responseCode: err?.responseCode,
      response: err?.response,
      message: err?.message
    });
    smtpTransport = null;
    throw friendlySmtpError(err);
  }
}

async function sendEmailMessage(message) {
  return EMAIL_PROVIDER === 'resend'
    ? await sendEmailViaResend(message)
    : await sendEmailViaSmtp(message);
}

function privateLinkEmail({ name, role, url }) {
  const safeName = escapeEmailHtml(name);
  const safeUrl = escapeEmailHtml(url);
  const roleLabel = role === 'judge' ? 'judge ballot portal' : 'personal speaker statistics portal';
  return {
    subject: `Your JADE Classics ${role === 'judge' ? 'ballot' : 'private stats'} link`,
    text: `Hello ${name},\n\nYour private JADE Classics ${roleLabel} is:\n${url}\n\nPlease keep this link private.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#171717"><h2 style="color:#9b6518">JADE Classics</h2><p>Hello ${safeName},</p><p>Your private ${roleLabel} is ready.</p><p><a href="${safeUrl}" style="display:inline-block;background:#b77a20;color:white;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:700">Open private portal</a></p><p style="word-break:break-all;color:#555">${safeUrl}</p><p>Please keep this link private.</p></div>`
  };
}

async function postDiscordWebhook(webhookUrl, content, embeds = []) {
  if (!webhookUrl || !/^https:\/\/discord\.com\/api\/webhooks\//i.test(webhookUrl)) throw new Error('A valid Discord webhook URL is required.');
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'JADE Classics Tab', content, embeds, allowed_mentions: { parse: ['everyone', 'users'] } })
  });
  if (!response.ok) throw new Error(`Discord returned ${response.status}: ${await response.text().catch(() => '')}`);
  return true;
}

async function handleApi(req, res, pathname) {
  if (req.method === 'OPTIONS') return sendText(res, 204, '');

  if (pathname === '/api/auth/session' && req.method === 'GET') {
    const session = ADMIN_PASSWORD ? readAdminSession(req) : null;
    return sendJson(res, 200, {
      ok: true,
      configured: Boolean(ADMIN_PASSWORD),
      authenticated: Boolean(session && session.u === ADMIN_USERNAME),
      username: session?.u || '',
      expiresAt: session?.exp || null
    });
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!sameOriginRequest(req)) return sendJson(res, 403, { ok: false, error: 'Invalid login origin.' });
    if (!ADMIN_PASSWORD) return sendJson(res, 503, { ok: false, error: 'Admin login is not configured. Add ADMIN_PASSWORD in Render.' });
    const { state: rate } = loginRateState(req);
    if (rate.attempts >= LOGIN_MAX_ATTEMPTS) {
      const retrySeconds = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (Date.now() - rate.startedAt)) / 1000));
      return sendJson(res, 429, { ok: false, error: `Too many login attempts. Try again in ${retrySeconds} seconds.` }, { 'Retry-After': String(retrySeconds) });
    }
    const body = await parseBody(req);
    const usernameOk = safeEqualText(String(body.username || ''), ADMIN_USERNAME);
    const passwordOk = safeEqualText(String(body.password || ''), ADMIN_PASSWORD);
    if (!usernameOk || !passwordOk) {
      const remaining = recordLoginFailure(req);
      return sendJson(res, 401, { ok: false, error: `Invalid username or password. ${remaining} attempt(s) remaining.` });
    }
    clearLoginFailures(req);
    const session = createAdminSession(ADMIN_USERNAME);
    return sendJson(res, 200, { ok: true, username: ADMIN_USERNAME }, {
      'Set-Cookie': sessionCookie(req, session, ADMIN_SESSION_HOURS * 60 * 60)
    });
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    if (!sameOriginRequest(req)) return sendJson(res, 403, { ok: false, error: 'Invalid logout origin.' });
    return sendJson(res, 200, { ok: true }, {
      'Set-Cookie': sessionCookie(req, '', 0)
    });
  }

  const isPublicApi =
    pathname === '/api/public/draw/latest' ||
    pathname === '/api/public/standings' ||
    /^\/api\/speaker\/[^/]+$/.test(pathname) ||
    /^\/api\/ballot\/[^/]+$/.test(pathname) ||
    /^\/api\/ballot\/[^/]+\/submit$/.test(pathname) ||
    pathname === '/api/ballots/google-form';

  if (!isPublicApi) {
    const admin = ['GET', 'HEAD'].includes(req.method)
      ? requireAdmin(req, res)
      : requireAdminMutation(req, res);
    if (!admin) return;
  }

  if (pathname === '/api/state' && req.method === 'GET') return sendJson(res, 200, await readStore());

  if (pathname === '/api/state' && req.method === 'POST') {
    const body = await parseBody(req);
    const state = await writeStore(body);
    return sendJson(res, 200, { ok: true, state });
  }

  if (pathname === '/api/reset' && req.method === 'POST') {
    const state = await writeStore(defaultState());
    return sendJson(res, 200, { ok: true, state });
  }

  if (pathname === '/api/admin/config' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      adminUsername: ADMIN_USERNAME,
      email: emailProviderStatus(),
      googleFormProtected: Boolean(GOOGLE_FORM_SECRET),
      appBaseUrl: APP_BASE_URL || ''
    });
  }

  if (pathname === '/api/public/draw/latest' && req.method === 'GET') {
    const state = await readStore();
    if (state.settings.publishLatestDraw === false) return sendJson(res, 403, { ok: false, error: 'Public draw is disabled.' });
    return sendJson(res, 200, { ok: true, round: publicRound(latestRound(state), state) });
  }

  if (pathname === '/api/public/standings' && req.method === 'GET') {
    const state = await readStore();
    if (state.settings.publishStandings !== true) {
      return sendJson(res, 403, { ok: false, error: 'Standings have not been published by the tab team.' });
    }
    return sendJson(res, 200, {
      ok: true,
      generatedAt: new Date().toISOString(),
      standings: publicStandings(state)
    });
  }

  const speakerMatch = pathname.match(/^\/api\/speaker\/([^/]+)$/);
  if (speakerMatch && req.method === 'GET') {
    const state = await readStore();
    const participant = state.participants.find(p => p.publicToken === speakerMatch[1]);
    if (!participant) return sendJson(res, 404, { ok: false, error: 'Speaker page not found.' });
    return sendJson(res, 200, { ok: true, ...statsForSpeaker(participant, state) });
  }

  const ballotMatch = pathname.match(/^\/api\/ballot\/([^/]+)$/);
  if (ballotMatch && req.method === 'GET') {
    const state = await readStore();
    const judge = state.judges.find(j => j.ballotToken === ballotMatch[1]);
    if (!judge) return sendJson(res, 404, { ok: false, error: 'Ballot page not found.' });
    return sendJson(res, 200, {
      ok: true,
      judge: { id: judge.id, name: judge.name, institution: judge.institution || '' },
      assignments: getJudgeAssignments(judge, state)
    });
  }

  const ballotSubmitMatch = pathname.match(/^\/api\/ballot\/([^/]+)\/submit$/);
  if (ballotSubmitMatch && req.method === 'POST') {
    const body = await parseBody(req);
    const state = await readStore();
    const judge = state.judges.find(j => j.ballotToken === ballotSubmitMatch[1]);
    if (!judge) return sendJson(res, 404, { ok: false, error: 'Ballot page not found.' });

    const round = state.rounds.find(r => r.id === body.roundId);
    const division = (round?.divisions || []).find(d => d.id === body.divisionId);
    if (!round || !division) return sendJson(res, 400, { ok: false, error: 'Invalid round or room.' });
    const assigned = division.judges?.chairId === judge.id || (division.judges?.panelIds || []).includes(judge.id);
    if (!assigned) return sendJson(res, 403, { ok: false, error: 'This judge is not assigned to this room.' });

    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (!entries.length) return sendJson(res, 400, { ok: false, error: 'No speaker entries submitted.' });

    const batchId = crypto.randomUUID();
    const teamResults = body.teamResults && typeof body.teamResults === 'object' ? body.teamResults : {};
    const ballots = [];

    for (const entry of entries) {
      const participant = state.participants.find(p => p.id === entry.participantId);
      if (!participant) continue;
      const score = Number(entry.speakerScore);
      if (Number.isNaN(score)) continue;
      const sideInfo = findTeamSideForParticipant(division, participant.id);
      ballots.push({
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        source: 'web-room-ballot',
        ballotBatchId: batchId,
        roundId: round.id,
        roundName: round.name || `Round ${round.roundNumber}`,
        roomId: division.roomId,
        roomName: division.roomName,
        divisionId: division.id,
        judgeId: judge.id,
        judgeName: judge.name,
        participantId: participant.id,
        speakerName: participant.name,
        teamId: sideInfo.teamId,
        teamSide: sideInfo.side,
        speakerScore: score,
        rank: Number(entry.rank) || null,
        teamResult: teamResults[sideInfo.teamId] || entry.teamResult || '',
        notes: String(entry.notes || '').trim()
      });
    }

    if (!ballots.length) return sendJson(res, 400, { ok: false, error: 'No valid speaker scores were submitted.' });
    state.ballots.push(...ballots);
    state.ballotBatches.push({
      id: batchId,
      createdAt: new Date().toISOString(),
      source: 'web-room-ballot',
      roundId: round.id,
      divisionId: division.id,
      roomName: division.roomName,
      judgeId: judge.id,
      judgeName: judge.name,
      entryCount: ballots.length,
      overallNotes: String(body.overallNotes || '').trim()
    });
    state.auditLog.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type: 'room-ballot-submitted', judgeId: judge.id, roundId: round.id, divisionId: division.id, count: ballots.length });
    await writeStore(state);
    return sendJson(res, 200, { ok: true, batchId, count: ballots.length });
  }

  if (pathname === '/api/ballots/google-form' && req.method === 'POST') {
    const raw = await parseBody(req);
    const providedSecret = String(req.headers['x-jade-form-secret'] || raw.secret || '');
    if (GOOGLE_FORM_SECRET && !safeEqualText(providedSecret, GOOGLE_FORM_SECRET)) {
      return sendJson(res, 401, { ok: false, error: 'Invalid Google Form webhook secret.' });
    }
    const state = await readStore();
    const ballots = normalizeGoogleBallots(raw, state);
    if (!ballots.length) return sendJson(res, 400, { ok: false, error: 'No recognizable ballot entries found.' });
    state.ballots.push(...ballots);
    state.auditLog.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type: 'ballots-created', source: 'google-form', count: ballots.length });
    await writeStore(state);
    return sendJson(res, 200, { ok: true, count: ballots.length, ballots });
  }

  if (pathname === '/api/ballots' && req.method === 'POST') {
    const ballot = await parseBody(req);
    const state = await readStore();
    const safeBallot = { ...ballot, id: ballot.id || crypto.randomUUID(), createdAt: ballot.createdAt || new Date().toISOString(), source: ballot.source || 'manual' };
    state.ballots.push(safeBallot);
    state.auditLog.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type: 'ballot-created', source: safeBallot.source, ballotId: safeBallot.id });
    await writeStore(state);
    return sendJson(res, 200, { ok: true, ballot: safeBallot });
  }


  if (pathname === '/api/email/test' && req.method === 'POST') {
    const body = await parseBody(req);
    const to = String(body.to || '').trim();
    if (!to || !to.includes('@')) return sendJson(res, 400, { ok: false, error: 'Enter a valid test recipient email.' });
    const status = emailProviderStatus();
    if (!status.configured) return sendJson(res, 400, { ok: false, error: status.note });
    try {
      const sent = await sendEmailMessage({
        to,
        subject: 'JADE Classics email test',
        text: 'Your JADE Classics email configuration is working.',
        html: '<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#171717"><h2 style="color:#9b6518">JADE Classics</h2><p>Your email configuration is working.</p><p>The tab room may now communicate with civilisation.</p></div>'
      });
      return sendJson(res, 200, { ok: true, provider: sent.provider, providerId: sent.id || '' });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/email/private-links' && req.method === 'POST') {
    const body = await parseBody(req);
    const state = await readStore();
    const origin = appOrigin(req);
    const role = body.role === 'judge' ? 'judge' : 'speaker';
    const ids = Array.isArray(body.ids) ? body.ids : [];
    const source = role === 'judge' ? state.judges : state.participants;
    const selected = ids.length ? source.filter(item => ids.includes(item.id)) : source;
    const recipients = selected.filter(item => String(item.email || '').trim());
    if (!recipients.length) return sendJson(res, 400, { ok: false, error: `No ${role} email addresses are available.` });
    const provider = emailProviderStatus();
    if (!provider.configured) return sendJson(res, 400, { ok: false, error: provider.note });
    const results = [];
    for (const item of recipients) {
      const url = role === 'judge' ? `${origin}/ballot/${item.ballotToken}` : `${origin}/speaker/${item.publicToken}`;
      const message = privateLinkEmail({ name: item.name, role, url });
      try {
        const sent = await sendEmailMessage({ to: item.email.trim(), ...message });
        results.push({ id: item.id, name: item.name, email: item.email, ok: true, provider: sent.provider, providerId: sent.id || '' });
      } catch (err) {
        results.push({ id: item.id, name: item.name, email: item.email, ok: false, provider: provider.provider, error: err.message });
      }
    }
    const sentAt = new Date().toISOString();
    state.emailHistory ||= [];
    state.emailHistory.push(...results.map(result => ({
      id: crypto.randomUUID(),
      at: sentAt,
      role,
      personId: result.id,
      name: result.name,
      email: result.email,
      status: result.ok ? 'sent' : 'failed',
      provider: result.provider || provider.provider,
      providerId: result.providerId || '',
      error: result.error || '',
      type: 'private-link'
    })));
    state.emailHistory = state.emailHistory.slice(-500);
    state.auditLog.push({ id: crypto.randomUUID(), at: sentAt, type: 'private-links-emailed', role, provider: provider.provider, sent: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length });
    await writeStore(state);
    const anySent = results.some(r => r.ok);
    const firstFailure = results.find(r => !r.ok)?.error || '';
    return sendJson(res, anySent ? 200 : 400, {
      ok: anySent,
      error: anySent ? '' : (firstFailure || 'All email attempts failed.'),
      provider: provider.provider,
      sent: results.filter(r => r.ok).length,
      failed: results.filter(r => !r.ok).length,
      results
    });
  }

  const roundDeleteMatch = pathname.match(/^\/api\/rounds\/([^/]+)$/);
  if (roundDeleteMatch && req.method === 'DELETE') {
    const state = await readStore();
    const round = state.rounds.find(r => r.id === roundDeleteMatch[1]);
    if (!round) return sendJson(res, 404, { ok: false, error: 'Draw not found.' });
    const ballotCount = state.ballots.filter(b => b.roundId === round.id).length;
    state.rounds = state.rounds.filter(r => r.id !== round.id);
    state.ballots = state.ballots.filter(b => b.roundId !== round.id);
    state.ballotBatches = state.ballotBatches.filter(b => b.roundId !== round.id);
    state.auditLog.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type: 'round-deleted', roundId: round.id, roundName: round.name, removedBallots: ballotCount });
    const saved = await writeStore(state);
    return sendJson(res, 200, { ok: true, state: saved, removedBallots: ballotCount });
  }

  if (pathname === '/api/discord/draw' && req.method === 'POST') {
    const body = await parseBody(req);
    const webhookUrl = body.webhookUrl || (await readStore()).settings?.discordWebhookUrl;
    try {
      await postDiscordWebhook(webhookUrl, body.content || 'JADE Classics draw is now live.', Array.isArray(body.embeds) ? body.embeds : []);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: 'API route not found.' });
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, ...securityHeaders('text/html') });
  res.end();
}

function serveHtml(res, filename) {
  const htmlPath = path.join(PUBLIC_DIR, filename);
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES['.html'],
    'Cache-Control': 'no-store',
    ...securityHeaders(CONTENT_TYPES['.html'])
  });
  return fs.createReadStream(htmlPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url, `http://${req.headers.host}`);
    const pathname = parsed.pathname;

    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);

    if (pathname === '/') return redirect(res, '/draw');

    if (pathname === '/admin/login') {
      const session = ADMIN_PASSWORD ? readAdminSession(req) : null;
      if (session?.u === ADMIN_USERNAME) return redirect(res, '/admin');
      return serveHtml(res, 'login.html');
    }

    if (pathname === '/admin' || pathname === '/admin/') {
      const session = ADMIN_PASSWORD ? readAdminSession(req) : null;
      if (!session || session.u !== ADMIN_USERNAME) return redirect(res, '/admin/login');
      return serveHtml(res, 'index.html');
    }

    // Public SPA routes. Tokenized speaker and judge pages remain private-by-link.
    if (pathname === '/draw' || pathname === '/standings' || pathname.startsWith('/speaker/') || pathname.startsWith('/ballot/')) {
      return serveHtml(res, 'public.html');
    }

    const filePath = safeJoinStatic(pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return sendText(res, 404, 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    const contentType = CONTENT_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      ...(ext === '.js' || ext === '.css' ? { 'Cache-Control': 'public, max-age=300' } : {}),
      ...securityHeaders(contentType)
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, () => {
  readStore().then(state => writeStore(state)).catch(err => console.error('Store initialization failed:', err.message));
  console.log(`JADE Classics Tab running on http://localhost:${PORT}`);
  console.log(`Admin: http://localhost:${PORT}/admin`);
  console.log(`Public draw: http://localhost:${PORT}/draw`);
  console.log(`Public standings: http://localhost:${PORT}/standings`);
  if (!ADMIN_PASSWORD) console.warn('SECURITY: ADMIN_PASSWORD is not configured. Admin access is locked until it is set.');
  if (!process.env.ADMIN_SESSION_SECRET) console.warn('SECURITY: ADMIN_SESSION_SECRET is not set. A derived fallback is being used.');
  const email = emailProviderStatus();
  console.log(`Email provider: ${email.provider} (${email.configured ? 'configured' : 'not configured'})`);
});
