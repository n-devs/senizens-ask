import { roles, type Role } from '../../../../packages/contracts/auth.ts'
import type { PluginManifest } from '../../../../packages/contracts/plugins.ts'

// Every role can be explicitly granted or revoked by Super Admin.
export function permissionOptions(_plugin: PluginManifest, allowedRoles: readonly Role[]) {
  return roles.map(role => ({ role, checked: allowedRoles.includes(role) }))
}
