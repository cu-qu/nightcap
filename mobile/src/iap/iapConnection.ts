type ExpoIapModule = typeof import("expo-iap");

let storeModule: ExpoIapModule | null = null;
let modulePromise: Promise<ExpoIapModule> | null = null;
let initPromise: Promise<void> | null = null;
let connectionRefs = 0;

async function loadStoreModule(): Promise<ExpoIapModule> {
  if (storeModule) return storeModule;
  storeModule = await import("expo-iap");
  return storeModule;
}

function resetConnectionState(): void {
  storeModule = null;
  modulePromise = null;
  initPromise = null;
}

async function ensureInitialized(module: ExpoIapModule): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const connected = await module.initConnection();
      if (!connected) {
        initPromise = null;
        throw new Error("Could not connect to the in-app purchase store.");
      }
    })();
  }
  await initPromise;
}

/** Import expo-iap without connecting (register listeners before init). */
export function preloadIapModule(): Promise<ExpoIapModule> {
  if (!modulePromise) {
    modulePromise = loadStoreModule();
  }
  return modulePromise;
}

/** Share one StoreKit / Play connection across mounted screens. */
export async function acquireIapConnection(): Promise<ExpoIapModule> {
  connectionRefs += 1;
  try {
    const module = await preloadIapModule();
    await ensureInitialized(module);
    return module;
  } catch (error) {
    connectionRefs = Math.max(0, connectionRefs - 1);
    if (connectionRefs === 0) {
      resetConnectionState();
    }
    throw error;
  }
}

export function releaseIapConnection(): void {
  connectionRefs = Math.max(0, connectionRefs - 1);
  if (connectionRefs > 0) return;

  const module = storeModule;
  resetConnectionState();
  if (module) void module.endConnection();
}