export const roles = ['superadmin', 'admin', 'executive', 'hr', 'manager', 'employee'] as const
export type Role = typeof roles[number]
export const roleLabels: Record<Role, string> = {
  superadmin: 'Super Admin', admin: 'ผู้ดูแลระบบ', executive: 'ผู้บริหาร', hr: 'ฝ่ายบุคคล', manager: 'หัวหน้าแผนก', employee: 'พนักงาน',
}
export function isRole(role: unknown): role is Role {
  return roles.includes(role as Role)
}
export const fullData = (role: Role) => role === 'executive' || role === 'hr'
export const isAdministrator = (role: unknown): role is 'superadmin' | 'admin' => role === 'superadmin' || role === 'admin'
export const manageableRoles = (role: Role) => roles.filter(value => value !== 'superadmin' && (role === 'superadmin' || value !== 'admin'))
export function canEditUser(actor: UserProfile, target: UserProfile | undefined, next: Role, active?: boolean) {
  if (!isAdministrator(actor.role)) return false
  if (target?.role === 'superadmin' || next === 'superadmin')
    return actor.role === 'superadmin' && target?.id === actor.id && target.role === 'superadmin' && next === 'superadmin' && active !== false
  if (actor.role === 'superadmin') return true
  if (target?.role === 'admin' || next === 'admin')
    return target?.id === actor.id && target.role === 'admin' && next === 'admin' && active !== false
  return true
}

export interface UserProfile {
  id: string
  username: string
  name: string
  email?: string
  role: Role
  department?: string
  employee?: string
  active: boolean
  revision: string
  // template: the role-based baseline label of this user's personal agent.
  agent: { id: string; name: string; scope: string; template: string }
}

export interface UserInput {
  username: string
  name: string
  email?: string
  role: Role
  department?: string
  employee?: string
  password?: string
  active?: boolean
}
