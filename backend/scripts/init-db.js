'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { databaseConfig } = require('../src/config');

async function initializeDatabase() {
  const options = databaseConfig();
  const connection = await mysql.createConnection(options);

  try {
    const schemaPath = path.join(__dirname, '../sql/schema.sql');
    const schema = await fs.readFile(schemaPath, 'utf8');
    // Chạy lần lượt các câu SQL tạo bảng và danh mục có trong file schema.
    const statements = schema.split(';');
    for (const statement of statements) {
      if (statement.trim() === '') {
        continue;
      }
      await connection.query(statement);
    }
    console.log('Đã tạo các bảng và danh mục cảm biến/thiết bị. Không tạo dữ liệu đo giả.');
  } finally {
    // Đóng kết nối kể cả khi một câu SQL thất bại.
    await connection.end();
  }
}

initializeDatabase().catch(function handleSetupError(error) {
  console.error('Không khởi tạo được database:', error.code || error.message);
  process.exitCode = 1;
});
