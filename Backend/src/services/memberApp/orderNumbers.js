/**
 * Short, readable member order numbers ("AO-7K2Q9") and order history rows.
 */
const crypto = require("crypto");
const MemberOrder = require("../../models/MemberOrder");

// No 0/O, 1/I/L: easy to read out at the desk.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function newOrderNo(length = 5) {
    const bytes = crypto.randomBytes(length);
    let code = "";
    for (let i = 0; i < length; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length];
    return `AO-${code}`;
}

function orderHistory(status, { by = "system", userId = null, note = "" } = {}) {
    return { status, at: new Date(), by, userId: userId || null, note: String(note || "").slice(0, 300) };
}

/** Create an order with a fresh number, retrying on the rare clash. */
async function createWithOrderNo(fields) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
            return await MemberOrder.create({ ...fields, orderNo: newOrderNo() });
        } catch (error) {
            const clash = error?.code === 11000 && /orderNo/.test(String(error.message || ""));
            if (!clash) throw error;
        }
    }
    throw new Error("Could not allocate an order number");
}

module.exports = { newOrderNo, orderHistory, createWithOrderNo };
