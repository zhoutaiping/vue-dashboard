import router from '@/router'
import Layout from '@/view/frame/Main'
import { getCurrentMenu } from '@/api/menu'

const _import = require('@/router/_import_' + process.env.NODE_ENV)

// 组件缺失时绝不能降级到登录页：URL 已变成目标页，但渲染的仍是登录组件，
// 表现就是"登录成功后地址变了、页面没变、随后又回到 /login"。用中性占位组件暴露问题。
const MissingView = {
  name: 'MenuMissingView',
  render(h) {
    return h('div', {
      style: { padding: '24px', color: '#e74c3c', lineHeight: '24px' }
    }, `动态菜单组件不存在，请检查后端 url 与本地组件路径：${this.$route && this.$route.fullPath}`)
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
  if (!path || path.split('/').some(segment => segment === '..')) return MissingView
  // 单个菜单的 url 指向不存在的组件时不能中断整棵动态路由：降级到占位组件，
  // 其余菜单照常注册（webpack require.context 找不到模块会抛 Cannot find module）
  // 兼容后端把目录型组件写成 assets/xxx，实际文件是 assets/xxx/index.vue
  const candidates = [path, path.replace(/\/+$/, '') + '/index']
  for (let i = 0; i < candidates.length; i += 1) {
    try {
      const component = _import(candidates[i])
      if (component) return component
    } catch (error) {
      // 继续尝试下一个候选路径
    }
  }
  console.warn(`[menu] 组件不存在，已降级到占位页: ${path} -> ${fullPath || ''}`)
  return MissingView
}

// 路径只做规范化，不对任何业务页面做重写：后端 menuCode 原样就是路由 path，
// 多级路径的父级目录由 buildMenuRoutes 自动补出来，不需要静态父路由存在。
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

// 路由 name 一律从路径末段推导，不为具体业务页面维护映射表
function routeName(node, fullPath) {
  const code = String(node.menuCode || '').trim()
  const source = pathTail(code || fullPath) || node.code || node.id || fullPath || 'Menu'
  const name = String(source).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  return name || 'Menu'
}

// 页面菜单补 meta.cache：cacheFlag 0 为 true，其余（含 1 / 缺失）为 false
// 与 api/menu.js 的 withMenuMeta 保持一致；不修改接口返回的原始树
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
  // cacheFlag: 0=缓存，其余值不缓存；meta.cache 为正向标记，true 表示需要缓存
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
        // 同一路径被目录和页面节点重复下发时，保留有 url 的页面节点，
        // 避免重复注册同名子路由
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
        // group 若挂在父级 children 下必须用相对路径，否则 vue-router 报
        // "Non-nested routes must include a leading slash character"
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

  // 父级目录 redirect 只指向接口真实下发的第一个子页面，不预设任何业务首页路径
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

// 从本次生成的路由里收集真实路径，用于注册后自检；不写死任何业务路径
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

// resetRouter 在目标项目可能没有导出，动态 require 避免迁移后整包编译失败
function resetRouterMatcher() {
  try {
    const routerModule = require('@/router')
    if (routerModule && typeof routerModule.resetRouter === 'function') {
      routerModule.resetRouter()
      return true
    }
  } catch (error) {
    console.warn('[menu] resetRouter 不可用，保留已注册路由', error)
  }
  return false
}

// 登录 bootstrap 可能被并发导航重复触发，这里做单例，避免边清 matcher 边 addRoute
let buildingPromise = null

const state = {
  menus: [],
  loaded: false,
  routesAdded: false,
  // 本次动态注册出来的真实路径，守卫用它校验首页目标是否可达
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
    // 只有「菜单已拉且路由已注册」才可复用；上次空菜单导致未注册时必须重试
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
      // 只有真正 addRoute 成功才置位。接口空数据 / 组件全部缺失时保持 false，
      // 下次导航会重新拉取并补注册，不会一次失败就永久锁死动态路由
      const pagePaths = addMenuRoutes(routes)
      if (pagePaths.length) {
        commit('SET_ROUTES_ADDED', true)
        commit('SET_PAGE_PATHS', pagePaths)
      } else {
        console.warn('[menu] 未生成任何动态路由，保持未注册状态以便下次重试')
      }
    }
    return menuState.menus
  },

  // 登录时一次性完成「清 matcher → 清状态 → 拉菜单 → 注册路由」。
  // 以前守卫里 resetRouter 与 resetCurrentMenu 是两个独立 dispatch，
  // 后者失败会让 routesAdded 仍为 true，于是 fetchCurrentMenu 跳过注册，动态路由彻底丢失。
  rebuildCurrentMenu({ dispatch, commit }) {
    if (buildingPromise) return buildingPromise
    const task = Promise.resolve().then(() => {
      if (resetRouterMatcher()) {
        commit('RESET_MENU')
      } else {
        // 没有 resetRouter 时不能清 routesAdded，否则会对同一路径重复 addRoute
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

  // 非登录导航（整页刷新 / 直接输入业务地址 / 上次注册失败）补齐动态路由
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
