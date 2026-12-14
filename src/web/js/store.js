// Shared mutable client state. Views keep their own DOM references locally.

export const state = {
  authenticated: false,
  username: '',
  overview: null,
  overviewInFlight: null,
  activeView: null,
  route: { name: 'titles' },
  lastHeaderSig: null,
  lastBannerSig: null,
  // Settings state (used by the settings view and its sections).
  settingsServer: null,
  settingsDraft: null,
  settingsTab: 'language',
  settingsRefs: null,
  settingsTabButtons: {},
  backendUi: [],
  backendUid: 0,
  metadataCreds: {},
};
