import { MENU_SEARCH_FIELDS, emptyMenuSearch, buildMenuSearchParams } from '@/utils/menu-search'

describe('菜单管理搜索参数', () => {
  it('覆盖接口定义的全部搜索字段', () => {
    expect(MENU_SEARCH_FIELDS).toEqual([
      'apiPath', 'code', 'keyword', 'meantype', 'menuCode', 'name', 'url'
    ])
  })

  it('生成空搜索表单', () => {
    expect(emptyMenuSearch()).toEqual({
      apiPath: '',
      code: '',
      keyword: '',
      meantype: '',
      menuCode: '',
      name: '',
      url: ''
    })
  })

  it('只提交非空且已去空格的字段', () => {
    const form = {
      apiPath: ' /project/list ',
      code: '',
      keyword: '  首页  ',
      meantype: ' menu ',
      menuCode: '  ',
      name: '项目总览',
      url: undefined
    }
    expect(buildMenuSearchParams(form)).toEqual({
      apiPath: '/project/list',
      keyword: '首页',
      meantype: 'menu',
      name: '项目总览'
    })
  })

  it('菜单类型未选择时不提交该字段', () => {
    expect(buildMenuSearchParams({ keyword: '首页', meantype: '' })).toEqual({ keyword: '首页' })
    expect(buildMenuSearchParams({})).toEqual({})
  })
})
