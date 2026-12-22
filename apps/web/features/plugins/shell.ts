import { aside, div, small, span, strong } from '@elitjs/el'
import { LogOut, MessageSquareText, Puzzle } from 'lucide'
import { roleLabels, type UserProfile } from '../../../../packages/contracts/auth.ts'
import { pluginsHref } from '../../../../packages/contracts/plugins.ts'
import { action, brand, icon } from '../../shared/ui.ts'
import { signOut } from '../auth/login.ts'

// Shared page chrome for full-page plugin views (Skill System, Agent System…):
// brand, back-navigation and the signed-in profile.
export function pluginSidebar(user: UserProfile) {
  return aside({ className: 'plugin-sidebar' }, brand(),
    div({ className: 'plugin-nav' },
      action('nav-link', 'บทสนทนา', () => { location.href = '/' }, icon(MessageSquareText), 'บทสนทนา'),
      action('nav-link', 'Plugins', () => { location.href = pluginsHref }, icon(Puzzle), 'Plugins')),
    div({ className: 'profile' }, span({ className: 'avatar' }, user.name.slice(0, 2)), div(strong(user.name), small(roleLabels[user.role])),
      action('square', 'ออกจากระบบ', () => void signOut(), icon(LogOut, 18))))
}
