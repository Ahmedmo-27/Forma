import api from './axios';

/**
 * Nutrition plan builder API (backend: routes/nutritionPlanRoutes.js, /api/coaching/nutrition-plans).
 * Lifecycle calls (list per member, publish, hide, unhide, archive) are in api/coaching.js.
 * Callers show their own errors.
 */
export const COACHING_REQ = { skipGlobalError: true };

const BASE = '/coaching/nutrition-plans';

export const createNutritionPlan = (data) => api.post(BASE, data, COACHING_REQ);
export const getNutritionPlan = (id) => api.get(`${BASE}/${id}`, COACHING_REQ);
export const updateNutritionPlan = (id, { meta, draft }) => api.patch(`${BASE}/${id}`, { meta, draft }, COACHING_REQ);
export const suggestNutritionTargets = (data) => api.post(`${BASE}/targets/suggest`, data, COACHING_REQ);
export const getNutritionTemplates = () => api.get(`${BASE}/templates`, COACHING_REQ);
export const saveNutritionTemplate = (data) => api.post(`${BASE}/templates`, data, COACHING_REQ);
export const deleteNutritionTemplate = (id) => api.delete(`${BASE}/templates/${id}`, COACHING_REQ);
