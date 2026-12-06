/* Cấu hình chung. Đơn vị/ý nghĩa cảm biến: sửa theo phần cứng thật. */
window.SG = window.SG || {};
SG.META = {
  temperature: {
    label: 'Nhiệt độ',
    unit: '°C',
    decimals: 1,
    icon: 'ph-thermometer',
    color: 'var(--temp)'
  },
  humidity: {
    label: 'Độ ẩm không khí',
    unit: '%',
    decimals: 0,
    icon: 'ph-drop-half',
    color: 'var(--hum)'
  },
  light: {
    label: 'Ánh sáng',
    unit: 'DO',
    decimals: 0,
    icon: 'ph-sun',
    color: 'var(--lux)'
  },
  co2: {
    label: 'CO₂',
    unit: 'ppm',
    decimals: 0,
    icon: 'ph-cloud',
    color: '#7861a8',
    simulated: true
  }
};
SG.TYPES = ['temperature', 'humidity', 'light', 'co2'];
// Các cảm biến thật dùng khi cần vẽ biểu đồ tổng hợp.
SG.CHART_TYPES = ['temperature', 'humidity', 'light'];
// Khóa đối tượng là mã trên giao diện, controlKey là khóa lệnh gửi đến API và pin là nhãn chân trên mạch.
SG.DEV = {
  pump: {
    name: 'Máy bơm nước',
    icon: 'ph-drop',
    controlKey: 'led1',
    pin: 'D7'
  },
  light: {
    name: 'Đèn',
    icon: 'ph-lightbulb',
    controlKey: 'led2',
    pin: 'D5'
  },
  dt1: {
    name: 'ĐT1',
    icon: 'ph-power',
    controlKey: 'dt1',
    pin: 'D0'
  },
  dt2: {
    name: 'ĐT2',
    icon: 'ph-power',
    controlKey: 'dt2',
    pin: 'D6'
  }
};
SG.RES = {
  pending: {
    label: 'Đang xử lý',
    icon: 'ph-spinner spin'
  },
  success: {
    label: 'Thành công',
    icon: 'ph-check-circle'
  },
  failed: {
    label: 'Thất bại',
    icon: 'ph-x-circle'
  },
  timeout: {
    label: 'Hết thời gian chờ',
    icon: 'ph-hourglass'
  }
};
/* Hồ sơ: để trống sẽ hiển thị "Chưa cập nhật". Không tự điền thông tin cá nhân. */
SG.PROFILE = {
  name: '',
  studentId: '',
  className: '',
  email: '',
  github: '',
  figma: '',
  postman: '',
  report: ''
};
