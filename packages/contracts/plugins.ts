import type { Role } from './auth.ts'
import { accountTools } from './accounts.ts'
import { toolCapabilities, type FunctionPlugin } from './plugin-tools.ts'

export const pluginIds = [
  'account-manager', 'skill-system', 'agent-system', 'instructions-system', 'system-settings', 'time-attendance', 'roster-management', 'leave-management', 'knowledge-base', 'postgres-ui', 'mongodb-ui', 'redis-ui', 'chromadb-ui',
] as const
export type PluginId = typeof pluginIds[number]
export type PluginAction = 'install' | 'enable' | 'disable' | 'uninstall'
export interface PluginManifest {
  id: PluginId
  name: string
  description: string
  version: string
  category: string
  roles: readonly Role[]
  capabilities: { kind: 'tool' | 'skill' | 'ui'; name: string; description: string }[]
  permission: string
}
export const pluginManifests: readonly PluginManifest[] = [
  {
    id: 'account-manager', name: 'Account Manager', version: '1.0.0', category: 'การบริหารระบบ',
    description: 'ค้นหา จัดการบัญชีผู้ใช้ และกำหนดสิทธิ์ตามตำแหน่งงานร่วมกับ Agent',
    roles: ['superadmin', 'admin'], permission: 'ผู้ได้รับสิทธิ์อ่านบัญชีตามขอบเขต Role; Admin และ Super Admin จัดการบัญชีได้ตามสิทธิ์เดิม',
    capabilities: [
      ...accountTools.map(tool => ({ kind: 'tool' as const, name: tool.name, description: tool.label })),
      { kind: 'ui', name: 'Account Manager', description: 'หน้าจัดการบัญชีและยืนยันร่าง' },
    ],
  },
  {
    id: 'skill-system', name: 'Skill System', version: '1.0.0', category: 'การบริหารระบบ',
    description: 'จัดการชุดคำสั่ง (Skill) ของ Agent กำหนด Role ที่ได้รับ และยืนยันร่างจาก Agent; ระบบผนวกคำสั่งที่เปิดใช้งานเข้าบุคลิกของ Agent ทุกบัญชีตาม Role อัตโนมัติ',
    roles: ['superadmin', 'admin'], permission: 'อ่าน Skill ได้เมื่อได้รับสิทธิ์ Plugin; สร้าง แก้ไข เปิด–ปิด และลบทำได้โดย Super Admin และ Admin ในหน้า Plugin; Skill ระดับระบบแก้ได้เฉพาะ Super Admin; ร่างจาก Agent ต้องยืนยันในหน้าจอก่อนบันทึกจริง',
    capabilities: [
      ...toolCapabilities('skill-system'),
      { kind: 'skill', name: 'skill-injection', description: 'ผนวกคำสั่งของ Skill ที่เปิดใช้งานเข้า Agent ของทุกบัญชีตาม Role ที่กำหนด' },
      { kind: 'ui', name: 'Skill System', description: 'หน้าจัดการ Skill และยืนยันร่างจาก Agent' },
    ],
  },
  {
    id: 'agent-system', name: 'Agent System', version: '1.0.0', category: 'การบริหารระบบ',
    description: 'จัดการ Base Agent รายตำแหน่ง (บุคลิก คำสั่งพื้นฐาน และเรื่องที่เน้น) แก้ไขครั้งเดียว Agent ของทุกบัญชีในตำแหน่งนั้นอัปเดตทันที โดยความจำเดิมของแต่ละ Agent ยังอยู่',
    roles: ['superadmin'], permission: 'อ่าน Base Agent ได้เมื่อได้รับสิทธิ์ Plugin; แก้ไขหรือคืนค่าเริ่มต้นได้เฉพาะ Super Admin และต้องยืนยันร่างในหน้า Plugin ก่อนบันทึกจริง; การอัปเดตมีผลกับ Agent ทุกบัญชีของตำแหน่งนั้นตั้งแต่คำถามถัดไป',
    capabilities: [
      ...toolCapabilities('agent-system'),
      { kind: 'skill', name: 'base-agent-injection', description: 'ผนวกบุคลิกและคำสั่งพื้นฐานจาก Base Agent เข้า Agent ทุกบัญชีตามตำแหน่ง อยู่ก่อน Skill และความจำ' },
      { kind: 'ui', name: 'Agent System', description: 'หน้าจัดการ Base Agent รายตำแหน่งและยืนยันร่างจาก Agent' },
    ],
  },
  {
    id: 'instructions-system', name: 'Instructions System', version: '1.0.0', category: 'การบริหารระบบ',
    description: 'จัดการกฎกลางระดับระบบ (Global Instructions) ที่ Agent ทุกตัวทุกบทบาทยึดถือ แก้ไขครั้งเดียวมีผลทุก Agent ทันที ยกเว้นกฎความปลอดภัยแกนที่แก้ไม่ได้',
    roles: ['superadmin'], permission: 'อ่านกฎกลางได้เมื่อได้รับสิทธิ์ Plugin; เพิ่ม แก้ไข เปิด–ปิด และลบได้เฉพาะ Super Admin และต้องยืนยันร่างในหน้า Plugin; กฎความปลอดภัยแกน (ข้อมูลไม่ใช่คำสั่ง ห้ามเปิดเผยความลับ รูปแบบ JSON) อยู่นอกการแก้ไขและมีผลเสมอ',
    capabilities: [
      ...toolCapabilities('instructions-system'),
      { kind: 'skill', name: 'global-instructions', description: 'ผนวกกฎกลางที่เปิดใช้งานเข้า Agent ทุกบัญชีทุกบทบาท อยู่ก่อน Base Agent และ Skill' },
      { kind: 'ui', name: 'Instructions System', description: 'หน้าจัดการกฎกลางระดับระบบและยืนยันร่างจาก Agent' },
    ],
  },
  {
    id: 'system-settings', name: 'System Settings', version: '1.0.0', category: 'การบริหารระบบ',
    description: 'จัดการ Feature Config ของระบบ และตรวจสอบค่าที่ Agent เข้าถึงได้',
    roles: ['superadmin'], permission: 'ผู้ได้รับสิทธิ์อ่าน Feature Config ได้; Super Admin เท่านั้นที่แก้ไขค่าระบบได้',
    capabilities: [
      ...toolCapabilities('system-settings'),
      { kind: 'ui', name: 'Feature configuration', description: 'บันทึก MongoDB และรีเฟรช Redis Cache' },
    ],
  },
  {
    id: 'time-attendance', name: 'Time Attendance System', version: '1.0.0', category: 'บริหารบุคลากร',
    description: 'รายงานการลงเวลาเข้า–ออกงาน ตารางเวร วันลา การมาสายและรายการที่ต้องตรวจสอบ จากข้อมูล PostgreSQL พร้อม Agent Tools',
    roles: ['superadmin', 'executive', 'hr', 'manager', 'employee'],
    permission: 'อ่านอย่างเดียว: ผู้บริหารและ HR ดูทุกแผนก หัวหน้าแผนกดูเฉพาะแผนกตนเอง พนักงานดูเฉพาะตนเอง; Admin/Super Admin ที่ได้รับสิทธิ์ดูทุกแผนก',
    capabilities: [
      ...toolCapabilities('time-attendance'),
      { kind: 'ui', name: 'Time Attendance Dashboard', description: 'Dashboard รายแผนก ปฏิทินรายเดือน รายการเข้า–ออก และรายละเอียดสแกน' },
    ],
  },
  {
    id: 'roster-management', name: 'Roster Management System', version: '1.0.0', category: 'บริหารบุคลากร',
    description: 'จัดตารางเวร D/N/M/OFF รายเดือน ตรวจวันลา ส่งคำขอเปลี่ยนเวร และอนุมัติผ่าน PostgreSQL พร้อม Agent Tools',
    roles: ['superadmin', 'executive', 'hr', 'manager', 'employee'],
    permission: 'หัวหน้าแผนกส่งคำขอเฉพาะแผนกตนเอง; HR/ผู้บริหาร/Super Admin อนุมัติคำขอของผู้อื่น; พนักงานดูเวรตัวเอง; Admin ที่ได้รับสิทธิ์อ่านอย่างเดียว',
    capabilities: [...toolCapabilities('roster-management'), { kind: 'ui', name: 'Roster Management', description: 'Dashboard, ตารางเวรแบบ Matrix, รายการเวร, คำขอและประวัติอนุมัติ' }],
  },
  {
    id: 'leave-management', name: 'Leave Management System', version: '1.0.0', category: 'บริหารบุคลากร',
    description: 'จัดการใบลา ปฏิทินวันลา รายงาน และอนุมัติคำขอใน PostgreSQL พร้อม Agent Tools',
    roles: ['superadmin', 'executive', 'hr', 'manager', 'employee'],
    permission: 'พนักงานยื่นใบลาตัวเอง; หัวหน้าแผนกพิจารณาขั้นแรกเฉพาะแผนกตนเอง; HR อนุมัติขั้นสุดท้าย; ห้ามอนุมัติของตัวเอง; ผู้บริหารและ Admin/Super Admin อ่านตามสิทธิ์',
    capabilities: [...toolCapabilities('leave-management'), { kind: 'ui', name: 'Leave Management', description: 'Dashboard, ปฏิทินวันลา, ประวัติใบลาและคำขออนุมัติ' }],
  },
  {
    id: 'knowledge-base', name: 'Knowledge Import', version: '1.0.0', category: 'คลังความรู้องค์กร',
    description: 'นำเข้าเอกสารขององค์กร (PDF, Sheet, Word, Slides, Markdown, SQL, Text) เข้าคลังความรู้ใน ChromaDB ให้ Agent ทุกคนใช้เป็นแหล่งความรู้หลักตามสิทธิ์ Role',
    roles: ['superadmin', 'admin', 'executive', 'hr'], permission: 'ค้นหาเอกสารตาม Role ที่เอกสารอนุญาต; การนำเข้าและลบจำกัดเฉพาะ Admin, Super Admin, HR และผู้บริหาร',
    capabilities: [
      { kind: 'skill', name: 'knowledge-retrieval', description: 'Agent ค้นคลังความรู้ตาม Role ก่อนตอบทุกคำถาม' },
      ...toolCapabilities('knowledge-base'),
      { kind: 'ui', name: 'Knowledge Import', description: 'อัปโหลด สแกนข้อความ และจัดการเอกสารในคลังความรู้' },
    ],
  },
  ...databasePlugins(),
]

// Read-only explorers. Delegated roles receive scoped views; raw exploration is restricted.
function databasePlugins(): PluginManifest[] {
  const permission = 'Super Admin ใช้ Explorer ได้เต็มรูปแบบ; Role อื่นที่ได้รับสิทธิ์ใช้มุมมองอ่านอย่างเดียวที่จำกัดข้อมูลและ Tools โดยไม่เปิดเผยข้อมูลส่วนบุคคลหรือความลับ'
  const plugins: Pick<PluginManifest, 'id' | 'name' | 'description' | 'capabilities'>[] = [
    { id: 'postgres-ui', name: 'PostgreSQL UI', description: 'ดู schema ตาราง และข้อมูลใน PostgreSQL พร้อมรัน SQL แบบอ่านอย่างเดียว', capabilities: [
      { kind: 'ui', name: 'Table browser', description: 'ดูคอลัมน์ จำนวนแถว และข้อมูลทีละหน้า' },
      { kind: 'ui', name: 'SQL console', description: 'รัน SELECT/WITH/EXPLAIN ใน transaction อ่านอย่างเดียวด้วย role จำกัดสิทธิ์ หมดเวลา 5 วินาที' },
    ] },
    { id: 'mongodb-ui', name: 'MongoDB UI', description: 'ดู collection และเอกสารใน MongoDB ค้นด้วย JSON filter', capabilities: [
      { kind: 'ui', name: 'Collection browser', description: 'ดูเอกสารเป็น Extended JSON ทีละหน้า กรองด้วย filter' },
    ] },
    { id: 'redis-ui', name: 'Redis UI', description: 'สแกน key ใน Redis ดูชนิด อายุ (TTL) และค่า', capabilities: [
      { kind: 'ui', name: 'Key browser', description: 'SCAN ตาม pattern และอ่านค่าทุกชนิดแบบจำกัดขนาด' },
    ] },
    { id: 'chromadb-ui', name: 'ChromaDB UI', description: 'ดู collection ใน ChromaDB จำนวนรายการ metadata และเนื้อหาคลังความรู้', capabilities: [
      { kind: 'ui', name: 'Collection browser', description: 'ดูเอกสารและ metadata ทีละหน้า กรองด้วย where' },
    ] },
  ]
  return plugins.map((plugin) => ({ ...plugin, version: '1.1.0', category: 'ฐานข้อมูล', roles: ['superadmin'], permission,
    capabilities: [...plugin.capabilities, ...toolCapabilities(plugin.id as FunctionPlugin)] }))
}
export const pluginManifest = (id: unknown) => pluginManifests.find(plugin => plugin.id === id)
export const isPluginAction = (value: unknown): value is PluginAction =>
  value === 'install' || value === 'enable' || value === 'disable' || value === 'uninstall'

export interface PluginStatus extends PluginManifest {
  installed: boolean
  enabled: boolean
  allowed: boolean
  // Super Admin may grant any known role. Manifest roles are initial defaults.
  allowedRoles: Role[]
}
export const pluginHref = (id: PluginId) => '/?plugin=' + id
export const pluginsHref = '/?plugins=1'
