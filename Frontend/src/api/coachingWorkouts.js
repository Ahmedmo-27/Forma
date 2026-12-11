import api from './axios';

/**
 * Workout plan builder API (backend: routes/workoutPlanRoutes.js). Lifecycle calls (publish / hide / unhide /
 * archive, and the member's plan list) are in api/coaching.js.
 */
export const COACHING_REQ = { skipGlobalError: true };

export const createWorkoutPlan = (data) => api.post('/coaching/workout-plans', data, COACHING_REQ);
export const getWorkoutPlan = (id) => api.get(`/coaching/workout-plans/${id}`, COACHING_REQ);
export const updateWorkoutPlan = (id, data) => api.patch(`/coaching/workout-plans/${id}`, data, COACHING_REQ);

export const getWorkoutTemplates = () => api.get('/coaching/workout-plans/templates', COACHING_REQ);
export const saveWorkoutTemplate = (data) => api.post('/coaching/workout-plans/templates', data, COACHING_REQ);
export const deleteWorkoutTemplate = (id) => api.delete(`/coaching/workout-plans/templates/${id}`, COACHING_REQ);
