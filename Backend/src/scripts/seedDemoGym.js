/**
 * Fills ONE demo gym (tenant "test" on the prod database) with realistic data and pictures.
 *
 *   node src/scripts/seedDemoGym.js --target local            dry run on a local rehearsal copy
 *   node src/scripts/seedDemoGym.js --target prod             dry run on prod (reads only)
 *   node src/scripts/seedDemoGym.js --target prod --pictures  upload the pictures
 *   node src/scripts/seedDemoGym.js --target prod --write     insert whatever is missing
 *   node src/scripts/seedDemoGym.js --target prod --analytics rebuild the daily analytics
 *   node src/scripts/seedDemoGym.js --target prod --undo      remove exactly what this script added
 *
 * Ids are derived from a fixed date and a key, so a second --write adds nothing and --undo removes only seeded rows.
 * Records go straight through the models: nothing here sends a push, an email or a WhatsApp message.
 * Phones start with 019, which is no Egyptian mobile network, so a demo click can't reach a real person.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

const TENANT_ID = "6b155e6e3f49edfdd67f4e2e";
const SLUG = "test";
const DB_NAME = "prod";
const BACKUP_DIR = path.resolve(__dirname, "../../../../demo-seed-backup");

const has = (flag) => process.argv.includes(`--${flag}`);
const target = process.argv[process.argv.indexOf("--target") + 1];
if (!["local", "prod"].includes(target)) {
    console.error("Pass --target local or --target prod");
    process.exit(1);
}
if (target === "local") {
    process.env.MONGO_URI = `mongodb://127.0.0.1:27099/${DB_NAME}`;
} else {
    process.env.MONGO_URI = String(process.env.MONGO_URI).replace(/^(mongodb(?:\+srv)?:\/\/[^/]+\/)[^?]*/, `$1${DB_NAME}`);
}
delete process.env.MONGO_URI_STANDARD;
process.env.MONGO_AUTO_INDEX = "false";
process.env.FIREBASE_SERVICE_ACCOUNT = "";
process.env.BREVO_API_KEY = "";
process.env.WHATSAPP_DISABLED = "true";
process.env.SENTRY_DSN = "";

const mongoose = require("mongoose");
const connectMongo = require("../config/connectMongo");
const { runWithTenant, runAsPlatform } = require("../context/tenantContext");
const { hashPassword } = require("../utils/passwordUtils");
const { normalizePhone } = require("../utils/identityUniqueness");
const { buildPackageSnapshot } = require("../utils/packageSnapshot");
const { computeSaleTotals } = require("../utils/retailMath");
const { zonedLocalDateTimeUtc } = require("../utils/scheduleTime");
const { localDateKey, addLocalDays, weekdayOfKey } = require("../services/bi/time");
const { weekKeyOf } = require("../services/coaching/weeklyCheckIn");
const { coversNow } = require("../utils/subscriptionUtils");
const { tenantOwnedModels } = require("../services/tenantPurge");
const storageService = require("../services/storageService");

const M = Object.fromEntries(tenantOwnedModels().map((model) => [model.modelName, model]));
const Tenant = require("../models/Tenant");
const ReferenceExercise = require("../models/ReferenceExercise");
const ReferenceFood = require("../models/ReferenceFood");

// ── Fixed clock, ids and dice ────────────────────────────────────────────────

const ZONE = "Africa/Cairo";
const NOW = new Date("2026-12-21T21:00:00.000Z"); // fixed, so ids and dates never move between runs
const TODAY = localDateKey(NOW, ZONE);
const DAY = 86400000;
const day = (offset) => addLocalDays(TODAY, offset);
const at = (offset, hhmm = "12:00") => zonedLocalDateTimeUtc(day(offset), hhmm, ZONE);
const minutesAfter = (date, n) => new Date(new Date(date).getTime() + n * 60000);

/** Same key, same id. The date part keeps `_id` order chronological (the app's News list sorts by it). */
function idFor(key, date = NOW) {
    const seconds = Math.floor(new Date(date).getTime() / 1000).toString(16).padStart(8, "0");
    return new mongoose.Types.ObjectId(seconds + crypto.createHash("sha1").update(`demo-gym:${key}`).digest("hex").slice(0, 16));
}

/** A repeatable random generator per key, so adding one record never reshuffles the others. */
function dice(key) {
    let state = parseInt(crypto.createHash("sha1").update(key).digest("hex").slice(0, 8), 16);
    const next = () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (min, max) => min + Math.floor(next() * (max - min + 1));
    return { next, int, pick: (list) => list[int(0, list.length - 1)], chance: (p) => next() < p };
}
const pad = (n) => String(n).padStart(2, "0");
const plain = (value) => JSON.parse(JSON.stringify(value));

function monthsLater(date, months) {
    const d = new Date(date);
    d.setUTCMonth(d.getUTCMonth() + months);
    return d;
}

// ── Pictures (Unsplash licence: free to use, no credit needed; members: randomuser.me demo portraits) ──

const unsplash = (photo, w, h, crop = "entropy") =>
    `https://images.unsplash.com/photo-${photo}?w=${w}&h=${h}&fit=crop&crop=${crop}&q=80&fm=jpg`;
const PICTURES = new Map(); // storage key -> url
function picture(prefix, name, url) {
    const key = `${prefix}-${crypto.createHash("sha1").update(`demo-gym:${name}`).digest("hex").slice(0, 32)}.jpg`;
    PICTURES.set(key, url);
    return key;
}

// ── Catalogue ────────────────────────────────────────────────────────────────

const COACHES = [
    {
        key: "omar", name: "Omar Idris", photo: "1597347343908-2937e7dcc560", target: 60,
        bio: "Former national-level weightlifter. I coach CrossFit and barbell technique, and I like turning complete beginners into confident lifters.",
        specialties: ["CrossFit", "Olympic lifting", "Strength", "Beginners"],
        certificates: ["CrossFit Level 2 Trainer (CF-L2)", "NSCA Certified Strength & Conditioning Specialist (CSCS)", "CPR & First Aid"],
        results: ["Client went from no barbell experience to a 100 kg deadlift in 6 months", "Lost 14 kg while adding 30 kg to the squat"],
    },
    {
        key: "salma", name: "Salma Hegazy", photo: "1548690312-e3b507d8c110", target: 50,
        bio: "Strength coach for women. My clients learn to lift with good form first, then we add weight week by week.",
        specialties: ["Women's strength", "Fat loss", "Glutes & legs", "Post-natal return"],
        certificates: ["NASM Certified Personal Trainer (CPT)", "NASM Women's Fitness Specialist", "Precision Nutrition Level 1", "CPR & First Aid"],
        results: ["Client dropped from 34% to 25% body fat in 5 months", "First unassisted pull-up after 12 weeks"],
    },
    {
        key: "laila", name: "Laila Farouk", photo: "1552196563-55cd4e45efb3", target: 30,
        bio: "Yoga and Pilates teacher for 9 years. I help desk workers move without back and neck pain.",
        specialties: ["Vinyasa yoga", "Mat Pilates", "Mobility", "Back pain"],
        certificates: ["Yoga Alliance RYT 500", "Balanced Body Mat Pilates Instructor", "FRC Mobility Specialist"],
        results: ["Client back to running after a year of lower-back pain"],
    },
    {
        key: "mariam", name: "Mariam Adel", photo: "1546483875-ad9014c88eba", target: 40,
        bio: "High energy, loud music and no excuses. I lead the Spin and HIIT classes and coach fat-loss clients one to one.",
        specialties: ["Indoor cycling", "HIIT", "Fat loss", "Group training"],
        certificates: ["ACE Certified Group Fitness Instructor", "Schwinn Indoor Cycling Instructor", "Les Mills BODYPUMP Instructor"],
        results: ["Client lost 11 kg in 16 weeks with 3 sessions a week"],
    },
    {
        key: "youssef", name: "Youssef Nabil", photo: "1594737625785-a6cbdabd333c", target: 40,
        bio: "Boxing and functional training coach. Sessions are built around conditioning, footwork and a strong core.",
        specialties: ["Boxing", "Functional training", "Conditioning", "Calisthenics"],
        certificates: ["ISSA Certified Personal Trainer", "Egyptian Boxing Federation Coach, Level 1", "TRX Suspension Training Course", "CPR & First Aid"],
        results: ["Prepared a client for a first amateur bout in 7 months", "20 strict push-ups from zero in 10 weeks"],
    },
];
const HEAD_COACH = {
    name: "Karim Mansour", photo: "1611672585731-fa10603fb9e0",
    bio: "Head coach with 12 years on the gym floor. I write the training system our whole team follows and take a small number of hypertrophy clients.",
    specialties: ["Hypertrophy", "Body recomposition", "Strength", "Contest prep"],
    certificates: ["NSCA Certified Strength & Conditioning Specialist (CSCS)", "ISSA Master Trainer", "Precision Nutrition Level 2", "InBody Body Composition Specialist", "CPR & First Aid"],
    results: ["Client gained 6 kg of muscle in 8 months, confirmed by InBody", "Took a client from 118 kg to 92 kg in one year", "3 clients placed in local physique shows"],
};
const OTHER_STAFF = [
    { key: "tarek", name: "Tarek Hosny", role: "Sales Manager", target: 150000, face: "men/32", salary: 16000 },
    { key: "nada", name: "Nada Sherif", role: "Sales", target: 90000, face: "women/44", salary: 9000 },
    { key: "hany", name: "Hany Saad", role: "Receptionist", target: 0, face: "men/75", salary: 7000 },
    { key: "dina", name: "Dina Kamal", role: "Accountant", target: 0, face: "women/65", salary: 13000 },
    { key: "rana", name: "Rana Magdy", role: "Retail", target: 0, face: "women/26", salary: 7000 },
];

const CATEGORIES = [
    ["studio", "Studio", "Yoga, Pilates and mobility classes."],
    ["cardio", "Cardio & HIIT", "Classes that get the heart rate up."],
    ["strength", "Strength & Conditioning", "Barbell, functional and boxing classes."],
];
const CLASSES = [
    { key: "yoga", name: "Vinyasa Yoga", cat: "studio", icon: "yoga", photo: "1588286840104-8957b019727f", min: 60, cap: 14, drop: 250, coach: "laila", text: "A flowing class that links breath and movement. All levels, mats provided." },
    { key: "pilates", name: "Mat Pilates", cat: "studio", icon: "pilates", photo: "1518611012118-696072aa579a", min: 50, cap: 12, drop: 250, coach: "laila", text: "Slow, controlled core work that builds posture and stability." },
    { key: "mobility", name: "Mobility & Stretch", cat: "studio", icon: "yoga", photo: "1599901860904-17e6ed7083a0", min: 45, cap: 14, drop: 200, coach: "laila", text: "Open tight hips, shoulders and back. Great the day after heavy training." },
    { key: "spin", name: "Spin Ride", cat: "cardio", icon: "cycling", photo: "1520877880798-5ee004e3f11e", min: 45, cap: 16, drop: 300, coach: "mariam", text: "45 minutes of climbs and sprints to the beat. Bring a towel." },
    { key: "hiit", name: "HIIT Burn", cat: "cardio", icon: "hiit", photo: "1581122584612-713f89daa8eb", min: 40, cap: 16, drop: 250, coach: "mariam", text: "Short, hard intervals with bodyweight and dumbbells." },
    { key: "zumba", name: "Zumba Party", cat: "cardio", icon: "dance", photo: "1524594152303-9fd13543fe6e", min: 50, cap: 20, drop: 200, coach: "mariam", text: "Dance cardio to Latin and Arabic hits. No experience needed." },
    { key: "pump", name: "Body Pump", cat: "strength", icon: "strength", photo: "1518310383802-640c2de311b2", min: 55, cap: 18, drop: 250, coach: "salma", text: "Full-body light-weight, high-rep class set to music." },
    { key: "boxing", name: "Boxing Fundamentals", cat: "strength", icon: "boxing", photo: "1549719386-74dfcbf7dbed", min: 60, cap: 12, drop: 300, coach: "youssef", text: "Stance, footwork and combinations on the bag. Gloves available at the desk." },
    { key: "functional", name: "Functional Strength", cat: "strength", icon: "strength", photo: "1601422407692-ec4eeec1d9b3", min: 60, cap: 14, drop: 300, coach: "youssef", text: "Kettlebells, sleds and carries for strength you can use outside the gym." },
];
const CROSSFIT_PHOTO = "1519311965067-36d3e5f33d39";
/** [class, weekday (0 = Sunday), time, branch] */
const SERIES = [
    ["yoga", 0, "09:00", "main"], ["yoga", 2, "19:00", "main"], ["yoga", 6, "10:00", "second"], ["yoga", 4, "09:00", "second"],
    ["pilates", 1, "10:00", "main"], ["pilates", 3, "18:00", "main"], ["pilates", 5, "11:00", "second"],
    ["mobility", 2, "20:15", "main"], ["mobility", 6, "18:00", "main"],
    ["spin", 0, "19:00", "main"], ["spin", 2, "07:30", "main"], ["spin", 4, "19:00", "main"], ["spin", 1, "19:00", "second"],
    ["hiit", 1, "18:00", "main"], ["hiit", 3, "07:30", "main"], ["hiit", 6, "19:30", "second"],
    ["zumba", 3, "20:00", "main"], ["zumba", 5, "17:00", "main"],
    ["pump", 0, "18:00", "main"], ["pump", 2, "18:00", "second"], ["pump", 4, "18:00", "main"],
    ["boxing", 1, "20:00", "main"], ["boxing", 3, "19:00", "second"], ["boxing", 6, "17:00", "main"],
    ["functional", 0, "20:00", "main"], ["functional", 2, "17:00", "main"], ["functional", 5, "18:30", "second"],
    ["crossfit", 1, "17:00", "main"], ["crossfit", 3, "17:00", "main"], ["crossfit", 6, "11:00", "main"],
];
const FULL_CLASS = "yoga|2|19:00|main"; // its next date is sold out and has a waitlist

const GALLERY = {
    main: ["1534438327276-14e5300c3a48", "1571902943202-507ec2618e8f", "1540497077202-7c8a3999166f", "1593079831268-3381b0db4a77", "1637666062717-1c6bcfa4a4df", "1623874514711-0f321325f318", "1570829460005-c840387bb1ca", "1576678927484-cc907957088c"],
    second: ["1580261450046-d0a30080dc9b", "1590487988256-9ed24133863e", "1596357395217-80de13130e92", "1558611848-73f7eb4001a1", "1526401485004-46910ecc8e51", "1583454110551-21f2fa2afe61"],
};

/** opens: class category keys; split: [kind, key, credits] */
const PACKAGES = [
    { key: "month", name: "Gym Monthly", months: 1, price: 1800, freeze: 7, invites: 1, renew: 5, text: "Open gym, every day, both branches." },
    { key: "student", name: "Student Monthly", months: 1, price: 1200, freeze: 5, invites: 0, renew: 0, text: "For students with a valid ID. Open gym, both branches." },
    { key: "quarter", name: "Gym 3 Months", months: 3, price: 4800, freeze: 14, invites: 3, renew: 10, text: "Our most popular membership. Includes 2 personal training sessions.", pt: 2 },
    { key: "half", name: "Gym 6 Months", months: 6, price: 8700, freeze: 30, invites: 5, renew: 10, text: "Six months of open gym with 4 personal training sessions.", pt: 4 },
    { key: "year", name: "Gym Annual", months: 12, price: 15000, freeze: 60, invites: 10, renew: 15, text: "Best price per month. Includes 6 personal training sessions.", pt: 6 },
    { key: "visits", name: "10-Visit Pass", months: 2, price: 1100, visits: 10, freeze: 0, invites: 0, renew: 0, text: "Ten open gym visits to use within two months." },
    { key: "ultimate", name: "Ultimate All Access", months: 1, price: 3200, freeze: 7, invites: 2, renew: 10, all: true, text: "Open gym plus every class, unlimited, both branches." },
    { key: "ultimate3", name: "Ultimate All Access 3 Months", months: 3, price: 8400, freeze: 14, invites: 4, renew: 10, all: true, text: "Three months of open gym and unlimited classes." },
    { key: "studio8", name: "Studio 8 Classes", months: 1, price: 1500, cat: "studio", opens: ["studio"], credits: 8, freeze: 5, renew: 5, text: "Eight yoga, Pilates or mobility classes in a month." },
    { key: "cardio12", name: "Cardio 12 Classes", months: 1, price: 1900, cat: "cardio", opens: ["cardio"], credits: 12, freeze: 5, renew: 5, text: "Twelve Spin, HIIT or Zumba classes in a month." },
    { key: "mix20", name: "Class Mix 20", months: 2, price: 3400, cat: "strength", split: [["category", "studio", 6], ["category", "cardio", 6], ["category", "strength", 8]], freeze: 7, renew: 10, text: "Twenty classes over two months: 6 Studio, 6 Cardio & HIIT and 8 Strength." },
];

const PRODUCTS = [
    // [key, name, category, vendor, price, opening stock (null = made to order), low-stock level]
    ["whey", "Whey Protein 2 kg", "Supplements", "nutri", 2450, 24, 6], ["creatine", "Creatine Monohydrate 300 g", "Supplements", "nutri", 850, 30],
    ["preworkout", "Pre-Workout 30 Servings", "Supplements", "nutri", 990, 18], ["bcaa", "BCAA 400 g", "Supplements", "nutri", 780, 16],
    ["towel", "Gym Towel", "Towels & Merch", "bar", 150, 60], ["shaker", "Shaker Bottle", "Towels & Merch", "bar", 180, 45],
    ["tshirt", "Training T-Shirt", "Towels & Merch", "active", 450, 40], ["gloves", "Lifting Gloves", "Towels & Merch", "active", 320, 25],
    ["straps", "Lifting Straps", "Towels & Merch", "active", 240, 28], ["chocshake", "Chocolate Protein Shake", "Protein Shakes", "bar", 120, null],
    ["vanshake", "Vanilla Banana Shake", "Protein Shakes", "bar", 125, null], ["espresso", "Espresso", "Coffee", "bar", 45, null],
    ["latte", "Iced Latte", "Coffee", "bar", 75, null], ["greentea", "Green Tea", "Tea", "bar", 35, null],
    ["water", "Water 600 ml", "Cold Drinks", "bar", 10, 400], ["isotonic", "Isotonic Drink", "Cold Drinks", "bar", 45, 120],
    ["proteinbar", "Protein Bar", "Snacks & Food", "bar", 85, 90, 80], ["tunasandwich", "Tuna Sandwich", "Snacks & Food", "bar", 95, null],
];

const MACHINES = [
    // [key, name, note, every, unit, days since the last service]
    ["treadmill", "Treadmills: belt and deck check", "Lubricate the belts and check the emergency stop.", 1, "month", 12],
    ["cables", "Cable machines: cable inspection", "Look for frayed cables and loose pulleys.", 2, "week", 16],
    ["spinbikes", "Spin bikes: pedals and resistance", "Tighten pedals and test the resistance knob.", 2, "week", 5],
    ["ac", "Air conditioning filters", "Clean the filters on both floors.", 1, "month", 33],
    ["racks", "Power racks: bolts and safeties", "Tighten bolts and test the safety arms.", 1, "month", 8],
    ["extinguisher", "Fire extinguishers", "Check pressure and expiry dates.", 3, "month", 40],
    ["legpress", "Leg press: rails and stops", "Clean and grease the rails.", 1, "month", 20],
    ["showers", "Showers and lockers", "Check drains, heaters and locker locks.", 1, "week", 3],
];

const MALE = ["Ahmed", "Mohamed", "Mahmoud", "Omar", "Ali", "Hassan", "Khaled", "Amr", "Tamer", "Sherif", "Hossam", "Islam", "Marwan", "Adham", "Seif", "Ziad", "Fares", "Mostafa", "Wael", "Bassem", "Ramy", "Hazem", "Ehab", "Nader", "Yassin"];
const FEMALE = ["Nour", "Sara", "Mona", "Hana", "Yasmin", "Farida", "Malak", "Jana", "Reem", "Heba", "Aya", "Mai", "Rania", "Dalia", "Nadine", "Habiba", "Amira", "Ghada", "Engy", "Menna", "Shahd", "Perihan", "Sondos", "Rowan", "Logine"];
const FAMILY = ["El-Sayed", "Hassan", "Ibrahim", "Fathy", "Mostafa", "Gaber", "Soliman", "Zaki", "Ramadan", "Shawky", "Abdelrahman", "Ezzat", "Helmy", "Badawy", "Refaat", "Sabry", "Younis", "Anwar", "Lotfy", "Kassem", "Hamdy", "Naguib", "Darwish", "Selim", "Tawfik"];
const SOURCES = ["Social media", "Social media", "Walk in", "Walk in", "Word of mouth", "referral", "sales call"];

const CONTRACT_TERMS = [
    "SAMPLE TERMS FOR DEMONSTRATION ONLY",
    "1. The membership is personal and starts on the date shown in this contract.",
    "2. Freeze days are limited to the number included in the package and must be requested before they start.",
    "3. Booked classes can be cancelled up to 2 hours before the start, and PT sessions up to 12 hours before.",
    "4. The member confirms they are fit to exercise and will tell the coach about any injury or medical condition.",
    "5. Please re-rack weights, bring a towel and respect other members.",
].join("\n\n");

// ── Builder ──────────────────────────────────────────────────────────────────

/** Works out every record in memory. Reads only (existing rows and the food/exercise libraries). */
async function build(tenant) {
    const rows = new Map(); // model name -> documents
    const tenantId = tenant._id;
    const add = (model, key, date, doc) => {
        const _id = idFor(`${model}:${key}`, date);
        const full = { _id, tenantId, createdAt: date, updatedAt: date, ...doc };
        if (!rows.has(model)) rows.set(model, []);
        rows.get(model).push(full);
        return full;
    };

    const [users, main, crossfit, categoriesNow, gymBar, fouda, existingSecond] = await Promise.all([
        M.User.find({}).select("name role username email").lean(),
        M.Location.findOne({ locationId: "LOC-001" }).lean(),
        M.Session.findOne({ name: "CrossFit" }).lean(),
        M.ProductCategory.find({}).lean(),
        M.Vendor.findOne({ name: "Gym Bar" }).lean(),
        M.Member.findOne({ systemId: 100 }).lean(),
        M.Location.findOne({ locationId: "LOC-002" }).lean(),
    ]);
    const byLogin = (username) => {
        const user = users.find((u) => u.username === username);
        if (!user) throw new Error(`Expected staff login ${username} in the demo gym`);
        return user;
    };
    const owner = byLogin("plat.owner");
    const reception = byLogin("plat.reception");
    const headCoach = byLogin("plat.headcoach");
    const gm = byLogin("gm.111");
    const salesRep = byLogin("plat.sales");
    if (!main || !crossfit || !gymBar || !fouda) throw new Error("The demo gym's base records are missing");
    const opened = at(-330, "10:00");

    const second = add("Location", "second", opened, {
        name: "New Cairo", locationId: "LOC-002", branch_location: "https://maps.google.com/?q=New+Cairo",
        occupancy: { enabled: true, busyAt: 10, packedAt: 18, showHeadcount: true, visitMinutes: 90, peakHours: [0, 1, 2, 3, 4].map((d) => ({ day: d, start: "18:00", end: "21:00" })) },
    });
    if (existingSecond && String(existingSecond._id) !== String(second._id)) throw new Error("LOC-002 already exists and was not made by this script");
    const branch = { main: main._id, second: second._id };

    // Staff. Passwords are random and never shown: a manager can set one if a login is needed.
    const staff = { karim: headCoach };
    const passwords = has("write") ? await hashPassword(crypto.randomBytes(24).toString("base64url")) : "dry-run";
    const people = [...COACHES.map((c) => ({ ...c, role: "Coach" })), ...OTHER_STAFF];
    people.forEach((p, i) => {
        const phone = `019000009${pad(i + 1)}`;
        staff[p.key] = add("User", p.key, at(-300 + i * 9, "11:00"), {
            name: p.name, email: `${p.key}@demo-gym.test`, username: `demo.${p.key}`, password: passwords, mobile_number: phone, phoneKey: normalizePhone(phone),
            role: p.role, monthlyTarget: p.target, canAccessAllLocations: true, allowedLocationIds: [],
            memberships: [{ tenantId, role: p.role, allowedLocationIds: [], canAccessAllLocations: true, status: "active", createdAt: at(-300 + i * 9, "11:00") }],
            photo: picture("staff", `staff-${p.key}`, p.photo ? unsplash(p.photo, 600, 600, "faces") : `https://randomuser.me/api/portraits/${p.face}.jpg`),
        });
    });
    const coachProfile = (key, user, c) => add("CoachAppProfile", key, at(-120, "13:00"), {
        user: user._id, published: true, photoKey: picture("coach", `coach-${key}`, unsplash(c.photo, 900, 1100, "faces")),
        bio: c.bio, specialties: c.specialties, certificates: c.certificates, results: c.results.map((text) => ({ text, clientAgreed: true })), updatedBy: headCoach._id,
    });
    coachProfile("karim", headCoach, HEAD_COACH);
    COACHES.forEach((c) => coachProfile(c.key, staff[c.key], c));

    // Classes, packages
    const cat = Object.fromEntries(CATEGORIES.map(([key, name, description]) => [key, add("SessionCategory", key, opened, { name, description, isActive: true, createdBy: owner._id })]));
    const cls = { crossfit: { ...crossfit, key: "crossfit", min: 60, cap: 16, coach: "omar", catId: crossfit.categoryId } };
    CLASSES.forEach((c) => {
        cls[c.key] = {
            ...add("Session", c.key, opened, {
                name: c.name, description: c.text, isActive: true, categoryId: cat[c.cat]._id, defaultDurationMinutes: c.min, defaultCapacity: c.cap, visibleInApp: true,
                allowDropIn: true, dropInPrice: c.drop, imageKey: picture("class", `class-${c.key}`, unsplash(c.photo, 1280, 860)), appPictures: "default", appIcon: c.icon, createdBy: owner._id,
            }),
            ...{ key: c.key, min: c.min, cap: c.cap, coach: c.coach, catId: cat[c.cat]._id },
        };
    });
    // Keep only schema fields on the stored rows; the helper fields live on `cls`.
    const pkg = {};
    PACKAGES.forEach((p) => {
        const allocations = (p.split || []).map(([refType, key, credits]) => ({ refType, refId: cat[key]._id, credits }));
        const opensCategoryIds = p.all ? [] : (p.opens || (p.split || []).map((s) => s[1])).map((k) => cat[k]._id);
        pkg[p.key] = {
            months: p.months,
            doc: add("Package", p.key, opened, {
                name: p.name, activityType: p.cat ? "sessions" : "gym", categoryId: p.cat ? cat[p.cat]._id : null, duration: `${p.months} month${p.months > 1 ? "s" : ""}`,
                accessType: p.visits ? "sessions" : "unlimited", sessionLimit: p.visits || 0, price: p.price, freezeLimitDays: p.freeze || 0, invitationLimit: p.invites || 0,
                renewalDiscountPercent: p.renew || 0, description: p.text, isActive: true, visibleInApp: true, createdBy: owner._id, free_pt_sessions: p.pt || 0,
                includesOpenGym: !p.cat, opensAllSessions: Boolean(p.all), opensSessionIds: [], opensCategoryIds,
                sessionCredits: p.all ? 10000 : allocations.reduce((sum, a) => sum + a.credits, 0) || p.credits || 0, sessionAllocations: allocations,
            }),
        };
    });

    // ── Members ──
    const members = [];
    const reps = [salesRep, staff.nada, salesRep, staff.nada, staff.tarek];
    let systemId = 1000;
    let memberId = 1000;
    let subscriptionId = 1000;
    const usedNames = new Set();
    const makePerson = (i, kind) => {
        const r = dice(`member:${i}`);
        const female = r.chance(0.45);
        let name;
        do name = `${r.pick(female ? FEMALE : MALE)} ${r.pick(FAMILY)}`; while (usedNames.has(name));
        usedNames.add(name);
        const phone = `01900001${String(i).padStart(3, "0")}`;
        const rep = reps[i % reps.length];
        const face = `${female ? "women" : "men"}/${i % 99}`;
        const person = {
            name, systemId: (systemId += 1), phones: phone, phoneKey: normalizePhone(phone), gender: female ? "female" : "male",
            birthdate: new Date(Date.UTC(r.int(1978, 2006), r.int(0, 11), r.int(1, 28))), source: r.pick(SOURCES), assignedSales: rep._id, createdBy: rep._id,
            photo: r.chance(0.85) ? picture("photo", `member-${i}`, `https://randomuser.me/api/portraits/${face}.jpg`) : null,
            subscriptions: [], userlog: [], notes: [], alert: [], couch_notes: [], freeze: [], invitations: [], pt_subscriptions: [],
            createdLocationId: r.chance(0.68) ? main._id : second._id, isMember: kind !== "guest", status: kind,
        };
        return { r, i, kind, rep, person, usedDays: new Set() };
    };
    const log = (m, key, date, entry) => m.person.userlog.push({
        _id: idFor(`log:${m.i}:${key}`, date), createdBy: reception._id, createdAt: date, updatedAt: date, ...entry,
    });

    const sell = (m, key, packageKey, start, { renewal = false, end = null } = {}) => {
        const p = pkg[packageKey];
        const snap = buildPackageSnapshot(p.doc);
        const { r, person, rep } = m;
        const discount = renewal ? snap.renewalDiscountPercent : r.chance(0.2) ? r.pick([5, 10, 15]) : 0;
        const price = Math.round(snap.price * (1 - discount / 100));
        const recent = NOW - start < 4 * DAY;
        const sub = {
            _id: idFor(`sub:${m.i}:${key}`, start), subscriptionId: (subscriptionId += 1), package: p.doc._id, packageSnapshot: snap, startDate: start,
            endDate: end || monthsLater(start, p.months), locationId: person.createdLocationId, pricePaid: price, discountPercent: discount, isRenewal: renewal,
            createdBy: rep._id, salesManager: rep._id, subscriptionStatus: "active", reviewStatus: recent ? "under_review" : "accepted",
            reviewedBy: recent ? null : gm._id, reviewedAt: recent ? null : minutesAfter(start, 180), sessionsUsed: 0, sessionCreditsUsed: 0, sessionAllocationUsed: [],
            createdAt: start, updatedAt: start,
            paymentPlan: {
                mode: "full", listPrice: snap.price, amountPaidTotal: price, balanceDue: 0, status: "settled",
                payments: [{ at: start, amount: price, method: r.pick(["cash", "visa", "visa", "instapay_bank_transfer"]), kind: "full", recordedBy: rep._id, note: "Full package payment" }],
            },
        };
        if (sub.endDate <= NOW) sub.subscriptionStatus = "expired";
        person.subscriptions.push(sub);
        log(m, `sold:${key}`, start, { type: renewal ? "renewal" : "other", text: `Package assigned: ${snap.name}`, createdBy: rep._id });
        return sub;
    };

    const LIVE = ["month", "month", "quarter", "quarter", "half", "year", "student", "visits", "ultimate", "ultimate", "ultimate3", "ultimate3", "studio8", "studio8", "cardio12", "cardio12", "mix20", "mix20", "mix20"];
    const kinds = [...Array(80).fill("active"), ...Array(5).fill("frozen"), ...Array(20).fill("expired"), ...Array(17).fill("guest")];
    kinds.forEach((kind, index) => {
        const i = index + 1;
        const m = makePerson(i, kind);
        const { r, person } = m;
        let joined;
        if (kind === "guest") {
            joined = at(-r.int(0, 45), `${pad(r.int(11, 21))}:${pad(r.int(0, 59))}`);
            person.notes.push({ text: r.pick(["Asked about the 3 month package. Wants to see the class timetable.", "Visited with a friend, liked the CrossFit area.", "Prefers evening sessions after work.", "Comparing us with a gym closer to home.", "Interested in Ultimate, asked about installments."]), createdBy: m.rep._id, createdAt: joined, updatedAt: joined, _id: idFor(`note:${i}`, joined) });
        } else {
            const packageKey = kind === "frozen" ? r.pick(["quarter", "half", "year"]) : LIVE[index % LIVE.length];
            const months = pkg[packageKey].months;
            const lengthDays = Math.round(months * 30.4);
            let start;
            if (kind === "expired") start = at(-lengthDays - r.int(3, 100), `${pad(r.int(10, 20))}:${pad(r.int(0, 59))}`);
            // The first ten end within days, for the "expiring soon" screens.
            else if (i <= 10) start = at(-Math.min(lengthDays - 1, Math.max(1, lengthDays - r.int(1, 9))), `${pad(r.int(10, 20))}:15`);
            else start = at(-r.int(kind === "frozen" ? 15 : 0, Math.max(2, lengthDays - 4)), `${pad(r.int(10, 20))}:${pad(r.int(0, 59))}`);
            const chain = [{ packageKey, start }];
            while (chain.length < 5 && r.chance(0.62)) {
                const previousKey = r.pick(["month", "month", "quarter", "ultimate", packageKey]);
                const gap = r.chance(0.8) ? r.int(0, 4) : r.int(12, 40);
                const previousStart = monthsLater(new Date(chain[0].start.getTime() - gap * DAY), -pkg[previousKey].months);
                if (previousStart < at(-320)) break;
                chain.unshift({ packageKey: previousKey, start: previousStart });
            }
            chain.forEach((c, n) => sell(m, n, c.packageKey, c.start, { renewal: n > 0 }));
            joined = chain[0].start;
            person.memberId = memberId += 1;
            person.barcode = `MBR-${person.memberId}`;
            if (r.chance(0.35)) person.notes.push({ text: r.pick(["Prefers morning sessions before work.", "Training for a half marathon in March.", "Old knee injury, avoid jumping.", "Happy with the new classes, may upgrade to Ultimate.", "Asked for a locker near the entrance.", "Brings a colleague, good referral source."]), createdBy: m.rep._id, createdAt: minutesAfter(joined, 60), updatedAt: minutesAfter(joined, 60), _id: idFor(`note:${i}`, joined) });
            if (i % 13 === 0) person.alert.push({ text: r.pick(["Ask for an updated phone number.", "National ID copy still missing.", "Offer the 3 month upgrade at the desk."]), active: true, createdBy: reception._id, createdAt: at(-4), updatedAt: at(-4), _id: idFor(`alert:${i}`, at(-4)) });
            const last = person.subscriptions[person.subscriptions.length - 1];
            if (last.packageSnapshot.invitationLimit && r.chance(0.3)) {
                const when = minutesAfter(last.startDate, 60);
                person.invitationsUsed = 1;
                person.invitations.push({ invitedName: `${r.pick(MALE)} ${r.pick(FAMILY)}`, invitedPhone: `01900003${String(i).padStart(3, "0")}`, usedAt: when, createdBy: reception._id, createdAt: when, updatedAt: when, _id: idFor(`invite:${i}`, when) });
            }
            if (kind === "frozen") {
                person.freezeDaysUsed = 9;
                person.freeze.push({ startDate: at(-r.int(1, 4), "00:00"), endDate: at(r.int(4, 8), "00:00"), note: r.pick(["Travelling for work", "Exams", "Recovering from flu"]), createdBy: reception._id, createdAt: at(-5), updatedAt: at(-5), _id: idFor(`freeze:${i}`, at(-5)) });
                log(m, "freeze", at(-5), { type: "freeze", text: "Membership frozen" });
            }
        }
        person.createdAt = joined;
        members.push(m);
    });
    // Three members on installments: part paid, next payment still ahead.
    members.filter((m) => m.kind === "active" && ["half", "year"].includes(LIVE[(m.i - 1) % LIVE.length])).slice(2, 5).forEach((m) => {
        const sub = m.person.subscriptions[m.person.subscriptions.length - 1];
        const total = sub.pricePaid;
        const part = Math.round(total / 3);
        const parts = [part, part, total - 2 * part];
        sub.pricePaid = part;
        sub.paymentPlan = {
            mode: "installments", listPrice: total, amountPaidTotal: part, balanceDue: total - part, status: "active",
            installments: parts.map((amount, n) => ({ index: n + 1, dueAt: n ? at(n * 30 - 18) : sub.startDate, agreedAmount: amount, paidAmount: n ? 0 : amount, status: n ? "pending" : "paid", paidAt: n ? null : sub.startDate })),
            payments: [{ at: sub.startDate, amount: part, method: "visa", kind: "installment", installmentIndex: 1, recordedBy: m.rep._id, note: "First installment" }],
        };
    });

    // Fouda (the member with the app login) gets the richest history; everything is added, nothing replaced.
    const me = { r: dice("fouda"), i: "fouda", rep: salesRep, usedDays: new Set([day(-15), day(-5), day(-11), day(-4)]), person: { ...fouda, createdLocationId: main._id, subscriptions: [], userlog: [], pt_subscriptions: fouda.pt_subscriptions } };
    const oldSub = sell(me, "autumn", "quarter", at(-108, "18:20"), { end: at(-17, "18:20") });
    oldSub.sessionsUsed = 0;
    const mixSub = sell(me, "mix", "mix20", at(-13, "19:10"), { renewal: true });

    // ── Timetable ──
    const slots = [];
    SERIES.forEach(([classKey, weekday, time, where]) => {
        const c = cls[classKey];
        const seriesKey = `${classKey}|${weekday}|${time}|${where}`;
        const coachIds = [staff[c.coach]._id];
        const series = add("SessionSeries", seriesKey, at(-45), {
            sessionId: c._id, locationId: branch[where], coachIds, guestCoachName: "", dayOfWeek: weekday, startTimeLocal: time, durationMinutes: c.min, capacity: c.cap,
            effectiveFrom: at(-45, "00:00"), effectiveUntil: null, isActive: true, createdBy: owner._id,
        });
        for (let offset = -42; offset <= 42; offset += 1) {
            if (weekdayOfKey(day(offset), ZONE) !== weekday) continue;
            const startAt = at(offset, time);
            slots.push(Object.assign(add("SessionSlot", `${seriesKey}|${day(offset)}`, at(-45), {
                seriesId: series._id, sessionId: c._id, locationId: branch[where], coachIds, guestCoachName: "", startAt, endAt: minutesAfter(startAt, c.min), capacity: c.cap,
                status: "scheduled", seriesLocked: false, attendees: [], bookedCount: 0, createdBy: owner._id,
            })));
            slots[slots.length - 1] = { slot: slots[slots.length - 1], c, offset, seriesKey };
        }
    });
    slots.sort((a, b) => a.slot.startAt - b.slot.startAt);

    /** The package that pays for this class for this member at that time, with a credit left; null if none. */
    const coverFor = (m, slot, c) => m.person.subscriptions.find((sub) => {
        const s = sub.packageSnapshot;
        if (!(sub.startDate <= slot.startAt && sub.endDate > slot.startAt)) return false;
        if (s.opensAllSessions) return true;
        if (!s.opensCategoryIds.some((id) => String(id) === String(c.catId))) return false;
        if (s.sessionAllocations.length) {
            const line = s.sessionAllocations.find((a) => String(a.refId) === String(c.catId));
            const used = sub.sessionAllocationUsed.find((u) => String(u.refId) === String(c.catId))?.used || 0;
            return Boolean(line) && used < line.credits;
        }
        return sub.sessionCreditsUsed < s.sessionCredits;
    }) || null;
    const useCredit = (sub, c) => {
        sub.sessionCreditsUsed += 1;
        if (!sub.packageSnapshot.sessionAllocations.length) return;
        const line = sub.sessionAllocationUsed.find((u) => String(u.refId) === String(c.catId));
        if (line) line.used += 1;
        else sub.sessionAllocationUsed.push({ refId: c.catId, used: 1 });
    };
    const booking = (m, { slot, c }, status, sub, bookedAt) => add("SlotBooking", `${slot._id}:${m.i}`, bookedAt, {
        slotId: slot._id, sessionId: c._id, locationId: slot.locationId, startAt: slot.startAt, endAt: slot.endAt, sessionName: c.name, memberId: m.id, memberName: m.person.name,
        viewer: "member", status, active: status === "confirmed", coveredBy: "package", subscriptionId: sub._id, attendedAt: status === "attended" ? minutesAfter(slot.startAt, -6) : null,
        cancelledAt: status === "cancelled" ? minutesAfter(slot.startAt, -300) : null, cancelledBy: status === "cancelled" ? "member" : null,
    });
    members.forEach((m) => { m.id = idFor(`Member:${m.i}`, m.person.createdAt); });
    me.id = fouda._id;

    const attend = (m, entry, sub) => {
        const { slot, c, offset } = entry;
        const when = minutesAfter(slot.startAt, -m.r.int(2, 12));
        useCredit(sub, c);
        m.usedDays.add(day(offset));
        slot.attendees.push({ _id: idFor(`att:${slot._id}:${m.i}`, when), memberId: m.id, memberName: m.person.name, method: "package", packageName: sub.packageSnapshot.name, subscriptionId: sub._id, checkedInAt: when, createdAt: when });
        log(m, `class:${slot._id}`, when, { type: "check-in", text: `Member checked in · session · ${c.name}`, locationId: slot.locationId, sessionId: c._id, sessionName: c.name, packageName: sub.packageSnapshot.name, subscriptionId: sub._id, slotId: slot._id });
    };
    const FOUDA_CLASSES = ["boxing", "functional", "spin", "yoga", "pump", "hiit"];
    for (const entry of slots.filter((s) => s.slot.startAt < NOW)) {
        const { slot, c, offset } = entry;
        const r = dice(`slot:${slot._id}`);
        if (FOUDA_CLASSES.includes(c.key) && offset > -13 && me.person.subscriptions[1].sessionCreditsUsed < 7 && !me.usedDays.has(day(offset)) && r.chance(0.45)) {
            const sub = coverFor(me, slot, c);
            if (sub) { attend(me, entry, sub); booking(me, entry, "attended", sub, minutesAfter(slot.startAt, -1500)); }
        }
        const free = members.filter((m) => !m.usedDays.has(day(offset)) && m.kind !== "guest" && m.kind !== "frozen").map((m) => ({ m, sub: coverFor(m, slot, c), order: r.next() })).filter((x) => x.sub).sort((a, b) => a.order - b.order);
        const evening = Number(slot.startAt.toISOString().slice(11, 13)) >= 14;
        const wanted = Math.min(c.cap - 2, r.int(evening ? 5 : 3, evening ? 11 : 7));
        free.slice(0, wanted).forEach(({ m, sub }, n) => {
            attend(m, entry, sub);
            if (offset >= -21 && n % 2 === 0) booking(m, entry, "attended", sub, minutesAfter(slot.startAt, -r.int(200, 4000)));
        });
        if (offset >= -21 && free.length > wanted && r.chance(0.4)) booking(free[wanted].m, entry, r.pick(["cancelled", "no_show"]), free[wanted].sub, minutesAfter(slot.startAt, -r.int(400, 4000)));
        if (r.chance(0.35)) {
            const guestName = `${r.pick([...MALE, ...FEMALE])} ${r.pick(FAMILY)}`;
            const when = minutesAfter(slot.startAt, -8);
            const price = c.dropInPrice;
            const drop = add("DropIn", `class:${slot._id}`, when, { kind: "session", locationId: slot.locationId, guestName, sessionId: c._id, slotId: slot._id, amount: price, listPrice: price, paymentMethod: r.pick(["cash", "card", "wallet"]), createdBy: reception._id, soldBy: r.pick([salesRep, staff.nada])._id });
            slot.attendees.push({ _id: idFor(`att:${slot._id}:guest`, when), memberName: guestName, method: "drop_in", dropInId: drop._id, checkedInAt: when, createdAt: when });
        }
    }
    // The coming week: open bookings, one sold-out class with a waitlist, and two of Fouda's own.
    const soldOut = slots.find((s) => s.seriesKey === FULL_CLASS && s.slot.startAt > new Date(NOW.getTime() + 12 * 3600000));
    const upcomingUse = new Map(); // subscription -> places already held
    let foudaBooked = 0;
    for (const entry of slots.filter((s) => s.slot.startAt > NOW && s.offset <= 7)) {
        const { slot, c, offset } = entry;
        const r = dice(`next:${slot._id}`);
        const hold = (m, sub) => {
            upcomingUse.set(String(sub._id), (upcomingUse.get(String(sub._id)) || 0) + 1);
            booking(m, entry, "confirmed", sub, minutesAfter(NOW, -r.int(30, 2800)));
            slot.bookedCount += 1;
        };
        if (foudaBooked < 2 && offset >= 2 && ["boxing", "spin"].includes(c.key) && String(slot.locationId) === String(main._id)) {
            const sub = coverFor(me, slot, c);
            if (sub) { hold(me, sub); foudaBooked += 1; }
        }
        const free = members.filter((m) => m.kind === "active").map((m) => ({ m, sub: coverFor(m, slot, c), order: r.next() })).filter(({ sub }) => sub && (upcomingUse.get(String(sub._id)) || 0) < 3).sort((a, b) => a.order - b.order);
        if (entry === soldOut) {
            const everyone = members.filter((m) => m.kind === "active").map((m) => ({ m, sub: coverFor(m, slot, c) })).filter((x) => x.sub);
            if (everyone.length < c.cap + 3) throw new Error(`Only ${everyone.length} members can fill the sold-out class`);
            everyone.slice(0, c.cap).forEach(({ m, sub }) => hold(m, sub));
            everyone.slice(c.cap, c.cap + 3).forEach(({ m }, n) => add("WaitlistEntry", `${slot._id}:${m.i}`, minutesAfter(NOW, -200 + n * 30), { slotId: slot._id, sessionId: c._id, locationId: slot.locationId, startAt: slot.startAt, memberId: m.id, memberName: m.person.name, position: n + 1, status: "WAITING", joinedAt: minutesAfter(NOW, -200 + n * 30) }));
            continue;
        }
        free.slice(0, Math.min(c.cap - 3, r.int(2, offset <= 2 ? 9 : 5))).forEach(({ m, sub }) => hold(m, sub));
    }

    // ── Personal training ──
    const PT_PACKS = [[12, 2, 6000], [8, 1, 4400], [24, 3, 10800]];
    const coachOrder = [headCoach, staff.omar, staff.salma, staff.youssef, staff.mariam, staff.laila];
    const clients = members.filter((m) => m.kind === "active" && m.i > 10).slice(0, 22);
    const ptText = "Private session check-in (1 session)";
    clients.forEach((m, n) => {
        const { r, person } = m;
        const coach = coachOrder[n % coachOrder.length];
        const [sessions, months, price] = PT_PACKS[n % PT_PACKS.length];
        const startOffset = -r.int(8, months * 30 - 6);
        const start = at(startOffset, "13:00");
        const pack = { _id: idFor(`pt:${m.i}`, start), sessions, startDate: start, endDate: monthsLater(start, months), durationMonths: months, pricePaid: price, createdBy: m.rep._id, createdAt: start };
        person.pt_subscriptions.push(pack);
        let used = 0;
        for (let offset = startOffset + 1; offset <= -1 && used < sessions - 1; offset += r.int(2, 4)) {
            const when = at(offset, `${pad(r.int(9, 21))}:${pad(r.pick([0, 5, 30]))}`);
            log(m, `pt:${offset}`, when, { type: "pt-session", text: ptText, createdBy: coach._id, coachId: coach._id, sessionCount: 1, ptSubscriptionId: pack._id, sessionValue: Math.round((price / sessions) * 100) / 100, locationId: main._id });
            used += 1;
        }
        const free = person.subscriptions.filter((s) => coversNow(s, NOW)).reduce((sum, s) => sum + s.packageSnapshot.free_pt_sessions, 0);
        Object.assign(person, { current_couch: coach._id, couch_subscription_status: "active", PT_sessions: sessions + free, used_PT_sessions: used, PT_sessions_startDate: start, PT_sessions_expDate: pack.endDate });
        person.couch_notes.push({ _id: idFor(`cnote:${m.i}`, at(-3)), text: r.pick(["Squat depth is improving. Add a pause set next week.", "Shoulder feels better, back to overhead pressing.", "Missed one session, rebooked for Thursday.", "Ready to move up on the bench press.", "Focus on sleep and protein this week."]), createdBy: coach._id, createdAt: at(-3), updatedAt: at(-3) });
        m.coach = coach;
        m.pack = pack;
    });
    // Everyone else with PT inside the membership still has those sessions to use.
    members.filter((m) => m.kind === "active" && !m.coach).forEach((m) => {
        const free = m.person.subscriptions.filter((s) => coversNow(s, NOW) && s.packageSnapshot.free_pt_sessions);
        if (!free.length) return;
        const coach = coachOrder[m.i % coachOrder.length];
        Object.assign(m.person, { current_couch: coach._id, couch_subscription_status: m.i % 2 ? "interested" : "active", PT_sessions: free.reduce((sum, s) => sum + s.packageSnapshot.free_pt_sessions, 0), PT_sessions_startDate: free[0].startDate, PT_sessions_expDate: free[free.length - 1].endDate });
    });
    const foudaPack = fouda.pt_subscriptions[0];
    const foudaPt = [-8, -6, -3, -1];
    foudaPt.forEach((offset) => log(me, `pt:${offset}`, at(offset, "18:30"), { type: "pt-session", text: ptText, createdBy: headCoach._id, coachId: headCoach._id, sessionCount: 1, ptSubscriptionId: foudaPack._id, sessionValue: 500, locationId: main._id }));

    // PT times the coaches offer, with bookings.
    const booked = new Set();
    coachOrder.forEach((coach, n) => {
        const mine = clients.filter((m) => m.coach === coach);
        for (let offset = 1; offset <= 9; offset += 1) {
            if (weekdayOfKey(day(offset), ZONE) === 5) continue;
            ["10:00", "17:00", "18:00", "20:00"].forEach((time, t) => {
                const startAt = at(offset, time);
                const slot = add("PtSlot", `${n}:${offset}:${time}`, at(-3), { coachId: coach._id, locationId: main._id, startAt, endAt: minutesAfter(startAt, 60), max: 2, status: "open", bookedCount: 0, createdBy: coach._id });
                const book = (m) => {
                    if (!m || booked.has(`${m.i}:${offset}`)) return;
                    booked.add(`${m.i}:${offset}`);
                    add("PtBooking", `${slot._id}:${m.i}`, at(-2), { slotId: slot._id, coachId: coach._id, memberId: m.id, startAt, dayKey: day(offset), status: "booked", bookedBy: "member" });
                    slot.bookedCount += 1;
                };
                if (coach === headCoach && time === "18:00" && [2, 5].includes(offset)) book(me);
                else if ((offset + t) % 3 === 0) {
                    const m = mine[(offset + t) % mine.length];
                    if (m && m.pack.endDate > startAt && m.person.PT_sessions - m.person.used_PT_sessions > 3) book(m);
                }
            });
        }
    });

    // ── Open gym visits ──
    const visitTime = (r) => {
        const x = r.next();
        const hour = x < 0.24 ? r.int(7, 10) : x < 0.4 ? r.int(11, 16) : r.int(17, 21);
        return `${pad(hour)}:${pad(r.int(0, 59))}`;
    };
    members.filter((m) => m.kind !== "guest").forEach((m) => {
        const { r, person } = m;
        const pace = 0.22 + r.next() * 0.34;
        for (let offset = -100; offset <= 0; offset += 1) {
            if (m.usedDays.has(day(offset))) continue;
            if (m.kind === "frozen" && offset > -5) continue;
            const friday = weekdayOfKey(day(offset), ZONE) === 5;
            if (!r.chance(friday ? pace * 0.4 : pace)) continue;
            const when = at(offset, visitTime(r));
            if (when > NOW) continue;
            const sub = person.subscriptions.find((s) => s.packageSnapshot.includesOpenGym && s.startDate <= when && s.endDate > when);
            if (!sub) continue;
            if (sub.packageSnapshot.accessType === "sessions") {
                if (sub.sessionsUsed >= sub.packageSnapshot.sessionLimit - 1) continue;
                sub.sessionsUsed += 1;
            }
            log(m, `gym:${offset}`, when, { type: "check-in", text: "Member checked in", locationId: r.chance(0.8) ? person.createdLocationId : r.pick([main._id, second._id]), packageName: sub.packageSnapshot.name, subscriptionId: sub._id });
        }
    });
    for (let offset = -107; offset <= -1; offset += 1) {
        if (me.usedDays.has(day(offset)) || (offset > -17 && offset < -13)) continue;
        if (weekdayOfKey(day(offset), ZONE) === 5 || !me.r.chance(0.55)) continue;
        log(me, `gym:${offset}`, at(offset, `${pad(me.r.int(17, 20))}:${pad(me.r.int(0, 59))}`), { type: "check-in", text: "Member checked in", locationId: main._id });
    }
    members.forEach((m) => {
        m.person.userlog.sort((a, b) => a.createdAt - b.createdAt);
        add("Member", m.i, m.person.createdAt, m.person);
    });
    me.person.userlog.sort((a, b) => a.createdAt - b.createdAt);

    // ── Coaching: plans, logs, measurements, weekly check-ins ──
    const names = ["Barbell Bench Press", "Incline Dumbbell Press", "Dumbbell Lateral Raise", "Cable Triceps Pushdown", "Lat Pulldown", "Barbell Bent-Over Row", "Face Pull", "Barbell Curl", "Hammer Curl", "Barbell Back Squat", "Leg Press", "Dumbbell Romanian Deadlift", "Leg Extension", "Lying Leg Curl", "Goblet Squat", "Barbell Hip Thrust", "Push-Up", "Machine Chest Press", "Machine Shoulder Press"];
    const foodNames = { eggs: "Egg, whole, cooked, hard-boiled", ful: "Ful medames with olive oil", oats: "Oats, whole grain, rolled, old fashioned", chicken: "Fully Cooked Chicken Breasts", rice: "Rice, brown, long-grain, cooked", whiteRice: "Rice, white, long-grain, regular, unenriched, cooked without salt", banana: "Bananas, ripe and slightly ripe, raw", yogurt: "Greek Yogurt 2% Fat", potato: "Sweet potato, cooked, boiled, without skin", cucumber: "Cucumber, with peel, raw", tuna: "Tuna", apple: "Apples, fuji, with skin, raw" };
    const [exerciseRows, foodRows] = await Promise.all([
        ReferenceExercise.find({ "name.en": { $in: names }, archived: { $ne: true } }).select("name images").lean(),
        ReferenceFood.find({ "name.en": { $in: Object.values(foodNames) }, archived: { $ne: true } }).select("name").lean(),
    ]);
    const exercise = (name) => {
        const row = exerciseRows.find((e) => e.name.en === name);
        if (!row) throw new Error(`Exercise not in the library: ${name}`);
        return row;
    };
    const food = (key) => {
        const row = foodRows.find((f) => f.name.en === foodNames[key]);
        if (!row) throw new Error(`Food not in the library: ${foodNames[key]}`);
        return row;
    };
    const ex = (name, sets, reps, kg, rest = 90, notes = "") => ({
        exerciseKind: "reference", exerciseId: String(exercise(name)._id), restSec: rest, notes,
        sets: Array.from({ length: sets }, (_, n) => ({ type: n === 0 && sets > 3 ? "warmup" : "working", reps, repsMax: reps + 2, targetWeightKg: kg == null ? null : n === 0 && sets > 3 ? Math.round(kg * 0.6) : kg, targetRpe: n === 0 && sets > 3 ? null : 8 })),
    });
    const { buildDraft } = require("../services/coaching/workoutPlans");
    const { recomputeDayTypes } = require("../services/coaching/nutritionPlans");
    const workoutDays = (scale) => {
        const kg = (n) => Math.round((n * scale) / 2.5) * 2.5;
        return [
            { key: "push", name: "Day A – Push", weekdays: [0, 3], notes: "Two minutes of shoulder circles first.", exercises: [ex("Barbell Bench Press", 4, 8, kg(70), 120, "Elbows at 45°, pause on the chest."), ex("Incline Dumbbell Press", 3, 10, kg(24)), ex("Machine Shoulder Press", 3, 10, kg(40)), ex("Dumbbell Lateral Raise", 3, 12, kg(10), 60), ex("Cable Triceps Pushdown", 3, 12, kg(25), 60)] },
            { key: "pull", name: "Day B – Pull", weekdays: [1, 4], notes: "", exercises: [ex("Lat Pulldown", 4, 10, kg(60), 90, "Lead with the elbows."), ex("Barbell Bent-Over Row", 3, 8, kg(60), 120), ex("Face Pull", 3, 15, kg(20), 60), ex("Barbell Curl", 3, 10, kg(25), 60), ex("Hammer Curl", 2, 12, kg(12), 60)] },
            { key: "legs", name: "Day C – Legs", weekdays: [2, 6], notes: "Five minutes on the bike first.", exercises: [ex("Barbell Back Squat", 4, 8, kg(90), 150, "Full depth, brace before every rep."), ex("Leg Press", 3, 12, kg(160), 120), ex("Dumbbell Romanian Deadlift", 3, 10, kg(28), 90), ex("Leg Extension", 3, 12, kg(45), 60), ex("Lying Leg Curl", 3, 12, kg(35), 60)] },
        ];
    };
    const item = (key, grams, alternatives = []) => ({ foodKind: "reference", foodId: String(food(key)._id), quantity: grams, unitLabel: "g", alternatives: alternatives.map(([k, g]) => ({ foodKind: "reference", foodId: String(food(k)._id), quantity: g, unitLabel: "g" })) });
    const dayTypes = (x) => {
        const g = (n) => Math.round((n * x) / 5) * 5;
        const meals = (training) => [
            { name: "Breakfast", time: "08:30", notes: "", items: [item("eggs", g(150)), item("ful", g(200), [["oats", g(70)]]), item("cucumber", 100)] },
            { name: "Lunch", time: "14:00", notes: "Weigh the rice cooked.", items: [item("chicken", g(200), [["tuna", g(220)]]), item(training ? "whiteRice" : "rice", g(training ? 300 : 200), [["potato", g(350)]]), item("cucumber", 100)] },
            { name: training ? "Pre-workout" : "Snack", time: "17:00", notes: "", items: [item("banana", g(120), [["apple", 180]]), item("yogurt", 170)] },
            { name: "Dinner", time: "21:00", notes: "", items: [item("tuna", g(180), [["chicken", g(160)]]), item("potato", g(training ? 250 : 150)), item("yogurt", 170)] },
        ];
        return [{ key: "training", name: "Training", weekdays: [0, 1, 2, 3, 4, 6], targets: null, meals: meals(true) }, { key: "rest", name: "Rest", weekdays: [5], targets: null, meals: meals(false) }];
    };
    const coached = [{ m: me, coach: headCoach, pack: foudaPack, scale: 1, weight: 84, goal: "hypertrophy" }, ...clients.slice(0, 12).map((m, n) => ({ m, coach: m.coach, pack: m.pack, scale: m.person.gender === "female" ? 0.45 : 0.95, weight: m.person.gender === "female" ? 66 + (n % 5) * 2 : 82 + (n % 6) * 3, goal: n % 2 ? "fat_loss" : "hypertrophy" }))];
    for (const [n, { m, coach, pack, scale, weight, goal }] of coached.entries()) {
        const r = dice(`coaching:${m.i}`);
        const packStart = new Date(pack.startDate);
        const firstDay = Math.max(-27, Math.ceil((packStart - NOW) / DAY) + 1);
        // Published after the plan Fouda already has, so the app opens this one.
        const publishedAt = m === me ? at(-7, "16:00") : minutesAfter(at(firstDay, "09:00"), 0);
        const lifecycle = (title, notes) => ({
            memberId: m.id, coachId: coach._id, ptSubscriptionId: pack._id, title, notes, startDate: m === me ? at(-8, "00:00") : packStart, endDate: pack.endDate, status: "published", version: 1,
            publishedAt, publishedBy: coach._id, hasUnpublishedChanges: false, visibleToMember: true, createdBy: coach._id, updatedBy: coach._id,
        });
        const content = { goal, days: plain((await buildDraft({ days: workoutDays(scale) }, null)).days || await buildDraft({ days: workoutDays(scale) }, null)) };
        const plan = add("WorkoutPlan", m.i, publishedAt, { ...lifecycle("Push / Pull / Legs", "Add 2.5 kg when you hit the top of the rep range on every set."), draft: content, published: content });
        add("CoachingPlanVersion", `w:${m.i}`, publishedAt, { kind: "workout", planId: plan._id, version: 1, content, publishedAt });
        const withFood = n < 8;
        let nutrition = null;
        let nutritionContent = null;
        if (withFood) {
            const x = scale > 0.6 ? 1 : 0.7;
            nutritionContent = { goal, targets: x === 1 ? { kcal: 2400, proteinG: 180, carbsG: 250, fatG: 65, fiberG: 35, waterL: 3.5 } : { kcal: 1700, proteinG: 125, carbsG: 175, fatG: 50, fiberG: 28, waterL: 2.5 }, tolerancePct: 10, dayMode: "training_rest", dayTypes: plain(await recomputeDayTypes(dayTypes(x), null)) };
            nutrition = add("NutritionPlan", m.i, publishedAt, { ...lifecycle(goal === "fat_loss" ? "Fat loss, Egyptian kitchen" : "Lean gain, Egyptian kitchen", "Swap any item for its alternative. Drink water with every meal."), draft: nutritionContent, published: nutritionContent });
            add("CoachingPlanVersion", `n:${m.i}`, publishedAt, { kind: "nutrition", planId: nutrition._id, version: 1, content: nutritionContent, publishedAt });
        }
        const from = m === me ? -7 : firstDay;
        for (let offset = from; offset <= -1; offset += 1) {
            const weekday = weekdayOfKey(day(offset), ZONE);
            const planned = content.days.find((d) => d.weekdays.includes(weekday));
            // Client 5 stopped logging, so the coach's "needs attention" list has someone on it.
            if (n === 5 && offset > -7) break;
            if (planned && r.chance(m === me ? 0.85 : 0.72)) {
                const progress = 1 + ((offset - from) / 28) * 0.08;
                const when = at(offset, "19:40");
                add("WorkoutLog", `${m.i}:${offset}`, when, {
                    memberId: m.id, planId: plan._id, planVersion: 1, dayKey: planned.key, date: day(offset), completedAt: when,
                    entries: planned.exercises.flatMap((row, exerciseIdx) => row.sets.map((set, setIdx) => ({ exerciseIdx, setIdx, done: r.chance(0.94), actualReps: set.reps + r.int(0, 2), actualWeightKg: set.targetWeightKg == null ? null : Math.round((set.targetWeightKg * progress) / 2.5) * 2.5 }))),
                    coachFeedback: offset % 3 === 0 ? { text: r.pick(["Great session. Add 2.5 kg on the first exercise next time.", "Good work. Keep the rest times honest.", "Solid numbers. Slow down the lowering part.", "Nice progress this week, keep it up!"]), by: coach._id, coachName: coach === headCoach ? HEAD_COACH.name : coach.name, at: minutesAfter(when, 90) } : null,
                });
            }
            if (nutrition && r.chance(0.8)) {
                const type = nutritionContent.dayTypes.find((t) => t.weekdays.includes(weekday));
                add("NutritionLog", `${m.i}:${offset}`, at(offset, "22:10"), { memberId: m.id, planId: nutrition._id, planVersion: 1, dayTypeKey: type.key, date: day(offset), meals: type.meals.map((meal, mealIdx) => { const done = r.chance(0.85); return { mealIdx, done, itemsDone: done ? meal.items.map((_, k) => k) : [0] }; }) });
            }
        }
        // InBody results, oldest first.
        const points = m === me ? [-150, -120, -90, -60, -30, -3] : [-75, -45, -20, -4];
        points.forEach((offset, k) => {
            const share = k / (points.length - 1);
            const kg = Math.round((weight + (goal === "fat_loss" ? -6 * share : -2.5 * share) + (r.next() - 0.5) * 0.6) * 10) / 10;
            const fatPct = Math.round(((scale > 0.6 ? 25 : 33) - 5.5 * share + (r.next() - 0.5) * 0.5) * 10) / 10;
            const fat = Math.round(kg * fatPct) / 100;
            const lean = kg - fat;
            const muscle = Math.round(lean * 0.565 * 10) / 10;
            const height = scale > 0.6 ? 1.78 : 1.64;
            const when = at(offset, "17:30");
            add("BodyMeasurement", `${m.i}:${offset}`, when, {
                memberId: m.id, measuredAt: when, recordedBy: { kind: "staff", userId: coach._id }, weightKg: kg, skeletalMuscleMassKg: muscle, bodyFatMassKg: Math.round(fat * 10) / 10, bodyFatPct: fatPct,
                bmi: Math.round((kg / height ** 2) * 10) / 10, visceralFatLevel: Math.round(fatPct / 3), bmrKcal: Math.round(370 + 21.6 * lean), totalBodyWaterL: Math.round(lean * 0.732 * 10) / 10, proteinKg: Math.round(lean * 0.198 * 10) / 10,
                mineralKg: Math.round(lean * 0.068 * 10) / 10, inbodyScore: Math.round(68 + share * 12), segmentalLean: { leftArm: Math.round(lean * 0.052 * 10) / 10, rightArm: Math.round(lean * 0.053 * 10) / 10, trunk: Math.round(lean * 0.44 * 10) / 10, leftLeg: Math.round(lean * 0.152 * 10) / 10, rightLeg: Math.round(lean * 0.153 * 10) / 10 },
                circumferences: { waist: Math.round(kg * 1.06 - share * 3), hip: Math.round(kg * 1.2), chest: Math.round(kg * 1.22), arm: Math.round(kg * 0.42), thigh: Math.round(kg * 0.69) },
                coachComment: k === points.length - 1 ? "Muscle is up and body fat is down. The plan is working." : "",
            });
        });
        const weeks = m === me ? [-21, -14, -7, 0] : [-14, -7, 0];
        weeks.forEach((offset, k) => {
            const when = at(offset, "11:00");
            add("WeeklyCheckIn", `${m.i}:${offset}`, when, {
                memberId: m.id, weekKey: weekKeyOf(when), weightKg: Math.round((weight - 2 - k * 0.3) * 10) / 10, energy: r.int(3, 5), sleep: r.int(2, 5), stress: r.int(1, 4),
                comment: r.pick(["Good week, felt strong on legs.", "Busy at work, slept less than I wanted.", "Hit all my meals except Friday.", "A bit sore but motivated.", "Bench felt easy, ready for more."]),
                coachFeedback: offset ? { text: r.pick(["Well done. Aim for one more hour of sleep this week.", "Love it. We add weight on Sunday.", "Good job staying on track during a busy week."]), by: coach._id, coachName: coach === headCoach ? HEAD_COACH.name : coach.name, at: minutesAfter(when, 240) } : null,
            });
        });
    }
    // Workouts Fouda logged alone before PT: they drive personal records and the progress chart.
    const selfDays = [["Push", ["Barbell Bench Press", 55], ["Incline Dumbbell Press", 18], ["Cable Triceps Pushdown", 20]], ["Pull", ["Lat Pulldown", 45], ["Barbell Bent-Over Row", 45], ["Barbell Curl", 20]], ["Legs", ["Barbell Back Squat", 65], ["Leg Press", 120], ["Lying Leg Curl", 25]]];
    const lifts = await ReferenceExercise.find({ _id: { $in: exerciseRows.map((e) => e._id) } }).select("name primaryMuscle trackingType").lean();
    for (let n = 0; n < 24; n += 1) {
        const offset = -80 + n * 3;
        if (offset > -9) break;
        const [title, ...list] = selfDays[n % 3];
        const when = at(offset, "19:50");
        add("SelfWorkoutLog", `fouda:${n}`, when, {
            memberId: fouda._id, clientId: `demo-gym-${n}`, date: day(offset), title, notes: "",
            exercises: list.map(([name, kg]) => {
                const row = lifts.find((l) => l.name.en === name);
                const load = Math.round((kg * (1 + n * 0.012)) / 2.5) * 2.5;
                return { exerciseId: row._id, nameSnapshot: { en: row.name.en, ar: row.name.ar || null }, primaryMuscle: row.primaryMuscle, trackingType: row.trackingType, sets: [12, 10, 8].map((reps, k) => ({ reps, weightKg: load + k * 2.5 })) };
            }),
        });
    }

    // ── Sales ──
    const guests = members.filter((m) => m.kind === "guest");
    const stages = ["new", "contacted", "visit_booked", "negotiating", "contacted", "new", "visit_booked", "lost"];
    const act = (kind, extra, by, when, key) => ({ _id: idFor(`act:${key}`, when), kind, by, at: when, ...extra });
    guests.forEach((m, n) => {
        const stage = stages[n % stages.length];
        const opened2 = minutesAfter(m.person.createdAt, 30);
        const later = new Date(Math.min(NOW - 3600000, opened2.getTime() + DAY));
        const open = stage !== "lost";
        add("Lead", `guest:${m.i}`, opened2, {
            member: m.id, type: m.person.source === "referral" ? "referral" : "new_guest", stage, owner: m.rep._id, nextStepOn: open ? day((n % 5) - 1) : null, lostReason: open ? null : m.r.pick(["price", "another_gym", "schedule"]), closedAt: open ? null : later, createdBy: m.rep._id,
            activities: stage === "new" ? [] : [act("call", { outcome: open ? "interested" : "not_interested", note: open ? "Wants to try a class first." : "Joined a gym closer to home." }, m.rep._id, later, `g1:${m.i}`), act("stage", { stage }, m.rep._id, minutesAfter(later, 2), `g2:${m.i}`)],
        });
    });
    members.filter((m) => m.kind === "active").slice(0, 8).forEach((m, n) => {
        const when = at(-1, `${11 + n}:10`);
        if (m.person.subscriptions.some((s) => s.createdAt >= when)) return;
        add("Lead", `renew:${m.i}`, when, { member: m.id, type: "renewal", stage: ["new", "contacted", "negotiating"][n % 3], owner: m.rep._id, nextStepOn: day(n % 4), createdBy: gm._id, activities: n % 3 ? [act("call", { outcome: n % 2 ? "call_back" : "interested", note: "Reminded about the renewal discount." }, m.rep._id, minutesAfter(when, 40), `r:${m.i}`)] : [] });
    });
    members.filter((m) => m.kind === "expired").slice(0, 7).forEach((m, n) => {
        const when = at(-6 + (n % 4), "12:30");
        const lost = n === 6;
        add("Lead", `back:${m.i}`, when, { member: m.id, type: "win_back", stage: lost ? "lost" : ["new", "contacted"][n % 2], owner: m.rep._id, nextStepOn: lost ? null : day((n % 4) + 1), lostReason: lost ? "moved_away" : null, closedAt: lost ? minutesAfter(when, 60) : null, createdBy: m.rep._id, activities: [act("call", { outcome: lost ? "not_interested" : "no_answer", note: "" }, m.rep._id, minutesAfter(when, 50), `b:${m.i}`)] });
    });
    // Closed deals: people whose first package is recent.
    members.filter((m) => m.kind === "active" && m.person.subscriptions.length === 1 && NOW - m.person.createdAt < 60 * DAY && NOW - m.person.createdAt > 2 * DAY).slice(0, 12).forEach((m) => {
        const won = m.person.subscriptions[0].createdAt;
        const start = new Date(won.getTime() - 2 * DAY);
        add("Lead", `won:${m.i}`, start, { member: m.id, type: "new_guest", stage: "won", owner: m.rep._id, closedAt: won, createdBy: m.rep._id, activities: [act("visit", { outcome: "interested", note: "Toured the gym." }, m.rep._id, minutesAfter(start, 600), `w1:${m.i}`), act("stage", { stage: "won" }, null, won, `w2:${m.i}`)] });
    });
    const taskFor = (key, title, user, role, list, done) => add("Task", key, at(-2, "10:00"), {
        createdBy: gm._id, assignedTo: user._id, targetRole: role, transferType: "bulk", title, status: done ? "in_progress" : "pending", totalCount: list.length, completedCount: done,
        members: list.map((m, n) => ({ _id: idFor(`task:${key}:${m.i}`), member: m.id, name: m.person.name, systemId: m.person.systemId, memberId: m.person.memberId || null, phone: m.person.phones, status: n < done ? "completed" : "pending", completedAt: n < done ? at(-1, "15:00") : null, completedBy: n < done ? user._id : null, notes: n < done ? "Called, will visit this week." : "" })),
    });
    taskFor("expiring", "Call members ending this week", salesRep, "Sales", members.slice(0, 8), 3);
    taskFor("winback", "Win back expired members", staff.nada, "Sales", members.filter((m) => m.kind === "expired").slice(0, 9), 4);
    taskFor("guests", "Follow up last month's visitors", staff.tarek, "Sales Manager", guests.slice(0, 6), 0);
    taskFor("pt", "Introduce PT to new members", staff.omar, "Coach", members.filter((m) => m.kind === "active" && !m.coach).slice(12, 18), 2);

    // Requests and orders from the app
    const freezable = members.filter((m) => m.kind === "active" && !m.coach && m.person.subscriptions.at(-1).packageSnapshot.freezeLimitDays >= 14);
    const request = (key, m, when, doc) => add("MemberRequest", key, when, { memberId: m.id, memberName: m.person.name, status: "pending", ...doc });
    freezable.slice(0, 2).forEach((m, n) => request(`freeze:${n}`, m, at(-1, `1${n + 2}:20`), { type: "freeze", freeze: { startDate: at(4 + n, "00:00"), days: 7 }, note: n ? "Final exams week." : "Travelling with family." }));
    if (freezable[2]) request("freeze:done", freezable[2], at(-20), { type: "freeze", status: "approved", freeze: { startDate: at(-18, "00:00"), days: 5 }, reviewedBy: gm._id, reviewedAt: at(-19) });
    const noPt = members.filter((m) => m.kind === "active" && !m.person.current_couch);
    noPt.slice(0, 3).forEach((m, n) => request(`pt:${n}`, m, at(-n, "13:15"), { type: "pt_interest" }));
    clients.slice(14, 16).forEach((m, n) => request(`session:${n}`, m, at(-1, `1${n + 5}:40`), { type: "pt_session", pt: { preferredTime: n ? "Thursday evening" : "Tuesday after 6 pm" } }));
    const order = (key, m, packageKey, when, status, fulfilled = null) => add("MemberOrder", key, when, {
        orderNo: `AO-D${String(key).toUpperCase().padStart(4, "2")}`, memberId: m.id, memberName: m.person.name, viewer: m.kind === "guest" ? "guest" : "member", kind: "package",
        item: { refType: "package", refId: pkg[packageKey].doc._id, name: pkg[packageKey].doc.name, duration: pkg[packageKey].doc.duration }, amount: pkg[packageKey].doc.price, currency: "EGP", paymentMode: "at_gym", status,
        expiresAt: new Date(when.getTime() + 2 * DAY), ...(fulfilled ? { fulfilledSubscriptionId: fulfilled._id, fulfilledAt: fulfilled.createdAt, fulfilledBy: reception._id } : {}),
        history: [{ status: "pending_payment", at: when, by: "member" }, ...(status === "pending_payment" ? [] : [{ status, at: fulfilled ? fulfilled.createdAt : new Date(when.getTime() + 2 * DAY), by: fulfilled ? "staff" : "system", userId: fulfilled ? reception._id : null, note: fulfilled ? "Paid at reception" : "Not paid in time" }])],
    });
    order("a1", members[0], "quarter", at(0, "15:20"), "pending_payment");
    order("a2", members[3], "ultimate3", at(0, "19:05"), "pending_payment");
    order("a3", members[5], "studio8", at(-9, "12:00"), "expired");
    members.filter((m) => m.kind === "active" && m.i > 20).slice(0, 5).forEach((m, n) => {
        const sub = m.person.subscriptions.at(-1);
        const key = Object.keys(pkg).find((k) => String(pkg[k].doc._id) === String(sub.package));
        order(`b${n}`, m, key, minutesAfter(sub.createdAt, -300), "fulfilled", sub);
    });
    for (let n = 0; n < 36; n += 1) {
        const r = dice(`dropin:${n}`);
        const when = at(-r.int(1, 60), visitTime(r));
        add("DropIn", `gym:${n}`, when, { kind: "open_gym", locationId: r.pick([main._id, main._id, second._id]), guestName: `${r.pick([...MALE, ...FEMALE])} ${r.pick(FAMILY)}`, amount: 150, listPrice: 150, paymentMethod: r.pick(["cash", "cash", "card", "wallet"]), createdBy: reception._id, soldBy: r.pick([salesRep, staff.nada])._id });
    }

    // ── Shop ──
    const vendors = {
        bar: gymBar,
        nutri: add("Vendor", "nutri", opened, { locationId: main._id, name: "NutriPro Egypt", type: "external", contactName: "Sameh Adly", phone: "01900000801", commissionPercent: 20, active: true, createdBy: owner._id, notes: "Restocks on the first Sunday of the month." }),
        active: add("Vendor", "active", opened, { locationId: main._id, name: "ActiveWear Cairo", type: "external", contactName: "Lamia Fouad", phone: "01900000802", commissionPercent: 25, active: true, createdBy: owner._id }),
    };
    const products = {};
    PRODUCTS.forEach(([key, name, category, vendor, price, stock, low], n) => {
        const categoryId = categoriesNow.find((c) => c.name === category)?._id;
        if (!categoryId) throw new Error(`Shop category missing: ${category}`);
        products[key] = { left: stock, stock, vendor, doc: add("Product", key, at(-90), { locationId: main._id, name, categoryId, vendorId: vendors[vendor]._id, price, sku: `DEMO-${100 + n}`, trackStock: stock != null, stockQty: 0, lowStockThreshold: low ?? Math.ceil((stock || 0) * 0.2), active: true, createdBy: owner._id }) };
        if (stock != null) add("StockMovement", `open:${key}`, at(-60, "09:00"), { locationId: main._id, productId: products[key].doc._id, type: "restock", qty: stock, balanceAfter: stock, reason: "Opening stock", createdBy: staff.rana._id });
    });
    const saleTimes = Array.from({ length: 150 }, (_, n) => { const r = dice(`saletime:${n}`); return at(-r.int(0, 44), `${pad(r.int(9, 20))}:${pad(r.int(0, 59))}`); }).sort((a, b) => a - b);
    let receipt = 0;
    saleTimes.forEach((when, n) => {
        const r = dice(`sale:${n}`);
        const picks = [...new Set(Array.from({ length: r.int(1, 3) }, () => r.pick(["water", "water", "chocshake", "vanshake", "latte", "espresso", "proteinbar", "isotonic", "tunasandwich", "greentea", "towel", "shaker", "whey", "creatine", "tshirt", "gloves", "straps", "preworkout", "bcaa"])))];
        const lines = picks.map((key) => ({ key, qty: ["water", "proteinbar"].includes(key) ? r.int(1, 2) : 1 })).filter(({ key, qty }) => products[key].left == null || products[key].left >= qty);
        if (!lines.length) return;
        const totals = computeSaleTotals(lines.map(({ key, qty }) => ({ unitPrice: products[key].doc.price, qty, commissionPercent: vendors[products[key].vendor].commissionPercent })), 0);
        const buyer = r.chance(0.6) ? r.pick(members.filter((m) => m.kind === "active")) : null;
        receipt += 1;
        const sale = add("Sale", n, when, {
            locationId: main._id, receiptNumber: receipt, subtotal: totals.subtotal, discount: 0, total: totals.total, gymShare: totals.gymShare, vendorShare: totals.vendorShare, paymentMethod: r.pick(["cash", "cash", "card", "wallet"]),
            memberId: buyer?.id || null, memberName: buyer?.person.name || "", cashier: staff.rana._id,
            items: lines.map(({ key, qty }, k) => ({ _id: idFor(`saleitem:${n}:${key}`, when), productId: products[key].doc._id, name: products[key].doc.name, categoryId: products[key].doc.categoryId, vendorId: vendors[products[key].vendor]._id, vendorName: vendors[products[key].vendor].name, unitPrice: products[key].doc.price, qty, trackedStock: products[key].stock != null, commissionPercent: vendors[products[key].vendor].commissionPercent, ...totals.lines[k] })),
        });
        lines.forEach(({ key, qty }) => {
            if (products[key].left == null) return;
            products[key].left -= qty;
            add("StockMovement", `${n}:${key}`, when, { locationId: main._id, productId: products[key].doc._id, type: "sale", qty: -qty, balanceAfter: products[key].left, reason: `Receipt #${receipt}`, saleId: sale._id, createdBy: staff.rana._id });
        });
    });
    Object.values(products).forEach((p) => { if (p.left != null) p.doc.stockQty = p.left; });

    // ── Upkeep, team, payroll ──
    MACHINES.forEach(([key, title, description, intervalValue, intervalUnit, ago], n) => {
        const entry = add("MaintenanceItem", key, opened, { locationId: n % 3 === 2 ? second._id : main._id, title, description, intervalValue, intervalUnit, active: true, createdBy: owner._id });
        [ago + 30, ago].forEach((d, k) => add("MaintenanceLog", `${key}:${k}`, at(-d, "09:30"), { itemId: entry._id, locationId: entry.locationId, completedBy: reception._id, completedAt: at(-d, "09:30"), notes: k ? "All good." : "Small parts replaced." }));
    });
    const commission = add("CommissionPlan", "sales", at(-90), { name: "Sales commission", basis: "net_sales", tiers: [{ minAchievementPct: 0, ratePct: 0 }, { minAchievementPct: 50, ratePct: 1 }, { minAchievementPct: 80, ratePct: 2 }, { minAchievementPct: 100, ratePct: 3.5 }] });
    const policy = add("AttendancePolicy", "standard", at(-90), { name: "Standard", latePenalty: "tiered", lateTiers: [{ fromMinutes: 10, amount: 50 }, { fromMinutes: 30, amount: 150 }], freeLateIncidents: 2, absencePenalty: "day_rate" });
    const team = [
        [headCoach, 15000, null, 40], ...COACHES.map((c, n) => [staff[c.key], 8000 + n * 500, null, 45]), [salesRep, 9000, commission, null], [reception, 7000, null, null],
        ...OTHER_STAFF.map((p) => [staff[p.key], p.salary, p.role.startsWith("Sales") ? commission : null, null]),
    ];
    const NOVEMBER = "2026-11-01";
    team.forEach(([user, baseSalary, plan, cut], n) => {
        const key = String(n);
        const start = user.role === "Receptionist" ? "09:00" : user.role.includes("Coach") ? "13:00" : "11:00";
        const end = user.role === "Receptionist" ? "17:00" : user.role.includes("Coach") ? "21:00" : "19:00";
        const shiftDays = [0, 1, 2, 3, 4, 6];
        add("CompensationProfile", key, at(-60), { userId: user._id, baseSalary, commissionPlanId: plan?._id || null, ptGymCutPercent: cut, attendancePolicyId: policy._id, effectiveFrom: NOVEMBER });
        add("StaffShift", key, at(-60), { userId: user._id, graceMinutes: 10, startsOn: NOVEMBER, days: shiftDays.map((weekday) => ({ weekday, start, end })) });
        for (let offset = -50; offset <= 0; offset += 1) {
            if (!shiftDays.includes(weekdayOfKey(day(offset), ZONE))) continue;
            if (user === salesRep && [day(-4), day(-2)].includes(day(offset))) continue; // already clocked in for real
            const r = dice(`shift:${key}:${offset}`);
            const roll = r.next();
            const status = roll < 0.87 ? "present" : roll < 0.95 ? "late" : roll < 0.98 ? "leave" : "absent";
            const here = ["present", "late"].includes(status);
            const lateMinutes = status === "late" ? r.int(11, 40) : 0;
            const clockIn = here ? minutesAfter(at(offset, start), status === "late" ? lateMinutes : -r.int(0, 12)) : null;
            const out = here ? minutesAfter(at(offset, end), r.int(0, 20)) : null;
            add("StaffAttendance", `${key}:${offset}`, clockIn || at(offset, start), { userId: user._id, date: day(offset), clockIn, clockOut: out && out < NOW ? out : null, status, lateMinutes, source: here ? "self" : "manager", locationId: main._id, note: status === "leave" ? "Approved leave" : "" });
        }
    });
    [["bonus", staff.nada, 750, "Highest number of new members"], ["bonus", staff.omar, 500, "Extra CrossFit class covered"], ["deduction", staff.hany, 200, "Lost locker keys"]].forEach(([kind, user, amount, reason], n) =>
        add("PayrollAdjustment", n, at(-24), { userId: user._id, period: "2026-11", kind, amount, reason, status: "pending", createdBy: gm._id }));

    add("BonusRule", "pt", at(-60), { name: "Busy coach bonus", appliesTo: { roles: ["Coach", "Head Coach"], userIds: [] }, metric: "pt_sessions_delivered", operator: ">=", threshold: 20, reward: { type: "amount", value: 1000 }, active: true });
    add("BonusRule", "sales", at(-60), { name: "Target reached bonus", appliesTo: { roles: ["Sales", "Sales Manager"], userIds: [] }, metric: "sales_achievement_pct", operator: ">=", threshold: 100, reward: { type: "percent_of_base", value: 10 }, active: true });

    // ── Vendor payouts: November paid, first half of December waiting ──
    ["nutri", "active"].forEach((key) => [["2026-11-01", "2026-11-30", true], ["2026-12-01", "2026-12-15", false]].forEach(([periodFrom, periodTo, paid]) => {
        const lines = rows.get("Sale").filter((s) => { const d = localDateKey(s.createdAt, ZONE); return d >= periodFrom && d <= periodTo; }).flatMap((s) => s.items).filter((i) => String(i.vendorId) === String(vendors[key]._id));
        const sum = (field) => Math.round(lines.reduce((total, line) => total + line[field], 0) * 100) / 100;
        const when = zonedLocalDateTimeUtc(addLocalDays(periodTo, 2), "12:00", ZONE);
        if (sum("vendorShare") > 0) add("VendorPayout", `${key}:${periodFrom}`, when, { locationId: main._id, vendorId: vendors[key]._id, periodFrom, periodTo, grossSales: sum("lineTotal"), gymShare: sum("gymShare"), amount: sum("vendorShare"), status: paid ? "settled" : "pending", settledAt: paid ? minutesAfter(when, 120) : null, settledBy: paid ? owner._id : null, note: paid ? "Bank transfer" : "", createdBy: owner._id });
    }));

    // ── Plan templates, goals and approvals waiting for a manager ──
    const templateDays = async (scale) => { const built = await buildDraft({ days: workoutDays(scale) }, null); return plain(built.days || built); };
    add("WorkoutTemplate", "ppl", at(-50), { name: "Push / Pull / Legs – Intermediate", goal: "hypertrophy", notes: "For members with at least 6 months of training.", days: await templateDays(1), createdBy: headCoach._id });
    add("WorkoutTemplate", "start", at(-50), { name: "First 8 Weeks – Beginner", goal: "general", notes: "Light loads. Teach the movement first, then add weight.", days: await templateDays(0.5), createdBy: headCoach._id });
    for (const [key, name, description, goal, x] of [["cut", "Fat loss – 1,700 kcal", "Egyptian kitchen, high protein, easy swaps.", "fat_loss", 0.7], ["gain", "Lean gain – 2,400 kcal", "More rice and sweet potato on training days.", "hypertrophy", 1]]) {
        add("NutritionTemplate", key, at(-50), { name, description, createdBy: headCoach._id, content: { goal, targets: x === 1 ? { kcal: 2400, proteinG: 180, carbsG: 250, fatG: 65, fiberG: 35, waterL: 3.5 } : { kcal: 1700, proteinG: 125, carbsG: 175, fatG: 50, fiberG: 28, waterL: 2.5 }, tolerancePct: 10, dayMode: "training_rest", dayTypes: plain(await recomputeDayTypes(dayTypes(x), null)) } });
    }
    const { TEMPLATES } = require("../services/bi/metrics");
    [["renewalRate", 0.55, 0.65, "Renewals pay for the gym. Call every member ten days before the end date."], ["conversionRate", 0.45, 0.6, "Turn more visitors into members with a call the next day."], ["churnRate", 0.12, 0.07, "Keep members longer by spotting quiet ones early."]].forEach(([metric, baseline, goal, why]) => {
        const t = TEMPLATES.find((row) => row.metric === metric && !row.linked);
        if (!t) throw new Error(`No goal template for ${metric}`);
        add("Objective", metric, at(-20), { templateKey: t.key, metricKey: metric, name: t.name, direction: t.direction, kind: t.kind, baseline, baselineWindowDays: t.window, target: goal, band: "custom", why, startDate: "2026-12-01", deadline: "2027-02-28", ownerRole: "Owner", cadence: "weekly", locationKey: "all", status: "on_track" });
    });
    guests.slice(8, 10).forEach((m, n) => {
        const p = pkg[n ? "half" : "quarter"].doc;
        add("PackageExceptionRequest", n, at(0, `1${n + 4}:10`), { member: m.id, basePackage: p._id, proposedBy: m.rep._id, name: p.name, activityType: p.activityType, duration: p.duration, accessType: p.accessType, sessionLimit: p.sessionLimit, price: p.price, freezeLimitDays: p.freezeLimitDays, invitationLimit: p.invitationLimit, renewalDiscountPercent: p.renewalDiscountPercent, description: p.description, discountPercent: n ? 20 : 15, pricePaid: Math.round(p.price * (n ? 0.8 : 0.85)), startDate: at(1), paymentPlan: { mode: "full", listPrice: p.price, method: "cash" }, reason: n ? "Signing up with two colleagues." : "Moving from another gym, asked for a welcome discount.", locationId: main._id });
    });
    guests.filter((m) => m.rep === salesRep).slice(0, 2).forEach((m, n) => add("SalesRepRequest", n, at(0, `1${n + 1}:30`), { member: m.id, requestedBy: staff.nada._id, status: "pending" }));
    clients.filter((m) => m.coach === staff.laila).slice(0, 1).forEach((m) => add("CoachRepRequest", "a", at(-1, "18:00"), { member: m.id, requestedBy: staff.omar._id, status: "pending" }));
    add("TaskAssignmentRequest", "a", at(0, "12:40"), { requestedBy: staff.tarek._id, assignedTo: staff.nada._id, targetRole: "Sales", kind: "sales", transferType: "bulk", title: "Call members who stopped coming", reason: "They have not checked in for two weeks.", members: members.filter((m) => m.kind === "expired").slice(9, 14).map((m) => ({ member: m.id, name: m.person.name, systemId: m.person.systemId, memberId: m.person.memberId, phone: m.person.phones })) });

    // ── Gallery and app messages ──
    Object.entries(GALLERY).forEach(([where, photos]) => photos.forEach((photo, n) => add("GalleryPhoto", `${where}:${n}`, minutesAfter(at(-30), n), { locationId: branch[where], key: picture("gal", `gallery-${photo}`, unsplash(photo, 1600, 1100)), hidden: false, createdBy: owner._id })));
    const crossfitImage = picture("class", "class-crossfit", unsplash(CROSSFIT_PHOTO, 1280, 860));
    const messages = [
        [-25, "New: Boxing Fundamentals", "Learn the basics with Coach Youssef, Saturday, Monday and Wednesday.", "جديد: أساسيات الملاكمة", "اتعلم الأساسيات مع كوتش يوسف، السبت والاتنين والأربع.", "schedule"],
        [-12, "Bring a friend week", "Your invitations are waiting. Bring a friend for a free visit this week.", "أسبوع هات صاحبك", "دعواتك مستنياك. هات صاحبك زيارة مجانية الأسبوع ده.", "packages"],
        [-2, "Year-end offer", "Renew before 31 December and keep this year's price.", "عرض آخر السنة", "جدّد قبل ٣١ ديسمبر وثبّت سعر السنة دي.", "shop"],
    ];
    const news = (key, when, kind, section, en, ar, read, link = {}) => add("MemberNews", key, when, { member: fouda._id, kind, section, link, en: { title: en[0], body: en[1] }, ar: { title: ar[0], body: ar[1] }, readAt: read ? minutesAfter(when, 45) : null });
    messages.forEach(([offset, title, body, titleAr, bodyAr, opens], n) => {
        const when = at(offset, "13:00");
        // Nothing was really delivered, so the numbers stay honest: only the saved message exists.
        add("AppNotification", n, when, { en: { title, body }, ar: { title: titleAr, body: bodyAr }, audience: "members", opens, status: "no_devices", finishedAt: when, stats: { members: members.length - guests.length, devices: 0, delivered: 0, failed: 0 }, sentBy: gm._id, sentByName: gm.name });
        news(`custom:${n}`, when, "custom", opens, [title, body], [titleAr, bodyAr], n < 2);
    });
    news("mix", at(-13, "19:12"), "package_active", "packages", ["Package active", "Class Mix 20 is active. Enjoy your classes!"], ["الباقة اتفعّلت", "باقة Class Mix 20 اتفعّلت. استمتع بحصصك!"], true);
    news("plan", at(-7, "16:00"), "coaching_plan_published", "coaching", ["New workout plan", "Your coach shared \"Push / Pull / Legs\" with you."], ["خطة تمرين جديدة", "الكوتش بعتلك \"Push / Pull / Legs\"."], true);
    news("food", at(-7, "16:05"), "coaching_plan_published", "coaching", ["New nutrition plan", "Your coach shared \"Lean gain, Egyptian kitchen\" with you."], ["خطة تغذية جديدة", "الكوتش بعتلك \"Lean gain, Egyptian kitchen\"."], false);

    // Changes to records that already exist. Each keeps its old value in the backup for --undo.
    const T = "settings.memberApp";
    const changes = {
        fouda: { subs: me.person.subscriptions, logs: me.person.userlog, usedPt: foudaPt.length },
        crossfit: { imageKey: crossfitImage, appIcon: "strength", description: "Constantly varied functional movements at high intensity. Every workout can be scaled to your level." },
        main: { "occupancy.enabled": true, "occupancy.busyAt": 14, "occupancy.packedAt": 26, "occupancy.showHeadcount": true, "occupancy.visitMinutes": 90, "occupancy.peakHours": [0, 1, 2, 3, 4].map((d) => ({ day: d, start: "18:00", end: "21:00" })) },
        users: [
            [headCoach._id, { name: HEAD_COACH.name, photo: picture("staff", "staff-karim", unsplash(HEAD_COACH.photo, 600, 600, "faces")), monthlyTarget: 40 }],
            [reception._id, { name: "Mai Lotfy", photo: picture("staff", "staff-mai", "https://randomuser.me/api/portraits/women/68.jpg") }],
            [salesRep._id, { name: "Hazem Refaat", photo: picture("staff", "staff-hazem", "https://randomuser.me/api/portraits/men/46.jpg"), monthlyTarget: 90000 }],
        ],
        tenant: { [`${T}.gallery.enabled`]: true, [`${T}.gallery.locationIds`]: [main._id, second._id], "settings.defaultOpenGymDropInPrice": 150, "settings.contractTerms": CONTRACT_TERMS },
        counters: { systemId, memberId, subscriptionId, locationId: 2, retailReceipt: receipt },
    };
    return { rows, changes, fouda, main, crossfit };
}

// ── Actions ──────────────────────────────────────────────────────────────────

const INSERT_ORDER = ["Location", "User", "SessionCategory", "Session", "Package", "Member"];
const backupFile = () => path.join(BACKUP_DIR, `${target}-before.json`);
const { EJSON } = mongoose.mongo.BSON;

/** Everything the gym had before the first write, minus password hashes and tokens. */
async function backup(tenant) {
    if (fs.existsSync(backupFile())) return console.log("Backup already there:", backupFile());
    const names = ["Member", "User", "Location", "Session", "Counter", "TenantMetricSnapshot", "Insight"];
    const data = { tenant, takenAt: new Date() };
    await Promise.all(names.map(async (name) => { data[name] = await M[name].find({}).select(name === "User" ? "-password" : "").batchSize(5000).lean(); }));
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    delete data.tenant.settings?.whatsapp;
    delete data.tenant.settings?.memberApp?.payments;
    fs.writeFileSync(backupFile(), EJSON.stringify(data));
    console.log("Backup saved:", backupFile());
}

/** Runs `work` over `items`, `size` at a time: each trip to the database is slow, so wait for several at once. */
async function inParallel(items, size, work) {
    let next = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (next < items.length) await work(items[next++]); }));
}

async function insertMissing(rows) {
    const names = [...INSERT_ORDER.filter((n) => rows.has(n)), ...[...rows.keys()].filter((n) => !INSERT_ORDER.includes(n))];
    const counts = {};
    const insert = async (name) => {
        const docs = rows.get(name);
        const known = new Set((await M[name].find({ _id: { $in: docs.map((d) => d._id) } }).select("_id").batchSize(10000).lean()).map((d) => String(d._id)));
        const missing = docs.filter((d) => !known.has(String(d._id)));
        counts[name] = `${missing.length}/${docs.length}`;
        for (let i = 0; i < missing.length; i += 500) await M[name].insertMany(missing.slice(i, i + 500), { timestamps: false });
    };
    for (const name of INSERT_ORDER) if (rows.has(name)) await insert(name);
    await inParallel(names.filter((n) => !INSERT_ORDER.includes(n)), 6, insert);
    return counts;
}

/** Native driver writes, always with the tenant in the filter: Mongoose would restamp the dates of past check-ins. */
async function applyChanges({ changes, fouda, main, crossfit }) {
    const tenantId = new mongoose.Types.ObjectId(TENANT_ID);
    const { subs, logs, usedPt } = changes.fouda;
    const member = await M.Member.findById(fouda._id).select("subscriptions._id userlog._id").lean();
    const has = (list, id) => list.some((x) => String(x._id) === String(id));
    if (!has(member.subscriptions, subs[0]._id)) {
        // Cast through the model so the stored shape matches a normal sale.
        const cast = new M.Member({ name: "x", phones: "0", createdBy: fouda.createdBy, subscriptions: subs, userlog: logs }).toObject();
        const done = await M.Member.collection.updateOne(
            { _id: fouda._id, tenantId, "subscriptions._id": { $ne: subs[0]._id } },
            {
                $push: {
                    subscriptions: { $each: cast.subscriptions, $sort: { startDate: 1 } },
                    userlog: { $each: cast.userlog, $sort: { createdAt: 1 } },
                },
                $inc: { used_PT_sessions: usedPt },
            }
        );
        console.log("Fouda updated:", done.modifiedCount);
    }
    const set = (model, _id, $set) => model.collection.updateOne({ _id, tenantId }, { $set });
    const setTenant = () => Tenant.collection.updateOne({ _id: tenantId, slug: SLUG }, { $set: changes.tenant });
    await Promise.all([
        set(M.Session, crossfit._id, changes.crossfit),
        set(M.Location, main._id, changes.main),
        ...changes.users.map(([id, fields]) => set(M.User, id, fields)),
        setTenant(),
        ...Object.entries(changes.counters).map(([name, seq]) => M.Counter.collection.updateOne({ tenantId, name }, { $max: { seq }, $setOnInsert: { createdAt: new Date() } }, { upsert: true })),
    ]);
}

async function uploadPictures() {
    const { prepareUpload } = require("../utils/prepareUpload");
    storageService.assertConfigured();
    let sent = 0;
    const failed = [];
    await inParallel([...PICTURES], 10, async ([key, url]) => {
        try {
            if (await storageService.exists(TENANT_ID, key)) return;
            const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const file = { buffer: Buffer.from(await response.arrayBuffer()), filename: key, originalname: key, mimetype: "image/jpeg", preparedProfile: "photo" };
            await prepareUpload(file, "photo");
            await storageService.saveFile(TENANT_ID, key, file.buffer);
            sent += 1;
        } catch (error) {
            failed.push(`${key} ${url} ${error.message}`);
        }
    });
    console.log(`Pictures: ${PICTURES.size} needed, ${sent} uploaded, ${failed.length} failed`);
    if (failed.length) { console.error(failed.join("\n")); process.exitCode = 1; }
}

async function rebuildAnalytics(tenant) {
    const { snapshotTenant } = require("../services/bi/snapshotJob");
    const { generateRun } = require("../services/payroll/payrollRun");
    const existing = await M.PayrollRun.findOne({ period: "2026-11" }).lean();
    if (!existing) {
        await generateRun({ tenantId: TENANT_ID, period: "2026-11", actorId: tenant.ownerUserId, attendanceOn: true });
        console.log("November payroll draft created");
    }
    const keys = [];
    for (let offset = -100; offset <= 0; offset += 1) keys.push(day(offset));
    const result = await snapshotTenant(tenant, { dateKeys: keys });
    console.log(`Analytics: ${result.days.length} days`);
}

async function undo({ rows, changes }) {
    const before = EJSON.parse(fs.readFileSync(backupFile(), "utf8"));
    const tenantId = new mongoose.Types.ObjectId(TENANT_ID);
    const old = (name, test) => before[name].find(test);
    const fouda = old("Member", (m) => m.systemId === 100);
    if (!fouda) throw new Error("The backup can't be read. Nothing was removed.");
    const removed = {};
    await inParallel([...rows], 6, async ([name, docs]) => { removed[name] = (await M[name].deleteMany({ _id: { $in: docs.map((d) => d._id) } })).deletedCount; });
    await M.Member.collection.updateOne({ _id: fouda._id, tenantId }, {
        $pull: { subscriptions: { _id: { $in: changes.fouda.subs.map((s) => s._id) } }, userlog: { _id: { $in: changes.fouda.logs.map((l) => l._id) } } },
        $set: { used_PT_sessions: fouda.used_PT_sessions || 0 },
    });
    await M.ObjectiveProgress.deleteMany({ objectiveId: { $in: (rows.get("Objective") || []).map((o) => o._id) } });
    const main = old("Location", (l) => l.locationId === "LOC-001");
    const crossfit = old("Session", (s) => s.name === "CrossFit");
    const restore = (model, doc, fields) => {
        const update = { $set: {}, $unset: {} };
        fields.forEach((f) => { if (doc[f] === undefined) update.$unset[f] = ""; else update.$set[f] = doc[f]; });
        Object.keys(update).forEach((k) => { if (!Object.keys(update[k]).length) delete update[k]; });
        return model.collection.updateOne({ _id: doc._id, tenantId }, update);
    };
    const settings = before.tenant.settings;
    await Promise.all([
        restore(M.Location, main, ["occupancy"]),
        restore(M.Session, crossfit, ["imageKey", "appIcon", "description"]),
        ...changes.users.map(([id]) => restore(M.User, old("User", (u) => String(u._id) === String(id)), ["name", "photo", "monthlyTarget"])),
        Tenant.collection.updateOne({ _id: tenantId, slug: SLUG }, { $set: { "settings.memberApp.gallery": settings.memberApp.gallery, "settings.defaultOpenGymDropInPrice": settings.defaultOpenGymDropInPrice, "settings.contractTerms": settings.contractTerms || "" } }),
        M.PayrollRun.find({ period: "2026-11", status: "draft" }).lean().then((runs) => Promise.all(runs.flatMap((run) => [M.Payslip.deleteMany({ runId: run._id }), M.PayrollRun.deleteOne({ _id: run._id })]))),
        ...["TenantMetricSnapshot", "Insight"].map(async (name) => { await M[name].deleteMany({}); if (before[name].length) await M[name].collection.insertMany(before[name]); }),
        ...(target === "prod" ? [...PICTURES.keys()].map((key) => storageService.deleteFile(TENANT_ID, key)) : []),
    ]);
    console.log("Removed:", JSON.stringify(removed));
}

async function main() {
    await connectMongo();
    const db = mongoose.connection.db.databaseName;
    const tenant = await runAsPlatform(() => Tenant.findById(TENANT_ID).lean());
    if (db !== DB_NAME || tenant?.slug !== SLUG || String(tenant._id) !== TENANT_ID) throw new Error(`Wrong place: db "${db}", gym "${tenant?.slug}". Nothing was changed.`);
    await runWithTenant({ tenantId: TENANT_ID, tenantSlug: SLUG }, async () => {
        const plan = await build(tenant);
        console.log(`${target} · ${db} · ${tenant.slug} (${TENANT_ID})`);
        if (has("undo")) return undo(plan);
        if (has("pictures")) return uploadPictures();
        if (has("analytics")) return rebuildAnalytics(tenant);
        if (!has("write")) {
            console.log("DRY RUN:", JSON.stringify(Object.fromEntries([...plan.rows].map(([k, v]) => [k, v.length]))), "pictures", PICTURES.size);
            // Check every record against its schema without saving it.
            let bad = 0;
            for (const [name, docs] of plan.rows) for (const doc of docs) { const error = new M[name](doc).validateSync(); if (error && (bad += 1) < 15) console.error(name, error.message); }
            console.log("invalid records:", bad);
            return undefined;
        }
        await backup(tenant);
        console.log("Inserted (new/planned):", JSON.stringify(await insertMissing(plan.rows)));
        return applyChanges(plan);
    });
    await mongoose.disconnect();
}

main().catch((error) => {
    console.error("Demo seed failed:", error.message, error.writeErrors?.[0]?.errmsg || "", error.stack?.split("\n")[1] || "");
    process.exit(1);
});
