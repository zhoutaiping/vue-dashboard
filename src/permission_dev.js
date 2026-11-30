import router from './router'
import { getToken, getAccessToken } from '@/util/auth'
import tracker from '@/util/tracker'
import * as authUtils from '@/util/auth'
import { getButtonPermissions, setButtonPermissions } from '@/util/publicData'
import {
  getUserInfo,
  newToLogin,
  paymentRequest_getUserInfo,
  checkHomePage
} from '@/api/login'
import { getUserFunctions } from '@/api/manage/roleFunc'
import Notify from '@/plugins/notify'
import store from '@/store'
import { resolveTrackerMenuFields } from '@/util/menu-tracker'

function canTo(to, from, next) {
  // 旧实现在同路径时 location.reload()，会整页刷新掉刚注册的动态路由和内存 token。
  // vue-router 的 to.query 恒为对象，这个分支本就不会命中，直接去掉。
  next && next()
}

const noteMsg = {
  noPermission: '您当前没有任何权限，请联系管理员～',
  noPermissionOrToken: '您当前没有任何权限或者token已失效, 请重新登陆~',
  noToken: 'token失效,请重新登陆~'
}

function logLoginRedirect(reason, detail) {
  console.error('[permission] 跳转登录页', reason, detail || {})
}

function jumpTo(msg = noteMsg.noPermission, path) {
  Notify.init(msg, {}, function() {
    if (path) {
      logLoginRedirect('jumpTo(full_path)', { path })
      window.location.href = `/login?full_path=${path}`
      return
    }
    logLoginRedirect('jumpTo(默认)', { msg })
    window.top.location.href = '/login'
  })
}
// 导航守卫里 replace 重定向 / 登录并发 push 会产生这类竞争错误，都是无害的
// vue-router 3.5+ 的这类错误未必带 name，只有 _isRouter 标记或固定文案，这里一并识别
function isIgnorableNavError(error) {
  if (!error) return false
  const names = ['NavigationCancelled', 'NavigationDuplicated', 'NavigationRedundant', 'NavigationRedirected']
  if (names.indexOf(error.name) > -1) return true
  if (error._isRouter === true) return true
  return /navigation aborted|redirected when going|avoided redundant navigation|navigation cancelled/i
    .test(String(error.message || ''))
}

function createDone(next) {
  let called = false
  return (...args) => {
    if (called) return
    called = true
    try {
      const result = next(...args)
      if (result && typeof result.catch === 'function') {
        result.catch(error => {
          if (isIgnorableNavError(error)) return
          console.error(error)
        })
      }
      return result
    } catch (error) {
      if (isIgnorableNavError(error)) return
      throw error
    }
  }
}

// 这类竞争错误走全局 unhandledrejection，无法在 next() 返回值上 catch
window.addEventListener('unhandledrejection', event => {
  if (isIgnorableNavError(event && event.reason)) event.preventDefault()
})

// 登录页的 router.push 多数没接 catch，守卫里的 abort/redirect 会冒出 Uncaught (in promise)
// 在路由方法上统一兜底，promise 原样返回，不影响调用方 then
function withNavFailureGuard(method) {
  const original = router[method].bind(router)
  let retrying = false
  router[method] = (...args) => {
    console.log('[permission] router.' + method, args)
    const result = original(...args)
    if (result && typeof result.catch === 'function') {
      result.catch(error => {
        if (!isIgnorableNavError(error)) {
          console.error(error)
          return
        }
        // 登录页 push 首页时可能命中 NavigationDuplicated/Avoided redundant：
        // 只在 router 层重试一次。整页 assign 会清空内存 token 并重走登录流程，
        // 正是"跳到目标页后又回到登录页"的来源之一。
        const location = args[0]
        const target = typeof location === 'string'
          ? location
          : (location && (location.path || location.fullPath))
        if (target && !retrying && window.location.pathname !== target.split('?')[0]) {
          console.warn('[permission] 路由重复导航，使用 replace 重试', target)
          retrying = true
          Promise.resolve(original({ path: target, replace: true }))
            .catch(error => {
              if (!isIgnorableNavError(error)) console.error(error)
            })
            .then(() => { retrying = false }, () => { retrying = false })
        }
      })
    }
    return result
  }
}
withNavFailureGuard('push')
withNavFailureGuard('replace')

// 菜单 cacheFlag → 路由 meta.cache：$route.meta 来自路由记录，只改菜单数据不会反映到 $route
function normalizeCacheKey(value) {
  return String(value === undefined || value === null ? '' : value)
    .trim().replace(/[?#].*$/, '').replace(/^\/+/, '').replace(/\/+$/, '').toLowerCase()
}
function lastCacheSegment(value) {
  const parts = normalizeCacheKey(value).split('/')
  return parts[parts.length - 1] || ''
}
function flattenCachePages(menus) {
  const pages = []
  const walk = list => {
    (Array.isArray(list) ? list : []).forEach(node => {
      if (!node) return
      if ((node.meantype || node.menutype) === 'menu' && String(node.menuCode || '').trim()) {
        const meta = node.meta || {}
        pages.push({
          path: normalizeCacheKey(node.menuCode || node.path),
          name: normalizeCacheKey(node.name || meta.title),
          cache: typeof meta.cache === 'boolean' ? meta.cache : Number(node.cacheFlag) === 0
        })
      }
      walk(node.children)
    })
  }
  walk(menus)
  return pages
}
function findCachePage(pages, route) {
  const keys = [
    normalizeCacheKey(route.menuCode || route.path),
    normalizeCacheKey(route.name),
    normalizeCacheKey(route.meta && route.meta.title)
  ].filter((key, index, all) => key && all.indexOf(key) === index)
  for (let i = 0; i < keys.length; i += 1) {
    const hit = pages.find(page => page.path === keys[i] || page.name === keys[i])
    if (hit) return hit
  }
  // 菜单 menuCode 带多级目录、静态路由只有末段时按末段兜底
  for (let i = 0; i < keys.length; i += 1) {
    const segment = lastCacheSegment(keys[i])
    if (!segment) continue
    const hit = pages.find(page => lastCacheSegment(page.path) === segment)
    if (hit) return hit
  }
  return null
}
function syncRouteCacheMeta(routes, menus) {
  const pages = flattenCachePages(menus)
  const walk = list => {
    (Array.isArray(list) ? list : []).forEach(route => {
      if (!route) return
      if (route.meta) {
        const hit = findCachePage(pages, route)
        if (hit) route.meta.cache = hit.cache
      }
      walk(route.children)
    })
  }
  walk(routes)
}

// 业务组件里同时存在 userinfo / userInfo 两种读法（BrandRecon.vue 的 data() 是
// JSON.parse(localStorage.getItem('userInfo')).account），缓存为 null 时组件创建
// 直接抛 TypeError，整页空白。统一写两个 key，并保证缓存永远是对象。
const USER_CACHE_KEYS = ['userinfo', 'userInfo']

function readUserCache() {
  for (let i = 0; i < USER_CACHE_KEYS.length; i += 1) {
    const raw = localStorage.getItem(USER_CACHE_KEYS[i])
    if (!raw) continue
    try {
      const value = JSON.parse(raw)
      if (value && typeof value === 'object') return value
    } catch (error) {
      // 脏数据继续尝试下一个 key
    }
  }
  return null
}

function writeUserCache(data) {
  const info = Object.assign({}, readUserCache() || {}, data || {})
  const json = JSON.stringify(info)
  USER_CACHE_KEYS.forEach(key => localStorage.setItem(key, json))
  return info
}

function ensureUserCache() {
  return writeUserCache(null)
}

function safeStorageValue(value) {
  return value === null || value === undefined ? '' : value
}

// 用户信息与首页规则依赖的字段一起落盘，value 为 undefined 时不能写字符串 "undefined"
function persistUserCache(data) {
  // 不能先清空缓存：接口偶发失败时 data 为空会把 userinfo 写成 {}，
  // 目标项目若以此判定登录态，就会把已登录用户踢回 /login。
  // writeUserCache 是「旧值 + 新值」覆盖语义，切账号时同名字段会被新数据覆盖。
  const info = writeUserCache(data)
  localStorage.setItem('rolelevel', String(safeStorageValue(info.rolelevel)))
  localStorage.setItem('roleList', String(safeStorageValue(info.roleList)))
  localStorage.setItem('paymentType', String(safeStorageValue(info.paymentType)))
  return info
}

function warnFetch(name) {
  return error => {
    console.warn(`[permission] ${name} 失败`, error)
    return null
  }
}

// 登录链里补齐用户信息缓存；force 时强制刷新，避免切账号复用旧数据
async function loadUserCache(force) {
  if (!force) {
    const cached = readUserCache()
    if (cached && cached.account) return cached
  }
  try {
    const res = await paymentRequest_getUserInfo()
    return persistUserCache(res && res.data)
  } catch (error) {
    console.warn('[permission] 用户信息缓存拉取失败，使用空对象兜底', error)
    return ensureUserCache()
  }
}

function isEmptyToken(value) {
  return value === null || value === undefined || value === ''
}

// 自动登录写 pm2Token / pm1Token / uaaToken，但手动登录（账号密码）的登录函数
// 常常只写 accessToken / token 或 Cookie。整页跳转后必须都能恢复，否则
// current-menu 请求拿不到 authorization → 401 → 被踢回 /login。
const TOKEN_STORAGE_KEYS = [
  'pm2Token',
  'pm1Token',
  'uaaToken',
  'Admin-Token',
  'accessToken',
  'token',
  'oldToken',
  'refreshToken'
]
// 注意：userinfo / userInfo 不能算登录痕迹，守卫入口的 ensureUserCache() 每次都会
// 写入空对象，把它算进去会让未登录用户也永远不会被拦到 /login。
const LOGIN_EVIDENCE_KEYS = TOKEN_STORAGE_KEYS.concat([
  'uaaTokenLong',
  'loginName',
  'buttonPermissions',
  'HomePageStatus',
  'roleList'
])

function readCookieToken() {
  try {
    const cookies = document.cookie ? document.cookie.split(';') : []
    for (let i = 0; i < cookies.length; i += 1) {
      const pair = cookies[i].trim()
      const index = pair.indexOf('=')
      if (index < 0) continue
      const name = pair.slice(0, index)
      if (TOKEN_STORAGE_KEYS.indexOf(name) > -1) {
        return { name, value: decodeURIComponent(pair.slice(index + 1)) }
      }
    }
  } catch (error) {
    // document.cookie 不可用时忽略
  }
  return null
}

function findStoredToken() {
  for (let i = 0; i < TOKEN_STORAGE_KEYS.length; i += 1) {
    const value = localStorage.getItem(TOKEN_STORAGE_KEYS[i])
    if (!isEmptyToken(value) && value !== 'undefined' && value !== 'null') {
      return { key: TOKEN_STORAGE_KEYS[i], value }
    }
  }
  return readCookieToken()
}

// 整页刷新后内存 token 可能全空，但只要 localStorage / Cookie 里还有登录痕迹，
// 就说明这次是「已登录用户刷新页面」，不能当成未登录踢回 /login。
function hasLoginEvidence() {
  if (LOGIN_EVIDENCE_KEYS.some(key => {
    const value = localStorage.getItem(key)
    return !isEmptyToken(value) && value !== 'undefined' && value !== 'null'
  })) return true
  if (readCookieToken()) return true
  // 用户信息缓存里已有真实字段才算痕迹；ensureUserCache() 写的 {} 不算
  const cache = readUserCache()
  return !!(cache && Object.keys(cache).length > 0)
}

// 整页跳转（window.location.href）会清空内存里的 token；
// 从 localStorage / Cookie 恢复，否则拉菜单接口和 goRouter 的 token 判断都会失败并跳回 /login
function restoreTokensFromStorage() {
  const stored = findStoredToken()
  if (!stored) return
  // 目标项目的 getter 可能返回 undefined / '' 而不是 null，只判 === null 会漏恢复，
  // 后续业务请求没有 authorization → 401 → 拦截器整页跳回 /login
  if (typeof getAccessToken === 'function' && isEmptyToken(getAccessToken()) && authUtils.setAccessToken) {
    authUtils.setAccessToken(stored.value)
  }
  if (typeof getToken === 'function' && isEmptyToken(getToken()) && authUtils.setToken) {
    authUtils.setToken(stored.value)
  }
  console.log('[permission] 从存储恢复 token', { key: stored.key })
}

// ============ 登录会话引导：登录 + 拉菜单 + 注册动态路由 ============
// vue-router 3 的三参数守卫只认 next()，不会 await async 守卫返回的 Promise。
// 旧实现把自动登录整条链挂在 .then() 上，守卫同步返回后导航长时间 pending，
// 期间任何新导航都会取消它，之后的 next() 失效；并发守卫还会重复登录、重复注册。
// 这里收敛成「全局唯一、可 await、失败可重试」的 Promise。
let bootstrapPromise = null
let bootstrapKey = ''

function ensureBootstrap(key, runner) {
  if (bootstrapPromise && bootstrapKey === key) return bootstrapPromise
  bootstrapKey = key
  bootstrapPromise = Promise.resolve()
    .then(runner)
    .then(result => ({ ok: true, result }), error => {
      console.error('[permission] 会话引导失败', key, error)
      bootstrapPromise = null
      bootstrapKey = ''
      return { ok: false, error }
    })
  return bootstrapPromise
}

function clearBootstrap() {
  bootstrapPromise = null
  bootstrapKey = ''
}

async function rebuildDynamicMenu() {
  const menus = await store.dispatch('menu/rebuildCurrentMenu')
  syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
  console.log('[permission] 动态路由注册完成', {
    menus: (menus || []).length,
    routesAdded: !!(store.state.menu && store.state.menu.routesAdded)
  })
  return menus
}

async function runAutoLogin(to) {
  localStorage.setItem('uaalLoginSearch', window.location.search)
  let uaaToken = JSON.parse(JSON.stringify(to.query.uaaToken))
  if (Array.isArray(uaaToken)) uaaToken = uaaToken[uaaToken.length - 1]
  const account = to.query.account
  authUtils.setOldToken(uaaToken)
  authUtils.setToken(uaaToken)
  authUtils.setUserAccount(account)
  localStorage.setItem('version', to.query.version || '')
  localStorage.setItem('uaaToken', uaaToken)
  authUtils.setRefreshToken(uaaToken)

  const res = await newToLogin({ uaaToken, account })
  if (Number(res.status) !== 1) {
    const status = Number(res.status || res.code)
    if ([501].includes(status)) {
      return {
        failed: true,
        silent: true,
        redirect: `/login?type=unFollowed&code=${res.status}&full_path=${to.query.pm1 ? to.path : ''}`
      }
    }
    return { failed: true, msg: `${res.msg || res.message} ${transformMsg(status)}` }
  }

  tracker.sendTracker({
    actionDescription: '自动登录',
    actionType: '登录',
    behaviorType: '页面',
    dataSource: 'PC',
    firstLevelMenu: '登录页',
    projectCode: '',
    requestBody: '登录成功',
    screenName: '',
    secondLevelMenu: '登录页'
  })
  localStorage.setItem('version', res.data.version)
  localStorage.setItem('uaaToken', res.data.pm2Token)
  localStorage.setItem('pm1Token', res.data.pm1Token)
  localStorage.setItem('pm2Token', res.data.pm2Token)
  localStorage.setItem('carToken', res.data.carToken || '')
  localStorage.setItem('uaaTokenLong', res.data.uaaToken)
  localStorage.setItem('loginName', account)
  authUtils.setOldToken(res.data.pm2Token)
  authUtils.setToken(res.data.pm2Token)
  authUtils.setRefreshToken(res.data.pm2Token)
  authUtils.setUaaTokenLong(res.data.uaaToken)
  restoreTokensFromStorage()

  // token 落盘后立刻重建动态路由。原来排在 getUserInfo → getUserFunctions 之后，
  // 守卫要等四个串行接口完成才放行，中间被并发导航打断就再也注册不上
  await rebuildDynamicMenu()

  // 三个用户信息接口互不依赖，并行执行缩短守卫 pending 时间；
  // 单个接口失败只降级，不让整条登录链崩掉（否则缓存写不进去，页面会空白）
  const [userInfo, functions, paymentInfo] = await Promise.all([
    getUserInfo().catch(warnFetch('getUserInfo')),
    getUserFunctions().catch(warnFetch('getUserFunctions')),
    paymentRequest_getUserInfo().catch(warnFetch('paymentRequest_getUserInfo'))
  ])

  // 缓存必须在放行导航之前落盘，且同时写 userinfo / userInfo 两个 key。
  // 目标项目组件在 data() 里直接 JSON.parse(getItem('userInfo')).account，
  // 旧代码只写小写 key，组件拿到 null 就抛 TypeError 导致整页空白。
  persistUserCache(paymentInfo && paymentInfo.data)

  if (userInfo && userInfo.userExtInfo) {
    localStorage.setItem('url', location.href.replace(location.origin, 'http://localhost:8080'))
    if (userInfo.userExtInfo.userId) authUtils.setUserId(userInfo.userExtInfo.userId)
    if (userInfo.userExtInfo.staffType) authUtils.setUserStaffType(userInfo.userExtInfo.staffType)
  }
  if (userInfo && userInfo.userInfo) authUtils.setName(userInfo.userInfo.name)

  // 按钮权限接口失败或返回空只降级为空权限，绝不能当成登录失败：
  // 一次接口抖动就把已成功的自动登录踢回 /login 是最常见的误判
  const auth = functions && Array.isArray(functions.data)
    ? functions.data.filter(_ => _.isOn !== 0).map(_ => _.code)
    : []
  localStorage.setItem('buttonPermissions', JSON.stringify(auth))
  setButtonPermissions(auth)
  if (!auth.length) console.warn('[permission] 按钮权限为空，按已登录放行')

  let link = await getHomePage()
  if (to.query.pm1 && to.path !== link) link = to.path
  return { link }
}

// 首页规则给的是业务路径，后端下发的 menuCode 未必一致。
// 只跳真实注册过的动态页面，避免重定向到空白页后再被兜底踢回 /login。
function resolveRegisteredLink(link) {
  if (router.match(link).matched.length > 0) return link
  const paths = (store.state.menu && store.state.menu.pagePaths) || []
  const hit = paths.find(path => router.match(path).matched.length > 1) ||
    paths.find(path => router.match(path).matched.length > 0)
  if (hit) {
    console.warn('[permission] 首页目标未注册，改用真实动态页面', { link, hit })
    return hit
  }
  // 找不到任何可达页面时不要重定向到空白页，否则会被目标项目兜底踢回 /login
  console.warn('[permission] 首页目标未注册且无可用动态页面，保持当前导航', link)
  return null
}

// 动态路由注册后当前 to 仍是旧 matcher 解析的，绝不能直接 next() 放行。
// 统一在这里决定：重定向首页 / 重解析当前导航 / 放行。
function finishNavigation(to, from, done, options) {
  const opts = options || {}
  const routesAdded = !!(store.state.menu && store.state.menu.routesAdded)
  const rematched = router.match(to.fullPath)
  const stale = (!opts.routesAddedAtStart && routesAdded) ||
    ((!to.matched || to.matched.length === 0) && rematched.matched.length > 0)

  if (opts.link) {
    const target = resolveRegisteredLink(opts.link)
    if (target && target !== to.fullPath) {
      console.log('[permission] 重定向到首页', { from: to.fullPath, link: target })
      done({ path: target, replace: true })
      return
    }
  }
  if (stale) {
    // 重解析必须剥掉一次性登录参数，否则带 uaaToken 的重定向会再走一遍自动登录
    const query = Object.assign({}, to.query)
    delete query.uaaToken
    delete query.appToken
    const location = { path: to.path, query, hash: to.hash, replace: true }
    console.log('[permission] 动态路由已注册，重新解析导航', {
      location,
      toMatched: to.matched ? to.matched.length : -1,
      rematched: rematched.matched.length
    })
    done(location)
    return
  }
  goRouter(to, from, done)
}

let pendingLoginBootstrap = false
let loginBootstrapDone = false

// vue-router 3 应用启动后的首次导航，from 是 START 路由（path '/'，matched 为空）。
// 手动登录用 window.location.href 跳业务页时就是这种形态：Vuex / 内存 token /
// 动态路由全空，且 from 不是 /login，不能用 fromLogin 分支识别。
function isFreshPageLoad(from) {
  if (!from) return true
  return (!from.matched || from.matched.length === 0) && (!from.path || from.path === '/')
}

// 登录成功后打印全部路由，检查动态路由是否注册完整。
// matcher.getRoutes() 是 vue-router 3.5+ 才有的，取不到时退回 options.routes。
function flattenRoutes(routes, prefix, out) {
  (Array.isArray(routes) ? routes : []).forEach(route => {
    if (!route) return
    const path = String(route.path || '')
    const full = path.charAt(0) === '/' ? path : `${prefix}/${path}`.replace(/\/+/g, '/')
    out.push({
      path: full,
      name: route.name || '',
      redirect: typeof route.redirect === 'string' ? route.redirect : (route.redirect ? '[动态]' : ''),
      component: route.component ? (route.component.name || 'component') : ''
    })
    flattenRoutes(route.children, full, out)
  })
  return out
}

function dumpAllRoutes(tag) {
  const menus = store.getters.currentMenus || []
  const pagePaths = (store.state.menu && store.state.menu.pagePaths) || []
  let matcherRoutes = []
  try {
    if (router.matcher && typeof router.matcher.getRoutes === 'function') {
      matcherRoutes = router.matcher.getRoutes()
    }
  } catch (error) {
    console.warn('[permission] matcher.getRoutes 读取失败', error)
  }
  const source = matcherRoutes.length ? matcherRoutes : router.options.routes
  const allRoutes = flattenRoutes(source, '', [])
  const checks = pagePaths.map(path => {
    const matched = router.match(path).matched
    return {
      path,
      matched: matched.length,
      names: matched.map(item => item.name || '').join(',')
    }
  })
  const missing = checks.filter(item => item.matched === 0)
  const title = `[permission] 路由快照(${tag}) 共${allRoutes.length}条 / 菜单${menus.length}项 / 页面${pagePaths.length}个 / 未匹配${missing.length}个`
  if (typeof console.groupCollapsed === 'function') {
    console.groupCollapsed(title)
    console.table(allRoutes)
    console.table(checks)
    if (missing.length) console.warn('[permission] 以下菜单路径没有匹配到任何路由', missing)
    console.groupEnd()
  } else {
    console.log(title, { allRoutes, checks, missing })
  }
  return { allRoutes, checks, missing }
}

// 控制台可随时手动调用：__dumpRoutes('手动')
if (typeof window !== 'undefined') window.__dumpRoutes = tag => dumpAllRoutes(tag || '手动')

router.beforeEach(async(to, from, next) => {
  const done = createDone(next)
  restoreTokensFromStorage()
  // 任何组件渲染前都保证 userInfo 缓存是对象，避免 data() 读 null.account 整页崩
  ensureUserCache()
  // 必须在拉菜单 / 注册动态路由之前记录，否则本次导航的 to 用的是旧 matcher 解析结果
  const routesAddedAtStart = !!(store.state.menu && store.state.menu.routesAdded)
  console.log('[permission] beforeEach', {
    to: to && to.fullPath,
    from: from && from.fullPath,
    routesAddedAtStart,
    matched: to && to.matched ? to.matched.length : -1,
    uaaToken: !!(to && to.query && to.query.uaaToken)
  })
  syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
  /*
    to: 路由即将跳到哪
    from: 从哪个路由出来
    next(): 不破坏路由跳转，按照之前的路由正常跳转
    next('/path'): 破坏原来的跳转，跳到新的路由/——————
  */
  if (to && to.query) {
    if (to.query.account) {
      authUtils.setUserAccount(to.query.account)
    }
    const {
      parent = '',
      paymentRequestId = '',
      id = '',
      version = '',
      nodeName = '',
      taskId = '',
      costname = '',
      status = '',
      type = '',
      cur = '',
      processId = '',
      projectId = '',
      planId = '',
      projectCode = '',
      flag = '',
      mode = '',
      approvalType = '',
      isPageState = '', // 付款状态
      timeQuantum = '',
      jobType = '',
      timeYear = '',
      timeMonth = ''
    } = to.query || {}
    if (paymentRequestId || taskId || costname || parent) {
      localStorage.setItem('parent', parent)
    }
    if (parent !== 'rhzl') {
      localStorage.setItem(
        'approvalKey',
        JSON.stringify({
          id: paymentRequestId || id || '',
          taskId: taskId || '',
          mode: mode || '',
          cur: cur || '',
          version: version || '',
          nodeName: nodeName || '',
          timeQuantum: timeQuantum || undefined,
          costname: costname || '',
          status: status || '',
          isPageState: isPageState || '',
          projectId: projectId || '',
          planId: planId || '',
          type: type || '',
          processId: processId || '',
          projectCode: projectCode || '',
          flag: flag || '',
          approvalType: approvalType || '',
          jobType: jobType || '',
          timeYear: timeYear || '',
          timeMonth: timeMonth || ''
        })
      )
    }
  }

  if (to.query.appToken) {
    authUtils.setAccessToken(to.query.appToken)
  }
  if (to.query.uaaToken) {
    const tokenKey = String(to.query.uaaToken)
    const outcome = await ensureBootstrap(`auto:${tokenKey}`, () => runAutoLogin(to))
    const result = outcome.ok ? outcome.result : null
    if (!result || result.failed || !result.link) {
      const reason = !outcome.ok ? '自动登录链异常'
        : (result && result.failed ? '登录接口返回失败' : '首页路径为空')
      logLoginRedirect(reason, {
        to: to.fullPath,
        msg: result && result.msg,
        error: outcome.error
      })
      if (!result || !result.silent) {
        jumpTo((result && result.msg) || noteMsg.noPermissionOrToken)
      }
      clearBootstrap()
      done({ path: (result && result.redirect) || '/login', replace: true })
      return
    }
    loginBootstrapDone = true
    pendingLoginBootstrap = false
    localStorage.removeItem('lastWasLogin')
    dumpAllRoutes('自动登录')
    finishNavigation(to, from, done, { link: result.link, routesAddedAtStart })
    return
  }

  // 手动登录若用 window.location.href 整页跳到动态路由路径（/home/homePage 等），
  // SPA 重启时 matcher 里只有静态路由，末尾的 catch-all（* → /login 或 /404）会在
  // 守卫注册动态路由之前就改写导航，守卫看到的 to 已经是 /login，于是菜单永远不注册、
  // 页面停在登录页。用浏览器真实地址还原目标，先补注册再重新导航。
  const realPath = window.location.pathname
  const pathRewritten = realPath && realPath !== '/' && realPath !== '/login' &&
    realPath !== to.path && isFreshPageLoad(from)
  if (pathRewritten) {
    console.log('[permission] 整页加载的动态路径被 catch-all 改写', {
      realPath,
      toPath: to.path,
      redirectedFrom: to.redirectedFrom && to.redirectedFrom.fullPath,
      hasLoginEvidence: hasLoginEvidence()
    })
    restoreTokensFromStorage()
    try {
      await store.dispatch('menu/ensureMenuRoutes')
      syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
    } catch (error) {
      console.warn('[menu] 还原动态路由失败', error)
    }
    dumpAllRoutes('整页还原')
    done({ path: realPath, query: to.query, hash: to.hash, replace: true })
    return
  }

  if (to.path === '/login' || to.name === 'login') {
    // 进入登录页 = 新会话：只重置内存引导状态，不再把 lastWasLogin 写进 localStorage。
    // 该标记在整页刷新后仍残留，会让后续任意页面跳转被误判为「刚登录」，
    // 从而 rebuildCurrentMenu() → resetRouter() 清空动态路由，跳转失败并被踢回登录页。
    clearBootstrap()
    localStorage.removeItem('lastWasLogin')
    pendingLoginBootstrap = true
    loginBootstrapDone = false
    console.log('[permission] 进入登录页，重置会话引导', {
      realPath: window.location.pathname,
      hasLoginEvidence: hasLoginEvidence(),
      fresh: isFreshPageLoad(from)
    })
    done()
    return
  }

  // 不用 localStorage 标记判断来源：整页刷新会清空内存状态但标记还在。
  // 刷新场景由 menu/ensureMenuRoutes 重新注册动态路由即可，无需走登录重建。
  const cameFromLogin = pendingLoginBootstrap ||
    !!(from && (from.path === '/login' || from.name === 'login'))
  // 只引导一次；动态路由注册后重解析的守卫里 from 仍是 /login，不能重复清 matcher
  const fromLogin = cameFromLogin && !loginBootstrapDone
  console.log('[permission] 导航', {
    to: to.fullPath,
    from: from && from.fullPath,
    fromLogin,
    routesAddedAtStart
  })

  if (fromLogin) {
    loginBootstrapDone = true
    pendingLoginBootstrap = false
    localStorage.removeItem('lastWasLogin')
    // 一个 action 完成「清 matcher → 清状态 → 拉菜单 → 注册」，保证状态与 matcher 同步
    const outcome = await ensureBootstrap(
      `manual:${localStorage.getItem('pm2Token') || ''}`,
      async() => {
        await rebuildDynamicMenu()
        // 手动登录强制刷新 userInfo 缓存，否则依赖它的页面也会空白
        await loadUserCache(true)
      }
    )
    if (!outcome.ok) {
      clearBootstrap()
      try {
        await store.dispatch('menu/ensureMenuRoutes')
      } catch (error) {
        console.warn('[menu] 动态路由补齐失败', error)
      }
    }
    dumpAllRoutes('手动登录')
  } else {
    // 手动登录整页跳到业务页时 SPA 重新加载，内存 token 已清空。
    // 必须重新恢复 token 再拉菜单，否则 current-menu 401 → 路由注册失败 → 跳回 /login。
    const fresh = isFreshPageLoad(from)
    if (fresh) {
      restoreTokensFromStorage()
      console.log('[permission] 整页加载首屏', {
        to: to.fullPath,
        hasLoginEvidence: hasLoginEvidence()
      })
    }
    try {
      await store.dispatch('menu/ensureMenuRoutes')
      syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
    } catch (error) {
      console.warn('[menu] 动态路由补齐失败，保留静态路由', error)
    }
    // 首次注册可能因 token 恢复时机晚拿到 401，补一次恢复 + 重试，避免菜单永久为空
    if (!(store.state.menu && store.state.menu.routesAdded)) {
      restoreTokensFromStorage()
      try {
        await store.dispatch('menu/refreshCurrentMenu')
        syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
      } catch (error) {
        console.warn('[menu] 动态路由重试失败', error)
      }
    }
    if (fresh && hasLoginEvidence()) {
      try {
        await loadUserCache()
      } catch (error) {
        console.warn('[permission] 用户信息缓存补齐失败', error)
      }
    }
  }

  if (getButtonPermissions().length === 0 && localStorage.getItem('buttonPermissions')) {
    try {
      const saved = JSON.parse(localStorage.getItem('buttonPermissions') || '[]')
      if (saved.length) setButtonPermissions(saved)
    } catch (error) {
      console.warn('[permission] buttonPermissions 解析失败', error)
    }
  }

  console.log('[menu] 路由检查', {
    path: to.fullPath,
    menus: (store.getters.currentMenus || []).length,
    routesAdded: !!(store.state.menu && store.state.menu.routesAdded),
    toMatched: to.matched ? to.matched.length : -1,
    matched: router.match(to.fullPath).matched.length
  })

  finishNavigation(to, from, done, { routesAddedAtStart })

  // 页面标题、一级 / 二级菜单名称统一优先取登录时格式化后的接口菜单数据
  const menuFields = resolveTrackerMenuFields(store.getters.currentMenus, to) || {
    firstLevelMenu: to.meta.firstLevelMenu || '',
    secondLevelMenu: to.meta.title || to.name || ''
  }
  const title = menuFields.secondLevelMenu || to.meta.title || to.name || ''

  tracker.sendTracker({
    actionDescription: `进入${title}`,
    actionType: '进入',
    behaviorType: '页面',
    dataSource: 'PC',
    firstLevelMenu: `${menuFields.firstLevelMenu || ''}`,
    projectCode: '',
    requestBody: '',
    screenName: '',
    secondLevelMenu: `${menuFields.secondLevelMenu || ''}`
  })
})

// 全局后置守卫：捕获「进入页面」动作（to 为即将进入的页面）
router.afterEach(to => {})

function transformMsg(status) {
  if ([501, 502].includes(status)) return '，请联系管理员处理!'
  if (status === 510) {
    return '，请扫码关注公众号后登陆! '
  }
  if (status === 511) {
    return '，请重新扫码登陆! '
  }
  if (status === 512) {
    return '，请到公众号完善用户信息! '
  }
  return ''
}

function goRouter(to, from, next) {
  // 守卫的每条分支都必须调用一次 next()，否则导航会永久 pending，
  // 后续任何并发导航都会把它取消，动态路由注册结果也就丢了。
  if (!isEmptyToken(getAccessToken()) && !isEmptyToken(getToken())) {
    const buttonPermissions = getButtonPermissions()
    if (buttonPermissions && buttonPermissions.length) {
      canTo(to, from, next)
      return
    }
    let permissions = []
    try {
      permissions = JSON.parse(localStorage.getItem('buttonPermissions') || '[]')
    } catch (error) {
      console.warn('[permission] buttonPermissions 解析失败', error)
    }
    if (permissions.length) {
      setButtonPermissions(permissions)
    } else {
      // 按钮权限只控制按钮显隐，不该阻塞页面导航。旧实现在这里启动轮询并
      // location.reload()，会整页刷新掉刚注册的动态路由、清空内存 token。
      console.warn('[permission] 按钮权限暂未就绪，先放行页面')
    }
    canTo(to, from, next)
    return
  }
  // 整页跳转后内存 token 丢失，但 localStorage / Cookie 里还有登录接口写入的 token
  const stored = findStoredToken()
  if (stored) {
    if (authUtils.setAccessToken) authUtils.setAccessToken(stored.value)
    if (authUtils.setToken) authUtils.setToken(stored.value)
    console.warn('[permission] 从存储恢复 token 后放行', { key: stored.key })
    canTo(to, from, next)
    return
  }
  // 动态菜单是带 token 才能拉到的，它已注册就说明本次会话有效。
  // token getter 瞬时读空（内存变量被清 / 双 token 模型差异）不该把用户踢回登录页。
  const sessionReady = !!(store.state.menu && store.state.menu.routesAdded) &&
    (store.getters.currentMenus || []).length > 0
  if (sessionReady) {
    console.warn('[permission] token 读取为空但动态菜单已注册，按已登录放行', to.fullPath)
    canTo(to, from, next)
    return
  }
  // 手动登录整页跳到 /home/homePage 时，SPA 重新加载导致 store 和内存 token 全空，
  // 上面两个条件都不成立。但只要登录函数写过任一登录痕迹，就必须按「已登录刷新」放行，
  // 让守卫重新注册动态路由；否则会误判未登录，直接踢回 /login。
  if (hasLoginEvidence()) {
    console.warn('[permission] 存在登录痕迹，判定为整页刷新，按已登录放行', {
      to: to.fullPath,
      from: from && from.fullPath
    })
    canTo(to, from, next)
    return
  }
  logLoginRedirect('token 与会话均无效', {
    to: to.fullPath,
    accessToken: getAccessToken(),
    token: getToken()
  })
  next('/login')
}

async function getHomePage() {
  try {
    const record = await checkHomePage()
    localStorage.setItem('HomePageStatus', `${record.data}` || 0)
    const buttonPermissions = getButtonPermissions() || []
    const roleList = localStorage.getItem('roleList') || ''

    if (buttonPermissions.includes('RAA4') || roleList.includes('超级管理员')) {
      return '/home/homePage'
    } else if ((Number(record.data) > 0 && buttonPermissions.includes('RAA1')) || roleList.includes('超级管理员')) {
      return '/home/dashboard'
    }

    return '/todos/list'
  } catch (error) {
    localStorage.setItem('HomePageStatus', '0')
    return '/todos/list'
  }
}

router.afterEach(() => {})
