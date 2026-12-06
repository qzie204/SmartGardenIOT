/* Trang tổng quan: thẻ cảm biến, biểu đồ và trạng thái thiết bị. */
(function () {
  const select = SG.select;
  const state = SG.state;
  const chartModes = [
    { key: 'co2', label: 'CO₂' },
    { key: 'temperature', label: 'Nhiệt độ' },
    { key: 'humidity', label: 'Độ ẩm' },
    { key: 'light', label: 'Ánh sáng' }
  ];

  function createChartFrame() {
    if (select('#c-body-co2')) {
      return;
    }
    const cards = [];
    for (const mode of chartModes) {
      cards.push([
        `<section class="card chart" aria-labelledby="chart-title-${mode.key}">`,
        '<div class="section-head chart-head">',
        `<h2 id="chart-title-${mode.key}">${mode.label}</h2>`,
        `<span class="subtle-chip">${SG.CHART_POINT_LIMIT} mốc đo</span>`,
        '</div>',
        `<div class="chart-content" id="c-body-${mode.key}"></div>`,
        '</section>'
      ].join(''));
    }
    select('#chart').innerHTML = cards.join('');
  }

  function renderMetrics() {
    const metricCards = SG.TYPES.map(function renderMetric(type) {
      const meta = SG.META[type];
      // Dữ liệu đã được xếp mới nhất trước. find lấy bản ghi hợp lệ đầu tiên của cảm biến.
      const reading = state.readings.find(function matchesSensor(point) {
        return point.type === type && Number.isFinite(point.value);
      });
      let displayValue = '—';
      if (state.ready && reading) {
        const formattedValue = reading.value.toFixed(meta.decimals);
        displayValue = `${formattedValue}<small>${meta.unit}</small>`;
      }
      return [
        `<article class="metric" data-t="${type}">
        <div class="metric-top">`,
        `<p class="metric-l">${meta.label}</p>`,
        `<span class="metric-ic">${SG.renderIcon(meta.icon)}</span>`,
        `</div>
        <div class="metric-main">`,
        `<p class="metric-v">${displayValue}</p>`,
        `</div>
      </article>`
      ].join('');
    });
    select('#metrics').innerHTML = metricCards.join('');
    SG.redrawChart();
  }

  function renderDeviceRow([deviceKey, device]) {
    return [
      `<div class="dev" data-device="${deviceKey}">`,
      '<div class="dev-row">',
      `<span class="dev-ic">${SG.renderIcon(device.icon)}</span>`,
      '<div class="dev-t">',
      `<b>${device.name} <small class="device-pin">${device.pin}</small></b>`,
      '<span class="dev-s" aria-live="polite"></span>',
      '</div>',
      `<button class="switch" role="switch" data-d="${deviceKey}"`,
      ` aria-label="${device.name}" aria-checked="false"></button>`,
      '</div>',
      '</div>'
    ].join('');
  }

  function createControlsFrame() {
    if (select('#device-list')) {
      return;
    }

    const devices = Object.entries(SG.DEV);
    const deviceRows = devices.map(renderDeviceRow);
    select('#ctrl').innerHTML = [
      '<div class="section-head"><h2>Thiết bị</h2></div>',
      '<p class="offline-note" id="offline-note" hidden>',
      `${SG.renderIcon('ph-wifi-slash')} Mất kết nối. Chưa thể gửi lệnh.</p>`,
      `<div id="device-list">${deviceRows.join('')}</div>`,
      '<div class="ctrl-foot" id="ctrl-foot"></div>'
    ].join('');

    const switches = select('#device-list').querySelectorAll('.switch');
    for (const button of switches) {
      button.onclick = function sendDeviceCommand() {
        // Gửi mã thiết bị về API. Giao diện nhận kết quả qua sự kiện cập nhật trạng thái.
        const deviceKey = button.dataset.d;
        SG.api.send(deviceKey);
      };
    }
  }

  function getDeviceStatusMarkup(deviceState) {
    // Ưu tiên trạng thái đang chờ để người dùng biết lệnh vừa bấm còn đang xử lý.
    if (deviceState.pending) {
      return SG.renderIcon('ph-spinner spin') + ' Đang chờ xác nhận';
    }
    if (!state.online) {
      return SG.renderIcon('ph-wifi-slash') + ' Mất kết nối';
    }
    if (!deviceState.known) {
      return 'Chưa xác định · bấm để bật';
    }
    let statusText = 'Đang tắt';
    if (deviceState.on) {
      statusText = 'Đang bật';
    }
    return `<span class="status-dot"></span>${statusText}`;
  }

  function updateDeviceRow(key, deviceState) {
    const item = select(`[data-device="${key}"]`);
    const button = item.querySelector('.switch');
    let actionHint = 'đang tắt, bấm để bật';
    if (deviceState.on) {
      actionHint = 'đang bật, bấm để tắt';
    }

    item.classList.toggle('on', deviceState.on);
    button.setAttribute('aria-checked', String(deviceState.on));
    button.disabled = deviceState.pending || state.busy || !state.online;
    button.setAttribute('aria-label', `${SG.DEV[key].name}: ${actionHint}`);
    item.querySelector('.dev-s').innerHTML = getDeviceStatusMarkup(deviceState);
  }

  function renderLatestCommand() {
    const lastCommand = state.commands[0];
    let actionLabel = 'Chưa có lệnh';
    let resultBadge = '—';
    let sentTime = '—';
    let errorMarkup = '';
    if (lastCommand) {
      const deviceName = SG.DEV[lastCommand.device].name.toLowerCase();
      actionLabel = SG.getActionLabel(lastCommand.action) + ' ' + deviceName;
      resultBadge = SG.badge(lastCommand.result);
      sentTime = SG.formatTime(lastCommand.sentAt);
      if (lastCommand.result === 'failed' || lastCommand.result === 'timeout') {
        const safeReason = SG.escapeHtml(lastCommand.reason);
        errorMarkup = `<p class="err">${safeReason} Bạn có thể gửi lại lệnh.</p>`;
      }
    }
    select('#ctrl-foot').innerHTML = [
      `<div class="kv">`,
      `<span>Lệnh gần nhất</span>`,
      `<b>${actionLabel}</b>`,
      `</div>`,
      `<div class="kv">`,
      `<span>Phản hồi</span>${resultBadge}</div>`,
      `<div class="kv">`,
      `<span>Thời gian gửi</span>`,
      `<time>${sentTime}</time>`,
      `</div>${errorMarkup}`
    ].join('');
  }

  function renderControls() {
    createControlsFrame();
    select('#offline-note').hidden = state.online;
    for (const [key, deviceState] of Object.entries(state.dev)) {
      updateDeviceRow(key, deviceState);
    }
    renderLatestCommand();
  }

  SG.renderHome = function renderHome() {
    renderMetrics();
    renderControls();
  };

  SG.redrawChart = function redrawChart() {
    createChartFrame();
    for (const mode of chartModes) {
      const chartContainer = select('#c-body-' + mode.key);
      SG.chart(chartContainer, mode.key);
    }
  };
  SG.on('data', () => {
    if (state.user && SG.currentPage === 'home') {
      renderMetrics();
    }
  });
  SG.on('cmd', () => {
    if (state.user) {
      renderControls();
    }
  });
  let previousOnline = state.online;
  SG.on('status', function renderConnectionStatus() {
    if (state.user) {
      renderControls();
      // Khi kết nối đổi trạng thái, vẽ lại dòng báo cập nhật trên biểu đồ.
      if (SG.currentPage === 'home' && previousOnline !== state.online) {
        SG.redrawChart();
      }
    }
    previousOnline = state.online;
  });
  let resizeTimer;
  window.addEventListener('resize', () => {
    // Đợi người dùng dừng kéo kích thước trước khi tính lại vùng vẽ.
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.user && SG.currentPage === 'home') {
        SG.redrawChart();
      }
    }, 80);
  });
})();
