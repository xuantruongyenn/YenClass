document.addEventListener('click', event => {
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
  document.querySelectorAll('details.mobile-menu[open]').forEach(m => m.removeAttribute('open'));
});
