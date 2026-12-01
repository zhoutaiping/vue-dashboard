const LIST_KEYS = [
  'data', 'menus', 'menuList', 'menuTree', 'tree', 'list', 'rows', 'records',
  'children', 'content', 'items', 'dataList', 'result'
]

function isBlank(value) {
  return value === undefined || value === null || value === ''
}

function toKey(value) {
  return isBlank(value) ? '' : String(value)
}

function nodeKey(node) {
  return toKey(node.id) || toKey(node.menuCode) || toKey(node.code)
}

function nodeAliases(node) {
  return [node.id, node.code, node.menuCode].map(toKey).filter(Boolean)
}

// pid / parentId / parentCode 都可能表示父级，0 表示没有父级
function parentRef(node) {
  const pid = isBlank(node.pid) ? node.parentId : node.pid
  if (!isBlank(pid) && Number(pid) !== 0) return toKey(pid)
  if (!isBlank(node.parentCode) && Number(node.parentCode) !== 0) return toKey(node.parentCode)
  return ''
}

function pickList(source) {
  if (!source || typeof source !== 'object') return null
  for (let i = 0; i < LIST_KEYS.length; i += 1) {
    if (Array.isArray(source[LIST_KEYS[i]])) return source[LIST_KEYS[i]]
  }
  return null
}

const WRAPPER_KEYS = ['data', 'msg', 'message', 'total', 'records', 'rows', 'list', 'content', 'items']

function isNodeLike(source) {
  if (WRAPPER_KEYS.some(key => key in source)) return false
  return 'name' in source || 'menuName' in source || 'menuCode' in source
}

// 兼容 { data: [...] }、{ data: { tree/list/rows... } }、直接数组、单个节点对象
function unwrapMenuList(payload) {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return []
  if (isNodeLike(payload)) return [payload]

  const direct = pickList(payload)
  if (direct) return direct

  const data = payload.data
  if (data && typeof data === 'object') {
    if (isNodeLike(data)) return [data]
    const nested = pickList(data)
    if (nested) return nested
  }
  return []
}

// 平铺嵌套树，保留原父子关系；为缺失 / 重复标识的节点补唯一 key，避免数据被丢弃
function flattenNodes(nodes) {
  const flat = []
  const originParents = new Map()
  const seen = new Set()
  let seq = 0
  const walk = (list, parentKey) => {
    (list || []).forEach(node => {
      if (!node || typeof node !== 'object') return
      const copy = Object.assign({}, node, { children: [] })
      let key = nodeKey(copy)
      if (!key || seen.has(key)) {
        seq += 1
        key = key ? `${key}__${seq}` : `__menu_${seq}`
        copy.id = key
      }
      seen.add(key)
      if (isBlank(copy.id)) copy.id = key
      flat.push(copy)
      if (parentKey) originParents.set(key, parentKey)
      walk(node.children, key)
    })
  }
  walk(nodes, '')
  return { flat, originParents }
}

function wouldCreateCycle(key, parentKey, parentOf) {
  const seen = new Set()
  let cursor = parentKey
  while (cursor) {
    if (cursor === key || seen.has(cursor)) return true
    seen.add(cursor)
    cursor = parentOf.get(cursor)
  }
  return false
}

function orderOf(node) {
  const value = Number(node.orderNum)
  return Number.isFinite(value) ? value : 0
}

function sortTree(nodes) {
  nodes.sort((a, b) => orderOf(a) - orderOf(b))
  nodes.forEach(node => sortTree(node.children))
}

/**
 * 把菜单列表接口响应统一成 el-table 可用的树：
 * 树 / 平铺列表 / 包装结构都兼容；父级缺失的非最上级节点直接作为根节点展示。
 */
export function normalizeMenuTree(payload) {
  const { flat, originParents } = flattenNodes(unwrapMenuList(payload))
  if (!flat.length) return []

  const byAlias = new Map()
  const byKey = new Map()
  flat.forEach(node => {
    const key = nodeKey(node)
    byKey.set(key, node)
    nodeAliases(node).forEach(alias => {
      if (!byAlias.has(alias)) byAlias.set(alias, key)
    })
  })

  const childKeys = new Set()
  const parentOf = new Map()
  flat.forEach(node => {
    const key = nodeKey(node)
    const explicitRef = parentRef(node)
    const originRef = originParents.get(key) || ''
    let parentKey = explicitRef && explicitRef !== key ? byAlias.get(explicitRef) : ''
    if (!parentKey && originRef && originRef !== key) parentKey = byAlias.get(originRef) || ''
    if (!parentKey || parentKey === key || wouldCreateCycle(key, parentKey, parentOf)) return
    const parent = byKey.get(parentKey)
    if (!parent) return
    parent.children.push(node)
    childKeys.add(key)
    parentOf.set(key, parentKey)
  })

  const roots = flat.filter(node => !childKeys.has(nodeKey(node)))
  const result = roots.length ? roots : flat.map(node => Object.assign({}, node, { children: [] }))
  sortTree(result)
  return result
}
