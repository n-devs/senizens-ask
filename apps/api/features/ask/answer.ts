import { dayLabel, monthLabel, numberText as num, prompts } from '../../../../packages/contracts/ask.ts'
import type { Answer, AskRequest, Context } from '../../../../packages/contracts/ask.ts'
import type { Dataset } from '../../../../packages/attendance/model.ts'
import { evidence, group, leaveSummary, metrics, total } from './analyze.ts'
import { interpret } from './interpret.ts'
import { bars, kpi, otCards, type CalculatedAnswer } from './card-data.ts'

const { overview, people, days, compare, leave, target, method, cover: holidays } = prompts

function help(db: Dataset, context: Context, title: string): Answer {
  return {
    title,
    context,
    summary:
      'ข้อมูลครอบคลุม ' +
      db.catalog.months.map((m) => monthLabel(m, true)).join(' และ ') +
      ' ถามเป็นชั่วโมงตามแผนก วันที่ หรือรหัสพนักงานได้ เช่น “T007 วันที่ 10 พ.ย. มี OT กี่ชั่วโมง”',
    suggestions: [overview, compare, method],
  }
}

function departments({ rows, before }: ReturnType<typeof metrics>) {
  const past = new Map(group(before, 'department'))
  return group(rows, 'department').map(([name, current]) => {
    const old = past.get(name) ?? 0
    return { name, current, old, delta: current - old }
  })
}

export function answer(db: Dataset, request: AskRequest, notes: string[] = [], locked?: Pick<Context, 'department' | 'employee'>): CalculatedAnswer {
  const mine = /แผนก(?:ที่(?:ฉัน|ผม|เรา)ดูแล|(?:ของ)?(?:ฉัน|ผม|เรา))/
  if (mine.test(request.question) && !db.catalog.departments.some((d) => request.question.includes(d))) {
    if (locked?.department) request = { ...request, question: request.question.replace(mine, 'แผนก' + locked.department) }
    else {
    // Only use an unambiguous user note. Never use an AI-generated department or an old total.
    const departments = notes.map((note) => db.catalog.departments.filter((d) => note.includes(d)))
    const match = departments.findLast((names) => names.length > 0)
    if (match?.length !== 1) return help(db, request.context, 'กรุณาระบุชื่อแผนกที่คุณดูแล')
    request = { ...request, question: request.question.replace(mine, 'แผนก' + match[0]) }
    }
  }
  const parsed = interpret(db, request)
  if (!parsed.scope) return { ...help(db, request.context, parsed.error), clarify: parsed.clarify }
  const { intent, scope, target: percent } = parsed
  if (locked) Object.assign(scope, locked)
  if (intent === 'method') {
    return {
      context: scope,
      title: 'นับ OT ตามวันที่เริ่มเวร',
      summary:
        'กะ D 07:00–19:00 กะ N 19:00–07:00 วันถัดไป และกะ M 08:00–17:00 นับเฉพาะเวลาหลังจบกะ ปัดลงครั้งละ 30 นาที ไม่นับเวลาเข้าก่อน',
      advice:
        'วัน OFF นับจากเวลาเริ่มกะถึงเวลาสแกนออก หักพัก 1 ชั่วโมง แล้วปัดลงครึ่งชั่วโมง เช่น 07:00 ถึง 19:08 ได้ 11 ชั่วโมง',
      suggestions: [holidays, compare],
    }
  }
  let result = metrics(db, scope)
  if (intent === 'rank') {
    scope.department = departments(result).sort((a, b) => b.delta - a.delta)[0]?.name
    result = metrics(db, scope)
  }
  const { rows, cover, hours, subject, when, chart, change, previous, delta } = result
  const base = { context: scope }
  const withDetails = () => ({ ...base, evidence: evidence(rows) })
  const amount = num(hours) + ' ชั่วโมง'
  const heading = subject + ' · ' + when
  if (intent === 'compare') {
    const ranked = departments(result)
    return {
      ...withDetails(),
      cardSources: [...otCards(result), bars('departments', 'OT ตามแผนก', ranked.map((r) => ({ label: r.name, value: r.current })))],
      title: when + ' รวม ' + amount,
      summary: ranked[0]
        ? 'แผนกที่มี OT สูงสุดคือ' + ranked[0].name + ' รวม ' + num(ranked[0].current) + ' ชั่วโมง'
        : 'ไม่มีเวรที่ตรวจสอบได้ในช่วงนี้',
      table: {
        columns: [
          'แผนก',
          ...(previous ? [monthLabel(previous)] : []),
          monthLabel(scope.month),
          ...(previous ? ['ผลต่าง'] : []),
        ],
        rows: ranked.map((r) => [
          r.name,
          ...(previous ? [num(r.old)] : []),
          num(r.current),
          ...(previous ? [(r.delta > 0 ? '+' : '') + num(r.delta)] : []),
        ]),
      },
      suggestions: ranked.map((r) => 'ดู OT ' + r.name),
    }
  }
  if (!rows.length && intent !== 'leave') return help(db, scope, 'ไม่พบเวรที่ตรวจสอบได้ในช่วงนี้')
  if (intent === 'people' || intent === 'days') {
    const daily = intent === 'days'
    const list = group(rows, daily ? 'date' : 'id').filter(([, n]) => n > 0)
    const label = (s: string) => (daily ? dayLabel(s) : s)
    const max = list[0]?.[1] ?? 0
    const leaders = list.filter(([, n]) => n === max).map(([s]) => label(s))
    return {
      ...withDetails(),
      cardSources: [kpi('peak-ot', daily ? 'OT สูงสุดต่อวัน' : 'OT สูงสุดต่อคน', max), ...otCards(result),
        ...(daily ? [bars('daily-ot', 'วันที่มี OT สูงสุด', list.map(([s, n]) => ({ label: label(s), value: n })))] : [])],
      title: heading,
      summary: max ? leaders.join(' · ') + ' มี OT สูงสุด ' + num(max) + ' ชั่วโมง' : 'ไม่พบ OT',
      table: max
        ? {
            columns: [daily ? 'วันที่' : 'รหัส', 'OT (ชม.)'],
            rows: list.map(([s, n]) => [label(s), num(n)]),
          }
        : undefined,
      suggestions: [daily ? people : days, holidays, compare],
    }
  }
  if (intent === 'target' && percent) {
    const reduction = Math.ceil((hours * percent) / 50) / 2
    return {
      ...withDetails(),
      cardSources: [kpi('reduce-ot', 'ชั่วโมงที่ต้องลด', reduction), kpi('target-ot', 'OT เป้าหมาย', hours - reduction), ...otCards(result)],
      title: 'ต้องลดอย่างน้อย ' + num(reduction) + ' ชั่วโมง',
      summary:
        heading +
        ' มี OT ' +
        amount +
        ' หากลด ' +
        num(percent) +
        '% จะเหลือได้ไม่เกิน ' +
        num(hours - reduction) +
        ' ชั่วโมง เมื่อปรับเป้าหมายตามหน่วยครึ่งชั่วโมง',
      advice: 'นี่เป็นเป้าหมายจำลอง ควรตรวจจำนวนคนที่ต้องใช้ในแต่ละกะกับหัวหน้างานก่อนจัดเวรใหม่',
      suggestions: [days, people, holidays],
    }
  }
  const absence = leaveSummary(db, scope, cover)
  const overlap = absence.overlap.length
  const caveat = 'เวลาเข้าออกกับใบลายังยืนยันไม่ได้ว่าใครเข้าแทนใคร ควรตรวจใบสลับเวรกับหัวหน้างาน'
  if (intent === 'leave') {
    return {
      ...base,
      cardSources: [kpi('leave-staff', 'พนักงานที่ลา', absence.staff, 'คน'),
        kpi('leave-shifts', 'เวรที่ตรงกับวันลา', absence.planned, 'เวร'), kpi('overlap', 'เวรวันหยุดตรงช่วงลา', overlap, 'เวร')],
      title: heading + ' มีผู้ลา ' + absence.staff + ' คน',
      summary:
        'มี ' +
        absence.planned +
        ' เวรตามตารางที่ตรงกับวันลา พบเวรวันหยุดในแผนกเดียวกันตรงช่วงลา ' +
        overlap +
        ' เวร',
      table: absence.staff ? absence.table : undefined,
      evidence: evidence(absence.overlap),
      advice: caveat,
      suggestions: [holidays, days, compare],
    }
  }
  const coverHours = total(cover)
  const coverText = num(coverHours) + ' ชั่วโมงมาจากการเข้าเวรวันหยุด ' + cover.length + ' เวร'
  if (intent === 'cover') {
    const shifts = ['D', 'N', 'M'].map(
      (shift) => [shift, cover.filter((row) => row.shift === shift).length] as const,
    )
    const detail = shifts
      .filter(([, n]) => n)
      .map(([s, n]) => 'กะ ' + s + ' จำนวน ' + n + ' เวร')
      .join(' และ ')
    return {
      ...base,
      cardSources: [kpi('cover-ot', 'OT วันหยุด', coverHours), kpi('cover-shifts', 'เข้าเวรวันหยุด', cover.length, 'เวร'),
        kpi('cover-staff', 'พนักงานเข้าเวรวันหยุด', new Set(cover.map((row) => row.id)).size, 'คน')],
      title: heading + ' · วันหยุด ' + num(coverHours) + ' ชั่วโมง',
      summary: cover.length
        ? 'พนักงาน ' +
          new Set(cover.map((r) => r.id)).size +
          ' คน เข้าเวรวันหยุด ' +
          cover.length +
          ' เวร แบ่งเป็น' +
          detail
        : 'ไม่พบการเข้าเวรในวันที่ระบุ OFF',
      table: cover.length ? evidence(cover) : undefined,
      advice: cover.length ? caveat : undefined,
      suggestions: [leave, days, method],
    }
  }
  const highlight = intent === 'rank' && previous && delta > 0
  const title = highlight ? subject + ' มี OT เพิ่มขึ้นมากที่สุด' : heading + ' มี OT ' + amount
  const timing = overlap === cover.length ? 'ทุกเวร' : overlap + ' เวร'
  const summary = cover.length
    ? coverText +
      (overlap
        ? ' ' + timing + 'ตรงกับช่วงที่มีพนักงานลาในแผนกเดียวกัน (' + absence.staff + ' คนในช่วงที่เลือก)'
        : '') +
      (hours > coverHours ? ' อีก ' + num(hours - coverHours) + ' ชั่วโมงเป็น OT หลังเลิกเวร' : '')
    : 'ทั้งหมดเป็น OT หลังเลิกเวรปกติ ไม่พบการเข้าเวรในวันหยุดตามตาราง'
  return {
    ...base,
    cardSources: [...otCards(result), kpi('cover-ot', 'OT วันหยุด', coverHours), kpi('cover-shifts', 'เข้าเวรวันหยุด', cover.length, 'เวร'),
      kpi('after-shift', 'OT หลังเลิกเวร', hours - coverHours), kpi('overlap', 'เวรวันหยุดตรงช่วงลา', overlap, 'เวร')],
    title,
    chart,
    change,
    summary: hours ? summary : 'ไม่พบ OT จากเวรที่ตรวจสอบได้',
    advice: cover.length
      ? 'ตรวจใบสลับเวรกับหัวหน้างาน แล้วจัดคนสำรองทั้งกะกลางวันและกลางคืนในช่วงที่มีคนลาพร้อมกัน'
      : hours
        ? 'ตรวจวันที่เลิกงานช้าและการส่งต่อเวร เพื่อหาสาเหตุก่อนปรับตารางงาน'
        : undefined,
    evidence: evidence(cover.length ? cover : rows),
    suggestions: cover.length ? [leave, target, compare] : [people, days, compare],
  }
}
