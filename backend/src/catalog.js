'use strict';

// Khóa API, mã database và lệnh firmware phải thống nhất tại đây.
const SENSOR_IDS = { temperature: 1, humidity: 2, light: 3, co2: 4 };
const DEVICE_IDS = { pump: 1, light: 2, dt1: 3, dt2: 4 };
const DEVICE_KEYS = { led1: 'pump', led2: 'light', dt1: 'dt1', dt2: 'dt2' };

module.exports = { SENSOR_IDS, DEVICE_IDS, DEVICE_KEYS };
