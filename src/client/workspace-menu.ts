import type { Context } from '@deepseek-ai/cordis'
import type { MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { frontAnchor } from '../placement.ts'
import { LOCALE_NS } from './locales.ts'

export const MENU_KEY = 'dsh-workspace-front.move'

/** 菜单打开时跟随列表更新, 点击时再次检查目标与锚点. */
export function workspaceMenu(ctx: Context): MenuContribution<'workspace'> {
  const t = ctx.locale.bind(LOCALE_NS)
  const { list } = ctx.workspaces
  return {
    id: MENU_KEY, target: 'workspace', order: 150,
    observe: () => [list],
    resolve: ({ workspaceId }) => {
      const anchor = () => frontAnchor(list.getSnapshot().items, workspaceId)
      return [{
        id: 'moveToFront', label: t('moveToFront'), icon: { key: MENU_KEY }, disabled: anchor() === null,
        run: async () => {
          const before = anchor()
          if (before === null) return
          ctx.logger.info('把工作区 %s 插到 %s 之前', workspaceId, before)
          await ctx.workspaces.insertBefore(workspaceId, before)
        },
      }]
    },
  }
}
