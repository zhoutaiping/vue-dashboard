export function apiPathsOf(row) {
  const value = row && row.apiPaths
  const list = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(',') : [])
  return list.map(item => String(item == null ? '' : item).trim()).filter(Boolean)
}

export function apiPathsText(row) {
  const list = apiPathsOf(row)
  return list.length ? list.join(', ') : '--'
}
