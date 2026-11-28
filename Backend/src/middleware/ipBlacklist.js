const { getClientIp } = require("../utils/clientIp");

// In-memory blocked IPs cache (synchronized with DB or populated dynamically)
const blockedIps = new Set();

function blockIp(ip) {
  if (ip && typeof ip === "string") {
    blockedIps.add(ip.trim());
  }
}

function unblockIp(ip) {
  if (ip && typeof ip === "string") {
    blockedIps.delete(ip.trim());
  }
}

function isIpBlocked(ip) {
  if (!ip) return false;
  return blockedIps.has(ip.trim());
}

function getBlockedIpsList() {
  return Array.from(blockedIps);
}

function ipBlacklistMiddleware(req, res, next) {
  const clientIp = getClientIp(req);
  if (isIpBlocked(clientIp)) {
    return res.status(403).json({
      error: {
        code: "IP_BLOCKED",
        message: "Access blocked due to detected malicious activities from this IP address",
        status: 403,
      },
    });
  }
  next();
}

module.exports = {
  ipBlacklistMiddleware,
  blockIp,
  unblockIp,
  isIpBlocked,
  getBlockedIpsList,
};
