import api from './axios';

/** PT 1:1 times and bookings, staff side (backend: routes/ptBookingRoutes.js). */
const REQ = { skipGlobalError: true };

export const getPtSlots = (params) => api.get('/coaching/pt-booking/slots', { ...REQ, params });
export const createPtSlots = (body) => api.post('/coaching/pt-booking/slots', body, REQ);
export const updatePtSlot = (id, body) => api.patch(`/coaching/pt-booking/slots/${id}`, body, REQ);
export const addPtBooking = (slotId, memberId) => api.post(`/coaching/pt-booking/slots/${slotId}/bookings`, { memberId }, REQ);
export const resolvePtBooking = (id, useSession) => api.post(`/coaching/pt-booking/bookings/${id}/resolve`, { useSession }, REQ);
