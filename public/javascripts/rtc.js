// P2P 通信封装类
class P2PCommunication {
  constructor(signalingUrl, username, token, options = {}) {
    this.username = username;
    this.token = token;
    this.peerConnections = new Map(); // username -> RTCPeerConnection
    this.dataChannels = new Map(); // username -> RTCDataChannel
    this.mediaStreams = new Map(); // username -> { video: MediaStream, audio: MediaStream }

    // socket.io URL 不需要 ws:// 前缀，只需要主机名和端口
    this.signalingUrl = signalingUrl.replace("ws://", "").replace("wss://", "");
    this.socket = null;
    this.isConnected = false;

    // 心跳检测配置
    this.heartbeatConfig = {
      interval: options.heartbeatInterval || 30000, // 默认30秒发送一次心跳
      timeout: options.heartbeatTimeout || 10000, // 默认10秒超时
      retryLimit: options.heartbeatRetryLimit || 3, // 心跳失败重试次数
      ...options.heartbeatConfig
    };

    // 心跳状态
    this.heartbeatState = {
      timer: null, // 心跳发送定时器
      timeoutTimer: null, // 心跳超时定时器
      retryCount: 0, // 当前心跳重试次数
      lastHeartbeat: null // 上次发送心跳的时间
    };

    // 回调函数
    this.onMessageReceived = null;
    this.onConnectionStatusChange = null;
    this.onUserJoined = null;
    this.onUserLeft = null;
    this.onOnlineUsers = null;
    this.onFileProgress = null;
    this.onFileReceived = null;
    this.onStreamReceived = null;

    this.init();
  }

  // 初始化 P2P 通信
  init() {
    // 创建 Socket.IO 连接到信令服务器
    this.socket = io(this.signalingUrl);

    this.socket.on("connect", () => {
      console.log("信令服务器连接成功");
      this.notifyConnectionStatus("connected");
      // 登录到信令服务器，传递token
      this.socket.emit("login", { username: this.username, token: this.token });
      // 启动心跳检测
      this.startHeartbeat();
    });

    this.socket.on("disconnect", () => {
      console.log("信令服务器连接关闭");
      this.notifyConnectionStatus("disconnected");
      // 关闭所有 P2P 连接
      this.closeAllConnections();
      // 停止心跳检测
      this.stopHeartbeat();
    });

    this.socket.on("connect_error", (error) => {
      console.error("信令服务器连接错误:", error);
      this.notifyConnectionStatus("error");
      // 停止心跳检测
      this.stopHeartbeat();
    });

    // 监听心跳响应
    this.socket.on("heartbeat-ack", () => {
      this.handleHeartbeatAck();
    });

    // 信令消息处理
    this.socket.on("login-error", (data) => {
      console.error("登录错误:", data.message);
      this.notifyConnectionStatus("login-error", data.message);
    });

    this.socket.on("online-users", (data) => {
      console.log("在线用户:", data.users);
      if (this.onOnlineUsers) {
        this.onOnlineUsers(data.users);
      }
    });

    this.socket.on("user-joined", (data) => {
      console.log("用户加入:", data.username);
      if (this.onUserJoined) {
        this.onUserJoined(data.username);
      }
    });

    this.socket.on("user-left", (data) => {
      console.log("用户离开:", data.username);
      if (this.onUserLeft) {
        this.onUserLeft(data.username);
      }
      // 关闭与该用户的连接
      this.closeConnection(data.username);
    });

    this.socket.on("offer", (data) => {
      this.handleOffer(data);
    });

    this.socket.on("answer", (data) => {
      this.handleAnswer(data);
    });

    this.socket.on("ice-candidate", (data) => {
      this.handleIceCandidate(data);
    });

    this.socket.on("message", (data) => {
      this.handleSignalingMessage(data);
    });

    this.socket.on("error", (data) => {
      console.error("信令服务器错误:", data);
      this.notifyConnectionStatus("error");
    });
  }

  // 创建 P2P 连接
  async createConnection(targetUsername, options = {}) {
    if (this.peerConnections.has(targetUsername)) {
      console.log(`已经与 ${targetUsername} 建立了连接`);
      return;
    }

    // 创建 PeerConnection
    const peerConnection = this.createPeerConnection(targetUsername, options);
    this.peerConnections.set(targetUsername, peerConnection);

    // 创建数据通道
    const dataChannel = this.createDataChannel(peerConnection, targetUsername);
    this.dataChannels.set(targetUsername, dataChannel);

    // 如果需要音视频
    if (options.video || options.audio) {
      await this.setupMediaStream(targetUsername, options);
    }

    // 创建 Offer
    await this.createOffer(targetUsername);
  }

  // 创建 PeerConnection
  createPeerConnection(targetUsername, options) {
    const configuration = {
      iceServers: window.stunServers || [
        { urls: "stun:stun.l.google.com:19302" },
      ],
      // 配置ICE策略
      iceTransportPolicy: "all", // 使用所有可用的传输方式
      iceCandidatePoolSize: 10, // 预先收集的ICE候选数量
    };

    const peerConnection = new RTCPeerConnection(configuration);

    // 监听 ICE 候选
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit("ice-candidate", {
          fromUsername: this.username,
          targetUsername: targetUsername,
          candidate: event.candidate,
        });
      }
    };

    // 监听连接状态变化
    peerConnection.onconnectionstatechange = () => {
      console.log(
        `与 ${targetUsername} 的连接状态:`,
        peerConnection.connectionState
      );
      this.notifyConnectionStatus(
        peerConnection.connectionState,
        targetUsername
      );

      if (
        peerConnection.connectionState === "disconnected" ||
        peerConnection.connectionState === "failed" ||
        peerConnection.connectionState === "closed"
      ) {
        this.closeConnection(targetUsername);

        // 如果连接失败，尝试重新建立连接（最多重试3次）
        if (
          this.connectionRetries &&
          !this.connectionRetries.has(targetUsername)
        ) {
          this.connectionRetries.set(targetUsername, 0);
        } else if (!this.connectionRetries) {
          this.connectionRetries = new Map();
          this.connectionRetries.set(targetUsername, 0);
        }

        const retryCount = this.connectionRetries.get(targetUsername);
        if (retryCount < 3) {
          console.log(
            `尝试重新连接到 ${targetUsername} (重试 ${retryCount + 1}/3)`
          );
          this.connectionRetries.set(targetUsername, retryCount + 1);

          // 延迟1秒后重新建立连接
          setTimeout(() => {
            this.createConnection(targetUsername, options);
          }, 1000);
        }
      }
    };

    // 监听数据通道
    peerConnection.ondatachannel = (event) => {
      console.log(`接收到来自 ${targetUsername} 的数据通道`);
      const dataChannel = event.channel;
      this.dataChannels.set(targetUsername, dataChannel);
      this.setupDataChannel(dataChannel, targetUsername);
    };

    // 监听媒体流
    peerConnection.ontrack = (event) => {
      console.log(`接收到来自 ${targetUsername} 的媒体流`);
      const stream = event.streams[0];

      if (!this.mediaStreams.has(targetUsername)) {
        this.mediaStreams.set(targetUsername, { video: null, audio: null });
      }

      const streams = this.mediaStreams.get(targetUsername);
      const track = event.track;

      if (track.kind === "video") {
        streams.video = stream;
      } else if (track.kind === "audio") {
        streams.audio = stream;
      }

      if (this.onStreamReceived) {
        this.onStreamReceived(targetUsername, track.kind, stream);
      }
    };

    return peerConnection;
  }

  // 创建数据通道
  createDataChannel(peerConnection, targetUsername) {
    const dataChannel = peerConnection.createDataChannel("chat", {
      ordered: true,
      maxRetransmits: 10,
    });
    this.setupDataChannel(dataChannel, targetUsername);
    return dataChannel;
  }

  // 设置数据通道
  setupDataChannel(dataChannel, targetUsername) {
    dataChannel.onopen = () => {
      console.log(`与 ${targetUsername} 的数据通道已建立`);
      this.notifyConnectionStatus("connected", targetUsername);
    };

    dataChannel.onmessage = (event) => {
      console.log(event);
      try {
        const data = JSON.parse(event.data);
        this.handleDataMessage(data, targetUsername);
      } catch (e) {
        console.error("解析消息失败:", e);
      }
    };

    dataChannel.onclose = () => {
      console.log(`与 ${targetUsername} 的数据通道已关闭`);
      this.notifyConnectionStatus("disconnected", targetUsername);
    };

    dataChannel.onerror = (error) => {
      console.error(`与 ${targetUsername} 的数据通道错误:`, error);
      this.notifyConnectionStatus("error", targetUsername);
    };
  }

  // 设置媒体流
  async setupMediaStream(targetUsername, options) {
    try {
      const constraints = {
        video: options.video ? { width: 640, height: 480 } : false,
        audio: options.audio,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);

      // 将流添加到 PeerConnection
      const peerConnection = this.peerConnections.get(targetUsername);
      stream.getTracks().forEach((track) => {
        peerConnection.addTrack(track, stream);
      });

      console.log(`已添加本地媒体流到 ${targetUsername}`);
      return stream;
    } catch (error) {
      console.error("获取媒体流失败:", error);
      throw error;
    }
  }

  // 发送文本消息
  sendMessage(targetUsername, message) {
    this.sendData(targetUsername, {
      type: "message",
      content: message,
      timestamp: Date.now(),
    });
  }

  // 发送文件
  sendFile(targetUsername, file) {
    let dataChannel = this.dataChannels.get(targetUsername);
    if (!dataChannel || dataChannel.readyState !== "open") {
      // 如果数据通道未建立，尝试创建连接
      console.log("数据通道未建立，正在创建连接...");
      this.createConnection(targetUsername, { audio: false, video: false })
        .then(() => {
          // 等待连接建立后再发送文件
          setTimeout(() => {
            this.sendFile(targetUsername, file);
          }, 1000);
        })
        .catch((error) => {
          console.error("创建连接失败:", error);
        });
      return;
    }

    const chunkSize = 16384; // 16KB 块
    let offset = 0;
    let isSending = true; // 标记是否正在发送

    // 发送文件元数据
    this.sendData(targetUsername, {
      type: "file-meta",
      filename: file.name,
      size: file.size,
      fileType: file.type,
      timestamp: Date.now(),
    });

    // 创建文件读取器
    const reader = new FileReader();

    // 监听数据通道关闭事件
    const onDataChannelClose = () => {
      isSending = false;
      console.log("数据通道关闭，停止文件发送");
    };

    // 监听数据通道错误事件
    const onDataChannelError = (error) => {
      isSending = false;
      console.log("数据通道错误，停止文件发送:", error);
    };

    // 添加事件监听器
    dataChannel.addEventListener("close", onDataChannelClose);
    dataChannel.addEventListener("error", onDataChannelError);

    reader.onload = (event) => {
      // 检查是否仍在发送
      if (!isSending) {
        console.log("文件发送已中断");
        // 移除事件监听器
        dataChannel.removeEventListener("close", onDataChannelClose);
        dataChannel.removeEventListener("error", onDataChannelError);
        return;
      }

      const chunk = event.target.result;

      // 检查数据通道状态
      if (!dataChannel || dataChannel.readyState !== "open") {
        isSending = false;
        console.log("数据通道已关闭，停止文件发送");
        // 移除事件监听器
        dataChannel.removeEventListener("close", onDataChannelClose);
        dataChannel.removeEventListener("error", onDataChannelError);
        return;
      }

      try {
        this.sendData(targetUsername, {
          type: "file-chunk",
          data: chunk,
          offset: offset,
          filename: file.name,
        });

        offset += chunk.byteLength;

        // 报告进度
        if (this.onFileProgress) {
          this.onFileProgress(
            targetUsername,
            file.name,
            (offset / file.size) * 100
          );
        }

        // 继续读取下一块
        if (offset < file.size && isSending) {
          readNextChunk();
        } else {
          // 文件发送完成或已中断
          if (isSending) {
            this.sendData(targetUsername, {
              type: "file-complete",
              filename: file.name,
              timestamp: Date.now(),
            });
          }
          // 移除事件监听器
          dataChannel.removeEventListener("close", onDataChannelClose);
          dataChannel.removeEventListener("error", onDataChannelError);
        }
      } catch (error) {
        isSending = false;
        console.error("发送文件块时出错:", error);
        // 移除事件监听器
        dataChannel.removeEventListener("close", onDataChannelClose);
        dataChannel.removeEventListener("error", onDataChannelError);
      }
    };

    reader.onerror = (error) => {
      isSending = false;
      console.error("文件读取错误:", error);
      // 移除事件监听器
      dataChannel.removeEventListener("close", onDataChannelClose);
      dataChannel.removeEventListener("error", onDataChannelError);
    };

    function readNextChunk() {
      const end = Math.min(offset + chunkSize, file.size);
      const slice = file.slice(offset, end);
      reader.readAsArrayBuffer(slice);
    }

    // 开始读取文件
    readNextChunk();
  }

  // 发送数据
  sendData(targetUsername, data) {
    const dataChannel = this.dataChannels.get(targetUsername);
    if (dataChannel && dataChannel.readyState === "open") {
      dataChannel.send(JSON.stringify(data));
    } else {
      console.error(`与 ${targetUsername} 的数据通道未建立或已关闭`);
      this.notifyConnectionStatus("error", targetUsername);
    }
  }

  // 处理数据消息
  handleDataMessage(data, targetUsername) {
    switch (data.type) {
      case "message":
        if (this.onMessageReceived) {
          this.onMessageReceived(targetUsername, data.content, "text");
        }
        break;
      case "file-meta":
        this.startFileReceiving(targetUsername, data);
        break;
      case "file-chunk":
        this.receiveFileChunk(targetUsername, data);
        break;
      case "file-complete":
        this.completeFileReceiving(targetUsername, data);
        break;
      default:
        console.log("未知消息类型:", data.type);
    }
  }

  // 开始接收文件
  startFileReceiving(targetUsername, fileMeta) {
    if (!this.receivingFiles) {
      this.receivingFiles = new Map();
    }

    this.receivingFiles.set(fileMeta.filename, {
      ...fileMeta,
      chunks: new Map(),
      receivedSize: 0,
      sender: targetUsername, // 记录文件发送者
    });
  }

  // 接收文件块
  receiveFileChunk(targetUsername, chunkData) {
    if (!this.receivingFiles || !this.receivingFiles.has(chunkData.filename)) {
      console.error("未找到对应的文件元数据");
      return;
    }

    const fileData = this.receivingFiles.get(chunkData.filename);
    fileData.chunks.set(chunkData.offset, chunkData.data);
    fileData.receivedSize += chunkData.data.byteLength;

    // 报告进度
    if (this.onFileProgress) {
      const progress = (fileData.receivedSize / fileData.size) * 100;
      this.onFileProgress(targetUsername, fileData.filename, progress);
    }
  }

  // 完成文件接收
  completeFileReceiving(targetUsername, fileData) {
    if (!this.receivingFiles || !this.receivingFiles.has(fileData.filename)) {
      console.error("未找到对应的文件数据");
      return;
    }

    const receivedFile = this.receivingFiles.get(fileData.filename);

    // 合并文件块
    const fileBlob = new Blob(
      Array.from(receivedFile.chunks.entries())
        .sort((a, b) => a[0] - b[0])
        .map((entry) => entry[1]),
      { type: receivedFile.type }
    );

    // 创建文件对象
    const file = new File([fileBlob], receivedFile.filename, {
      type: receivedFile.fileType,
      lastModified: Date.now(),
    });

    // 通知文件接收完成
    if (this.onFileReceived) {
      this.onFileReceived(targetUsername, file);
    }

    // 清理临时数据
    this.receivingFiles.delete(fileData.filename);
  }

  // 创建 Offer
  async createOffer(targetUsername) {
    const peerConnection = this.peerConnections.get(targetUsername);
    if (!peerConnection) {
      console.error(`未找到与 ${targetUsername} 的 PeerConnection`);
      return;
    }

    try {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      this.socket.emit("offer", {
        fromUsername: this.username,
        targetUsername: targetUsername,
        offer: offer,
      });

      console.log(`Offer 已发送给 ${targetUsername}`);
    } catch (error) {
      console.error(`创建 Offer 失败 (${targetUsername}):`, error);
    }
  }

  // 处理 Offer
  async handleOffer(data) {
    const { fromUsername, offer } = data;

    // 创建 PeerConnection
    if (!this.peerConnections.has(fromUsername)) {
      const peerConnection = this.createPeerConnection(fromUsername, {
        video: false,
        audio: false,
      });
      this.peerConnections.set(fromUsername, peerConnection);
    }

    const peerConnection = this.peerConnections.get(fromUsername);

    try {
      await peerConnection.setRemoteDescription(
        new RTCSessionDescription(offer)
      );
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      this.socket.emit("answer", {
        fromUsername: this.username,
        targetUsername: fromUsername,
        answer: answer,
      });

      console.log(`Answer 已发送给 ${fromUsername}`);
    } catch (error) {
      console.error(`处理 Offer 失败 (${fromUsername}):`, error);
    }
  }

  // 处理 Answer
  async handleAnswer(data) {
    const { fromUsername, answer } = data;

    const peerConnection = this.peerConnections.get(fromUsername);
    if (!peerConnection) {
      console.error(`未找到与 ${fromUsername} 的 PeerConnection`);
      return;
    }

    try {
      await peerConnection.setRemoteDescription(
        new RTCSessionDescription(answer)
      );
      console.log(`Answer 已接收自 ${fromUsername}`);
    } catch (error) {
      console.error(`处理 Answer 失败 (${fromUsername}):`, error);
    }
  }

  // 处理 ICE 候选
  async handleIceCandidate(data) {
    const { fromUsername, candidate } = data;

    const peerConnection = this.peerConnections.get(fromUsername);
    if (!peerConnection) {
      console.error(`未找到与 ${fromUsername} 的 PeerConnection`);
      return;
    }

    try {
      await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      console.log(`ICE 候选已添加 (${fromUsername})`);
    } catch (error) {
      console.error(`处理 ICE 候选失败 (${fromUsername}):`, error);
    }
  }

  // 处理信令消息
  handleSignalingMessage(message) {
    // 这里处理其他信令消息
  }

  // 启动心跳检测
  startHeartbeat() {
    // 清除现有的定时器
    this.stopHeartbeat();

    // 重置心跳状态
    this.heartbeatState.retryCount = 0;
    this.heartbeatState.lastHeartbeat = null;

    // 设置心跳定时器
    this.heartbeatState.timer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatConfig.interval);

    console.log("心跳检测已启动，间隔:", this.heartbeatConfig.interval, "ms");
  }

  // 停止心跳检测
  stopHeartbeat() {
    if (this.heartbeatState.timer) {
      clearInterval(this.heartbeatState.timer);
      this.heartbeatState.timer = null;
    }

    if (this.heartbeatState.timeoutTimer) {
      clearTimeout(this.heartbeatState.timeoutTimer);
      this.heartbeatState.timeoutTimer = null;
    }

    console.log("心跳检测已停止");
  }

  // 发送心跳包
  sendHeartbeat() {
    if (!this.socket || !this.socket.connected) {
      return;
    }

    console.log("发送心跳包");
    this.heartbeatState.lastHeartbeat = Date.now();

    // 发送心跳
    this.socket.emit("heartbeat");

    // 设置超时定时器
    this.heartbeatState.timeoutTimer = setTimeout(() => {
      this.handleHeartbeatTimeout();
    }, this.heartbeatConfig.timeout);
  }

  // 处理心跳响应
  handleHeartbeatAck() {
    if (this.heartbeatState.timeoutTimer) {
      clearTimeout(this.heartbeatState.timeoutTimer);
      this.heartbeatState.timeoutTimer = null;
    }

    // 重置重试计数
    this.heartbeatState.retryCount = 0;
    console.log("收到心跳响应");
  }

  // 处理心跳超时
  handleHeartbeatTimeout() {
    this.heartbeatState.retryCount++;
    console.warn(`心跳超时 (${this.heartbeatState.retryCount}/${this.heartbeatConfig.retryLimit})`);

    // 如果超过重试限制，断开连接
    if (this.heartbeatState.retryCount >= this.heartbeatConfig.retryLimit) {
      console.error("心跳超时次数过多，断开连接");
      this.socket.disconnect();
      this.notifyConnectionStatus("heartbeat-failed");
      
      // 尝试重连
      this.attemptReconnect();
    } else {
      // 立即发送下一次心跳
      this.sendHeartbeat();
    }
  }

  // 尝试重连
  attemptReconnect() {
    // 如果已经在重连中，或者达到最大重连次数，直接返回
    if (this.reconnectState.isReconnecting || this.reconnectState.attemptCount >= this.reconnectConfig.maxAttempts) {
      return;
    }

    // 如果达到最大重连次数
    if (this.reconnectState.attemptCount >= this.reconnectConfig.maxAttempts) {
      console.error("达到最大重连尝试次数，停止重连");
      if (this.onReconnectFailed) {
        this.onReconnectFailed(this.reconnectState.attemptCount);
      }
      return;
    }

    this.reconnectState.isReconnecting = true;
    this.reconnectState.attemptCount++;

    // 计算重连延迟（添加随机抖动避免同时重连）
    const jitter = Math.random() * 0.5 * this.reconnectState.currentDelay;
    const delay = this.reconnectState.currentDelay + jitter;

    console.log(`准备尝试重连 (${this.reconnectState.attemptCount}/${this.reconnectConfig.maxAttempts})，延迟: ${Math.round(delay)}ms`);

    // 调用重连尝试回调
    if (this.onReconnectAttempt) {
      this.onReconnectAttempt(this.reconnectState.attemptCount, delay);
    }

    // 设置重连定时器
    this.reconnectState.timer = setTimeout(() => {
      console.log(`正在进行重连尝试 ${this.reconnectState.attemptCount}...`);
      
      // 尝试重新连接
      this.socket.connect();
      
      // 更新下一次重连延迟
      this.reconnectState.currentDelay = Math.min(
        this.reconnectState.currentDelay * this.reconnectConfig.backoffMultiplier,
        this.reconnectConfig.maxDelay
      );
      
      this.reconnectState.isReconnecting = false;
    }, delay);
  }

  // 重置重连状态
  resetReconnectState() {
    if (this.reconnectState.timer) {
      clearTimeout(this.reconnectState.timer);
      this.reconnectState.timer = null;
    }

    this.reconnectState.attemptCount = 0;
    this.reconnectState.currentDelay = this.reconnectConfig.initialDelay;
    this.reconnectState.isReconnecting = false;
  }

  // 设置重连回调
  setReconnectCallbacks(callbacks) {
    if (callbacks.onReconnectAttempt) {
      this.onReconnectAttempt = callbacks.onReconnectAttempt;
    }
    if (callbacks.onReconnectSuccess) {
      this.onReconnectSuccess = callbacks.onReconnectSuccess;
    }
    if (callbacks.onReconnectFailed) {
      this.onReconnectFailed = callbacks.onReconnectFailed;
    }
  }

  // 手动断开连接（不触发重连）
  disconnect() {
    this.resetReconnectState();
    this.socket.disconnect();
  }

  // 关闭与特定用户的连接
  closeConnection(targetUsername) {
    // 清理重试计数器
    if (this.connectionRetries && this.connectionRetries.has(targetUsername)) {
      this.connectionRetries.delete(targetUsername);
    }

    // 清理接收中的文件
    if (this.receivingFiles) {
      // 只删除与该用户相关的文件
      const filesToDelete = [];
      this.receivingFiles.forEach((fileData, filename) => {
        if (fileData.sender === targetUsername) {
          filesToDelete.push(filename);
        }
      });
      filesToDelete.forEach((filename) => {
        this.receivingFiles.delete(filename);
      });
    }

    // 关闭数据通道
    if (this.dataChannels.has(targetUsername)) {
      const dataChannel = this.dataChannels.get(targetUsername);
      // 检查数据通道是否真的存在且未关闭
      if (
        dataChannel &&
        (dataChannel.readyState === "open" ||
          dataChannel.readyState === "connecting")
      ) {
        try {
          dataChannel.close();
        } catch (error) {
          console.error(`关闭数据通道时出错:`, error);
        }
      }
      this.dataChannels.delete(targetUsername);
    }

    // 关闭 PeerConnection
    if (this.peerConnections.has(targetUsername)) {
      const peerConnection = this.peerConnections.get(targetUsername);
      // 检查 PeerConnection 是否真的存在且未关闭
      if (peerConnection && peerConnection.connectionState !== "closed") {
        try {
          peerConnection.close();
        } catch (error) {
          console.error(`关闭 PeerConnection 时出错:`, error);
        }
      }
      this.peerConnections.delete(targetUsername);
    }

    // 清理媒体流
    if (this.mediaStreams.has(targetUsername)) {
      const streams = this.mediaStreams.get(targetUsername);
      if (streams.video) {
        streams.video.getTracks().forEach((track) => track.stop());
      }
      if (streams.audio) {
        streams.audio.getTracks().forEach((track) => track.stop());
      }
      this.mediaStreams.delete(targetUsername);
    }

    console.log(`已关闭与 ${targetUsername} 的连接`);
  }

  // 关闭所有连接
  closeAllConnections() {
    Array.from(this.peerConnections.keys()).forEach((username) => {
      this.closeConnection(username);
    });
  }

  // 关闭 P2P 通信
  close() {
    this.closeAllConnections();
    if (this.socket) {
      this.socket.disconnect();
    }
    this.isConnected = false;
    this.notifyConnectionStatus("disconnected");
  }

  // 通知连接状态变化
  notifyConnectionStatus(status, targetUsername = null) {
    if (this.onConnectionStatusChange) {
      this.onConnectionStatusChange(status, targetUsername);
    }
  }

  // 设置文本消息接收回调
  setOnMessageReceived(callback) {
    this.onMessageReceived = callback;
  }

  // 设置连接状态变化回调
  setOnConnectionStatusChange(callback) {
    this.onConnectionStatusChange = callback;
  }

  // 设置用户加入回调
  setOnUserJoined(callback) {
    this.onUserJoined = callback;
  }

  // 设置用户离开回调
  setOnUserLeft(callback) {
    this.onUserLeft = callback;
  }

  // 设置在线用户回调
  setOnOnlineUsers(callback) {
    this.onOnlineUsers = callback;
  }

  // 设置文件进度回调
  setOnFileProgress(callback) {
    this.onFileProgress = callback;
  }

  // 设置文件接收回调
  setOnFileReceived(callback) {
    this.onFileReceived = callback;
  }

  // 设置流接收回调
  setOnStreamReceived(callback) {
    this.onStreamReceived = callback;
  }

  // 获取连接状态
  getConnectionStatus(targetUsername = null) {
    if (targetUsername) {
      return (
        this.peerConnections.has(targetUsername) &&
        this.peerConnections.get(targetUsername).connectionState === "connected"
      );
    }
    return this.isConnected;
  }

  // 获取在线用户连接
  getConnectedUsers() {
    return Array.from(this.peerConnections.keys());
  }
}

// 导出 P2PCommunication 类
if (typeof module !== "undefined" && module.exports) {
  module.exports = P2PCommunication;
} else {
  window.P2PCommunication = P2PCommunication;
}
