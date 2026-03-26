const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const { ExpressPeerServer } = require('peer');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// PeerJS Server for WebRTC signaling
const peerServer = ExpressPeerServer(server, {
  debug: true,
  path: '/peerjs'
});
app.use('/peerjs', peerServer);

// Multer Setup for File/Image Sharing
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + file.originalname);
  }
});
const upload = multer({ storage });

// File Upload Endpoint
app.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).send('No file uploaded.');
  const host = req.get('host'); // Gets the host (e.g., 192.168.2.101:3001)
  const fileUrl = `http://${host}/uploads/${req.file.filename}`;
  res.json({ url: fileUrl, name: req.file.originalname, type: req.file.mimetype });
});

// Socket.io for Real-time Chat
const users = new Map();
const voiceUsers = new Set();

io.on('connection', (socket) => {
  console.log('A user connected:', socket.id);

  socket.on('join', (username) => {
    users.set(socket.id, username);
    io.emit('message', {
      user: 'System',
      text: `${username} has joined the chat!`,
      timestamp: new Date().toLocaleTimeString()
    });
    io.emit('updateUserList', Array.from(users.values()));
  });

  socket.on('sendMessage', (message) => {
    const username = users.get(socket.id) || 'Anonymous';
    io.emit('message', {
      user: username,
      text: message.text,
      file: message.file, // Optional file object
      timestamp: new Date().toLocaleTimeString()
    });
  });

  socket.on('voiceJoin', (peerId) => {
    voiceUsers.add(peerId);
    socket.peerId = peerId;
    // Notify others
    socket.broadcast.emit('voiceUserJoined', peerId);
    // Notify the joiner about existing voice users
    socket.emit('existingVoiceUsers', Array.from(voiceUsers).filter(id => id !== peerId));
  });

  socket.on('disconnect', () => {
    const username = users.get(socket.id);
    if (username) {
      users.delete(socket.id);
      if (socket.peerId) {
        voiceUsers.delete(socket.peerId);
      }
      io.emit('message', {
        user: 'System',
        text: `${username} has left the chat.`,
        timestamp: new Date().toLocaleTimeString()
      });
      io.emit('updateUserList', Array.from(users.values()));
    }
    console.log('User disconnected');
  });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
