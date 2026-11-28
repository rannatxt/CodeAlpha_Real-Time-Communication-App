import { generateKey } from './crypto.js';

const $ = (id) => document.getElementById(id);
let mode = 'login';

function setMode(m) {
  mode = m;
  $('tab-login').classList.toggle('active', m === 'login');
  $('tab-register').classList.toggle('active', m === 'register');
  $('name-wrap').classList.toggle('hidden', m === 'login');
  $('submit').textContent = m === 'login' ? 'Log in' : 'Create account';
  $('password').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('auth-msg').textContent = '';
}

function showLobby() {
  $('auth').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  $('hello').textContent = sessionStorage.getItem('name') || '';
  const next = sessionStorage.getItem('next');
  if (next) { sessionStorage.removeItem('next'); location.href = next; }
}

$('tab-login').onclick = () => setMode('login');
$('tab-register').onclick = () => setMode('register');

$('submit').onclick = async () => {
  const btn = $('submit');
  btn.disabled = true; $('auth-msg').textContent = '';
  try {
    const body = { email: $('email').value.trim(), password: $('password').value };
    if (mode === 'register') body.name = $('name').value.trim();
    const res = await fetch(`/api/auth/${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    sessionStorage.setItem('token', data.token);
    sessionStorage.setItem('name', data.name);
    showLobby();
  } catch (e) { $('auth-msg').textContent = e.message; }
  btn.disabled = false;
};

const randomId = () => {
  const a = new Uint8Array(10); crypto.getRandomValues(a);
  return [...a].map((b) => (b % 36).toString(36)).join('');
};

$('create').onclick = async () => {
  const key = await generateKey(); // stays in the URL fragment - never sent to the server
  location.href = `/room.html?r=${randomId()}#${key}`;
};

$('join').onclick = () => {
  try {
    const u = new URL($('join-link').value.trim());
    if (!u.searchParams.get('r') || !u.hash.slice(1)) throw new Error();
    location.href = `/room.html?r=${u.searchParams.get('r')}${u.hash}`;
  } catch { $('lobby-msg').textContent = 'Paste a valid meeting link (it must include the #key part).'; }
};

$('logout').onclick = () => { sessionStorage.clear(); location.reload(); };

if (sessionStorage.getItem('token')) showLobby();
