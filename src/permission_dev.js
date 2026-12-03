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
  next && next()
}

// 剔除一次性登录参数，保留业务 query
function stripLoginQuery(query) {
  const result = Object.assign({}, query || {})
  delete result.uaaToken
  delete result.appToken
  return result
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

// 导航竞争错误，忽略即可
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

window.addEventListener('unhandledrejection', event => {
  if (isIgnorableNavError(event && event.reason)) event.preventDefault()
})

// 路由方法统一兜底，只重试一次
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
        const location = args[0]
        const target = typeof location === 'string'
          ? location
          : (location && (location.fullPath || location.path))
        const retryLocation = typeof location === 'string'
          ? location
          : Object.assign({}, location, { replace: true })
        if (target && !retrying && window.location.pathname !== target.split('?')[0]) {
          console.warn('[permission] 路由重复导航，使用 replace 重试', target)
          retrying = true
          Promise.resolve(original(retryLocation))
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

// 菜单 cacheFlag → 路由 meta.cache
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
  // menuCode 多级目录、静态路由只有末段时按末段兜底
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

// 统一写 userinfo / userInfo 两个 key，保证缓存始终是对象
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

// 旧值 + 新值覆盖，避免接口失败时把缓存写成 {}
function persistUserCache(data) {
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

// force 时强制刷新，避免切账号复用旧数据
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

// 整页跳转后从 localStorage / Cookie 恢复各类 token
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
// 用户信息缓存不算登录痕迹：守卫入口会写入空对象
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

// 有登录痕迹就按「已登录刷新」处理
function hasLoginEvidence() {
  if (LOGIN_EVIDENCE_KEYS.some(key => {
    const value = localStorage.getItem(key)
    return !isEmptyToken(value) && value !== 'undefined' && value !== 'null'
  })) return true
  if (readCookieToken()) return true
  const cache = readUserCache()
  return !!(cache && Object.keys(cache).length > 0)
}

function restoreTokensFromStorage() {
  const stored = findStoredToken()
  if (!stored) return
  if (typeof getAccessToken === 'function' && isEmptyToken(getAccessToken()) && authUtils.setAccessToken) {
    authUtils.setAccessToken(stored.value)
  }
  if (typeof getToken === 'function' && isEmptyToken(getToken()) && authUtils.setToken) {
    authUtils.setToken(stored.value)
  }
  console.log('[permission] 从存储恢复 token', { key: stored.key })
}

// 全局唯一的会话引导 Promise，避免并发守卫重复登录、重复注册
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
  // 登录接口读 version 缓存，先清掉旧值
  localStorage.removeItem('version')
  localStorage.setItem('uaaToken', uaaToken)
  authUtils.setRefreshToken(uaaToken)

  const loginParams = { uaaToken, account }
  const res = await newToLogin(loginParams)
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

  await rebuildDynamicMenu()

  const [userInfo, functions, paymentInfo] = await Promise.all([
    getUserInfo().catch(warnFetch('getUserInfo')),
    getUserFunctions().catch(warnFetch('getUserFunctions')),
    paymentRequest_getUserInfo().catch(warnFetch('paymentRequest_getUserInfo'))
  ])

  persistUserCache(paymentInfo && paymentInfo.data)

  if (userInfo && userInfo.userExtInfo) {
    localStorage.setItem('url', location.href.replace(location.origin, 'http://localhost:8080'))
    if (userInfo.userExtInfo.userId) authUtils.setUserId(userInfo.userExtInfo.userId)
    if (userInfo.userExtInfo.staffType) authUtils.setUserStaffType(userInfo.userExtInfo.staffType)
  }
  if (userInfo && userInfo.userInfo) authUtils.setName(userInfo.userInfo.name)

  const auth = functions && Array.isArray(functions.data)
    ? functions.data.filter(_ => _.isOn !== 0).map(_ => _.code)
    : []
  localStorage.setItem('buttonPermissions', JSON.stringify(auth))
  setButtonPermissions(auth)
  if (!auth.length) console.warn('[permission] 按钮权限为空，按已登录放行')

  let link = await getHomePage()
  // pm=1 表示业务系统跳入，登录后留在原页面
  const businessEntry = !isEmptyToken(to.query.pm) || !isEmptyToken(to.query.pm1)
  if (businessEntry && to.path !== link) link = to.path
  return { link, preserveQuery: businessEntry }
}

// 只跳真实注册过的动态页面
function resolveRegisteredLink(link) {
  if (router.match(link).matched.length > 0) return link
  const paths = (store.state.menu && store.state.menu.pagePaths) || []
  const hit = paths.find(path => router.match(path).matched.length > 1) ||
    paths.find(path => router.match(path).matched.length > 0)
  if (hit) {
    console.warn('[permission] 首页目标未注册，改用真实动态页面', { link, hit })
    return hit
  }
  console.warn('[permission] 首页目标未注册且无可用动态页面，保持当前导航', link)
  return null
}

// 动态路由注册后 to 仍是旧 matcher 解析的，统一决定重定向 / 重解析 / 放行
function finishNavigation(to, from, done, options) {
  const opts = options || {}
  const routesAdded = !!(store.state.menu && store.state.menu.routesAdded)
  const rematched = router.match(to.fullPath)
  const stale = (!opts.routesAddedAtStart && routesAdded) ||
    ((!to.matched || to.matched.length === 0) && rematched.matched.length > 0)

  if (opts.link) {
    const target = resolveRegisteredLink(opts.link)
    if (target && target !== to.fullPath) {
      const query = opts.preserveQuery ? stripLoginQuery(to.query) : undefined
      console.log('[permission] 重定向到首页', { from: to.fullPath, link: target, query })
      done({ path: target, query, hash: to.hash, replace: true })
      return
    }
  }
  if (stale) {
    const query = stripLoginQuery(to.query)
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

// 首次导航 from 是 START 路由
function isFreshPageLoad(from) {
  if (!from) return true
  return (!from.matched || from.matched.length === 0) && (!from.path || from.path === '/')
}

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

// 控制台可调用：__dumpRoutes('手动')
if (typeof window !== 'undefined') window.__dumpRoutes = tag => dumpAllRoutes(tag || '手动')

router.beforeEach(async(to, from, next) => {
  const done = createDone(next)
  restoreTokensFromStorage()
  ensureUserCache()
  const routesAddedAtStart = !!(store.state.menu && store.state.menu.routesAdded)
  console.log('[permission] beforeEach', {
    to: to && to.fullPath,
    from: from && from.fullPath,
    routesAddedAtStart,
    matched: to && to.matched ? to.matched.length : -1,
    uaaToken: !!(to && to.query && to.query.uaaToken)
  })
  syncRouteCacheMeta(router.options.routes, store.getters.currentMenus)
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
    // 无业务参数时不覆盖已有审批缓存
    const hasApprovalQuery = [
      paymentRequestId, id, taskId, costname, version, nodeName, timeQuantum,
      status, isPageState, projectId, planId, type, processId, projectCode,
      flag, approvalType, jobType, timeYear, timeMonth
    ].some(value => !isEmptyToken(value))
    if (parent !== 'rhzl' && hasApprovalQuery) {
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

  // 整页加载的动态路径被 catch-all 改写时，按真实地址还原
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

  // 刷新场景由 ensureMenuRoutes 重新注册路由，不走登录重建
  const cameFromLogin = pendingLoginBootstrap ||
    !!(from && (from.path === '/login' || from.name === 'login'))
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
    const outcome = await ensureBootstrap(
      `manual:${localStorage.getItem('pm2Token') || ''}`,
      async() => {
        await rebuildDynamicMenu()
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
    // 首次注册可能因 token 恢复晚拿到 401，补一次重试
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
  // 每条分支都要调一次 next()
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
      console.warn('[permission] 按钮权限暂未就绪，先放行页面')
    }
    canTo(to, from, next)
    return
  }
  const stored = findStoredToken()
  if (stored) {
    if (authUtils.setAccessToken) authUtils.setAccessToken(stored.value)
    if (authUtils.setToken) authUtils.setToken(stored.value)
    console.warn('[permission] 从存储恢复 token 后放行', { key: stored.key })
    canTo(to, from, next)
    return
  }
  const sessionReady = !!(store.state.menu && store.state.menu.routesAdded) &&
    (store.getters.currentMenus || []).length > 0
  if (sessionReady) {
    console.warn('[permission] token 读取为空但动态菜单已注册，按已登录放行', to.fullPath)
    canTo(to, from, next)
    return
  }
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
