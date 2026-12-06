'use strict';

const mqtt = require('mqtt');

function connectMqtt(service, config) {
  const connectionOptions = {
    username: config.mqttUsername,
    password: config.mqttPassword,
    clientId: 'smartgarden-backend-' + process.pid,
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
    queueQoSZero: false,
    resubscribe: false
  };
  const client = mqtt.connect(config.mqttUrl, connectionOptions);
  service.transport = client;

  // Hàng đợi phản hồi riêng để xác nhận lệnh không phải chờ lưu số đo.
  let sensorQueue = Promise.resolve();
  let queuedReadings = 0;
  let responseQueue = Promise.resolve();

  function wasSubscriptionRejected(topic) {
    return topic.qos === 128;
  }

  client.on('connect', function subscribeTopics() {
    // Chỉ báo broker đã sẵn sàng khi đăng ký đủ hai kênh.
    const topics = [config.sensorTopic, config.responseTopic];
    const subscriptionOptions = { qos: 0 };

    client.subscribe(topics, subscriptionOptions, function onSubscribed(error, granted) {
      if (error || granted.some(wasSubscriptionRejected)) {
        console.error('MQTT: không đăng ký được topic; kiểm tra tài khoản và ACL.');
        return;
      }
      service.setBrokerConnected(true).catch(service.reportError.bind(service));
      console.log('MQTT đã kết nối và đăng ký topic cảm biến/phản hồi.');
    });
  });

  client.on('close', function markOffline() {
    service.setBrokerConnected(false).catch(service.reportError.bind(service));
  });

  client.on('error', function reportMqttError(error) {
    console.error('MQTT:', error.code || error.message);
  });

  client.on('message', function handleMqttMessage(topic, payload, packet) {
    // Bỏ gói broker lưu từ trước để tránh tính nhầm thành gói mới.
    if (packet.retain) {
      return;
    }

    if (payload.length > 4096) {
      return;
    }

    if (topic === config.sensorTopic) {
      // Giới hạn số gói đang chờ hoặc đang được xử lý khi DB ghi chậm.
      if (queuedReadings >= 20) {
        console.error('MQTT: bỏ gói cảm biến do hàng đợi lưu DB đã đầy.');
        return;
      }

      queuedReadings += 1;
      // Ghi giờ nhận trước khi gói phải chờ tới lượt lưu.
      const receivedAt = new Date();

      sensorQueue = sensorQueue.then(async function storeSensorPacket() {
        try {
          // payload là dãy byte, jsonString là văn bản JSON, body là đối tượng JS.
          const jsonString = payload.toString('utf8');
          const body = JSON.parse(jsonString);

          // Kiểm tra và lưu xong gói này rồi mới xử lý gói kế tiếp.
          await service.ingestSensors(body, receivedAt);
        } catch (error) {
          // Cả lỗi đọc JSON lẫn lỗi kiểm tra hoặc lưu đều đi vào đây.
          service.reportError(error);
        } finally {
          // Giải phóng một chỗ trong hàng đợi dù thành công hay gặp lỗi.
          queuedReadings -= 1;
        }
      });
    }

    if (topic === config.responseTopic) {
      responseQueue = responseQueue.then(function processResponse() {
        // Phản hồi là chuỗi như dt1_on_ok, được so với lệnh đang chờ.
        const responseText = payload.toString('utf8');
        const response = responseText.trim();

        return service.receiveResponse(response);
      }).catch(service.reportError.bind(service));
    }
  });

  return client;
}

module.exports = { connectMqtt };
