/* REST API và WebSocket. CO2 mô phỏng do backend cung cấp; lệnh phải có xác nhận thật. */
(function () {
  const listeners = {};
  let token = SG.storage.get('sg_token');
  if (!token) {
    token = SG.storage.get('sg_token', 'sessionStorage') || '';
  }
  let currentUser = null;
  let socket = null;
  let reconnectTimer = null;
  let sending = false;
  // Các bộ đếm giúp biết lần tải HTTP đã cũ hay đã có dữ liệu WebSocket mới hơn.
  let liveRevision = 0;
  let refreshNumber = 0;
  let statusRevision = 0;
  const completed = new Set();
  // Dashboard, trang dữ liệu và lịch sử cùng đọc từ trạng thái này.
  const state = SG.state = {
    ready: false,
    online: false,
    busy: false,
    updated: 0,
    readings: [],
    commands: [],
    user: null,
    dev: {
      light: { on: false, known: false, pending: false },
      pump: { on: false, known: false, pending: false },
      dt1: { on: false, known: false, pending: false },
      dt2: { on: false, known: false, pending: false }
    }
  };

  SG.on = function subscribe(event, callback) {
    if (!listeners[event]) {
      listeners[event] = [];
    }
    listeners[event].push(callback);
  };

  SG.emit = function emit(event, payload) {
    if (!listeners[event]) {
      return;
    }
    for (const callback of listeners[event]) {
      callback(payload);
    }
  };

  function clearSession() {
    token = '';
    currentUser = null;
    clearTimeout(reconnectTimer);
    SG.storage.remove('sg_token');
    SG.storage.remove('sg_token', 'sessionStorage');
    if (socket) {
      socket.close();
      socket = null;
    }
    state.online = false;
  }

  async function request(path, method = 'GET', body) {
    // Gắn token vào các yêu cầu sau đăng nhập. Chỉ mã hóa JSON khi có body.
    const headers = {};
    if (token) {
      headers.Authorization = 'Bearer ' + token;
    }
    const options = { method, headers, signal: AbortSignal.timeout(30000) };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const url = '/api/v1' + path;
    let response;
    try {
      response = await fetch(url, options);
    } catch (_) {
      throw new Error('Không kết nối được backend. Hãy chạy npm start và mở http://localhost:8080.');
    }
    let result;
    try {
      result = await response.json();
    } catch (_) {
      throw new Error('Phản hồi không phải JSON. Hãy mở trang qua backend ở cổng 8080.');
    }
    if (!response.ok) {
      // Giữ mã HTTP và dữ liệu lỗi để chỗ gọi có thể xử lý riêng từng trường hợp.
      const error = new Error(result.error || 'Yêu cầu chưa thực hiện được.');
      error.status = response.status;
      error.data = result.data;
      if (response.status === 401 && token && path !== '/auth/login') {
        clearSession();
        SG.emit('expired');
      }
      throw error;
    }
    return result.data;
  }

  function updateStatus(status) {
    state.online = status.online;
    state.busy = status.busy;
    state.updated = status.lastSensorAt;
    SG.emit('status');
  }

  function updateDevices(snapshot) {
    for (const device of snapshot.devices) {
      const item = state.dev[device.device_key];
      if (!item) {
        continue;
      }
      // null biểu thị backend chưa xác nhận được trạng thái hiện tại của thiết bị.
      item.on = device.current_status === 'on';
      item.known = device.current_status !== null;
      item.pending = device.pending;
    }
    updateStatus(snapshot.status);
  }

  function updateReadings(readings) {
    // HTTP và WebSocket có thể trả cùng bản ghi. Map chỉ giữ một mục cho mỗi ID.
    const readingsById = new Map();
    const combinedReadings = [...readings, ...state.readings];
    for (const reading of combinedReadings) {
      readingsById.set(reading.id, reading);
    }
    const uniqueReadings = Array.from(readingsById.values());
    uniqueReadings.sort(function newestFirst(left, right) {
      const timeDifference = right.ts - left.ts;
      if (timeDifference) {
        return timeDifference;
      }
      return right.id - left.id;
    });
    const maximumReadings = SG.CHART_POINT_LIMIT * SG.TYPES.length;
    state.readings = uniqueReadings.slice(0, maximumReadings);
    state.ready = true;
    SG.emit('data');
  }

  function updateCommand(command, notify = true) {
    const index = state.commands.findIndex(function sameCommand(item) {
      return item.id === command.id;
    });
    if (index >= 0) {
      state.commands[index] = command;
    } else {
      state.commands.push(command);
    }
    state.commands.sort(function newestFirst(left, right) {
      return right.id - left.id;
    });
    state.commands = state.commands.slice(0, 100);
    const device = state.dev[command.device];
    device.pending = command.result === 'pending';
    // Kết quả success nghĩa là backend đã nhận xác nhận khớp với lệnh đang chờ.
    if (command.result === 'success') {
      device.on = command.action === 'on';
      device.known = true;
    } else if (command.result !== 'pending') {
      device.known = false;
    }
    SG.emit('cmd');
    // Kết quả có thể về qua HTTP lẫn WebSocket. Mỗi ID chỉ hiện thông báo một lần.
    if (notify && command.result !== 'pending' && !completed.has(command.id)) {
      completed.add(command.id);
      if (completed.size > 500) {
        const completedIds = completed.values();
        const oldestCompletedId = completedIds.next().value;
        completed.delete(oldestCompletedId);
      }
      SG.emit('complete', command);
    }
  }

  async function refresh() {
    refreshNumber += 1;
    const currentRefresh = refreshNumber;
    const revisionAtStart = liveRevision;
    const statusAtStart = statusRevision;
    // Tải song song dữ liệu ban đầu cho biểu đồ, công tắc và lịch sử gần nhất.
    const readingsRequest = request('/sensors/latest?limit=15');
    const devicesRequest = request('/devices');
    const commandsRequest = request('/actions?limit=20');
    const [readings, devices, commands] = await Promise.all([
      readingsRequest,
      devicesRequest,
      commandsRequest
    ]);
    if (currentRefresh !== refreshNumber) {
      return;
    }
    updateReadings(readings);
    // Không để snapshot HTTP cũ ghi đè trạng thái vừa nhận qua WebSocket.
    if (revisionAtStart !== liveRevision) {
      return;
    }
    if (statusAtStart !== statusRevision) {
      // Vẫn lấy danh sách thiết bị qua HTTP nhưng giữ trạng thái kết nối mới hơn.
      devices.status = {
        online: state.online,
        busy: state.busy,
        lastSensorAt: state.updated
      };
    }
    updateDevices(devices);
    // Snapshot chỉ dựng lịch sử; không phát thông báo cho lệnh cũ.
    state.commands = commands.items;
    SG.emit('cmd');
  }

  function connectSocket() {
    if (!token || socket) {
      return;
    }
    let protocol = 'ws:';
    if (location.protocol === 'https:') {
      protocol = 'wss:';
    }
    const socketUrl = protocol + '//' + location.host + '/ws';
    const connection = new WebSocket(socketUrl);
    socket = connection;
    connection.onopen = function authenticateSocket() {
      const authMessage = { type: 'auth', token };
      const authJson = JSON.stringify(authMessage);
      connection.send(authJson);
    };
    connection.onmessage = function receiveEvent(event) {
      // WebSocket gửi chuỗi JSON. Sau khi parse, type chọn luồng xử lý và data là nội dung.
      const messageJson = event.data;
      const message = JSON.parse(messageJson);
      const messageType = message.type;
      const messageData = message.data;
      if (messageType === 'command' || messageType === 'devices') {
        liveRevision += 1;
      }
      if (messageType === 'status') {
        statusRevision += 1;
      }
      if (messageType === 'ready') {
        updateStatus(messageData);
        refresh().catch(function refreshFailed(error) {
          SG.toast(error.message, 'error');
        });
      } else if (messageType === 'sensors') {
        updateReadings(messageData);
      } else if (messageType === 'command') {
        updateCommand(messageData);
      } else if (messageType === 'devices') {
        updateDevices(messageData);
      } else if (messageType === 'status') {
        updateStatus(messageData);
      }
    };
    connection.onclose = function reconnect(event) {
      if (socket !== connection) {
        return;
      }
      socket = null;
      state.online = false;
      SG.emit('status');
      if (event.code === 4401) {
        clearSession();
        SG.emit('expired');
        return;
      }
      if (token) {
        reconnectTimer = setTimeout(connectSocket, 3000);
      }
    };
  }

  async function login(username, password, remember) {
    const result = await request('/auth/login', 'POST', { username, password });
    clearSession();
    token = result.token;
    currentUser = result.user;
    let storage = 'sessionStorage';
    if (remember) {
      storage = 'localStorage';
    }
    SG.storage.set('sg_token', token, storage);
    state.readings = [];
    state.commands = [];
    completed.clear();
    await refresh();
    connectSocket();
    return result;
  }

  async function restore() {
    if (!token) {
      return null;
    }
    currentUser = await request('/users/me');
    await refresh();
    connectSocket();
    return currentUser;
  }

  async function send(device) {
    const deviceState = state.dev[device];
    if (!state.online || state.busy || sending || !deviceState) {
      return;
    }
    sending = true;
    state.busy = true;
    deviceState.pending = true;
    SG.emit('status');
    // Mã nút trên web có thể khác khóa lệnh của API, ví dụ pump dùng led1.
    const controlKey = SG.DEV[device].controlKey;
    let action = 'on';
    if (deviceState.on && deviceState.known) {
      action = 'off';
    }
    const controlBody = { [controlKey]: action };
    try {
      const commands = await request('/devices/control', 'POST', controlBody);
      for (const command of commands) {
        updateCommand(command);
      }
    } catch (error) {
      if (Array.isArray(error.data)) {
        // Lỗi điều khiển có thể kèm bản ghi failed hoặc timeout để cập nhật lịch sử.
        for (const command of error.data) {
          updateCommand(command);
        }
      } else {
        SG.toast(error.message, 'error');
      }
    } finally {
      // Dù thành công hay lỗi, bỏ trạng thái chờ cục bộ và đọc lại trạng thái từ backend.
      sending = false;
      deviceState.pending = false;
      try {
        const deviceSnapshot = await request('/devices');
        updateDevices(deviceSnapshot);
      } catch (_) {
        state.online = false;
        SG.emit('status');
      }
    }
  }

  SG.api = {
    login,
    restore,
    refresh,
    send,
    request,
    userInfo() {
      if (currentUser) {
        return currentUser.profile;
      }
      return {};
    },
    register(body) {
      return request('/auth/register', 'POST', body);
    },
    forgot(value) {
      return request('/auth/forgot', 'POST', { account: value });
    },
    async saveProfile(profile) {
      currentUser = await request('/profile', 'PUT', profile);
      return currentUser.profile;
    },
    async logout() {
      try {
        await request('/auth/logout', 'POST');
      } finally {
        clearSession();
      }
    }
  };
})();
