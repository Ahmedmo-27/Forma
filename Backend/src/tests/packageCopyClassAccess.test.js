import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import { classAccessTerms, packageOpensSession } from "../utils/sessionPackageUtils";

describe("classAccessTerms (one-off package copies keep class access)", () => {
    const sessionId = new mongoose.Types.ObjectId();
    const categoryId = new mongoose.Types.ObjectId();

    it("copies opens-all, session and category lists, open gym and credits", () => {
        const base = {
            opensAllSessions: false,
            opensSessionIds: [sessionId],
            opensCategoryIds: [{ _id: categoryId }],
            includesOpenGym: false,
            sessionCredits: 8,
        };
        const terms = classAccessTerms(base);
        expect(terms).toEqual({
            opensAllSessions: false,
            opensSessionIds: [sessionId],
            opensCategoryIds: [categoryId],
            includesOpenGym: false,
            sessionCredits: 8,
        });
        expect(packageOpensSession({ name: "copy", price: 900, ...terms }, sessionId)).toBe(true);
        expect(packageOpensSession({ name: "copy", ...terms }, new mongoose.Types.ObjectId(), categoryId)).toBe(true);
    });

    it("an all-classes package stays all-classes", () => {
        const copy = { name: "copy", ...classAccessTerms({ opensAllSessions: true }) };
        expect(packageOpensSession(copy, sessionId)).toBe(true);
    });

    it("leaves unset fields to the model defaults and handles no base package", () => {
        expect(classAccessTerms({})).toEqual({ opensAllSessions: false, opensSessionIds: [], opensCategoryIds: [] });
        expect(classAccessTerms(null)).toEqual({});
    });
});
