const mongoose = require("mongoose");

const securityEventSchema = new mongoose.Schema(
  {
    threatJourneyId: {
      type: String,
      required: true,
      trim: true,
    },
    sessionId: {
      type: String,
      required: true,
      trim: true,
    },
    ip: {
      type: String,
      required: true,
      trim: true,
    },
    country: {
      type: String,
      default: "UNKNOWN",
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    userEmail: {
      type: String,
      default: null,
    },
    userRole: {
      type: String,
      default: null,
    },
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
    },
    category: {
      type: String,
      enum: [
        "brute_force",
        "privilege_escalation",
        "idor_attempt",
        "injection_probe",
        "reconnaissance_scan",
        "rate_limit_spike",
        "suspicious_payload",
        "csrf_violation",
        "auth_anomaly",
        "context_step",
      ],
      required: true,
    },
    severity: {
      type: String,
      enum: ["critical", "high", "medium", "low", "info"],
      default: "low",
    },
    action: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    endpoint: {
      type: String,
      required: true,
    },
    method: {
      type: String,
      required: true,
    },
    statusCode: {
      type: Number,
      required: true,
    },
    device: {
      type: String,
      enum: ["mobile", "tablet", "desktop", "bot"],
      default: "desktop",
    },
    browser: {
      type: String,
      default: "Unknown",
    },
    os: {
      type: String,
      default: "Unknown",
    },
    userAgent: {
      type: String,
      default: "",
    },
    isMalicious: {
      type: Boolean,
      default: true,
    },
    payloadSnippet: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    querySnippet: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    signatureMatched: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["open", "investigating", "blocked", "resolved", "false_positive"],
      default: "open",
    },
  },
  {
    timestamps: true,
  }
);

// TTL index to automatically remove forensic records older than retention period (default: 60 days)
const retentionSeconds = Number(process.env.SECURITY_LOG_RETENTION_DAYS || 60) * 24 * 60 * 60;
securityEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: retentionSeconds });
securityEventSchema.index({ threatJourneyId: 1, createdAt: 1 });
securityEventSchema.index({ ip: 1, createdAt: -1 });
securityEventSchema.index({ severity: 1, createdAt: -1 });
securityEventSchema.index({ category: 1, createdAt: -1 });
securityEventSchema.index({ isMalicious: 1, createdAt: -1 });
securityEventSchema.index({ isMalicious: 1, status: 1, createdAt: -1 });
securityEventSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.models.SecurityEvent || mongoose.model("SecurityEvent", securityEventSchema);
