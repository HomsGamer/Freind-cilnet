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
const voiceUsers = new Map(); // peerId -> { username, isSpeaking }
const socketToPeer = new Map(); // socket.id -> peerId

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

  // --- WebRTC MESH VOICE SIGNALING ---
  socket.on('join-voice-room', ({ peerId, username }) => {
    socket.peerId = peerId;
    socketToPeer.set(socket.id, peerId);
    voiceUsers.set(peerId, { username, isSpeaking: false });

    console.log(`User ${username} (${peerId}) joined voice room.`);

    // 1. Tell the newcomer who is already in the room
    const existingUsers = Array.from(voiceUsers.entries())
      .filter(([id]) => id !== peerId)
      .map(([id, data]) => ({ peerId: id, ...data }));
    
    socket.emit('voice:user-list', Array.from(voiceUsers.values())); // Send full list to joiner
    
    // 2. Broadcast to everyone else that a new user connected
    socket.broadcast.emit('user-connected-voice', { peerId, username });
    
    // 3. Update the global voice user list for everyone
    io.emit('voice:user-list', Array.from(voiceUsers.entries()).map(([pid, data]) => ({
      peerId: pid,
      ...data
    })));
  });

  socket.on('leave-voice-room', () => {
    const peerId = socket.peerId;
    if (peerId) {
      voiceUsers.delete(peerId);
      socketToPeer.delete(socket.id);
      console.log(`User ${peerId} left voice room.`);
      
      // Notify others to close the peer connection
      socket.broadcast.emit('user-disconnected-voice', peerId);
      
      // Update the list for remaining users
      io.emit('voice:user-list', Array.from(voiceUsers.entries()).map(([pid, data]) => ({
        peerId: pid,
        ...data
      })));
    }
  });

  socket.on('voice:speaking', (isSpeaking) => {
    const peerId = socket.peerId;
    if (peerId && voiceUsers.has(peerId)) {
      voiceUsers.get(peerId).isSpeaking = isSpeaking;
      socket.broadcast.emit('voice:user-speaking', { peerId, isSpeaking });
    }
  });

  socket.on('disconnect', () => {
    const username = users.get(socket.id);
    const peerId = socketToPeer.get(socket.id);
    
    if (username) {
      users.delete(socket.id);
      if (peerId) {
        voiceUsers.delete(peerId);
        socketToPeer.delete(socket.id);
        socket.broadcast.emit('user-disconnected-voice', peerId);
        
        io.emit('voice:user-list', Array.from(voiceUsers.entries()).map(([pid, data]) => ({
          peerId: pid,
          ...data
        })));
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
