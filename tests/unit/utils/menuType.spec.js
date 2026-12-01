import {
  MEANTYPE_OPTIONS,
  normalizeMeantype,
  resolveMeantype,
  effectiveMeantype,
  meantypeLabel,
  meantypeTagType,
  isButtonMeantype
} from '@/utils/menu-type'

describe('菜单类型工具', () => {
  it('提供目录 / 菜单 / Table页 / 按钮四种类型', () => {
    expect(MEANTYPE_OPTIONS.map(item => item.value)).toEqual(['directory', 'menu', 'table', 'button'])
    expect(MEANTYPE_OPTIONS.map(item => item.label)).toEqual(['目录', '菜单', 'Table页', '按钮'])
  })

  it('优先读取 meantype 并兼容 menutype', () => {
    expect(normalizeMeantype(' TABLE ')).toBe('table')
    expect(resolveMeantype({ meantype: 'table', menutype: 'button' })).toBe('table')
    expect(resolveMeantype({ menutype: 'button' })).toBe('button')
    expect(resolveMeantype(null)).toBe('')
  })

  it('接口未下发类型时才按子节点推断', () => {
    expect(effectiveMeantype({ children: [{}] })).toBe('directory')
    expect(effectiveMeantype({ children: [] })).toBe('menu')
    expect(effectiveMeantype({ meantype: 'table', children: [{}] })).toBe('table')
  })

  it('展示文案与标签颜色按实际类型映射，未知类型原样展示', () => {
    expect(meantypeLabel('table')).toBe('Table页')
    expect(meantypeLabel('custom')).toBe('custom')
    expect(meantypeTagType('table')).toBe('success')
    expect(isButtonMeantype('button')).toBe(true)
    expect(isButtonMeantype('table')).toBe(false)
  })
})
