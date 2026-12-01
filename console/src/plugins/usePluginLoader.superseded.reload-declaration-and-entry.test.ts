// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { routeRegistry } from "./registry/store";
import { harnessRegistry } from "./harnesses";
import { loadHostUiDependencies } from "./hostUiDependencies";
import {
  __flushLoads,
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

/** Module-wide, so two cases cannot share a cached data URL. */
let blobSeq = 0;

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

/** One record per version, so a test can name the build it expects to run. */
function build(version: string, capabilities: string[] = ["themeTokens"]) {
  return [
    {
      ...plugin("A", "app"),
      frontend_entry: `dist/${version}.js`,
      sdk_version: version,
      sdk_capabilities: capabilities,
    },
  ];
}

function undeclared() {
  return [{ ...plugin("A", "app"), frontend_entry: "dist/2.0.0.js" }];
}

const REGISTER_A = 'globalThis.__registerRoute("A");';

describe("frontend plugin loader: the running build owns the declaration", () => {
  const runtime = globalThis as typeof globalThis & {
    __registerRoute?: (source: string) => void;
  };

  beforeEach(async () => {
    await __flushLoads();
    resetPawAppLoaderForTests();
    routeRegistry.__resetForTests();
    harnessRegistry.syncCatalog([]);
    clearPluginSdkDeclarations();
    localStorage.removeItem("qwenpaw_auth_token");
    vi.restoreAllMocks();
    vi.mocked(loadHostUiDependencies).mockReset().mockResolvedValue(undefined);
    URL.createObjectURL = vi.fn(() => {
      blobSeq += 1;
      return `data:text/javascript,${encodeURIComponent(
        REGISTER_A,
      )}//${blobSeq}`;
    });
    URL.revokeObjectURL = vi.fn();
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

  it("keeps the running build's declaration when the replacement never loads", async () => {
    // Reviewer repro: the catalog lowers A to 1.1.0 without the capability and
    // the new entry answers 500. The old build keeps running, so the old
    // declaration has to stay; writing the catalog's one on refresh made the
    // live 1.2.0 build answer capability checks as its replacement.
    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        if (url.includes("dist/1.1.0.js"))
          return new Response("nope", { status: 500 });
        return new Response(REGISTER_A, { status: 200 });
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 1) return jsonResponse(build("1.2.0"));
        return jsonResponse(build("1.1.0", []));
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.2.0");

    await expect(reloadFrontendPlugin("A")).rejects.toThrow(/500/);

    // Still the running build, still its declaration.
    expect(routeRegistry.snapshot().map((row) => row.path)).toEqual([
      "/apps/A",
    ]);
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.2.0");
    expect(getPluginSdkDeclaration("A")?.capabilities).toEqual(["themeTokens"]);
  });

  it("drops the old declaration when a reloaded build declares nothing", async () => {
    // Reviewer repro (the other direction): the new build removes its SDK
    // block. It runs, so it must stop answering capability checks with the
    // capabilities of the build it replaced.
    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) return new Response(REGISTER_A);
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        return jsonResponse(listCalls === 1 ? build("1.2.0") : undeclared());
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });
    expect(getPluginSdkDeclaration("A")?.version).toBe("1.2.0");

    await expect(reloadFrontendPlugin("A")).resolves.toBe(true);

    expect(getPluginSdkDeclaration("A")).toBeUndefined();
  });

  it("retries with the new entry when the old one answers 404", async () => {
    // Reviewer repro: A's entry moves while the old one is being fetched. The
    // old URL 404s, which says nothing about the new build, so the load has to
    // continue from the record the newest catalog carries instead of failing.
    const entryRequests: string[] = [];
    let oldEntryCalls = 0;
    let releaseOld!: (response: Response) => void;
    const heldOld = new Promise<Response>((resolve) => {
      releaseOld = resolve;
    });
    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        entryRequests.push(url);
        if (url.includes("dist/2.0.0.js"))
          return new Response(REGISTER_A, { status: 200 });
        oldEntryCalls += 1;
        if (oldEntryCalls === 1)
          return new Response(REGISTER_A, { status: 200 });
        if (oldEntryCalls === 2) return heldOld;
        return new Response("gone", { status: 404 });
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        return jsonResponse(listCalls === 3 ? build("2.0.0") : build("1.0.0"));
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The catalog moves A to the new entry while its old one is in flight.
    await fetchFrontendPlugins();
    releaseOld(new Response("gone", { status: 404 }));

    await expect(reloadA).resolves.toBe(true);
    expect(entryRequests.some((url) => url.includes("dist/2.0.0.js"))).toBe(
      true,
    );
    expect(routeRegistry.snapshot().map((row) => row.path)).toEqual([
      "/apps/A",
    ]);
  });

  it("never requests /files/null when the newest record drops its entry", async () => {
    // Reviewer repro: the record in hand is still 1.0.0 while the newest one
    // has `frontend_entry: null`. The retry used to hand that record straight
    // to the import step, requesting `/files/null` and leaving the old route
    // behind. Both the first attempt and the retry now go through the same
    // "can this record run" check.
    const entryRequests: string[] = [];
    let releaseOld!: (response: Response) => void;
    const heldOld = new Promise<Response>((resolve) => {
      releaseOld = resolve;
    });
    let oldEntryCalls = 0;
    let listCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/files/")) {
        entryRequests.push(url);
        oldEntryCalls += 1;
        if (oldEntryCalls === 1)
          return new Response(REGISTER_A, { status: 200 });
        return heldOld;
      }
      if (url.includes("/frontend_plugin")) {
        listCalls += 1;
        if (listCalls === 3)
          return jsonResponse([
            { ...plugin("A", "app"), frontend_entry: null },
          ]);
        return jsonResponse(build("1.0.0"));
      }
      if (url.includes("/agents/backends"))
        return jsonResponse({ backends: [] });
      return new Response("export default true", { status: 200 });
    });

    await expect(loadAllPlugins()).resolves.toEqual({ loaded: 1, failed: [] });

    const reloadA = reloadFrontendPlugin("A");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fetchFrontendPlugins();
    releaseOld(new Response(REGISTER_A, { status: 200 }));

    await expect(reloadA).resolves.toBe(true);
    expect(entryRequests.some((url) => url.includes("/files/null"))).toBe(
      false,
    );
    expect(routeRegistry.snapshot()).toEqual([]);
    expect(getPluginSdkDeclaration("A")).toBeUndefined();
  });
});
