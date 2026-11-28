/**
 * Zero-dependency User-Agent parser for security forensics.
 */

const ATTACK_TOOL_PATTERNS = [
  /sqlmap/i,
  /nikto/i,
  /nmap/i,
  /dirbuster/i,
  /gobuster/i,
  /wfuzz/i,
  /ffuf/i,
  /nuclei/i,
  /hydra/i,
  /burpsuite/i,
  /acunetix/i,
  /nessus/i,
  /openvas/i,
  /masscan/i,
  /zgrab/i,
  /wpscan/i,
  /commix/i,
  /xsser/i,
  /metasploit/i,
];

const BOT_PATTERNS = [
  ...ATTACK_TOOL_PATTERNS,
  /bot/i,
  /crawler/i,
  /spider/i,
  /crawling/i,
  /googlebot/i,
  /bingbot/i,
  /slurp/i,
  /duckduckbot/i,
  /baiduspider/i,
  /yandexbot/i,
  /sogou/i,
  /exabot/i,
  /facebot/i,
  /facebookexternalhit/i,
  /ia_archiver/i,
  /headlesschrome/i,
  /lighthouse/i,
];

function isAttackToolUserAgent(userAgent = "") {
  if (!userAgent) return false;
  return ATTACK_TOOL_PATTERNS.some((pattern) => pattern.test(userAgent));
}

function isBotUserAgent(userAgent = "") {
  if (!userAgent) return false;
  return BOT_PATTERNS.some((pattern) => pattern.test(userAgent));
}

function parseDevice(userAgent = "") {
  if (!userAgent) return "desktop";
  if (isBotUserAgent(userAgent)) return "bot";

  const ua = userAgent.toLowerCase();
  if (/ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk/i.test(ua)) {
    return "tablet";
  }
  if (/mobi|iphone|ipod|phone|blackberry|opera mini|iemobile|mobile/i.test(ua)) {
    return "mobile";
  }
  return "desktop";
}

function parseBrowser(userAgent = "") {
  if (!userAgent) return "Unknown";
  if (/sqlmap/i.test(userAgent)) return "Sqlmap";
  if (/nikto/i.test(userAgent)) return "Nikto";
  if (/nmap/i.test(userAgent)) return "Nmap";
  if (/nuclei/i.test(userAgent)) return "Nuclei";
  if (/gobuster|dirbuster|ffuf|wfuzz/i.test(userAgent)) return "Fuzzer/Scanner";
  if (/curl/i.test(userAgent)) return "cURL";
  if (/postman/i.test(userAgent)) return "Postman";
  if (/python-requests/i.test(userAgent)) return "Python Requests";
  if (/edg\//i.test(userAgent)) return "Edge";
  if (/opr\/|opera/i.test(userAgent)) return "Opera";
  if (/samsungbrowser/i.test(userAgent)) return "Samsung Browser";
  if (/chrome|crios/i.test(userAgent) && !/edg\//i.test(userAgent)) return "Chrome";
  if (/fxios|firefox/i.test(userAgent)) return "Firefox";
  if (/safari/i.test(userAgent) && !/chrome|crios|android/i.test(userAgent)) return "Safari";
  if (/msie|trident/i.test(userAgent)) return "Internet Explorer";

  return "Other";
}

function parseOS(userAgent = "") {
  if (!userAgent) return "Unknown";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "iOS";
  if (/android/i.test(userAgent)) return "Android";
  if (/windows/i.test(userAgent)) return "Windows";
  if (/macintosh|mac os x/i.test(userAgent)) return "macOS";
  if (/linux/i.test(userAgent)) return "Linux";
  if (/cros/i.test(userAgent)) return "Chrome OS";

  return "Other";
}

function parseUserAgent(userAgent = "") {
  return {
    device: parseDevice(userAgent),
    browser: parseBrowser(userAgent),
    os: parseOS(userAgent),
    isBot: isBotUserAgent(userAgent),
    isAttackTool: isAttackToolUserAgent(userAgent),
  };
}

module.exports = {
  parseUserAgent,
  parseDevice,
  parseBrowser,
  parseOS,
  isBotUserAgent,
  isAttackToolUserAgent,
};
