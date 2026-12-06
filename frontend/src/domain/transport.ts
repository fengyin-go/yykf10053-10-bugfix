import type { EntryRow } from '@/data/types'
import {
  CASUALTY_MODULE,
  CONFIRMED_STATUS,
  verifyConfirmedIdentity,
  type IdentityVerdict,
} from './casualty-identity'
import type { ActionContext, ActionEffect, GuardResult } from './hooks'
import {
  SIGNOFF_BASIS,
  buildSignoffClearPatch,
  buildSignoffPatch,
  signoffCasualtyOf,
  signoffSourcesOf,
  withTransportHint,
} from './transport-signoff'

export const MODULE = 'transport'
export const ENTITY = '转运'
export const NAME = '转运记录'
export const OPERATION_TERM = '转运确认'
export const FIELDS = ['转运编号', '伤员编号', '目的地院', '到达时间', '负责人', '附注']
export const REQUIRED_FIELDS = ['转运编号', '伤员编号', '目的地院']
export const STATUS_ORDER = ['草稿', '待确认', '待重核', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  转运确认: '已确认',
  提交确认: '待确认',
  转待重核: '待重核',
  撤回记录: '已撤回',
}

const ST_ACCEPTED = '待确认'
const ST_RECHECK = '待重核'
const ST_SIGNED = '已确认'

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 本单已取得的受理凭据（受理号）。空串表示尚未通过身份核验。 */
function acceptanceNoOf(row: EntryRow): string {
  return String(row['受理号'] ?? '').trim()
}

/** 受理号按转运编号确定性生成：同一笔转运重复受理只会得到同一个号。 */
function newAcceptanceNo(row: EntryRow): string {
  return `SL-${String(row['转运编号'] ?? '').trim()}`
}

function identityBlockText(verdict: Extract<IdentityVerdict, { ok: false }>, casualtyNo: string): string {
  if (verdict.reason === 'missing') {
    return `伤员编号 ${casualtyNo} 没有伤员登记`
  }
  return `伤员 ${casualtyNo} 的登记当前状态「${verdict.status ?? '未知'}」，未完成伤员确认`
}

/**
 * 提交确认 = 交接受理：先过已确认身份核验，通过才发出受理号。
 * 不存在或已撤回的伤员登记一律不受理，转运只能停在草稿。
 */
function guardSubmit(row: EntryRow, ctx: ActionContext): GuardResult {
  const transportNo = String(row['转运编号'] ?? '')
  if (row.status === ST_ACCEPTED && acceptanceNoOf(row)) {
    return {
      allow: true,
      noop: true,
      message: `转运 ${transportNo} 已受理（受理号 ${acceptanceNoOf(row)}），重复提交只生效一次，未重复写入`,
    }
  }
  if (row.status === ST_SIGNED) {
    return {
      allow: true,
      noop: true,
      message: `转运 ${transportNo} 已完成签收，受理早已生效，重复提交不再写入`,
    }
  }
  const casualtyNo = String(row['伤员编号'] ?? '').trim()
  const verdict = verifyConfirmedIdentity(ctx.rowsOf(CASUALTY_MODULE), casualtyNo)
  if (!verdict.ok) {
    return {
      allow: false,
      message: `${identityBlockText(verdict, casualtyNo)}，转运不能受理，只能停在草稿`,
    }
  }
  const acceptanceNo = acceptanceNoOf(row) || newAcceptanceNo(row)
  return {
    allow: true,
    patch: {
      受理号: acceptanceNo,
      核验时间: new Date().toISOString(),
      核验时伤员状态: CONFIRMED_STATUS,
    },
    notice: `身份核验通过，已发出受理号 ${acceptanceNo}`,
  }
}

/**
 * 转运确认 = 签收：要么伤员登记当前仍有效，要么本单在伤员撤回前已取得受理凭据。
 * 两头都不占的（孤立转运）不能升为已签收；已签收的重复提交只生效一次。
 */
function guardSignoff(row: EntryRow, ctx: ActionContext): GuardResult {
  const transportNo = String(row['转运编号'] ?? '')
  if (row.status === ST_SIGNED) {
    return {
      allow: true,
      noop: true,
      message: `转运 ${transportNo} 已完成签收，重复提交只生效一次，未重复写入`,
    }
  }
  const casualtyNo = String(row['伤员编号'] ?? '').trim()
  const verdict = verifyConfirmedIdentity(ctx.rowsOf(CASUALTY_MODULE), casualtyNo)
  const now = new Date().toISOString()
  if (verdict.ok) {
    const patch: Record<string, string> = {
      签收依据: SIGNOFF_BASIS.current,
      签收时间: now,
    }
    if (!acceptanceNoOf(row)) {
      patch['受理号'] = newAcceptanceNo(row)
      patch['核验时间'] = now
      patch['核验时伤员状态'] = CONFIRMED_STATUS
    }
    return { allow: true, patch }
  }
  if (acceptanceNoOf(row)) {
    return {
      allow: true,
      patch: {
        签收依据: SIGNOFF_BASIS.credential,
        签收时间: now,
      },
      notice: `${identityBlockText(verdict, casualtyNo)}，依据原受理凭据 ${acceptanceNoOf(row)} 完成签收，原核验事实保留`,
    }
  }
  return {
    allow: false,
    message: `${identityBlockText(verdict, casualtyNo)}，本笔转运也未取得受理凭据，不能升为已签收`,
  }
}

/** 转待重核：只对已受理（待确认）的转运开放，原受理凭据与核验事实保留。 */
function guardRecheck(row: EntryRow): GuardResult {
  if (row.status === ST_ACCEPTED) {
    return {
      allow: true,
      notice: '已转待重核，原受理凭据与核验事实保留，之后仍可继续签收',
    }
  }
  if (row.status === ST_RECHECK) {
    return {
      allow: true,
      noop: true,
      message: `转运 ${String(row['转运编号'] ?? '')} 已在待重核，重复提交不再写入`,
    }
  }
  return {
    allow: false,
    message: `只有已受理（待确认）的转运才能转待重核，当前状态「${String(row.status ?? '')}」`,
  }
}

export function guardAction(action: string, row: EntryRow, ctx: ActionContext): GuardResult | null {
  if (action === '提交确认') return guardSubmit(row, ctx)
  if (action === '转运确认') return guardSignoff(row, ctx)
  if (action === '转待重核') return guardRecheck(row)
  return null
}

export function afterAction(action: string, row: EntryRow, ctx: ActionContext): ActionEffect[] {
  const effects: ActionEffect[] = []
  if (action === '转运确认') {
    // 转运确认结果回写伤员登记台账：台账可按签收转运编号回查实际来源。
    const casualty = signoffCasualtyOf(ctx.rowsOf(CASUALTY_MODULE), String(row['伤员编号'] ?? ''))
    if (casualty) {
      effects.push({ module: CASUALTY_MODULE, id: Number(casualty.id), patch: buildSignoffPatch(row) })
    }
    // 签收完成，摘掉本单上的转运提示。
    effects.push({
      module: MODULE,
      id: Number(row.id),
      patch: { 附注: withTransportHint(row['附注'], null) },
    })
  }
  if (action === '撤回记录') {
    // 本单撤回后，伤员台账上来源于本单的签收一并清除，不残留无来源签收。
    for (const casualty of signoffSourcesOf(ctx.rowsOf(CASUALTY_MODULE), String(row['转运编号'] ?? ''))) {
      effects.push({ module: CASUALTY_MODULE, id: Number(casualty.id), patch: buildSignoffClearPatch() })
    }
    effects.push({
      module: MODULE,
      id: Number(row.id),
      patch: { 附注: withTransportHint(row['附注'], null) },
    })
  }
  if (action === '提交确认') {
    // 重新受理成功，摘掉旧的转运提示。
    effects.push({
      module: MODULE,
      id: Number(row.id),
      patch: { 附注: withTransportHint(row['附注'], null) },
    })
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
