// 回归：未定制钩子的模块保持原有通用流转。
import './shim'
import { createEntry, runAction } from '@/api/local-service'
import { refreshRows, saveRows } from '@/data/local-store'

let failures = 0
function check(label: string, cond: boolean, detail?: unknown) {
  if (cond) console.log(`  ok  ${label}`)
  else { failures += 1; console.log(`FAIL  ${label}${detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`) }
}

saveRows('mission', [])
const res = createEntry('mission', { 任务编号: 'M1', 报警时间: '2026-12-06', 事故类型: '火警', 事发地点: 'x', 负责人: 'y', 附注: '' })
check('通用模块登记成功', res.ok, res.message)
const id = Number(refreshRows('mission')[0].id)
check('通用模块提交确认', runAction('mission', id, '提交确认').ok)
check('通用模块任务确认', runAction('mission', id, '任务确认').ok)
check('通用模块状态已确认', refreshRows('mission')[0].status === '已确认')
check('通用模块撤回记录', runAction('mission', id, '撤回记录').ok)
check('通用模块状态已撤回', refreshRows('mission')[0].status === '已撤回')
check('未登记动作仍报错', !runAction('mission', id, '不存在动作').ok)

if (failures > 0) process.exit(1)
console.log('通用模块回归通过')
