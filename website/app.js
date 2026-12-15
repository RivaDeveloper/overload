// Overload site behavior: external links, scroll reveals, footer year,
// and optional Firebase Analytics (enabled only when firebase-config.js
// has real values).

(function () {
  const SITE = window.OVERLOAD_SITE || {};
  const nexusUrl = SITE.nexusModsUrl && !String(SITE.nexusModsUrl).includes('YOUR_')
    ? SITE.nexusModsUrl
    : 'https://www.nexusmods.com/cyberpunk2077/searchresults?search=overload';
  document.querySelectorAll('[data-nexus-link]').forEach((a) => {
    a.setAttribute('href', nexusUrl);
  });
  if (SITE.downloadUrl) {
    document.querySelectorAll('[data-download-link]').forEach((a) => {
      a.setAttribute('href', SITE.downloadUrl);
    });
  }
  if (SITE.buyMeACoffeeUrl) {
    document.querySelectorAll('a[href*="buymeacoffee.com"]').forEach((a) => {
      a.setAttribute('href', SITE.buyMeACoffeeUrl);
    });
  }

  const yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  const revealEls = document.querySelectorAll('.feat, .how-card, .shot-grid figure, .dl-card, .faq-list details');
  if ('IntersectionObserver' in window) {
    revealEls.forEach((el) => el.classList.add('reveal'));
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    revealEls.forEach((el) => io.observe(el));
  }

  async function initAnalytics() {
    const cfg = window.OVERLOAD_FIREBASE_CONFIG;
    if (!cfg || !cfg.measurementId || String(cfg.measurementId).includes('REPLACE')) return;
    try {
      const [{ initializeApp }, { getAnalytics, logEvent }] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.0/firebase-analytics.js'),
      ]);
      const app = initializeApp(cfg);
      const analytics = getAnalytics(app);
      logEvent(analytics, 'page_view');
      document.querySelectorAll('[data-nexus-link], [data-download-link]').forEach((a) => {
        a.addEventListener('click', () => logEvent(analytics, 'download_click'));
      });
      document.querySelectorAll('a[href*="buymeacoffee.com"]').forEach((a) => {
        a.addEventListener('click', () => logEvent(analytics, 'coffee_click'));
      });
    } catch {
      // Analytics is optional — the site works fully without it.
    }
  }
  initAnalytics();
})();
