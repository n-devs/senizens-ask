import { div, h2, p, small } from '@elitjs/el'
import { RefreshCw, Sparkles, TriangleAlert } from 'lucide'
import { action, icon } from '../../shared/ui.ts'
import type { Store } from './store.ts'

const hint = 'พิมพ์ /ot-web ใน Qwen Code เพื่อสร้างบทวิเคราะห์ แล้วกดรีเฟรช'

function created(value: string) {
  return new Date(value).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })
}

// Model output is shown as plain text nodes only, never as HTML.
export function analysis(store: Store, full = false) {
  const { analysis: item } = store.state.value
  const loading = item === undefined
  const header = div(
    { className: 'row' },
    !full && h2(icon(Sparkles, 17), 'บทวิเคราะห์จาก Qwen Code'),
    action(
      'square refresh',
      'รีเฟรชบทวิเคราะห์',
      () => void store.refreshAnalysis(),
      icon(RefreshCw, full ? 19 : 16),
    ),
  )
  let body
  if (loading) body = p({ className: 'muted' }, 'กำลังโหลดบทวิเคราะห์…')
  else if (item === 'error') body = p({ className: 'muted' }, 'โหลดบทวิเคราะห์ไม่ได้ ลองรีเฟรชอีกครั้ง')
  else if (item.status === 'none') body = p({ className: 'muted' }, 'ยังไม่มีบทวิเคราะห์ ' + hint)
  else if (item.status === 'invalid')
    body = p({ className: 'muted' }, 'ไฟล์บทวิเคราะห์ไม่ถูกรูปแบบ ' + hint)
  else
    body = div(
      small('สร้างเมื่อ ' + created(item.createdAt!)),
      item.status === 'stale' &&
        p(
          { className: 'stale' },
          icon(TriangleAlert, 15),
          'ข้อมูลเปลี่ยนหลังสร้างบทวิเคราะห์นี้ ' + hint,
        ),
      p({ className: 'analysis-text' + (full ? '' : ' clamp') }, item.text!),
      !full && action('chip', 'อ่านบทวิเคราะห์ทั้งหมด', () => store.panel('analysis'), 'อ่านทั้งหมด'),
      small(
        { className: 'muted' },
        'AI เขียนจากยอดรวมรายแผนก ไม่มีข้อมูลรายบุคคล ตรวจตัวเลขกับตารางก่อนใช้',
      ),
    )
  return div({ className: full ? 'analysis-full' : 'source-card analysis-card', 'aria-busy': String(loading) }, header, body)
}

export const analysisLink = (store: Store) =>
  action(
    'nav-link',
    'บทวิเคราะห์ AI',
    () => store.panel('analysis'),
    icon(Sparkles),
    'บทวิเคราะห์ AI',
  )
