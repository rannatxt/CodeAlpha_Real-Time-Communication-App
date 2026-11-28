# SecureMeet - Real-Time Communication App

Video conferencing + collaboration tool built for **CodeAlpha Task 4**.

## Features
| Feature | How it works |
|---|---|
| Multi-user video calling | WebRTC full-mesh (up to 6 users per room), signaling via Socket.io |
| Screen sharing | `getDisplayMedia` + `RTCRtpSender.replaceTrack` (no renegotiation) |
| File sharing | Files encrypted in the browser (AES-256-GCM) before upload; server stores only ciphertext (max 25 MB) |
| Whiteboard | Canvas with pen / eraser / text / colors; strokes synced live, late joiners get the history |
| Data encryption | WebRTC media uses DTLS-SRTP. Chat, file names, files and whiteboard strokes are end-to-end encrypted with a per-meeting AES key kept in the URL `#fragment` (never sent to the server). Use HTTPS in production |
| User authentication | Register/login, bcrypt (cost 12) password hashes, JWT (8h), authenticated Socket.io handshake and file endpoints |

Security extras: Helmet + strict CSP, rate-limited auth routes, input validation, random unguessable file IDs, no `innerHTML` (XSS-safe rendering).

## Run locally
```bash
npm install
cp .env.example .env      # set JWT_SECRET
npm start
```
Open http://localhost:3000, register, click **New meeting**, and share the invite link (it includes the `#key`, so share the full link). Test with two browser tabs or two devices.

> Camera/mic and Web Crypto need HTTPS on anything other than `localhost`. Set `SSL_KEY` / `SSL_CERT` in `.env` or put the app behind an HTTPS reverse proxy.

## Structure
```
server/   index.js (Express, Socket.io, uploads)  auth.js (JWT/bcrypt)  store.js (user store)
public/   index.html + js/lobby.js (auth/lobby)   room.html + js/room.js (WebRTC, chat, files)
          js/crypto.js (AES-GCM)  js/whiteboard.js  css/style.css
```

## Limitations / next steps
- Mesh WebRTC is fine for small rooms; use an SFU (mediasoup, LiveKit) for larger ones.
- Add a TURN server (`ICE_SERVERS` in `.env`) for users behind strict NATs.
- Users are stored in `data/users.json`; swap `server/store.js` for MongoDB/PostgreSQL in production.
- Uploaded ciphertext is not auto-deleted; add a cleanup job.
