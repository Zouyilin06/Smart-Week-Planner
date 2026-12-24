/* ==========================================================================
   WORLD Q — Atelier Teal (Generated with UI/UX Pro Max)
   Flat 2D Geometry · Teal #0F766E & Terracotta #C2410C · Bodoni Moda & Jost
   ========================================================================== */
(function () {
  'use strict';

  const plugin = {
    key: 'q',
    label: 'Q · Atelier Teal',
    shortLabel: 'Q · Atelier',
    dna: 'UI/UX Pro Max · Flat Teal #0F766E · Bodoni Moda & Jost · Zero Shadow',
    lightBg: '#f0fdfa',
    darkBg: '#081617',
    dragSpring: {
      stiffness: 860,
      damping: 54,
      liftScale: 1.015,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 150
    },
    mount() {},
    unmount() {}
  };

  if (typeof window !== 'undefined' && typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('q', plugin);
  } else if (typeof window !== 'undefined') {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.q = plugin;
  }
})();
