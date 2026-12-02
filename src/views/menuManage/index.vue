<template>
  <div class="menu-manage">
    <div ref="header" class="menu-manage__header">
      <el-form
        :model="searchForm"
        :inline="true"
        size="mini"
        label-width="64px"
        class="menu-manage__search-form"
      >
        <div class="menu-manage__search-bar">
          <div class="menu-manage__search-fields">
            <el-form-item
              v-for="field in primarySearchFields"
              :key="field.key"
              :label="field.label"
            >
              <el-select
                v-if="field.options"
                v-model="searchForm[field.key]"
                clearable
                :placeholder="field.placeholder"
                class="menu-manage__search-input"
              >
                <el-option
                  v-for="option in field.options"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
              <el-input
                v-else
                v-model="searchForm[field.key]"
                clearable
                :placeholder="field.placeholder"
                :prefix-icon="field.key === 'keyword' ? 'el-icon-search' : ''"
                class="menu-manage__search-input"
                @keyup.enter.native="handleSearch"
              />
            </el-form-item>
            <template v-if="searchExpanded">
              <div class="menu-manage__search-break" />
              <el-form-item
                v-for="field in extraSearchFields"
                :key="field.key"
                :label="field.label"
                class="menu-manage__search-item--extra"
              >
                <el-select
                  v-if="field.options"
                  v-model="searchForm[field.key]"
                  clearable
                  :placeholder="field.placeholder"
                  class="menu-manage__search-input"
                >
                  <el-option
                    v-for="option in field.options"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value"
                  />
                </el-select>
                <el-input
                  v-else
                  v-model="searchForm[field.key]"
                  clearable
                  :placeholder="field.placeholder"
                  class="menu-manage__search-input"
                  @keyup.enter.native="handleSearch"
                />
              </el-form-item>
            </template>
          </div>
          <div class="menu-manage__search-actions">
            <el-button
              size="mini"
              native-type="button"
              :icon="searchExpanded ? 'el-icon-arrow-up' : 'el-icon-arrow-down'"
              @click="toggleSearchExpanded"
            >
              {{ searchExpanded ? '收起' : '更多' }}
            </el-button>
            <el-button size="mini" native-type="button" @click="resetSearch">重置</el-button>
            <el-button type="primary" size="mini" native-type="button" @click="handleSearch">查询</el-button>
          </div>
        </div>
      </el-form>
      <div class="menu-manage__table-toolbar">
        <el-button type="primary" size="mini" icon="el-icon-plus" @click="handleAddTop">新增</el-button>
        <el-button class="menu-manage__ghost-btn" size="mini" @click="toggleExpandAll">
          {{ expandAll ? '全部收起' : '全部展开' }}
        </el-button>
      </div>
    </div>
    <el-table
      ref="table"
      v-loading="loading"
      :data="tableData"
      row-key="id"
      :tree-props="{ children: 'children' }"
      :height="tableHeight"
      class="menu-manage__table"
      element-loading-text="加载中..."
      border
      size="mini"
      @expand-change="syncExpandState"
    >
      <el-table-column
        prop="name"
        fixed="left"
        label="菜单名称"
        width="140"
        class-name="menu-name-cell"
        label-class-name="menu-name-cell"
        header-align="center"
        align="left"
      >
        <template slot-scope="{ row }">
          <span class="menu-name" :title="row.name" v-html="highlightMatch(row.name)" />
        </template>
      </el-table-column>

      <el-table-column label="图标" width="50" align="center">
        <template slot-scope="{ row }">
          <Icon v-if="iconExists(row.icon)" :name="row.icon" class="menu-svg-icon" />
          <i v-else-if="row.icon" :class="legacyIconClass(row.icon)" class="menu-icon" />
          <span v-else class="menu-icon--empty">--</span>
        </template>
      </el-table-column>

      <el-table-column prop="code" label="权限编码" min-width="100" header-align="center" align="left">
        <template slot-scope="{ row }">
          <span class="cell-ellipsis" :title="row.code" v-html="highlightMatch(row.code)" />
        </template>
      </el-table-column>

      <el-table-column label="菜单类型" width="70" align="center">
        <template slot-scope="{ row }">
          <el-tag size="mini" effect="plain" :type="meantypeTag(row)">{{ meantypeText(row) }}</el-tag>
        </template>
      </el-table-column>

      <el-table-column label="是否显示" width="70" align="center">
        <template slot-scope="{ row }">
          {{ sidebarShowText(row) }}
        </template>
      </el-table-column>

      <el-table-column label="是否缓存" width="70" align="center">
        <template slot-scope="{ row }">
          {{ cacheFlagText(row) }}
        </template>
      </el-table-column>

      <el-table-column prop="menuCode" label="前端菜单编码" min-width="130" header-align="center" align="left">
        <template slot-scope="{ row }">
          <span class="cell-ellipsis" :title="row.menuCode" v-html="highlightMatch(row.menuCode)" />
        </template>
      </el-table-column>

      <el-table-column
        prop="url"
        label="路由地址（URL）"
        min-width="170"
        header-align="center"
        align="left"
        class-name="menu-url-cell"
      >
        <template slot-scope="{ row }">
          <span class="menu-url" v-html="highlightMatch(row.url || '--')" />
        </template>
      </el-table-column>

      <el-table-column label="绑定接口" min-width="130" header-align="center" align="left">
        <template slot-scope="{ row }">
          <el-tooltip v-if="apiPathsOf(row).length" placement="top" :open-delay="300">
            <div slot="content" style="max-width: 420px; line-height: 1.5; word-break: break-all;">
              <div v-for="(path, index) in apiPathsOf(row)" :key="index">{{ path }}</div>
            </div>
            <span class="cell-ellipsis" v-html="highlightMatch(apiPathsText(row))" />
          </el-tooltip>
          <span v-else class="cell-ellipsis">--</span>
        </template>
      </el-table-column>

      <el-table-column label="排序操作" width="100" align="center">
        <template slot-scope="{ row }">
          <div class="sort-btns">
            <el-button size="mini" class="sort-btn" :disabled="isFirstSibling(row)" @click.stop="handleMove(row, 'up')">
              <i class="el-icon-caret-top" /> 上移
            </el-button>
            <el-button
              size="mini"
              class="sort-btn"
              :disabled="isLastSibling(row)"
              @click.stop="handleMove(row, 'down')"
            >
              <i class="el-icon-caret-bottom" /> 下移
            </el-button>
          </div>
        </template>
      </el-table-column>

      <el-table-column label="操作" width="130" align="center" fixed="right">
        <template slot-scope="{ row }">
          <el-button type="text" size="mini" class="link-btn" @click.stop="handleEdit(row)">编辑</el-button>
          <el-button
            type="text"
            size="mini"
            class="link-btn link-btn--add"
            @click.stop="handleAddChild(row)"
          >新增下级</el-button>
          <el-button
            type="text"
            size="mini"
            class="link-btn link-btn--danger"
            @click.stop="handleDelete(row)"
          >删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <menu-form-drawer
      :visible.sync="drawerVisible"
      :mode="drawerMode"
      :row="editingRow"
      :pid="drawerPid"
      :tree="rawList"
      @saved="fetchList"
    />
  </div>
</template>

<script>
import { qryMenuList, deleteMenu, moveMenu } from '@/api/menuManage'
import { fixMenuCodeByUrl as runMenuCodeFix } from '@/api/menuDataFix'
import { iconExists as hasIcon, legacyIconClass as legacyIcon } from '@/icons/menuIcons'
import { effectiveMeantype, meantypeLabel, meantypeTagType, isButtonMeantype } from '@/utils/menu-type'
import { apiPathsOf, apiPathsText } from '@/utils/menu-api-paths'
import { emptyMenuSearch, buildMenuSearchParams } from '@/utils/menu-search'
import { normalizeMenuTree } from '@/utils/menu-tree'
import MenuFormDrawer from './components/MenuFormDrawer'

// 列表查询按接口 MenuTreeReqDTO 的可用值，独立于表单 / 展示用的菜单类型枚举
const MEANTYPE_SEARCH_OPTIONS = [
  { value: 'directory', label: '目录' },
  { value: 'menu', label: '菜单' },
  { value: 'tab', label: 'Tab页' },
  { value: 'button', label: '按钮' }
]

const SEARCH_FIELDS = [
  { key: 'keyword', label: '模糊搜索', placeholder: '模糊搜索' },
  { key: 'name', label: '菜单名称', placeholder: '项目总览' },
  { key: 'code', label: '权限编码', placeholder: 'RAA1/A' },
  { key: 'menuCode', label: '菜单编码', placeholder: 'dashboard' },
  { key: 'url', label: '路由地址', placeholder: '/assets/list' },
  { key: 'apiPath', label: '接口路径', placeholder: '/project/test' },
  { key: 'meantype', label: '菜单类型', placeholder: '全部类型', options: MEANTYPE_SEARCH_OPTIONS }
]
const COLLAPSED_SEARCH_COUNT = 5

export default {
  name: 'MenuManage',
  components: { MenuFormDrawer },
  data() {
    return {
      loading: false,
      searchForm: emptyMenuSearch(),
      searchExpanded: false,
      appliedParams: {},
      rawList: [],
      listSeq: 0,
      expandAll: false,
      parentCount: 0,
      expandedCount: 0,
      batchSyncing: false,
      tableHeight: 560,
      resizeObserver: null,
      expandedOnce: false,
      expandAllBeforeSearch: null,
      drawerVisible: false,
      drawerMode: 'add', // add 新增顶级 / addChild 新增下级 / edit 编辑
      editingRow: null,
      drawerPid: 0
    }
  },
  computed: {
    primarySearchFields() {
      return SEARCH_FIELDS.slice(0, COLLAPSED_SEARCH_COUNT)
    },
    extraSearchFields() {
      return SEARCH_FIELDS.slice(COLLAPSED_SEARCH_COUNT)
    },
    searchParams() {
      return buildMenuSearchParams(this.searchForm)
    },
    highlightTerms() {
      return Object.keys(this.appliedParams)
        // meantype 是枚举筛选值，不参与表格文本高亮
        .filter(key => key !== 'meantype')
        .map(key => this.appliedParams[key])
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)
    },
    tableData() {
      return this.rawList
    }
  },
  mounted() {
    window.addEventListener('resize', this.updateTableHeight)
    this.$nextTick(() => {
      this.updateTableHeight()
      this.observeHeaderSize()
      this.fetchList()
    })
  },
  beforeDestroy() {
    window.removeEventListener('resize', this.updateTableHeight)
    if (this.resizeObserver) this.resizeObserver.disconnect()
  },
  methods: {
    handleSearch() {
      const params = this.searchParams
      this.appliedParams = params
      if (Object.keys(params).length) {
        if (this.expandAllBeforeSearch === null) this.expandAllBeforeSearch = this.expandAll
        this.expandAll = true
      }
      this.fetchList(params)
    },
    toggleSearchExpanded() {
      this.searchExpanded = !this.searchExpanded
      this.$nextTick(this.updateTableHeight)
    },
    resetSearch() {
      this.searchForm = emptyMenuSearch()
      this.appliedParams = {}
      if (this.expandAllBeforeSearch !== null) {
        this.expandAll = this.expandAllBeforeSearch
        this.expandAllBeforeSearch = null
      }
      this.fetchList({})
    },
    handleFixMenuCode() {
      const onError = e => this.$message.error(`修复失败：${(e && e.message) || '请求异常'}`)
      this.$confirm(
        '将遍历菜单树，把非按钮类型中 url 有值的节点：menuCode 改为原 url 值，url 改为 @/view + 原 url。已修复过的节点会自动跳过。',
        '批量修复 menuCode / url',
        {
          confirmButtonText: '执行修复',
          cancelButtonText: '仅预演',
          distinguishCancelAndClose: true,
          type: 'warning'
        }
      ).then(
        () => this.fixMenuCodeByUrl({ dryRun: false }),
        action => {
          if (action === 'cancel') return this.fixMenuCodeByUrl({ dryRun: true })
        }
      ).catch(onError)
    },
    async fixMenuCodeByUrl(options) {
      let result
      try {
        result = await runMenuCodeFix(options || {})
      } catch (e) {
        this.$message.error(`修复失败：${(e && e.message) || '请求异常'}`)
        return null
      }
      const dryRun = !!(options && options.dryRun)
      if (dryRun) console.log('[menuCode 预演]', result.details)
      const prefix = dryRun ? '预演' : '修复'
      const summary = dryRun
        ? `遍历 ${result.total} 个节点，命中 ${result.matched} 条，未提交任何修改`
        : `遍历 ${result.total} 个节点，命中 ${result.matched} 条，已更新 ${result.updated} 条`
      const reason = result.failures.length
        ? `；失败 ${result.failures.length} 条，首个原因：${result.failures[0].msg}`
        : ''
      if (result.failures.length) {
        this.$message.warning(`${prefix}完成：${summary}${reason}`)
      } else {
        this.$message.success(`${prefix}完成：${summary}`)
      }
      if (!dryRun && result.updated) this.fetchList()
      return result
    },
    isOk(res) {
      return !!res && (res.code === 200 || res.code === 0)
    },
    iconExists(name) {
      return hasIcon(name)
    },
    legacyIconClass(name) {
      return legacyIcon(name)
    },
    menutypeOf(row) {
      return effectiveMeantype(row)
    },
    meantypeText(row) {
      return meantypeLabel(this.menutypeOf(row))
    },
    meantypeTag(row) {
      return meantypeTagType(this.menutypeOf(row))
    },
    flagText(row, field, zeroText, oneText) {
      if (isButtonMeantype(this.menutypeOf(row))) return '--'
      const value = row[field]
      if (value === 0 || value === '0') return zeroText
      if (value === 1 || value === '1') return oneText
      return '--'
    },
    sidebarShowText(row) {
      return this.flagText(row, 'sidebarShow', '显示', '不显示')
    },
    cacheFlagText(row) {
      return this.flagText(row, 'cacheFlag', '缓存', '不缓存')
    },
    apiPathsOf,
    apiPathsText,
    isLocked(row) {
      return row.regular === 0 || row.regular === '0'
    },
    updateTableHeight() {
      const table = this.$refs.table
      const top = table && table.$el ? table.$el.getBoundingClientRect().top : 172
      const height = Math.max(240, window.innerHeight - top - 16)
      if (this.tableHeight === height) return
      this.tableHeight = height
      this.$nextTick(() => {
        if (table && typeof table.doLayout === 'function') table.doLayout()
      })
    },
    observeHeaderSize() {
      if (!window.ResizeObserver || !this.$refs.header) return
      this.resizeObserver = new window.ResizeObserver(() => this.updateTableHeight())
      this.resizeObserver.observe(this.$refs.header)
    },
    async fetchList(params) {
      const query = params || this.searchParams
      const seq = ++this.listSeq
      this.loading = true
      try {
        const res = await qryMenuList(query)
        if (seq !== this.listSeq) return
        const list = normalizeMenuTree(res)
        // 接口只要返回了可解析的节点就渲染，避免包装结构或非根节点数据被判为失败
        if (!this.isOk(res) && !list.length) {
          this.rawList = []
          this.$message.error((res && res.msg) || '菜单列表加载失败')
          return
        }
        this.rawList = list
        this.$nextTick(() => {
          this.updateTableHeight()
          if (!this.expandedOnce) {
            this.expandedOnce = true
            this.expandFirstParent()
          }
          this.restoreExpandState()
        })
      } catch (error) {
        if (seq !== this.listSeq) return
        this.rawList = []
        this.$message.error((error && error.message) || '菜单列表加载失败')
      } finally {
        if (seq === this.listSeq) this.loading = false
      }
    },
    countTree(list) {
      return (list || []).reduce((sum, item) => sum + 1 + this.countTree(item.children), 0)
    },
    highlightMatch(value) {
      const text = String(value || '')
      const escaped = this.escapeHtml(text)
      const pattern = this.highlightTerms
        .map(term => this.escapeRegExp(this.escapeHtml(term)))
        .filter(Boolean)
        .join('|')
      if (!pattern) return escaped
      return escaped.replace(new RegExp(pattern, 'ig'), match => `<em class="menu-search__hit">${match}</em>`)
    },
    escapeRegExp(value) {
      return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    },
    escapeHtml(text) {
      return String(text || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
    },
    expandFirstParent() {
      if (this.expandAll || Object.keys(this.appliedParams).length || !this.$refs.table) return
      const first = this.tableData.find(item => (item.children || []).length)
      if (first) this.$refs.table.toggleRowExpansion(first, true)
    },
    rowKeyValue(row, rowKey) {
      if (typeof rowKey === 'function') return rowKey(row)
      return row[rowKey || 'id']
    },
    collectParents() {
      const parents = []
      const stack = (this.tableData || []).slice()
      while (stack.length) {
        const row = stack.pop()
        if (!row) continue
        const children = row.children || []
        if (children.length) parents.push(row)
        for (let i = 0; i < children.length; i += 1) stack.push(children[i])
      }
      return parents
    },
    refreshExpandState() {
      const table = this.$refs.table
      const treeData = (table && table.store && table.store.states && table.store.states.treeData) || {}
      const keys = Object.keys(treeData)
      let parentCount = 0
      let expandedCount = 0
      for (let i = 0; i < keys.length; i += 1) {
        const node = treeData[keys[i]]
        if (node && node.children && node.children.length) {
          parentCount += 1
          if (node.expanded) expandedCount += 1
        }
      }
      this.parentCount = parentCount
      this.expandedCount = expandedCount
      this.expandAll = parentCount > 0 && expandedCount === parentCount
    },
    applyExpandAll() {
      const table = this.$refs.table
      if (!table) return
      const store = table.store
      const states = store && store.states
      const treeData = (states && states.treeData) || {}
      const expand = !!this.expandAll
      const parents = this.collectParents()
      let written = 0

      this.batchSyncing = true
      for (let i = 0; i < parents.length; i += 1) {
        const key = this.rowKeyValue(parents[i], states && states.rowKey)
        const node = treeData[key]
        if (node && 'expanded' in node) {
          if (node.expanded !== expand) node.expanded = expand
          written += 1
        }
      }
      if (written !== parents.length && table.toggleRowExpansion) {
        for (let i = 0; i < parents.length; i += 1) {
          table.toggleRowExpansion(parents[i], expand)
        }
      }
      this.batchSyncing = false

      if (store && store.updateTableScrollY) store.updateTableScrollY()
      this.parentCount = parents.length
      this.expandedCount = expand ? parents.length : 0
    },
    syncExpandState(row, expanded) {
      if (this.batchSyncing) return
      if (typeof expanded !== 'boolean') {
        this.refreshExpandState()
        return
      }
      if (expanded) this.expandedCount += 1
      else this.expandedCount -= 1
      if (this.expandedCount < 0) this.expandedCount = 0
      if (this.expandedCount > this.parentCount) this.expandedCount = this.parentCount
      this.expandAll = this.parentCount > 0 && this.expandedCount === this.parentCount
    },
    restoreExpandState() {
      this.$nextTick(() => {
        this.$nextTick(() => {
          if (this.expandAll) this.applyExpandAll()
          this.refreshExpandState()
        })
      })
    },
    toggleExpandAll() {
      this.expandAll = !this.expandAll
      this.$nextTick(this.applyExpandAll)
    },
    siblingsOf(row) {
      const find = (list, pid) => {
        if (!Number(pid)) return list
        for (let i = 0; i < (list || []).length; i += 1) {
          const node = list[i]
          if (node.id === Number(pid)) return node.children || []
          const hit = find(node.children, pid)
          if (hit) return hit
        }
        return null
      }
      return find(this.rawList, row.pid) || []
    },
    siblingIndex(row) {
      return this.siblingsOf(row).findIndex(item => item.id === row.id)
    },
    isFirstSibling(row) {
      return this.isLocked(row) || this.siblingIndex(row) <= 0
    },
    isLastSibling(row) {
      const list = this.siblingsOf(row)
      return this.isLocked(row) || this.siblingIndex(row) >= list.length - 1
    },
    findNode(list, id) {
      for (let i = 0; i < (list || []).length; i += 1) {
        const node = list[i]
        if (node.id === Number(id)) return node
        const hit = this.findNode(node.children, id)
        if (hit) return hit
      }
      return null
    },
    async handleMove(row, direction) {
      if (this.isLocked(row)) {
        this.$message.warning('该菜单已锁定，不可移动')
        return
      }
      const res = await moveMenu({ id: row.id, direction: String(direction).toUpperCase() })
      if (!this.isOk(res)) {
        this.$message.error((res && res.msg) || '排序失败')
        return
      }
      this.$message.success('排序成功')
      this.fetchList()
    },
    handleAddTop() {
      this.drawerMode = 'add'
      this.editingRow = null
      this.drawerPid = 0
      this.drawerVisible = true
    },
    handleAddChild(row) {
      this.drawerMode = 'addChild'
      this.editingRow = null
      this.drawerPid = row.id
      this.drawerVisible = true
    },
    handleEdit(row) {
      this.drawerMode = 'edit'
      this.editingRow = row
      this.drawerPid = 0
      this.drawerVisible = true
    },
    handleDelete(row) {
      const childCount = this.countTree(row.children)
      const that = this
      const tip = childCount > 0 ? `，其下 ${childCount} 个子节点也将一并删除` : ''
      this.$confirm(`确认删除菜单「${row.name}」吗？${tip}`, '提示', {
        type: 'warning',
        confirmButtonText: '确定',
        cancelButtonText: '取消'
      })
        .then(() => that.doDelete(row))
        .catch(() => { })
    },
    async doDelete(row) {
      const res = await deleteMenu(row.id)
      if (!this.isOk(res)) {
        this.$message.error((res && res.msg) || '删除失败')
        return
      }
      this.$message.success('删除成功')
      this.fetchList()
    }
  }
}
</script>

<style lang="scss" scoped>
.menu-manage {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: calc(100vh - 84px);
  min-height: 0;
  padding: 16px;
  overflow: hidden;

  &__header {
    flex: 0 0 auto;
    min-width: 0;
    margin-bottom: 8px;
  }

  &__search-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }

  &__search-fields {
    flex: 1 1 600px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  &__search-form .el-form-item {
    flex: 1 1 170px;
    display: flex;
    align-items: center;
    min-width: 0;
    margin: 0;
  }

  &__search-break {
    flex: 0 0 100%;
    width: 100%;
    height: 0;
  }

  &__search-item--extra {
    flex: 0 1 220px;
    max-width: 220px;
  }

  &__search-input {
    width: 100%;
  }

  &__search-actions {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: flex-end;
    align-self: flex-start;
    gap: 8px;
    margin-left: auto;
    white-space: nowrap;
  }

  &__table-toolbar {
    display: flex;
    justify-content: flex-start;
    gap: 8px;
    margin-top: 8px;
  }

  &__table {
    flex: 1 1 auto;
    min-height: 0;
    width: 100%;
  }

  &__ghost-btn {
    margin-left: 0;
  }
}

::v-deep .menu-manage__search-form .el-form-item__label {
  flex: 0 0 64px;
  float: none;
  width: 64px;
  padding-right: 6px;
  text-align: right;
}

::v-deep .menu-manage__search-form .el-form-item__content {
  flex: 1;
  min-width: 0;
  margin-left: 0 !important;
}

::v-deep .menu-manage__search-actions .el-button + .el-button {
  margin-left: 0;
}

::v-deep .menu-manage__table-toolbar .el-button + .el-button {
  margin-left: 0;
}

$menu-expand-width: 20px;
$menu-expand-gap: 3px;

::v-deep .menu-name-cell .cell {
  display: flex;
  align-items: center;
}

::v-deep .menu-name-cell .el-table__expand-icon,
::v-deep .menu-name-cell .el-table__placeholder {
  margin-right: $menu-expand-gap;
}

::v-deep .menu-name-cell .cell>.menu-name:first-child {
  margin-left: $menu-expand-width + $menu-expand-gap;
}

.menu-name {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: #303133;
}

.menu-search__hit {
  color: #409eff;
  font-style: normal;
  font-weight: 700;
}

.menu-svg-icon {
  width: 16px;
  height: 16px;
  color: #0088ff;
  vertical-align: middle;
}

.menu-icon {
  font-size: 16px;
  color: #0088ff;
}

.menu-icon--empty {
  font-size: 16px;
  color: #c0c4cc;
}

.menu-url {
  color: #606266;
  font-size: 12px;
}

.cell-ellipsis {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

::v-deep .menu-url-cell .cell {
  white-space: normal;
  word-break: break-all;
  line-height: 1.5;
}

.sort-btns {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 2px;
}

.sort-btn {
  width: 44px;
  height: 18px;
  padding: 0;
  font-size: 10px;
  line-height: 16px;
  border-radius: 2px;
  background: #ecf5ff;
  border: 1px solid #b3d8ff;
  color: #0088ff;

  i {
    font-size: 10px;
  }

  &+.sort-btn {
    margin-left: 0;
  }

  &:hover:not(.is-disabled) {
    background: #0088ff;
    border-color: #0088ff;
    color: #fff;
  }

  &.is-disabled {
    opacity: 0.4;
  }
}

.link-btn {
  padding: 0 2px;
  color: #0088ff;

  &:hover {
    color: #3399ff;
  }

  &--add {
    color: #30b08f;

    &:hover {
      color: #45c79e;
    }
  }

  &--danger {
    color: #f56c6c;

    &:hover {
      color: #f78989;
    }
  }
}
</style>
