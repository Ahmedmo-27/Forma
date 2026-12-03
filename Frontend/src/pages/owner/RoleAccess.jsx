import AccessControl from '../management/AccessControl';

/**
 * Owner/GM/Sales Manager entry at /owner/access.
 * Same Access Control surface as /management/access; defaults to the Role Defaults tab.
 */
export default function RoleAccess() {
  return <AccessControl defaultTab="roles" />;
}
