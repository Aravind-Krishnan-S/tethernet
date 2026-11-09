try { const t = JSON.parse(localStorage.getItem('tether.theme')); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch {}
