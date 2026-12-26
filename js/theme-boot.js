// Se ejecuta de forma síncrona en <head> para aplicar el tema guardado
// antes del primer pintado y evitar el parpadeo oscuro→claro.
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('scrapStudio.settings.v2') || 'null');
    if (s && (s.theme === 'light' || s.theme === 'dark')) {
      document.documentElement.dataset.theme = s.theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = s.theme === 'light' ? '#f5f5f7' : '#0e0e10';
    }
  } catch (e) { /* almacenamiento no disponible: usar tema por defecto */ }
})();
