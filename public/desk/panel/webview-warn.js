// Adapted from PhoneBox (MIT, © Ersin Koç), github.com/ersinkoc/phonebox @ bd2f626.
// Moved out of index.html: Tethernet's CSP allows no inline scripts.
(function () {
  try {
    if (/[?&]preview(?:[=&]|$)/.test(location.search)) return;
    if (window.CSS && typeof CSS.supports === 'function' && CSS.supports('font-size', '1cqw')) return;
    try { if (sessionStorage.getItem('pb-wv-dismissed') === '1') return; } catch (_) {}
    var el = document.getElementById('webviewWarn'), btn = document.getElementById('webviewWarnClose');
    if (!el) return;
    el.hidden = false; el.style.display = 'flex';
    if (btn) btn.onclick = function (e) {
      e.stopPropagation();
      el.style.display = ''; el.hidden = true;
      try { sessionStorage.setItem('pb-wv-dismissed', '1'); } catch (_) {}
    };
  } catch (_) {}
})();
