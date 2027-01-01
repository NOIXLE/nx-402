// Settings saved under the former name (NX-402) are copied once, before anything reads them.
(function () {
  try {
    ['settings.v2', 'paint.v1', 'dock.v1', 'windows.v1', 'keys.v1'].forEach(function (k) {
      var old = localStorage.getItem('nx-402.' + k);
      if (old !== null && localStorage.getItem('nx-eye.' + k) === null) localStorage.setItem('nx-eye.' + k, old);
    });
  } catch (e) { /* storage unavailable */ }
})();
// Runs synchronously in <head> to apply the saved theme before first paint
// (prevents a dark→light flash).
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('nx-eye.settings.v2') || 'null');
    if (s && (s.theme === 'light' || s.theme === 'dark')) {
      document.documentElement.dataset.theme = s.theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = s.theme === 'light' ? '#f5f5f7' : '#1c222c';
    }
  } catch (e) { /* storage unavailable: keep the default theme */ }
})();
