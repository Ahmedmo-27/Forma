const { z } = require("zod");

/** What the bot panel sends (aiRequest() in Frontend/src/bot/catalog.js). */
const chatBody = z.object({
    message: z.string().trim().min(1).max(200),
    history: z.array(z.object({ mine: z.boolean(), text: z.string().min(1).max(3000) })).max(6).default([]),
    entries: z.array(z.object({ id: z.string().regex(/^[\w.-]{1,60}$/), title: z.string().min(1).max(120) })).max(200),
});

module.exports = { chatBody };
