import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearLocalAttachmentPreviews,
  getLocalAttachmentPreview,
  localAttachmentPreviewKey,
  setLocalAttachmentPreview,
} from "./inboxMediaPreviewCache.js";

describe("inboxMediaPreviewCache", () => {
  let revokeSpy;

  beforeEach(() => {
    revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    clearLocalAttachmentPreviews();
    revokeSpy.mockClear();
  });

  afterEach(() => {
    clearLocalAttachmentPreviews();
    vi.restoreAllMocks();
  });

  it("isolates attachment previews by user-scoped key", () => {
    const urlA = "blob:https://forma.test/user-a-preview";
    const urlB = "blob:https://forma.test/user-b-preview";
    const urlAnon = "blob:https://forma.test/anon-preview";

    expect(localAttachmentPreviewKey("userA", "msg-1:0")).toBe("userA:msg-1:0");
    expect(localAttachmentPreviewKey(null, "msg-1:0")).toBe("anon:msg-1:0");

    setLocalAttachmentPreview("userA:msg-1:0", urlA);
    setLocalAttachmentPreview("userB", "msg-1:0", urlB);
    setLocalAttachmentPreview("anon:msg-1:0", urlAnon);

    expect(getLocalAttachmentPreview("userA:msg-1:0")).toBe(urlA);
    expect(getLocalAttachmentPreview("userA", "msg-1:0")).toBe(urlA);
    expect(getLocalAttachmentPreview("userB:msg-1:0")).toBe(urlB);
    expect(getLocalAttachmentPreview("userB", "msg-1:0")).toBe(urlB);
    expect(getLocalAttachmentPreview("anon:msg-1:0")).toBe(urlAnon);
    expect(getLocalAttachmentPreview("userC:msg-1:0")).toBeFalsy();
  });

  it("revokes previous object URL when overwriting a key and revokes all URLs on clearLocalAttachmentPreviews()", () => {
    const url1 = "blob:https://forma.test/preview-1";
    const url1Next = "blob:https://forma.test/preview-1-next";
    const url2 = "blob:https://forma.test/preview-2";

    setLocalAttachmentPreview("userA:client-1:0", url1);
    setLocalAttachmentPreview("userA:client-1:0", url1Next);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith(url1);
    revokeSpy.mockClear();

    setLocalAttachmentPreview("userB:client-2:0", url2);

    // Clearing only userA revokes userA's URL while leaving userB's intact.
    clearLocalAttachmentPreviews("userA");
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith(url1Next);
    expect(getLocalAttachmentPreview("userA:client-1:0")).toBeFalsy();
    expect(getLocalAttachmentPreview("userB:client-2:0")).toBe(url2);
    revokeSpy.mockClear();

    // Clearing all revokes remaining URLs and empties the cache.
    clearLocalAttachmentPreviews();
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith(url2);
    expect(getLocalAttachmentPreview("userB:client-2:0")).toBeFalsy();

    // Idempotent when called again on an empty cache.
    revokeSpy.mockClear();
    expect(() => clearLocalAttachmentPreviews()).not.toThrow();
    expect(revokeSpy).not.toHaveBeenCalled();
  });
});
