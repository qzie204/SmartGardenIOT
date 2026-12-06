'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { SENSOR_IDS } = require('./catalog');

function mapUser(row) {
  if (!row) {
    return null;
  }
  const profile = JSON.parse(row.profile_json);
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    tokenVersion: row.token_version,
    profile
  };
}

function mapReading(row) {
  const measuredAt = new Date(row.measured_at);
  return {
    id: row.id,
    type: row.type,
    simulated: row.type === 'co2',
    value: row.value,
    ts: row.measured_at,
    measured_at: measuredAt.toISOString()
  };
}

function mapCommand(row) {
  return {
    id: row.id,
    device: row.device_key,
    action: row.action,
    result: row.result,
    user: row.username,
    sentAt: row.created_at,
    respondedAt: row.responded_at,
    reason: row.reason
  };
}

function addDateFilters(filters, column, conditions, parameters) {
  if (filters.from) {
    conditions.push(column + ' >= ?');
    parameters.push(filters.from.getTime());
  }
  if (filters.to) {
    conditions.push(column + ' <= ?');
    parameters.push(filters.to.getTime());
  }
}

function addTimeSearch(query, column, conditions, parameters) {
  const digits = query.replace(/\D/g, '');
  if (!digits) {
    conditions.push('1 = 0');
    return;
  }
  const fullDate = "strftime('%d%m%Y%H%M%S', " + column + " / 1000, 'unixepoch', '+7 hours')";
  const shortDate = '(substr(' + fullDate + ', 1, 4) || substr(' + fullDate + ', 7))';
  const pattern = '%' + digits + '%';
  conditions.push('(' + fullDate + ' LIKE ? OR ' + shortDate + ' LIKE ?)');
  parameters.push(pattern, pattern);
}

class SqliteRepository {
  constructor(filename) {
    this.filename = path.resolve(filename);
    this.db = null;
    this.lock = null;
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    try {
      // SQLite giữ khóa hệ điều hành; tự nhả cả khi tiến trình bị tắt đột ngột.
      // File khóa riêng tránh giữ transaction dài trên database chứa dữ liệu.
      this.lock = new DatabaseSync(this.filename + '.lock');
      this.lock.exec('BEGIN EXCLUSIVE');
      this.db = new DatabaseSync(this.filename);
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
      const schemaPath = path.join(__dirname, '../sql/schema-sqlite.sql');
      const schema = fs.readFileSync(schemaPath, 'utf8');
      this.db.exec(schema);
      this.migrateSensorTypes();
    } catch (error) {
      this.close();
      if (error.message.includes('database is locked')) {
        throw new Error('File SQLite này đang được một backend khác sử dụng. Hãy dừng backend cũ trước.');
      }
      throw error;
    }
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    if (this.lock) {
      this.lock.close();
      this.lock = null;
    }
  }

  migrateSensorTypes() {
    const getTableDefinition = this.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'sensor_reading'");
    const table = getTableDefinition.get();
    if (table.sql.includes("'co2'")) {
      return;
    }
    // Giữ nguyên ID và dữ liệu cũ khi mở rộng CHECK của SQLite.
    this.transaction(() => {
      this.db.exec(`
        CREATE TABLE sensor_reading_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL CHECK(type IN ('temperature', 'humidity', 'light', 'co2')),
          value REAL NOT NULL,
          measured_at INTEGER NOT NULL
        );
        INSERT INTO sensor_reading_v2 SELECT * FROM sensor_reading;
        DROP TABLE sensor_reading;
        ALTER TABLE sensor_reading_v2 RENAME TO sensor_reading;
        CREATE INDEX idx_reading_time ON sensor_reading(measured_at, id);
        CREATE INDEX idx_reading_type_time ON sensor_reading(type, measured_at, id);
      `);
    });
  }

  transaction(work) {
    // BEGIN IMMEDIATE giữ quyền ghi trước để cập nhật cả nhóm hoặc hoàn tác cả nhóm.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async health() {
    this.db.prepare('SELECT 1').get();
  }

  async findUser(username) {
    const statement = this.db.prepare('SELECT * FROM users WHERE username = ?');
    const row = statement.get(username);
    return mapUser(row);
  }

  async userById(id) {
    const statement = this.db.prepare('SELECT * FROM users WHERE id = ?');
    const row = statement.get(id);
    return mapUser(row);
  }

  async createUser(username, passwordHash, name, email) {
    const profile = {
      name,
      email,
      studentId: '',
      className: '',
      avatar: '',
      github: '',
      figma: '',
      postman: '',
      report: ''
    };
    try {
      const statement = this.db.prepare('INSERT INTO users (username, password_hash, profile_json, created_at) VALUES (?, ?, ?, ?)');
      const profileJson = JSON.stringify(profile);
      const createdAt = Date.now();
      const insertResult = statement.run(username, passwordHash, profileJson, createdAt);
      const userId = Number(insertResult.lastInsertRowid);
      return this.userById(userId);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint failed: users.username')) {
        error.code = 'ER_DUP_ENTRY';
      }
      throw error;
    }
  }

  async invalidateTokens(id) {
    this.db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(id);
  }

  async changePassword(id, hash) {
    this.db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(hash, id);
  }

  async saveProfile(id, profile) {
    const selectUser = this.db.prepare('SELECT * FROM users WHERE id = ?');
    const row = selectUser.get(id);
    const user = mapUser(row);
    const updatedProfile = { ...user.profile, ...profile };
    const updateProfile = this.db.prepare('UPDATE users SET profile_json = ? WHERE id = ?');
    const profileJson = JSON.stringify(updatedProfile);
    updateProfile.run(profileJson, id);
    return this.userById(id);
  }

  // Lưu một dòng mỗi loại cảm biến, dùng chung mốc thời gian của gói đo.
  async insertReadings(values, date) {
    return this.transaction(() => {
      const statement = this.db.prepare('INSERT INTO sensor_reading (type, value, measured_at) VALUES (?, ?, ?)');
      const readings = [];
      for (const type of Object.keys(SENSOR_IDS)) {
        const value = values[type];
        const simulated = type === 'co2';
        if (simulated && value === undefined) {
          continue;
        }
        const measuredAtMs = date.getTime();
        const insertResult = statement.run(type, value, measuredAtMs);
        const reading = {
          id: Number(insertResult.lastInsertRowid),
          type,
          simulated,
          value,
          ts: measuredAtMs,
          measured_at: date.toISOString()
        };
        readings.push(reading);
      }
      return readings;
    });
  }

  async latestReadings(limit) {
    const statement = this.db.prepare('SELECT * FROM sensor_reading ORDER BY measured_at DESC, id DESC LIMIT ?');
    const sensorCount = Object.keys(SENSOR_IDS).length;
    const rowLimit = limit * sensorCount;
    const rows = statement.all(rowLimit);
    return rows.map(mapReading);
  }

  async listReadings(filters) {
    const conditions = ['1 = 1'];
    const parameters = [];
    if (filters.type !== 'all') {
      conditions.push('r.type = ?');
      parameters.push(filters.type);
    }
    addDateFilters(filters, 'r.measured_at', conditions, parameters);
    const searchText = filters.q;
    if (searchText) {
      if (filters.by === 'time') {
        addTimeSearch(searchText, 'r.measured_at', conditions, parameters);
      } else {
        // Áp dụng loại cảm biến đang tìm khi người dùng đã nhập giá trị.
        conditions.push('r.type = ?');
        parameters.push(filters.by);
        const normalizedValue = searchText.replace(',', '.');
        const isNumericSearch = /^-?\d*\.?\d*$/.test(normalizedValue);
        if (!isNumericSearch) {
          conditions.push('1 = 0');
        } else {
          let format = '%.0f';
          if (filters.by === 'temperature') {
            format = '%.1f';
          }
          conditions.push('printf(?, r.value) LIKE ?');
          const pattern = '%' + normalizedValue + '%';
          parameters.push(format, pattern);
        }
      }
    }
    const from = ' FROM sensor_reading r WHERE ' + conditions.join(' AND ');
    return this.paginate('r.*', from, parameters, 'r.measured_at', 'r.id', filters, mapReading);
  }

  async devices() {
    return this.db.prepare('SELECT * FROM device ORDER BY id').all();
  }

  async invalidateDeviceStatus() {
    this.db.exec('UPDATE device SET current_status = NULL, confirmed_at = NULL');
  }

  async recoverPending() {
    this.transaction(() => {
      this.db.prepare("UPDATE device_log SET result = 'timeout', reason = ?, updated_at = ? WHERE result = 'pending'")
        .run('Backend khởi động lại trước khi ghi nhận phản hồi.', Date.now());
      this.db.exec('UPDATE device SET current_status = NULL, confirmed_at = NULL');
    });
  }

  async createCommand(device, action, user) {
    const selectDevice = this.db.prepare('SELECT id FROM device WHERE device_key = ?');
    const row = selectDevice.get(device);
    const date = Date.now();
    const sql = "INSERT INTO device_log (device_id, user_id, action, result, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)";
    const insertCommand = this.db.prepare(sql);
    const insertResult = insertCommand.run(row.id, user.id, action, date, date);
    return {
      id: Number(insertResult.lastInsertRowid),
      device,
      action,
      result: 'pending',
      user: user.username,
      sentAt: date,
      respondedAt: null,
      reason: null
    };
  }

  async finishCommand(command, result, reason) {
    const date = Date.now();
    let respondedAt = null;
    let currentStatus = null;
    // Chỉ có xác nhận thành công mới biết thiết bị đã bật hoặc tắt.
    if (result === 'success') {
      respondedAt = date;
      currentStatus = command.action;
    }
    return this.transaction(() => {
      const update = this.db.prepare("UPDATE device_log SET result = ?, reason = ?, responded_at = ?, updated_at = ? WHERE id = ? AND result = 'pending'")
        .run(result, reason, respondedAt, date, command.id);
      if (update.changes !== 1) {
        throw new Error('Lệnh đã kết thúc hoặc không tồn tại.');
      }
      this.db.prepare('UPDATE device SET current_status = ?, confirmed_at = ? WHERE device_key = ?')
        .run(currentStatus, respondedAt, command.device);
      return { ...command, result, reason, respondedAt };
    });
  }

  async listCommands(filters) {
    const conditions = ['1 = 1'];
    const parameters = [];
    if (filters.device && filters.device !== 'all') {
      conditions.push('(d.device_key = ? OR d.mqtt_topic = ?)');
      parameters.push(filters.device, filters.device);
    }
    for (const key of ['action', 'result']) {
      if (filters[key]) {
        conditions.push('l.' + key + ' = ?');
        parameters.push(filters[key]);
      }
    }
    addDateFilters(filters, 'l.created_at', conditions, parameters);
    if (filters.q) {
      addTimeSearch(filters.q, 'l.created_at', conditions, parameters);
    }
    const from = ' FROM device_log l JOIN device d ON d.id = l.device_id JOIN users u ON u.id = l.user_id WHERE ' + conditions.join(' AND ');
    return this.paginate('l.*, d.device_key, u.username', from, parameters, 'l.created_at', 'l.id', filters, mapCommand);
  }

  paginate(columns, from, parameters, timeColumn, idColumn, filters, mapper) {
    const countRows = this.db.prepare('SELECT COUNT(*) AS total' + from);
    const count = countRows.get(...parameters);
    const total = count.total;
    const pagesWithData = Math.ceil(total / filters.limit);
    const totalPages = Math.max(1, pagesWithData);
    const page = Math.min(filters.page, totalPages);
    const offset = (page - 1) * filters.limit;
    let direction = 'DESC';
    if (filters.sort === 'asc') {
      direction = 'ASC';
    }
    // Nếu thời gian trùng nhau, dùng ID để sắp các hàng theo thứ tự cố định.
    const orderBy = ' ORDER BY ' + timeColumn + ' ' + direction + ', ' + idColumn + ' ' + direction;
    const sql = 'SELECT ' + columns + from + orderBy + ' LIMIT ? OFFSET ?';
    const selectPage = this.db.prepare(sql);
    const rows = selectPage.all(...parameters, filters.limit, offset);
    const items = rows.map(mapper);
    const pagination = { total, page, limit: filters.limit, total_pages: totalPages };
    return { items, pagination };
  }
}

module.exports = { SqliteRepository };
