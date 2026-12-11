const nutrition = require("../services/coaching/nutritionPlans");
const { fail } = require("./coachingPlanController");

/**
 * Nutrition plan builder endpoints: /api/coaching/nutrition-plans (C3).
 * Lifecycle (publish, hide, unhide, archive, list per member) lives at /api/coaching/plans/nutrition/*.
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

const create = handle((req) => nutrition.createNutritionPlan(req.user, req.body), 201);
const getOne = handle((req) => nutrition.getNutritionPlan(req.user, req.params.id));
const update = handle((req) => nutrition.updateNutritionPlan(req.user, req.params.id, req.body));
const suggestTargets = handle((req) => nutrition.suggestTargetsFor(req.user, req.body));
const listTemplates = handle((req) => nutrition.listTemplates(req.user));
const saveTemplate = handle((req) => nutrition.saveTemplate(req.user, req.body), 201);
const deleteTemplate = handle((req) => nutrition.deleteTemplate(req.user, req.params.id));

module.exports = { create, getOne, update, suggestTargets, listTemplates, saveTemplate, deleteTemplate };
