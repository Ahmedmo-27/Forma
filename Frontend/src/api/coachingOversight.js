import api from './axios';

/** Coach oversight API (backend: routes/coachingOversightRoutes.js). Lifecycle calls are in api/coaching.js. */
export const COACHING_REQ = { skipGlobalError: true };

/** Adherence rows for every PT client the user may see. `coachId` filters for Head Coach / Owner / GM. */
export const getAdherenceSummary = ({ days = 14, coachId } = {}) =>
  api.get('/coaching/oversight/summary', { ...COACHING_REQ, params: { days, ...(coachId ? { coachId } : {}) } });

/** Daily series (workout %, meals %, weight) for one member. */
export const getMemberAdherence = (memberId, days = 30) =>
  api.get(`/coaching/oversight/member/${memberId}`, { ...COACHING_REQ, params: { days } });
