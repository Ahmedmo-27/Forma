const workoutPlans = require("../services/coaching/workoutPlans");
const { fail } = require("./coachingPlanController");

/**
 * Workout plan builder endpoints: /api/coaching/workout-plans (docs/COACHING_PLANS_PLAN.md §5 C2).
 * Bodies are already validated (validation/workoutPlanSchemas.js); access is checked in the service.
 * Publish / hide / unhide / archive are in coachingPlanController.
 */

function handle(fn, status = 200) {
    return async (req, res) => {
        try {
            res.status(status).json(await fn(req));
        } catch (error) {
            fail(res, error);
        }
    };
}

/** POST / — a new plan: blank, from a template or copied from the member's previous plan. */
const create = handle((req) => workoutPlans.createWorkoutPlan(req.user, req.body), 201);
/** GET /:id — the full plan for the builder. */
const getOne = handle((req) => workoutPlans.getWorkoutPlan(req.user, req.params.id));
/** PATCH /:id — plan details and the draft. */
const update = handle((req) => workoutPlans.updateWorkoutPlan(req.user, req.params.id, req.body));

/** GET /templates — the gym's templates. */
const listTemplates = handle((req) => workoutPlans.listTemplates(req.user));
/** POST /templates — save a plan's draft as a template. */
const saveTemplate = handle((req) => workoutPlans.saveTemplate(req.user, req.body), 201);
/** DELETE /templates/:id — the template's creator or a Head Coach. */
const deleteTemplate = handle((req) => workoutPlans.deleteTemplate(req.user, req.params.id));

module.exports = { create, getOne, update, listTemplates, saveTemplate, deleteTemplate };
