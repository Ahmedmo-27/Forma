import api from './axios';

/** Coaching API calls (coachingProgress): InBody measurements and the PT clients list (backend phase C4). */
export const COACHING_REQ = { skipGlobalError: true };

export const getMemberMeasurements = (memberId) => api.get(`/coaching/measurements/member/${memberId}`, COACHING_REQ);
export const createMeasurement = (body) => api.post('/coaching/measurements', body, COACHING_REQ);
export const updateMeasurement = (id, body) => api.patch(`/coaching/measurements/${id}`, body, COACHING_REQ);
export const deleteMeasurement = (id) => api.delete(`/coaching/measurements/${id}`, COACHING_REQ);

export const uploadMeasurementPhoto = (id, file) => {
  const form = new FormData();
  form.append('photo', file);
  return api.post(`/coaching/measurements/${id}/photo`, form, { ...COACHING_REQ, headers: { 'Content-Type': 'multipart/form-data' } });
};
/** Reads an InBody printout (photo or PDF) into a draft: { values, measuredOn, found, unsure, dropped }. Saves nothing. */
export const scanMeasurement = (file) => {
  const form = new FormData();
  form.append('file', file);
  return api.post('/coaching/measurements/scan', form, { ...COACHING_REQ, headers: { 'Content-Type': 'multipart/form-data' }, timeout: 90000 });
};
export const deleteMeasurementPhoto =(id) => api.delete(`/coaching/measurements/${id}/photo`, COACHING_REQ);
export const fetchMeasurementPhotoBlob = (id) => api.get(`/coaching/measurements/${id}/photo`, { ...COACHING_REQ, responseType: 'blob' });

/** params: { q, status, flag, coachId, page, limit } */
export const getCoachingClients = (params) => api.get('/coaching/clients', { ...COACHING_REQ, params });
