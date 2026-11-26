import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { edgePull, isWorkspaceRow, scrollChain, type ScrollBox } from '../src/client/drag-scroll.ts'

/** 只带 getAttribute 的行元素, 用来测识别逻辑. */
function row(draggable: string | null, key: string | null): Element {
  return {
    closest: () => ({
      getAttribute: (name: string) => (name === 'draggable' ? draggable : key),
    }),
  } as unknown as Element
}

/** 没有 data-row-key 祖先的元素. */
function orphan(): Element {
  return { closest: () => null } as unknown as Element
}

/** 一个可以滚动的盒子. */
function box(scrollTop: number, scrollHeight: number, clientHeight: number): ScrollBox {
  return { scrollTop, scrollHeight, clientHeight }
}

/** 浮点结果只在很小的误差内比较. */
function near(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${String(actual)} !== ${String(expected)}`)
}

describe('isWorkspaceRow', () => {
  it('accepts a draggable workspace row and rejects other rows', () => {
    assert.equal(isWorkspaceRow(row('true', 'workspace:ws-a')), true)
    assert.equal(isWorkspaceRow(row('true', 'session:s-1')), false)
    assert.equal(isWorkspaceRow(row('false', 'workspace:ungrouped')), false)
    assert.equal(isWorkspaceRow(orphan()), false)
  })
})

describe('edgePull', () => {
  it('stays still in the middle and fully pulls outside the band', () => {
    assert.equal(edgePull(200, 100, 300, 50, 20), 0)
    assert.equal(edgePull(50, 100, 300, 50, 20), -20)
    assert.equal(edgePull(350, 100, 300, 50, 20), 20)
  })

  it('ramps speed toward each edge', () => {
    assert.equal(edgePull(100, 100, 300, 50, 20), -20)
    assert.equal(edgePull(125, 100, 300, 50, 20), -10)
    near(edgePull(149, 100, 300, 50, 20), -0.4)
    assert.equal(edgePull(275, 100, 300, 50, 20), 10)
    assert.equal(edgePull(300, 100, 300, 50, 20), 20)
  })
})

describe('scrollChain', () => {
  it('scrolls the viewport before the list when going down', () => {
    const viewport = box(0, 300, 100)
    const list = box(150, 800, 300)
    assert.equal(scrollChain(viewport, list, 40), 40)
    assert.equal(viewport.scrollTop, 40)
    assert.equal(list.scrollTop, 150)
  })

  it('continues into the list once the viewport is spent', () => {
    const viewport = box(200, 300, 100)
    const list = box(0, 800, 300)
    assert.equal(scrollChain(viewport, list, 40), 40)
    assert.equal(viewport.scrollTop, 200)
    assert.equal(list.scrollTop, 40)
  })

  it('returns the list to the top before going up in the viewport', () => {
    const viewport = box(120, 300, 100)
    const list = box(30, 800, 300)
    assert.equal(scrollChain(viewport, list, -40), -40)
    assert.equal(list.scrollTop, 0)
    assert.equal(viewport.scrollTop, 110)
  })

  it('stops when neither scroller can move', () => {
    assert.equal(scrollChain(box(200, 300, 100), box(500, 800, 300), 40), 0)
    assert.equal(scrollChain(box(0, 300, 100), box(0, 800, 300), -40), 0)
  })

  it('把未被容器接受的滚动距离交给下一层', () => {
    const viewport: ScrollBox = {
      scrollHeight: 800,
      clientHeight: 300,
      get scrollTop() { return 0 },
      set scrollTop(_value: number) {},
    }
    const list = box(0, 800, 300)
    assert.equal(scrollChain(viewport, list, 40), 40)
    assert.equal(list.scrollTop, 40)
    assert.equal(scrollChain(viewport, null, 40), 0)
  })

  it('skips a missing scroller', () => {
    assert.equal(scrollChain(null, box(0, 800, 300), 40), 40)
    assert.equal(scrollChain(box(120, 300, 100), null, -40), -40)
  })
})
