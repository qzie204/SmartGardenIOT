/* Tiện ích không phụ thuộc thư viện hoặc kết nối mạng. */

SG.select = selector => {
  return document.querySelector(selector);
};

SG.renderIcon = name => {
  return `<i class="ph ${name}" aria-hidden="true"></i>`;
};

SG.escapeHtml = value => {
  // Đổi ký tự đặc biệt trước khi chèn nội dung dạng chữ vào HTML.
  const escapedCharacters = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };
  const text = String(value ?? '');
  return text.replace(/[&<>"']/g, function escapeCharacter(character) {
    return escapedCharacters[character];
  });
};

SG.normalizeText = value => {
  return String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
};

SG.getActionLabel = action => {
  if (action === 'on') {
    return 'Bật';
  }
  return 'Tắt';
};

SG.formatReading = reading => {
  const sensor = SG.META[reading.type];
  const value = Number(reading.value);
  const formattedValue = value.toFixed(sensor.decimals);
  return `${formattedValue} ${sensor.unit}`;
};

SG.formatDateTime = timestamp => {
  // Dùng giờ Việt Nam để bảng, biểu đồ và ô tìm thời gian hiển thị cùng cách.
  const parts = {};
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });
  const formattedParts = formatter.formatToParts(timestamp);
  for (const part of formattedParts) {
    parts[part.type] = part.value;
  }
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
};

SG.formatTime = timestamp => {
  const dateAndTime = SG.formatDateTime(timestamp);
  return dateAndTime.slice(9);
};

SG.matchTime = (query, timestamp) => {
  const digits = query.replace(/\D/g, '');
  if (!digits) {
    return false;
  }
  const shortDateTime = SG.formatDateTime(timestamp);
  const yearFormatter = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric'
  });
  const year = yearFormatter.format(timestamp);
  const fullDateTime = shortDateTime.slice(0, 6) + year + shortDateTime.slice(8);
  return [shortDateTime, fullDateTime].some(value => {
    const timeDigits = value.replace(/\D/g, '');
    return timeDigits.includes(digits);
  });
};
/* Một số chế độ riêng tư chặn storage ở file://. Ứng dụng vẫn chạy trong phiên. */
SG.storage = {
  get(key, kind = 'localStorage') {
    try {
      return window[kind].getItem(key);
    } catch (_) {
      return null;
    }
  },
  set(key, value, kind = 'localStorage') {
    try {
      window[kind].setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  },
  remove(key, kind = 'localStorage') {
    try {
      window[kind].removeItem(key);
    } catch (_) {
      // Trình duyệt có thể chặn storage; không làm gián đoạn thao tác hiện tại.
    }
  }
};

SG.getSafeUrl = value => {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      return url.href;
    }
    return '';
  } catch (_) {
    return '';
  }
};
