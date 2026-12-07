const { looksLikePhone } = require("./phoneNormalize");

const ROLES = [
    "date",
    "name",
    "phone",
    "offer",
    "amount",
    "branch",
    "salesman",
    "coach",
    "gender",
    "source",
    "email",
    "role",
    "status",
    "duration",
    "freeze",
    "sessions",
    "packageName",
    "startDate",
    "endDate",
    "locationCode",
    "productName",
    "sku",
    "stock",
    "category",
    "receipt",
    "paymentMethod",
    "items",
    "sessionName",
    "capacity",
    "promotions",
    "freePt",
    "invitations",
    "discount",
    "nationalId",
    "birthdate",
    "notes",
    "activityType",
    "accessType",
    "shared",
    "sharedCount",
    "mapsUrl",
    "dropInPrice",
    "ignore",
];

const HEADER_ALIASES = {
    date: ["date", "day", "تاريخ", "التاريخ"],
    name: ["name", "member", "client", "guest", "اسم", "الاسم", "العضو", "full name"],
    phone: ["phone", "mobile", "number", "tel", "whatsapp", "رقم", "تليفون", "موبايل", "الهاتف"],
    offer: ["offer", "package", "plan", "subscription", "desc", "description", "notes", "الباقة", "الاوردر", "العرض", "الوصف"],
    amount: ["amount", "price", "paid", "total", "value", "money", "المبلغ", "السعر", "القيمة", "مدفوع"],
    branch: ["branch", "location", "club", "gym", "site", "فرع", "الفرع", "المكان"],
    salesman: ["sales", "salesman", "seller", "rep", "assigned sales", "sales rep", "مندوب", "البيع"],
    coach: ["coach", "trainer", "pt", "assigned coach", "personal trainer", "كوتش", "مدرب", "الكوتش"],
    gender: ["gender", "sex", "النوع", "الجنس"],
    source: ["source", "المصدر"],
    email: ["email", "e-mail", "mail", "ايميل", "بريد"],
    role: ["role", "title", "position", "وظيفة", "الدور"],
    status: ["status", "state", "الحالة"],
    duration: ["duration", "months", "المدة", "شهور"],
    freeze: ["freeze", "تجميد"],
    sessions: ["sessions", "session", "جلسات"],
    packageName: ["package name", "package", "plan name", "اسم الباقة"],
    startDate: ["start", "start date", "from", "بداية", "من"],
    endDate: ["end", "end date", "to", "expiry", "نهاية", "الى", "إلى"],
    locationCode: ["location id", "code", "loc", "كود"],
    productName: ["product", "item name", "منتج"],
    sku: ["sku", "barcode", "code"],
    stock: ["stock", "qty", "quantity", "مخزون"],
    category: ["category", "section", "فئة", "قسم"],
    receipt: ["receipt", "invoice", "bill", "فاتورة", "ايصال"],
    paymentMethod: ["payment", "method", "pay type", "طريقة الدفع"],
    items: ["items", "lines", "اصناف"],
    sessionName: ["session name", "class", "class name", "حصة", "كلاس"],
    capacity: ["capacity", "seats", "سعه", "سعة"],
    promotions: ["promotions", "promotion", "promo", "gifts", "additions", "عروض", "هدايا", "اضافات"],
    freePt: ["free pt", "pt sessions", "free pt sessions", "جلسات pt"],
    invitations: ["invitations", "invitation limit", "invites", "دعوات"],
    discount: ["discount", "discount percent", "discount %", "خصم"],
    nationalId: ["national id", "id number", "nid", "الرقم القومي"],
    birthdate: ["birthdate", "dob", "date of birth", "birthday", "تاريخ الميلاد"],
    notes: ["notes", "note", "remarks", "description", "ملاحظات", "الوصف"],
    activityType: ["activity type", "activity", "نوع النشاط"],
    accessType: ["access type", "access", "نوع الدخول"],
    shared: ["shared", "is shared", "مشترك"],
    sharedCount: ["shared count", "shared member count", "عدد المشتركين"],
    mapsUrl: ["google maps", "google maps link", "maps link", "branch location", "رابط الخريطة"],
    dropInPrice: ["drop in price", "open gym drop in price", "dropin price", "سعر الزيارة"],
};

function normalizeHeader(value) {
    return String(value ?? "")
        .toLowerCase()
        .replace(/\((?:required|optional)\)/gi, "")
        .replace(/\*/g, "")
        .trim()
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ");
}

function headerScore(header, role) {
    if (!header) return 0;
    const h = normalizeHeader(header);
    const aliases = HEADER_ALIASES[role] || [];
    let best = 0;
    for (const alias of aliases) {
        const a = alias.trim().toLowerCase();
        if (!a) continue;
        if (h === a) return 1;
        // Header contains the alias (e.g. "member name" contains "name")
        if (h.includes(a)) best = Math.max(best, 0.85);
        // Alias contains header only when header is specific enough
        // (avoid "name" matching "package name" / "session name")
        else if (a.includes(h) && h.length >= 5) best = Math.max(best, 0.7);
    }
    return best;
}

function isDateLike(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return true;
    if (typeof value === "number" && value > 20000 && value < 60000) return true;
    const s = String(value ?? "").trim();
    if (!s) return false;
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(s)) return true;
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/.test(s)) return true;
    const parsed = Date.parse(s);
    return Number.isFinite(parsed) && /\d{4}|\d{1,2}[/-]\d{1,2}/.test(s);
}

function parseAmountValue(value) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 500000) {
        if (value >= 1e8) return null;
        return value;
    }
    const stripped = String(value ?? "")
        .trim()
        .replace(/,/g, "")
        .replace(/^(?:egp|l\.?e\.?|usd|sar|aed|eur|[$£€]|ج\.?م\.?|جنيه|ريال|درهم)\s*/i, "")
        .replace(/\s*(?:egp|l\.?e\.?|usd|sar|aed|eur|[$£€]|ج\.?م\.?|جنيه|ريال|درهم)$/i, "")
        .trim();
    if (!/^\d+(\.\d{1,2})?$/.test(stripped)) return null;
    const n = Number(stripped);
    return Number.isFinite(n) && n >= 0 && n < 1e7 ? n : null;
}

function isAmountLike(value) {
    return parseAmountValue(value) !== null;
}

function isNameLike(value) {
    if (value == null || typeof value === "number" || value instanceof Date) return false;
    const s = String(value).trim();
    if (s.length < 2 || s.length > 80) return false;
    if (looksLikePhone(s)) return false;
    if (isAmountLike(s)) return false;
    if (/@/.test(s)) return false;
    const letters = (s.match(/[a-zA-Z\u0600-\u06FF]/g) || []).length;
    return letters >= 2;
}

function isOfferLike(value) {
    if (value == null || value instanceof Date) return false;
    if (typeof value === "number") return false;
    const s = String(value).trim();
    if (s.length < 4) return false;
    return /\b(month|months|drop[\s-]?in|freeze|session|share|sharing|pt|package|paid|visa|deposit|year|أسبوع|شهر|باقة)\b/i.test(s);
}

function isBranchLike(value) {
    if (value == null || value instanceof Date || typeof value === "number") return false;
    const s = String(value).trim();
    if (s.length < 2 || s.length > 40) return false;
    if (looksLikePhone(s) || isOfferLike(s)) return false;
    if (isAmountLike(s) && !/[a-zA-Z\u0600-\u06FF]/.test(s)) return false;
    return /[a-zA-Z\u0600-\u06FF]/.test(s);
}

function isEmailLike(value) {
    const s = String(value ?? "").trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function columnValues(dataRows, colIndex) {
    return dataRows.map((row) => (row && row[colIndex] != null ? row[colIndex] : null));
}

function ratio(values, predicate) {
    const usable = values.filter((v) => v != null && v !== "");
    if (!usable.length) return 0;
    const hits = usable.filter(predicate).length;
    return hits / usable.length;
}

function uniqueRatio(values) {
    const usable = values.filter((v) => v != null && v !== "").map((v) => String(v).trim().toLowerCase());
    if (!usable.length) return 0;
    return new Set(usable).size / usable.length;
}

function scoreColumn(values, header, knownBranches = []) {
    const scores = {};
    const branchSet = new Set(knownBranches.map((b) => String(b).trim().toLowerCase()));

    const phoneR = ratio(values, looksLikePhone);
    const dateR = ratio(values, isDateLike);
    const amountR = ratio(values, isAmountLike);
    const nameR = ratio(values, isNameLike);
    const offerR = ratio(values, isOfferLike);
    const emailR = ratio(values, isEmailLike);
    const branchR = ratio(values, (v) => {
        if (!isBranchLike(v)) return false;
        if (!branchSet.size) return true;
        const key = String(v).trim().toLowerCase();
        for (const b of branchSet) {
            if (key.includes(b) || b.includes(key)) return true;
        }
        return uniqueRatio(values) < 0.45;
    });

    scores.phone = phoneR * 0.75 + headerScore(header, "phone") * 0.25;
    scores.date = dateR * 0.75 + headerScore(header, "date") * 0.25;
    scores.startDate = headerScore(header, "startDate") * 0.8 + dateR * 0.2;
    scores.endDate = headerScore(header, "endDate") * 0.8 + dateR * 0.2;
    scores.amount = amountR * 0.7 + headerScore(header, "amount") * 0.3;
    if (amountR > 0.6 && phoneR < 0.2) scores.amount += 0.15;
    if (phoneR > 0.5) scores.amount = Math.min(scores.amount, 0.35);

    scores.name = nameR * 0.7 + headerScore(header, "name") * 0.3;
    scores.offer = offerR * 0.75 + headerScore(header, "offer") * 0.25;
    const branchHeader = headerScore(header, "branch");
    scores.branch = branchR * 0.55 + branchHeader * 0.25;
    if (uniqueRatio(values) < 0.4 && nameR > 0.3 && offerR < 0.2) scores.branch += 0.2;
    const matchedKnownBranch = branchSet.size > 0 && ratio(values, (v) => {
        const key = String(v ?? "").trim().toLowerCase();
        for (const b of branchSet) {
            if (key.includes(b) || b.includes(key)) return true;
        }
        return false;
    }) > 0.3;
    if (!branchHeader && !matchedKnownBranch) {
        scores.branch = Math.min(scores.branch, 0.55);
    }
    if (
        headerScore(header, "packageName") > 0.5
        || headerScore(header, "name") > 0.5
        || headerScore(header, "sessionName") > 0.5
        || headerScore(header, "productName") > 0.5
    ) {
        scores.branch = Math.min(scores.branch, 0.25);
    }

    scores.salesman = headerScore(header, "salesman");
    scores.coach = headerScore(header, "coach");
    scores.gender = headerScore(header, "gender")
        + ratio(values, (v) => /^(male|female|m|f|ذكر|انثى|أنثى)$/i.test(String(v).trim())) * 0.7;
    scores.source = headerScore(header, "source");
    scores.email = emailR * 0.8 + headerScore(header, "email") * 0.2;
    scores.role = headerScore(header, "role")
        + ratio(values, (v) => /owner|manager|sales|coach|accountant|receptionist|retail/i.test(String(v))) * 0.5;
    scores.status = headerScore(header, "status");
    scores.duration = headerScore(header, "duration")
        + ratio(values, (v) => /\d+\s*months?/i.test(String(v))) * 0.6;
    scores.freeze = headerScore(header, "freeze");
    scores.sessions = headerScore(header, "sessions");
    scores.packageName = headerScore(header, "packageName");
    scores.locationCode = headerScore(header, "locationCode")
        + ratio(values, (v) => /^LOC-\d+/i.test(String(v))) * 0.8;
    scores.productName = headerScore(header, "productName");
    scores.sku = headerScore(header, "sku");
    scores.stock = headerScore(header, "stock");
    scores.category = headerScore(header, "category");
    scores.receipt = headerScore(header, "receipt");
    scores.paymentMethod = headerScore(header, "paymentMethod")
        + ratio(values, (v) => /cash|card|visa|wallet|instapay/i.test(String(v))) * 0.5;
    scores.items = headerScore(header, "items");
    scores.sessionName = headerScore(header, "sessionName");
    scores.capacity = headerScore(header, "capacity");
    scores.promotions = headerScore(header, "promotions");
    scores.freePt = headerScore(header, "freePt");
    scores.invitations = headerScore(header, "invitations");
    scores.discount = headerScore(header, "discount");
    scores.nationalId = headerScore(header, "nationalId");
    scores.birthdate = headerScore(header, "birthdate");
    scores.notes = headerScore(header, "notes");
    scores.activityType = headerScore(header, "activityType");
    scores.accessType = headerScore(header, "accessType");
    scores.shared = headerScore(header, "shared");
    scores.sharedCount = headerScore(header, "sharedCount");
    scores.mapsUrl = headerScore(header, "mapsUrl");
    scores.dropInPrice = headerScore(header, "dropInPrice");

    // Disambiguate name vs packageName/productName/sessionName when header-driven
    if (headerScore(header, "packageName") > 0.5) scores.name = Math.min(scores.name, 0.3);
    if (headerScore(header, "productName") > 0.5) scores.name = Math.min(scores.name, 0.3);
    if (headerScore(header, "sessionName") > 0.5) scores.name = Math.min(scores.name, 0.3);

    return scores;
}

function confidenceFromScore(score) {
    if (score >= 0.72) return "high";
    if (score >= 0.45) return "medium";
    return "low";
}

function classifyColumns({ dataRows, headers = null, columnCount, knownBranches = [] }) {
    const cols = columnCount || (dataRows[0] ? dataRows[0].length : 0);
    const candidates = [];

    for (let i = 0; i < cols; i += 1) {
        const values = columnValues(dataRows, i);
        const header = headers ? headers[i] : null;
        const scores = scoreColumn(values, header, knownBranches);
        const ranked = Object.entries(scores)
            .map(([role, score]) => ({ role, score }))
            .sort((a, b) => b.score - a.score);
        candidates.push({
            index: i,
            header,
            scores,
            ranked,
            sampleValues: values.filter((v) => v != null && v !== "").slice(0, 5),
        });
    }

    const used = new Set();
    const assignments = candidates.map((col) => ({
        index: col.index,
        header: col.header,
        role: "ignore",
        score: 0,
        confidence: "low",
        excluded: true,
        sampleValues: col.sampleValues,
        scores: col.scores,
    }));

    const queue = [];
    for (const col of candidates) {
        for (const item of col.ranked) {
            if (item.score < 0.28) continue;
            queue.push({ index: col.index, role: item.role, score: item.score });
        }
    }
    queue.sort((a, b) => b.score - a.score);

    for (const item of queue) {
        if (used.has(item.role)) continue;
        const current = assignments[item.index];
        if (current.role !== "ignore") continue;
        current.role = item.role;
        current.score = item.score;
        current.confidence = confidenceFromScore(item.score);
        current.excluded = current.confidence === "low";
        used.add(item.role);
    }

    return {
        columns: assignments,
        columnMap: Object.fromEntries(
            assignments
                .filter((c) => c.role !== "ignore" && !c.excluded)
                .map((c) => [c.role, c.index])
        ),
        lowConfidenceColumns: assignments.filter((c) => c.role !== "ignore" && c.confidence !== "high"),
    };
}

module.exports = {
    ROLES,
    HEADER_ALIASES,
    classifyColumns,
    scoreColumn,
    parseAmountValue,
    isDateLike,
    isAmountLike,
    isNameLike,
    isOfferLike,
    isEmailLike,
    headerScore,
    normalizeHeader,
};
