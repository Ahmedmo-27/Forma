import api from './axios';

/** PT in the member app, staff side (backend: routes/ptAppRoutes.js). */
const REQ = { skipGlobalError: true };

export const getPtAppRequests = () => api.get('/coaching/pt-app/requests', REQ);
export const reviewPtAppRequest = (id, body) => api.post(`/coaching/pt-app/requests/${id}/review`, body, REQ);
export const getCoachAppProfiles = () => api.get('/coaching/pt-app/profiles', REQ);
export const saveCoachAppProfile = (coachId, body) => api.put(`/coaching/pt-app/profiles/${coachId}`, body, REQ);
export const uploadCoachAppPhoto = (coachId, file) => {
  const form = new FormData();
  form.append('image', file);
  return api.post(`/coaching/pt-app/profiles/${coachId}/photo`, form, REQ);
};
export const getMemberOwnWorkouts = (memberId) => api.get(`/coaching/pt-app/members/${memberId}/workouts`, REQ);
