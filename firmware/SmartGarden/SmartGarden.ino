#include <ESP8266WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include "config.h"

// Các hằng số lưu số GPIO của chip. Chú thích ghi tên chân in trên NodeMCU.
#define DHT_PIN 5  // D1: DATA của DHT11
#define DHT_TYPE DHT11
#define LED_1_PIN 13        // D7
#define LED_2_PIN 14        // D5
#define LDR_DIGITAL_PIN 4   // D2: DO của LDR
#define DT1_PIN 16          // D0
#define DT2_PIN 12          // D6

const unsigned long SENSOR_INTERVAL_MS = 2000;
const unsigned long MQTT_RETRY_INTERVAL_MS = 3000;
const unsigned int MAX_CONTROL_MESSAGE_BYTES = 32;
// Broker không lưu gói đo hoặc xác nhận cũ để phát lại cho bên đăng ký sau.
const bool RETAIN_MQTT_MESSAGE = false;

// Mạch gửi số đo lên sensorTopic, nghe lệnh ở controlTopic và xác nhận qua responseTopic.
const char* sensorTopic = "Qzie204/garden/data/sensors";
const char* controlTopic = "Qzie204/garden/device/control";
const char* responseTopic = "Qzie204/garden/device/response";

WiFiClient espClient;
PubSubClient client(espClient);
DHT dht(DHT_PIN, DHT_TYPE);
unsigned long lastSensorReadMs = 0;
unsigned long lastMqttAttemptMs = 0;

void setAllDeviceOutputs(uint8_t outputLevel) {
  digitalWrite(LED_1_PIN, outputLevel);
  digitalWrite(LED_2_PIN, outputLevel);
  digitalWrite(DT1_PIN, outputLevel);
  digitalWrite(DT2_PIN, outputLevel);
}

void handleDeviceCommand(const String& command) {
  const char* responseMessage;

  // Mỗi lệnh chọn chân cần điều khiển và chuỗi xác nhận tương ứng.
  if (command == "led1_on") {
    digitalWrite(LED_1_PIN, HIGH);
    responseMessage = "led1_on_ok";
  } else if (command == "led1_off") {
    digitalWrite(LED_1_PIN, LOW);
    responseMessage = "led1_off_ok";
  } else if (command == "led2_on") {
    digitalWrite(LED_2_PIN, HIGH);
    responseMessage = "led2_on_ok";
  } else if (command == "led2_off") {
    digitalWrite(LED_2_PIN, LOW);
    responseMessage = "led2_off_ok";
  } else if (command == "dt1_on") {
    digitalWrite(DT1_PIN, HIGH);
    responseMessage = "dt1_on_ok";
  } else if (command == "dt1_off") {
    digitalWrite(DT1_PIN, LOW);
    responseMessage = "dt1_off_ok";
  } else if (command == "dt2_on") {
    digitalWrite(DT2_PIN, HIGH);
    responseMessage = "dt2_on_ok";
  } else if (command == "dt2_off") {
    digitalWrite(DT2_PIN, LOW);
    responseMessage = "dt2_off_ok";
  } else if (command == "all_on") {
    setAllDeviceOutputs(HIGH);
    responseMessage = "all_on_ok";
  } else if (command == "all_off") {
    setAllDeviceOutputs(LOW);
    responseMessage = "all_off_ok";
  } else {
    // Lệnh chưa được hỗ trợ thì giữ nguyên các chân và không gửi xác nhận.
    return;
  }

  // Backend đối chiếu chuỗi _ok để kết thúc lệnh đang chờ.
  client.publish(responseTopic, responseMessage, RETAIN_MQTT_MESSAGE);
}

void onMqttMessage(char* topic, byte* payload, unsigned int payloadLength) {
  // Chỉ xử lý gói trên kênh điều khiển và có độ dài trong giới hạn.
  const bool isControlTopic = strcmp(topic, controlTopic) == 0;
  if (!isControlTopic) {
    return;
  }

  if (payloadLength > MAX_CONTROL_MESSAGE_BYTES) {
    return;
  }

  // MQTT truyền số byte riêng, nên chép đúng payloadLength byte vào String.
  String command;
  command.reserve(payloadLength);
  for (unsigned int index = 0; index < payloadLength; index++) {
    const char commandCharacter = static_cast<char>(payload[index]);
    command += commandCharacter;
  }

  handleDeviceCommand(command);
}

void connectMqtt() {
  const bool isMqttConnected = client.connected();
  if (isMqttConnected) {
    return;
  }

  const bool isWiFiConnected = WiFi.status() == WL_CONNECTED;
  if (!isWiFiConnected) {
    return;
  }

  // Dùng mốc millis() để giãn các lần thử kết nối MQTT trong vòng lặp.
  const unsigned long elapsedSinceAttemptMs = millis() - lastMqttAttemptMs;
  if (elapsedSinceAttemptMs < MQTT_RETRY_INTERVAL_MS) {
    return;
  }

  lastMqttAttemptMs = millis();
  const String chipId = String(ESP.getChipId());
  const String clientId = "ESP8266-" + chipId;
  const bool wasConnected = client.connect(clientId.c_str(), MQTT_USERNAME, MQTT_PASSWORD);

  if (wasConnected) {
    // Đăng ký lại kênh lệnh sau mỗi lần kết nối rồi báo cho backend biết mạch đã kết nối.
    client.subscribe(controlTopic);
    client.publish(responseTopic, "ESP8266 da ket noi MQTT", RETAIN_MQTT_MESSAGE);
    Serial.println("Da ket noi MQTT");
  } else {
    const int mqttErrorCode = client.state();
    Serial.print("Loi MQTT: ");
    Serial.println(mqttErrorCode);
  }
}

void publishSensors() {
  // Chỉ đọc cảm biến khi đủ 2 giây kể từ lần đọc trước.
  const unsigned long elapsedSinceReadMs = millis() - lastSensorReadMs;
  if (elapsedSinceReadMs < SENSOR_INTERVAL_MS) {
    return;
  }
  lastSensorReadMs = millis();

  // DHT11 trả nhiệt độ theo °C và độ ẩm theo %. LDR trả mức số 0 hoặc 1.
  const float temperature = dht.readTemperature();
  const float humidity = dht.readHumidity();
  const int light = digitalRead(LDR_DIGITAL_PIN);

  const bool isTemperatureInvalid = isnan(temperature);
  const bool isHumidityInvalid = isnan(humidity);
  if (isTemperatureInvalid || isHumidityInvalid) {
    // Bỏ lượt gửi nếu DHT11 đọc lỗi để backend không nhận gói đo thiếu giá trị.
    Serial.println("Loi doc DHT");
    return;
  }

  const String temperatureText(temperature, 2);
  const String humidityText(humidity, 2);
  const String lightText(light);

  // Tên trường nằm trong ngoặc kép. Giá trị được gửi dưới dạng số JSON.
  String sensorJson = "{";
  sensorJson += "\"temperature\":";
  sensorJson += temperatureText;
  sensorJson += ",\"humidity\":";
  sensorJson += humidityText;
  sensorJson += ",\"light\":";
  sensorJson += lightText;
  sensorJson += "}";

  // PubSubClient nhận chuỗi ký tự từ c_str(). Backend đọc các byte đó theo UTF-8 rồi phân tích JSON.
  const char* mqttPayload = sensorJson.c_str();
  const bool wasPublished = client.publish(sensorTopic, mqttPayload, RETAIN_MQTT_MESSAGE);

  if (wasPublished) {
    Serial.println(sensorJson);
  } else {
    Serial.println("Khong gui duoc du lieu cam bien");
  }
}

void configurePins() {
  // LDR là ngõ vào. Đặt bốn ngõ điều khiển ở mức LOW khi khởi động.
  pinMode(LDR_DIGITAL_PIN, INPUT);
  pinMode(LED_1_PIN, OUTPUT);
  pinMode(LED_2_PIN, OUTPUT);
  pinMode(DT1_PIN, OUTPUT);
  pinMode(DT2_PIN, OUTPUT);
  setAllDeviceOutputs(LOW);
}

void startWiFi() {
  // NodeMCU tham gia mạng Wi-Fi hiện có và tự thử kết nối lại khi mất mạng.
  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
}

void configureMqtt() {
  // Gói đến sẽ được PubSubClient chuyển vào onMqttMessage để giải mã lệnh.
  client.setServer(MQTT_HOST, MQTT_PORT);
  client.setCallback(onMqttMessage);
  client.setBufferSize(512);
  client.setSocketTimeout(2);
}

void setup() {
  Serial.begin(115200);
  configurePins();
  dht.begin();
  startWiFi();
  configureMqtt();
}

void loop() {
  connectMqtt();
  const bool isMqttConnected = client.connected();
  if (isMqttConnected) {
    // Cho thư viện xử lý gói đến và duy trì kết nối trước khi gửi số đo tới hạn.
    client.loop();
    publishSensors();
  }
  delay(1);
}
