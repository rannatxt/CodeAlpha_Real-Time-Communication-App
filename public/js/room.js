import { importKey, encryptJSON, decryptJSON, encryptBytes, decryptBytes } from './crypto.js';
import { Whiteboard } from './whiteboard.js';

const $ = (id) => document.getElementById(id);
const token = sessionStorage.getItem('token');
const roomId = new URLSearchParams(location.search).get('r');
const keyStr = location.hash.slice(1);

if (!token) { sessionStorage.setItem('next', location.pathname + location.search + location.hash); location.href = '/'; }
if (!roomId || !keyStr) { alert('Invalid meeting link.'); location.href = '/'; }

const auth = { Authorization: `Bearer ${token}` };
const peers = new Map(); // socketId -> { pc, name, tile, pending: [] }
let key, socket, localStream = null, screenStream = null, iceServers = [], wb;

// ---------- UI helpers ----------
function addTile(id, name, stream, muted = false) {
  let tile = document.getElementById(`tile-${id}`);
  if (!tile) {
    tile = document.createElement('div'); tile.className = 'tile'; tile.id = `tile-${id}`;
    const v = document.createElement('video'); v.autoplay = true; v.playsInline = true; v.muted = muted;
    const l = document.createElement('span'); l.className = 'label'; l.textContent = name;
    tile.append(v, l); $('grid').append(tile);
  }
  if (stream) tile.querySelector('video').srcObject = stream;
  return tile;
}

function addMessage(who, text, me = false, fileInfo = null) {
  const d = document.createElement('div'); d.className = 'm' + (me ? ' me' : '');
  const w = document.createElement('span'); w.className = 'who'; w.textContent = who; d.append(w);
  if (fileInfo) {
    const a = document.createElement('a');
    a.textContent = `\u{1F4C4} ${fileInfo.name} (${(fileInfo.size / 1024).toFixed(1)} KB) - download`;
    a.onclick = () => downloadFile(fileInfo);
    d.append(a);
  } else d.append(document.createTextNode(text));
  $('chat').append(d); $('chat').scrollTop = $('chat').scrollHeight;
}

// ---------- WebRTC (full mesh) ----------
function createPeer(id, name, initiator) {
  const pc = new RTCPeerConnection({ iceServers });
  const peer = { pc, name, pending: [] };
  peers.set(id, peer);
  const tile = addTile(id, name, null);

  const stream = new MediaStream();
  pc.ontrack = (e) => { stream.addTrack(e.track); tile.querySelector('video').srcObject = stream; };
  pc.onicecandidate = (e) => e.candidate && socket.emit('signal', { to: id, data: { candidate: e.candidate } });

  const outgoing = screenStream ? [...localAudioTracks(), ...screenStream.getVideoTracks()] : localStream ? localStream.getTracks() : [];
  if (outgoing.length) outgoing.forEach((t) => pc.addTrack(t, localStream || screenStream));
  else { pc.addTransceiver('audio', { direction: 'recvonly' }); pc.addTransceiver('video', { direction: 'recvonly' }); }

  if (initiator) {
    pc.onnegotiationneeded = async () => {
      try {
        await pc.setLocalDescription(await pc.createOffer());
        socket.emit('signal', { to: id, data: { sdp: pc.localDescription } });
      } catch (e) { console.error(e); }
    };
  }
  return peer;
}

const localAudioTracks = () => (localStream ? localStream.getAudioTracks() : []);

async function onSignal({ from, data }) {
  const peer = peers.get(from);
  if (!peer) return;
  const { pc } = peer;
  try {
    if (data.sdp) {
      await pc.setRemoteDescription(data.sdp);
      for (const c of peer.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (data.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        socket.emit('signal', { to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
      else peer.pending.push(data.candidate);
    }
  } catch (e) { console.error('signal error', e); }
}

function removePeer(id) {
  const p = peers.get(id);
  if (p) { p.pc.close(); peers.delete(id); }
  document.getElementById(`tile-${id}`)?.remove();
}

// ---------- Controls ----------
function wireControls() {
  $('mic').onclick = () => {
    const t = localStream?.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; $('mic').textContent = t.enabled ? 'Mute' : 'Unmute'; $('mic').classList.toggle('off', !t.enabled);
  };
  $('cam').onclick = () => {
    const t = localStream?.getVideoTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; $('cam').textContent = t.enabled ? 'Camera off' : 'Camera on'; $('cam').classList.toggle('off', !t.enabled);
  };
  $('share').onclick = () => (screenStream ? stopShare() : startShare());
  $('leave').onclick = () => { localStream?.getTracks().forEach((t) => t.stop()); socket.disconnect(); location.href = '/'; };
  $('copy').onclick = async () => { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied!'; setTimeout(() => ($('copy').textContent = 'Copy invite link'), 1500); };
}

async function replaceVideo(track) {
  for (const { pc } of peers.values()) {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video') ||
      pc.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender;
    if (sender) await sender.replaceTrack(track).catch(() => {});
  }
}

async function startShare() {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  } catch { return; }
  const track = screenStream.getVideoTracks()[0];
  await replaceVideo(track);
  addTile('me', 'You (screen)', screenStream, true);
  $('share').textContent = 'Stop sharing'; $('share').classList.add('on');
  track.onended = stopShare;
}

async function stopShare() {
  if (!screenStream) return;
  screenStream.getTracks().forEach((t) => t.stop()); screenStream = null;
  await replaceVideo(localStream?.getVideoTracks()[0] || null);
  if (localStream) addTile('me', 'You', localStream, true);
  $('share').textContent = 'Share screen'; $('share').classList.remove('on');
}

// ---------- Chat & files (encrypted in the browser) ----------
async function sendChat(text) {
  addMessage('You', text, true);
  socket.emit('chat', await encryptJSON(key, { text }));
}

async function sendFile(file) {
  if (file.size > 24 * 1024 * 1024) return alert('File too large (max 24 MB).');
  const cipher = await encryptBytes(key, new Uint8Array(await file.arrayBuffer()));
  const fd = new FormData(); fd.append('file', new Blob([cipher]), 'blob');
  const res = await fetch('/api/upload', { method: 'POST', headers: auth, body: fd });
  if (!res.ok) return alert((await res.json().catch(() => ({}))).error || 'Upload failed.');
  const { id } = await res.json();
  const info = { id, name: file.name, size: file.size, type: file.type || 'application/octet-stream' };
  addMessage('You', '', true, info);
  socket.emit('file', await encryptJSON(key, info)); // file name/type are encrypted too
}

async function downloadFile(info) {
  const res = await fetch(`/api/files/${encodeURIComponent(info.id)}`, { headers: auth });
  if (!res.ok) return alert('File not available.');
  try {
    const plain = await decryptBytes(key, await res.arrayBuffer());
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([plain], { type: 'application/octet-stream' }));
    a.download = String(info.name).replace(/[\\/:*?"<>|]/g, '_');
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch { alert('Could not decrypt file (wrong key?).'); }
}

// ---------- Boot ----------
async function init() {
  key = await importKey(keyStr);
  const cfg = await fetch('/api/config', { headers: auth });
  if (cfg.status === 401) { sessionStorage.clear(); location.href = '/'; return; }
  iceServers = (await cfg.json()).iceServers;

  try { localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true }); }
  catch {
    try { localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { localStream = null; addMessage('System', 'No camera/microphone available - you can still watch and chat.'); }
  }
  if (localStream) addTile('me', 'You', localStream, true);

  socket = io({ auth: { token } });
  socket.on('connect_error', () => { sessionStorage.clear(); location.href = '/'; });
  wireControls();

  wb = new Whiteboard($('wb'), async (ops) => socket.emit('draw', await encryptJSON(key, ops)));

  socket.on('peer-joined', ({ id, name }) => { createPeer(id, name, false); addMessage('System', `${name} joined`); });
  socket.on('peer-left', ({ id }) => { const n = peers.get(id)?.name; removePeer(id); if (n) addMessage('System', `${n} left`); });
  socket.on('signal', onSignal);
  socket.on('chat', async ({ name, payload }) => {
    try { addMessage(name, (await decryptJSON(key, payload)).text); } catch { addMessage('System', 'Undecryptable message ignored.'); }
  });
  socket.on('file', async ({ name, payload }) => {
    try { addMessage(name, '', false, await decryptJSON(key, payload)); } catch {}
  });
  socket.on('draw', async ({ payload }) => { try { wb.applyAll(await decryptJSON(key, payload)); } catch {} });
  socket.on('clear-board', () => wb.clear());

  socket.emit('join-room', { roomId }, async (res) => {
    if (res.error) { alert(res.error); location.href = '/'; return; }
    for (const p of res.peers) createPeer(p.id, p.name, true);
    for (const h of res.history) { try { wb.applyAll(await decryptJSON(key, h)); } catch {} }
  });

  // Compose / files
  $('compose').onsubmit = (e) => { e.preventDefault(); const t = $('msg').value.trim(); if (t) { sendChat(t); $('msg').value = ''; } };
  $('attach').onclick = () => $('file').click();
  $('file').onchange = () => { const f = $('file').files[0]; if (f) sendFile(f); $('file').value = ''; };

  // Whiteboard UI
  $('wb-toggle').onclick = () => $('board').classList.toggle('hidden');
  $('close-board').onclick = () => $('board').classList.add('hidden');
  for (const t of ['pen', 'eraser', 'text']) {
    $(`t-${t}`).onclick = () => {
      wb.tool = t;
      ['pen', 'eraser', 'text'].forEach((x) => $(`t-${x}`).classList.toggle('active', x === t));
    };
  }
  $('color').oninput = (e) => (wb.color = e.target.value);
  $('size').oninput = (e) => (wb.size = +e.target.value);
  $('clear').onclick = () => { wb.clear(); socket.emit('clear-board'); };
}

init();
