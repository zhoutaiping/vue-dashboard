import router from '@/router'
import Layout from '@/view/frame/Main'
import { getCurrentMenu } from '@/api/menu'

const _import = require('@/router/_import_' + process.env.NODE_ENV)

// 组件地址错误时保留 Layout，内容区只渲染无按钮 404。
const MenuNotFound = {
  name: 'MenuRouteNotFound',
  render(h) {
    return h('div', {
      class: 'menu-route-not-found',
      style: {
        minHeight: 'calc(100vh - 110px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        background: '#f5f7fa',
        color: '#606266'
      }
    }, [
      h('div', {
        style: {
          fontSize: '140px',
          fontWeight: '700',
          lineHeight: '1',
          letterSpacing: '6px',
          color: '#c0c4cc'
        }
      }, '404'),
      h('div', {
        style: {
          marginTop: '20px',
          fontSize: '16px',
          color: '#909399'
        }
      }, '抱歉！你访问的页面不存在或已被删除 :(')
    ])
  }
}

// 兼容同步 require 与异步 import，加载/渲染失败降级 404。
function createSafeView(candidates, path, fullPath) {
  return {
    name: 'MenuSafeView',
    data() {
      return { loading: true }
    },
    created() {
      this.load()
    },
    methods: {
      async load() {
        let lastError = null
        for (let i = 0; i < candidates.length; i += 1) {
          try {
            const imported = _import(candidates[i])
            if (!imported) continue
            const resolved = await (typeof imported === 'function' ? imported() : imported)
            const view = resolved && resolved.default ? resolved.default : resolved
            if (!view) throw new Error('组件模块为空')
            this.resolvedView = view
            this.loading = false
            return
          } catch (error) {
            lastError = error
          }
        }
        console.warn(`[menu] 组件加载失败，已降级到 404: ${path} -> ${fullPath || ''}`, lastError)
        this.resolvedView = MenuNotFound
        this.loading = false
      }
    },
    errorCaptured(error) {
      if (this.resolvedView === MenuNotFound) return false
      console.warn(`[menu] 组件渲染失败，已降级到 404: ${path} -> ${fullPath || ''}`, error)
      this.resolvedView = MenuNotFound
      this.loading = false
      return false
    },
    render(h) {
      if (this.loading) {
        return h('div', {
          style: {
            minHeight: 'calc(100vh - 110px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '14px',
            color: '#909399'
          }
        }, '页面加载中...')
      }
      return h(this.resolvedView)
    }
  }
}

function normalizeViewPath(url) {
  const raw = String(url || '').trim().replace(/\\/g, '/')
  if (!raw || /^(https?:)?\/\//.test(raw)) return ''
  return raw
    .replace(/^@\/views?\//, '')
    .replace(/^\/+/, '')
    .replace(/^(?:src\/)?views?\//, '')
    .replace(/\.vue$/, '')
    .replace(/\/{2,}/g, '/')
}

function resolveViewComponent(url, fullPath) {
  const path = normalizeViewPath(url)
  if (!path || path.split('/').some(segment => segment === '..')) {
    console.warn(`[menu] 组件地址为空或非法，已降级到 404: ${url || ''} -> ${fullPath || ''}`)
    return MenuNotFound
  }
  // 兼容目录型组件写成 xxx，实际文件是 xxx/index。
  const candidates = [path, path.replace(/\/+$/, '') + '/index']
  return createSafeView(candidates, path, fullPath)
}

// menuCode 原样作为路由 path，父级目录由 buildMenuRoutes 补齐。
function normalizeRoutePath(menuCode) {
  const code = String(menuCode || '').trim().replace(/\\/g, '/')
  if (!code || /^(https?:)?\/\//.test(code)) return ''
  const withSlash = code.charAt(0) === '/' ? code : `/${code}`
  return withSlash.replace(/\/+$/, '') || '/'
}

function pathTail(fullPath) {
  const segments = String(fullPath || '').split('/').filter(Boolean)
  return segments[segments.length - 1] || ''
}

function routeName(node, fullPath) {
  const code = String(node.menuCode || '').trim()
  const source = pathTail(code || fullPath) || node.code || node.id || fullPath || 'Menu'
  const name = String(source).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return name || 'Menu'
}

// cacheFlag 0 映射为 meta.cache=true，不修改原始菜单树。
function withCacheMeta(list) {
  return (Array.isArray(list) ? list : []).map(node => {
    if (!node) return node
    const next = Object.assign({}, node)
    if (Array.isArray(node.children)) next.children = withCacheMeta(node.children)
    const type = node.meantype || node.menutype
    if (type === 'menu' && String(node.menuCode || '').trim() && String(node.url || '').trim()) {
      next.meta = Object.assign({}, node.meta, {
        cache: Number(node.cacheFlag) === 0
      })
    }
    return next
  })
}

function routeMeta(node) {
  const meta = Object.assign({}, node.meta || {})
  const flag = node.cacheFlag
  const cacheEnabled = typeof meta.cache === 'boolean'
    ? meta.cache
    : (flag !== null && flag !== undefined && flag !== '' && Number(flag) === 0)
  return Object.assign(meta, {
    title: node.name || meta.title || '',
    icon: node.icon || meta.icon || '',
    firstLevelMenu: meta.firstLevelMenu || node.name || '',
    cache: cacheEnabled
  })
}

function parentPathOf(fullPath) {
  const index = fullPath.lastIndexOf('/')
  if (index <= 0) return ''
  return fullPath.slice(0, index)
}

function relativePathOf(fullPath, parentPath) {
  if (!parentPath) return fullPath
  if (fullPath === parentPath) return ''
  return fullPath.slice(parentPath.length + 1)
}

function groupName(fullPath) {
  const tail = pathTail(fullPath)
  return tail ? tail.replace(/[^A-Za-z0-9_]+/g, '_') : 'Menu_Group_Root'
}

function buildMenuRoutes(menus) {
  const records = []
  const recordMap = {}
  const walk = list => {
    const nodes = Array.isArray(list) ? list : []
    nodes.forEach(node => {
      if (!node) return
      const fullPath = normalizeRoutePath(node.menuCode)
      if (fullPath) {
        const record = {
          node,
          fullPath,
          url: String(node.url || '').trim(),
          parentPath: parentPathOf(fullPath)
        }
        // 同一路径保留有 url 的页面节点，避免重复注册。
        const existing = recordMap[fullPath]
        if (!existing || (!existing.url && record.url)) {
          if (existing) records.splice(records.indexOf(existing), 1)
          recordMap[fullPath] = record
          records.push(record)
        }
      }
      walk(node.children)
    })
  }
  walk(menus)

  const registry = {}
  const topRoutes = []

  const ensureGroup = fullPath => {
    if (!fullPath) return null
    const existing = registry[fullPath]
    if (existing) {
      if (!existing.isGroup) {
        const old = existing.route
        const parentEntry = ensureGroup(parentPathOf(fullPath))
        // 父级 children 必须用相对路径。
        const group = {
          path: relativePathOf(fullPath, parentEntry ? parentEntry.fullPath : ''),
          component: Layout,
          name: groupName(fullPath),
          meta: old.meta,
          children: [{
            path: '',
            component: existing.view,
            name: `${old.name}_Page`,
            meta: old.meta
          }]
        }
        const siblings = parentEntry ? parentEntry.route.children : topRoutes
        const index = siblings.indexOf(old)
        if (index > -1) siblings[index] = group
        else siblings.push(group)
        existing.route = group
        existing.isGroup = true
      }
      return existing
    }
    const route = {
      path: fullPath,
      component: Layout,
      name: groupName(fullPath),
      meta: { title: fullPath.split('/').filter(Boolean).pop() || '' },
      children: []
    }
    const entry = { fullPath, route, isGroup: true }
    registry[fullPath] = entry
    const parentEntry = ensureGroup(parentPathOf(fullPath))
    if (parentEntry) parentEntry.route.children.push(route)
    else topRoutes.push(route)
    route.path = relativePathOf(fullPath, parentEntry ? parentEntry.fullPath : '')
    return entry
  }

  records.sort((a, b) => a.fullPath.split('/').length - b.fullPath.split('/').length)
  records.forEach(record => {
    const parentEntry = ensureGroup(record.parentPath)
    const parentRoute = parentEntry ? parentEntry.route : null
    const path = relativePathOf(record.fullPath, parentEntry ? parentEntry.fullPath : '')
    if (!record.url) {
      let entry = registry[record.fullPath]
      if (!entry) {
        const route = {
          path,
          component: Layout,
          name: groupName(record.fullPath),
          meta: routeMeta(record.node),
          children: []
        }
        entry = { fullPath: record.fullPath, route, isGroup: true }
        registry[record.fullPath] = entry
        if (parentRoute) parentRoute.children.push(route)
        else topRoutes.push(route)
      } else {
        entry.route.meta = Object.assign(entry.route.meta || {}, routeMeta(record.node))
      }
      return
    }
    const name = routeName(record.node, record.fullPath)
    const meta = routeMeta(record.node)
    const view = resolveViewComponent(record.url, record.fullPath)
    if (parentRoute) {
      parentRoute.children.push({ path, component: view, name, meta })
    } else {
      const route = {
        path: record.fullPath,
        component: Layout,
        name,
        meta,
        children: [{ path: '', component: view, name: `${name}_Page`, meta }]
      }
      topRoutes.push(route)
      registry[record.fullPath] = { fullPath: record.fullPath, route, view, isGroup: false }
    }
  })

  Object.keys(registry).forEach(fullPath => {
    const entry = registry[fullPath]
    if (!entry || !entry.isGroup || !entry.route) return
    const route = entry.route
    if (route.redirect) return
    const children = route.children || []
    const child = children.find(item => item && item.path && item.path !== '')
    if (!child) return
    route.redirect = child.path.charAt(0) === '/'
      ? child.path
      : `${fullPath}/${child.path}`.replace(/\/+/g, '/')
  })

  return topRoutes
}

// 收集动态页面路径，不写死业务路径。
function collectRoutePaths(routes) {
  const paths = []
  const walk = (list, prefix) => {
    (Array.isArray(list) ? list : []).forEach(route => {
      if (!route) return
      const path = String(route.path || '').charAt(0) === '/'
        ? route.path
        : [prefix, route.path].filter(Boolean).join('/').replace(/\/+/g, '/')
      if (route.component && route.path !== '' && path && paths.indexOf(path) === -1) {
        paths.push(path)
      }
      walk(route.children, path)
    })
  }
  walk(routes, '')
  return paths
}

function addMenuRoutes(routes) {
  if (!Array.isArray(routes) || !routes.length) return []
  routes.forEach(route => {
    const target = route.path.charAt(0) === '/' ? route : Object.assign({}, route, { path: `/${route.path}` })
    if (typeof router.addRoute === 'function') router.addRoute(target)
    else router.addRoutes([target])
  })
  console.log('[menu] addMenuRoutes', routes.map(route => ({
    path: route.path,
    name: route.name,
    redirect: route.redirect,
    children: (route.children || []).map(child => child.path)
  })))
  const paths = collectRoutePaths(routes)
  console.log('[menu] match 校验', paths.map(path => ({
    path,
    matched: router.match(path).matched.length
  })))
  return paths
}

let notFoundRouteAdded = false

// 兜底路由挂在 Layout 下，且必须在动态路由之后注册。
function addNotFoundRoute() {
  if (notFoundRouteAdded) return
  const probe = router.match('/__menu_not_found__')
  if ((probe.matched || []).some(route => route.name === 'MenuRouteNotFound')) {
    notFoundRouteAdded = true
    return
  }
  const fallback = {
    path: '/',
    component: Layout,
    hidden: true,
    children: [{
      path: '*',
      name: 'MenuRouteNotFound',
      component: MenuNotFound,
      meta: { title: '404', hidden: true }
    }]
  }
  if (typeof router.addRoute === 'function') router.addRoute(fallback)
  else router.addRoutes([fallback])
  notFoundRouteAdded = true
}

// resetRouter 可能不存在，动态 require 避免迁移后编译失败。
function resetRouterMatcher() {
  try {
    const routerModule = require('@/router')
    if (routerModule && typeof routerModule.resetRouter === 'function') {
      routerModule.resetRouter()
      notFoundRouteAdded = false
      return true
    }
  } catch (error) {
    console.warn('[menu] resetRouter 不可用，保留已注册路由', error)
  }
  return false
}

// 并发导航只触发一次菜单重建。
let buildingPromise = null

const state = {
  menus: [],
  loaded: false,
  routesAdded: false,
  pagePaths: []
}

const mutations = {
  SET_MENUS: (state, menus) => {
    state.menus = Array.isArray(menus) ? menus : []
  },
  SET_LOADED: (state, loaded) => {
    state.loaded = !!loaded
  },
  SET_ROUTES_ADDED: (state, added) => {
    state.routesAdded = !!added
  },
  SET_PAGE_PATHS: (state, paths) => {
    state.pagePaths = Array.isArray(paths) ? paths : []
  },
  RESET_MENU: state => {
    state.menus = []
    state.loaded = false
    state.routesAdded = false
    state.pagePaths = []
  }
}

const actions = {
  async fetchCurrentMenu({ commit, state: menuState }, options) {
    const opt = options || {}
    console.log('[menu] fetchCurrentMenu start', opt)
    // 已注册时直接复用，未注册时允许重试。
    if (menuState.loaded && menuState.routesAdded && !opt.force) {
      console.log('[menu] fetchCurrentMenu skip: loaded')
      return menuState.menus
    }
    const menus = withCacheMeta(await getCurrentMenu())
    console.log('[menu] fetchCurrentMenu done', (menus || []).length)
    commit('SET_MENUS', menus)
    commit('SET_LOADED', true)
    if (!menuState.routesAdded) {
      const routes = buildMenuRoutes(menus)
      console.log('[menu] buildMenuRoutes', routes.length, routes.map(route => ({
        path: route.path,
        name: route.name,
        redirect: route.redirect,
        children: (route.children || []).map(child => ({ path: child.path, name: child.name }))
      })))
      // 仅有真实页面路径时置位，失败留待重试。
      const pagePaths = addMenuRoutes(routes)
      if (pagePaths.length) {
        commit('SET_ROUTES_ADDED', true)
        commit('SET_PAGE_PATHS', pagePaths)
      } else {
        console.warn('[menu] 未生成任何动态路由，保持未注册状态以便下次重试')
      }
    }
    // catch-all 必须最后注册。
    addNotFoundRoute()
    return menuState.menus
  },

  // 清 matcher、清状态、拉菜单、注册路由合并为一次原子操作。
  rebuildCurrentMenu({ dispatch, commit }) {
    if (buildingPromise) return buildingPromise
    const task = Promise.resolve().then(() => {
      if (resetRouterMatcher()) {
        commit('RESET_MENU')
      } else {
        // 无 resetRouter 时保留 routesAdded，避免重复注册。
        commit('SET_LOADED', false)
      }
      return dispatch('fetchCurrentMenu', { force: true })
    })
    buildingPromise = task
    const release = () => {
      if (buildingPromise === task) buildingPromise = null
    }
    task.then(release, release)
    return task
  },

  // 刷新或直接访问业务地址时补齐动态路由。
  async ensureMenuRoutes({ state, dispatch }) {
    if (state.routesAdded && (state.menus || []).length) return state.menus
    return dispatch('fetchCurrentMenu', { force: !state.loaded })
  },

  refreshCurrentMenu({ dispatch }) {
    return dispatch('fetchCurrentMenu', { force: true })
  },

  resetCurrentMenu({ commit }) {
    commit('RESET_MENU')
  }
}

export default {
  namespaced: true,
  state,
  mutations,
  actions
}
