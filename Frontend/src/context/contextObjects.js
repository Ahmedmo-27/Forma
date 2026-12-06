import { createContext } from 'react';

/**
 * Context objects live here, apart from their providers.
 *
 * AuthContext.jsx and TenantContext.jsx import api/endpoints and other modules
 * that change often. In dev, Vite re-runs them on every such edit; if they
 * called createContext() themselves, the hooks and the mounted providers would
 * end up with different context objects and throw "must be used inside
 * Provider". This module imports only React, so hot updates leave it alone.
 */
export const AuthContext = createContext(null);
export const TenantContext = createContext(null);
