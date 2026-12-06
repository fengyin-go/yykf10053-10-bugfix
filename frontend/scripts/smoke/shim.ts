// 测试环境 shim：在导入任何 src 模块前提供 window/localStorage。
const store = new Map<string, string>()
const localStorageShim = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
}
;(globalThis as Record<string, unknown>)['window'] = { localStorage: localStorageShim }
;(globalThis as Record<string, unknown>)['localStorage'] = localStorageShim

export function resetStorage() {
  store.clear()
}
