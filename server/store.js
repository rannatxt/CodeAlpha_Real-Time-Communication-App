// Minimal JSON-file user store. Swap for MongoDB/Postgres in production.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'data');
const file = path.join(dir, 'users.json');
fs.mkdirSync(dir, { recursive: true });

let users = [];
try { users = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { users = []; }

const save = () => fs.writeFileSync(file, JSON.stringify(users, null, 2), { mode: 0o600 });

module.exports = {
  findByEmail: (email) => users.find((u) => u.email === String(email).toLowerCase()),
  create(user) { users.push(user); save(); return user; },
};
