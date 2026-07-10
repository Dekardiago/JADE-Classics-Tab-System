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
const EMAIL_FROM = process.env.EMAIL_FROM || 'JADE Classics <onboarding@resend.dev>';
const APP_BASE_URL = (process.env.APP_BASE_URL || '').replace(/\/$/, '');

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
      showBallotFeedbackOnSpeakerPages: false
    },
    participants: [],
    judges: [],
    rooms: [],
    formats: defaultFormats(),
    rounds: [],
    ballots: [],
    ballotBatches: [],
    auditLog: []
  };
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
  state.auditLog ||= [];
  state.settings.publishLatestDraw ??= true;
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
  state.meta.updatedAt = new Date().toISOString();
  state.meta.version = '0.3.0-comms-editable-draw-history';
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

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(text);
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

async function sendEmailViaResend({ to, subject, html, text }) {
  if (!RESEND_API_KEY) throw new Error('Email is not configured. Add RESEND_API_KEY in Render.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: EMAIL_FROM, to: Array.isArray(to) ? to : [to], subject, html, text })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || `Email provider returned ${response.status}.`);
  return payload;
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

  if (pathname === '/api/public/draw/latest' && req.method === 'GET') {
    const state = await readStore();
    if (state.settings.publishLatestDraw === false) return sendJson(res, 403, { ok: false, error: 'Public draw is disabled.' });
    return sendJson(res, 200, { ok: true, round: publicRound(latestRound(state), state) });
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
    const results = [];
    for (const item of recipients) {
      const url = role === 'judge' ? `${origin}/ballot/${item.ballotToken}` : `${origin}/speaker/${item.publicToken}`;
      const message = privateLinkEmail({ name: item.name, role, url });
      try {
        const sent = await sendEmailViaResend({ to: item.email.trim(), ...message });
        results.push({ id: item.id, name: item.name, email: item.email, ok: true, providerId: sent.id || '' });
      } catch (err) {
        results.push({ id: item.id, name: item.name, email: item.email, ok: false, error: err.message });
      }
    }
    state.auditLog.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type: 'private-links-emailed', role, sent: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length });
    await writeStore(state);
    return sendJson(res, results.some(r => r.ok) ? 200 : 400, { ok: results.some(r => r.ok), sent: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results });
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

const server = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url, `http://${req.headers.host}`);
    const pathname = parsed.pathname;

    if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);

    // SPA routes for public draw, judge ballots, speaker stats, and admin.
    if (pathname === '/admin' || pathname === '/draw' || pathname.startsWith('/speaker/') || pathname.startsWith('/ballot/')) {
      const htmlPath = path.join(PUBLIC_DIR, 'index.html');
      res.writeHead(200, { 'Content-Type': CONTENT_TYPES['.html'] });
      return fs.createReadStream(htmlPath).pipe(res);
    }

    const filePath = safeJoinStatic(pathname);
    if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return sendText(res, 404, 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream' });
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
});
