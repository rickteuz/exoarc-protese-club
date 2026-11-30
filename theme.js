(() => {
  const key = 'exo-theme';
  const valid = (value) => value === 'dark' || value === 'light';
  let theme = 'light';
  try {
    const saved = localStorage.getItem(key);
    if (valid(saved)) theme = saved;
  } catch { /* Private browsing can disable storage; light remains the default. */ }

  const icon = (name) => name === 'dark'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.2A8.5 8.5 0 0 1 8.8 3.8 8.6 8.6 0 1 0 20.2 15.2Z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>';
  const updateButtons = () => document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
    if (button.dataset.renderedTheme === theme) return;
    const next = theme === 'light' ? 'dark' : 'light';
    const label = `Alternar para o modo ${next === 'dark' ? 'escuro' : 'claro'}`;
    button.innerHTML = icon(next);
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.dataset.renderedTheme = theme;
  });
  const apply = (next, persist = true) => {
    if (!valid(next)) return;
    theme = next;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    if (persist) try { localStorage.setItem(key, theme); } catch { /* Theme still works for this page. */ }
    updateButtons();
    document.dispatchEvent(new CustomEvent('exo-theme-change', { detail: { theme } }));
  };

  apply(theme, false);
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-theme-toggle]');
    if (button) apply(theme === 'light' ? 'dark' : 'light');
  });
  new MutationObserver(updateButtons).observe(document.documentElement, { childList: true, subtree: true });
})();
