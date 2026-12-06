'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

async function configure() {
  const root = path.resolve(__dirname, '../..');
  const examplePath = path.join(root, '.env.example');
  const environmentPath = path.join(root, '.env');
  const exampleContent = await fs.readFile(examplePath, 'utf8');
  // Tạo hai khóa riêng cho token đăng nhập và các điểm nhận dữ liệu nội bộ.
  const jwtSecretBytes = randomBytes(48);
  const internalSecretBytes = randomBytes(48);
  const jwtSecret = jwtSecretBytes.toString('hex');
  const internalSecret = internalSecretBytes.toString('hex');
  const contentWithJwtSecret = exampleContent.replace('replace_with_a_random_secret_at_least_32_characters', jwtSecret);
  const content = contentWithJwtSecret.replace('replace_with_another_random_secret_at_least_32_characters', internalSecret);

  try {
    // Cờ wx chỉ cho tạo file mới, tránh ghi đè cấu hình đang dùng.
    await fs.writeFile(environmentPath, content, { flag: 'wx' });
    console.log('Đã tạo .env và hai khóa ngẫu nhiên. Điền DB_PASSWORD, MQTT_USERNAME, MQTT_PASSWORD trước khi chạy.');
  } catch (error) {
    if (error.code === 'EEXIST') {
      console.log('.env đã tồn tại; giữ nguyên cấu hình của bạn.');
      return;
    }
    throw error;
  }
}

configure().catch(function configurationFailed(error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
