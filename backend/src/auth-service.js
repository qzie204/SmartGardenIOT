'use strict';

const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { HttpError, text, password, requireObject } = require('./validation');

// Chọn những trường được trả về trình duyệt. Bản băm mật khẩu ở lại backend.
function publicUser(user) {
  return { id: user.id, username: user.username, profile: user.profile };
}

class AuthService {
  constructor(repository, config) {
    this.repository = repository;
    this.config = config;
  }

  async register(body) {
    requireObject(body);
    if (!this.config.allowRegistration) {
      throw new HttpError(403, 'Đăng ký đang tắt. Liên hệ người quản trị.');
    }
    const suppliedUsername = text(body.username, 'Tên tài khoản', 50, true);
    const username = suppliedUsername.toLowerCase();
    if (!/^[a-z0-9_.-]{3,50}$/.test(username)) {
      throw new HttpError(400, 'Tài khoản cần 3–50 ký tự: chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.');
    }
    const secret = password(body.password);
    if (body.confirm !== undefined && body.confirm !== secret) {
      throw new HttpError(400, 'Mật khẩu nhập lại chưa khớp.');
    }
    const name = text(body.name, 'Họ tên', 100);
    const email = text(body.email, 'Email', 255);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpError(400, 'Email không hợp lệ.');
    }
    // Database lưu bản băm bcrypt thay cho mật khẩu người dùng nhập.
    const hash = await bcrypt.hash(secret, 12);
    try {
      const createdUser = await this.repository.createUser(username, hash, name, email);
      return publicUser(createdUser);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new HttpError(409, 'Tên tài khoản đã tồn tại.');
      }
      throw error;
    }
  }

  async login(body) {
    requireObject(body);
    const suppliedUsername = text(body.username, 'Tài khoản', 50, true);
    const username = suppliedUsername.toLowerCase();
    const validatedPassword = text(body.password, 'Mật khẩu', 200, true);
    const user = await this.repository.findUser(username);
    // Hash dự phòng để tài khoản không tồn tại vẫn đi qua bước bcrypt.
    let hash = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.5kRwlz6rUoH1A0WTMysB0Z4mHuPZp9y';
    if (user) {
      hash = user.passwordHash;
    }
    // So sánh giá trị gốc để giữ nguyên khoảng trắng trong mật khẩu.
    const passwordMatches = await bcrypt.compare(body.password, hash);
    if (!user || !passwordMatches || !validatedPassword) {
      throw new HttpError(401, 'Tài khoản hoặc mật khẩu chưa đúng.');
    }
    // Gắn phiên bản vào JWT để backend nhận ra token cũ sau khi đăng xuất hoặc đổi mật khẩu.
    const payload = { version: user.tokenVersion };
    const tokenOptions = {
      subject: String(user.id),
      expiresIn: '24h',
      algorithm: 'HS256',
      issuer: 'smart-garden',
      audience: 'smart-garden-web'
    };
    const token = jwt.sign(payload, this.config.jwtSecret, tokenOptions);
    const userProfile = publicUser(user);
    return { token, user: userProfile, username: user.username };
  }

  async verify(token) {
    let payload;
    try {
      payload = jwt.verify(token, this.config.jwtSecret, {
        algorithms: ['HS256'], issuer: 'smart-garden', audience: 'smart-garden-web'
      });
    } catch (_) {
      throw new HttpError(401, 'Phiên đăng nhập đã hết hạn.');
    }
    // sub là mã người dùng trong token. exp là thời điểm hết hạn tính theo giây.
    const userId = Number(payload.sub);
    const user = await this.repository.userById(userId);
    if (!user || user.tokenVersion !== payload.version) {
      throw new HttpError(401, 'Phiên đăng nhập không còn hợp lệ.');
    }
    const sessionExpiresAt = payload.exp * 1000;
    return { ...user, sessionExpiresAt };
  }

  async changePassword(user, body) {
    requireObject(body);
    text(body.old_password, 'Mật khẩu hiện tại', 200, true);
    const newPassword = password(body.new_password);
    const oldPasswordMatches = await bcrypt.compare(body.old_password, user.passwordHash);
    if (!oldPasswordMatches) {
      throw new HttpError(400, 'Mật khẩu hiện tại chưa đúng.');
    }
    const newPasswordHash = await bcrypt.hash(newPassword, 12);
    await this.repository.changePassword(user.id, newPasswordHash);
  }

  async updateProfile(user, body) {
    requireObject(body);
    const limits = {
      name: 100,
      studentId: 50,
      className: 50,
      email: 255,
      avatar: 499999,
      github: 1000,
      figma: 1000,
      postman: 1000,
      report: 1000
    };
    // Đổi tên trường của request về tên trường hồ sơ mà backend sử dụng.
    const aliases = {
      full_name: 'name',
      student_id: 'studentId',
      class_name: 'className',
      avatar_url: 'avatar',
      github_link: 'github',
      figma_link: 'figma',
      postman_link: 'postman',
      report_link: 'report'
    };
    const linkFields = ['github', 'figma', 'postman', 'report'];
    const profile = {};
    for (const [field, value] of Object.entries(body)) {
      let key = field;
      if (Object.hasOwn(aliases, field)) {
        key = aliases[field];
      }
      if (!Object.hasOwn(limits, key)) {
        throw new HttpError(400, 'Trường hồ sơ không hợp lệ: ' + field);
      }
      profile[key] = text(value, key, limits[key]);
      if (linkFields.includes(key) && value) {
        let url;
        try {
          url = new URL(value);
        } catch (_) {
          throw new HttpError(400, 'Liên kết không hợp lệ.');
        }
        if (!['http:', 'https:'].includes(url.protocol)) {
          throw new HttpError(400, 'Liên kết cần bắt đầu bằng http:// hoặc https://.');
        }
      }
    }
    if (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) {
      throw new HttpError(400, 'Email không hợp lệ.');
    }
    if (profile.avatar && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(profile.avatar)) {
      throw new HttpError(400, 'Ảnh đại diện cần là ảnh JPG, PNG hoặc WebP đã thu nhỏ.');
    }
    const updatedUser = await this.repository.saveProfile(user.id, profile);
    return publicUser(updatedUser);
  }
}

module.exports = { AuthService, publicUser };
