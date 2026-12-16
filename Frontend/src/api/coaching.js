import api from './axios';

/** Coaching plan lifecycle, shared by workout and nutrition plans (backend: routes/coachingPlanRoutes.js). */
const REQ = { skipGlobalError: true };

export const getMemberPlans = (kind, memberId) => api.get(`/coaching/plans/${kind}/member/${memberId}`, REQ);
export const publishPlan = (kind, id) => api.post(`/coaching/plans/${kind}/${id}/publish`, {}, REQ);
export const hidePlan = (kind, id, note) => api.post(`/coaching/plans/${kind}/${id}/hide`, { note: note || null }, REQ);
export const unhidePlan = (kind, id) => api.post(`/coaching/plans/${kind}/${id}/unhide`, {}, REQ);
export const archivePlan = (kind, id) => api.post(`/coaching/plans/${kind}/${id}/archive`, {}, REQ);
export const unarchivePlan = (kind, id) => api.post(`/coaching/plans/${kind}/${id}/unarchive`, {}, REQ);
