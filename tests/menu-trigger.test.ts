import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { workspaceMenu } from '../src/client/workspace-menu.ts'

it('按目标 ID 移动, 并在点击时重新检查当前顺序', async () => {
  let ids = ['a', 'b', 'c']
  const calls: string[][] = []
  const list = { getSnapshot: () => ({ items: ids.map(workspaceId => ({ workspaceId })) }) }
  const menu = workspaceMenu({
    workspaces: { list, insertBefore: async (...args: string[]) => { calls.push(args) } },
    locale: { bind: () => (key: string) => key },
    logger: { info() {} },
  } as unknown as Context)
  const target = { workspaceId: 'b' as WorkspaceId, path: '/b', displayTitle: 'duplicate' }
  const resolve = async () => (await menu.resolve(target, new AbortController().signal))[0]!
  assert.equal(menu.target, 'workspace')
  assert.equal(menu.observe?.(target)[0], list)
  const action = await resolve()
  assert.equal(action.disabled, false)
  ids = ['c', 'a', 'b']
  await action.run?.()
  assert.deepEqual(calls, [['b', 'c']])
  ids = ['b', 'a', 'c']
  assert.equal((await resolve()).disabled, true)
  await action.run?.()
  ids = ['a', 'c']
  await action.run?.()
  assert.equal(calls.length, 1)
})
