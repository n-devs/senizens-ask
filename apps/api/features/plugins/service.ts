import { roles, isRole, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { pluginManifest, pluginManifests, type PluginAction, type PluginId, type PluginManifest, type PluginStatus } from '../../../../packages/contracts/plugins.ts'

export interface PluginRepository {
  read(key: string, authoritative: boolean): Promise<unknown>
  write(key: string, value: unknown): Promise<void>
  close(): Promise<void>
}
const policyKey = (id: PluginId) => 'policy:' + id
const userKey = (id: PluginId, user: UserProfile) => 'user:' + user.id + ':' + id
const stateOf = (raw: unknown) => {
  if (raw === undefined || raw === null) return { installed: true, enabled: true }
  if (typeof raw !== 'object' || !('installed' in raw) || !('enabled' in raw) ||
      typeof raw.installed !== 'boolean' || typeof raw.enabled !== 'boolean')
    return { installed: false, enabled: false }
  return { installed: raw.installed, enabled: raw.installed && raw.enabled }
}

export function createPluginService(repository: PluginRepository) {
  async function allowedRoles(manifest: PluginManifest, authoritative: boolean): Promise<Role[]> {
    const value = await repository.read(policyKey(manifest.id), authoritative)
    if (value === undefined || value === null) return [...manifest.roles]
    // Manifest roles are defaults only. Persisted policy may grant any known role.
    return Array.isArray(value) ? roles.filter(role => value.includes(role)) : []
  }
  async function status(user: UserProfile, manifest: PluginManifest, authoritative: boolean): Promise<PluginStatus> {
    const [roles, state] = await Promise.all([
      allowedRoles(manifest, authoritative), repository.read(userKey(manifest.id, user), authoritative).then(stateOf),
    ])
    const allowed = roles.includes(user.role)
    return { ...manifest, ...state, installed: (allowed || manifest.roles.includes(user.role)) && state.installed, allowed, enabled: allowed && state.enabled, allowedRoles: roles }
  }
  async function catalog(user: UserProfile, authoritative = false): Promise<PluginStatus[]> {
    const entries = await Promise.all(pluginManifests.map(plugin => status(user, plugin, authoritative)))
    return entries.filter(plugin => user.role === 'superadmin' || plugin.allowed || plugin.roles.includes(user.role))
  }
  async function canUse(user: UserProfile, id: PluginId) {
    const manifest = pluginManifest(id)
    if (!manifest) return false
    // An authorization check must not trust an old Redis grant.
    try { return (await status(user, manifest, true)).enabled }
    catch { return false }
  }
  async function update(user: UserProfile, id: PluginId, action: PluginAction) {
    const manifest = pluginManifest(id)
    if (!manifest) return false
    const current = await status(user, manifest, true)
    if (!current.allowed && !manifest.roles.includes(user.role)) return false
    if ((action === 'install' || action === 'enable') && !current.allowed ||
        action === 'enable' && !current.installed) return false
    const installed = action === 'uninstall' ? false : action === 'install' ? true : current.installed
    const enabled = installed && (action === 'install' || action === 'enable')
    await repository.write(userKey(id, user), { installed, enabled })
    return true
  }
  async function setRoles(user: UserProfile, id: PluginId, value: unknown) {
    const manifest = pluginManifest(id)
    if (user.role !== 'superadmin' || !manifest || !Array.isArray(value) ||
        value.some(role => !isRole(role)) || value.length !== new Set(value).size) return false
    await repository.write(policyKey(id), [...value])
    return true
  }
  async function policies(user: UserProfile) {
    if (user.role !== 'superadmin') return undefined
    return Promise.all(pluginManifests.map(async manifest => ({ ...manifest, allowedRoles: await allowedRoles(manifest, true) })))
  }
  return { catalog, canUse, update, setRoles, policies, close: () => repository.close() }
}
export type PluginService = ReturnType<typeof createPluginService>

export function memoryPlugins() {
  const map = new Map<string, unknown>()
  return createPluginService({
    read: async key => map.get(key), write: async (key, value) => { map.set(key, value) }, close: async () => {},
  })
}
