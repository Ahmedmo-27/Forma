import api from './axios';

/** Coach oversight API (backend: routes/coachingOversightRoutes.js). Lifecycle calls are in api/coaching.js. */
export const COACHING_REQ = { skipGlobalError: true };

/** Adherence rows for every PT client the user may see. `coachId` filters for Head Coach / Owner / GM. */
export const getAdherenceSummary = ({ days = 14, coachId } = {}) =>
  api.get('/coaching/oversight/summary', { ...COACHING_REQ, params: { days, ...(coachId ? { coachId } : {}) } });

/** Daily series (workout %, meals %, weight) for one member. */
/** Workouts of the user's active-PT clients (last 14 days) with no coach note yet, and each client's last workout day. */
export const getReviewQueue = () => api.get('/coaching/oversight/review-queue', COACHING_REQ);

/** The member's form clips with one-hour links to watch them (active PT only). */
export const getMemberFormClips = (memberId) => api.get(`/coaching/oversight/member/${memberId}/clips`, COACHING_REQ);
/** Deletes a clip's video once it is no longer needed; the clip and the coach's note stay. */
export const deleteFormClipVideo = (memberId, clipId) => api.delete(`/coaching/oversight/member/${memberId}/clips/${clipId}/video`, COACHING_REQ);

/** The member's recent weekly check-ins with the coach's notes (active PT only). */
export const getMemberCheckIns = (memberId) => api.get(`/coaching/oversight/member/${memberId}/check-ins`, COACHING_REQ);

/** The PT report for a month ("YYYY-MM"; null = latest month with PT), active PT only. */
export const getMemberReport = (memberId, month) =>
  api.get(`/coaching/oversight/member/${memberId}/report`, { ...COACHING_REQ, params: month ? { month } : {} });

/** The gym's coach response target in hours; null turns it off (Owner / General Manager). */
export const saveResponseTarget = (hours) => api.put('/coaching/oversight/response-target', { hours }, COACHING_REQ);

/** The coach's note on one logged workout (kind: plan | self | clip | checkin). Empty text clears it. */
export const saveWorkoutFeedback = (memberId, kind, logId, text) =>
  api.put(`/coaching/oversight/member/${memberId}/workouts/${kind}/${logId}/feedback`, { text }, COACHING_REQ);

export const getMemberAdherence = (memberId, days = 30) =>
  api.get(`/coaching/oversight/member/${memberId}`, { ...COACHING_REQ, params: { days } });
