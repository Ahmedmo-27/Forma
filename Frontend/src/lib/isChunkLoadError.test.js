import { describe, it, expect } from "vitest";
import { isChunkLoadError } from "./isChunkLoadError";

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

  it("detects FORMA-WEB-E Safari React.lazy _result.default failure", () => {
    expect(
      isChunkLoadError(new TypeError("undefined is not an object (evaluating 'e._result.default')"))
    ).toBe(true);
    expect(
      isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'default')"))
    ).toBe(true);
  });

  it("ignores unrelated TypeErrors", () => {
    expect(isChunkLoadError(new TypeError("o is not a function"))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});
