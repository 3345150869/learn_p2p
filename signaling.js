// 信令服务器
const http = require('http');
const socketIO = require('socket.io');
const jwt = require('jsonwebtoken');
const config = require('./config');

// JWT 密钥（应与主服务器保持一致）
const JWT_SECRET = config.jwtSecret || 'your-secret-key';

// 创建 HTTP 服务器
const server = http.createServer();

// 创建 Socket.IO 服务器
const io = socketIO(server, {
  cors: {
    origin: '*', // 允许所有来源，生产环境应限制为特定域名
    methods: ['GET', 'POST']
  }
});

// 在线用户映射 (username -> socket.id)
const onlineUsers = new Map();

// 客户端连接处理
io.on('connection', (socket) => {
  console.log('客户端连接成功:', socket.id);
  
  // 用户信息
  let username = null;
  let authenticated = false;
  
  // 接收消息处理
  socket.on('login', (data) => {
    handleLogin(socket, data);
  });
  
  socket.on('offer', (data) => {
    handleOffer(socket, data);
  });
  
  socket.on('answer', (data) => {
    handleAnswer(socket, data);
  });
  
  socket.on('ice-candidate', (data) => {
    handleIceCandidate(socket, data);
  });
  
  socket.on('message', (data) => {
    handleMessage(socket, data);
  });
  
  // 心跳检测响应
  socket.on('heartbeat', () => {
    // 立即响应心跳请求
    socket.emit('heartbeat-ack');
  });
  
  socket.on('disconnect', () => {
    handleDisconnect(socket);
  });
  
  socket.on('error', (error) => {
    console.error('客户端连接错误:', error);
  });
  
  // 处理登录
  function handleLogin(socket, data) {
    const { username, token } = data;
    
    // 验证 token
    if (!token) {
      socket.emit('login-error', { message: '缺少认证令牌' });
      return;
    }
    
    try {
      // 验证 token
      const decoded = jwt.verify(token, JWT_SECRET);
      
      // 检查 token 中的用户名是否与登录请求一致
      if (decoded.username !== username) {
        socket.emit('login-error', { message: '用户名与令牌不匹配' });
        return;
      }
      
      // 检查用户名是否已存在
      if (onlineUsers.has(username)) {
        socket.emit('login-error', { message: '用户名已存在' });
        return;
      }
      
      // 标记为已认证
      authenticated = true;
      
      // 将用户添加到在线列表
      onlineUsers.set(username, socket.id);
      
      // 发送当前在线用户列表
      socket.emit('online-users', { users: Array.from(onlineUsers.keys()) });
      
      // 通知其他用户有新用户上线
      socket.broadcast.emit('user-joined', { username });
      
      console.log(`用户 ${username} (${socket.id}) 登录成功`);
    } catch (error) {
      console.error('Token 验证失败:', error);
      socket.emit('login-error', { message: '认证失败，令牌无效' });
    }
  }
});

// 处理断开连接
function handleDisconnect(socket) {
  // 从在线用户列表中移除
  for (const [user, id] of onlineUsers.entries()) {
    if (id === socket.id) {
      onlineUsers.delete(user);
      // 通知其他用户该用户下线
      socket.broadcast.emit('user-left', { username: user });
      console.log(`用户 ${user} (${socket.id}) 断开连接`);
      break;
    }
  }
}

// 处理 Offer
function handleOffer(socket, data) {
  const { targetUsername, offer } = data;
  const targetSocketId = onlineUsers.get(targetUsername);
  
  if (targetSocketId) {
    io.to(targetSocketId).emit('offer', { 
      fromUsername: data.fromUsername,
      offer
    });
    console.log(`转发 Offer 从 ${data.fromUsername} 到 ${targetUsername}`);
  } else {
    console.error(`目标用户 ${targetUsername} 不在线`);
    socket.emit('error', { message: '目标用户不在线' });
  }
}

// 处理 Answer
function handleAnswer(socket, data) {
  const { targetUsername, answer } = data;
  const targetSocketId = onlineUsers.get(targetUsername);
  
  if (targetSocketId) {
    io.to(targetSocketId).emit('answer', { 
      fromUsername: data.fromUsername,
      answer
    });
    console.log(`转发 Answer 从 ${data.fromUsername} 到 ${targetUsername}`);
  } else {
    console.error(`目标用户 ${targetUsername} 不在线`);
    socket.emit('error', { message: '目标用户不在线' });
  }
}

// 处理 ICE Candidate
function handleIceCandidate(socket, data) {
  const { targetUsername, candidate } = data;
  const targetSocketId = onlineUsers.get(targetUsername);
  
  if (targetSocketId) {
    io.to(targetSocketId).emit('ice-candidate', { 
      fromUsername: data.fromUsername,
      candidate
    });
    console.log(`转发 ICE Candidate 从 ${data.fromUsername} 到 ${targetUsername}`);
  } else {
    console.error(`目标用户 ${targetUsername} 不在线`);
    socket.emit('error', { message: '目标用户不在线' });
  }
}

// 处理消息
function handleMessage(socket, data) {
  const { targetUsername, message } = data;
  const targetSocketId = onlineUsers.get(targetUsername);
  
  if (targetSocketId) {
    io.to(targetSocketId).emit('message', { 
      fromUsername: data.fromUsername,
      message
    });
    console.log(`转发消息从 ${data.fromUsername} 到 ${targetUsername}: ${message}`);
  } else {
    console.error(`目标用户 ${targetUsername} 不在线`);
    socket.emit('error', { message: '目标用户不在线' });
  }
}

// 启动服务器
const PORT = 3002;
server.listen(PORT, () => {
  console.log('信令服务器已启动，端口:', PORT);
});
