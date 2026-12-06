'use strict';

const { EventEmitter } = require('node:events');
const { HttpError, sensorValues, requireObject } = require('./validation');
const { DEVICE_KEYS } = require('./catalog');
const { randomInt } = require('node:crypto');

// Nối luồng MQTT với database. Phát sự kiện để WebSocket cập nhật trình duyệt.
class GardenService extends EventEmitter {
  constructor(repository, config) {
    super();
    this.repository = repository;
    this.config = config;
    this.transport = null;
    this.brokerConnected = false;
    this.lastSensorAt = 0;
    this.busy = false;
    this.pending = null;
    this.storageHealthy = true;
    this.closed = false;
    // Kiểm tra định kỳ để web thấy thiết bị offline kể cả khi mạch ngừng gửi dữ liệu.
    this.clock = setInterval(() => {
      const status = this.status();
      this.emit('status', status);
    }, 2000);
    this.clock.unref();
  }

  status() {
    const hasReceivedSensors = this.lastSensorAt > 0;
    let recentlySeen = false;
    if (hasReceivedSensors) {
      const timeSinceLastReading = Date.now() - this.lastSensorAt;
      recentlySeen = timeSinceLastReading < this.config.deviceOfflineMs;
    }
    // MQTT kết nối với broker chưa đủ. Mạch phải gửi số đo gần đây và backend phải sẵn sàng.
    const online = this.brokerConnected && recentlySeen && this.storageHealthy && !this.closed;
    return {
      online,
      brokerConnected: this.brokerConnected,
      lastSensorAt: this.lastSensorAt,
      busy: this.busy,
      lightUnit: 'DO',
      sensorIntervalMs: 2000
    };
  }

  async setBrokerConnected(connected) {
    this.brokerConnected = connected;
    if (!connected) {
      this.lastSensorAt = 0;
      await this.finishPending('failed', 'Mất kết nối MQTT; chưa xác định trạng thái thực của thiết bị.');
    }
    const status = this.status();
    this.emit('status', status);
  }

  async ingestSensors(body, measuredAt = new Date()) {
    const sensorReadings = sensorValues(body);
    // CO2 là dữ liệu mô phỏng, chỉ tạo khi nhận một gói cảm biến thật hợp lệ.
    // Lưu cùng mốc đo để Dashboard và DataSensor đọc cùng một giá trị.
    const simulatedCo2 = randomInt(400, 1001);
    sensorReadings.co2 = simulatedCo2;

    // Lưu xong mới cập nhật mốc nhận gần nhất và gửi bản ghi cho giao diện.
    const savedReadings = await this.repository.insertReadings(sensorReadings, measuredAt);
    this.lastSensorAt = measuredAt.getTime();
    this.emit('sensors', savedReadings);
    const status = this.status();
    this.emit('status', status);
    return savedReadings;
  }

  async deviceSnapshot() {
    const devices = await this.repository.devices();
    for (const device of devices) {
      device.pending = false;
      if (this.pending && this.pending.command.device === device.device_key) {
        device.pending = true;
      }
    }
    const status = this.status();
    return { devices, status };
  }

  validateControl(body) {
    requireObject(body);
    const entries = Object.entries(body);
    const requestedDeviceCount = entries.length;
    const availableDeviceCount = Object.keys(DEVICE_KEYS).length;
    if (requestedDeviceCount < 1 || requestedDeviceCount > availableDeviceCount) {
      throw new HttpError(400, 'Gửi từ 1 đến 4 thiết bị: led1, led2, dt1, dt2 với giá trị on hoặc off.');
    }
    for (const [key, action] of entries) {
      if (!Object.hasOwn(DEVICE_KEYS, key)) {
        throw new HttpError(404, 'Không tìm thấy thiết bị.');
      }
      const validAction = action === 'on' || action === 'off';
      if (!validAction) {
        throw new HttpError(400, 'Lệnh điều khiển chỉ nhận on hoặc off.');
      }
    }
    return entries;
  }

  async control(body, user) {
    const entries = this.validateControl(body);
    if (this.busy) {
      throw new HttpError(409, 'Đang chờ xác nhận lệnh trước.');
    }
    const statusBeforeControl = this.status();
    if (!statusBeforeControl.online || !this.transport) {
      throw new HttpError(503, 'ESP8266/MQTT chưa kết nối hoặc chưa gửi dữ liệu cảm biến.');
    }
    // Giữ khóa trước await để hai HTTP request không gửi lệnh chồng nhau.
    this.busy = true;
    const busyStatus = this.status();
    this.emit('status', busyStatus);
    const commands = [];
    try {
      // Chờ kết quả từng thiết bị rồi mới gửi lệnh kế tiếp trong cùng yêu cầu.
      for (const [key, action] of entries) {
        const command = await this.sendOne(key, action, user);
        commands.push(command);
        if (command.result !== 'success') {
          break;
        }
      }
      return commands;
    } finally {
      // Mở khóa cả khi gửi thành công lẫn khi có lỗi.
      this.busy = false;
      const idleStatus = this.status();
      this.emit('status', idleStatus);
    }
  }

  async sendOne(key, action, user) {
    // key là tên trong MQTT, ví dụ led1. deviceKey là tên trong database, ví dụ pump.
    const deviceKey = DEVICE_KEYS[key];
    const command = await this.repository.createCommand(deviceKey, action, user);
    this.emit('command', command);
    const controlMessage = key + '_' + action;
    const expectedResponse = controlMessage + '_ok';

    // Giữ yêu cầu HTTP chờ cho tới khi có xác nhận, lỗi gửi hoặc hết thời gian.
    return new Promise((resolve, reject) => {
      const pending = {
        command,
        expectedResponse,
        resolve,
        reject,
        finishing: false,
        timer: null
      };
      this.pending = pending;

      const finish = (result, reason) => {
        return this.finishPending(result, reason).catch(this.reportError.bind(this));
      };
      pending.timer = setTimeout(() => {
        finish('timeout', 'Hết thời gian chờ phản hồi ESP8266; trạng thái thực chưa xác định.');
      }, this.config.commandTimeoutMs);

      const statusBeforePublish = this.status();
      if (!statusBeforePublish.online) {
        finish('failed', 'Thiết bị mất kết nối trước khi gửi lệnh.');
        return;
      }

      // Không giữ lệnh trên broker, để mạch không chạy lại lệnh cũ khi kết nối lại.
      const publishOptions = { qos: 0, retain: false };
      const publishFailureReason = 'Không gửi được lệnh qua MQTT.';
      const handlePublishResult = (error) => {
        if (error && this.pending === pending) {
          finish('failed', publishFailureReason);
        }
      };
      try {
        this.transport.publish(this.config.controlTopic, controlMessage, publishOptions, handlePublishResult);
      } catch (_) {
        finish('failed', publishFailureReason);
      }
    });
  }

  async receiveResponse(message) {
    if (message === 'ESP8266 da ket noi MQTT') {
      // Sau khi mạch kết nối lại, trạng thái từ lệnh cũ không còn đáng tin.
      await this.finishPending('failed', 'ESP8266 kết nối lại trong khi chờ lệnh.');
      await this.repository.invalidateDeviceStatus();
      const snapshot = await this.deviceSnapshot();
      this.emit('devices', snapshot);
      return false;
    }
    // Chỉ chấp nhận xác nhận khớp cả thiết bị và thao tác của lệnh đang chờ.
    const pending = this.pending;
    if (!pending || pending.expectedResponse !== message) {
      return false;
    }
    await this.finishPending('success', null);
    return true;
  }

  async finishPending(result, reason) {
    const pending = this.pending;
    if (!pending || pending.finishing) {
      return;
    }
    // Ngăn timeout, lỗi MQTT và xác nhận cùng ghi kết quả cho một lệnh.
    pending.finishing = true;
    clearTimeout(pending.timer);
    try {
      const command = await this.repository.finishCommand(pending.command, result, reason);
      this.pending = null;
      this.emit('command', command);
      const snapshot = await this.deviceSnapshot();
      this.emit('devices', snapshot);
      pending.resolve(command);
    } catch (error) {
      this.pending = null;
      this.storageHealthy = false;
      pending.reject(new HttpError(503, 'Không lưu được kết quả điều khiển; cần kiểm tra bộ lưu trữ và khởi động lại backend.'));
      this.reportError(error);
    }
  }

  reportError(error) {
    console.error('Garden:', error.code || error.message);
  }

  async close() {
    this.closed = true;
    clearInterval(this.clock);
    await this.finishPending('failed', 'Backend đang dừng; trạng thái thiết bị chưa xác định.');
  }
}

module.exports = { GardenService };
