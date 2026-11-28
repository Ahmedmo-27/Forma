/**
 * Attach a MongoDB TTL index on `createdAt` using a retention env var (in days).
 */
function addRetentionTtlIndex(schema, envVar, defaultDays = 90) {
    const raw = Number(process.env[envVar]);
    const days = Number.isFinite(raw) && raw > 0 ? raw : defaultDays;
    schema.index({ createdAt: 1 }, { expireAfterSeconds: Math.floor(days * 24 * 60 * 60) });
}

module.exports = { addRetentionTtlIndex };
