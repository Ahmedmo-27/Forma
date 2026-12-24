const fs = require("fs");
const path = require("path");

const MODELS_DIR = path.join(__dirname, "../models");

/** Forma's own billing, audit and security records. They outlive the gym. */
const KEPT_MODELS = new Set(["AuditLog", "BillingEvent", "Invoice", "ManualPayment", "SecurityEvent"]);

/**
 * Every model that belongs to one gym, read from the models folder so a new
 * model is covered without editing a list.
 */
function tenantOwnedModels() {
    return fs.readdirSync(MODELS_DIR)
        .filter((file) => file.endsWith(".js") && !file.endsWith(".test.js"))
        .map((file) => require(path.join(MODELS_DIR, file)))
        .filter((model) => model?.modelName && model.schema?.path("tenantId") && !KEPT_MODELS.has(model.modelName));
}

module.exports = { KEPT_MODELS, tenantOwnedModels };
