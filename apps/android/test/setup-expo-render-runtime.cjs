const { installExpoGlobalPolyfill } = require("expo-modules-core/src/polyfill/dangerous-internal");

jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);
jest.mock("@react-native-community/netinfo", () =>
  require("@react-native-community/netinfo/jest/netinfo-mock"),
);

global.__DEV__ = false;
installExpoGlobalPolyfill();

// Render tests do not have an Android update service.
globalThis.expo.modules.ExpoUpdates = {
  addListener: () => ({ remove() {} }),
  initialContext: { sequenceNumber: 0 },
  isEnabled: false,
};

class RenderFileSystemValue {}

globalThis.expo.modules.FileSystem = {
  availableDiskSpace: 0,
  bundleDirectory: "file:///bundle/",
  cacheDirectory: "file:///cache/",
  documentDirectory: "file:///documents/",
  FileSystemDirectory: RenderFileSystemValue,
  FileSystemDownloadTask: RenderFileSystemValue,
  FileSystemFile: RenderFileSystemValue,
  FileSystemUploadTask: RenderFileSystemValue,
  FileSystemWatcher: RenderFileSystemValue,
  info: () => ({ exists: false }),
  totalDiskSpace: 0,
};
globalThis.expo.modules.ExpoSecureStore = {
  AFTER_FIRST_UNLOCK: 1,
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 2,
  ALWAYS: 3,
  ALWAYS_THIS_DEVICE_ONLY: 4,
  deleteValueWithKeyAsync: async () => undefined,
  getValueWithKeyAsync: async () => null,
  setValueWithKeyAsync: async () => undefined,
  WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 5,
  WHEN_UNLOCKED: 6,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
};
globalThis.expo.modules.ExponentConstants = {
  appOwnership: null,
  executionEnvironment: "bare",
  manifest: null,
  sessionId: "render-test",
};
globalThis.expo.modules.ExpoLinking = {
  addListener: () => ({ remove: () => undefined }),
  clearInitialURL: () => undefined,
  getLinkingURL: () => null,
};
globalThis.expo.modules.ExpoFetchModule = {};
globalThis.expo.modules.ExpoFontLoader = {
  getLoadedFonts: () => [],
  isLoaded: () => false,
  loadAsync: async () => undefined,
};
globalThis.expo.modules.ExpoAsset = {
  downloadAsync: async (url) => url,
};
globalThis.expo.modules.ExpoSQLite = {
  bundledExtensions: {},
  defaultDatabaseDirectory: "file:///databases/",
  ensureDatabasePathExistsAsync: async () => undefined,
  ensureDatabasePathExistsSync: () => undefined,
  NativeDatabase: class RenderSQLiteDatabase {},
  NativeSession: class RenderSQLiteSession {},
  NativeStatement: class RenderSQLiteStatement {},
};
globalThis.expo.modules.ExpoUI = {
  getMaterialColors: () => ({}),
  isDynamicColorAvailable: false,
  SwitchDefaultIconSize: 0,
  ToggleButtonIconSize: 0,
  ToggleButtonIconSpacing: 0,
  ViewPrototypes: {},
};
globalThis.expo.modules.ExpoVideo = {
  clearVideoCacheAsync: async () => undefined,
  getCurrentVideoCacheSize: () => 0,
  isPictureInPictureSupported: () => false,
  setVideoCacheSizeAsync: async () => undefined,
  VideoPlayer: class RenderVideoPlayer {},
  VideoThumbnail: class RenderVideoThumbnail {},
};
globalThis.expo.modules.ExpoLibghostty = {
  releasePersistentSession: async () => undefined,
};
globalThis.expo.getViewConfig = () => ({ directEventTypes: {}, validAttributes: {} });
process.env.EXPO_OS = "web";
process.env.EXPO_PUBLIC_USE_RN_FETCH = "1";

const emptyQueryResult = { rows: [], rowsAffected: 0 };
const emptyDatabase = {
  close: () => undefined,
  execute: async () => emptyQueryResult,
  executeBatch: async () => [],
  executeRaw: async () => [],
  executeRawSync: () => [],
  executeSync: () => emptyQueryResult,
  executeWithHostObjects: async () => emptyQueryResult,
  flushPendingReactiveQueries: async () => undefined,
  prepareStatement: () => ({
    bind: async () => undefined,
    bindSync: () => undefined,
    execute: async () => emptyQueryResult,
  }),
};
global.__OPSQLiteProxy = { open: () => emptyDatabase };

const { NativeModules } = require("react-native");
NativeModules.OPSQLite = { getConstants: () => ({}) };

// WHY: Render tests exercise production telemetry scheduling, whose deferred flush must not own the Node process lifetime.
const platformSetTimeout = global.setTimeout;
global.setTimeout = (...args) => {
  const timer = platformSetTimeout(...args);
  timer.unref?.();
  return timer;
};
const platformSetInterval = global.setInterval;
global.setInterval = (...args) => {
  const timer = platformSetInterval(...args);
  timer.unref?.();
  return timer;
};
