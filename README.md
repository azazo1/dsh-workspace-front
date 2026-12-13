# dsh-workspace-front

在 Workspace 行的 "..." 菜单里加一项: 把这个 Workspace 插到侧栏列表最前.

支持 DeepSeek Harness `^0.3.0-rc.1`. 通过 `contextMenus` 注册到工作区三点菜单和右键菜单, 由宿主统一渲染.

这一项每次都在. 这个 Workspace 已经排在最前时, 它按内建行的禁用样式置灰, 而不是整行消失.

工作区 ID 由菜单目标提供, 不依赖标题. 菜单打开期间会跟随列表变化, 点击时重新读取第一项, 并调用 `workspaces.insertBefore`.

## 拖动 Workspace 行时的滚动

侧栏里拖动 Workspace 行排序时, 指针停在列表可见区域的上沿或下沿, 列表会接着滚, 越靠边滚得越快. 感应边界取列表, 外层侧栏和窗口的交集, 展开的工作区延伸到屏幕外时仍在可见边缘触发. 向下先让外层导航滚走再滚列表, 向上先让列表回到顶部再滚外层, 跟滚轮交接的顺序一致.

- 只认 Workspace 行, 会话行的拖动不经过这里.
- 滚动后补发 `dragover`, 落点标记跟着指针下的行走. 松手时拦下原生 `drop`, 由宿主的 `dragend` 按最新落点提交, 不会落到滚动前那一行.
- 拖动中的滚轮: 原生 HTML5 拖拽期间浏览器会抑制设备输入, `wheel` 事件到不了页面, 所以这一条在 Chrome 里不生效; 会派发 `wheel` 的浏览器里按同样的交接顺序滚.

滚动容器用宿主的两个稳定标记定位: 列表区是 `[data-sidebar-list-area]`, 外层视口是 `[data-sidebar-scrollport]`.

## 菜单行排序约定

宿主按 `order` 排序. 本插件取 150, 排在重命名 (100) 之后, 文件管理器 (200) 和 `dsh-open-git` (220) 之前.

## 命令

```shell
just install
just verify
```

安装到正在使用的 profile:

```shell
dsh plugin add ./dsh-workspace-front
```
