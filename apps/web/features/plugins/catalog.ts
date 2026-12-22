import { render } from '@elitjs/dom'
import { aside, button, div, h1, h2, h3, input, label, main, p, small, span, strong, table, tbody, td, th, thead, tr } from '@elitjs/el'
import { ArrowUpRight, BookOpen, Bot, Boxes, Database, Leaf, ScrollText, Zap, Check, ChevronRight, CircleAlert, CalendarClock, CalendarRange, CalendarOff, LogOut, MessageSquareText, Package, Puzzle, Search, Settings, ShieldCheck, Sparkles, Users, Wrench } from 'lucide'
import { pluginHref, type PluginAction, type PluginId, type PluginManifest, type PluginStatus } from '../../../../packages/contracts/plugins.ts'
import { roles, roleLabels, type Role, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { changePlugin, changePluginPolicy, loadPlugins } from '../../shared/api.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'
import { permissionOptions } from './permissions.ts'

const symbols = { 'account-manager': Users, 'skill-system': Sparkles, 'agent-system': Bot, 'instructions-system': ScrollText, 'system-settings': Settings, 'time-attendance': CalendarClock, 'roster-management': CalendarRange, 'knowledge-base': BookOpen,
  'postgres-ui': Database, 'mongodb-ui': Leaf, 'redis-ui': Zap, 'chromadb-ui': Boxes, 'leave-management': CalendarOff }
const pluginIcon = (plugin: PluginManifest, large = false) =>
  span({ className: 'plugin-icon ' + plugin.id + (large ? ' large' : '') }, icon(symbols[plugin.id], large ? 30 : 24))
const statusText = (plugin: PluginStatus) => !plugin.allowed ? 'ถูกจำกัดสิทธิ์' : plugin.enabled ? 'เปิดใช้งาน' : plugin.installed ? 'ปิดใช้งาน' : 'ยังไม่ติดตั้ง'
const embedded = () => document.documentElement.classList.contains('embedded')
// Inside a side-panel tab, plugin pages stay embedded; the chat opens in the main window.
const openPlugin = (id: PluginId) => {
  location.href = pluginHref(id) + (embedded() ? '&embed=1' : '')
}

export async function showPlugins(user: UserProfile, initial?: PluginId) {
  let data = await loadPlugins()
  let tab: 'discover' | 'installed' | 'permissions' = user.role === 'superadmin' && new URLSearchParams(location.search).get('plugins') === 'permissions' ? 'permissions' : 'discover'
  let selected = data.plugins.find(plugin => plugin.id === initial)?.id ?? data.plugins[0]?.id
  let query = '', notice = '', busy = false
  const drafts = new Map<PluginId, Role[]>()
  const draft = (plugin: PluginManifest & { allowedRoles: Role[] }) => drafts.get(plugin.id) ?? plugin.allowedRoles
  async function savePolicy(plugin: PluginManifest & { allowedRoles: Role[] }) {
    if (busy || user.role !== 'superadmin') return
    const allowed = roles.filter(role => draft(plugin).includes(role))
    if (roles.every(role => allowed.includes(role) === plugin.allowedRoles.includes(role))) {
      notice = 'ไม่มีการเปลี่ยนแปลงสิทธิ์'; paint(); return
    }
    busy = true; notice = ''; paint()
    try {
      data = await changePluginPolicy(plugin.id, allowed)
      drafts.delete(plugin.id)
      notice = 'บันทึกสิทธิ์ ' + plugin.name + ' แล้ว'
    } catch { notice = 'บันทึกสิทธิ์ ' + plugin.name + ' ไม่สำเร็จ กรุณาลองอีกครั้ง' }
    finally { busy = false; paint() }
  }
  function roleCheck(plugin: PluginManifest & { allowedRoles: Role[] }, option: ReturnType<typeof permissionOptions>[number], compact = false) {
    const { role, checked } = option
    const title = roleLabels[role] + ' — ' + plugin.name
    return label({ className: 'plugin-role-check', title },
      input({ type: 'checkbox', checked, disabled: busy, 'aria-label': title, onChange: (event: Event) => {
        if (busy) return
        const current = new Set(draft(plugin))
        if ((event.currentTarget as HTMLInputElement).checked) current.add(role)
        else current.delete(role)
        drafts.set(plugin.id, roles.filter(value => current.has(value)))
      } }),
      !compact && span(roleLabels[role]))
  }
  function policyEditor(plugin: PluginManifest & { allowedRoles: Role[] }) {
    return div({ className: 'plugin-permission-editor' },
      div({ className: 'plugin-permission-checks' }, permissionOptions(plugin, draft(plugin)).map(option => roleCheck(plugin, option))),
      button({ type: 'button', className: 'plugin-primary', disabled: busy, onClick: () => void savePolicy(plugin) }, 'บันทึกสิทธิ์'))
  }
  async function mutate(id: PluginId, operation: PluginAction) {
    if (busy) return
    busy = true; notice = ''; paint()
    try {
      data = await changePlugin(id, operation)
      notice = { install: 'ติดตั้ง Plugin แล้ว', enable: 'เปิดใช้งานแล้ว', disable: 'ปิดใช้งานแล้ว', uninstall: 'ถอนการติดตั้งแล้ว' }[operation]
    } catch { notice = 'เปลี่ยนสถานะไม่สำเร็จ กรุณาตรวจสิทธิ์และลองใหม่' }
    finally { busy = false; paint() }
  }
  const select = (id: PluginId) => { selected = id; notice = ''; paint() }
  function listing() {
    const needle = query.trim().toLowerCase()
    const items = data.plugins.filter(plugin => (tab !== 'installed' || plugin.installed) &&
      (!needle || [plugin.name, plugin.description, plugin.category, ...plugin.capabilities.map(item => item.name)].some(value => value.toLowerCase().includes(needle))))
    return div({ className: 'plugin-grid' }, items.length ? items.map(plugin =>
      button({ type: 'button', className: 'plugin-card' + (selected === plugin.id ? ' selected' : ''), onClick: () => select(plugin.id) },
        div({ className: 'plugin-card-top' }, pluginIcon(plugin), span({ className: 'plugin-status' + (plugin.enabled ? ' enabled' : '') }, plugin.enabled && icon(Check, 13), statusText(plugin))),
        h3(plugin.name), p(plugin.description),
        div({ className: 'plugin-card-meta' }, small(plugin.category), icon(ChevronRight, 16))))
      : div({ className: 'plugin-empty' }, icon(Package, 27), p('ไม่พบ Plugin ที่ตรงกับตัวกรอง')))
  }
  function details(plugin: PluginStatus) {
    return aside({ className: 'plugin-detail' },
      div({ className: 'plugin-detail-heading' }, pluginIcon(plugin, true), div(h2(plugin.name), small('The Senizens · v' + plugin.version))),
      p({ className: 'plugin-detail-description' }, plugin.description),
      div({ className: 'plugin-detail-actions' },
        !plugin.installed ? button({ type: 'button', className: 'plugin-primary', disabled: busy || !plugin.allowed, onClick: () => void mutate(plugin.id, 'install') }, 'ติดตั้ง Plugin')
          : [plugin.enabled
            ? button({ type: 'button', className: 'plugin-primary', disabled: busy, onClick: () => openPlugin(plugin.id) }, ['time-attendance', 'roster-management', 'leave-management'].includes(plugin.id) ? 'เปิด View' : 'เปิด Plugin', icon(ArrowUpRight, 16))
            : button({ type: 'button', className: 'plugin-primary', disabled: busy || !plugin.allowed, onClick: () => void mutate(plugin.id, 'enable') }, 'เปิดใช้งาน'),
          plugin.enabled && button({ type: 'button', className: 'chip', disabled: busy, onClick: () => void mutate(plugin.id, 'disable') }, 'ปิดใช้งาน'),
          button({ type: 'button', className: 'chip plugin-remove', disabled: busy, onClick: () => void mutate(plugin.id, 'uninstall') }, 'ถอนการติดตั้ง')]),
      !plugin.allowed && p({ className: 'plugin-warning' }, icon(CircleAlert, 16), 'Super Admin ยังไม่ได้เปิดสิทธิ์ให้ Role นี้'),
      div({ className: 'plugin-section' }, h3(icon(ShieldCheck, 18), ' สิทธิ์การเข้าถึง'), p(plugin.permission),
        user.role === 'superadmin' ? policyEditor(plugin) : div({ className: 'plugin-role-list' }, plugin.allowedRoles.map(role => span(roleLabels[role])))),
      div({ className: 'plugin-section' }, h3(icon(Wrench, 18), ' Capabilities'),
        plugin.capabilities.map(tool => div({ className: 'plugin-capability' }, div(strong(tool.name), small(tool.description)), span({ className: 'plugin-kind' }, tool.kind)))),
      div({ className: 'plugin-section plugin-footer-note' }, small('ถอนการติดตั้งจะไม่ลบบัญชี ข้อมูล OT หรือการตั้งค่าที่บันทึกไว้')))
  }
  function permissions() {
    return div({ className: 'plugin-permissions' },
      h2('สิทธิ์การใช้งาน Plugins'),
      p('เลือก Role ที่อนุญาตให้ใช้งาน Plugin แล้วบันทึกแต่ละรายการ สิทธิ์ข้อมูลและการแก้ไขยังแยกตามตำแหน่งงาน'),
      div({ className: 'plugin-permissions-table', tabindex: 0, 'aria-label': 'ตารางสิทธิ์ Plugins ทั้งหมด' },
        table(thead(tr(th({ scope: 'col' }, 'Plugin'), roles.map(role => th({ scope: 'col' }, roleLabels[role])), th({ scope: 'col' }, 'บันทึก'))),
          tbody(data.policies?.map(plugin => tr(
            th({ scope: 'row' }, div({ className: 'plugin-permission-name' }, pluginIcon(plugin), span(plugin.name))),
            permissionOptions(plugin, draft(plugin)).map(option => td(roleCheck(plugin, option, true))),
            td(button({ type: 'button', className: 'chip plugin-save-policy', disabled: busy, 'aria-label': 'บันทึกสิทธิ์ ' + plugin.name, onClick: () => void savePolicy(plugin) }, 'บันทึก')),
          )))),
      ),
    )
  }
  function paint() {
    const plugin = data.plugins.find(item => item.id === selected)
    const installed = data.plugins.filter(item => item.installed).length
    render('#app', div({ className: 'plugin-shell' },
      aside({ className: 'plugin-sidebar' }, brand(),
        div({ className: 'plugin-nav' },
          action('nav-link', 'บทสนทนา', () => { location.href = '/' }, icon(MessageSquareText), 'บทสนทนา'),
          action('nav-link active', 'Plugins', () => { tab = 'discover'; paint() }, icon(Puzzle), 'Plugins')),
        div({ className: 'profile' }, span({ className: 'avatar' }, user.name.slice(0, 2)), div(strong(user.name), small(roleLabels[user.role])),
          action('square', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 18)))),
      main({ className: 'plugin-main' },
        div({ className: 'plugin-page-header' }, div(h1('Plugins'), p('เพิ่มความสามารถและเครื่องมือให้ Personal AI Agent')),
          tab !== 'permissions' && div({ className: 'plugin-search' }, icon(Search, 20), input({ type: 'search', 'aria-label': 'ค้นหา Plugins', placeholder: 'ค้นหา Plugins', value: query,
            onInput: (event: Event) => { query = (event.target as HTMLInputElement).value; if (tab !== 'permissions') render('#plugin-list', listing()) } }))),
        div({ className: 'plugin-tabs', role: 'tablist' },
          action('plugin-tab' + (tab === 'discover' ? ' active' : ''), 'ค้นพบ Plugins', () => { tab = 'discover'; paint() }, 'ค้นพบ'),
          action('plugin-tab' + (tab === 'installed' ? ' active' : ''), 'Plugins ที่ติดตั้ง', () => { tab = 'installed'; paint() }, 'ติดตั้งแล้ว ', span({ className: 'plugin-tab-count' }, installed)),
          user.role === 'superadmin' && action('plugin-tab' + (tab === 'permissions' ? ' active' : ''), 'กำหนดสิทธิ์ Plugins', () => { tab = 'permissions'; paint() }, 'สิทธิ์ตาม Role')),
        notice && p({ className: 'plugin-notice', role: 'status' }, notice),
        tab === 'permissions' ? permissions() : div({ className: 'plugin-content' },
          div({ className: 'plugin-directory' }, div({ className: 'plugin-list-heading' }, h2(tab === 'installed' ? 'Plugins ของคุณ' : 'Plugins ภายในองค์กร'),
            small('Built-in · The Senizens')), div({ id: 'plugin-list' }, listing())),
          plugin && details(plugin))),
    ))
  }
  paint()
}
