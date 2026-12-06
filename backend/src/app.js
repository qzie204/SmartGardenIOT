'use strict';

const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');
const { HttpError, positiveInteger, listFilters } = require('./validation');
const { AuthService, publicUser } = require('./auth-service');

function createApp(repository, garden, config) {
  const app = express();
  const auth = new AuthService(repository, config);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'upgrade-insecure-requests': null
      }
    },
    strictTransportSecurity: false
  }));
  app.use(express.json({ limit: '600kb' }));
  app.use('/api', function preventApiCaching(request, response, next) {
    response.set('Cache-Control', 'no-store');
    next();
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Quá nhiều yêu cầu đăng nhập/đăng ký. Thử lại sau 15 phút.'
    }
  });
  const controlLimiter = rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Gửi lệnh quá nhanh. Vui lòng chờ.'
    }
  });
  const api = express.Router();
  app.use('/api/v1', api);

  function sendData(response, data, status = 200) {
    const body = { success: true, data };
    response.status(status).json(body);
  }

  // Các điểm nhận dữ liệu nội bộ dùng khóa riêng lấy từ X-Internal-Key.
  function requireInternalKey(request, response, next) {
    const suppliedKey = request.get('X-Internal-Key') || '';
    const supplied = Buffer.from(suppliedKey);
    const expected = Buffer.from(config.internalKey);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new HttpError(401, 'Cần khóa API nội bộ.');
    }
    next();
  }

  // Các điểm dành cho web xác thực token rồi gắn người dùng vào request.
  async function requireLogin(request, response, next) {
    const header = request.get('Authorization') || '';
    if (!header.startsWith('Bearer ')) {
      throw new HttpError(401, 'Vui lòng đăng nhập.');
    }
    const token = header.slice('Bearer '.length);
    request.user = await auth.verify(token);
    next();
  }

  api.get('/health', async function health(request, response) {
    await repository.health();
    const storageDriver = config.storageDriver || 'mysql';
    const healthStatus = {
      database: 'connected',
      storage: storageDriver,
      mqtt: garden.brokerConnected
    };
    sendData(response, healthStatus);
  });

  api.post('/auth/register', authLimiter, async function register(request, response) {
    const registeredUser = await auth.register(request.body);
    sendData(response, registeredUser, 201);
  });

  api.post('/auth/login', authLimiter, async function login(request, response) {
    const session = await auth.login(request.body);
    sendData(response, session);
  });

  api.post('/auth/forgot', authLimiter, function forgotPassword() {
    throw new HttpError(501, 'Chưa cấu hình dịch vụ gửi email khôi phục mật khẩu. Liên hệ người quản trị.');
  });

  api.post('/sensors', requireInternalKey, async function ingestSensors(request, response) {
    const savedReadings = await garden.ingestSensors(request.body);
    sendData(response, savedReadings, 201);
  });

  // Đưa xác nhận qua HTTP vào cùng luồng xử lý với phản hồi nhận qua MQTT.
  api.patch('/devices/status', requireInternalKey, async function confirmStatus(request, response) {
    const entries = garden.validateControl(request.body);
    let matched = false;
    for (const [key, action] of entries) {
      const acknowledgement = key + '_' + action + '_ok';
      const accepted = await garden.receiveResponse(acknowledgement);
      if (accepted) {
        matched = true;
      }
    }
    if (!matched) {
      throw new HttpError(409, 'Không có lệnh đang chờ khớp với phản hồi.');
    }
    const snapshot = await garden.deviceSnapshot();
    sendData(response, snapshot);
  });

  // Thứ tự khai báo quan trọng. Các route dưới dòng này yêu cầu đăng nhập.
  api.use(requireLogin);

  api.post('/auth/logout', async function logout(request, response) {
    await repository.invalidateTokens(request.user.id);
    garden.emit('revoke', request.user.id);
    sendData(response, { message: 'Đã đăng xuất tất cả phiên của tài khoản.' });
  });

  api.get('/users/me', function userProfile(request, response) {
    const profile = publicUser(request.user);
    sendData(response, profile);
  });

  api.put('/profile', async function updateProfile(request, response) {
    const updatedProfile = await auth.updateProfile(request.user, request.body);
    sendData(response, updatedProfile);
  });

  api.patch('/profile/password', async function changePassword(request, response) {
    await auth.changePassword(request.user, request.body);
    garden.emit('revoke', request.user.id);
    sendData(response, { message: 'Đã đổi mật khẩu. Vui lòng đăng nhập lại.' });
  });

  api.get('/sensors/latest', async function latestSensors(request, response) {
    const limit = positiveInteger(request.query.limit, 15, 100);
    const readings = await repository.latestReadings(limit);
    sendData(response, readings);
  });

  api.get('/sensors', async function listSensors(request, response) {
    const filters = listFilters(request.query, 'sensors');
    const readingsPage = await repository.listReadings(filters);
    sendData(response, readingsPage);
  });

  api.get('/devices', async function listDevices(request, response) {
    const snapshot = await garden.deviceSnapshot();
    sendData(response, snapshot);
  });

  api.post('/devices/control', controlLimiter, async function controlDevices(request, response) {
    // garden.control chờ kết quả cuối của các lệnh đã gửi trước khi trả lời trình duyệt.
    const commands = await garden.control(request.body, request.user);
    let status = 200;
    const lastCommand = commands.at(-1);
    const commandSucceeded = lastCommand.result === 'success';
    if (lastCommand.result === 'timeout') {
      status = 504;
    } else if (!commandSucceeded) {
      status = 503;
    }
    const body = {
      success: commandSucceeded,
      data: commands,
      error: lastCommand.reason
    };
    response.status(status).json(body);
  });

  api.get('/actions', async function listActions(request, response) {
    const filters = listFilters(request.query, 'actions');
    const commandsPage = await repository.listCommands(filters);
    sendData(response, commandsPage);
  });

  const root = path.resolve(__dirname, '../..');
  for (const directory of ['js', 'css', 'assets']) {
    const assetRoute = '/' + directory;
    const directoryPath = path.join(root, directory);
    const serveAssets = express.static(directoryPath, { dotfiles: 'deny' });
    app.use(assetRoute, serveAssets);
  }
  app.get('/', function serveFrontend(request, response) {
    response.sendFile(path.join(root, 'index.html'));
  });
  app.use(function notFound(request, response) {
    response.status(404).json({ success: false, error: 'Không tìm thấy đường dẫn.' });
  });
  app.use(function handleError(error, request, response, next) {
    if (response.headersSent) {
      return next(error);
    }
    let status = error.status || 500;
    let message = error.message;
    if (status >= 500 && !(error instanceof HttpError)) {
      // Giữ chi tiết lỗi hệ thống trong log backend. Trình duyệt nhận thông báo chung.
      status = 503;
      message = 'Dịch vụ chưa sẵn sàng. Kiểm tra bộ lưu trữ và nhật ký backend.';
      console.error('API:', error.code || error.message);
    }
    if (error.type === 'entity.parse.failed') {
      message = 'JSON không hợp lệ.';
    }
    response.status(status).json({ success: false, error: message });
  });
  return { app, auth };
}

module.exports = { createApp };
