const WhatsAppAuth = require("../../models/WhatsAppAuth");
const { getTenantId } = require("../../context/tenantContext");
const { useMongoAuthState } = require("./authState");

describe("useMongoAuthState", () => {
    // Loads the real Baileys package, so a broken export fails here.
    it("lists stored key ids of one type, inside the tenant", async () => {
        const lean = (value) => ({ select: () => ({ lean: async () => value }), lean: async () => value });
        vi.spyOn(WhatsAppAuth, "findOne").mockReturnValue(lean(null));
        let tenantSeen;
        const find = vi.spyOn(WhatsAppAuth, "find").mockImplementation(() => {
            tenantSeen = getTenantId();
            return lean([{ keyId: "a" }, { keyId: "b" }]);
        });

        const { state } = await useMongoAuthState({ tenantId: "t1", userId: "u1" });
        const ids = [];
        for await (const id of state.keys.listIds("message-secret")) ids.push(id);

        expect(ids).toEqual(["a", "b"]);
        expect(find).toHaveBeenCalledWith({ userId: "u1", kind: "key", keyType: "message-secret" });
        expect(tenantSeen).toBe("t1");
        vi.restoreAllMocks();
    });
});
