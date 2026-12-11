// Chor-Police (Raja-Mantri-Chor-Sipahi) game engine. Mounted under /api/c/* by server.js.
const crypto = require('crypto'), auth = require('./auth');
// EDIT HERE: roles and their points. 'ORDER' = which roles are used: the first N for N players (5 to 8).
const ROLES = {
  babu: { bn: 'বাবু', en: 'Babu', pts: 100, ic: '🎩' }, daroga: { bn: 'দারোগা', en: 'Daroga', pts: 90, ic: '🎖️' },
  police: { bn: 'পুলিশ', en: 'Police', pts: 80, ic: '👮' }, munshi: { bn: 'মুনশি', en: 'Munshi', pts: 70, ic: '📜' },
  dakat: { bn: 'ডাকাত', en: 'Dakat', pts: 60, ic: '🏴‍☠️' }, dhopa: { bn: 'ধোপা', en: 'Dhopa', pts: 50, ic: '🧺' },
  muchi: { bn: 'মুচি', en: 'Muchi', pts: 40, ic: '👞' }, chor: { bn: 'চোর', en: 'Chor', pts: 0, ic: '🦹' }
};
const ORDER = ['babu', 'daroga', 'police', 'dakat', 'chor', 'dhopa', 'muchi', 'munshi'];
const DECL = ['babu', 'daroga', 'police'], POLICE_WIN = 80, CHOR_WIN = 80;
const PICK_SECS = 60, DECLARE_SECS = 30, HUNT_SECS = 120;
const rooms = {}, rnd = n => crypto.randomInt(n);
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1);[a[i], a[j]] = [a[j], a[i]]; } return a; };
const newCode = () => { let c; do c = Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[rnd(23)]).join(''); while (rooms[c]); return c; };
const timer = (r, s, fn) => { clearTimeout(r.timer); r.deadline = Date.now() + s * 1000; r.timer = setTimeout(fn, s * 1000); };
const cands = r => r.players.filter(x => x.id !== r.policeId && !r.declared[x.id]).map(x => x.id);

function view(r, pid) {
  const me = r.players.find(x => x.id === pid);
  const v = { now: Date.now(), code: r.code, me: pid, host: r.host, phase: r.phase, round: r.round, rounds: r.rounds, max: r.max, skin: r.skin, deadline: r.deadline, scores: r.scores, roles: ROLES, order: ORDER, players: r.players.map(x => ({ id: x.id, name: x.name })) };
  if (r.phase === 'lobby') return v;
  v.slips = r.slips.map(x => x.by); v.my = me.role; v.mySlip = me.slip; v.declared = r.declared; v.set = r.set;
  if (r.phase === 'hunt' && pid === r.policeId) v.cands = cands(r);
  if (r.phase === 'result' || r.phase === 'over') v.last = r.last;
  return v;
}
const push = r => r.players.forEach(p => p.res && p.res.write(`data: ${JSON.stringify(view(r, p.id))}\n\n`));

function startRound(r) {
  r.round++; r.phase = 'pick'; r.slips = shuffle(r.set).map(role => ({ role, by: null }));
  r.declared = {}; r.last = null; r.policeId = r.chorId = null; r.players.forEach(p => { p.slip = null; p.role = null; });
  timer(r, PICK_SECS, () => r.players.filter(p => p.slip == null).forEach(p => { // time up: unclaimed papers are dealt out
    const free = r.slips.map((x, i) => i).filter(i => !r.slips[i].by); claim(r, p, free[rnd(free.length)]);
  })); push(r);
}
function claim(r, p, i) {
  if (r.phase !== 'pick' || p.slip != null || !r.slips[i] || r.slips[i].by) return push(r);
  r.slips[i].by = p.id; p.slip = i; p.role = r.slips[i].role;
  if (r.slips.every(x => x.by)) return toDeclare(r);
  push(r);
}
function toDeclare(r) {
  r.phase = 'declare'; const by = k => r.players.find(x => x.role === k);
  r.policeId = by('police').id; r.chorId = by('chor').id;
  timer(r, DECLARE_SECS, () => { r.players.filter(x => DECL.includes(x.role)).forEach(x => r.declared[x.id] = x.role); toHunt(r); }); push(r);
}
function declare(r, p) {
  if (r.phase === 'declare' && DECL.includes(p.role) && !r.declared[p.id]) { r.declared[p.id] = p.role; if (Object.keys(r.declared).length >= DECL.length) return toHunt(r); }
  push(r);
}
function toHunt(r) { r.phase = 'hunt'; timer(r, HUNT_SECS, () => resolve(r, null)); push(r); } // no answer in time = wrong
function resolve(r, target) {
  clearTimeout(r.timer); r.deadline = null;
  const correct = target === r.chorId, gains = {}, roles = {};
  r.players.forEach(p => {
    let g = ROLES[p.role].pts; roles[p.id] = p.role;
    if (p.id === r.policeId) g = correct ? POLICE_WIN : 0; else if (p.id === r.chorId) g = correct ? 0 : CHOR_WIN;
    gains[p.id] = g; r.scores[p.id] = (r.scores[p.id] || 0) + g;
  });
  r.last = { roles, gains, vote: target, chor: r.chorId, police: r.policeId, correct }; r.phase = 'result'; push(r);
}
function act(r, p, b) {
  const host = p.id === r.host;
  switch (b.type) {
    case 'cfg':
      if (host && r.phase === 'lobby') {
        if (Number.isInteger(b.rounds)) r.rounds = Math.min(20, Math.max(1, b.rounds));
        if (Number.isInteger(b.max)) r.max = Math.min(8, Math.max(5, r.players.length, b.max));
        if (['court', 'monsoon', 'station'].includes(b.skin)) r.skin = b.skin;
      } break;
    case 'start':
      if (host && r.phase === 'lobby' && r.players.length >= 5 && r.players.length <= r.max) {
        r.set = ORDER.slice(0, r.players.length); r.scores = {}; r.players.forEach(x => r.scores[x.id] = 0); r.round = 0; return startRound(r);
      } break;
    case 'pick': return claim(r, p, b.i);
    case 'declare': return declare(r, p);
    case 'arrest': if (r.phase === 'hunt' && p.id === r.policeId && cands(r).includes(b.target)) return resolve(r, b.target); break;
    case 'next': if (host && r.phase === 'result') { if (r.round >= r.rounds) { r.phase = 'over'; break; } return startRound(r); } break;
    case 'again': if (host && r.phase === 'over') r.phase = 'lobby'; break;
  }
  push(r);
}

function handle(q, s, u, user) {
  if (u.pathname === '/api/c/events') {
    const r = rooms[u.searchParams.get('code')], p = r && r.players.find(x => x.id === u.searchParams.get('pid'));
    if (!p || p.uid !== user.id) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    p.res = s; s.write(`data: ${JSON.stringify(view(r, p.id))}\n\n`); q.on('close', () => { if (p.res === s) p.res = null; }); return;
  }
  if (q.method === 'POST' && (u.pathname === '/api/c/join' || u.pathname === '/api/c/act')) {
    return auth.readBody(q, b => {
      if (u.pathname === '/api/c/act') {
        const r = rooms[b.code], p = r && r.players.find(x => x.id === b.pid);
        if (p && p.uid === user.id) act(r, p, b); return auth.json(s, 200, { ok: 1 });
      }
      const code = String(b.code || '').toUpperCase(); let r;
      if (code) {
        r = rooms[code]; if (!r) return auth.json(s, 200, { error: 'No room with that code' });
        const ex = r.players.find(x => x.uid === user.id); if (ex) return auth.json(s, 200, { code: r.code, pid: ex.id }); // rejoin your seat
        if (r.phase !== 'lobby') return auth.json(s, 200, { error: 'That game has already started' });
        if (r.players.length >= r.max) return auth.json(s, 200, { error: 'Room is full' });
      } else {
        const c = newCode(); r = rooms[c] = { code: c, host: null, players: [], phase: 'lobby', rounds: 5, max: 6, skin: 'court', round: 0, scores: {}, slips: [], declared: {}, deadline: null };
      }
      const p = { id: crypto.randomBytes(6).toString('hex'), uid: user.id, name: user.username, res: null, slip: null, role: null };
      r.players.push(p); if (!r.host) r.host = p.id; push(r); auth.json(s, 200, { code: r.code, pid: p.id });
    });
  }
  auth.json(s, 404, { error: 'not found' });
}
module.exports = { handle };
