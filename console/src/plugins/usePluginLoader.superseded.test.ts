// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { routeRegistry } from "./registry/store";
import { harnessRegistry } from "./harnesses";
import { loadHostUiDependencies } from "./hostUiDependencies";
import {
  fetchFrontendPlugins,
  loadAllPlugins,
  reloadFrontendPlugin,
  resetPawAppLoaderForTests,
} from "./usePluginLoader";
import {
  clearPluginSdkDeclarations,
  getPluginSdkDeclaration,
} from "./registry/pluginSdk";

vi.mock("./hostUiDependencies", () => ({
  loadHostUiDependencies: vi.fn(async () => undefined),
}));

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

/**
 * These cases share the loader's module-level state, and a load left in flight
 * by another case can land mid-case and rewrite `latestRecords`. Keeping them in
 * their own file gives vitest a fresh module instance, which removes that
 * interference without changing what they assert.
 */

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function plugin(id: string, type: string) {
  return {
    id,
    name: id,
    plugin_type: type,
    frontend_entry: "dist/index.js",
  };
}

/**
 * Serve a record whose build differs per version.
 *
 * The record names its build in `sdk_version`, and the loader writes the SDK of
 * the record it is about to evaluate into the registry before the import. That
 * entry is what proves which record was chosen — a fetch count cannot, because
 * a refused record is still fetched.
 */
function build(version: string) {
  return [
    {
      ...plugin("A", "app"),
      frontend_entry: `dist/${version}.js`,
      sdk_version: version,
      sdk_capabilities: ["themeTokens"],
    },
  ];
}

/**
 * Hand `URL.createObjectURL` the body the loader actually built.
 *
 * The default stub returns `export default true` for every blob, so the import
 * succeeds but nothing can be told apart. Recording each entry body by its byte
 * length lets the stub return that very script; a unique suffix keeps a repeated
 * data URL from being served out of the module cache, which would make a forced
 * reload look like a no-op.
 */
function serveRealSources(): {
  register: (body: string) => string;
  restore: () => void;
} {
  const bySize = new Map<number, string>();
  const previous = URL.createObjectURL;
  let sequence = 0;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    const body = bySize.get(blob.size) ?? "";
    sequence += 1;
    return `data:text/javascript,${encodeURIComponent(body)}//${sequence}`;
  });
  return {
    register: (body: string) => {
      bySize.set(new Blob([body]).size, body);
      return body;
    },
    restore: () => {
      URL.createObjectURL = previous;
    },
  };
}

describe("frontend plugin loader superseded reloads", () => {
  beforeEach(() => {
    resetPawAppLoaderForTests();
    routeRegistry.__resetForTests();
    harnessRegistry.syncCatalog([]);
    clearPluginSdkDeclarations();
    localStorage.removeItem("qwenpaw_auth_token");
    vi.restoreAllMocks();
    vi.mocked(loadHostUiDependencies).mockReset().mockResolvedValue(undefined);
    URL.createObjectURL = vi.fn(
      () => `data:text/javascript,${encodeURIComponent("export default true")}`,
    );
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
  });

  it("loads the newest record when a superseded catalog omits the plugin", async () => {
    // Reviewer repro (case 2): B's catalog request records the current version
    // of A, then A's own list arrives stale and predates A's install. That
    // response used to end the reload — the caller saw a rejection while the
    // older build stayed live, with no signal about which one was running. The
    // reload now waits for the request that superseded it and runs that record.
    const sources = serveRealSources();

    const both = (version = "1.0.0") => [
      {
        ...plugin("A", "app"),
        frontend_entry: `dist/${version}.js`,
        sdk_version: version,
        sdk_capabilities: ["themeTokens"],
      },
      plugin("B", "app"),
    ];

    let releaseSecond!: (response: Response) => void;
    const second = new Promise<Response>((resolve) => {
      releaseSecond = resolve;
    });

    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        const m = url.match(/\/frontend_plugin\/([^/]+)\/files\/(.+)$/);
        const version = (m?.[2] ?? "").replace("dist/", "").replace(".js", "");
        return new Response(
          sources.register(`export default ${JSON.stringify(version)};`),
          {
            status: 200,
          },
        );
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse(both("1.0.0"));
        if (listCalls === 2) return second; // A's list, held
        return jsonResponse(both("2.0.0")); // every later list keeps A current
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 2, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.0.0");

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(reloadFrontendPlugin("B")).resolves.toBe(true);

    // A's list is stale and omits A entirely; another list keeps A current.
    releaseSecond(jsonResponse([plugin("B", "app")]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fetchFrontendPlugins();

    await expect(reloadA).resolves.toBe(true);
    // 1.0.0 was installed at startup; the reload must leave 2.0.0 behind.
    expect(getPluginSdkDeclaration("A")?.version).toBe("2.0.0");
    sources.restore();
  });

  it("reloads the newer build when a superseded catalog lists an older one", async () => {
    // Reviewer repro (case 1): a stale response carries the previous build of
    // A. A forced reload used to delete A's runtime before fetching the
    // candidate entry, so rejecting the old record left /apps/A missing; and
    // once that was fixed the reload simply failed, leaving the old build live
    // while the caller had no way to know. The reload now runs the build the
    // newest catalog names.
    const sources = serveRealSources();

    let releaseSecond!: (response: Response) => void;
    const second = new Promise<Response>((resolve) => {
      releaseSecond = resolve;
    });

    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        const m = url.match(/\/frontend_plugin\/([^/]+)\/files\/(.+)$/);
        const version = (m?.[2] ?? "").replace("dist/", "").replace(".js", "");
        return new Response(
          sources.register(`export default ${JSON.stringify(version)};`),
          {
            status: 200,
          },
        );
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse(build("1.0.0"));
        if (listCalls === 2) return second; // A's list, still the old build
        return jsonResponse(build("2.0.0")); // newer build, stays current
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.0.0");

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A newer list moves A to 2.0.0 while A's own list is still in flight.
    await fetchFrontendPlugins();
    // A's answer is stale and carries 1.0.0.
    releaseSecond(jsonResponse(build("1.0.0")));

    await expect(reloadA).resolves.toBe(true);
    // The stale 1.0.0 record must be refused, leaving the newer build in place.
    expect(getPluginSdkDeclaration("A")?.version).toBe("2.0.0");
    sources.restore();
  });

  it("imports the settled entry when the record went stale mid-fetch", async () => {
    // A's list is current when the reload starts, so its record is accepted and
    // the entry fetch begins. Another list moves A to a newer build while that
    // fetch is still in flight, which makes the fetched record stale by the
    // time its body is ready. The stale entry must not be imported, and the
    // reload must end on the newer build rather than give up with the old one
    // still live.
    const sources = serveRealSources();

    let listCalls = 0;
    let entryFetches = 0;
    let releaseEntry!: (response: Response) => void;
    const heldEntry = new Promise<Response>((resolve) => {
      releaseEntry = resolve;
    });

    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        entryFetches += 1;
        // The reload's own entry fetch is held so another list can land first.
        if (entryFetches === 2) return heldEntry;
        const m = url.match(/\/frontend_plugin\/([^/]+)\/files\/(.+)$/);
        const version = (m?.[2] ?? "").replace("dist/", "").replace(".js", "");
        return new Response(
          sources.register(`export default ${JSON.stringify(version)};`),
          {
            status: 200,
          },
        );
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse(build("1.0.0"));
        if (listCalls === 2) return jsonResponse(build("2.0.0"));
        return jsonResponse(build("3.0.0"));
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.0.0");

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A moves to 3.0.0 while the 2.0.0 entry body is still being fetched.
    await fetchFrontendPlugins();
    releaseEntry(
      new Response(sources.register('export default "2.0.0";'), {
        status: 200,
      }),
    );

    await expect(reloadA).resolves.toBe(true);
    // The 2.0.0 body never ran; the record selected instead is 3.0.0.
    expect(getPluginSdkDeclaration("A")?.version).toBe("3.0.0");
    sources.restore();
  });

  it("keeps the record in hand when the newer list fails", async () => {
    // The list that superseded this one never lands. `latestRecords` then still
    // holds the previous catalog, which is older than the record in hand.
    // Trading the known record for that older one would quietly downgrade the
    // plugin, so the reload must stop instead of installing the older build.
    const sources = serveRealSources();

    let releaseSecond!: (response: Response) => void;
    const second = new Promise<Response>((resolve) => {
      releaseSecond = resolve;
    });

    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        const m = url.match(/\/frontend_plugin\/([^/]+)\/files\/(.+)$/);
        const version = (m?.[2] ?? "").replace("dist/", "").replace(".js", "");
        return new Response(
          sources.register(`export default ${JSON.stringify(version)};`),
          {
            status: 200,
          },
        );
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse(build("1.0.0"));
        if (listCalls === 2) return second; // the reload's own list
        // Every later list fails: nothing newer ever reaches the registry.
        return new Response("boom", { status: 500 });
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.0.0");

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A newer list is requested and fails.
    await fetchFrontendPlugins().catch(() => undefined);
    // The reload's own list arrives with 2.0.0, but 1.0.0 is the newest that
    // ever made it into the registry.
    releaseSecond(jsonResponse(build("2.0.0")));

    // Refusing is correct: the older registered build must not be installed in
    // place of the newer record that is in hand.
    await expect(reloadA).rejects.toThrow(/superseded/i);
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.0.0");
    sources.restore();
  });
});
