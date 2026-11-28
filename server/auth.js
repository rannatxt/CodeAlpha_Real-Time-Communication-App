const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const store = require('./store');

const SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
if (!process.env.JWT_SECRET) {
  console.warn('[warn] JWT_SECRET not set - using a random one; logins reset on restart.');
}

const router = express.Router();
const emailRe = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
// Used to keep login timing uniform when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password', 12);

const sign = (u) => jwt.sign({ sub: u.id, name: u.name }, SECRET, { expiresIn: '8h' });

router.post('/register', async (req, res) => {
  const { name, email, password } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 40)
    return res.status(400).json({ error: 'Name must be 2-40 characters.' });
  if (typeof email !== 'string' || !emailRe.test(email))
    return res.status(400).json({ error: 'Enter a valid email.' });
  if (typeof password !== 'string' || password.length < 8 || password.length > 128)
    return res.status(400).json({ error: 'Password must be 8-128 characters.' });
  if (store.findByEmail(email)) return res.status(409).json({ error: 'Email already registered.' });

  const user = store.create({
    id: crypto.randomUUID(),
    name: name.trim(),
    email: email.toLowerCase(),
    hash: await bcrypt.hash(password, 12),
    createdAt: new Date().toISOString(),
  });
  res.status(201).json({ token: sign(user), name: user.name });
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  const user = typeof email === 'string' ? store.findByEmail(email) : null;
  const ok = typeof password === 'string' && (await bcrypt.compare(password, user ? user.hash : DUMMY_HASH));
  if (!user || !ok) return res.status(401).json({ error: 'Invalid email or password.' });
  res.json({ token: sign(user), name: user.name });
});

const verify = (token) => jwt.verify(token, SECRET);

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  try {
    req.user = verify(h.startsWith('Bearer ') ? h.slice(7) : '');
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

module.exports = { router, requireAuth, verify };
