// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { routeRegistry } from "./registry/store";
import { harnessRegistry } from "./harnesses";
import { loadHostUiDependencies } from "./hostUiDependencies";
import {
  __flushLoads,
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

const RECORD = [
  {
    ...plugin("A", "app"),
    frontend_entry: "dist/index.js",
    sdk_version: "1.2.0",
    sdk_capabilities: ["themeTokens"],
  },
];

describe("frontend plugin loader superseded reloads", () => {
  beforeEach(async () => {
    await __flushLoads();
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
    const runtime = globalThis as typeof globalThis & {
      __registerRoute?: (source: string) => void;
    };
    runtime.__registerRoute = (source: string) => {
      routeRegistry.add(source, {
        id: `${source}.page`,
        path: `/apps/${source}`,
        component: () => null,
      });
    };
  });

  afterEach(async () => {
    await __flushLoads();
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    delete (globalThis as typeof globalThis & { __registerRoute?: unknown })
      .__registerRoute;
  });

  it("keeps the running plugin when the new entry throws on import", async () => {
    // A reload is not supposed to lose the working build just because the new
    // one is broken. A 500 on the entry is the easy case; a bundle that loads
    // and then throws — a syntax error, a missing export, a CSP rejection — is
    // the common one, and it fails *after* the runtime would have been dropped.
    let listCalls = 0;
    let entryFetches = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        entryFetches += 1;
        if (entryFetches === 1) {
          return new Response('globalThis.__registerRoute("A");', {
            status: 200,
          });
        }
        return new Response('throw new Error("boom");', { status: 200 });
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        return jsonResponse(RECORD);
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    URL.createObjectURL = vi.fn(() => {
      // Each call must be distinct, or the module cache serves the first body
      // and the throwing entry never runs.
      const body =
        entryFetches === 1
          ? 'globalThis.__registerRoute("A");'
          : 'throw new Error("boom");';
      return `data:text/javascript,${encodeURIComponent(
        body,
      )}//${entryFetches}`;
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(routeRegistry.snapshot().map((row) => row.source)).toEqual(["A"]);
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.2.0");

    await expect(reloadFrontendPlugin("A")).rejects.toThrow(/boom/);

    // The entry that was live before the attempt is still live, and its
    // declaration was not replaced by the failed one.
    expect(routeRegistry.snapshot().map((row) => row.source)).toEqual(["A"]);
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.2.0");
    expect(listCalls).toBeGreaterThan(1);
  });
});
