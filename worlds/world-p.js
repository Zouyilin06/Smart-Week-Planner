/* ==========================================================================
   WORLD P — Cupertino Native Plugin
   macOS Sequoia & Apple HIG · Native system font stack · Zero decorative loops
   ========================================================================== */
(function () {
  'use strict';

  const worldPPlugin = {
    key: 'p',
    label: 'P · Cupertino Native',
    shortLabel: 'P · Native',
    dna: 'macOS Sequoia & Apple HIG · Native System Stack · Translucent Overlays · Specular Event Pills',
    lightBg: '#f5f5f7',
    darkBg: '#1c1c1e',
    dragSpring: {
      stiffness: 720,
      damping: 46,
      liftScale: 1.02,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 160
    },

    mount() {},
    unmount() {}
  };

  if (typeof window !== 'undefined') {
    if (typeof window.registerWorldPlugin === 'function') {
      window.registerWorldPlugin('p', worldPPlugin);
    } else {
      window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
      window.WORLD_PLUGINS.p = worldPPlugin;
    }
  }
})();
