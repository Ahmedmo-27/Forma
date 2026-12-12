import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./errorBus", () => ({ emitErrorEvent: vi.fn(), subscribeErrorEvents: vi.fn() }));

const { forbiddenMessage, isPlainRefusal } = await import("./forbiddenMessage");
const { emitErrorEvent } = await import("./errorBus");
const { default: api } = await import("../api/axios");

const GENERIC = "You do not have the required permissions to access this feature.";
const refused = (message) => ({ raw: { response: { data: { message } } } });

describe("forbiddenMessage", () => {
  it("shows the server's reason when it is written for people", () => {
    expect(forbiddenMessage(refused("Only the owner can manage locations"), "en"))
      .toBe("Only the owner can manage locations");
  });

  it("translates the reason when Arabic has it", () => {
    expect(forbiddenMessage(refused("Only the owner can manage locations"), "ar"))
      .toBe("المالك فقط يمكنه إدارة المواقع");
  });

  it("falls back to the general sentence for route/role texts", () => {
    expect(forbiddenMessage(refused("User role Sales is not authorized to access this route"), "en")).toBe(GENERIC);
    expect(forbiddenMessage(refused("Not authorized"), "en")).toBe(GENERIC);
    expect(forbiddenMessage(refused(""), "en")).toBe(GENERIC);
  });

  it("falls back in Arabic when the reason has no translation", () => {
    expect(forbiddenMessage(refused("Some new server reason"), "ar")).not.toBe("Some new server reason");
  });
});

describe("isPlainRefusal", () => {
  it("covers code-less and unknown-code 403s, not special ones", () => {
    expect(isPlainRefusal({ status: 403, code: "AUTH_FORBIDDEN" })).toBe(true);
    expect(isPlainRefusal({ status: 403, code: "SESSIONS_DISABLED_SOMETHING_NEW" })).toBe(true);
    expect(isPlainRefusal({ status: 403, code: "TENANT_SUSPENDED" })).toBe(false);
    expect(isPlainRefusal({ status: 403, code: "IMPERSONATION_READ_ONLY" })).toBe(false);
    expect(isPlainRefusal({ status: 401, code: "AUTH_FORBIDDEN" })).toBe(false);
  });
});

describe("global handling of refusals", () => {
  const refuse = (data) => async (config) => {
    const err = new Error("Request failed with status code 403");
    err.config = config;
    err.response = { status: 403, data, headers: {}, config };
    throw err;
  };

  beforeEach(() => {
    emitErrorEvent.mockClear();
    // Without this the normalizer reads the test runner as offline.
    vi.stubGlobal("navigator", { ...globalThis.navigator, onLine: true });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  });

  it("stays quiet when a read is refused", async () => {
    await expect(api.get("/members/1/portal-access", { adapter: refuse({ message: "You do not have access to this feature" }) }))
      .rejects.toBeTruthy();
    expect(emitErrorEvent).not.toHaveBeenCalled();
  });

  it("opens the pop-up when an action is refused", async () => {
    await expect(api.post("/locations", {}, { adapter: refuse({ message: "Only the owner can manage locations" }) }))
      .rejects.toBeTruthy();
    expect(emitErrorEvent).toHaveBeenCalledTimes(1);
    expect(emitErrorEvent.mock.calls[0][0]).toMatchObject({ status: 403, code: "AUTH_FORBIDDEN" });
  });

  it("still reports special 403s on reads (suspension banner)", async () => {
    await expect(api.get("/members", { adapter: refuse({ code: "TENANT_SUSPENDED", message: "Suspended" }) }))
      .rejects.toBeTruthy();
    expect(emitErrorEvent).toHaveBeenCalledTimes(1);
    expect(emitErrorEvent.mock.calls[0][0]).toMatchObject({ status: 403, code: "TENANT_SUSPENDED" });
  });
});
