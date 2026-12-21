/** My health in the member app: read, save and delete the member's own daily totals (services/memberApp/health). */
const health = require("../services/memberApp/health");
const { parse, sendError } = require("./memberCoachingController");
const { healthDaysSchema } = require("../validation/memberHealthSchemas");

const who = (req) => ({ memberId: req.memberAuth.memberId, tenant: req.tenant });

const getHealth = async (req, res) => {
    try {
        res.json(await health.getDays(who(req)));
    } catch (error) {
        sendError(res, error, "health");
    }
};

const putHealth = async (req, res) => {
    const body = parse(healthDaysSchema, req.body, res);
    if (!body) return;
    try {
        res.json(await health.saveDays({ ...who(req), days: body.days }));
    } catch (error) {
        sendError(res, error, "health save");
    }
};

const deleteHealth = async (req, res) => {
    try {
        res.json(await health.removeAll(who(req)));
    } catch (error) {
        sendError(res, error, "health delete");
    }
};

module.exports = { getHealth, putHealth, deleteHealth };
