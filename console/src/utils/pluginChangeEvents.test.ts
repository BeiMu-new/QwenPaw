import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  notifyPluginChange,
  subscribeToPluginChanges,
} from "./pluginChangeEvents";

describe("pluginChangeEvents", () => {
  beforeEach(() => {
    vi.stubGlobal("BroadcastChannel", undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("notifies the current tab without waiting for a storage round trip", () => {
    const listener = vi.fn();
    const stop = subscribeToPluginChanges(listener);

    notifyPluginChange();

    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it("broadcasts through storage when BroadcastChannel is unavailable", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const listener = vi.fn();
    const stop = subscribeToPluginChanges(listener);

    notifyPluginChange();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "qwenpaw:plugins-changed-at",
      expect.any(String),
    );

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "qwenpaw:plugins-changed-at",
        newValue: "changed",
      }),
    );
    expect(listener).toHaveBeenCalledTimes(2);

    stop();
  });

  it("stops listening to storage events after unsubscribe", () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const listener = vi.fn();
    const stop = subscribeToPluginChanges(listener);
    stop();

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "qwenpaw:plugins-changed-at",
        newValue: "changed",
      }),
    );

    expect(listener).not.toHaveBeenCalled();
  });
});
