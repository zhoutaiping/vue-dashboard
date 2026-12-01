export const MEANTYPE = {
  DIRECTORY: 'directory',
  MENU: 'menu',
  TABLE: 'table',
  BUTTON: 'button'
}

export const MEANTYPE_OPTIONS = [
  { value: MEANTYPE.DIRECTORY, label: '目录' },
  { value: MEANTYPE.MENU, label: '菜单' },
  { value: MEANTYPE.TABLE, label: 'Table页' },
  { value: MEANTYPE.BUTTON, label: '按钮' }
]

const LABELS = MEANTYPE_OPTIONS.reduce((map, item) => {
  map[item.value] = item.label
  return map
}, {})

const TAG_TYPES = {
  [MEANTYPE.DIRECTORY]: 'info',
  [MEANTYPE.TABLE]: 'success',
  [MEANTYPE.BUTTON]: 'warning'
}

export function normalizeMeantype(value) {
  return String(value === undefined || value === null ? '' : value).trim().toLowerCase()
}

export function resolveMeantype(node) {
  if (!node || typeof node !== 'object') return ''
  return normalizeMeantype(node.meantype) || normalizeMeantype(node.menutype)
}

export function inferMeantype(node) {
  return Array.isArray(node && node.children) && node.children.length
    ? MEANTYPE.DIRECTORY
    : MEANTYPE.MENU
}

export function effectiveMeantype(node) {
  return resolveMeantype(node) || inferMeantype(node)
}

export function meantypeLabel(value) {
  const type = normalizeMeantype(value)
  return LABELS[type] || type
}

export function meantypeTagType(value) {
  return TAG_TYPES[normalizeMeantype(value)] || ''
}

export function isButtonMeantype(value) {
  return normalizeMeantype(value) === MEANTYPE.BUTTON
}
