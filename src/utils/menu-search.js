export const MENU_SEARCH_FIELDS = ['apiPath', 'code', 'keyword', 'meantype', 'menuCode', 'name', 'url']

export function emptyMenuSearch() {
  return MENU_SEARCH_FIELDS.reduce((form, field) => {
    form[field] = ''
    return form
  }, {})
}

export function buildMenuSearchParams(form) {
  const params = {}
  MENU_SEARCH_FIELDS.forEach(field => {
    const value = String((form && form[field]) || '').trim()
    if (value) params[field] = value
  })
  return params
}
