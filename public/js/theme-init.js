// Runs before the page paints: theme, palette and platform skin are in place from the first frame (no flash of the wrong look).
(function () {
  var root = document.documentElement;
  try { var t = JSON.parse(localStorage.getItem('tether.theme')); if (t === 'light' || t === 'dark') root.dataset.theme = t; } catch (e) {}
  try {
    var vars = JSON.parse(localStorage.getItem('tether.tonalVars') || 'null');
    if (vars) for (var k in vars) root.style.setProperty(k, vars[k]);
  } catch (e) {}
  var ua = navigator.userAgent || '', q = '';
  try { q = new URLSearchParams(location.search).get('platform') || ''; } catch (e) {}
  var pick = q; try { if (!pick) pick = JSON.parse(localStorage.getItem('tether.skin')) || 'auto'; } catch (e) { pick = pick || 'auto'; }
  var platform = /Android/i.test(ua) ? 'android' : /Windows NT/i.test(ua) ? 'windows' : 'other';
  var wear = pick === 'windows' || pick === 'android' || pick === 'other' ? pick : pick === 'material' ? 'android' : pick === 'neutral' ? 'other' : platform;
  var narrow = window.matchMedia('(max-width: 860px)').matches;
  root.dataset.platform = platform;
  root.dataset.skin = narrow ? 'material' : wear === 'windows' ? 'fluent' : wear === 'android' ? 'material' : 'neutral';
  root.dataset.narrow = String(narrow);
})();
