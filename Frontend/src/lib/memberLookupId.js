/**
 * The id to send the server so it finds exactly this member.
 *
 * The server reads a bare number as a member id first and a system id second,
 * and the two counters overlap (both start at 500). Sending a bare system id
 * can therefore land on a different person, or on someone in a branch the
 * staff member cannot reach. "S<systemId>" and the database id each name one
 * member only.
 *
 * Accepts a member object, or an id taken from a link (in this app a bare
 * number in /members/:id is always a system id).
 */
const DIGITS = /^\d+$/;

function isNumeric(value) {
  return (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && DIGITS.test(value.trim()));
}

export function memberLookupId(memberOrId) {
  if (memberOrId == null) return '';
  if (typeof memberOrId === 'object') {
    const { systemId, _id: id, memberId } = memberOrId;
    if (isNumeric(systemId)) return `S${String(systemId).trim()}`;
    if (id) return String(id);
    // Some screens keep the database id in a systemId field as a fallback.
    if (systemId) return String(systemId);
    if (isNumeric(memberId)) return `M${String(memberId).trim()}`;
    return '';
  }
  const value = String(memberOrId).trim();
  return DIGITS.test(value) ? `S${value}` : value;
}
