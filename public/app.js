const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const api = {
  async request(url, options = {}, { adminMutation = false } = {}) {
    const headers = { ...(options.headers || {}) };
    if (adminMutation) headers['X-JADE-Admin'] = '1';
    const res = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers
    });
    let json = {};
    try { json = await res.json(); } catch {}
    if (res.status === 401 && location.pathname.startsWith('/admin')) {
      location.href = '/admin/login';
      throw new Error('Admin session expired');
    }
    return { res, json };
  },
  async getState() {
    const { res, json } = await this.request('/api/state');
    if (!res.ok) throw new Error(json.error || 'Could not load state');
    return json;
  },
  async saveState(state) {
    const { res, json } = await this.request('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state)
    }, { adminMutation: true });
    if (!res.ok || json.ok === false) throw new Error(json.error || 'Could not save state');
    return json;
  },
  async reset() {
    const { res, json } = await this.request('/api/reset', { method: 'POST' }, { adminMutation: true });
    if (!res.ok) throw new Error(json.error || 'Could not reset');
    return json;
  },
  async getAdminConfig() {
    const { res, json } = await this.request('/api/admin/config');
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load admin configuration');
    return json;
  },
  async sendEmails(payload) {
    const { res, json } = await this.request('/api/email/private-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, { adminMutation: true });
    if (!res.ok || !json.ok) {
      const firstFailure = Array.isArray(json.results) ? json.results.find(item => !item.ok)?.error : '';
      throw new Error(json.error || firstFailure || 'Email send failed');
    }
    return json;
  },
  async testEmail(to) {
    const { res, json } = await this.request('/api/email/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to })
    }, { adminMutation: true });
    if (!res.ok || !json.ok) throw new Error(json.error || 'Test email failed');
    return json;
  },
  async deleteRound(roundId) {
    const { res, json } = await this.request(`/api/rounds/${encodeURIComponent(roundId)}`, { method: 'DELETE' }, { adminMutation: true });
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not delete draw');
    return json;
  },
  async sendDiscord(payload) {
    const { res, json } = await this.request('/api/discord/draw', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, { adminMutation: true });
    if (!res.ok || !json.ok) throw new Error(json.error || 'Discord send failed');
    return json;
  },
  async logout() {
    const { res, json } = await this.request('/api/auth/logout', { method: 'POST' });
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not log out');
    location.href = '/admin/login';
  }
};

let state = null;
let latestGeneratedRound = null;
let publicBallotData = null;
let adminConfig = null;

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `id_${Date.now()}_${Math.random().toString(16).slice(2)}`);
const makeToken = () => {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};
const escapeHtml = (value = '') => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

function toast(message) {
  const el = $('#toast') || createToast();
  el.textContent = message;
  el.classList.add('show');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => el.classList.remove('show'), 3000);
}

function createToast() {
  const el = document.createElement('div');
  el.id = 'toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  document.body.append(el);
  return el;
}

function linkFor(path) {
  return `${location.origin}${path}`;
}

function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function chunks(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function pairKey(a, b) {
  return [a, b].sort().join('::');
}

function activeParticipants() {
  return (state.participants || []).filter(p => p.status !== 'inactive');
}

function activeJudges() {
  return (state.judges || []).filter(j => j.status !== 'inactive');
}

function activeRooms() {
  return (state.rooms || []).filter(r => r.status !== 'inactive');
}

function getPersonName(id) {
  return state.participants.find(p => p.id === id)?.name || 'Unknown speaker';
}

function getJudgeName(id) {
  return state.judges.find(j => j.id === id)?.name || 'Unallocated';
}

function getFormat(key) {
  return state.formats?.[key] || Object.values(state.formats || {})[0];
}

function ensureClientTokens() {
  for (const p of state.participants || []) p.publicToken ||= makeToken();
  for (const j of state.judges || []) j.ballotToken ||= makeToken();
}

function teammateHistory() {
  const pairs = new Set();
  for (const round of state.rounds || []) {
    for (const div of round.divisions || []) {
      for (const team of div.teams || []) {
        const members = team.members || [];
        for (let i = 0; i < members.length; i++) {
          for (let j = i + 1; j < members.length; j++) pairs.add(pairKey(members[i], members[j]));
        }
      }
    }
  }
  return pairs;
}

function previousRoundTeammates() {
  const pairs = new Set();
  const lastRound = [...(state.rounds || [])].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber)).at(-1);
  if (!lastRound) return pairs;
  for (const div of lastRound.divisions || []) {
    for (const team of div.teams || []) {
      const members = team.members || [];
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) pairs.add(pairKey(members[i], members[j]));
      }
    }
  }
  return pairs;
}

function teamRepeatCount(team, forbiddenPairs) {
  let count = 0;
  for (let i = 0; i < team.length; i++) {
    for (let j = i + 1; j < team.length; j++) {
      if (forbiddenPairs.has(pairKey(team[i].id, team[j].id))) count++;
    }
  }
  return count;
}

function sameInstitutionCount(team) {
  let count = 0;
  for (let i = 0; i < team.length; i++) {
    for (let j = i + 1; j < team.length; j++) {
      if (team[i].institution && team[j].institution && team[i].institution.trim().toLowerCase() === team[j].institution.trim().toLowerCase()) count++;
    }
  }
  return count;
}

function buildTeams(participants, teamSize, forbiddenPairs, avoidInstitutions) {
  if (teamSize <= 1) return { teams: participants.map(p => [p]), repeatPairs: 0, institutionClashes: 0 };
  let best = null;
  const attemptCount = Math.max(160, Math.min(4200, participants.length * participants.length * 8));

  for (let attempt = 0; attempt < attemptCount; attempt++) {
    const pool = shuffle(participants);
    const teams = [];
    let repeatPairs = 0;
    let institutionClashes = 0;

    while (pool.length >= teamSize) {
      const team = [pool.shift()];
      while (team.length < teamSize) {
        let bestIndex = 0;
        let bestScore = Number.POSITIVE_INFINITY;
        for (let i = 0; i < pool.length; i++) {
          const candidate = pool[i];
          const proposed = [...team, candidate];
          const repeatPenalty = teamRepeatCount(proposed, forbiddenPairs) * 1000;
          const institutionPenalty = avoidInstitutions ? sameInstitutionCount(proposed) * 12 : 0;
          const score = repeatPenalty + institutionPenalty + Math.random();
          if (score < bestScore) {
            bestScore = score;
            bestIndex = i;
          }
        }
        team.push(pool.splice(bestIndex, 1)[0]);
      }
      repeatPairs += teamRepeatCount(team, forbiddenPairs);
      institutionClashes += sameInstitutionCount(team);
      teams.push(team);
    }

    const score = repeatPairs * 10_000 + institutionClashes * 50 + Math.random();
    if (!best || score < best.score) best = { teams, repeatPairs, institutionClashes, score };
    if (repeatPairs === 0 && (!avoidInstitutions || institutionClashes === 0)) break;
  }
  return best;
}

function participantHasBallotInRound(participant, roundId) {
  const normalizedName = String(participant.name || '').trim().toLowerCase();
  return (state.ballots || []).some(ballot =>
    ballot.roundId === roundId && (
      ballot.participantId === participant.id ||
      String(ballot.speakerName || '').trim().toLowerCase() === normalizedName
    )
  );
}

function participantDrawPriority(participant) {
  const byes = (state.rounds || []).filter(r => (r.byes || []).includes(participant.id)).length;
  const roundsDebated = (state.rounds || []).filter(round => {
    const wasDrawn = (round.divisions || []).some(div =>
      (div.teams || []).some(team => (team.members || []).includes(participant.id))
    );
    return wasDrawn || participantHasBallotInRound(participant, round.id);
  }).length;
  return byes * -100 + roundsDebated;
}

function allocateJudges(judges, debateCount, panelSize) {
  const shuffled = shuffle(judges);
  const chairs = shuffled.filter(j => j.chairCapable !== false);
  const others = shuffled.filter(j => j.chairCapable === false);
  const allocations = [];
  const used = new Set();

  for (let i = 0; i < debateCount; i++) {
    const chair = chairs.find(j => !used.has(j.id)) || shuffled.find(j => !used.has(j.id));
    if (chair) used.add(chair.id);
    allocations.push({ chairId: chair?.id || '', panelIds: [] });
  }

  const panelPool = [...others, ...chairs].filter(j => !used.has(j.id));
  let index = 0;
  for (const allocation of allocations) {
    while (allocation.panelIds.length < panelSize && index < panelPool.length) allocation.panelIds.push(panelPool[index++].id);
  }
  return allocations;
}

function generateRoundDraw({ roundNumber, name, formatKey, motion, panelSize, avoidInstitutions }) {
  const format = getFormat(formatKey);
  const speakers = activeParticipants();
  const judges = activeJudges();
  const rooms = activeRooms();
  const perDebate = format.teamSize * format.teamsPerDebate;
  const debateCount = Math.min(Math.floor(speakers.length / perDebate), rooms.length);

  if (!format) throw new Error('Select a valid debate format.');
  if (speakers.length < perDebate) throw new Error(`${format.name} needs at least ${perDebate} active speakers per room.`);
  if (!rooms.length) throw new Error('Add at least one room.');
  if (!debateCount) throw new Error('Not enough speakers and rooms to create a complete debate.');

  const shuffledSpeakers = shuffle(speakers).sort((a, b) => participantDrawPriority(a) - participantDrawPriority(b));
  const selectedSpeakers = shuffledSpeakers.slice(0, debateCount * perDebate);
  const byes = shuffledSpeakers.slice(debateCount * perDebate).map(p => p.id);
  const forbiddenPairs = state.settings?.avoidAllPastTeamMates ? teammateHistory() : previousRoundTeammates();
  const teamBuild = buildTeams(selectedSpeakers, format.teamSize, forbiddenPairs, avoidInstitutions);
  const teams = shuffle(teamBuild.teams).map(team => team.map(member => member.id));
  const roomGroups = chunks(teams, format.teamsPerDebate).slice(0, debateCount);
  const roomSelection = shuffle(rooms).slice(0, debateCount);
  const judgeSelection = allocateJudges(judges, debateCount, Number(panelSize) || 0);

  const divisions = roomGroups.map((teamGroup, index) => ({
    id: uid(),
    roomId: roomSelection[index]?.id || '',
    roomName: roomSelection[index]?.name || `Room ${index + 1}`,
    location: roomSelection[index]?.location || '',
    teams: teamGroup.map((team, tIndex) => ({
      id: uid(),
      label: format.sideLabels[tIndex] || `Team ${tIndex + 1}`,
      members: team
    })),
    judges: judgeSelection[index] || { chairId: '', panelIds: [] }
  }));

  const warnings = [];
  if (teamBuild.repeatPairs > 0) warnings.push(`${teamBuild.repeatPairs} teammate repeat(s) could not be avoided with the current pool. The algorithm minimized repeats instead.`);
  if (avoidInstitutions && teamBuild.institutionClashes > 0) warnings.push(`${teamBuild.institutionClashes} same-institution teammate clash(es) could not be avoided.`);
  if (byes.length) warnings.push(`${byes.length} speaker(s) received a bye because they could not fit into a complete ${format.shortName || format.name} room.`);
  if (judges.length < debateCount) warnings.push('There are fewer judges than rooms. Some rooms may have no chair.');
  if (rooms.length > debateCount) warnings.push(`${rooms.length - debateCount} room(s) were unused this round.`);

  return {
    id: uid(),
    createdAt: new Date().toISOString(),
    roundNumber: Number(roundNumber),
    name: name || `Round ${roundNumber}`,
    formatKey,
    formatName: format.name,
    motion: motion || '',
    divisions,
    byes,
    warnings,
    algorithm: {
      avoids: state.settings?.avoidAllPastTeamMates ? 'all previous teammate pairings where mathematically possible' : 'previous round teammate pairings where possible',
      repeatPairs: teamBuild.repeatPairs,
      institutionClashes: teamBuild.institutionClashes
    }
  };
}

function addAudit(type, details = {}) {
  state.auditLog = state.auditLog || [];
  state.auditLog.push({ id: uid(), at: new Date().toISOString(), type, ...details });
}

async function save(silent = false) {
  ensureClientTokens();
  const res = await api.saveState(state);
  state = res.state;
  ensureClientTokens();
  if (!silent) toast('Saved');
  render();
}

function setTab(tabName) {
  $$('.tab').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tabName));
  $$('.panel').forEach(panel => panel.classList.toggle('active', panel.id === tabName));
  if (tabName === 'stats') renderStats();
  if (tabName === 'discord') renderDiscordPreview();
  if (tabName === 'links') renderLinks();
  if (tabName === 'email') renderEmailCentre();
}

function render() {
  if (!state) return;
  ensureClientTokens();
  renderOverview();
  renderLists();
  renderFormats();
  renderDrawControls();
  renderDrawOutput();
  renderRoundHistory();
  renderBallots();
  renderStats();
  renderPublishingControls();
  renderLinks();
  renderEmailCentre();
  renderDiscordPreview();
}

function renderOverview() {
  const stats = [activeParticipants().length, activeJudges().length, activeRooms().length, (state.rounds || []).length];
  $$('#overviewStats .stat span').forEach((el, i) => el.textContent = stats[i]);
}

function renderLists() {
  renderCollection('#participantList', state.participants || [], item => `
    <div>
      <strong>${escapeHtml(item.name)}</strong>
      <small>${escapeHtml([item.institution, item.email, item.discord, item.discordUserId ? `Discord ID ${item.discordUserId}` : ''].filter(Boolean).join(' • ') || 'No extra details')}</small>
    </div>`, 'participant');

  renderCollection('#judgeList', state.judges || [], item => `
    <div>
      <strong>${escapeHtml(item.name)}</strong>
      <small>${escapeHtml([item.institution, item.email, item.discord, item.discordUserId ? `Discord ID ${item.discordUserId}` : '', item.chairCapable !== false ? 'Chair-capable' : 'Panel only'].filter(Boolean).join(' • '))}</small>
    </div>`, 'judge');

  renderCollection('#roomList', state.rooms || [], item => `
    <div>
      <strong>${escapeHtml(item.name)}</strong>
      <small>${escapeHtml(item.location || 'No location/link')}</small>
    </div>`, 'room');
}

function renderCollection(selector, items, template, type) {
  const root = $(selector);
  if (!root) return;
  if (!items.length) {
    root.innerHTML = `<p class="muted">Nothing added yet.</p>`;
    return;
  }
  root.innerHTML = items.map(item => `
    <div class="list-item ${item.status === 'inactive' ? 'inactive' : ''}">
      ${template(item)}
      <div class="item-actions">
        ${type !== 'room' ? `<button class="small ghost" data-edit-${type}="${item.id}">Edit</button>` : ''}
        <button class="small ghost" data-toggle-${type}="${item.id}">${item.status === 'inactive' ? 'Activate' : 'Bench'}</button>
        <button class="small ghost danger" data-delete-${type}="${item.id}">Delete</button>
      </div>
    </div>
  `).join('');
}

function renderFormats() {
  const root = $('#formatCards');
  if (!root) return;
  const formats = Object.values(state.formats || {});
  root.innerHTML = formats.map(format => `
    <article class="card format-card" data-format-card="${format.key}">
      <div>
        <p class="eyebrow">${escapeHtml(format.shortName || 'Format')}</p>
        <h3>${escapeHtml(format.name)}</h3>
      </div>
      <div class="mini-grid">
        <label>Team size
          <input data-format-field="teamSize" type="number" min="1" value="${Number(format.teamSize) || 1}" />
        </label>
        <label>Teams per debate
          <input data-format-field="teamsPerDebate" type="number" min="2" value="${Number(format.teamsPerDebate) || 2}" />
        </label>
      </div>
      <label>Side labels, comma-separated
        <input data-format-field="sideLabels" value="${escapeHtml((format.sideLabels || []).join(', '))}" />
      </label>
      <label>Speaker positions, comma-separated
        <input data-format-field="speakerPositions" value="${escapeHtml((format.speakerPositions || []).join(', '))}" />
      </label>
      <label>Notes
        <textarea data-format-field="notes">${escapeHtml(format.notes || '')}</textarea>
      </label>
      <div class="button-row">
        <button class="small" data-save-format="${format.key}">Update format</button>
        <button class="small ghost danger" data-delete-format="${format.key}">Delete</button>
      </div>
    </article>
  `).join('');
}

function renderDrawControls() {
  const select = $('#formatSelect');
  if (!select) return;
  const current = select.value;
  select.innerHTML = Object.values(state.formats || {}).map(f => `<option value="${f.key}">${escapeHtml(f.name)} (${escapeHtml(f.shortName || f.key)})</option>`).join('');
  if (current && state.formats[current]) select.value = current;

  const ballotRoundSelect = $('#ballotRoundSelect');
  const oldRound = ballotRoundSelect?.value || '';
  if (ballotRoundSelect) {
    ballotRoundSelect.innerHTML = (state.rounds || []).map(r => `<option value="${r.id}">${escapeHtml(r.name || `Round ${r.roundNumber}`)} — ${escapeHtml(r.formatName)}</option>`).join('') || '<option value="">No rounds yet</option>';
    if (oldRound) ballotRoundSelect.value = oldRound;
  }

  const speakerSelect = $('#ballotSpeakerSelect');
  const oldSpeaker = speakerSelect?.value || '';
  if (speakerSelect) {
    speakerSelect.innerHTML = activeParticipants().map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('') || '<option value="">No speakers yet</option>';
    if (oldSpeaker) speakerSelect.value = oldSpeaker;
  }

  const nextRound = ((state.rounds || []).reduce((max, r) => Math.max(max, Number(r.roundNumber) || 0), 0) + 1) || 1;
  const roundInput = $('#drawForm input[name="roundNumber"]');
  if (roundInput && !roundInput.dataset.touched) roundInput.value = nextRound;
  const webhook = $('#discordWebhook');
  if (webhook) webhook.value = state.settings?.discordWebhookUrl || '';
}

function latestRoundLocal() {
  return latestGeneratedRound || [...(state.rounds || [])].sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber)).at(-1);
}

function renderDrawOutput() {
  const round = latestRoundLocal();
  const root = $('#drawOutput');
  const notice = $('#drawNotice');
  if (!root) return;
  if (!round) {
    root.innerHTML = `<article class="card"><p class="muted">No draw generated yet.</p></article>`;
    if (notice) {
      notice.classList.remove('show');
      notice.textContent = '';
    }
    return;
  }

  if (notice) {
    notice.classList.toggle('show', Boolean(round.warnings?.length));
    notice.innerHTML = (round.warnings || []).map(w => `• ${escapeHtml(w)}`).join('<br>');
  }

  root.innerHTML = `
    <article class="card wide-card draw-card">
      <div class="section-head">
        <div>
          <p class="eyebrow">${escapeHtml(round.formatName)}</p>
          <h2>${escapeHtml(round.name || `Round ${round.roundNumber}`)}</h2>
        </div>
        <div class="draw-meta">
          <span class="pill">${round.divisions?.length || 0} room(s)</span>
          <span class="pill">${round.byes?.length || 0} bye(s)</span>
        </div>
      </div>
      ${round.motion ? `<p class="muted"><strong>Motion:</strong> ${escapeHtml(round.motion)}</p>` : ''}
      <p class="muted"><strong>Public draw:</strong> <a href="/draw" target="_blank">${escapeHtml(linkFor('/draw'))}</a></p>
    </article>
    ${(round.divisions || []).map(div => renderDivision(div, round)).join('')}
    ${(round.byes || []).length ? `
      <article class="card wide-card">
        <h3>Byes</h3>
        <p class="muted">${round.byes.map(getPersonName).map(escapeHtml).join(', ')}</p>
      </article>
    ` : ''}
  `;
}

function renderDivision(div, round) {
  const chair = div.judges?.chairId ? getJudgeName(div.judges.chairId) : 'Chair TBA';
  const panels = (div.judges?.panelIds || []).map(getJudgeName);
  return `
    <article class="card draw-card">
      <div class="section-head">
        <div>
          <p class="eyebrow">${escapeHtml(round.formatName)}</p>
          <h3>${escapeHtml(div.roomName)}${div.location ? ` — ${escapeHtml(div.location)}` : ''}</h3>
        </div>
        <span class="pill">Chair: ${escapeHtml(chair)}</span>
      </div>
      ${panels.length ? `<p class="judges-line"><strong>Panel:</strong> ${panels.map(escapeHtml).join(', ')}</p>` : ''}
      <div class="team-grid">
        ${(div.teams || []).map(team => `
          <div class="team-box">
            <h4>${escapeHtml(team.label)}</h4>
            <ul>${(team.members || []).map(id => `<li>${escapeHtml(getPersonName(id))}</li>`).join('')}</ul>
          </div>
        `).join('')}
      </div>
    </article>
  `;
}


function renderRoundHistory() {
  const root = $('#roundHistory');
  if (!root) return;
  const rounds = [...(state.rounds || [])].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  if (!rounds.length) {
    root.innerHTML = `<p class="muted empty-card">No saved draws yet.</p>`;
    return;
  }
  root.innerHTML = rounds.map(round => {
    const ballotCount = (state.ballots || []).filter(b => b.roundId === round.id).length;
    return `<div class="round-history-item ${latestGeneratedRound?.id === round.id ? 'selected' : ''}">
      <div><strong>${escapeHtml(round.name || `Round ${round.roundNumber}`)}</strong><small>${escapeHtml(round.formatName || '')} • ${round.divisions?.length || 0} room(s) • ${ballotCount} ballot record(s)</small><small>Generated ${escapeHtml(new Date(round.createdAt || Date.now()).toLocaleString())}</small></div>
      <div class="item-actions"><button class="small ghost" data-view-round="${round.id}">View</button><button class="small ghost danger" data-delete-round="${round.id}">Delete</button></div>
    </div>`;
  }).join('');
}

function ballotSubmissionKey(ballot) {
  if (ballot.ballotBatchId) return `batch:${ballot.ballotBatchId}`;
  return `single:${ballot.id}`;
}

function ballotDuplicateSignature(ballot) {
  const round = String(ballot.roundId || ballot.roundName || ballot.round || '').trim().toLowerCase();
  const room = String(ballot.divisionId || ballot.roomId || ballot.roomName || '').trim().toLowerCase();
  const judge = String(ballot.judgeId || ballot.judgeName || '').trim().toLowerCase();
  const speaker = String(ballot.participantId || ballot.speakerName || '').trim().toLowerCase();
  return [round, room, judge, speaker].join('|');
}

function likelyDuplicateBallotIds() {
  const groups = new Map();
  for (const ballot of state.ballots || []) {
    const signature = ballotDuplicateSignature(ballot);
    if (!signature.replaceAll('|', '')) continue;
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(ballot);
  }
  const ids = new Set();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    // Multiple records in the same room-ballot batch are expected, not duplicates.
    const submissions = new Set(group.map(ballotSubmissionKey));
    if (submissions.size < 2) continue;
    group.forEach(ballot => ids.add(ballot.id));
  }
  return ids;
}

function renderBallots() {
  const table = $('#ballotsTable');
  if (!table) return;
  const duplicateIds = likelyDuplicateBallotIds();
  const duplicatesOnly = Boolean($('#duplicateBallotsOnly')?.checked);
  let ballots = [...(state.ballots || [])].reverse();
  if (duplicatesOnly) ballots = ballots.filter(ballot => duplicateIds.has(ballot.id));
  ballots = ballots.slice(0, 300);

  const summary = $('#ballotManagementSummary');
  if (summary) {
    const duplicateSubmissionKeys = new Set(
      (state.ballots || []).filter(ballot => duplicateIds.has(ballot.id)).map(ballotSubmissionKey)
    );
    summary.className = duplicateSubmissionKeys.size ? 'notice warning' : 'notice success';
    summary.textContent = duplicateSubmissionKeys.size
      ? `${duplicateSubmissionKeys.size} submission(s) are flagged as possible duplicates. Review the round, room, judge and speaker before deleting.`
      : 'No likely duplicate ballot submissions detected.';
  }

  if (!ballots.length) {
    table.innerHTML = `<tbody><tr><td class="muted">${duplicatesOnly ? 'No likely duplicates found.' : 'No ballots yet.'}</td></tr></tbody>`;
    return;
  }
  table.innerHTML = `
    <thead><tr><th>Status</th><th>Round</th><th>Room</th><th>Speaker</th><th>Score</th><th>Rank</th><th>Judge</th><th>Side</th><th>Source</th><th>Submitted</th><th>Actions</th></tr></thead>
    <tbody>
      ${ballots.map(b => {
        const round = state.rounds.find(r => r.id === b.roundId);
        const participant = state.participants.find(p => p.id === b.participantId);
        const isDuplicate = duplicateIds.has(b.id);
        const batchSize = b.ballotBatchId ? (state.ballots || []).filter(x => x.ballotBatchId === b.ballotBatchId).length : 1;
        return `<tr class="${isDuplicate ? 'duplicate-ballot-row' : ''}">
          <td>${isDuplicate ? '<span class="pill danger-pill">Possible duplicate</span>' : '<span class="pill">Recorded</span>'}</td>
          <td>${escapeHtml(round?.name || b.roundName || b.round || 'Unknown')}</td>
          <td>${escapeHtml(b.roomName || '')}</td>
          <td>${escapeHtml(participant?.name || b.speakerName || 'Unknown')}</td>
          <td>${Number(b.speakerScore || 0).toFixed(1)}</td>
          <td>${b.rank || ''}</td>
          <td>${escapeHtml(b.judgeName || (b.judgeId ? getJudgeName(b.judgeId) : ''))}</td>
          <td>${escapeHtml(b.teamSide || '')}</td>
          <td>${escapeHtml(b.source || 'manual')}</td>
          <td>${b.createdAt ? escapeHtml(new Date(b.createdAt).toLocaleString()) : ''}</td>
          <td>
            <div class="item-actions ballot-actions">
              ${b.ballotBatchId
                ? `<button class="small ghost danger" data-delete-ballot-batch="${escapeHtml(b.ballotBatchId)}" title="Deletes all ${batchSize} records in this room submission">Delete room submission (${batchSize})</button>`
                : `<button class="small ghost danger" data-delete-ballot="${escapeHtml(b.id)}">Delete ballot</button>`}
            </div>
          </td>
        </tr>`;
      }).join('')}
    </tbody>
  `;
}

let analyticsActiveTab = 'speakers';
let analyticsSort = { key: 'avg', direction: 'desc' };

function roundLabel(round) {
  return round?.name || (round?.roundNumber ? `Round ${round.roundNumber}` : 'Unknown round');
}

function ballotRoundId(ballot) {
  if (ballot.roundId) return ballot.roundId;
  const needle = String(ballot.roundName || ballot.round || '').trim().toLowerCase();
  return (state.rounds || []).find(r => roundLabel(r).toLowerCase() === needle || String(r.roundNumber) === needle)?.id || '';
}

function formatShortName(round) {
  const format = state.formats?.[round?.formatKey];
  return format?.shortName || round?.formatName || round?.formatKey || '';
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function standardDeviation(values) {
  if (!values.length) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / values.length);
}

function ballotLooksIronPerson(ballot, round) {
  const text = [ballot.teamSide, ballot.position, ballot.source, ballot.notes, round?.formatName, round?.formatKey].filter(Boolean).join(' ').toLowerCase();
  return text.includes('iron');
}

function computeStats() {
  const rounds = [...(state.rounds || [])].sort((a, b) => (Number(a.roundNumber) || 0) - (Number(b.roundNumber) || 0));
  const map = new Map();
  for (const p of state.participants || []) {
    map.set(p.id, {
      id: p.id, publicToken: p.publicToken, name: p.name, institution: p.institution || '', status: p.status || 'active',
      scores: [], ranks: [], roundResults: {}, formatKeys: new Set(), byes: 0, ironRounds: 0
    });
  }
  for (const ballot of state.ballots || []) {
    const id = ballot.participantId || lookupParticipantId(ballot.speakerName);
    if (!id || !map.has(id)) continue;
    const row = map.get(id);
    const score = Number(ballot.speakerScore);
    if (!Number.isFinite(score)) continue;
    const rid = ballotRoundId(ballot) || `unlinked-${ballot.id}`;
    const round = rounds.find(r => r.id === rid);
    row.scores.push(score);
    if (Number.isFinite(Number(ballot.rank)) && Number(ballot.rank) > 0) row.ranks.push(Number(ballot.rank));
    if (round?.formatKey) row.formatKeys.add(round.formatKey);
    if (ballotLooksIronPerson(ballot, round)) row.ironRounds += 1;
    const existing = row.roundResults[rid];
    if (!existing || score > existing.score) {
      row.roundResults[rid] = { score, rank: Number(ballot.rank) || null, ballot, round, iron: ballotLooksIronPerson(ballot, round) };
    }
  }
  for (const row of map.values()) {
    row.byes = rounds.filter(round => (round.byes || []).includes(row.id) && !row.roundResults[round.id]).length;
  }
  const rows = [...map.values()].map(row => {
    const total = row.scores.reduce((sum, value) => sum + value, 0);
    const avg = row.scores.length ? total / row.scores.length : 0;
    const sd = standardDeviation(row.scores);
    return {
      ...row, rounds: row.scores.length, total, avg,
      avgRank: row.ranks.length ? row.ranks.reduce((a, b) => a + b, 0) / row.ranks.length : null,
      best: row.scores.length ? Math.max(...row.scores) : null,
      low: row.scores.length ? Math.min(...row.scores) : null,
      median: median(row.scores), stdDev: sd,
      consistency: sd === null ? null : Math.max(0, 100 - (sd * 12.5)),
      formatKeys: [...row.formatKeys]
    };
  });
  return rows.sort((a, b) => {
    const averageDifference = b.avg - a.avg;
    if (averageDifference !== 0) return averageDifference;
    const ar = Number.isFinite(a.avgRank) ? a.avgRank : Infinity;
    const br = Number.isFinite(b.avgRank) ? b.avgRank : Infinity;
    if (ar !== br) return ar - br;
    if (b.total !== a.total) return b.total - a.total;
    if ((b.best ?? -Infinity) !== (a.best ?? -Infinity)) return (b.best ?? -Infinity) - (a.best ?? -Infinity);
    return a.name.localeCompare(b.name);
  });
}

function filteredAnalyticsRows() {
  const search = ($('#analyticsSearch')?.value || '').trim().toLowerCase();
  const institution = $('#analyticsInstitutionFilter')?.value || '';
  const format = $('#analyticsFormatFilter')?.value || '';
  const status = $('#analyticsStatusFilter')?.value || '';
  return computeStats().filter(row => {
    if (search && !`${row.name} ${row.institution}`.toLowerCase().includes(search)) return false;
    if (institution && row.institution !== institution) return false;
    if (format && !row.formatKeys.includes(format)) return false;
    if (status && row.status !== status) return false;
    return true;
  });
}

function sortedAnalyticsRows(rows) {
  const { key, direction } = analyticsSort;
  const multiplier = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let av = a[key], bv = b[key];
    if (typeof av === 'string' || typeof bv === 'string') return String(av || '').localeCompare(String(bv || '')) * multiplier;
    av = av ?? (direction === 'asc' ? Infinity : -Infinity);
    bv = bv ?? (direction === 'asc' ? Infinity : -Infinity);
    return (av - bv) * multiplier;
  });
}

function sortHeader(label, key) {
  const mark = analyticsSort.key === key ? (analyticsSort.direction === 'asc' ? ' ▲' : ' ▼') : '';
  return `<button class="table-sort" data-analytics-sort="${key}">${escapeHtml(label)}${mark}</button>`;
}

function resultCell(row, round) {
  const result = row.roundResults[round.id];
  if (result) {
    const prefix = result.iron ? '<span class="mini-badge">IP</span> ' : '';
    const rank = result.rank ? `<small>(${result.rank})</small>` : '';
    return `${prefix}${result.score.toFixed(1)} ${rank}`;
  }
  if ((round.byes || []).includes(row.id)) return '<span class="mini-badge bye-badge">BYE</span>';
  return '<span class="muted">—</span>';
}

function populateAnalyticsFilters() {
  const institutionSelect = $('#analyticsInstitutionFilter');
  const formatSelect = $('#analyticsFormatFilter');
  const roundSelect = $('#analyticsRoundSelect');
  const judgeSelect = $('#analyticsJudgeFilter');
  const roomSelect = $('#analyticsRoomFilter');
  const progressionSelect = $('#progressionSpeakerSelect');
  const preserve = el => el?.value || '';
  const values = { institution: preserve(institutionSelect), format: preserve(formatSelect), round: preserve(roundSelect), judge: preserve(judgeSelect), room: preserve(roomSelect), progression: preserve(progressionSelect) };
  if (institutionSelect) institutionSelect.innerHTML = '<option value="">All institutions</option>' + [...new Set((state.participants || []).map(p => p.institution || '').filter(Boolean))].sort().map(x => `<option>${escapeHtml(x)}</option>`).join('');
  if (formatSelect) formatSelect.innerHTML = '<option value="">All formats</option>' + Object.values(state.formats || {}).map(f => `<option value="${escapeHtml(f.key)}">${escapeHtml(f.name)}</option>`).join('');
  if (roundSelect) roundSelect.innerHTML = (state.rounds || []).map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(roundLabel(r))}</option>`).join('') || '<option value="">No rounds</option>';
  if (judgeSelect) judgeSelect.innerHTML = '<option value="">All judges</option>' + (state.judges || []).map(j => `<option value="${escapeHtml(j.id)}">${escapeHtml(j.name)}</option>`).join('');
  if (roomSelect) roomSelect.innerHTML = '<option value="">All rooms</option>' + (state.rooms || []).map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('');
  if (progressionSelect) progressionSelect.innerHTML = computeStats().map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join('') || '<option value="">No speakers</option>';
  for (const [key, value] of Object.entries(values)) {
    const el = ({institution: institutionSelect, format: formatSelect, round: roundSelect, judge: judgeSelect, room: roomSelect, progression: progressionSelect})[key];
    if (el && [...el.options].some(o => o.value === value)) el.value = value;
  }
}

function renderAnalyticsSummary(rows) {
  const root = $('#analyticsSummaryCards');
  if (!root) return;
  const scored = rows.filter(r => r.rounds);
  const overallAvg = scored.length ? scored.reduce((s, r) => s + r.avg, 0) / scored.length : 0;
  const ballots = (state.ballots || []).length;
  const rounds = (state.rounds || []).length;
  const mostConsistent = scored.filter(r => r.stdDev !== null).sort((a, b) => a.stdDev - b.stdDev)[0];
  root.innerHTML = [
    ['Speakers', rows.length], ['Rounds', rounds], ['Ballot records', ballots], ['Mean speaker avg', scored.length ? overallAvg.toFixed(2) : '—'], ['Most consistent', mostConsistent ? `${mostConsistent.name} (${mostConsistent.stdDev.toFixed(2)})` : '—']
  ].map(([label, value]) => `<article class="metric-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`).join('');
}

function renderStats() {
  populateAnalyticsFilters();
  const rounds = [...(state.rounds || [])].sort((a, b) => (Number(a.roundNumber) || 0) - (Number(b.roundNumber) || 0));
  const rows = sortedAnalyticsRows(filteredAnalyticsRows());
  renderAnalyticsSummary(rows);
  const table = $('#statsTable');
  if (table) {
    table.innerHTML = rows.length ? `
      <thead><tr><th>#</th><th>${sortHeader('Speaker', 'name')}</th><th>${sortHeader('Institution', 'institution')}</th>${rounds.map(r => `<th title="Score (rank)">${escapeHtml(roundLabel(r))}</th>`).join('')}<th>${sortHeader('Rounds', 'rounds')}</th><th>${sortHeader('Total', 'total')}</th><th>${sortHeader('Average', 'avg')}</th><th>${sortHeader('Avg rank', 'avgRank')}</th><th>${sortHeader('Std dev', 'stdDev')}</th><th>${sortHeader('High', 'best')}</th><th>${sortHeader('Low', 'low')}</th><th>${sortHeader('Median', 'median')}</th><th>${sortHeader('Byes', 'byes')}</th><th>Trend</th></tr></thead>
      <tbody>${rows.map((row, i) => `<tr><td>${i + 1}</td><td><strong>${escapeHtml(row.name)}</strong></td><td>${escapeHtml(row.institution)}</td>${rounds.map(r => `<td>${resultCell(row, r)}</td>`).join('')}<td>${row.rounds}</td><td>${row.total.toFixed(1)}</td><td>${row.rounds ? row.avg.toFixed(2) : '—'}</td><td>${row.avgRank === null ? '—' : row.avgRank.toFixed(2)}</td><td>${row.stdDev === null ? '—' : row.stdDev.toFixed(2)}</td><td>${row.best === null ? '—' : row.best.toFixed(1)}</td><td>${row.low === null ? '—' : row.low.toFixed(1)}</td><td>${row.median === null ? '—' : row.median.toFixed(1)}</td><td>${row.byes}</td><td>${sparklineSvg(rounds.map(r => row.roundResults[r.id]?.score ?? null))}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">No speakers match these filters.</td></tr></tbody>';
  }
  renderRoundBreakdown();
  renderStatisticsTable();
  renderJudgeStats();
  renderInstitutionStats();
  renderSpeakerProgression();
  switchAnalyticsPanel(analyticsActiveTab);
}

function selectedRoundBallots() {
  const roundId = $('#analyticsRoundSelect')?.value || '';
  const judgeId = $('#analyticsJudgeFilter')?.value || '';
  const roomId = $('#analyticsRoomFilter')?.value || '';
  return (state.ballots || []).filter(b => ballotRoundId(b) === roundId && (!judgeId || b.judgeId === judgeId) && (!roomId || b.roomId === roomId || b.roomName === state.rooms.find(r => r.id === roomId)?.name));
}

function renderRoundBreakdown() {
  const table = $('#roundBreakdownTable'); if (!table) return;
  const ballots = selectedRoundBallots().sort((a, b) => (Number(a.rank) || 99) - (Number(b.rank) || 99) || Number(b.speakerScore) - Number(a.speakerScore));
  table.innerHTML = ballots.length ? `<thead><tr><th>Speaker</th><th>Institution</th><th>Score</th><th>Rank</th><th>Room</th><th>Judge</th><th>Position / side</th><th>Format</th><th>Source</th></tr></thead><tbody>${ballots.map(b => { const p = state.participants.find(p => p.id === (b.participantId || lookupParticipantId(b.speakerName))); const r = state.rounds.find(r => r.id === ballotRoundId(b)); return `<tr><td><strong>${escapeHtml(p?.name || b.speakerName || 'Unknown')}</strong></td><td>${escapeHtml(p?.institution || '')}</td><td>${Number(b.speakerScore).toFixed(1)}</td><td>${b.rank || '—'}</td><td>${escapeHtml(b.roomName || state.rooms.find(x => x.id === b.roomId)?.name || '')}</td><td>${escapeHtml(b.judgeName || getJudgeName(b.judgeId) || '')}</td><td>${escapeHtml(b.position || b.teamSide || '')}</td><td>${escapeHtml(formatShortName(r))}</td><td>${escapeHtml(b.source || 'manual')}</td></tr>`; }).join('')}</tbody>` : '<tbody><tr><td class="muted">No ballots match this round selection.</td></tr></tbody>';
}

function renderStatisticsTable() {
  const table = $('#statisticsTable'); if (!table) return;
  const rows = sortedAnalyticsRows(filteredAnalyticsRows());
  table.innerHTML = rows.length ? `<thead><tr><th>Speaker</th><th>Rounds debated</th><th>Total</th><th>Mean</th><th>Median</th><th>Standard deviation</th><th>Consistency index</th><th>Average rank</th><th>High</th><th>Low</th><th>Range</th><th>Byes</th><th>Iron-person ballots</th></tr></thead><tbody>${rows.map(r => `<tr><td><strong>${escapeHtml(r.name)}</strong></td><td>${r.rounds}</td><td>${r.total.toFixed(1)}</td><td>${r.rounds ? r.avg.toFixed(2) : '—'}</td><td>${r.median === null ? '—' : r.median.toFixed(1)}</td><td>${r.stdDev === null ? '—' : r.stdDev.toFixed(2)}</td><td>${r.consistency === null ? '—' : `${r.consistency.toFixed(0)}%`}</td><td>${r.avgRank === null ? '—' : r.avgRank.toFixed(2)}</td><td>${r.best === null ? '—' : r.best.toFixed(1)}</td><td>${r.low === null ? '—' : r.low.toFixed(1)}</td><td>${r.best === null ? '—' : (r.best - r.low).toFixed(1)}</td><td>${r.byes}</td><td>${r.ironRounds}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">No statistics available.</td></tr></tbody>';
}

function computeJudgeStats() {
  const grouped = new Map();
  for (const b of state.ballots || []) {
    const key = b.judgeId || b.judgeName || 'unknown';
    if (!grouped.has(key)) grouped.set(key, { id: key, name: b.judgeName || getJudgeName(b.judgeId) || 'Unspecified judge', scores: [], rooms: new Set(), rounds: new Set(), batches: new Set() });
    const row = grouped.get(key); const score = Number(b.speakerScore); if (Number.isFinite(score)) row.scores.push(score);
    if (b.roomId || b.roomName) row.rooms.add(b.roomId || b.roomName);
    if (ballotRoundId(b)) row.rounds.add(ballotRoundId(b));
    row.batches.add(b.ballotBatchId || b.id);
  }
  return [...grouped.values()].map(r => ({ ...r, ballots: r.scores.length, mean: r.scores.length ? r.scores.reduce((a,b)=>a+b,0)/r.scores.length : 0, stdDev: standardDeviation(r.scores), high: r.scores.length ? Math.max(...r.scores) : null, low: r.scores.length ? Math.min(...r.scores) : null }));
}

function renderJudgeStats() {
  const table = $('#judgeStatsTable'); if (!table) return; const rows = computeJudgeStats().sort((a,b)=>b.ballots-a.ballots);
  table.innerHTML = rows.length ? `<thead><tr><th>Judge</th><th>Room submissions</th><th>Speaker ballots</th><th>Rounds</th><th>Rooms</th><th>Mean score</th><th>Std dev</th><th>High</th><th>Low</th><th>Range</th></tr></thead><tbody>${rows.map(r => `<tr><td><strong>${escapeHtml(r.name)}</strong></td><td>${r.batches.size}</td><td>${r.ballots}</td><td>${r.rounds.size}</td><td>${r.rooms.size}</td><td>${r.mean.toFixed(2)}</td><td>${r.stdDev === null ? '—' : r.stdDev.toFixed(2)}</td><td>${r.high === null ? '—' : r.high.toFixed(1)}</td><td>${r.low === null ? '—' : r.low.toFixed(1)}</td><td>${r.high === null ? '—' : (r.high-r.low).toFixed(1)}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">No judge statistics available.</td></tr></tbody>';
}

function computeInstitutionStats() {
  const grouped = new Map();
  for (const row of computeStats().filter(r => r.rounds)) {
    const key = row.institution || 'Independent';
    if (!grouped.has(key)) grouped.set(key, { institution: key, speakers: 0, rounds: 0, total: 0, averages: [], best: null });
    const item = grouped.get(key); item.speakers++; item.rounds += row.rounds; item.total += row.total; item.averages.push(row.avg); item.best = item.best === null ? row.best : Math.max(item.best, row.best ?? -Infinity);
  }
  return [...grouped.values()].map(r => ({...r, avg: r.averages.reduce((a,b)=>a+b,0)/r.averages.length, stdDev: standardDeviation(r.averages)})).sort((a,b)=>b.avg-a.avg);
}

function renderInstitutionStats() {
  const table=$('#institutionStatsTable'); if(!table)return; const rows=computeInstitutionStats();
  table.innerHTML=rows.length?`<thead><tr><th>#</th><th>Institution</th><th>Scored speakers</th><th>Speaker-rounds</th><th>Total points</th><th>Mean speaker average</th><th>Between-speaker std dev</th><th>Highest score</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${i+1}</td><td><strong>${escapeHtml(r.institution)}</strong></td><td>${r.speakers}</td><td>${r.rounds}</td><td>${r.total.toFixed(1)}</td><td>${r.avg.toFixed(2)}</td><td>${r.stdDev===null?'—':r.stdDev.toFixed(2)}</td><td>${r.best===null?'—':r.best.toFixed(1)}</td></tr>`).join('')}</tbody>`:'<tbody><tr><td class="muted">No institution statistics available.</td></tr></tbody>';
}

function sparklineSvg(values, width=110, height=34) {
  const points = values.map((v,i)=>({v,i})).filter(x=>Number.isFinite(x.v));
  if (!points.length) return '<span class="muted">—</span>';
  const min=Math.min(...points.map(x=>x.v)), max=Math.max(...points.map(x=>x.v));
  const coords=points.map(x=>{const px=values.length===1?width/2:(x.i/(values.length-1))*width; const py=max===min?height/2:height-4-((x.v-min)/(max-min))*(height-8); return `${px.toFixed(1)},${py.toFixed(1)}`;}).join(' ');
  return `<svg class="sparkline" viewBox="0 0 ${width} ${height}" role="img" aria-label="Score trend"><polyline points="${coords}" fill="none" stroke="currentColor" stroke-width="2"/><g>${coords.split(' ').map(c=>{const [x,y]=c.split(',');return `<circle cx="${x}" cy="${y}" r="2.5" fill="currentColor"/>`;}).join('')}</g></svg>`;
}

function renderSpeakerProgression() {
  const root=$('#speakerProgressionChart'); if(!root)return; const id=$('#progressionSpeakerSelect')?.value; const row=computeStats().find(r=>r.id===id) || computeStats()[0];
  if(!row){root.innerHTML='<p class="muted">No scored speakers yet.</p>';return;}
  const rounds=[...(state.rounds||[])].sort((a,b)=>(Number(a.roundNumber)||0)-(Number(b.roundNumber)||0)); const values=rounds.map(r=>row.roundResults[r.id]?.score??null); const pts=values.map((v,i)=>({v,i})).filter(x=>Number.isFinite(x.v));
  if(!pts.length){root.innerHTML=`<p class="muted">${escapeHtml(row.name)} has no recorded scores.</p>`;return;}
  const width=760,height=260,pad=40,min=Math.floor(Math.min(...pts.map(x=>x.v))-2),max=Math.ceil(Math.max(...pts.map(x=>x.v))+2); const x=i=>rounds.length===1?width/2:pad+(i/(rounds.length-1))*(width-pad*2); const y=v=>height-pad-((v-min)/(max-min||1))*(height-pad*2); const line=pts.map(p=>`${x(p.i)},${y(p.v)}`).join(' ');
  root.innerHTML=`<div class="chart-title"><strong>${escapeHtml(row.name)}</strong><span>${row.rounds} scored round(s) · Avg ${row.avg.toFixed(2)} · SD ${row.stdDev?.toFixed(2) ?? '—'}</span></div><svg viewBox="0 0 ${width} ${height}" class="progression-svg" role="img" aria-label="${escapeHtml(row.name)} score progression"><line x1="${pad}" y1="${height-pad}" x2="${width-pad}" y2="${height-pad}" stroke="currentColor" opacity=".25"/><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="4"/>${pts.map(p=>`<g><circle cx="${x(p.i)}" cy="${y(p.v)}" r="6" fill="currentColor"/><text x="${x(p.i)}" y="${y(p.v)-12}" text-anchor="middle">${p.v.toFixed(1)}</text><text x="${x(p.i)}" y="${height-12}" text-anchor="middle">${escapeHtml(roundLabel(rounds[p.i]))}</text></g>`).join('')}</svg>`;
}

function switchAnalyticsPanel(tab) {
  analyticsActiveTab=tab;
  $$('.analytics-subtab').forEach(b=>b.classList.toggle('active', b.dataset.analyticsTab===tab));
  $$('.analytics-panel').forEach(p=>p.classList.remove('active'));
  const panel=$(`#analytics${tab[0].toUpperCase()+tab.slice(1)}Panel`); if(panel)panel.classList.add('active');
}

function analyticsRowsForExport() {
  const rounds=[...(state.rounds||[])].sort((a,b)=>(Number(a.roundNumber)||0)-(Number(b.roundNumber)||0));
  const rows=sortedAnalyticsRows(filteredAnalyticsRows());
  return { rounds, rows, matrix: [['Rank','Speaker','Institution',...rounds.map(roundLabel),'Rounds','Total','Average','Average Rank','Standard Deviation','High','Low','Median','Byes','Iron Person Ballots'], ...rows.map((r,i)=>[i+1,r.name,r.institution,...rounds.map(round=>r.roundResults[round.id]?.score ?? ((round.byes||[]).includes(r.id)?'BYE':'')),r.rounds,r.total.toFixed(1),r.rounds?r.avg.toFixed(2):'',r.avgRank===null?'':r.avgRank.toFixed(2),r.stdDev===null?'':r.stdDev.toFixed(2),r.best??'',r.low??'',r.median??'',r.byes,r.ironRounds])] };
}

function xmlEscape(value='') { return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'); }
function excelWorksheet(name, rows) { return `<Worksheet ss:Name="${xmlEscape(name).slice(0,31)}"><Table>${rows.map(row=>`<Row>${row.map(value=>{const isNum=typeof value==='number'||(value!==''&&Number.isFinite(Number(value)));return `<Cell><Data ss:Type="${isNum?'Number':'String'}">${xmlEscape(value)}</Data></Cell>`;}).join('')}</Row>`).join('')}</Table></Worksheet>`; }
function exportAnalyticsExcel() {
  const {matrix}=analyticsRowsForExport(); const sheets=[excelWorksheet('Standings',matrix)];
  for(const round of state.rounds||[]){const ballots=(state.ballots||[]).filter(b=>ballotRoundId(b)===round.id); sheets.push(excelWorksheet(roundLabel(round),[['Speaker','Institution','Score','Rank','Room','Judge','Position','Format'],...ballots.map(b=>{const p=state.participants.find(p=>p.id===(b.participantId||lookupParticipantId(b.speakerName)));return[p?.name||b.speakerName||'',p?.institution||'',Number(b.speakerScore)||0,b.rank||'',b.roomName||'',b.judgeName||getJudgeName(b.judgeId)||'',b.position||b.teamSide||'',formatShortName(round)];})]));}
  sheets.push(excelWorksheet('Judge Statistics',[['Judge','Room Submissions','Speaker Ballots','Rounds','Rooms','Mean','Std Dev','High','Low'],...computeJudgeStats().map(r=>[r.name,r.batches.size,r.ballots,r.rounds.size,r.rooms.size,r.mean.toFixed(2),r.stdDev?.toFixed(2)??'',r.high??'',r.low??''])]));
  sheets.push(excelWorksheet('Institutions',[['Institution','Speakers','Speaker Rounds','Total','Mean Average','Std Dev','High'],...computeInstitutionStats().map(r=>[r.institution,r.speakers,r.rounds,r.total.toFixed(1),r.avg.toFixed(2),r.stdDev?.toFixed(2)??'',r.best??''])]));
  const xml=`<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheets.join('')}</Workbook>`; downloadText('jade-classics-results-analytics.xls',xml,'application/vnd.ms-excel');
}

function reportHtml() {
  const {rounds,rows}=analyticsRowsForExport(); const judgeRows=computeJudgeStats(), institutions=computeInstitutionStats(); const title=state.meta?.appName||'JADE Classics';
  const table=(headers,body)=>`<table><thead><tr>${headers.map(h=>`<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${body.map(row=>`<tr>${row.map(v=>`<td>${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)} Tournament Report</title><style>body{font-family:Arial,sans-serif;margin:28px;color:#111}h1{margin-bottom:4px}h2{margin-top:32px;border-bottom:2px solid #222;padding-bottom:6px}p{color:#555}table{border-collapse:collapse;width:100%;font-size:10px;margin:12px 0 24px}th,td{border:1px solid #bbb;padding:5px;text-align:left}th{background:#eee}@media print{body{margin:10mm}h2{break-before:auto}table{break-inside:auto}tr{break-inside:avoid}}</style></head><body><h1>${escapeHtml(title)} — Tournament Report</h1><p>Generated ${escapeHtml(new Date().toLocaleString())}. ${rows.length} speakers, ${rounds.length} rounds and ${(state.ballots||[]).length} ballot records.</p><h2>Speaker standings</h2>${table(['#','Speaker','Institution',...rounds.map(roundLabel),'Total','Average','Avg Rank','Std Dev','High','Low','Byes'],rows.map((r,i)=>[i+1,r.name,r.institution,...rounds.map(round=>r.roundResults[round.id]?.score?.toFixed(1)??((round.byes||[]).includes(r.id)?'BYE':'—')),r.total.toFixed(1),r.avg.toFixed(2),r.avgRank?.toFixed(2)??'—',r.stdDev?.toFixed(2)??'—',r.best?.toFixed(1)??'—',r.low?.toFixed(1)??'—',r.byes]))}<h2>Judge statistics</h2>${table(['Judge','Submissions','Ballots','Rounds','Mean','Std Dev','High','Low'],judgeRows.map(r=>[r.name,r.batches.size,r.ballots,r.rounds.size,r.mean.toFixed(2),r.stdDev?.toFixed(2)??'—',r.high?.toFixed(1)??'—',r.low?.toFixed(1)??'—']))}<h2>Institution standings</h2>${table(['#','Institution','Speakers','Speaker-rounds','Total','Mean average','Std Dev','High'],institutions.map((r,i)=>[i+1,r.institution,r.speakers,r.rounds,r.total.toFixed(1),r.avg.toFixed(2),r.stdDev?.toFixed(2)??'—',r.best?.toFixed(1)??'—']))}${rounds.map(round=>{const ballots=(state.ballots||[]).filter(b=>ballotRoundId(b)===round.id);return `<h2>${escapeHtml(roundLabel(round))} — ${escapeHtml(formatShortName(round))}</h2>${table(['Speaker','Institution','Score','Rank','Room','Judge','Side'],ballots.map(b=>{const p=state.participants.find(p=>p.id===(b.participantId||lookupParticipantId(b.speakerName)));return[p?.name||b.speakerName||'',p?.institution||'',Number(b.speakerScore).toFixed(1),b.rank||'—',b.roomName||'',b.judgeName||getJudgeName(b.judgeId)||'',b.position||b.teamSide||''];}))}`;}).join('')}</body></html>`;
}
function printTournamentReport() { const win=window.open('','_blank'); if(!win)return toast('Allow pop-ups to export the PDF'); win.document.write(reportHtml()); win.document.close(); win.focus(); setTimeout(()=>win.print(),350); }

function renderPublishingControls() {
  const toggle = $('#publishStandingsToggle');
  const status = $('#standingsPublishStatus');
  if (toggle) toggle.checked = state.settings?.publishStandings === true;
  if (status) {
    const published = state.settings?.publishStandings === true;
    status.textContent = published ? 'Published' : 'Locked';
    status.classList.toggle('success', published);
    status.classList.toggle('locked', !published);
  }
}

function renderLinks() {
  const root = $('#linksContent');
  if (!root) return;
  const speakerRows = (state.participants || []).map(p => ({
    type: 'speaker',
    name: p.name,
    institution: p.institution || 'Independent speaker',
    helper: 'Personal stats page',
    url: linkFor(`/speaker/${p.publicToken}`)
  }));
  const judgeRows = (state.judges || []).map(j => ({
    type: 'judge',
    name: j.name,
    institution: j.institution || 'Adjudicator',
    helper: 'Room ballot page',
    url: linkFor(`/ballot/${j.ballotToken}`)
  }));
  root.innerHTML = `
    <div class="two-col">
      <article class="card wide-card link-spotlight">
        <div>
          <p class="eyebrow">Public portal</p>
          <h3>Public draw</h3>
          <p class="muted">Share this read-only link after saving/publishing the draw.</p>
        </div>
        <div class="link-copy-row"><input readonly value="${escapeHtml(linkFor('/draw'))}" /><button data-copy-link="${escapeHtml(linkFor('/draw'))}">Copy</button></div>
      </article>
      <article class="card wide-card link-spotlight">
        <div>
          <p class="eyebrow">Controlled release</p>
          <h3>Public standings</h3>
          <p class="muted">${state.settings?.publishStandings === true ? 'Currently published.' : 'Currently locked. Publish it from the Stats tab when ready.'}</p>
        </div>
        <div class="link-copy-row"><input readonly value="${escapeHtml(linkFor('/standings'))}" /><button data-copy-link="${escapeHtml(linkFor('/standings'))}">Copy</button></div>
      </article>
    </div>
    <article class="card wide-card">
      <div class="section-head link-head">
        <div><p class="eyebrow">Individual portals</p><h3>Speaker stat links</h3><p class="muted">Cleaner cards for each competitor. Share only the relevant personal link with each speaker.</p></div>
        <button class="ghost" id="downloadSpeakerLinksBtn">Export speaker links CSV</button>
      </div>
      ${renderLinkCards(speakerRows, 'No speakers have been added yet.')}
    </article>
    <article class="card wide-card">
      <div class="section-head link-head">
        <div><p class="eyebrow">Adjudicator portals</p><h3>Judge room-ballot links</h3><p class="muted">Judges use these to submit an entire room in one form from their own devices.</p></div>
        <button class="ghost" id="downloadJudgeLinksBtn">Export judge links CSV</button>
      </div>
      ${renderLinkCards(judgeRows, 'No judges have been added yet.')}
    </article>
  `;
}

function renderLinkCards(rows, emptyMessage) {
  if (!rows.length) return `<p class="muted empty-card">${escapeHtml(emptyMessage)}</p>`;
  return `
    <div class="link-directory">
      ${rows.map(row => `
        <div class="link-person-card">
          <div class="link-avatar">${escapeHtml(initialsFromName(row.name))}</div>
          <div class="link-person-main">
            <strong>${escapeHtml(row.name)}</strong>
            <small>${escapeHtml(row.institution)}</small>
            <span class="link-chip">${escapeHtml(row.helper)}</span>
            <code class="short-url">${escapeHtml(compactUrl(row.url))}</code>
          </div>
          <div class="link-actions">
            <a class="button-like ghost small-link" href="${escapeHtml(row.url)}" target="_blank" rel="noopener">Open</a>
            <button class="small" data-copy-link="${escapeHtml(row.url)}">Copy</button>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}


function renderEmailCentre() {
  const speakerRoot = $('#speakerEmailList');
  const judgeRoot = $('#judgeEmailList');
  if (speakerRoot) speakerRoot.innerHTML = renderEmailRows(state.participants || [], 'speaker');
  if (judgeRoot) judgeRoot.innerHTML = renderEmailRows(state.judges || [], 'judge');

  const provider = adminConfig?.email;
  const title = $('#emailProviderTitle');
  const status = $('#emailProviderStatus');
  if (title) title.textContent = provider ? `${String(provider.provider || 'Email').toUpperCase()} provider` : 'Email provider';
  if (status) {
    if (!provider) status.textContent = 'Provider status unavailable.';
    else status.innerHTML = `${provider.configured ? '<strong class="status-success">Configured</strong>' : '<strong class="status-failed">Not configured</strong>'} • From: ${escapeHtml(provider.from || 'Not set')} ${provider.smtpHost ? `• Host: ${escapeHtml(provider.smtpHost)}` : ''}<br>${escapeHtml(provider.note || '')}`;
  }

  const history = $('#emailHistory');
  const rows = [...(state.emailHistory || [])].reverse().slice(0, 30);
  if (history) {
    history.innerHTML = rows.length ? rows.map(row => `
      <div class="email-history-row">
        <span class="delivery-dot ${row.status === 'sent' ? 'sent' : 'failed'}"></span>
        <div>
          <strong>${escapeHtml(row.name || row.email || 'Recipient')}</strong>
          <small>${escapeHtml(row.email || '')} • ${escapeHtml(row.role || '')} • ${escapeHtml(row.provider || '')}</small>
          ${row.error ? `<small class="status-failed">${escapeHtml(row.error)}</small>` : ''}
        </div>
        <time>${escapeHtml(new Date(row.at).toLocaleString())}</time>
      </div>
    `).join('') : '<p class="muted empty-card">No email attempts recorded yet.</p>';
  }
}

function renderEmailRows(items, role) {
  if (!items.length) return `<p class="muted empty-card">No ${role}s added yet.</p>`;
  return items.map(item => `<label class="email-person ${item.email ? '' : 'disabled'}">
    <input type="checkbox" data-email-role="${role}" value="${item.id}" ${item.email ? '' : 'disabled'} />
    <span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.email || 'No email address — edit profile first')}</small></span>
  </label>`).join('');
}

function openEditDialog(type, id) {
  const collection = type === 'participant' ? state.participants : state.judges;
  const item = collection.find(x => x.id === id);
  const dialog = $('#editPersonDialog');
  const form = $('#editPersonForm');
  if (!item || !dialog || !form) return;
  form.elements.type.value = type;
  form.elements.id.value = item.id;
  form.elements.name.value = item.name || '';
  form.elements.institution.value = item.institution || '';
  form.elements.email.value = item.email || '';
  form.elements.discord.value = item.discord || '';
  form.elements.discordUserId.value = item.discordUserId || '';
  form.elements.chairCapable.checked = item.chairCapable !== false;
  $('#editChairRow').hidden = type !== 'judge';
  $('#editPersonTitle').textContent = `Edit ${type === 'judge' ? 'judge' : 'speaker'}`;
  dialog.showModal();
}

function initialsFromName(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'JC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function compactUrl(url = '') {
  const clean = String(url);
  if (clean.length <= 54) return clean;
  return `${clean.slice(0, 28)}…${clean.slice(-18)}`;
}

function lookupParticipantId(name = '') {
  const normalized = String(name).trim().toLowerCase();
  return state.participants.find(p => p.name.trim().toLowerCase() === normalized)?.id || '';
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"' && inQuotes && next === '"') {
      cell += '"';
      i++;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map(h => h.trim().toLowerCase());
  return rows.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => obj[h] = row[i] || '');
    return obj;
  });
}

function firstField(obj, ...keys) {
  for (const key of keys) {
    const found = obj[key.toLowerCase()];
    if (found !== undefined && String(found).trim() !== '') return String(found).trim();
  }
  return '';
}

function importBallotObjects(objects) {
  let imported = 0;
  const latestRound = [...(state.rounds || [])].reverse()[0];
  state.ballots ||= [];

  for (const obj of objects) {
    const speakerName = firstField(obj, 'speaker', 'speaker name', 'debater', 'debater name', 'participant', 'participant name');
    const participantId = firstField(obj, 'participantId', 'participant id') || lookupParticipantId(speakerName);
    const roundText = firstField(obj, 'round', 'round name', 'round number');
    const round = state.rounds.find(r => String(r.roundNumber) === roundText || String(r.name || '').toLowerCase() === roundText.toLowerCase()) || latestRound;
    const roomText = firstField(obj, 'room', 'venue');
    const roomDiv = (round?.divisions || []).find(d => d.roomName.toLowerCase() === roomText.toLowerCase());
    const score = Number(firstField(obj, 'score', 'speaker score', 'speaker points', 'points'));
    if (!participantId || Number.isNaN(score)) continue;

    state.ballots.push({
      id: uid(),
      createdAt: new Date().toISOString(),
      source: 'csv-import',
      roundId: firstField(obj, 'roundId', 'round id') || round?.id || '',
      roundName: round?.name || roundText || '',
      roomId: firstField(obj, 'roomId', 'room id') || roomDiv?.roomId || '',
      roomName: roomDiv?.roomName || roomText || '',
      participantId,
      speakerName,
      speakerScore: score,
      rank: Number(firstField(obj, 'rank', 'speaker rank', 'placing')) || null,
      teamSide: firstField(obj, 'side', 'team side', 'bench'),
      judgeName: firstField(obj, 'judge', 'adjudicator', 'chair'),
      teamResult: firstField(obj, 'result', 'team result', 'win/loss'),
      notes: firstField(obj, 'notes', 'comments', 'feedback'),
      raw: obj
    });
    imported++;
  }
  addAudit('ballots-imported', { count: imported });
  return imported;
}

function drawToText(round = latestRoundLocal()) {
  if (!round) return 'No draw generated yet.';
  const lines = [];
  lines.push(`JADE CLASSICS DRAW — ${round.name || `Round ${round.roundNumber}`}`);
  lines.push(`Format: ${round.formatName}`);
  if (round.motion) lines.push(`Motion: ${round.motion}`);
  lines.push('');
  for (const div of round.divisions || []) {
    lines.push(`📍 ${div.roomName}${div.location ? ` (${div.location})` : ''}`);
    lines.push(`Chair: ${div.judges?.chairId ? getJudgeName(div.judges.chairId) : 'TBA'}`);
    if (div.judges?.panelIds?.length) lines.push(`Panel: ${div.judges.panelIds.map(getJudgeName).join(', ')}`);
    for (const team of div.teams || []) lines.push(`${team.label}: ${team.members.map(getPersonName).join(' / ')}`);
    lines.push('');
  }
  if (round.byes?.length) lines.push(`Byes: ${round.byes.map(getPersonName).join(', ')}`);
  if (round.warnings?.length) {
    lines.push('');
    lines.push(`Tab notes: ${round.warnings.join(' ')}`);
  }
  lines.push('');
  lines.push(`Public draw: ${linkFor('/draw')}`);
  return lines.join('\n');
}


function discordMentionForSpeaker(id) {
  const person = state.participants.find(p => p.id === id);
  return person?.discordUserId ? `<@${person.discordUserId}>` : getPersonName(id);
}

function discordMentionForJudge(id) {
  const judge = state.judges.find(j => j.id === id);
  return judge?.discordUserId ? `<@${judge.discordUserId}>` : getJudgeName(id);
}

function roundDiscordMentionLine(round) {
  const ids = new Set();
  for (const div of round?.divisions || []) {
    for (const team of div.teams || []) for (const id of team.members || []) {
      const uid = state.participants.find(p => p.id === id)?.discordUserId;
      if (uid) ids.add(uid);
    }
    const judgeIds = [div.judges?.chairId, ...(div.judges?.panelIds || [])].filter(Boolean);
    for (const id of judgeIds) {
      const uid = state.judges.find(j => j.id === id)?.discordUserId;
      if (uid) ids.add(uid);
    }
  }
  return [...ids].map(id => `<@${id}>`).join(' ');
}

function drawToDiscordEmbeds(round) {
  if (!round) return [];
  const fields = (round.divisions || []).slice(0, 24).map(div => {
    const teams = (div.teams || []).map(team => `**${team.label}:** ${team.members.map(discordMentionForSpeaker).join(' / ')}`).join('\n');
    const chair = div.judges?.chairId ? discordMentionForJudge(div.judges.chairId) : 'TBA';
    const panel = div.judges?.panelIds?.length ? `\nPanel: ${div.judges.panelIds.map(discordMentionForJudge).join(', ')}` : '';
    return { name: `${div.roomName}${div.location ? ` — ${div.location}` : ''}`.slice(0, 256), value: `Chair: ${chair}${panel}\n${teams}`.slice(0, 1024), inline: false };
  });
  if (round.byes?.length) fields.push({ name: 'Byes', value: round.byes.map(getPersonName).join(', ').slice(0, 1024), inline: false });
  return [{
    title: `${round.name || `Round ${round.roundNumber}`} — ${round.formatName}`.slice(0, 256),
    description: round.motion ? `**Motion:** ${round.motion}`.slice(0, 4096) : 'Draw released.',
    color: 14263361,
    fields
  }];
}

function renderDiscordPreview() {
  const preview = $('#discordPreview');
  if (preview) preview.textContent = drawToText(latestRoundLocal());
}

function downloadText(filename, content, type = 'text/plain') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function toCsv(rows) {
  return rows.map(row => row.map(value => {
    const text = String(value ?? '');
    if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
    return text;
  }).join(',')).join('\n');
}

async function loadDemoData() {
  const institutions = ['Campion College', 'St. George\'s College', 'Immaculate Conception', 'Wolmer\'s Boys', 'Wolmer\'s Girls', 'Manning\'s School', 'Manchester High', 'Ardenne High'];
  const names = ['Asha Brown', 'Noah Clarke', 'Janelle Forbes', 'Malik Grant', 'Tiana Hall', 'Ethan James', 'Maya Lewis', 'Daniel Morgan', 'Zoe Reid', 'Kai Robinson', 'Brianna Smith', 'Omar Thompson', 'Leah Williams', 'Nathan Wright', 'Amara Johnson', 'Joshua Campbell', 'Gabrielle Scott', 'Andre Nelson', 'Sasha Blake', 'Micah Francis', 'Kara Henry', 'Joel Bailey', 'Nia Gordon', 'Matthew Walker'];
  state.participants = names.map((name, i) => ({ id: uid(), publicToken: makeToken(), name, institution: institutions[i % institutions.length], email: '', discord: '', status: 'active' }));
  state.judges = ['Germaine Barrett', 'Camille Dixon', 'Ravonne Robinson', 'Shavar Campbell', 'Jastine Smith', 'Alwyn Sterling'].map((name, i) => ({ id: uid(), ballotToken: makeToken(), name, institution: i % 2 ? 'JADE' : 'UDPSS', chairCapable: i < 4, status: 'active' }));
  state.rooms = ['The Mace Room', 'The Dispatch Box', 'The Whip Bench', 'The Chamber'].map((name, i) => ({ id: uid(), name, location: i === 0 ? 'Main Hall' : `Room ${i + 1}`, status: 'active' }));
  addAudit('demo-loaded');
  await save(true);
  render();
  toast('Demo data loaded');
}

function addEntity(type, payload) {
  const collection = `${type}s`;
  state[collection] = state[collection] || [];
  const extras = type === 'participant' ? { publicToken: makeToken() } : type === 'judge' ? { ballotToken: makeToken() } : {};
  state[collection].push({ id: uid(), status: 'active', ...extras, ...payload });
  addAudit(`${type}-added`, { name: payload.name });
  render();
}

function toggleEntity(type, id) {
  const collection = `${type}s`;
  const item = state[collection]?.find(x => x.id === id);
  if (!item) return;
  item.status = item.status === 'inactive' ? 'active' : 'inactive';
  render();
}

function deleteEntity(type, id) {
  const collection = `${type}s`;
  state[collection] = (state[collection] || []).filter(x => x.id !== id);
  addAudit(`${type}-deleted`, { id });
  render();
}

function bindEvents() {
  $$('.tab').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));

  $('#saveBtn')?.addEventListener('click', () => save());
  $('#logoutBtn')?.addEventListener('click', async () => {
    try { await api.logout(); } catch (err) { toast(err.message); }
  });
  $('#saveLinksReminderBtn')?.addEventListener('click', () => $('#saveBtn')?.click());
  $('#resetBtn')?.addEventListener('click', async () => {
    if (!confirm('Reset the tournament data? This cannot be undone.')) return;
    const res = await api.reset();
    state = res.state;
    latestGeneratedRound = null;
    render();
    toast('Reset complete');
  });
  $('#loadDemoBtn')?.addEventListener('click', loadDemoData);

  $('#participantForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    addEntity('participant', { name: data.name.trim(), institution: data.institution.trim(), email: data.email.trim(), discord: data.discord.trim(), discordUserId: (data.discordUserId || '').trim() });
    e.currentTarget.reset();
    await save(true);
  });

  $('#judgeForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    addEntity('judge', { name: fd.get('name').trim(), institution: (fd.get('institution') || '').trim(), email: (fd.get('email') || '').trim(), discord: (fd.get('discord') || '').trim(), discordUserId: (fd.get('discordUserId') || '').trim(), chairCapable: Boolean(fd.get('chairCapable')) });
    e.currentTarget.reset();
    e.currentTarget.querySelector('[name="chairCapable"]').checked = true;
    await save(true);
  });

  $('#roomForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    addEntity('room', { name: data.name.trim(), location: data.location.trim() });
    e.currentTarget.reset();
    await save(true);
  });

  document.body.addEventListener('click', async e => {
    const target = e.target;
    const mappings = [
      ['toggleParticipant', 'participant'], ['deleteParticipant', 'participant'],
      ['toggleJudge', 'judge'], ['deleteJudge', 'judge'],
      ['toggleRoom', 'room'], ['deleteRoom', 'room']
    ];
    for (const [datasetKey, type] of mappings) {
      if (target.dataset[datasetKey]) datasetKey.startsWith('toggle') ? toggleEntity(type, target.dataset[datasetKey]) : deleteEntity(type, target.dataset[datasetKey]);
    }
    if (target.dataset.editParticipant) openEditDialog('participant', target.dataset.editParticipant);
    if (target.dataset.editJudge) openEditDialog('judge', target.dataset.editJudge);
    if (target.dataset.viewRound) {
      latestGeneratedRound = state.rounds.find(r => r.id === target.dataset.viewRound) || null;
      renderDrawOutput(); renderRoundHistory();
      document.getElementById('drawOutput')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (target.dataset.deleteRound) {
      const round = state.rounds.find(r => r.id === target.dataset.deleteRound);
      const related = (state.ballots || []).filter(b => b.roundId === target.dataset.deleteRound).length;
      if (!confirm(`Delete ${round?.name || 'this draw'}? ${related ? `This also deletes ${related} linked ballot record(s).` : 'This removes it from teammate history.'}`)) return;
      try {
        const result = await api.deleteRound(target.dataset.deleteRound);
        state = result.state;
        if (latestGeneratedRound?.id === target.dataset.deleteRound) latestGeneratedRound = null;
        render(); toast('Draw deleted');
      } catch (err) { toast(err.message); }
    }
    if (target.dataset.copyLink) {
      await navigator.clipboard.writeText(target.dataset.copyLink);
      toast('Link copied');
    }
    if (target.id === 'downloadSpeakerLinksBtn') {
      const rows = [['Speaker', 'Institution', 'Stats URL'], ...(state.participants || []).map(p => [p.name, p.institution || '', linkFor(`/speaker/${p.publicToken}`)])];
      downloadText('jade-classics-speaker-links.csv', toCsv(rows), 'text/csv');
    }
    if (target.id === 'downloadJudgeLinksBtn') {
      const rows = [['Judge', 'Institution', 'Ballot URL'], ...(state.judges || []).map(j => [j.name, j.institution || '', linkFor(`/ballot/${j.ballotToken}`)])];
      downloadText('jade-classics-judge-ballot-links.csv', toCsv(rows), 'text/csv');
    }
  });

  $('#bulkImportSpeakersBtn')?.addEventListener('click', async () => {
    const text = $('#bulkSpeakers').value.trim();
    if (!text) return;
    const rows = parseCsv(text.includes(',') ? text : text.split('\n').map(line => line.trim()).filter(Boolean).map(line => `${line},,,`).join('\n'));
    let count = 0;
    for (const row of rows) {
      const [name, institution = '', email = '', discord = '', discordUserId = ''] = row;
      if (!name || name.toLowerCase() === 'name') continue;
      state.participants.push({ id: uid(), publicToken: makeToken(), name, institution, email, discord, discordUserId, status: 'active' });
      count++;
    }
    $('#bulkSpeakers').value = '';
    addAudit('speakers-bulk-imported', { count });
    await save(true);
    render();
    toast(`${count} speaker(s) imported`);
  });

  $('#addFormatBtn')?.addEventListener('click', () => {
    const name = prompt('Custom format name?');
    if (!name) return;
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + Math.random().toString(16).slice(2, 6);
    state.formats[key] = { key, name, shortName: name.split(/\s+/).map(w => w[0]).join('').toUpperCase(), teamSize: 2, teamsPerDebate: 2, sideLabels: ['Government', 'Opposition'], speakerPositions: ['Speaker 1', 'Speaker 2'], notes: 'Custom format.' };
    render();
  });

  $('#formatCards')?.addEventListener('click', e => {
    const saveKey = e.target.dataset.saveFormat;
    const deleteKey = e.target.dataset.deleteFormat;
    if (saveKey) {
      const card = e.target.closest('[data-format-card]');
      const format = state.formats[saveKey];
      format.teamSize = Number(card.querySelector('[data-format-field="teamSize"]').value) || 1;
      format.teamsPerDebate = Number(card.querySelector('[data-format-field="teamsPerDebate"]').value) || 2;
      format.sideLabels = card.querySelector('[data-format-field="sideLabels"]').value.split(',').map(x => x.trim()).filter(Boolean);
      format.speakerPositions = card.querySelector('[data-format-field="speakerPositions"]').value.split(',').map(x => x.trim()).filter(Boolean);
      format.notes = card.querySelector('[data-format-field="notes"]').value.trim();
      render();
      toast('Format updated');
    }
    if (deleteKey) {
      if (Object.keys(state.formats).length <= 1) return toast('Keep at least one format');
      delete state.formats[deleteKey];
      render();
      toast('Format deleted');
    }
  });

  $('#drawForm input[name="roundNumber"]')?.addEventListener('input', e => e.currentTarget.dataset.touched = 'true');
  $('#drawForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    try {
      state.settings.judgePanelSize = Number(fd.get('panelSize')) || 0;
      state.settings.avoidInstitutionClashesWithinTeams = Boolean(fd.get('avoidInstitutions'));
      const round = generateRoundDraw({
        roundNumber: fd.get('roundNumber'),
        name: fd.get('name'),
        formatKey: fd.get('formatKey'),
        motion: fd.get('motion'),
        panelSize: fd.get('panelSize'),
        avoidInstitutions: Boolean(fd.get('avoidInstitutions'))
      });
      state.rounds.push(round);
      latestGeneratedRound = round;
      addAudit('round-generated', { roundId: round.id, roundNumber: round.roundNumber, format: round.formatName });
      e.currentTarget.querySelector('input[name="roundNumber"]').dataset.touched = '';
      await save(true);
      render();
      toast('Draw generated and saved');
    } catch (err) {
      toast(err.message);
    }
  });

  $('#copyDrawBtn')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(drawToText());
    toast('Draw copied');
  });

  $('#exportDrawBtn')?.addEventListener('click', () => {
    const round = latestRoundLocal();
    if (!round) return toast('Generate a draw first');
    downloadText(`jade-classics-draw-round-${round.roundNumber}.json`, JSON.stringify(round, null, 2), 'application/json');
  });

  $('#manualBallotForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    if (!data.roundId || !data.participantId) return toast('Select a round and speaker');
    const participant = state.participants.find(p => p.id === data.participantId);
    const round = state.rounds.find(r => r.id === data.roundId);
    state.ballots.push({ id: uid(), createdAt: new Date().toISOString(), source: 'manual', ...data, roundName: round?.name || '', speakerName: participant?.name || '', speakerScore: Number(data.speakerScore), rank: Number(data.rank) || null });
    addAudit('ballot-created', { source: 'manual' });
    e.currentTarget.reset();
    await save(true);
    render();
    toast('Ballot added');
  });

  $('#importBallotsBtn')?.addEventListener('click', async () => {
    const text = $('#ballotCsv').value.trim();
    if (!text) return;
    const count = importBallotObjects(rowsToObjects(parseCsv(text)));
    $('#ballotCsv').value = '';
    await save(true);
    render();
    toast(`${count} ballot(s) imported`);
  });

  $('#duplicateBallotsOnly')?.addEventListener('change', renderBallots);

  $('#ballotsTable')?.addEventListener('click', async e => {
    const deleteBallotId = e.target.dataset.deleteBallot;
    const deleteBatchId = e.target.dataset.deleteBallotBatch;
    if (!deleteBallotId && !deleteBatchId) return;

    if (deleteBatchId) {
      const related = (state.ballots || []).filter(ballot => ballot.ballotBatchId === deleteBatchId);
      const batch = (state.ballotBatches || []).find(item => item.id === deleteBatchId);
      const description = `${batch?.roundName || related[0]?.roundName || 'this round'}, ${batch?.roomName || related[0]?.roomName || 'this room'}`;
      if (!confirm(`Delete the entire room ballot submission for ${description}? This removes ${related.length} speaker result(s) and may change standings or bye status.`)) return;
      state.ballots = (state.ballots || []).filter(ballot => ballot.ballotBatchId !== deleteBatchId);
      state.ballotBatches = (state.ballotBatches || []).filter(item => item.id !== deleteBatchId);
      addAudit('ballot-batch-deleted', { ballotBatchId: deleteBatchId, removedBallots: related.length });
      await save(true);
      render();
      toast(`Room ballot submission deleted (${related.length} records)`);
      return;
    }

    const ballot = (state.ballots || []).find(item => item.id === deleteBallotId);
    if (!ballot) return toast('Ballot not found');
    const speaker = state.participants.find(item => item.id === ballot.participantId)?.name || ballot.speakerName || 'this speaker';
    const round = state.rounds.find(item => item.id === ballot.roundId)?.name || ballot.roundName || 'this round';
    if (!confirm(`Delete ${speaker}'s ballot for ${round}? This may change standings or restore a bye status.`)) return;
    state.ballots = (state.ballots || []).filter(item => item.id !== deleteBallotId);
    addAudit('ballot-deleted', { ballotId: deleteBallotId, participantId: ballot.participantId || '', roundId: ballot.roundId || '' });
    await save(true);
    render();
    toast('Ballot deleted');
  });

  $('#downloadBallotTemplateBtn')?.addEventListener('click', () => {
    const csv = toCsv([
      ['Round', 'Room', 'Speaker', 'Score', 'Rank', 'Judge', 'Side', 'Result', 'Notes'],
      ['1', 'The Mace Room', 'Asha Brown', '76.5', '2', 'Germaine Barrett', 'Opening Government', 'Win', 'Clear extension']
    ]);
    downloadText('jade-classics-ballot-template.csv', csv, 'text/csv');
  });

  $('#exportStatsBtn')?.addEventListener('click', () => {
    const rows = computeStats();
    const csv = toCsv([
      ['Rank', 'Speaker', 'Institution', 'Rounds', 'Average', 'Total', 'Best', 'Average Speaker Rank', 'Byes', 'Personal URL'],
      ...rows.map((r, i) => [i + 1, r.name, r.institution, r.rounds, r.avg.toFixed(2), r.total.toFixed(1), r.best === null ? '' : r.best.toFixed(1), r.avgRank === null ? '' : r.avgRank.toFixed(2), r.byes, linkFor(`/speaker/${r.publicToken}`)])
    ]);
    downloadText('jade-classics-speaker-stats.csv', csv, 'text/csv');
  });


  ['analyticsSearch', 'analyticsInstitutionFilter', 'analyticsFormatFilter', 'analyticsStatusFilter'].forEach(id => {
    $(`#${id}`)?.addEventListener(id === 'analyticsSearch' ? 'input' : 'change', renderStats);
  });
  ['analyticsRoundSelect', 'analyticsJudgeFilter', 'analyticsRoomFilter'].forEach(id => $(`#${id}`)?.addEventListener('change', renderRoundBreakdown));
  $('#progressionSpeakerSelect')?.addEventListener('change', renderSpeakerProgression);
  $$('.analytics-subtab').forEach(btn => btn.addEventListener('click', () => switchAnalyticsPanel(btn.dataset.analyticsTab)));
  $('#statsTable')?.addEventListener('click', e => {
    const key = e.target.closest('[data-analytics-sort]')?.dataset.analyticsSort;
    if (!key) return;
    analyticsSort = analyticsSort.key === key ? { key, direction: analyticsSort.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: ['name', 'institution'].includes(key) ? 'asc' : 'desc' };
    renderStats();
  });
  $('#exportAnalyticsCsvBtn')?.addEventListener('click', () => downloadText('jade-classics-results-analytics.csv', toCsv(analyticsRowsForExport().matrix), 'text/csv'));
  $('#exportAnalyticsExcelBtn')?.addEventListener('click', exportAnalyticsExcel);
  $('#exportAnalyticsPdfBtn')?.addEventListener('click', printTournamentReport);
  $('#tournamentReportBtn')?.addEventListener('click', printTournamentReport);
  $('#copyAnalyticsBtn')?.addEventListener('click', async () => {
    const text = analyticsRowsForExport().matrix.map(row => row.join('\t')).join('\n');
    await navigator.clipboard.writeText(text);
    toast('Analytics table copied');
  });

  $('#publishStandingsToggle')?.addEventListener('change', async e => {
    state.settings ||= {};
    state.settings.publishStandings = e.currentTarget.checked;
    addAudit('standings-visibility-changed', { published: state.settings.publishStandings });
    try {
      await save(true);
      renderPublishingControls();
      renderLinks();
      toast(state.settings.publishStandings ? 'Public standings published' : 'Public standings locked');
    } catch (err) {
      e.currentTarget.checked = !e.currentTarget.checked;
      state.settings.publishStandings = e.currentTarget.checked;
      toast(err.message);
    }
  });


  $('#closeEditDialog')?.addEventListener('click', () => $('#editPersonDialog')?.close());
  $('#editPersonForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const type = fd.get('type');
    const collection = type === 'judge' ? state.judges : state.participants;
    const item = collection.find(x => x.id === fd.get('id'));
    if (!item) return toast('Profile not found');
    item.name = String(fd.get('name') || '').trim();
    item.institution = String(fd.get('institution') || '').trim();
    item.email = String(fd.get('email') || '').trim();
    item.discord = String(fd.get('discord') || '').trim();
    item.discordUserId = String(fd.get('discordUserId') || '').trim().replace(/\D/g, '');
    if (type === 'judge') item.chairCapable = Boolean(fd.get('chairCapable'));
    addAudit(`${type}-edited`, { id: item.id, name: item.name });
    await save(true); $('#editPersonDialog')?.close(); render(); toast('Profile updated');
  });

  const toggleEmailSelection = role => {
    const boxes = $$(`[data-email-role="${role}"]:not(:disabled)`);
    const shouldCheck = boxes.some(box => !box.checked);
    boxes.forEach(box => box.checked = shouldCheck);
  };
  $('#selectAllSpeakersEmail')?.addEventListener('click', () => toggleEmailSelection('speaker'));
  $('#selectAllJudgesEmail')?.addEventListener('click', () => toggleEmailSelection('judge'));
  async function sendSelectedPrivateLinks(role) {
    const ids = $$(`[data-email-role="${role}"]:checked`).map(box => box.value);
    if (!ids.length) return toast('Select at least one person with an email address');
    if (!confirm(`Send ${ids.length} private ${role} link email(s)?`)) return;
    try {
      const result = await api.sendEmails({ role, ids });
      state = await api.getState();
      renderEmailCentre();
      toast(`Sent ${result.sent}; failed ${result.failed}`);
    } catch (err) { toast(err.message); }
  }
  $('#sendSpeakerEmailsBtn')?.addEventListener('click', () => sendSelectedPrivateLinks('speaker'));
  $('#sendJudgeEmailsBtn')?.addEventListener('click', () => sendSelectedPrivateLinks('judge'));
  $('#testEmailForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const to = String(new FormData(e.currentTarget).get('to') || '').trim();
    try {
      const result = await api.testEmail(to);
      toast(`Test email sent via ${result.provider}`);
    } catch (err) { toast(err.message); }
  });

  $('#discordWebhook')?.addEventListener('input', e => {
    state.settings.discordWebhookUrl = e.currentTarget.value.trim();
  });

  $('#sendDiscordBtn')?.addEventListener('click', async () => {
    const round = latestRoundLocal();
    if (!round) return toast('Generate a draw first');
    try {
      await api.sendDiscord({
        webhookUrl: state.settings.discordWebhookUrl,
        content: `@everyone The ${round.name || `Round ${round.roundNumber}`} draw is live.\n${roundDiscordMentionLine(round)}\n${linkFor('/draw')}`.trim(),
        embeds: drawToDiscordEmbeds(round)
      });
      toast('Sent to Discord');
    } catch (err) {
      toast(err.message);
    }
  });
}

function publicShell(title, subtitle = '') {
  document.body.innerHTML = `
    <div class="app-shell public-shell">
      <header class="hero compact-hero">
        <nav class="topbar">
          <div class="brand"><div class="brand-mark">JC</div><div><p class="eyebrow">JADE Classics</p><h1>${escapeHtml(title)}</h1></div></div>
          <div class="top-actions"><a class="button-like ghost" href="/draw">Public draw</a><a class="button-like ghost" href="/standings">Standings</a></div>
        </nav>
        ${subtitle ? `<section class="hero-grid one-col"><p class="hero-copy">${escapeHtml(subtitle)}</p></section>` : ''}
      </header>
      <main class="public-main" id="publicRoot"><article class="card"><p class="muted">Loading...</p></article></main>
      <div id="toast" role="status" aria-live="polite"></div>
    </div>`;
}

async function initPublicDraw() {
  publicShell('Public Draw', 'A read-only draw board for competitors, judges, and observers.');
  try {
    const res = await fetch('/api/public/draw/latest');
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load public draw');
    const root = $('#publicRoot');
    const round = json.round;
    if (!round) {
      root.innerHTML = `<article class="card"><h2>No draw published yet</h2><p class="muted">Once tab generates and saves a round, it will appear here.</p></article>`;
      return;
    }
    root.innerHTML = renderPublicRound(round);
  } catch (err) {
    $('#publicRoot').innerHTML = `<article class="card"><h2>Could not load draw</h2><p class="muted">${escapeHtml(err.message)}</p></article>`;
  }
}

async function initPublicStandings() {
  publicShell('Public Standings', 'Standings are visible only when the tab team deliberately publishes them.');
  try {
    const res = await fetch('/api/public/standings');
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load standings');
    $('#publicRoot').innerHTML = renderPublicStandings(json.standings || [], json.generatedAt);
  } catch (err) {
    $('#publicRoot').innerHTML = `
      <article class="card wide-card locked-standings">
        <div class="lock-icon">🔒</div>
        <div><p class="eyebrow">Not yet released</p><h2>Standings are locked</h2><p class="muted">${escapeHtml(err.message)}</p></div>
      </article>`;
  }
}

function renderPublicStandings(rows, generatedAt) {
  if (!rows.length) {
    return '<article class="card"><h2>No standings yet</h2><p class="muted">No scored ballots have been recorded.</p></article>';
  }
  return `
    <article class="card wide-card">
      <div class="section-head">
        <div><p class="eyebrow">Official release</p><h2>Speaker standings</h2></div>
        <span class="pill">Updated ${escapeHtml(new Date(generatedAt).toLocaleString())}</span>
      </div>
      <p class="muted">Ranked by average speaker score, then lower average speaker rank (1st before 2nd), followed by total points. The tab team controls when this page is public.</p>
    </article>
    <article class="card wide-card">
      <div class="table-wrap">
        <table class="public-standings-table">
          <thead><tr><th>#</th><th>Speaker</th><th>Institution</th><th>Rounds</th><th>Average</th><th>Total</th><th>Best</th><th>Avg rank</th><th>Byes</th></tr></thead>
          <tbody>${rows.map(row => `<tr>
            <td><strong>${row.rank}</strong></td>
            <td><strong>${escapeHtml(row.name)}</strong></td>
            <td>${escapeHtml(row.institution || 'Independent')}</td>
            <td>${row.rounds}</td>
            <td>${row.rounds ? Number(row.average).toFixed(2) : '-'}</td>
            <td>${Number(row.total).toFixed(1)}</td>
            <td>${row.best === null ? '-' : Number(row.best).toFixed(1)}</td>
            <td>${row.averageRank === null ? '-' : Number(row.averageRank).toFixed(2)}</td>
            <td>${row.byes || 0}</td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
    </article>`;
}

function renderPublicRound(round) {
  return `
    <article class="card wide-card draw-card">
      <div class="section-head">
        <div><p class="eyebrow">${escapeHtml(round.formatName)}</p><h2>${escapeHtml(round.name || `Round ${round.roundNumber}`)}</h2></div>
        <div class="draw-meta"><span class="pill">${round.divisions.length} room(s)</span><span class="pill">${round.byes.length} bye(s)</span></div>
      </div>
      ${round.motion ? `<p class="muted"><strong>Motion:</strong> ${escapeHtml(round.motion)}</p>` : ''}
    </article>
    ${round.divisions.map(div => `
      <article class="card draw-card">
        <div class="section-head">
          <div><p class="eyebrow">Room</p><h3>${escapeHtml(div.roomName)}${div.location ? ` — ${escapeHtml(div.location)}` : ''}</h3></div>
          <span class="pill">Chair: ${escapeHtml(div.judges.chair?.name || 'TBA')}</span>
        </div>
        ${div.judges.panel.length ? `<p class="judges-line"><strong>Panel:</strong> ${div.judges.panel.map(j => escapeHtml(j.name)).join(', ')}</p>` : ''}
        <div class="team-grid">${div.teams.map(team => `
          <div class="team-box"><h4>${escapeHtml(team.label)}</h4><ul>${team.members.map(m => `<li>${escapeHtml(m.name)}${m.institution ? `<small> — ${escapeHtml(m.institution)}</small>` : ''}</li>`).join('')}</ul></div>
        `).join('')}</div>
      </article>
    `).join('')}
    ${round.byes.length ? `<article class="card wide-card"><h3>Byes</h3><p class="muted">${round.byes.map(p => escapeHtml(p.name)).join(', ')}</p></article>` : ''}
  `;
}

async function initSpeakerPage(token) {
  publicShell('Speaker Stats', 'A private stats page for one competitor.');
  try {
    const res = await fetch(`/api/speaker/${encodeURIComponent(token)}`);
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load speaker stats');
    $('#publicRoot').innerHTML = renderSpeakerStatsPage(json);
  } catch (err) {
    $('#publicRoot').innerHTML = `<article class="card"><h2>Stats page not found</h2><p class="muted">${escapeHtml(err.message)}</p></article>`;
  }
}

function renderSpeakerStatsPage(data) {
  const s = data.summary;
  const rounds = data.rounds || [];
  const ballots = data.ballots || [];
  const avg = s.average ? s.average.toFixed(2) : '-';
  const best = s.best === null ? '-' : s.best.toFixed(1);
  const avgRank = s.averageRank ? s.averageRank.toFixed(2) : '-';
  return `
    <article class="card wide-card speaker-hero-card">
      <div class="speaker-hero-top">
        <div class="speaker-avatar-large">${escapeHtml(initialsFromName(data.speaker.name))}</div>
        <div>
          <p class="eyebrow">${escapeHtml(data.speaker.institution || 'Independent Speaker')}</p>
          <h2>${escapeHtml(data.speaker.name)}</h2>
          <p class="muted">Personal performance dashboard for JADE Classics. Scores appear here once ballots are submitted and saved.</p>
        </div>
      </div>
      <div class="speaker-stat-grid">
        <div class="stat"><span>${s.roundsDebated}</span><small>Rounds participated</small></div>
        <div class="stat"><span>${s.ballots}</span><small>Ballots received</small></div>
        <div class="stat"><span>${avg}</span><small>Average score</small></div>
        <div class="stat"><span>${best}</span><small>Best score</small></div>
        <div class="stat"><span>${avgRank}</span><small>Average rank</small></div>
        <div class="stat"><span>${s.byes || 0}</span><small>Byes</small></div>
      </div>
    </article>

    <article class="card wide-card">
      <div class="section-head link-head">
        <div><p class="eyebrow">Participation history</p><h3>Rounds</h3></div>
        <span class="pill">${rounds.length} round(s)</span>
      </div>
      ${rounds.length ? `<div class="round-card-grid">${rounds.map(r => `
        <div class="history-card">
          <div class="history-card-head">
            <strong>${escapeHtml(r.roundName)}</strong>
            <span class="pill">${escapeHtml(r.formatName || 'Format')}</span>
          </div>
          <p><strong>Room:</strong> ${escapeHtml(r.roomName || 'TBA')}</p>
          <p><strong>Side/bench:</strong> ${escapeHtml(r.side || 'TBA')}</p>
          <p><strong>Teammates:</strong> ${escapeHtml(r.teammates.join(', ') || 'Solo')}</p>
          ${r.motion ? `<p><strong>Motion:</strong> ${escapeHtml(r.motion)}</p>` : ''}
        </div>
      `).join('')}</div>` : `<p class="muted empty-card">No round participation has been recorded for this speaker yet.</p>`}
    </article>

    <article class="card wide-card">
      <div class="section-head link-head">
        <div><p class="eyebrow">Results history</p><h3>Ballots</h3></div>
        <span class="pill">${ballots.length} ballot(s)</span>
      </div>
      ${ballots.length ? `<div class="ballot-card-grid">${ballots.map(b => `
        <div class="history-card ballot-history-card">
          <div class="history-card-head">
            <strong>${escapeHtml(b.roundName || 'Round')}</strong>
            <span class="score-pill">${Number(b.score || 0).toFixed(1)}</span>
          </div>
          <div class="mini-facts">
            <span><strong>Room</strong>${escapeHtml(b.roomName || '-')}</span>
            <span><strong>Rank</strong>${b.rank || '-'}</span>
            <span><strong>Side</strong>${escapeHtml(b.side || '-')}</span>
            <span><strong>Result</strong>${escapeHtml(b.result || '-')}</span>
          </div>
          ${b.judgeName ? `<p><strong>Judge:</strong> ${escapeHtml(b.judgeName)}</p>` : ''}
          ${b.notes ? `<p class="feedback-note"><strong>Feedback:</strong> ${escapeHtml(b.notes)}</p>` : ''}
        </div>
      `).join('')}</div>` : `<p class="muted empty-card">No ballots have been submitted for this speaker yet.</p>`}
    </article>
  `;
}

async function initBallotPage(token) {
  publicShell('Judge Ballot', 'Submit an entire room in one ballot. The link only shows rooms assigned to this judge.');
  try {
    const res = await fetch(`/api/ballot/${encodeURIComponent(token)}`);
    const json = await res.json();
    if (!res.ok || !json.ok) throw new Error(json.error || 'Could not load ballot page');
    publicBallotData = json;
    $('#publicRoot').innerHTML = renderBallotLanding(json);
    bindPublicBallotEvents(token);
  } catch (err) {
    $('#publicRoot').innerHTML = `<article class="card"><h2>Ballot page not found</h2><p class="muted">${escapeHtml(err.message)}</p></article>`;
  }
}

function renderBallotLanding(data) {
  if (!data.assignments.length) {
    return `<article class="card"><h2>Hello, ${escapeHtml(data.judge.name)}</h2><p class="muted">No rooms are assigned to this judge yet. Once tab saves a draw with this judge allocated, the room ballot will appear here.</p></article>`;
  }
  return `
    <article class="card wide-card">
      <p class="eyebrow">Adjudicator</p>
      <h2>${escapeHtml(data.judge.name)}</h2>
      <label>Select assigned room
        <select id="assignmentSelect">${data.assignments.map((a, i) => `<option value="${i}">${escapeHtml(a.roundName)} — ${escapeHtml(a.roomName)} (${escapeHtml(a.judgeRole)})${a.existingBatchCount ? ` — ${a.existingBatchCount} previous submission(s)` : ''}</option>`).join('')}</select>
      </label>
    </article>
    <div id="roomBallotHost"></div>
  `;
}

function bindPublicBallotEvents(token) {
  const select = $('#assignmentSelect');
  if (!select) return;
  const renderSelected = () => {
    const assignment = publicBallotData.assignments[Number(select.value) || 0];
    $('#roomBallotHost').innerHTML = renderRoomBallotForm(assignment);
  };
  select.addEventListener('change', renderSelected);
  renderSelected();

  document.body.addEventListener('submit', async e => {
    if (e.target?.id !== 'roomBallotForm') return;
    e.preventDefault();
    const assignment = publicBallotData.assignments[Number($('#assignmentSelect').value) || 0];
    const rows = $$('[data-speaker-entry]', e.target);
    const entries = rows.map(row => ({
      participantId: row.dataset.participantId,
      speakerScore: row.querySelector('[name="speakerScore"]').value,
      rank: row.querySelector('[name="rank"]').value,
      notes: row.querySelector('[name="notes"]').value
    }));
    const teamResults = {};
    $$('[data-team-result]', e.target).forEach(input => teamResults[input.dataset.teamResult] = input.value.trim());
    try {
      const res = await fetch(`/api/ballot/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roundId: assignment.roundId, divisionId: assignment.divisionId, entries, teamResults, overallNotes: $('#overallNotes')?.value || '' })
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Ballot submission failed');
      $('#roomBallotHost').innerHTML = `<article class="card wide-card"><h2>Room ballot submitted</h2><p class="muted">${json.count} speaker result(s) submitted. This is the digital equivalent of putting the ballot safely in tab’s hands — minus the sprint down the hallway.</p><button id="reloadBallotPage">Reload page</button></article>`;
      $('#reloadBallotPage')?.addEventListener('click', () => location.reload());
      toast('Ballot submitted');
    } catch (err) {
      toast(err.message);
    }
  }, { once: false });
}

function renderRoomBallotForm(a) {
  return `
    <article class="card wide-card">
      <div class="section-head">
        <div>
          <p class="eyebrow">${escapeHtml(a.formatName)} • ${escapeHtml(a.judgeRole)}</p>
          <h2>${escapeHtml(a.roundName)} — ${escapeHtml(a.roomName)}</h2>
        </div>
        <span class="pill">Whole-room submission</span>
      </div>
      ${a.motion ? `<p class="muted"><strong>Motion:</strong> ${escapeHtml(a.motion)}</p>` : ''}
      <p class="muted">Enter scores/ranks for every speaker, optionally record team results, then submit once.</p>
    </article>
    <form id="roomBallotForm" class="stacked-form room-ballot-form">
      ${a.teams.map(team => `
        <article class="card wide-card">
          <div class="section-head"><h3>${escapeHtml(team.label)}</h3><label class="compact-label">Team result<input data-team-result="${team.id}" placeholder="Win / Loss / 1st / 2nd / 3rd / 4th" /></label></div>
          <div class="ballot-speaker-grid">
            ${team.members.map(member => `
              <div class="team-box speaker-ballot-row" data-speaker-entry data-participant-id="${member.id}">
                <h4>${escapeHtml(member.name)}</h4>
                <p class="muted">${escapeHtml([member.position, member.institution].filter(Boolean).join(' • '))}</p>
                <label>Score<input name="speakerScore" type="number" min="0" step="0.1" required /></label>
                <label>Rank<input name="rank" type="number" min="1" step="1" /></label>
                <label>Notes<textarea name="notes" rows="2" placeholder="Optional feedback"></textarea></label>
              </div>
            `).join('')}
          </div>
        </article>
      `).join('')}
      <article class="card wide-card"><label>Overall notes<textarea id="overallNotes" rows="3" placeholder="Optional room notes for tab"></textarea></label><button type="submit">Submit entire room ballot</button></article>
    </form>
  `;
}

async function initAdmin() {
  try {
    [state, adminConfig] = await Promise.all([api.getState(), api.getAdminConfig()]);
    state.participants ||= [];
    state.judges ||= [];
    state.rooms ||= [];
    state.rounds ||= [];
    state.ballots ||= [];
    state.ballotBatches ||= [];
    state.emailHistory ||= [];
    state.settings ||= {};
    state.formats ||= {};
    ensureClientTokens();
    bindEvents();
    render();
  } catch (err) {
    document.body.innerHTML = `<main class="app-shell"><article class="card"><h1>Could not start JADE Classics Tab</h1><p class="muted">${escapeHtml(err.message)}</p></article></main>`;
  }
}

const pathNow = location.pathname;
if (pathNow === '/draw') {
  initPublicDraw();
} else if (pathNow === '/standings') {
  initPublicStandings();
} else if (pathNow.startsWith('/speaker/')) {
  initSpeakerPage(decodeURIComponent(pathNow.split('/').pop()));
} else if (pathNow.startsWith('/ballot/')) {
  initBallotPage(decodeURIComponent(pathNow.split('/').pop()));
} else {
  initAdmin();
}
