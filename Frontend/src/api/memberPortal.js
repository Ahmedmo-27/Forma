/**
 * Member portal API. Its own axios instance so a member session never mixes
 * with a staff session in the same browser: different cookie (forma_member on
 * the API), different cross-site bearer key, and none of the staff error modals.
 */
import axios from 'axios';
import { apiBaseURL } from './axios';
import { isCrossSiteApi } from '../lib/sessionBearer';

const BEARER_KEY = 'ff_member_bearer';
let memoryBearer = null;

function readBearer() {
  if (memoryBearer) return memoryBearer;
  try {
    memoryBearer = sessionStorage.getItem(BEARER_KEY);
  } catch {
    memoryBearer = null;
  }
  return memoryBearer;
}

function writeBearer(token) {
  memoryBearer = token || null;
  try {
    if (memoryBearer) sessionStorage.setItem(BEARER_KEY, memoryBearer);
    else sessionStorage.removeItem(BEARER_KEY);
  } catch {
    /* private mode */
  }
}

/** Keep a bearer only when cookies cannot cross sites (preview hosts, Safari). */
function adoptToken(payload) {
  if (!isCrossSiteApi()) {
    writeBearer(null);
    return;
  }
  writeBearer(payload?.token || null);
}

const memberApi = axios.create({
  baseURL: apiBaseURL,
  timeout: 15000,
  withCredentials: true,
});

memberApi.interceptors.request.use((config) => {
  const bearer = readBearer();
  if (bearer && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${bearer}`;
  }
  return config;
});

export async function memberLogin(username, password) {
  const res = await memberApi.post('/member-portal/login', { username, password });
  adoptToken(res.data);
  return res.data;
}

export async function memberLogout() {
  try {
    await memberApi.post('/member-portal/logout');
  } finally {
    writeBearer(null);
  }
}

export const getMemberMe = () => memberApi.get('/member-portal/me').then((r) => r.data);

export const getMemberAttendance = (params = {}) =>
  memberApi.get('/member-portal/attendance', { params }).then((r) => r.data);

export async function changeMemberPassword(currentPassword, newPassword) {
  const res = await memberApi.post('/member-portal/password', { currentPassword, newPassword });
  if (res.data?.token) adoptToken(res.data);
  return res.data;
}

/** Message to show for a failed member portal call. */
export function memberApiError(err, fallback) {
  return err?.response?.data?.message || err?.response?.data?.error?.message || fallback;
}

// Catalog (Phase 2): what the gym offers. Members and guests; needs the catalog module.
export const getCatalogPackages = () =>
  memberApi.get('/member-portal/catalog/packages').then((r) => r.data);
export const getCatalogSchedule = (params = {}) =>
  memberApi.get('/member-portal/catalog/schedule', { params }).then((r) => r.data);
export const getCatalogDropIns = () =>
  memberApi.get('/member-portal/catalog/drop-ins').then((r) => r.data);

/** Check into a class with the code from its QR (the token or the whole scanned URL). */
export const memberClassCheckIn = (token) =>
  memberApi.post('/member-portal/class-check-in', { token }).then((r) => r.data);

export const getMemberAppConfig = () =>
  memberApi.get('/member-portal/config').then((r) => r.data);

/** Codes that mean "this session can no longer be used here": send the person to sign in. */
const SIGN_OUT_CODES = new Set(['GUEST_ACCESS_DISABLED']);

export function isMemberAuthError(err) {
  const status = err?.response?.status;
  if (status === 401) return true;
  return status === 403 && SIGN_OUT_CODES.has(err?.response?.data?.code);
}
