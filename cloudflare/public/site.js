let deferredPrompt = null;

const isStandalone = () =>
  Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator?.standalone === true
  );

function detectPlatform() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function updateInstallButtons() {
  const installed = isStandalone();
  document.querySelectorAll('[data-install-pwa]').forEach(btn => {
    const label = btn.querySelector('[data-install-label]');
    if (installed) {
      if (label) label.textContent = 'Đã cài đặt · Mở sổ lớp';
      else btn.textContent = 'Mở app';
    } else if (deferredPrompt) {
      if (label) label.textContent = 'Cài đặt miễn phí ngay';
    }
  });
  const hint = document.querySelector('[data-install-hint]');
  if (hint) {
    if (installed) hint.textContent = 'Hofuda đã được cài sẵn trên thiết bị này. Bấm nút trên để mở sổ lớp ngay.';
    else if (deferredPrompt) hint.textContent = 'Thiết bị của bạn hỗ trợ cài đặt 1 chạm — bấm nút trên để thêm Hofuda ngay lập tức.';
  }
}

function selectPlatformTab(platform) {
  document.querySelectorAll('[data-platform-tab]').forEach(tab => {
    const active = tab.dataset.platformTab === platform;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-platform-pane]').forEach(pane => {
    pane.hidden = pane.dataset.platformPane !== platform;
  });
}

function openInstallModal() {
  const modal = document.getElementById('install-modal');
  if (!modal) return;
  selectPlatformTab(detectPlatform());
  modal.hidden = false;
  document.body.classList.add('modal-open');
}

function closeInstallModal() {
  const modal = document.getElementById('install-modal');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  document.body.classList.remove('modal-open');
}

async function handleInstallClick() {
  if (isStandalone()) {
    location.href = '/login';
    return;
  }
  if (deferredPrompt) {
    const prompt = deferredPrompt;
    deferredPrompt = null;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') {
        const hint = document.querySelector('[data-install-hint]');
        if (hint) hint.textContent = 'Đang cài đặt ứng dụng Hofuda lên thiết bị của bạn…';
      }
    } catch {
      openInstallModal();
    }
    updateInstallButtons();
    return;
  }
  openInstallModal();
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  deferredPrompt = event;
  updateInstallButtons();
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  closeInstallModal();
  const hint = document.querySelector('[data-install-hint]');
  if (hint) hint.textContent = 'Đã cài đặt Hofuda thành công! Bạn có thể mở app từ màn hình chính bất cứ lúc nào.';
  updateInstallButtons();
});

document.addEventListener('click', event => {
  const installBtn = event.target.closest?.('[data-install-pwa]');
  if (installBtn) {
    event.preventDefault();
    handleInstallClick();
    return;
  }

  const tabBtn = event.target.closest?.('[data-platform-tab]');
  if (tabBtn) {
    selectPlatformTab(tabBtn.dataset.platformTab);
    return;
  }

  if (event.target.closest?.('[data-close-install]') || event.target.id === 'install-modal') {
    closeInstallModal();
    return;
  }

  const menus = document.querySelectorAll('details.mobile-menu[open]');
  if (!menus.length) return;
  for (const menu of menus) {
    const inside = menu.contains(event.target);
    const clickedLink = event.target.closest?.('a');
    if (!inside || (inside && clickedLink)) menu.removeAttribute('open');
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  closeInstallModal();
  document.querySelectorAll('details.mobile-menu[open]').forEach(m => m.removeAttribute('open'));
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

updateInstallButtons();
