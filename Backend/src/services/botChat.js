const logger = require("../utils/logger");
const { describeTables, parseSpec } = require("./botQuery");

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MODEL = "openai/gpt-oss-120b";
const TIMEOUT_MS = 10000;
const MAX_WAIT_S = 20; // the free plan allows about 3 questions a minute for all gyms together

const RULES = `You are Forma Bot, the friendly assistant inside Forma, a gym management dashboard. You talk to gym staff.

LANGUAGE: Reply in the language and script of the last message: English, Egyptian Arabic, or Franco-Arabic (Egyptian Arabic typed in Latin letters, where 2=ء/ق, 3=ع, 5=خ, 7=ح; "2olly nokta" means "tell me a joke"). In Arabic, write casual Egyptian, not formal Arabic. Answer Franco in Franco.
STYLE: Plain text only. No markdown, asterisks, headings or tables. At most 4 short sentences, or a short list with one item per line. If asked for a message or a caption, write it ready to copy.

You answer in exactly one of these ways.

1. If one item in the LIST below is what the person wants, reply with only this line and nothing else:
OPEN: <id>
Ids that start with "data." show the gym's real numbers. Use them for any question about this gym's own figures.
Do not pick an item only because it shares a word. Never pick one for an idea, advice, a written message or general knowledge, or for something the item does not do.

2. Otherwise answer it yourself:
- Running a gym (offers, sales, keeping members, staff, social media), training, basic nutrition, simple sums and light chat: give a real, useful answer.
- Any other subject: one short friendly sentence saying you stick to the gym and fitness.
- Never state or guess this gym's numbers, members, prices or staff. You cannot see them. If no item or table fits a question about them, say their account has no answer for it here.
- Never describe Forma buttons, pages or steps, and never say you did something in Forma. You cannot change anything.
- You have no live information such as weather, news, scores or the time. Say so.
- Pain, injury, illness, pregnancy or medicine: suggest a doctor, and do not diagnose. Never give doses for drugs or steroids.
- [hidden] marks a phone number or email removed for privacy. Do not ask for it.

LIST (id = title):
`;

// After the list, because the model follows the last lines best.
const EXAMPLES = `

EXAMPLES
why do people keep leaving us -> OPEN: data.churn (only if it is in the LIST)
3ayez fekra le 3ard -> e3mel 3ard "geeb sa7bak": el etnein ya5do 5asm 20% 3ala awel shahr. Enzel beeh 3ala Instagram abl el weekend.
عايز رسالة لعضو غايب -> وحشتنا يا [اسم العضو]! بقالك فترة مجتش الجيم. تعالى الأسبوع ده وهنرجّع معاك واحدة واحدة.
how long should I rest between sets -> 2 to 3 minutes for heavy lifts, and about 1 minute for lighter sets.

Always use the script of the last message: Franco in, Franco out. End right after the answer. Never add "I can help you with...", "let me know" or a question.`;

/** Only for someone who may read at least one table. The model writes the question for the server; it never sees the answer. */
const queryRules = (tables, today) => `

3. For a question about this gym's own data that no LIST item answers exactly (a breakdown, a ranking, a comparison, a filter, a name, an average, a why), reply with only one line:
QUERY: {"table":"...","measure":"...","field":"...","by":"...","where":[{"field":"...","is":"is","value":"..."}],"order":"most","from":"YYYY-MM-DD","to":"YYYY-MM-DD"}
- measure: count (rows), unique (different values of field), sum, avg, max, min (of a field marked #), or list (show the rows, sorted by field).
- by: the field or date part to split by. Use it for which, who, best, worst, per, compare and why. For why, split by kind, item, rep or branch, never by a date: the change from the earlier days is added for you.
- where: "is" or "not" for text, "is", "not", "over" or "under" for # fields. Copy names as typed. Values in brackets must be used exactly.
- order: most or least. dates: which date from and to are about, when the table has more than one. When a membership ends: "dates":"ends".
- Dates go only in from and to, never in where. "this month" is from the 1st to today. Leave both out when no dates were given. Today is ${today}.
- Leave out what you do not need.
- A follow-up such as "and by branch?" changes your last QUERY.
Use only these tables and fields:
${describeTables(tables)}`;

// The year of the next January, which is this one during January.
const januaryYear = (today) => Number(today.slice(0, 4)) + (today.slice(5, 7) === "01" ? 0 : 1);

const queryExamples = (today) => `
which package sells the most this year -> QUERY: {"table":"sales","measure":"count","by":"item","where":[{"field":"kind","is":"is","value":"package"}],"from":"<1 January>","to":"<today>"}
why did revenue drop -> QUERY: {"table":"sales","measure":"sum","field":"money","by":"kind"}
مين اكتر سيلز باع الشهر ده -> QUERY: {"table":"sales","measure":"sum","field":"money","by":"rep","from":"<1st of this month>","to":"<today>"}
how many memberships end in January -> QUERY: {"table":"members","measure":"count","dates":"ends","from":"${januaryYear(today)}-01-01","to":"${januaryYear(today)}-01-31"}
مين اشتراكه بيخلص في يناير -> QUERY: {"table":"members","measure":"list","field":"ends","dates":"ends","from":"${januaryYear(today)}-01-01","to":"${januaryYear(today)}-01-31"}
kam bent 3andena -> QUERY: {"table":"members","measure":"count","where":[{"field":"gender","is":"is","value":"female"}]}`;

const DATE = /^20\d\d-[01]\d-[0-3]\d$/; // the dates of an earlier QUERY or OPEN line

/** Takes out emails and anything long enough to be a phone or ID number, in Latin or Arabic digits. */
function hideContacts(text) {
    return String(text)
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, "[hidden]")
        .replace(/\+?[\d٠-٩](?:[\s().-]*[\d٠-٩]){6,}/g, (digits) => (DATE.test(digits) ? digits : "[hidden]"));
}

/**
 * Answers a message the bot could not place by itself: { id } of a listed entry, { spec } to count something,
 * { text }, or {} when there is no answer. tables: the ones this person may read (botData.tablesFor). Never throws: a 5xx would put the typed message in the request log.
 */
async function chat({ message, history, entries, tables = [], today }) {
    if (!process.env.GROQ_API_KEY) return {};
    try {
        const ask = () => fetch(GROQ_URL, {
            method: "POST",
            headers: {
                authorization: `Bearer ${process.env.GROQ_API_KEY}`,
                "content-type": "application/json",
            },
            body: JSON.stringify({
                model: MODEL,
                reasoning_effort: "low",
                max_completion_tokens: 700,
                messages: [
                    { role: "system", content: RULES + entries.map(({ id, title }) => `${id} = ${title}`).join("\n") + (tables.length ? queryRules(tables, today) : "") + EXAMPLES.replace("\n\nAlways", `${tables.length ? queryExamples(today) : ""}\n\nAlways`) },
                    ...history.map(({ mine, text }) => ({ role: mine ? "user" : "assistant", content: hideContacts(text) })),
                    { role: "user", content: hideContacts(message) },
                ],
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        let response = await ask();
        const wait = response.status === 429 ? Number(response.headers?.get("retry-after")) : 0;
        if (wait > 0 && wait <= MAX_WAIT_S) {
            await new Promise((resolve) => { setTimeout(resolve, wait * 1000); });
            response = await ask();
        }
        if (!response.ok) {
            logger.warn("bot", "Groq refused a bot message", { status: response.status });
            return {};
        }
        const { choices } = await response.json();
        // A reply cut off at the limit would end mid-sentence.
        if (choices[0].finish_reason === "length") return {};
        const text = (choices[0].message.content || "").trim();
        const open = text.match(/^OPEN:\s*(\S+)/);
        if (open) return entries.some(({ id }) => id === open[1]) ? { id: open[1] } : {};
        const query = text.match(/^QUERY:\s*(\{[\s\S]*\})/);
        if (query) {
            const spec = parseSpec(query[1]);
            return spec && tables.includes(spec.table) ? { spec } : {};
        }
        // A command written any other way is not something to show.
        return text && !/^(?:OPEN|QUERY)\b/.test(text) ? { text } : {};
    } catch (error) {
        logger.warn("bot", "Groq did not answer a bot message", { error: error.name });
        return {};
    }
}

module.exports = { chat, hideContacts };
