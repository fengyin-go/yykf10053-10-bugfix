import type { EntryRow } from '@/data/types'

/**
 * 领域动作钩子：状态流转仍由 local-service 统一落盘，
 * 模块自己的动作规则（拦截、幂等、附带字段、跨模块回写）在这里声明。
 */

/** 跨模块只读上下文，由 local-service 提供。 */
export interface ActionContext {
  module: string
  rowsOf(moduleKey: string): EntryRow[]
}

/** 动作守卫结果。 */
export interface GuardResult {
  /** false 表示拦截本次动作 */
  allow: boolean
  /** 拦截原因或幂等提示 */
  message?: string
  /** 幂等空操作：直接按成功返回，不再落盘（重复提交只生效一次） */
  noop?: boolean
  /** 放行时合并进本行的附加字段（受理号、核验事实等） */
  patch?: Record<string, string | number | boolean>
  /** 放行后追加在成功回执上的说明 */
  notice?: string
}

/** 跨模块回写效果，由 local-service 统一落盘。 */
export interface ActionEffect {
  module: string
  id: number
  patch: Record<string, string | number | boolean>
}
