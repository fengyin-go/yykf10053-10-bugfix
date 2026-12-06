// 转运↔伤员 联动规则冒烟测试：覆盖需求里的全部场景。
import './shim'
import { createEntry, runAction } from '@/api/local-service'
import { refreshRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

let failures = 0
let checks = 0

function check(label: string, cond: boolean, detail?: unknown) {
  checks += 1
  if (cond) {
    console.log(`  ok  ${label}`)
  } else {
    failures += 1
    console.log(`FAIL  ${label}${detail === undefined ? '' : ` -> ${JSON.stringify(detail)}`}`)
  }
}

/** 场景从空白台账开始。 */
function blank() {
  saveRows('casualty', [])
  saveRows('transport', [])
}

function row(module: string, id: number): EntryRow {
  const found = refreshRows(module).find((r) => Number(r.id) === id)
  if (!found) throw new Error(`row ${module}#${id} missing`)
  return found
}

function findBy(module: string, field: string, value: string): EntryRow {
  const found = refreshRows(module).find((r) => String(r[field] ?? '') === value)
  if (!found) throw new Error(`row ${module}[${field}=${value}] missing`)
  return found
}

function makeCasualty(no: string): number {
  const res = createEntry('casualty', { 伤员编号: no, 伤情等级: '轻伤', 初步处置: '包扎', 转运状态: '', 负责人: '甲', 附注: '' })
  if (!res.ok) throw new Error(`create casualty ${no} failed: ${res.message}`)
  const matches = refreshRows('casualty').filter((r) => String(r['伤员编号'] ?? '') === no)
  return Math.max(...matches.map((r) => Number(r.id)))
}

function makeTransport(no: string, casualtyNo: string, dest = '市一院'): number {
  const res = createEntry('transport', { 转运编号: no, 伤员编号: casualtyNo, 目的地院: dest, 到达时间: '', 负责人: '乙', 附注: '' })
  if (!res.ok) throw new Error(`create transport ${no} failed: ${res.message}`)
  const matches = refreshRows('transport').filter((r) => String(r['转运编号'] ?? '') === no)
  return Math.max(...matches.map((r) => Number(r.id)))
}

// ---------- 场景 A：T991/C991 孤立转运确认被拦截，补录后照常办理 ----------
console.log('场景A：伤员编号不存在，草稿可存、确认拿不到签收，补录确认后继续办')
blank()
{
  const t991 = makeTransport('T991', 'C991')
  check('A1 C991 不存在时允许保存 T991 草稿', row('transport', t991).status === '草稿', row('transport', t991).status)

  const confirmEarly = runAction('transport', t991, '转运确认')
  check('A2 确认拿不到签收（转运确认被拒绝）', !confirmEarly.ok, confirmEarly.message)
  const submitEarly = runAction('transport', t991, '提交确认')
  check('A3 提交确认也被拒绝', !submitEarly.ok, submitEarly.message)
  check('A4 转运只能停在草稿', row('transport', t991).status === '草稿', row('transport', t991).status)

  const c991 = makeCasualty('C991')
  check('A5 补录伤员登记成功', row('casualty', c991).status === '草稿')
  runAction('casualty', c991, '伤员确认')
  check('A6 补录伤员完成确认', row('casualty', c991).status === '已确认')

  const submit = runAction('transport', t991, '提交确认')
  check('A7 补录确认后 T991 受理成功', submit.ok, submit.message)
  check('A8 受理号已发出', String(row('transport', t991)['受理号'] ?? '') === 'SL-T991', row('transport', t991)['受理号'])

  const signoff = runAction('transport', t991, '转运确认')
  check('A9 T991 签收成功', signoff.ok, signoff.message)
  check('A10 T991 状态已确认', row('transport', t991).status === '已确认')

  const ledger = row('casualty', c991)
  check('A11 伤员台账回写转运状态带来源与目的地',
    String(ledger['转运状态']).includes('已签收') && String(ledger['转运状态']).includes('T991') && String(ledger['转运状态']).includes('市一院'),
    ledger['转运状态'])
  check('A12 台账可回查实际对象（签收转运编号）', ledger['签收转运编号'] === 'T991', ledger['签收转运编号'])
  check('A13 台账可回查目的地院', ledger['签收目的地院'] === '市一院', ledger['签收目的地院'])
}

// ---------- 场景 B：T992/C992 受理后伤员撤回，凭原受理完成或转待重核 ----------
console.log('场景B：受理号发出后伤员被撤回，可凭原受理完成交接，原核验事实保留')
blank()
{
  const c992 = makeCasualty('C992')
  runAction('casualty', c992, '伤员确认')
  const t992 = makeTransport('T992', 'C992', '中心医院')
  const accept = runAction('transport', t992, '提交确认')
  check('B1 C992 有效时 T992 完成身份核验并获受理', accept.ok && row('transport', t992).status === '待确认', accept.message)
  check('B2 受理号 SL-T992 已发出', row('transport', t992)['受理号'] === 'SL-T992')
  check('B3 核验事实已记录', row('transport', t992)['核验时伤员状态'] === '已确认')

  // 两页同时提交受理：只生效一次
  const dupAccept = runAction('transport', t992, '提交确认')
  check('B4 重复提交受理只生效一次（幂等成功）', dupAccept.ok, dupAccept.message)
  check('B5 受理号未被改写', row('transport', t992)['受理号'] === 'SL-T992')

  runAction('casualty', c992, '撤回记录')
  check('B6 伤员登记被撤销', row('casualty', c992).status === '已撤回')
  const hinted = String(row('transport', t992)['附注'] ?? '')
  check('B7 转运员可查看该笔仍准完成交接或转待重核', hinted.includes('SL-T992') && hinted.includes('待重核'), hinted)

  const signoff = runAction('transport', t992, '转运确认')
  check('B8 按原号提交签收可依据已核验资格完成', signoff.ok, signoff.message)
  check('B9 签收依据为原受理凭据', row('transport', t992)['签收依据'] === '原受理凭据', row('transport', t992)['签收依据'])
  check('B10 原受理号保留', row('transport', t992)['受理号'] === 'SL-T992')
  check('B11 原核验事实保留', row('transport', t992)['核验时伤员状态'] === '已确认')
  check('B12 已撤回伤员的台账仍回写签收事实', row('casualty', c992)['签收转运编号'] === 'T992', row('casualty', c992)['签收转运编号'])

  const dupSignoff = runAction('transport', t992, '转运确认')
  check('B13 两页同时提交签收不重复写入（幂等成功）', dupSignoff.ok, dupSignoff.message)
  const ledgerAfter = row('casualty', c992)
  check('B14 台账签收记录仍只有一份', String(ledgerAfter['转运状态']).split('T992').length - 1 === 1, ledgerAfter['转运状态'])
}

// ---------- 场景 B2：转待重核再办 ----------
console.log('场景B2：受理后伤员撤回，也可转待重核再办')
blank()
{
  const c = makeCasualty('C892')
  runAction('casualty', c, '伤员确认')
  const t = makeTransport('T892', 'C892')
  runAction('transport', t, '提交确认')
  runAction('casualty', c, '撤回记录')

  const recheck = runAction('transport', t, '转待重核')
  check('B2-1 已受理转运可转待重核', recheck.ok && row('transport', t).status === '待重核', recheck.message)
  check('B2-2 待重核保留受理号', row('transport', t)['受理号'] === 'SL-T892')
  const signoff = runAction('transport', t, '转运确认')
  check('B2-3 待重核中仍可凭原受理完成签收', signoff.ok && row('transport', t).status === '已确认', signoff.message)
  check('B2-4 原核验事实保留', row('transport', t)['核验时伤员状态'] === '已确认')
}

// ---------- 场景 C：T993/C993 撤回后才首次受理，必须拒绝；T991 来源仍可核对 ----------
console.log('场景C：首次受理发生在伤员撤回之后，必须拒绝')
blank()
{
  const c991 = makeCasualty('C991')
  runAction('casualty', c991, '伤员确认')
  const t991 = makeTransport('T991', 'C991')
  runAction('transport', t991, '提交确认')
  runAction('transport', t991, '转运确认')
  check('C0 先前 T991 已接走', row('transport', t991).status === '已确认')

  const c993 = makeCasualty('C993')
  runAction('casualty', c993, '伤员确认')
  runAction('casualty', c993, '撤回记录')
  const t993 = makeTransport('T993', 'C993')

  const accept = runAction('transport', t993, '提交确认')
  check('C1 撤回后首次受理被拒绝', !accept.ok, accept.message)
  const signoff = runAction('transport', t993, '转运确认')
  check('C2 撤回后签收也被拒绝', !signoff.ok, signoff.message)
  check('C3 T993 只能停在草稿', row('transport', t993).status === '草稿', row('transport', t993).status)
  check('C4 T993 没有受理号', String(row('transport', t993)['受理号'] ?? '') === '')

  check('C5 先前接走的 T991 仍可核对来源', row('casualty', c991)['签收转运编号'] === 'T991', row('casualty', c991)['签收转运编号'])
  check('C6 T991 状态不受 T993 影响', row('transport', t991).status === '已确认')
}

// ---------- 场景 D：伤员台账不残留无来源签收 ----------
console.log('场景D：转运撤回后，伤员台账不残留无来源签收')
blank()
{
  const c = makeCasualty('C900')
  runAction('casualty', c, '伤员确认')
  const t = makeTransport('T900', 'C900')
  runAction('transport', t, '提交确认')
  runAction('transport', t, '转运确认')
  check('D1 签收后台账有来源', row('casualty', c)['签收转运编号'] === 'T900')

  runAction('transport', t, '撤回记录')
  const ledger = row('casualty', c)
  check('D2 转运撤回后台账签收被清除', String(ledger['签收转运编号'] ?? '') === '', ledger['签收转运编号'])
  check('D3 台账转运状态不再显示已签收', !String(ledger['转运状态']).includes('已签收'), ledger['转运状态'])
}

// ---------- 场景 E：同一伤员编号不得重复确认 ----------
console.log('场景E：同一伤员编号只允许一条已确认登记')
blank()
{
  const first = makeCasualty('C910')
  const second = makeCasualty('C910')
  check('E1 两条同编号登记都可先建草稿', row('casualty', first).status === '草稿' && row('casualty', second).status === '草稿')
  check('E2 第一条确认成功', runAction('casualty', first, '伤员确认').ok)
  const dup = runAction('casualty', second, '伤员确认')
  check('E3 第二条确认被拒绝（不重复显示同一伤员）', !dup.ok, dup.message)
}

// ---------- 场景 F：历史数据兼容 ----------
console.log('场景F：历史已签单兼容（无受理号的旧数据）')
blank()
{
  saveRows('transport', [
    { id: 1, status: '已确认', pending: false, abnormal: false, 转运编号: 'TRAN-OLD', 伤员编号: 'C-OLD', 目的地院: '旧院', 到达时间: '', 负责人: '', 附注: '' },
  ])
  const again = runAction('transport', 1, '转运确认')
  check('F1 历史已签单重复确认幂等成功', again.ok, again.message)
  check('F2 历史已签单状态不变', row('transport', 1).status === '已确认')

  saveRows('transport', [
    { id: 2, status: '待确认', pending: true, abnormal: false, 转运编号: 'TRAN-ORPHAN', 伤员编号: 'C-GONE', 目的地院: '旧院', 到达时间: '', 负责人: '', 附注: '' },
  ])
  const orphan = runAction('transport', 2, '转运确认')
  check('F3 无凭据且无伤员的孤立转运确认被拦截', !orphan.ok, orphan.message)
  check('F4 孤立转运不能升为已签收', row('transport', 2).status === '待确认')
}

console.log(`\n${checks - failures}/${checks} 通过`)
if (failures > 0) {
  process.exit(1)
}
