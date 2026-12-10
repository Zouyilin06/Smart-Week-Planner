/* ==========================================================================
   WORLD O — Paper & Ink Folio Plugin
   Warm Tomoe paper · Newsreader + DM Sans · Zero decorative loops
   ========================================================================== */
(function () {
  'use strict';

  const worldOPlugin = {
    key: 'o',
    label: 'O · Paper & Ink Folio',
    shortLabel: 'O · Folio',
    dna: 'Warm Tomoe Paper & Ink · Newsreader Serif & DM Sans · Borderless Quiet Folio · Paper-Slip Events',
    lightBg: '#f6f3ec',
    darkBg: '#16171b',
    dragSpring: {
      stiffness: 520,
      damping: 38,
      liftScale: 1.02,
      maxTilt: 0.6,
      tiltFactor: 0.0012,
      settleMs: 190
    },

    mount() {},
    unmount() {}
  };

  if (typeof window !== 'undefined') {
    if (typeof window.registerWorldPlugin === 'function') {
      window.registerWorldPlugin('o', worldOPlugin);
    } else {
      window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
      window.WORLD_PLUGINS.o = worldOPlugin;
    }
  }
})();
