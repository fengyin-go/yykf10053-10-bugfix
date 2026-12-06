import type { EntryRow } from '@/data/types'
import {
  CASUALTY_ID_FIELD,
  CONFIRMED_STATUS,
  matchCasualties,
} from './casualty-identity'
import type { ActionContext, ActionEffect, GuardResult } from './hooks'
import { withTransportHint } from './transport-signoff'

export const MODULE = 'casualty'
export const ENTITY = '伤员'
export const NAME = '伤员登记'
export const OPERATION_TERM = '伤员确认'
export const FIELDS = ['伤员编号', '伤情等级', '初步处置', '转运状态', '负责人', '附注']
export const REQUIRED_FIELDS = ['伤员编号', '伤情等级', '初步处置']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = { 伤员确认: '已确认', 提交确认: '待确认', 撤回记录: '已撤回' }

const TRANSPORT_MODULE = 'transport'

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 本伤员名下的在途转运单（按伤员编号对齐，与转运列表同一口径）。 */
function linkedTransports(ctx: ActionContext, casualtyNo: string): EntryRow[] {
  const no = casualtyNo.trim()
  if (!no) return []
  return ctx
    .rowsOf(TRANSPORT_MODULE)
    .filter((row) => String(row['伤员编号'] ?? '').trim() === no)
}

export function guardAction(action: string, row: EntryRow, ctx: ActionContext): GuardResult | null {
  if (action !== '伤员确认') return null
  // 同一伤员编号只允许一条已确认登记，转运待办与伤员台账才不会重复显示同一伤员。
  const no = String(row[CASUALTY_ID_FIELD] ?? '').trim()
  const duplicate = matchCasualties(ctx.rowsOf(MODULE), no).find(
    (other) => Number(other.id) !== Number(row.id) && other.status === CONFIRMED_STATUS,
  )
  if (duplicate) {
    return {
      allow: false,
      message: `伤员编号 ${no} 已存在一条已确认登记（#${String(duplicate.id)}），不得重复确认同一伤员`,
    }
  }
  return null
}

export function afterAction(action: string, row: EntryRow, ctx: ActionContext): ActionEffect[] {
  const no = String(row[CASUALTY_ID_FIELD] ?? '').trim()
  const effects: ActionEffect[] = []
  if (action === '撤回记录') {
    // 伤员撤回后，给名下在途转运单挂上转运员可查看的提示：
    // 撤回前已受理的仍可凭原受理完成交接或转待重核；未受理的只能停在原地。
    for (const transport of linkedTransports(ctx, no)) {
      const acceptanceNo = String(transport['受理号'] ?? '').trim()
      let hint: string | null = null
      if (transport.status === '待确认' || transport.status === '待重核') {
        hint = acceptanceNo
          ? `伤员登记已撤回，可凭原受理${acceptanceNo}完成签收，或转待重核`
          : '伤员登记已撤回，需伤员重新确认后方可受理签收'
      } else if (transport.status === '草稿') {
        hint = '伤员登记已撤回，需伤员重新确认后方可受理'
      }
      if (hint) {
        effects.push({
          module: TRANSPORT_MODULE,
          id: Number(transport.id),
          patch: { 附注: withTransportHint(transport['附注'], hint) },
        })
      }
    }
  }
  if (action === '伤员确认') {
    // 伤员恢复有效（含补录后确认），名下转运单上的撤回提示摘掉，可继续办理。
    for (const transport of linkedTransports(ctx, no)) {
      if (String(transport['附注'] ?? '').includes('[转运提示]')) {
        effects.push({
          module: TRANSPORT_MODULE,
          id: Number(transport.id),
          patch: { 附注: withTransportHint(transport['附注'], null) },
        })
      }
    }
  }
  return effects
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
