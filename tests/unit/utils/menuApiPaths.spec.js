import { apiPathsOf, apiPathsText } from '@/utils/menu-api-paths'

describe('菜单管理 apiPaths 展示', () => {
  it('数组与逗号字符串都规范化为路径列表', () => {
    const arrayRow = { apiPaths: ['/project/list', '', null, ' /project/detail '] }
    const stringRow = { apiPaths: '/project/list, /project/detail' }
    expect(apiPathsOf(arrayRow)).toEqual(['/project/list', '/project/detail'])
    expect(apiPathsOf(stringRow)).toEqual(['/project/list', '/project/detail'])
    expect(apiPathsOf({})).toEqual([])
  })

  it('列表文案单行拼接，空值显示 --', () => {
    const row = { apiPaths: ['/project/list', '/project/detail'] }
    expect(apiPathsText(row)).toBe('/project/list, /project/detail')
    expect(apiPathsText({})).toBe('--')
  })
})
