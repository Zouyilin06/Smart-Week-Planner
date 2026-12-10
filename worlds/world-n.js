/* ==========================================================================
   WORLD N — Braun / Rams Grid
   Matte Chamfered Chassis · IBM Plex Mono · Top-Bar Blocks · Signal Orange
   ========================================================================== */
(function () {
  'use strict';

  const plugin = {
    key: 'n',
    label: 'N · Braun / Rams Grid',
    shortLabel: 'N · Braun',
    dna: 'Matte Chamfered Chassis · IBM Plex Mono · Top-Bar Blocks · Signal Orange',
    lightBg: '#f2f0ec',
    darkBg: '#161514',
    dragSpring: {
      stiffness: 1000,
      damping: 66,
      liftScale: 1.01,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 120
    },
    mount() {},
    unmount() {}
  };

  if (typeof window !== 'undefined' && typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('n', plugin);
  } else if (typeof window !== 'undefined') {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.n = plugin;
  }
})();
