const routes = require('../../../mock/menuManage')

const findRoute = (url, type) => routes.find(item => item.url === url && item.type === type)
const treeRoute = findRoute('/system/menu/tree', 'post')
const request = body => treeRoute.response({ body })
const flatten = nodes => (nodes || []).reduce((all, node) => all.concat([node], flatten(node.children)), [])
const idsOf = nodes => flatten(nodes).map(node => node.id)

describe('菜单管理 mock 类型透传', () => {
  it('新增时保留提交的 meantype', () => {
    const res = findRoute('/system/menu/save', 'post').response({
      body: {
        code: 'RATABLETEST',
        name: 'Table测试',
        meantype: 'table',
        menuCode: '/tab-test',
        url: 'view/tab/index.vue',
        pid: 0
      }
    })
    expect(res.code).toBe(200)
    expect(res.data.meantype).toBe('table')
  })

  it('生成编码时保留传入的 meantype', () => {
    const res = findRoute('/system/menu/generate-code', 'post').response({
      body: { pid: 0, level0: 1, meantype: 'table' }
    })
    expect(res.code).toBe(200)
    expect(res.data.meantype).toBe('table')
  })
})

describe('菜单树 POST 搜索', () => {
  it('列表接口改为 POST', () => {
    expect(treeRoute).toBeTruthy()
    expect(findRoute('/system/menu/tree', 'get')).toBeFalsy()
  })

  it('空 body 返回完整树', () => {
    const full = request({}).data
    expect(full.length).toBeGreaterThan(0)
  })

  it('keyword 综合搜索返回命中节点及祖先链', () => {
    const res = request({ keyword: 'MENUMANAGE' })
    expect(res.code).toBe(200)
    expect(res.data.length).toBe(1)
    expect(res.data[0].name).toBe('系统管理')
    expect(res.data[0].children[0].name).toBe('菜单管理')
    expect(res.data[0].children[0].menuCode).toBe('/menuManage')
  })

  it('支持 apiPath / code / keyword / menuCode / name / url 独立模糊搜索', () => {
    const full = flatten(request({}).data)
    const withApi = full.find(node => (node.apiPaths || []).some(Boolean))
    const withMenuCode = full.find(node => node.menuCode && node.menuCode !== '--')
    const withUrl = full.find(node => node.url && node.url !== '--')
    const withCode = full.find(node => node.code)
    const withName = full.find(node => node.name)
    const apiPath = withApi.apiPaths.find(Boolean)

    expect(idsOf(request({ apiPath }).data)).toContain(withApi.id)
    expect(idsOf(request({ code: withCode.code }).data)).toContain(withCode.id)
    expect(idsOf(request({ keyword: apiPath }).data)).toContain(withApi.id)
    expect(idsOf(request({ menuCode: withMenuCode.menuCode }).data)).toContain(withMenuCode.id)
    expect(idsOf(request({ name: withName.name }).data)).toContain(withName.id)
    expect(idsOf(request({ url: withUrl.url }).data)).toContain(withUrl.id)
  })

  it('多个搜索字段按同时满足条件过滤', () => {
    const full = flatten(request({}).data)
    const sample = full.find(node => node.menuCode && node.menuCode !== '--' && (node.apiPaths || []).some(Boolean))
    const apiPath = sample.apiPaths.find(Boolean)

    expect(idsOf(request({ menuCode: sample.menuCode, apiPath }).data)).toContain(sample.id)
    expect(idsOf(request({ name: sample.name, code: 'NOT_EXIST_CODE' }).data)).not.toContain(sample.id)
  })

  it('meantype 按接口枚举筛选，并兼容目录别名', () => {
    const full = flatten(request({}).data)
    const menuNode = full.find(node => node.meantype === 'menu' && Number(node.level0) === 2)
    const buttonNode = full.find(node => node.meantype === 'button')
    const topNode = full.find(node => Number(node.level0) === 1)

    expect(idsOf(request({ meantype: 'menu' }).data)).toContain(menuNode.id)
    expect(idsOf(request({ meantype: 'button' }).data)).toContain(buttonNode.id)
    expect(idsOf(request({ meantype: 'directory' }).data)).toContain(topNode.id)
    expect(idsOf(request({ meantype: 'button', name: buttonNode.name }).data)).toContain(buttonNode.id)
    expect(request({ meantype: 'NOT_EXIST_TYPE' }).data).toEqual([])
  })
})
