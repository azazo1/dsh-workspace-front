/**
 * Workspace 行拖动时的滚动辅助.
 *
 * 宿主用原生 HTML5 拖拽排序 Workspace 行, 指针到列表上/下边缘时列表不再滚动,
 * 看不见的目标就拖不到. 这里在拖动期间接管滚动:
 * 指针靠近列表边缘时用 requestAnimationFrame 持续写 scrollTop; 滚动后补发合成
 * dragover, 让宿主的落点标记跟着指针下的行更新; 松手时拦下原生 drop, 由宿主的
 * dragend 按最新落点提交, 避免浏览器把落点留在滚动前的那一行上.
 *
 * 原生拖拽期间浏览器会抑制滚轮事件, 所以拖动中滚轮不保证能收到; 收到时这里也
 * 直接写 scrollTop, 顺序跟宿主的滚轮交接一致.
 */

/** 指针进入上下多少像素后开始滚动. */
const EDGE_PX = 56

/** 一帧最多滚动的像素, 60fps 下约 1300px/s. */
const MAX_SPEED_PX = 22

/** 滚动后补发 dragover 的最小间隔, 避免每帧都让宿主重算落点. */
const SYNC_INTERVAL_MS = 80

/** 侧栏两层滚动容器的稳定标记, 宿主用它们绑定滚轮交接. */
const LIST_AREA_SELECTOR = '[data-sidebar-list-area]'
const SCROLLPORT_SELECTOR = '[data-sidebar-scrollport]'

/** Workspace 行的稳定标记. */
const ROW_KEY = 'data-row-key'
const WORKSPACE_ROW_PREFIX = 'workspace:'

/** 可编程滚动的盒子; DOM 元素直接满足这个形状. */
export interface ScrollBox {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

/** 一次拖动的可变状态. */
interface DragSession {
  /** 指针的视口横坐标. */
  pointerX: number
  /** 指针的视口纵坐标. */
  pointerY: number
  /** 进行中的 rAF 句柄, 没有排帧时为 null. */
  frame: number | null
  /** 这次拖动是否已经滚动过列表. */
  scrolled: boolean
  /** 上一次补发 dragover 的时间戳. */
  lastSyncAt: number
}

/** 安装拖动辅助时需要的回调. */
export interface DragScrollOptions {
  /** 记录不会每帧刷屏的事件. */
  log: (message: string) => void
}

/**
 * 拖动的行是不是一个可拖的 Workspace 行.
 * @param element - dragstart 的目标或其祖先.
 * @returns 是 Workspace 行时为 true.
 */
export function isWorkspaceRow(element: Element): boolean {
  const row = element.closest(`[${ROW_KEY}]`)
  if (row === null) return false
  if (row.getAttribute('draggable') !== 'true') return false
  return (row.getAttribute(ROW_KEY) ?? '').startsWith(WORKSPACE_ROW_PREFIX)
}

/**
 * 指针离上下边缘越近, 一帧滚得越多.
 * @param pointerY - 指针的视口纵坐标.
 * @param top - 列表区上边界.
 * @param bottom - 列表区下边界.
 * @param edge - 边缘感应带宽度.
 * @param maxSpeed - 一帧最多滚动的像素.
 * @returns 负数向上, 正数向下, 0 表示不在感应带里.
 */
export function edgePull(
  pointerY: number,
  top: number,
  bottom: number,
  edge: number,
  maxSpeed: number,
): number {
  if (pointerY < top) return -maxSpeed
  if (pointerY > bottom) return maxSpeed
  const fromTop = pointerY - top
  const fromBottom = bottom - pointerY
  if (fromTop < edge) return -maxSpeed * (1 - fromTop / edge)
  if (fromBottom < edge) return maxSpeed * (1 - fromBottom / edge)
  return 0
}

/**
 * 把一个盒子滚 delta 像素, 超出可滚范围的部分留在 rest 里.
 * @param box - 被滚的盒子.
 * @param delta - 期望滚动的像素.
 * @returns 实际滚动的像素.
 */
function shift(box: ScrollBox, delta: number): number {
  const before = box.scrollTop
  const max = Math.max(0, box.scrollHeight - box.clientHeight)
  const next = Math.min(Math.max(before + delta, 0), max)
  box.scrollTop = next
  // 以浏览器实际接受的距离为准, 未移动的部分仍需交给下一个容器.
  return box.scrollTop - before
}

/**
 * 先滚外层视口再滚列表区, 反向时先让列表区回顶.
 *
 * 顺序跟宿主的滚轮交接一致: 向下先让 navigation 滚走, 向上先让列表回到顶部.
 * 任一容器不存在时跳过它.
 * @param viewport - 外层视口, 可以是 null.
 * @param list - 列表区, 可以是 null.
 * @param delta - 期望滚动的像素.
 * @returns 实际滚动的像素, 符号与 delta 相同.
 */
export function scrollChain(
  viewport: ScrollBox | null,
  list: ScrollBox | null,
  delta: number,
): number {
  let rest = delta
  if (rest > 0) {
    if (viewport !== null) rest -= shift(viewport, rest)
    if (rest > 0 && list !== null) rest -= shift(list, rest)
  } else if (rest < 0) {
    if (list !== null) rest -= shift(list, rest)
    if (rest < 0 && viewport !== null) rest -= shift(viewport, rest)
  }
  return delta - rest
}

/**
 * 把滚轮距离换算成像素. 捏合缩放和主要横向的事件返回 0.
 * @param event - wheel 事件.
 * @param page - 一页的高度, 用于按页滚动的滚轮.
 * @returns 纵向像素距离.
 */
function wheelPixels(event: WheelEvent, page: number): number {
  if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return 0
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * page
  return event.deltaY
}

/**
 * 造一个空 DataTransfer 给合成 dragover 用.
 *
 * 宿主的 dragover 会写 `dropEffect`, dataTransfer 为 null 时会抛错, 所以构造不出来
 * 就不补发.
 * @returns 空 DataTransfer, 或构造失败时的 undefined.
 */
function createDragTransfer(): DataTransfer | undefined {
  try {
    return new DataTransfer()
  } catch {
    return undefined
  }
}

/**
 * 按当前指针补发一次 dragover, 让宿主重算落点标记和 over 目标.
 * @param session - 当前拖动.
 * @param force - 忽略补发间隔, 用于松手前定死落点.
 * @returns 补发成功时为 true; 拿不到目标或造不出 dataTransfer 时为 false.
 */
function syncDragTarget(session: DragSession, force: boolean): boolean {
  const now = performance.now()
  if (!force && now - session.lastSyncAt < SYNC_INTERVAL_MS) return false
  const target = document.elementFromPoint(session.pointerX, session.pointerY)
  if (target === null) return false
  const transfer = createDragTransfer()
  if (transfer === undefined) return false
  session.lastSyncAt = now
  target.dispatchEvent(new DragEvent('dragover', {
    bubbles: true,
    cancelable: true,
    clientX: session.pointerX,
    clientY: session.pointerY,
    dataTransfer: transfer,
  }))
  return true
}

/**
 * 在拖动 Workspace 行期间接管滚动.
 *
 * 只处理 Workspace 行: 会话行的拖动不归这里管. 滚动容器找不到或指针离开了列表
 * 的水平范围时什么都不做.
 * @param options - 日志回调.
 * @returns 卸下监听的函数.
 */
export function installWorkspaceDragScroll(options: DragScrollOptions): () => void {
  let drag: DragSession | null = null

  const listArea = (): HTMLElement | null => document.querySelector<HTMLElement>(LIST_AREA_SELECTOR)
  const scrollport = (): HTMLElement | null => document.querySelector<HTMLElement>(SCROLLPORT_SELECTOR)

  /** 一帧: 指针在边缘就滚一格, 再排下一帧. */
  const tick = (): void => {
    const session = drag
    if (session === null) return
    session.frame = null
    const list = listArea()
    if (list === null) return
    const rect = list.getBoundingClientRect()
    const viewport = scrollport()
    const clip = viewport?.getBoundingClientRect()
    // 长列表的元素边界可能在侧栏外. 感应带必须跟随实际可见区域,
    // 否则展开的大工作区会把底部感应带推到屏幕外.
    const top = Math.max(0, rect.top, clip?.top ?? 0)
    const bottom = Math.min(window.innerHeight, rect.bottom, clip?.bottom ?? window.innerHeight)
    const left = Math.max(0, rect.left, clip?.left ?? 0)
    const right = Math.min(window.innerWidth, rect.right, clip?.right ?? window.innerWidth)
    if (bottom <= top || right <= left) return
    if (session.pointerX < left || session.pointerX > right) return
    const pull = edgePull(session.pointerY, top, bottom, Math.min(EDGE_PX, (bottom - top) / 2), MAX_SPEED_PX)
    if (pull === 0) return
    if (scrollChain(viewport, list, pull) === 0) return
    session.scrolled = true
    syncDragTarget(session, false)
    session.frame = requestAnimationFrame(tick)
  }

  const schedule = (): void => {
    const session = drag
    if (session === null || session.frame !== null) return
    session.frame = requestAnimationFrame(tick)
  }

  const stop = (): void => {
    const session = drag
    if (session === null) return
    if (session.frame !== null) cancelAnimationFrame(session.frame)
    drag = null
    if (session.scrolled) options.log('dsh-workspace-front: Workspace 拖动滚动结束')
  }

  const onDragStart = (event: DragEvent): void => {
    if (!(event.target instanceof Element) || !isWorkspaceRow(event.target)) return
    if (drag !== null && drag.frame !== null) cancelAnimationFrame(drag.frame)
    drag = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      frame: null,
      scrolled: false,
      lastSyncAt: 0,
    }
    options.log('dsh-workspace-front: Workspace 拖动开始, 启用边缘滚动')
  }

  /**
   * 只认真实拖动事件. 这里补发的合成 dragover 也会回到这个监听, 不挡掉会重复排帧.
   * @param event - dragover 事件.
   */
  const onDragOver = (event: DragEvent): void => {
    if (!event.isTrusted) return
    const session = drag
    if (session === null) return
    session.pointerX = event.clientX
    session.pointerY = event.clientY
    schedule()
  }

  /**
   * 原生拖拽一般不派发 wheel; 派发的浏览器里这里直接滚, 顺序和边缘滚动一致.
   * @param event - wheel 事件.
   */
  const onWheel = (event: WheelEvent): void => {
    const session = drag
    if (session === null || event.defaultPrevented || !event.cancelable) return
    const list = listArea()
    if (list === null) return
    const delta = wheelPixels(event, list.clientHeight)
    if (delta === 0) return
    event.preventDefault()
    session.pointerX = event.clientX
    session.pointerY = event.clientY
    if (scrollChain(scrollport(), list, delta) === 0) return
    session.scrolled = true
    syncDragTarget(session, true)
  }

  /**
   * 滚动过的拖动自己定落点: 先把最新目标交给宿主的 over, 再拦下原生 drop.
   * 宿主的 dragend 会按 over 提交, 不会落到滚动前那一行.
   *
   * 补发失败时不拦 drop: 拦下来又没更新 over, 落点只会更糟, 不如让原生流程走完.
   * @param event - drop 事件.
   */
  const onDrop = (event: DragEvent): void => {
    const session = drag
    if (session === null || !session.scrolled) return
    if (!(event.target instanceof Element)) return
    session.pointerX = event.clientX
    session.pointerY = event.clientY
    if (!syncDragTarget(session, true)) return
    event.preventDefault()
    event.stopPropagation()
  }

  document.addEventListener('dragstart', onDragStart, true)
  document.addEventListener('dragover', onDragOver, true)
  document.addEventListener('dragend', stop, true)
  document.addEventListener('drop', onDrop, true)
  const wheelOptions: AddEventListenerOptions = { capture: true, passive: false }
  document.addEventListener('wheel', onWheel as EventListener, wheelOptions)

  return () => {
    document.removeEventListener('dragstart', onDragStart, true)
    document.removeEventListener('dragover', onDragOver, true)
    document.removeEventListener('dragend', stop, true)
    document.removeEventListener('drop', onDrop, true)
    document.removeEventListener('wheel', onWheel as EventListener, wheelOptions)
    stop()
  }
}
