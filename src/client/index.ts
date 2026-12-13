/** 工作区三点和右键菜单共用同一操作. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-workspace-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { IconChevronUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { installWorkspaceDragScroll } from './drag-scroll.ts'
import { en, LOCALE_NS, zh } from './locales.ts'
import { workspaceMenu, MENU_KEY } from './workspace-menu.ts'

export const inject = ['locale', 'workspaces', 'contextMenus', 'slots']

/** 注册菜单, 图标与独立的拖动滚动辅助. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(LOCALE_NS, { zh, en }), 'dsh-workspace-front: dictionaries')
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: MENU_KEY,
  }, IconChevronUpOutlineRegular))
  ctx.effect(() => ctx.contextMenus.register(workspaceMenu(ctx)), 'dsh-workspace-front: workspace menu')
  ctx.effect(() => installWorkspaceDragScroll({
    log: message => { ctx.logger.debug(message) },
  }), 'dsh-workspace-front: workspace drag scroll')
}
