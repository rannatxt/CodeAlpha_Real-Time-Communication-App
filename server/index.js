require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const { Server } = require('socket.io');
const { router: authRouter, requireAuth, verify } = require('./auth');

const PORT = process.env.PORT || 3000;
const MAX_PEERS = 6;               // full-mesh WebRTC scales to ~6 users
const MAX_FILE = 25 * 1024 * 1024; // 25 MB (encrypted blob)
const MAX_HISTORY = 5000;          // whiteboard chunks kept per room
const roomRe = /^[a-z0-9]{6,32}$/;

const app = express();
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
}));
app.use(express.json({ limit: '10kb' }));

app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 50, standardHeaders: true, legacyHeaders: false }), authRouter);

app.get('/api/config', requireAuth, (req, res) => {
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  try { if (process.env.ICE_SERVERS) iceServers = JSON.parse(process.env.ICE_SERVERS); } catch {}
  res.json({ iceServers, user: { id: req.user.sub, name: req.user.name } });
});

// ---- File sharing: the browser encrypts before upload, so the server only stores ciphertext.
const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex')),
  }),
  limits: { fileSize: MAX_FILE, files: 1 },
});

app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: 'Upload failed (max 25 MB).' });
    if (!req.file) return res.status(400).json({ error: 'No file.' });
    res.status(201).json({ id: req.file.filename });
  });
});

app.get('/api/files/:id', requireAuth, (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.status(400).end();
  const p = path.join(uploadDir, req.params.id);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.set('Content-Type', 'application/octet-stream');
  res.set('Cache-Control', 'no-store');
  fs.createReadStream(p).pipe(res);
});

app.use(express.static(path.join(__dirname, '..', 'public')));

// ---- Server + Socket.io signaling
const server = process.env.SSL_KEY && process.env.SSL_CERT
  ? https.createServer({ key: fs.readFileSync(process.env.SSL_KEY), cert: fs.readFileSync(process.env.SSL_CERT) }, app)
  : http.createServer(app);

const io = new Server(server, { maxHttpBufferSize: 1e6 });

io.use((socket, next) => {
  try {
    const p = verify(socket.handshake.auth && socket.handshake.auth.token);
    socket.data.user = { id: p.sub, name: p.name };
    next();
  } catch { next(new Error('unauthorized')); }
});

const history = new Map(); // roomId -> [encrypted whiteboard chunks] (opaque to server)

io.on('connection', (socket) => {
  socket.on('join-room', ({ roomId } = {}, ack) => {
    if (typeof ack !== 'function') return;
    if (typeof roomId !== 'string' || !roomRe.test(roomId)) return ack({ error: 'Invalid room.' });
    const members = io.sockets.adapter.rooms.get(roomId) || new Set();
    if (members.size >= MAX_PEERS) return ack({ error: 'Room is full.' });

    const peers = [...members].map((id) => ({ id, name: io.sockets.sockets.get(id)?.data.user.name || 'Guest' }));
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.to(roomId).emit('peer-joined', { id: socket.id, name: socket.data.user.name });
    ack({ ok: true, peers, history: history.get(roomId) || [] });
  });

  // Relay WebRTC offers/answers/ICE candidates to one specific peer in the same room.
  socket.on('signal', ({ to, data } = {}) => {
    const target = io.sockets.sockets.get(to);
    if (target && target.data.roomId && target.data.roomId === socket.data.roomId) {
      target.emit('signal', { from: socket.id, data });
    }
  });

  // Chat, file notices, whiteboard: payloads are AES-GCM ciphertext made in the browser.
  const relay = (event, keep) => socket.on(event, (payload) => {
    const roomId = socket.data.roomId;
    if (!roomId || typeof payload !== 'string' || payload.length > 200000) return;
    if (keep) {
      const h = history.get(roomId) || [];
      h.push(payload);
      if (h.length > MAX_HISTORY) h.shift();
      history.set(roomId, h);
    }
    socket.to(roomId).emit(event, { from: socket.id, name: socket.data.user.name, payload });
  });
  relay('chat');
  relay('file');
  relay('draw', true);

  socket.on('clear-board', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    history.delete(roomId);
    socket.to(roomId).emit('clear-board');
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit('peer-left', { id: socket.id });
    if (!io.sockets.adapter.rooms.get(roomId)) history.delete(roomId);
  });
});

server.listen(PORT, () => {
  console.log(`Server running on ${process.env.SSL_KEY ? 'https' : 'http'}://localhost:${PORT}`);
});
