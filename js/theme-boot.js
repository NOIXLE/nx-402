// Runs synchronously in <head> to apply the saved theme before first paint
// (prevents a dark→light flash).
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('nx-402.settings.v2') || 'null');
    if (s && (s.theme === 'light' || s.theme === 'dark')) {
      document.documentElement.dataset.theme = s.theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = s.theme === 'light' ? '#f5f5f7' : '#1c222c';
    }
  } catch (e) { /* storage unavailable: keep the default theme */ }
})();
