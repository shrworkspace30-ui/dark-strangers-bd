const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// public ফোল্ডার থেকে index.html সার্ভ করবে
app.use(express.static('public'));

// Server-side Owner Password (Render Environment Variable: OWNER_PASSWORD)
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || 'Siamrana131840@';

// অপেক্ষমান ইউজারদের কিউ ও রিপোর্ট লগ (মেমোরিতে)
let waitingQueue = [];
let reportedLogs = [];
let siteSettings = {
  title: 'Dark Strangers BD',
  banner: ''
};

// দুজন ইউজারকে ম্যাচ করার ফাংশন
function tryMatch(socket) {
  const myMode = socket.data.mode || 'Bangladesh';
  const myInterests = socket.data.interests || [];

  // আগে একই মোড + কমন ইন্টারেস্ট অনুযায়ী খোঁজা
  let matchIndex = waitingQueue.findIndex(other => {
    if (other.id === socket.id) return false;
    if (other.data.mode !== myMode) return false;
    const otherInterests = other.data.interests || [];
    if (myInterests.length === 0 || otherInterests.length === 0) return false;
    return myInterests.some(tag => otherInterests.includes(tag));
  });

  // না মিললে একই মোডের যেকোনো ইউজার
  if (matchIndex === -1) {
    matchIndex = waitingQueue.findIndex(other => other.id !== socket.id && other.data.mode === myMode);
  }

  // তাও না মিললে যেকোনো অপেক্ষমান ইউজার
  if (matchIndex === -1) {
    matchIndex = waitingQueue.findIndex(other => other.id !== socket.id);
  }

  if (matchIndex !== -1) {
    const partner = waitingQueue.splice(matchIndex, 1)[0];
    const roomId = `room_${socket.id}_${partner.id}`;

    socket.join(roomId);
    partner.join(roomId);

    socket.data.room = roomId;
    partner.data.room = roomId;
    socket.data.partnerId = partner.id;
    partner.data.partnerId = socket.id;

    const common = myInterests.filter(tag => (partner.data.interests || []).includes(tag));

    socket.emit('matched', { common, mode: myMode });
    partner.emit('matched', { common, mode: myMode });
  } else {
    waitingQueue.push(socket);
    socket.emit('waiting', { mode: myMode });
  }
}

// রুম ছেড়ে যাওয়া বা ডিসকানেক্ট হওয়ার ফাংশন
function leaveCurrentRoom(socket, notifyPartner = true) {
  waitingQueue = waitingQueue.filter(s => s.id !== socket.id);

  const room = socket.data.room;
  if (room) {
    socket.leave(room);
    if (notifyPartner && socket.data.partnerId) {
      io.to(socket.data.partnerId).emit('partner_disconnected');
      const partnerSocket = io.sockets.sockets.get(socket.data.partnerId);
      if (partnerSocket) {
        partnerSocket.leave(room);
        partnerSocket.data.room = null;
        partnerSocket.data.partnerId = null;
      }
    }
    socket.data.room = null;
    socket.data.partnerId = null;
  }
}

function broadcastOnlineCount() {
  io.emit('online_count', io.engine.clientsCount);
}

io.on('connection', (socket) => {
  broadcastOnlineCount();
  socket.emit('site_settings', siteSettings);

  socket.on('find_partner', ({ mode = 'Bangladesh', interests = [] }) => {
    leaveCurrentRoom(socket, true);
    socket.data.mode = mode;
    socket.data.interests = Array.isArray(interests)
      ? interests.map(i => String(i).trim().toLowerCase()).filter(Boolean).slice(0, 6)
      : [];
    tryMatch(socket);
  });

  socket.on('message', (text) => {
    const room = socket.data.room;
    if (!room || typeof text !== 'string') return;
    const cleanText = text.trim().slice(0, 1000);
    if (!cleanText) return;
    socket.to(room).emit('message', cleanText);
  });

  socket.on('typing', (isTyping) => {
    if (socket.data.room) {
      socket.to(socket.data.room).emit('typing', Boolean(isTyping));
    }
  });

  socket.on('stop_chat', () => {
    leaveCurrentRoom(socket, true);
  });

  socket.on('report_user', ({ mode, messages }) => {
    reportedLogs.unshift({
      id: Date.now(),
      time: new Date().toLocaleString(),
      mode: mode || 'Unknown',
      messages: Array.isArray(messages) ? messages.slice(-20) : []
    });
    if (reportedLogs.length > 50) reportedLogs.pop();
    io.emit('reports_updated', reportedLogs);
    leaveCurrentRoom(socket, true);
  });

  // Owner Panel থেকে সেটিংস আপডেট হলে সবার কাছে লাইভ পাঠানো
  socket.on('update_site_settings', ({ password, title, banner } = {}) => {
    if (password !== OWNER_PASSWORD) {
      socket.emit('owner_auth_error', 'Unauthorized');
      return;
    }
    if (title) siteSettings.title = String(title).slice(0, 60);
    siteSettings.banner = String(banner || '').slice(0, 200);
    io.emit('site_settings', siteSettings);
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom(socket, true);
    broadcastOnlineCount();
  });
});

// Owner Login API (সার্ভারে পাসওয়ার্ড যাচাই)
app.post('/api/owner/login', (req, res) => {
  const { password } = req.body || {};
  if (typeof password === 'string' && password === OWNER_PASSWORD) {
    return res.json({ ok: true, reports: reportedLogs });
  }
  return res.status(401).json({ ok: false, message: 'Invalid password' });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Dark Strangers BD live server running on port ${PORT}`);
});
