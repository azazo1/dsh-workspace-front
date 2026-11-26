import assert from 'node:assert/strict'
import { it } from 'node:test'
import { installWorkspaceDragScroll } from '../src/client/drag-scroll.ts'

/** 用可控布局运行真实监听和动画帧, 不依赖浏览器的原生拖拽实现. */
it('展开目标越过可见底边时持续滚动, 并从外层交接到内层', (t) => {
  const listeners = new Map<string, EventListener>()
  const frames = new Map<number, FrameRequestCallback>()
  let frameId = 0
  const rect = (top: number, bottom: number) => ({ left: 0, right: 240, top, bottom })

  class LayoutElement {
    scrollTop = 0
    clientHeight = 500
    scrollHeight = 1100
    isConnected = true
    readonly kind: 'row' | 'list' | 'viewport'
    constructor(kind: 'row' | 'list' | 'viewport') { this.kind = kind }
    getAttribute(name: string): string | null {
      if (this.kind !== 'row') return null
      return name === 'draggable' ? 'true' : name === 'data-row-key' ? 'workspace:source' : null
    }
    closest(selector: string): LayoutElement | null {
      if (selector === '[data-row-key]') return this.kind === 'row' ? this : null
      if (selector === '[data-sidebar-list-area]') return this.kind === 'viewport' ? null : list
      if (selector === '[data-sidebar-scrollport]') return viewport
      return null
    }
    getBoundingClientRect() {
      // 外层底边在 600px, 内层因上方导航偏移而延伸到 900px.
      return this.kind === 'viewport' ? rect(100, 600) : rect(400 - viewport.scrollTop, 900 - viewport.scrollTop)
    }
  }

  const viewport = new LayoutElement('viewport')
  viewport.scrollHeight = 800
  const list = new LayoutElement('list')
  const source = new LayoutElement('row')
  const documentStub = {
    querySelector: (selector: string) => selector === '[data-sidebar-list-area]' ? list : viewport,
    elementFromPoint: () => null,
    addEventListener: (name: string, listener: EventListener) => { listeners.set(name, listener) },
    removeEventListener: (name: string) => { listeners.delete(name) },
  }
  const values = {
    document: documentStub,
    window: { innerWidth: 1000, innerHeight: 800 },
    Element: LayoutElement,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback)
      return frameId
    },
    cancelAnimationFrame: (id: number) => { frames.delete(id) },
  }
  let dispose = () => {}
  t.after(() => { dispose() })
  for (const [key, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    t.after(() => {
      if (previous !== undefined) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  dispose = installWorkspaceDragScroll({ log: () => {} })
  const emit = (name: string, x: number, y: number) => {
    listeners.get(name)?.({ target: source, clientX: x, clientY: y, isTrusted: true } as unknown as Event)
  }
  const tick = () => {
    const pending = [...frames.values()]
    frames.clear()
    for (const callback of pending) callback(0)
  }

  emit('dragstart', 100, 420)
  emit('dragover', 100, 595)
  tick()
  assert.ok(viewport.scrollTop > 0, '在可见底边触发滚动, 不必触及屏幕外的元素底边')
  for (let i = 0; i < 30; i++) tick()
  assert.equal(viewport.scrollTop, 300, '外层滚到末尾')
  assert.ok(list.scrollTop > 0, '指针不动时继续滚动内层列表')

  emit('dragover', 100, 105)
  for (let i = 0; i < 50; i++) tick()
  assert.equal(list.scrollTop, 0, '反向滚动先将内层归零')
  assert.ok(viewport.scrollTop < 300, '再向上滚动外层')

  emit('dragover', 400, 595)
  tick()
  assert.equal(frames.size, 0, '离开侧栏水平范围停止排帧')
  emit('dragover', 100, 595)
  assert.equal(frames.size, 1)
  emit('dragend', 100, 595)
  assert.equal(frames.size, 0, '拖动结束取消动画帧')
})
