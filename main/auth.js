// Accounts for Secret-Circle: scrypt-hashed passwords, random session tokens in an HttpOnly cookie.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, 'data'), FILE = path.join(DIR, 'users.json');
fs.mkdirSync(DIR, { recursive: true });
let users = []; try { users = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { }
const save = () => fs.writeFileSync(FILE, JSON.stringify(users), { mode: 0o600 });
const sessions = new Map(), fails = new Map(), regs = new Map();
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64);
const rid = n => crypto.randomBytes(n).toString('hex');
const json = (s, c, o) => { s.writeHead(c, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); s.end(JSON.stringify(o)); };
const cookies = q => Object.fromEntries((q.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(a => a[0]).map(([k, ...v]) => [k, v.join('=')]));
function userFrom(q) {
  const t = cookies(q).sid, se = t && sessions.get(t);
  if (!se) return null;
  if (se.exp < Date.now()) { sessions.delete(t); return null; }
  return users.find(u => u.id === se.uid) || null;
}
function startSession(s, u) {
  const t = rid(32); sessions.set(t, { uid: u.id, exp: Date.now() + 7 * 864e5 });
  s.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`);
}
function readBody(q, cb) {
  let d = ''; q.on('data', c => { d += c; if (d.length > 1e4) q.destroy(); });
  q.on('end', () => { let b = {}; try { b = JSON.parse(d); } catch { } cb(b); });
}
// CSRF guard: a browser POST from another site carries a different Origin
const sameOrigin = q => { const o = q.headers.origin; if (!o) return true; try { return new URL(o).host === q.headers.host; } catch { return false; } };

function api(q, s, u) {
  if (u.pathname === '/api/me') { const x = userFrom(q); json(s, 200, { user: x && { username: x.username } }); return true; }
  if (u.pathname === '/api/logout' && q.method === 'POST') {
    sessions.delete(cookies(q).sid); s.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); json(s, 200, { ok: 1 }); return true;
  }
  if ((u.pathname === '/api/register' || u.pathname === '/api/login') && q.method === 'POST') {
    readBody(q, b => {
      const name = String(b.username || '').trim(), pw = String(b.password || ''), ip = q.socket.remoteAddress, key = ip + '|' + name.toLowerCase();
      const f = fails.get(key) || { n: 0, t: Date.now() }; if (Date.now() - f.t > 6e5) { f.n = 0; f.t = Date.now(); }
      if (f.n >= 8) return json(s, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      if (u.pathname === '/api/register') {
        const g = regs.get(ip) || { n: 0, t: Date.now() }; if (Date.now() - g.t > 36e5) { g.n = 0; g.t = Date.now(); }
        if (g.n >= 10) return json(s, 429, { error: 'Too many new accounts from this device. Try later.' });
        if (!/^[A-Za-z0-9_.]{3,16}$/.test(name)) return json(s, 400, { error: 'Username: 3-16 letters, numbers, _ or .' });
        if (pw.length < 6 || pw.length > 72) return json(s, 400, { error: 'Password must be 6 to 72 characters.' });
        if (users.some(x => x.lower === name.toLowerCase())) return json(s, 409, { error: 'That username is taken.' });
        const salt = crypto.randomBytes(16);
        const x = { id: rid(8), username: name, lower: name.toLowerCase(), salt: salt.toString('hex'), hash: hash(pw, salt).toString('hex'), created: Date.now() };
        users.push(x); save(); g.n++; regs.set(ip, g); startSession(s, x); return json(s, 200, { user: { username: x.username } });
      }
      const x = users.find(v => v.lower === name.toLowerCase());
      // always do the hashing work, so timing does not reveal whether the username exists
      const h = hash(pw, x ? Buffer.from(x.salt, 'hex') : Buffer.alloc(16)), ok = x && crypto.timingSafeEqual(h, Buffer.from(x.hash, 'hex'));
      if (!ok) { f.n++; fails.set(key, f); return json(s, 401, { error: 'Wrong username or password.' }); }
      fails.delete(key); startSession(s, x); json(s, 200, { user: { username: x.username } });
    });
    return true;
  }
  return false;
}
module.exports = { api, userFrom, readBody, json, sameOrigin };
