import type { EntryRow } from '@/data/types'

/**
 * 已确认身份核验规则：转运列表与伤员工作台共用这一份。
 * 任何一边要判断「伤员身份是否已确认」都走这里的同一个函数，
 * 不允许两处各写各的口径。
 */
export const CASUALTY_MODULE = 'casualty'
export const CASUALTY_ID_FIELD = '伤员编号'
export const CONFIRMED_STATUS = '已确认'
export const WITHDRAWN_STATUS = '已撤回'

export type IdentityVerdict =
  | { ok: true; casualty: EntryRow }
  | { ok: false; reason: 'missing' | 'unconfirmed'; casualty: EntryRow | null; status: string | null }

/** 按伤员编号找出所有登记（按 id 升序，保证两处看到的是同一条）。 */
export function matchCasualties(casualtyRows: EntryRow[], casualtyNo: string): EntryRow[] {
  const no = casualtyNo.trim()
  if (!no) return []
  return casualtyRows
    .filter((row) => String(row[CASUALTY_ID_FIELD] ?? '').trim() === no)
    .sort((a, b) => Number(a.id) - Number(b.id))
}

/**
 * 已确认身份核验：存在伤员编号一致、且状态为「已确认」的登记才算通过。
 * 草稿、待确认、已撤回都不算有效身份；查无登记同样不通过。
 */
export function verifyConfirmedIdentity(casualtyRows: EntryRow[], casualtyNo: string): IdentityVerdict {
  const matches = matchCasualties(casualtyRows, casualtyNo)
  const confirmed = matches.find((row) => row.status === CONFIRMED_STATUS)
  if (confirmed) {
    return { ok: true, casualty: confirmed }
  }
  if (matches.length === 0) {
    return { ok: false, reason: 'missing', casualty: null, status: null }
  }
  const head = matches[0]
  return { ok: false, reason: 'unconfirmed', casualty: head, status: String(head.status ?? '') }
}
