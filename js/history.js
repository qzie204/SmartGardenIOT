/* Trang lịch sử: bộ lọc, bảng lệnh và hộp thoại chi tiết. */
(function () {
  const select = SG.select;
  const filters = {
    query: '',
    device: '',
    action: '',
    result: '',
    ascending: false,
    page: 1,
    size: 10
  };
  let pageCommands = [];
  let requestNumber = 0;

  function getResponseText(command) {
    if (command.respondedAt) {
      return SG.formatDateTime(command.respondedAt);
    }
    if (command.result === 'pending') {
      return 'Đang chờ';
    }
    return 'Không có phản hồi';
  }

  function showCommandDetails(id) {
    // Tìm trong danh sách lệnh cập nhật trực tiếp trước, rồi đến trang lịch sử đang xem.
    const availableCommands = [...SG.state.commands, ...pageCommands];
    const command = availableCommands.find(function matchesId(candidate) {
      return candidate.id === id;
    });
    if (!command) {
      return;
    }
    const displayId = String(command.id).padStart(3, '0');
    const title = 'Chi tiết lệnh #' + displayId;
    let reason = '';
    if (command.reason) {
      const safeReason = SG.escapeHtml(command.reason);
      reason = `<p class="notice">${safeReason} Kiểm tra thiết bị trước khi gửi lại lệnh tại Tổng quan.</p>`;
    }
    const body = [
      `<p>${SG.getActionLabel(command.action)} ${SG.DEV[command.device].name.toLowerCase()}</p>`,
      '<dl>',
      `<div><dt>Trạng thái</dt><dd>${SG.badge(command.result)}</dd></div>`,
      `<div><dt>Người thao tác</dt><dd>${SG.escapeHtml(command.user)}</dd></div>`,
      `<div><dt>Thời gian gửi</dt><dd>${SG.formatDateTime(command.sentAt)}</dd></div>`,
      `<div><dt>Phản hồi</dt><dd>${getResponseText(command)}</dd></div>`,
      '</dl>',
      reason,
      '<div class="dialog-actions">',
      '<button class="btn primary" type="button" data-close>Đóng</button>',
      '</div>'
    ].join('');
    SG.dialog(title, body);
    select('#dlg').dataset.commandId = String(id);
  }

  function renderCommandRow(command) {
    const device = SG.DEV[command.device];
    const recordId = String(command.id).padStart(3, '0');
    const sentAt = new Date(command.sentAt);
    const timestamp = sentAt.toISOString();
    const displayTime = SG.formatDateTime(command.sentAt);
    return [
      '<tr>',
      `<td class="record-id">#${recordId}</td>`,
      `<td><span class="sensor-label">${SG.renderIcon(device.icon)}${device.name}</span></td>`,
      `<td>${SG.getActionLabel(command.action)}</td>`,
      `<td>${SG.escapeHtml(command.user)}</td>`,
      `<td>${SG.badge(command.result)}</td>`,
      `<td><time datetime="${timestamp}">${displayTime}</time></td>`,
      '<td>',
      `<button class="text-btn" data-id="${command.id}" aria-label="Chi tiết lệnh ${command.id}">`,
      `Chi tiết ${SG.renderIcon('ph-arrow-up-right')}</button>`,
      '</td>',
      '</tr>'
    ].join('');
  }

  async function renderHistoryPage() {
    requestNumber += 1;
    const currentRequest = requestNumber;
    let sort = 'desc';
    if (filters.ascending) {
      sort = 'asc';
    }
    const searchParams = new URLSearchParams({
      q: filters.query,
      device: filters.device,
      action: filters.action,
      result: filters.result,
      page: filters.page,
      limit: filters.size,
      sort
    });
    const queryString = searchParams.toString();
    const requestPath = '/actions?' + queryString;
    let result;
    try {
      result = await SG.api.request(requestPath);
    } catch (error) {
      if (currentRequest === requestNumber) {
        select('#h-body').innerHTML = '<tr><td colspan="7" class="none">' + SG.escapeHtml(error.message) + '</td></tr>';
      }
      return;
    }
    // Nếu đã có yêu cầu mới hơn, giữ kết quả của bộ lọc mới trên màn hình.
    if (currentRequest !== requestNumber) {
      return;
    }
    const rows = result.items;
    const pagination = result.pagination;
    pageCommands = rows;
    filters.page = pagination.page;
    SG.pager('#h-pg', filters, pagination.total, renderHistoryPage);

    const table = select('#h-body');
    if (rows.length === 0) {
      const emptyMessage = SG.empty();
      table.innerHTML = `<tr><td colspan="7" class="none">${emptyMessage}</td></tr>`;
    } else {
      const rowMarkup = rows.map(renderCommandRow);
      table.innerHTML = rowMarkup.join('');
    }

    const detailsButtons = table.querySelectorAll('[data-id]');
    for (const button of detailsButtons) {
      button.onclick = function openCommandDetails() {
        const commandId = Number(button.dataset.id);
        SG.showCommand(commandId);
      };
    }
  }

  select('#h-q').oninput = event => {
    filters.query = event.target.value;
    filters.page = 1;
    renderHistoryPage();
  };
  const filterFields = [
    ['#h-dev', 'device'],
    ['#h-act', 'action'],
    ['#h-res', 'result']
  ];
  for (const [selector, key] of filterFields) {
    select(selector).onchange = function updateHistoryFilter(event) {
      filters[key] = event.target.value;
      filters.page = 1;
      renderHistoryPage();
    };
  }

  select('#h-ord').onchange = event => {
    filters.ascending = event.target.value === 'old';
    filters.page = 1;
    renderHistoryPage();
  };

  function clearFilters() {
    filters.query = '';
    filters.device = '';
    filters.action = '';
    filters.result = '';
    filters.ascending = false;
    filters.page = 1;
    const filterSelectors = ['#h-q', '#h-dev', '#h-act', '#h-res'];
    for (const selector of filterSelectors) {
      select(selector).value = '';
    }
    select('#h-ord').value = 'new';
    renderHistoryPage();
  }

  select('#h-cl').onclick = clearFilters;
  select('#dlg').addEventListener('close', () => {
    delete select('#dlg').dataset.commandId;
  });
  SG.showCommand = showCommandDetails;
  SG.renderHist = renderHistoryPage;
  SG.on('cmd', function refreshCommandView() {
    if (!SG.state.user) {
      return;
    }
    if (SG.currentPage === 'history') {
      renderHistoryPage();
    }
    const dialog = select('#dlg');
    if (dialog.open && dialog.dataset.commandId) {
      // Giữ hộp thoại ở đúng lệnh đang xem và cập nhật nội dung theo sự kiện mới.
      const commandId = Number(dialog.dataset.commandId);
      SG.showCommand(commandId);
    }
  });
})();
