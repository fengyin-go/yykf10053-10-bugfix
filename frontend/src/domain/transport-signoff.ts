import type { EntryRow } from '@/data/types'
import { CONFIRMED_STATUS, matchCasualties } from './casualty-identity'

/**
 * 转运签收回写规则：转运待办与伤员台账共用同一组字段。
 * 伤员台账按「签收转运编号」回查实际来源，转运单按「伤员编号」回查签收对象，
 * 两边对得上、不残留无来源签收、不重复显示同一伤员。
 */

/** 签收依据：当前有效登记 = 签收时伤员登记仍有效；原受理凭据 = 凭撤回前已发出的受理号完成。 */
export const SIGNOFF_BASIS = {
  current: '当前有效登记',
  credential: '原受理凭据',
} as const

/** 回写到伤员台账「转运状态」的一句话：带出来源转运单与目的地院。 */
export function signoffSummary(transportNo: string, destination: string): string {
  return `已签收·${transportNo}→${destination}`
}

/** 转运确认成功后回写到伤员台账的字段包。 */
export function buildSignoffPatch(transport: EntryRow): Record<string, string> {
  const transportNo = String(transport['转运编号'] ?? '')
  const destination = String(transport['目的地院'] ?? '')
  return {
    转运状态: signoffSummary(transportNo, destination),
    签收转运编号: transportNo,
    签收目的地院: destination,
    签收受理号: String(transport['受理号'] ?? ''),
    签收依据: String(transport['签收依据'] ?? ''),
    签收时间: String(transport['签收时间'] ?? ''),
  }
}

/** 清除伤员台账上来源于某笔转运的签收（转运撤回时调用，避免残留无来源签收）。 */
export function buildSignoffClearPatch(): Record<string, string> {
  return {
    转运状态: '',
    签收转运编号: '',
    签收目的地院: '',
    签收受理号: '',
    签收依据: '',
    签收时间: '',
  }
}

/** 伤员台账上来源于本转运单的签收行：签收转运编号与本单编号一致的那些行。 */
export function signoffSourcesOf(casualtyRows: EntryRow[], transportNo: string): EntryRow[] {
  const no = transportNo.trim()
  if (!no) return []
  return casualtyRows.filter((row) => String(row['签收转运编号'] ?? '').trim() === no)
}

/** 签收回写对象：与转运单伤员编号一致的台账行（优先已确认那一条，查无则 null）。 */
export function signoffCasualtyOf(casualtyRows: EntryRow[], casualtyNo: string): EntryRow | null {
  const matches = matchCasualties(casualtyRows, casualtyNo)
  if (matches.length === 0) return null
  return matches.find((row) => row.status === CONFIRMED_STATUS) ?? matches[0]
}

const HINT_MARK = '[转运提示]'

/**
 * 在附注里维护一段转运员可查看的提示：先摘掉旧提示再挂新提示，
 * 传 null 表示只摘除。重复执行结果一致，不会越挂越多。
 */
export function withTransportHint(note: unknown, hint: string | null): string {
  const text = String(note ?? '')
  const cut = text.indexOf(HINT_MARK)
  const base = (cut >= 0 ? text.slice(0, cut) : text).replace(/[；;\s]+$/, '')
  if (!hint) return base
  return base ? `${base}；${HINT_MARK}${hint}` : `${HINT_MARK}${hint}`
}
