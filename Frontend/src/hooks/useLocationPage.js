import { useCallback, useState } from 'react';
import { useLocationScope } from '../context/LocationContext';

/**
 * useState(1) for a page number that returns to page 1 when the branch changes.
 * The page is derived, not reset in an effect, so a switch sends one request.
 * @param {string} [branchId] defaults to the navbar branch
 */
export default function useLocationPage(branchId) {
  const { selectedLocationId } = useLocationScope();
  const scope = branchId ?? selectedLocationId;
  const [state, setState] = useState({ scope, page: 1 });
  const setPage = useCallback((next) => setState((cur) => ({
    scope,
    page: typeof next === 'function' ? next(cur.scope === scope ? cur.page : 1) : next,
  })), [scope]);
  return [state.scope === scope ? state.page : 1, setPage];
}
