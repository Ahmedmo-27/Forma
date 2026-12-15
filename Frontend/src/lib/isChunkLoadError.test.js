import { afterEach, describe, it, expect, vi } from "vitest";
import { claimChunkReload, isChunkLoadError } from "./isChunkLoadError";

describe("isChunkLoadError", () => {
  it("detects FORMA-WEB-D Safari/Chrome MIME-type chunk failure", () => {
    const error = new TypeError(
      "'text/html' is not a valid JavaScript MIME type for module script 'https://app.forma-official.com/assets/PlatformRoutes-CxwBYGR5.js'."
    );
    expect(isChunkLoadError(error)).toBe(true);
  });

  it("detects common Vite/Firefox dynamic import failures", () => {
    expect(
      isChunkLoadError(new Error("Failed to fetch dynamically imported module: /assets/x.js"))
    ).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(
      isChunkLoadError(new TypeError("error loading dynamically imported module"))
    ).toBe(true);
    expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/x.css"))).toBe(true);
  });

  it("detects webpack-style ChunkLoadError by name", () => {
    const error = new Error("Loading chunk 3 failed.");
    error.name = "ChunkLoadError";
    expect(isChunkLoadError(error)).toBe(true);
  });

  it("ignores unrelated TypeErrors", () => {
    expect(isChunkLoadError(new TypeError("o is not a function"))).toBe(false);
    // A plain bug, not a deploy: must reach Sentry instead of showing the update card.
    expect(
      isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'default')"))
    ).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe("claimChunkReload", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stub(onLine = true) {
    const store = new Map();
    vi.stubGlobal("navigator", { onLine });
    vi.stubGlobal("sessionStorage", {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    });
  }

  it("reloads once, blocks a loop, then allows the next deploy's reload", () => {
    stub();
    const t0 = 1_800_000_000_000;
    expect(claimChunkReload(t0)).toBe(true);
    expect(claimChunkReload(t0 + 5_000)).toBe(false);
    expect(claimChunkReload(t0 + 3_600_000)).toBe(true);
  });

  it("does not reload while offline or without sessionStorage", () => {
    stub(false);
    expect(claimChunkReload()).toBe(false);
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("sessionStorage", undefined);
    expect(claimChunkReload()).toBe(false);
  });
});
