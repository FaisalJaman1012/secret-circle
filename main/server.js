// Run: node server.js   (no npm install needed, Node 16+)
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const auth = require('./auth'), chor = require('./chor');
const SETS = require('./words');
const set = r => SETS[r.adult ? 'adult' : 'normal'];
{ const seen = {}; // no word may repeat anywhere in the database
  for (const mode in SETS) for (const c in SETS[mode]) SETS[mode][c].forEach(pr => pr.forEach(w => { const k = w.toLowerCase(); if (seen[k]) console.warn('DUPLICATE WORD:', w, '(' + seen[k] + ' and ' + c + ')'); seen[k] = c; })); }
const PORT = process.env.PORT || 3000, rooms = {};
const rnd = n => Math.floor(Math.random() * n), pick = a => a[rnd(a.length)];
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const uid = () => Math.random().toString(36).slice(2, 10);
const newCode = () => { let c; do c = Array.from({ length: 4 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ'[rnd(23)]).join(''); while (rooms[c]); return c; };
const alive = r => r.players.filter(p => p.alive);
const ipRank = ip => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
const lanIps = () => Object.values(os.networkInterfaces()).flat().filter(i => (i.family === 'IPv4' || i.family === 4) && !i.internal).map(i => i.address).sort((a, b) => ipRank(a) - ipRank(b));
const CLUE_SECS = 60, VOTE_SECS = 90;

function view(r, pid) {
  const me = r.players.find(x => x.id === pid);
  const v = {
    now: Date.now(), code: r.code, me: pid, host: r.host, cats: Object.keys(set(r)), cat: r.cat, adult: r.adult,
    phase: r.phase, round: r.round, deadline: r.deadline, turn: r.order[r.turn], order: r.order,
    clues: r.clues, last: r.last, myVote: r.votes[pid], ties: r.ties || 0, cands: r.runoff, canVote: voters(r).some(x => x.id === pid), skin: r.skin, mrwhite: r.mrwhite, scores: r.scores, games: r.games, susp: r.susp, ping: r.ping, gain: r.phase === 'over' ? r.gain : null,
    players: r.players.map(x => ({ id: x.id, name: x.name, alive: x.alive, voted: r.phase === 'vote' ? x.id in r.votes : undefined }))
  };
  if (r.phase !== 'lobby') { v.word = pid === r.spyId ? (r.mrwhite ? null : r.words.spy) : r.words.civ; v.alive = me.alive; }
  if (r.phase === 'over') { v.spyId = r.spyId; v.words = { civ: r.words.civ, spy: r.mrwhite ? null : r.words.spy }; v.winner = r.winner; }
  return v;
}
const push = r => r.players.forEach(p => p.res && p.res.write(`data: ${JSON.stringify(view(r, p.id))}\n\n`));
function timer(r, s, fn) { clearTimeout(r.timer); r.deadline = Date.now() + s * 1000; r.timer = setTimeout(fn, s * 1000); }

function startRound(r) {
  r.round++; r.phase = 'clue'; r.order = shuffle(alive(r).map(p => p.id));
  r.turn = 0; r.clues = []; r.votes = {}; r.last = null; r.runoff = null; r.pending = null; r.susp = {};
  timer(r, CLUE_SECS, () => nextTurn(r, '')); push(r);
}
function nextTurn(r, text) {
  clearTimeout(r.timer);
  r.clues.push({ id: r.order[r.turn], text: text || '(no clue)', run: !!r.runoff }); r.turn++;
  if (r.turn >= r.order.length) { r.phase = 'vote'; r.votes = {}; timer(r, VOTE_SECS, () => tally(r)); }
  else timer(r, CLUE_SECS, () => nextTurn(r, ''));
  push(r);
}
// Who may vote: everyone alive, or in a tie-break only players NOT on trial (if nobody else is left, all of them).
function voters(r) { const A = alive(r); if (!r.runoff) return A; const v = A.filter(p => !r.runoff.includes(p.id)); return v.length ? v : A; }
function startRunoff(r) { // tie-break: only the tied players give new clues, then everyone votes again
  r.runoff = r.pending; r.pending = null; r.phase = 'clue'; r.order = shuffle(r.runoff);
  r.turn = 0; r.votes = {}; r.last = null; timer(r, CLUE_SECS, () => nextTurn(r, '')); push(r);
}
function tally(r) {
  clearTimeout(r.timer); r.deadline = null;
  const A = alive(r), cnt = {}, votes = { ...r.votes };
  Object.values(r.votes).forEach(t => cnt[t] = (cnt[t] || 0) + 1);
  const cands = r.runoff || A.map(p => p.id);
  const mx = Math.max(0, ...cands.map(id => cnt[id] || 0)), top = cands.filter(id => (cnt[id] || 0) === mx);
  let out;
  if (!r.runoff && (cnt[r.spyId] || 0) * 2 > A.length) out = r.spyId; // strict majority found the spy
  else if (mx > 0 && top.length > 1) { // tie for the most votes -> tie-break round between them
    r.ties = (r.ties || 0) + 1; r.pending = top; r.last = { tie: true, cands: top, votes }; r.phase = 'result'; return push(r);
  } else if (r.runoff) out = mx > 0 ? top[0] : pick(r.runoff); // tie-break: most votes goes out
  else { // no majority on the spy: the most-voted innocent goes out
    const inn = A.filter(p => p.id !== r.spyId), m = Math.max(...inn.map(p => cnt[p.id] || 0));
    out = pick(inn.filter(p => (cnt[p.id] || 0) === m)).id;
  }
  const caught = out === r.spyId;
  r.players.find(p => p.id === out).alive = false; r.runoff = null; r.pending = null;
  r.last = { out, caught, votes };
  if (caught) r.winner = 'civilians'; else if (alive(r).length <= 2) r.winner = 'spy';
  if (r.winner) { // scoring: agents +2 each when the spy is caught, spy +3 when the spy wins
    r.games++; r.gain = {};
    r.players.forEach(p => { const g = r.winner === 'spy' ? (p.id === r.spyId ? 3 : 0) : (p.id === r.spyId ? 0 : 2); if (g) { r.gain[p.id] = g; r.scores[p.id] = (r.scores[p.id] || 0) + g; } });
  }
  r.phase = r.winner ? 'over' : 'result'; push(r);
}
function act(r, p, b) {
  const host = p.id === r.host;
  switch (b.type) {
    case 'cat': if (host && r.phase === 'lobby' && set(r)[b.cat]) r.cat = b.cat; break;
    case 'adult': if (host && r.phase === 'lobby') { r.adult = !!b.on; r.cat = Object.keys(set(r))[0]; } break;
    case 'skin': if (host && r.phase === 'lobby' && ['dossier', 'hacker', 'noir'].includes(b.skin)) r.skin = b.skin; break;
    case 'mrwhite': if (host && r.phase === 'lobby') r.mrwhite = !!b.on; break;
    case 'resetscores': if (host && (r.phase === 'lobby' || r.phase === 'over')) { r.scores = {}; r.games = 0; } break;
    case 'ping': // suspicion ping during clues
      if (r.phase === 'clue' && p.alive && b.target !== p.id && alive(r).some(x => x.id === b.target) && Date.now() - (p.lastPing || 0) > 1200) {
        p.lastPing = Date.now(); r.susp[b.target] = (r.susp[b.target] || 0) + 1; r.ping = { n: ++r.pingSeq, from: p.id, to: b.target };
      } break;
    case 'start':
      if (host && r.phase === 'lobby' && r.players.length >= (r.mrwhite ? 4 : 3)) {
        const pairs = set(r)[r.cat], key = r.adult + r.cat, used = r.used[key] = r.used[key] || [];
        if (used.length >= pairs.length) used.length = 0; // every pair played: start over
        const idx = pick(pairs.map((_, i) => i).filter(i => !used.includes(i))); used.push(idx);
        const [a, c] = shuffle(pairs[idx]);
        r.words = { civ: a, spy: c }; r.players.forEach(x => x.alive = true);
        r.spyId = pick(r.players).id; r.round = 0; r.winner = null; r.ties = 0; return startRound(r);
      } break;
    case 'next': if (host && r.phase === 'result') return r.pending ? startRunoff(r) : startRound(r); break;
    case 'again': if (host && r.phase === 'over') { r.phase = 'lobby'; r.last = null; r.round = 0; } break;
    case 'clue': if (r.phase === 'clue' && r.order[r.turn] === p.id) return nextTurn(r, String(b.text || '').trim().slice(0, 40)); break;
    case 'vote':
      if (r.phase === 'vote' && voters(r).some(x => x.id === p.id) && b.target !== p.id && (r.runoff || alive(r).map(x => x.id)).includes(b.target)) {
        r.votes[p.id] = b.target;
        if (Object.keys(r.votes).length >= voters(r).length) return tally(r);
      } break;
  }
  push(r);
}

http.createServer((q, s) => {
  const u = new URL(q.url, 'http://x'), user = auth.userFrom(q);
  if (q.method === 'POST' && !auth.sameOrigin(q)) { s.writeHead(403); return s.end(); }
  if (auth.api(q, s, u)) return; // /api/register, /api/login, /api/logout, /api/me
  const send = (f, type, cache) => fs.readFile(path.join(__dirname, f), (e, d) => { s.writeHead(e ? 500 : 200, { 'Content-Type': type, 'Cache-Control': cache }); s.end(d); });
  if (u.pathname === '/qr.js') return send('qr.js', 'text/javascript', 'max-age=86400');
  const PAGES = { '/': 'hub.html', '/spy': 'spy.html', '/chor': 'chor.html' };
  if (PAGES[u.pathname]) {
    if (u.pathname !== '/' && !user) { s.writeHead(302, { Location: '/' }); return s.end(); } // games need a login
    return send(PAGES[u.pathname], 'text/html; charset=utf-8', 'no-store');
  }
  if (!u.pathname.startsWith('/api/')) { s.writeHead(404); return s.end('Not found'); }
  if (!user) { s.writeHead(401, { 'Content-Type': 'application/json' }); return s.end('{"error":"login"}'); }
  if (u.pathname.startsWith('/api/c/')) return chor.handle(q, s, u, user); // Chor-Police game
  if (u.pathname === '/api/events') {
    const r = rooms[u.searchParams.get('code')], p = r && r.players.find(x => x.id === u.searchParams.get('pid'));
    if (!p || p.uid !== user.id) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    p.res = s; s.write(`data: ${JSON.stringify(view(r, p.id))}\n\n`);
    q.on('close', () => { if (p.res === s) p.res = null; });
    return;
  }
  if (u.pathname === '/api/info') { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify({ ips: lanIps() })); }
  if (q.method === 'POST') {
    let d = ''; q.on('data', c => { d += c; if (d.length > 1e4) q.destroy(); });
    q.on('end', () => {
      let b = {}; try { b = JSON.parse(d); } catch { }
      const out = o => { s.writeHead(200, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
      if (u.pathname === '/api/join') {
        const name = user.username;
        let r;
        if (b.code) {
          r = rooms[b.code];
          if (!r) return out({ error: 'No room with that code' });
          const ex = r.players.find(x => x.uid === user.id); if (ex) return out({ code: r.code, pid: ex.id }); // rejoin your seat
          if (r.phase !== 'lobby') return out({ error: 'That mission has already started' });
          if (r.players.length >= 10) return out({ error: 'Room is full (10 agents max)' });
          if (r.players.some(x => x.name.toLowerCase() === name.toLowerCase())) return out({ error: 'Codename already taken' });
        } else {
          const c = newCode();
          r = rooms[c] = { code: c, host: null, players: [], cat: Object.keys(SETS.normal)[0], adult: false, used: {}, skin: 'dossier', mrwhite: false, scores: {}, games: 0, susp: {}, pingSeq: 0, ping: null, gain: null, phase: 'lobby', round: 0, order: [], turn: 0, clues: [], votes: {} };
        }
        const p = { id: uid(), uid: user.id, name, alive: true, res: null }; r.players.push(p); if (!r.host) r.host = p.id;
        push(r); return out({ code: r.code, pid: p.id });
      }
      if (u.pathname === '/api/act') {
        const r = rooms[b.code], p = r && r.players.find(x => x.id === b.pid);
        if (p && p.uid === user.id) act(r, p, b); return out({ ok: 1 });
      }
      out({ error: 'bad request' });
    });
    return;
  }
  s.writeHead(404); s.end();
}).listen(PORT, '0.0.0.0', () => {
  console.log('\n  SECRET-CIRCLE is live. Share one of these with players on your WiFi:');
  lanIps().forEach(ip => console.log(`    http://${ip}:${PORT}`));
  console.log(`    http://localhost:${PORT}  (this machine)\n`);
});
