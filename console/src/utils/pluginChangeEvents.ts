const PLUGIN_CHANGE_EVENT = "qwenpaw:plugins-changed";
const PLUGIN_CHANGE_CHANNEL = "qwenpaw:plugins-changed";
const PLUGIN_CHANGE_STORAGE_KEY = "qwenpaw:plugins-changed-at";

let channel: BroadcastChannel | null = null;

function crossTabChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (channel) return channel;
  try {
    channel = new BroadcastChannel(PLUGIN_CHANGE_CHANNEL);
  } catch {
    channel = null;
  }
  return channel;
}

function broadcastToOtherTabs(): void {
  const tabChannel = crossTabChannel();
  if (tabChannel) {
    tabChannel.postMessage("changed");
    return;
  }
  try {
    localStorage.setItem(
      PLUGIN_CHANGE_STORAGE_KEY,
      `${Date.now()}-${Math.random()}`,
    );
  } catch {
    // Storage can be unavailable in private modes; the local event still
    // reaches this tab, and there is no portable fallback left.
  }
}

export function notifyPluginChange(): void {
  window.dispatchEvent(new Event(PLUGIN_CHANGE_EVENT));
  broadcastToOtherTabs();
}

export function subscribeToPluginChanges(listener: () => void): () => void {
  window.addEventListener(PLUGIN_CHANGE_EVENT, listener);

  const tabChannel = crossTabChannel();
  let onMessage: ((event: MessageEvent) => void) | null = null;
  let onStorage: ((event: StorageEvent) => void) | null = null;

  if (tabChannel) {
    onMessage = () => listener();
    tabChannel.addEventListener("message", onMessage);
  } else {
    onStorage = (event) => {
      if (event.key === PLUGIN_CHANGE_STORAGE_KEY) listener();
    };
    window.addEventListener("storage", onStorage);
  }

  return () => {
    window.removeEventListener(PLUGIN_CHANGE_EVENT, listener);
    if (tabChannel && onMessage) {
      tabChannel.removeEventListener("message", onMessage);
    }
    if (onStorage) {
      window.removeEventListener("storage", onStorage);
    }
  };
}
