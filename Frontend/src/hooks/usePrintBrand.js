import { useMemo } from 'react';
import { apiOrigin } from '../api/axios';
import { useTenant } from '../context/TenantContext';
import { printColor, printPalette } from '../lib/printBrand';

/** The signed-in gym's name, logo and print colors, for printed documents. */
export function usePrintBrand() {
  const { branding, tenant } = useTenant();
  return useMemo(() => {
    const logoFile = branding?.logoKey ? String(branding.logoKey).split(/[/\\]/).pop() : '';
    return {
      name: branding?.displayName || tenant?.name || '',
      logoUrl: logoFile ? `${apiOrigin}/uploads/${encodeURIComponent(logoFile)}` : '',
      color: printColor(branding?.palette),
      palette: printPalette(branding?.palette),
    };
  }, [branding, tenant?.name]);
}
