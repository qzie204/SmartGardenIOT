'use strict';

const { WebSocketServer, WebSocket } = require('ws');

function attachWebSocket(server, auth, garden) {
  const sockets = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 8192
  });

  sockets.on('connection', function onConnection(socket) {
    let authenticating = false;
    let sessionDeadline = null;
    // Trình duyệt phải gửi gói auth có token trong 5 giây đầu.
    const deadline = setTimeout(function requireAuthentication() {
      socket.close(4401, 'Authentication required');
    }, 5000);
    socket.on('error', function ignoreClosedSocket() {
      // Sự kiện close chịu trách nhiệm dọn tài nguyên của socket.
    });
    socket.on('close', function cleanupSocket() {
      clearTimeout(deadline);
      clearTimeout(sessionDeadline);
    });
    socket.on('message', async function authenticate(payload) {
      if (socket.user || authenticating) {
        return;
      }
      authenticating = true;
      try {
        const messageJson = payload.toString();
        const message = JSON.parse(messageJson);
        if (message.type !== 'auth' || typeof message.token !== 'string') {
          throw new Error('Authentication required');
        }
        socket.user = await auth.verify(message.token);
        socket.token = message.token;
        clearTimeout(deadline);
        // Đóng kênh WebSocket khi phiên đăng nhập hết hạn, kể cả lúc kênh đang mở.
        const remainingSessionMs = socket.user.sessionExpiresAt - Date.now();
        const expiryDelayMs = Math.max(1, remainingSessionMs);
        sessionDeadline = setTimeout(function expireSession() {
          socket.close(4401, 'Session expired');
        }, expiryDelayMs);

        const status = garden.status();
        // Gói ready báo xác thực thành công và gửi kèm trạng thái hiện tại.
        const readyMessage = { type: 'ready', data: status };
        const readyJson = JSON.stringify(readyMessage);
        socket.send(readyJson);
      } catch (_) {
        socket.close(4401, 'Invalid session');
      }
    });
  });

  function broadcast(type, data) {
    const event = { type, data };
    const messageJson = JSON.stringify(event);
    for (const socket of sockets.clients) {
      if (!socket.user || socket.readyState !== WebSocket.OPEN) {
        continue;
      }
      // Ngắt kết nối quá chậm để hàng đợi gửi không chiếm bộ nhớ liên tục.
      if (socket.bufferedAmount > 1024 * 1024) {
        socket.terminate();
      } else {
        socket.send(messageJson);
      }
    }
  }

  const handlers = [];
  for (const type of ['sensors', 'command', 'devices', 'status']) {
    const handler = function forwardEvent(data) {
      broadcast(type, data);
    };
    garden.on(type, handler);
    handlers.push([type, handler]);
  }

  function revokeUser(userId) {
    for (const socket of sockets.clients) {
      if (socket.user && socket.user.id === userId) {
        socket.close(4401, 'Session revoked');
      }
    }
  }
  garden.on('revoke', revokeUser);

  // Kiểm tra token định kỳ để phát hiện cả phiên bị thu hồi trước lúc hết hạn.
  const heartbeat = setInterval(async function checkSessions() {
    for (const socket of sockets.clients) {
      if (!socket.user) {
        continue;
      }
      try {
        await auth.verify(socket.token);
        socket.ping();
      } catch (_) {
        socket.close(4401, 'Session expired');
      }
    }
  }, 30000);
  heartbeat.unref();

  return function closeWebSocket() {
    clearInterval(heartbeat);
    for (const [type, handler] of handlers) {
      garden.off(type, handler);
    }
    garden.off('revoke', revokeUser);
    for (const socket of sockets.clients) {
      socket.terminate();
    }
    sockets.close();
  };
}

module.exports = { attachWebSocket };
