import { normalizeMenuTree } from '@/utils/menu-tree'

describe('菜单列表树标准化', () => {
  it('兼容 data 数组及常见包装结构', () => {
    const nodes = [{ id: 1, pid: 0, name: '工作台', children: [] }]
    const nestedKeys = [
      'tree', 'menuTree', 'menus', 'menuList', 'list', 'rows',
      'records', 'children', 'content', 'items', 'dataList', 'result'
    ]
    const payloads = [nodes, { code: 200, data: nodes }, { code: 200, menus: nodes }]
    nestedKeys.forEach(key => {
      const data = {}
      data[key] = nodes
      payloads.push({ code: 200, data })
    })
    payloads.forEach(payload => {
      const result = normalizeMenuTree(payload)
      expect(result).toHaveLength(1)
      expect(result[0].name).toBe('工作台')
      expect(result[0].children).toEqual([])
    })
  })

  it('空响应返回空树，单节点对象也能展示', () => {
    expect(normalizeMenuTree(null)).toEqual([])
    expect(normalizeMenuTree({ code: 500, msg: '失败', data: null })).toEqual([])
    expect(normalizeMenuTree({ id: 9, name: '单节点' }).map(node => node.id)).toEqual([9])

    const root = { id: 1, name: '根', children: [{ id: 2, pid: 1, name: '子' }] }
    const result = normalizeMenuTree({ code: 200, data: root })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(1)
    expect(result[0].children.map(node => node.name)).toEqual(['子'])
    expect(normalizeMenuTree(root).map(node => node.id)).toEqual([1])
  })

  it('平铺列表按 pid / parentCode 重建父子关系', () => {
    const result = normalizeMenuTree({ data: [
      { id: 2, pid: 1, name: '子菜单' },
      { id: 1, pid: 0, name: '父菜单' },
      { id: 3, pid: 1, name: '子菜单2' }
    ] })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(1)
    expect(result[0].children.map(node => node.id)).toEqual([2, 3])

    const records = [
      { id: 10, code: 'ROOT', pid: 0, name: '根' },
      { id: 11, code: 'CHILD', pid: 0, parentCode: 'ROOT', name: '子' }
    ]
    const byCode = normalizeMenuTree({ data: { records }})
    expect(byCode).toHaveLength(1)
    expect(byCode[0].children.map(node => node.id)).toEqual([11])
  })

  it('父级缺失的非最上级节点作为根节点展示', () => {
    const result = normalizeMenuTree({ data: [
      { id: 5, pid: 999, level: 3, name: '三级菜单' },
      { id: 6, pid: 888, level: 4, name: '按钮权限' }
    ] })
    expect(result.map(node => node.id)).toEqual([5, 6])
    expect(result.every(node => node.children.length === 0)).toBe(true)
  })

  it('树形结构保留嵌套关系', () => {
    const result = normalizeMenuTree({ data: [
      { id: 1, pid: 0, name: '一级', children: [
        { id: 2, pid: 1, name: '二级', children: [
          { id: 3, pid: 2, name: '三级', children: [] }
        ] }
      ] }
    ] })
    expect(result).toHaveLength(1)
    expect(result[0].children[0].children[0].name).toBe('三级')
  })

  it('缺失或重复标识的节点不丢数据，并补齐唯一 id', () => {
    const result = normalizeMenuTree({ data: [
      { name: '无标识菜单' },
      { id: 1, name: 'A' },
      { id: 1, name: 'A-重复' }
    ] })
    expect(result).toHaveLength(3)
    expect(result.every(node => node.id !== undefined)).toBe(true)
    expect(new Set(result.map(node => node.id)).size).toBe(3)
  })

  it('循环引用不会导致数据消失', () => {
    const result = normalizeMenuTree({ data: [
      { id: 1, pid: 2, name: 'A' },
      { id: 2, pid: 1, name: 'B' }
    ] })
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(2)
    expect(result[0].children.map(node => node.id)).toEqual([1])
  })

  it('按 orderNum 排序且不修改原始响应', () => {
    const data = [
      { id: 3, pid: 0, name: 'C', orderNum: 3 },
      { id: 1, pid: 0, name: 'A', orderNum: 1 },
      { id: 2, pid: 0, name: 'B', orderNum: 2 }
    ]
    const result = normalizeMenuTree({ data })
    expect(result.map(node => node.id)).toEqual([1, 2, 3])
    expect(data.map(node => node.id)).toEqual([3, 1, 2])
    expect(data[0].children).toBeUndefined()
  })
})
