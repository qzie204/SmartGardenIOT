/* Hồ sơ: lưu qua backend, xử lý ảnh và dựng các thành phần của trang. */
(function () {
  const select = SG.select;
  const projectLinks = {
    github: 'https://github.com/qzie204/SmartGardenIOT',
    figma: 'https://www.figma.com/design/xgHBhENazbuOp2qEnhhsKh/SmartGarden?node-id=0-1&t=VoRbXyS2PHbkL9PO-1',
    report: 'https://docs.google.com/document/d/1PgiIvzgVH1MukRaMEG3cbAkR8ifRrRuF/edit?usp=sharing&ouid=115953072456834254753&rtpof=true&sd=true'
  };
  const fields = [
    ['name', 'Họ và tên', 'text'],
    ['studentId', 'Mã sinh viên', 'text'],
    ['className', 'Lớp', 'text'],
    ['email', 'Email', 'email'],
    ['github', 'Liên kết GitHub', 'url'],
    ['figma', 'Liên kết Figma', 'url'],
    ['postman', 'Liên kết Postman', 'url'],
    ['report', 'Liên kết báo cáo PDF', 'url']
  ];
  const defaults = {
    ...SG.PROFILE,
    avatar: ''
  };
  function isValidAvatar(value) {
    if (typeof value !== 'string' || value.length >= 500000) {
      return false;
    }
    const imageDataPattern = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
    return imageDataPattern.test(value);
  }
  SG.loadProfile = function loadProfile() {
    Object.assign(SG.PROFILE, defaults, SG.api.userInfo());
  };

  function getInitial() {
    const nameParts = SG.PROFILE.name.trim().split(/\s+/);
    const lastNamePart = nameParts.at(-1);
    const displayName = lastNamePart || SG.state.user || 'U';
    return displayName.charAt(0).toUpperCase();
  }

  function renderAvatar() {
    const avatar = SG.PROFILE.avatar;
    if (isValidAvatar(avatar)) {
      return `<img src="${avatar}" alt="Ảnh đại diện">`;
    }
    const initial = getInitial();
    return SG.escapeHtml(initial);
  }

  async function saveProfile(next) {
    // Dùng hồ sơ backend trả về để cập nhật đồng thời trang và tên/ảnh đại diện ở thanh điều hướng.
    const profile = await SG.api.saveProfile(next);
    Object.assign(SG.PROFILE, profile);
    renderProfilePage();
    SG.updateIdentity();
  }

  SG.updateIdentity = function updateIdentity() {
    select('#side-name').textContent = SG.PROFILE.name || SG.state.user || 'Tài khoản';
    const avatarMarkup = renderAvatar();
    select('#side-avatar').innerHTML = avatarMarkup;
    select('#profile-shortcut').innerHTML = avatarMarkup;
  };

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();

      image.onload = () => {
        resolve(image);
      };

      image.onerror = () => {
        reject(new Error('Không đọc được ảnh. Vui lòng thử file khác.'));
      };
      image.src = url;
    });
  }

  function createAvatarDataUrl(image) {
    if (!image.naturalWidth || !image.naturalHeight) {
      throw new Error('Ảnh không hợp lệ.');
    }
    // Cắt giữa ảnh và thu nhỏ trước khi lưu dữ liệu ảnh vào hồ sơ.
    const avatarSize = 384;
    const cropSize = Math.min(image.naturalWidth, image.naturalHeight);
    const cropLeft = (image.naturalWidth - cropSize) / 2;
    const cropTop = (image.naturalHeight - cropSize) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = avatarSize;
    canvas.height = avatarSize;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, avatarSize, avatarSize);
    context.drawImage(image, cropLeft, cropTop, cropSize, cropSize, 0, 0, avatarSize, avatarSize);
    return canvas.toDataURL('image/jpeg', 0.86);
  }

  async function uploadAvatar(file) {
    if (!file) {
      return;
    }
    const error = select('#avatar-error');
    error.textContent = '';
    const supportedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!supportedTypes.includes(file.type)) {
      error.textContent = 'Chọn ảnh JPG, PNG hoặc WebP.';
      return;
    }
    const maxFileBytes = 5 * 1024 * 1024;
    if (file.size > maxFileBytes) {
      error.textContent = 'Ảnh tối đa 5 MB. Vui lòng chọn ảnh nhỏ hơn.';
      return;
    }
    const button = select('#upload-avatar');
    button.disabled = true;
    button.innerHTML = SG.renderIcon('ph-spinner spin') + ' Đang xử lý ảnh…';
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      const avatar = createAvatarDataUrl(image);
      await saveProfile({ avatar });
      SG.toast('Đã cập nhật ảnh đại diện.');
    } catch (err) {
      select('#avatar-error').textContent = err.message;
    } finally {
      URL.revokeObjectURL(url);
      // saveProfile có thể đã vẽ lại nút tải ảnh, nên phải lấy lại nút hiện tại.
      const current = select('#upload-avatar');
      if (current) {
        current.disabled = false;
        const uploadLabel = getAvatarUploadLabel(SG.PROFILE);
        current.innerHTML = SG.renderIcon('ph-upload-simple') + ' ' + uploadLabel;
      }
    }
  }

  function renderProfileField([key, label, type]) {
    let fieldClass = 'field ';
    let maxLength = 120;
    let placeholder = 'Chưa cập nhật';
    if (type === 'url') {
      fieldClass = 'field full';
      maxLength = 500;
      placeholder = 'https://…';
    }
    let autocomplete = '';
    if (key === 'name' || key === 'email') {
      autocomplete = `autocomplete="${key}"`;
    }
    return [
      `<label class="${fieldClass}">${label}`,
      `<input name="${key}" type="${type}" value="${SG.escapeHtml(SG.PROFILE[key])}"`,
      ` maxlength="${maxLength}" placeholder="${placeholder}"`,
      ` ${autocomplete}>`,
      '</label>'
    ].join('');
  }

  function openProfileEditor() {
    const fieldMarkup = fields.map(renderProfileField);
    const formFields = fieldMarkup.join('');
    const body = [
      `<form id="profile-form">`,
      `<div class="form-grid">${formFields}</div>`,
      `<p class="err" id="profile-error" role="alert">`,
      `</p>`,
      `<div class="dialog-actions">`,
      `<button type="button" class="btn" data-close>Hủy</button>`,
      `<button type="submit" class="btn primary">Lưu thay đổi</button>`,
      `</div>`,
      `</form>`
    ].join('');
    const dialog = SG.dialog('Chỉnh sửa hồ sơ', body);

    dialog.querySelector('form').onsubmit = async function submitProfile(event) {
      event.preventDefault();
      const data = new FormData(event.target);
      // Dùng cùng danh sách trường với phần dựng form để gửi đúng tên trường cho API.
      const updatedProfile = {};
      for (const [key, label, type] of fields) {
        const enteredValue = data.get(key) || '';
        const value = String(enteredValue).trim();
        if (type === 'url' && value && !SG.getSafeUrl(value)) {
          select('#profile-error').textContent = label + ' phải bắt đầu bằng http:// hoặc https://.';
          return;
        }
        updatedProfile[key] = value;
      }
      try {
        await saveProfile(updatedProfile);
        dialog.close();
        SG.toast('Đã lưu thay đổi hồ sơ.');
      } catch (error) {
        select('#profile-error').textContent = error.message;
      }
    };
  }

  function getAvatarUploadLabel(profile) {
    if (profile.avatar) {
      return 'Đổi ảnh';
    }
    return 'Thêm ảnh';
  }

  function renderProfileCard() {
    const profile = SG.PROFILE;
    const uploadLabel = getAvatarUploadLabel(profile);
    let removeAvatarButton = '';
    if (profile.avatar) {
      removeAvatarButton = '<button class="text-btn muted" id="remove-avatar">Xóa ảnh</button>';
    }
    const details = [
      ['Mã sinh viên', profile.studentId],
      ['Lớp', profile.className],
      ['Email', profile.email]
    ];
    const detailRows = details.map(([label, value]) => {
      return `<div><dt>${label}</dt><dd>${SG.escapeHtml(value || 'Chưa cập nhật')}</dd></div>`;
    }).join('');
    select('#prof').innerHTML = [
      `<div class="avatar-editor">`,
      `<span class="avatar profile-avatar">${renderAvatar()}</span>`,
      `<button class="avatar-camera" id="avatar-camera" aria-label="Chọn ảnh đại diện">${SG.renderIcon('ph-camera')}</button>`,
      `</div>`,
      `<div class="avatar-actions">`,
      '<button class="text-btn" id="upload-avatar">',
      `${SG.renderIcon('ph-upload-simple')} ${uploadLabel}</button>`,
      removeAvatarButton,
      '</div>',
      `<input type="file" id="avatar-file" accept="image/jpeg,image/png,image/webp" hidden>`,
      `<p class="avatar-hint">JPG, PNG, WebP · Tối đa 5 MB</p>`,
      `<p class="err" id="avatar-error" role="alert">`,
      `</p>`,
      `<h2>${SG.escapeHtml(profile.name || 'Hồ sơ của bạn')}</h2>`,
      `<p class="profile-user">@${SG.escapeHtml(SG.state.user || '')}</p>`,
      `<dl>${detailRows}</dl>`,
      `<button class="btn" id="edit-profile">${SG.renderIcon('ph-pencil-simple')} Chỉnh sửa hồ sơ</button>`,
      `<button class="text-btn" id="clear-profile" style="margin-top:14px">Xóa thông tin đã lưu</button>`
    ].join('');
  }

  function renderResourceLink(resource) {
    const safeUrl = SG.getSafeUrl(resource.url);
    let tag = 'div';
    let attributes = '';
    let actionIcon = 'ph-minus';
    let note = '<p>Chưa thêm liên kết</p>';

    // Tên file tải về do dự án khai báo, không lấy từ dữ liệu hồ sơ.
    if (resource.openPostman) {
      // Chỉ cho phép giao thức ứng dụng cố định này, không lấy URI từ hồ sơ.
      tag = 'a';
      actionIcon = 'ph-arrow-up-right';
      attributes = 'href="postman://" aria-label="Mở ứng dụng Postman trên máy"';
      note = '';
    } else if (resource.fileName) {
      const filePath = '/assets/documents/' + encodeURIComponent(resource.fileName);
      tag = 'a';
      actionIcon = 'ph-download-simple';
      attributes = `href="${filePath}" download="${resource.fileName}" aria-label="Tải ${resource.title}"`;
      note = '';
    } else if (safeUrl) {
      tag = 'a';
      actionIcon = 'ph-arrow-up-right';
      attributes = `href="${SG.escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Mở ${resource.title} trong tab mới"`;
      note = '';
    }

    return [
      `<${tag} class="resource-link" ${attributes}>`,
      `<div class="resource-link-top">${SG.renderIcon(resource.icon)}${SG.renderIcon(actionIcon)}</div>`,
      `<b>${resource.title}</b>`,
      `<p>${resource.description}</p>`,
      note,
      `</${tag}>`
    ].join('');
  }

  function renderResourceLinks() {
    const resources = [
      { icon: 'ph-github-logo', title: 'GitHub', description: 'Mã nguồn dự án', url: projectLinks.github },
      { icon: 'ph-figma-logo', title: 'Figma', description: 'Thiết kế giao diện', url: projectLinks.figma },
      {
        icon: 'ph-file-doc',
        title: 'Báo cáo dự án',
        description: 'Xem báo cáo trên Google Docs',
        url: projectLinks.report
      },
      {
        icon: 'ph-package',
        title: 'API Postman',
        description: 'Mở ứng dụng Postman trên máy',
        openPostman: true
      }
    ];

    const resourceCards = resources.map(renderResourceLink);
    select('#links').innerHTML = resourceCards.join('');
  }

  async function removeAvatar() {
    try {
      await saveProfile({ avatar: '' });
      SG.toast('Đã xóa ảnh đại diện.');
    } catch (error) {
      select('#avatar-error').textContent = error.message;
    }
  }

  async function confirmClearProfile() {
    try {
      await saveProfile(defaults);
      select('#dlg').close();
      SG.toast('Đã xóa thông tin hồ sơ đã lưu.');
    } catch (error) {
      select('#clear-error').textContent = error.message;
    }
  }

  function openClearProfileDialog() {
    SG.dialog('Xóa thông tin hồ sơ?', [
      '<p>Ảnh đại diện, tên, mã sinh viên, lớp, email và các liên kết đã lưu của tài khoản này sẽ được xóa.</p>',
      '<p class="err" id="clear-error" role="alert"></p>',
      '<div class="dialog-actions">',
      '<button class="btn" data-close>Giữ lại</button>',
      '<button class="btn primary" id="confirm-clear">Xóa thông tin</button>',
      '</div>'
    ].join(''));
    select('#confirm-clear').onclick = confirmClearProfile;
  }

  function bindProfileEvents() {
    const fileInput = select('#avatar-file');
    function openAvatarPicker() {
      fileInput.click();
    }
    select('#avatar-camera').onclick = openAvatarPicker;
    select('#upload-avatar').onclick = openAvatarPicker;

    fileInput.onchange = function handleAvatarFile(event) {
      const file = event.target.files[0];
      event.target.value = '';
      uploadAvatar(file);
    };
    const removeAvatarButton = select('#remove-avatar');
    if (removeAvatarButton) {
      removeAvatarButton.onclick = removeAvatar;
    }
    select('#edit-profile').onclick = openProfileEditor;
    select('#clear-profile').onclick = openClearProfileDialog;
  }

  function renderProfilePage() {
    renderProfileCard();
    renderResourceLinks();
    bindProfileEvents();
  }

  SG.renderProfile = renderProfilePage;
})();
