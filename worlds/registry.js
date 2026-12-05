/* ==========================================================================
   Smart Week Planner — World Plugin Registry & Resilient CDN Asset Loader
   ========================================================================== */

(function initWorldRegistry() {
  window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};

  window.registerWorldPlugin = function registerWorldPlugin(key, plugin) {
    if (!key || !plugin || typeof plugin !== 'object') return;
    window.WORLD_PLUGINS[key] = plugin;
  };

  const scriptCache = new Map();
  const stylesheetCache = new Map();
  const moduleCache = new Map();

  function isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  function getHead() {
    return document.head || document.documentElement;
  }

  window.WorldAssetLoader = {
    loadScript(url) {
      if (!url || typeof document === 'undefined' || isOffline()) {
        return Promise.resolve(false);
      }
      if (scriptCache.has(url)) {
        return scriptCache.get(url);
      }

      [...document.querySelectorAll('script[src]')].forEach((el) => {
        if ((el.src === url || el.getAttribute('src') === url) && el.dataset.failed === 'true') {
          el.remove();
        }
      });

      const existing = [...document.querySelectorAll('script[src]')].find(
        (el) => (el.src === url || el.getAttribute('src') === url) && el.dataset.failed !== 'true'
      );
      if (existing && existing.dataset.loaded === 'true') {
        const done = Promise.resolve(true);
        scriptCache.set(url, done);
        return done;
      }

      const promise = new Promise((resolve) => {
        try {
          const script = existing || document.createElement('script');
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            if (ok) {
              script.dataset.loaded = 'true';
              delete script.dataset.failed;
            } else {
              script.dataset.failed = 'true';
              scriptCache.delete(url);
              if (script.parentNode) script.remove();
            }
            resolve(ok);
          };

          script.addEventListener('load', () => finish(true), { once: true });
          script.addEventListener('error', () => finish(false), { once: true });

          if (!existing) {
            script.src = url;
            script.async = true;
            script.crossOrigin = 'anonymous';
            getHead().appendChild(script);
          }
        } catch {
          scriptCache.delete(url);
          resolve(false);
        }
      });

      scriptCache.set(url, promise);
      return promise;
    },

    loadStylesheet(url) {
      if (!url || typeof document === 'undefined' || isOffline()) {
        return Promise.resolve(false);
      }
      if (stylesheetCache.has(url)) {
        return stylesheetCache.get(url);
      }

      [...document.querySelectorAll('link[rel="stylesheet"]')].forEach((el) => {
        if ((el.href === url || el.getAttribute('href') === url) && el.dataset.failed === 'true') {
          el.remove();
        }
      });

      const existing = [...document.querySelectorAll('link[rel="stylesheet"]')].find(
        (el) => (el.href === url || el.getAttribute('href') === url) && el.dataset.failed !== 'true'
      );
      if (existing && (existing.sheet || existing.dataset.loaded === 'true')) {
        const done = Promise.resolve(true);
        stylesheetCache.set(url, done);
        return done;
      }

      const promise = new Promise((resolve) => {
        try {
          const link = existing || document.createElement('link');
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            if (ok) {
              link.dataset.loaded = 'true';
              delete link.dataset.failed;
            } else {
              link.dataset.failed = 'true';
              stylesheetCache.delete(url);
              if (link.parentNode) link.remove();
            }
            resolve(ok);
          };

          link.addEventListener('load', () => finish(true), { once: true });
          link.addEventListener('error', () => finish(false), { once: true });

          if (!existing) {
            link.rel = 'stylesheet';
            link.href = url;
            link.crossOrigin = 'anonymous';
            getHead().appendChild(link);
          }
        } catch {
          stylesheetCache.delete(url);
          resolve(false);
        }
      });

      stylesheetCache.set(url, promise);
      return promise;
    },

    loadModule(url) {
      if (!url || isOffline()) {
        return Promise.resolve(null);
      }
      if (moduleCache.has(url)) {
        return moduleCache.get(url);
      }

      let promise;
      try {
        promise = import(url).catch(() => {
          moduleCache.delete(url);
          return null;
        });
      } catch {
        promise = Promise.resolve(null);
      }

      moduleCache.set(url, promise);
      return promise;
    }
  };
})();
