import { useState } from 'react';
import { useLocationScope, ALL_LOCATIONS } from '../context/LocationContext';

/**
 * Branch a sale is recorded at. In the navbar's single-branch view that branch is
 * used. In "All branches", a multi-branch user picks one at sale time: the server
 * answers SALE_LOCATION_REQUIRED without it.
 */
export function useSaleBranch() {
  const { multiEnabled, locations, selectedLocationId } = useLocationScope();
  const scoped = selectedLocationId && selectedLocationId !== ALL_LOCATIONS
    ? String(selectedLocationId)
    : '';
  const needsChoice = Boolean(multiEnabled && !scoped && locations.length > 1);
  const [chosen, setChosen] = useState('');
  const onlyBranch = !scoped && locations.length === 1 ? String(locations[0]._id) : '';
  const locationId = scoped || (needsChoice ? chosen : onlyBranch) || undefined;
  return {
    needsChoice,
    locations,
    chosen,
    setChosen,
    /** Send as `locationId` on the sale request. */
    locationId,
    /** True when the user still has to pick a branch. */
    missing: needsChoice && !chosen,
    reset: () => setChosen(''),
  };
}
