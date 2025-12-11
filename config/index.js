const config = {
  stunServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
  // JWT密钥，用于令牌生成和验证
  jwtSecret: 'p2p-secret-key',
  // 存储已登录用户信息，用于防止重复登录
  loggedInUsers: new Map(),
};

module.exports = config;