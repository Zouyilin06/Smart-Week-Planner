/* ==========================================================================
   WORLD M — Cron Precision
   Full-Bleed 3-Pane Hairline · Inter Tabular · Ember #e5482b · Surgical Snap
   ========================================================================== */
(function () {
  'use strict';

  const plugin = {
    key: 'm',
    label: 'M · Cron Precision',
    shortLabel: 'M · Cron',
    dna: 'Full-Bleed 3-Pane Hairline · Inter Tabular · Ember #e5482b · Surgical Snap',
    lightBg: '#f7f7f6',
    darkBg: '#0b0c0e',
    dragSpring: {
      stiffness: 920,
      damping: 60,
      liftScale: 1.015,
      maxTilt: 0,
      tiltFactor: 0,
      settleMs: 140
    },
    mount() {},
    unmount() {}
  };

  if (typeof window !== 'undefined' && typeof window.registerWorldPlugin === 'function') {
    window.registerWorldPlugin('m', plugin);
  } else if (typeof window !== 'undefined') {
    window.WORLD_PLUGINS = window.WORLD_PLUGINS || {};
    window.WORLD_PLUGINS.m = plugin;
  }
})();
