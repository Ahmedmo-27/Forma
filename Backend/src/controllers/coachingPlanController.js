const lifecycle = require("../services/coaching/planLifecycle");

/**
 * Lifecycle endpoints shared by workout and nutrition plans: /api/coaching/plans.
 * Content editing lives in workoutPlanController (C2) and nutritionPlanController (C3).
 */

function fail(res, error) {
    if (error?.name === "ValidationError") {
        return res.status(400).json({ message: Object.values(error.errors || {})[0]?.message || error.message });
    }
    if (error?.status) return res.status(error.status).json({ message: error.message, ...(error.code ? { code: error.code } : {}) });
    console.error("[coaching-plans]", error);
    return res.status(500).json({ message: "Server error" });
}

/** GET /api/coaching/plans/:kind/member/:memberId — one kind, newest first, with what this user may do. */
const listForMember = async (req, res) => {
    try {
        res.json(await lifecycle.listMemberPlans(req.user, req.params.memberId, req.params.kind));
    } catch (error) {
        fail(res, error);
    }
};

function action(fn) {
    return async (req, res) => {
        try {
            const { kind, id } = req.params;
            const plan = await fn(req.user, kind, id, req.body || {});
            const { access } = await lifecycle.loadMemberForCoaching(req.user, plan.memberId, "view");
            res.json({ plan: lifecycle.serializePlanSummary(plan, kind, { access }) });
        } catch (error) {
            fail(res, error);
        }
    };
}

const publish = action((user, kind, id) => lifecycle.publishPlan(user, kind, id));
const hide = action((user, kind, id, body) => lifecycle.hidePlan(user, kind, id, { note: body.note }));
const unhide = action((user, kind, id) => lifecycle.unhidePlan(user, kind, id));
const archive = action((user, kind, id) => lifecycle.archivePlan(user, kind, id));
const unarchive = action((user, kind, id) => lifecycle.unarchivePlan(user, kind, id));

module.exports = { listForMember, publish, hide, unhide, archive, unarchive, fail };
