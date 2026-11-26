window.__ModuleLoader__.load({
	id: "dsh-workspace-front",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region src/client/drag-scroll.ts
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
		const EDGE_PX = 56;
		/** 一帧最多滚动的像素, 60fps 下约 1300px/s. */
		const MAX_SPEED_PX = 22;
		/** 滚动后补发 dragover 的最小间隔, 避免每帧都让宿主重算落点. */
		const SYNC_INTERVAL_MS = 80;
		/** 侧栏两层滚动容器的稳定标记, 宿主用它们绑定滚轮交接. */
		const LIST_AREA_SELECTOR = "[data-sidebar-list-area]";
		const SCROLLPORT_SELECTOR = "[data-sidebar-scrollport]";
		/** Workspace 行的稳定标记. */
		const ROW_KEY = "data-row-key";
		const WORKSPACE_ROW_PREFIX = "workspace:";
		/**
		* 拖动的行是不是一个可拖的 Workspace 行.
		* @param element - dragstart 的目标或其祖先.
		* @returns 是 Workspace 行时为 true.
		*/
		function isWorkspaceRow(element) {
			const row = element.closest(`[${ROW_KEY}]`);
			if (row === null) return false;
			if (row.getAttribute("draggable") !== "true") return false;
			return (row.getAttribute(ROW_KEY) ?? "").startsWith(WORKSPACE_ROW_PREFIX);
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
		function edgePull(pointerY, top, bottom, edge, maxSpeed) {
			if (pointerY < top) return -maxSpeed;
			if (pointerY > bottom) return maxSpeed;
			const fromTop = pointerY - top;
			const fromBottom = bottom - pointerY;
			if (fromTop < edge) return -maxSpeed * (1 - fromTop / edge);
			if (fromBottom < edge) return maxSpeed * (1 - fromBottom / edge);
			return 0;
		}
		/**
		* 把一个盒子滚 delta 像素, 超出可滚范围的部分留在 rest 里.
		* @param box - 被滚的盒子.
		* @param delta - 期望滚动的像素.
		* @returns 实际滚动的像素.
		*/
		function shift(box, delta) {
			const before = box.scrollTop;
			const max = Math.max(0, box.scrollHeight - box.clientHeight);
			box.scrollTop = Math.min(Math.max(before + delta, 0), max);
			return box.scrollTop - before;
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
		function scrollChain(viewport, list, delta) {
			let rest = delta;
			if (rest > 0) {
				if (viewport !== null) rest -= shift(viewport, rest);
				if (rest > 0 && list !== null) rest -= shift(list, rest);
			} else if (rest < 0) {
				if (list !== null) rest -= shift(list, rest);
				if (rest < 0 && viewport !== null) rest -= shift(viewport, rest);
			}
			return delta - rest;
		}
		/**
		* 把滚轮距离换算成像素. 捏合缩放和主要横向的事件返回 0.
		* @param event - wheel 事件.
		* @param page - 一页的高度, 用于按页滚动的滚轮.
		* @returns 纵向像素距离.
		*/
		function wheelPixels(event, page) {
			if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return 0;
			if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
			if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * page;
			return event.deltaY;
		}
		/**
		* 造一个空 DataTransfer 给合成 dragover 用.
		*
		* 宿主的 dragover 会写 `dropEffect`, dataTransfer 为 null 时会抛错, 所以构造不出来
		* 就不补发.
		* @returns 空 DataTransfer, 或构造失败时的 undefined.
		*/
		function createDragTransfer() {
			try {
				return new DataTransfer();
			} catch {
				return;
			}
		}
		/**
		* 按当前指针补发一次 dragover, 让宿主重算落点标记和 over 目标.
		* @param session - 当前拖动.
		* @param force - 忽略补发间隔, 用于松手前定死落点.
		* @returns 补发成功时为 true; 拿不到目标或造不出 dataTransfer 时为 false.
		*/
		function syncDragTarget(session, force) {
			const now = performance.now();
			if (!force && now - session.lastSyncAt < SYNC_INTERVAL_MS) return false;
			const target = document.elementFromPoint(session.pointerX, session.pointerY);
			if (target === null) return false;
			const transfer = createDragTransfer();
			if (transfer === void 0) return false;
			session.lastSyncAt = now;
			target.dispatchEvent(new DragEvent("dragover", {
				bubbles: true,
				cancelable: true,
				clientX: session.pointerX,
				clientY: session.pointerY,
				dataTransfer: transfer
			}));
			return true;
		}
		/**
		* 在拖动 Workspace 行期间接管滚动.
		*
		* 只处理 Workspace 行: 会话行的拖动不归这里管. 滚动容器找不到或指针离开了列表
		* 的水平范围时什么都不做.
		* @param options - 日志回调.
		* @returns 卸下监听的函数.
		*/
		function installWorkspaceDragScroll(options) {
			let drag = null;
			const listArea = () => document.querySelector(LIST_AREA_SELECTOR);
			const scrollport = () => document.querySelector(SCROLLPORT_SELECTOR);
			/** 一帧: 指针在边缘就滚一格, 再排下一帧. */
			const tick = () => {
				const session = drag;
				if (session === null) return;
				session.frame = null;
				const list = listArea();
				if (list === null) return;
				const rect = list.getBoundingClientRect();
				const viewport = scrollport();
				const clip = viewport?.getBoundingClientRect();
				const top = Math.max(0, rect.top, clip?.top ?? 0);
				const bottom = Math.min(window.innerHeight, rect.bottom, clip?.bottom ?? window.innerHeight);
				const left = Math.max(0, rect.left, clip?.left ?? 0);
				const right = Math.min(window.innerWidth, rect.right, clip?.right ?? window.innerWidth);
				if (bottom <= top || right <= left) return;
				if (session.pointerX < left || session.pointerX > right) return;
				const pull = edgePull(session.pointerY, top, bottom, Math.min(EDGE_PX, (bottom - top) / 2), MAX_SPEED_PX);
				if (pull === 0) return;
				if (scrollChain(viewport, list, pull) === 0) return;
				session.scrolled = true;
				syncDragTarget(session, false);
				session.frame = requestAnimationFrame(tick);
			};
			const schedule = () => {
				const session = drag;
				if (session === null || session.frame !== null) return;
				session.frame = requestAnimationFrame(tick);
			};
			const stop = () => {
				const session = drag;
				if (session === null) return;
				if (session.frame !== null) cancelAnimationFrame(session.frame);
				drag = null;
				if (session.scrolled) options.log("dsh-workspace-front: Workspace 拖动滚动结束");
			};
			const onDragStart = (event) => {
				if (!(event.target instanceof Element) || !isWorkspaceRow(event.target)) return;
				if (drag !== null && drag.frame !== null) cancelAnimationFrame(drag.frame);
				drag = {
					pointerX: event.clientX,
					pointerY: event.clientY,
					frame: null,
					scrolled: false,
					lastSyncAt: 0
				};
				options.log("dsh-workspace-front: Workspace 拖动开始, 启用边缘滚动");
			};
			/**
			* 只认真实拖动事件. 这里补发的合成 dragover 也会回到这个监听, 不挡掉会重复排帧.
			* @param event - dragover 事件.
			*/
			const onDragOver = (event) => {
				if (!event.isTrusted) return;
				const session = drag;
				if (session === null) return;
				session.pointerX = event.clientX;
				session.pointerY = event.clientY;
				schedule();
			};
			/**
			* 原生拖拽一般不派发 wheel; 派发的浏览器里这里直接滚, 顺序和边缘滚动一致.
			* @param event - wheel 事件.
			*/
			const onWheel = (event) => {
				const session = drag;
				if (session === null || event.defaultPrevented || !event.cancelable) return;
				const list = listArea();
				if (list === null) return;
				const delta = wheelPixels(event, list.clientHeight);
				if (delta === 0) return;
				event.preventDefault();
				session.pointerX = event.clientX;
				session.pointerY = event.clientY;
				if (scrollChain(scrollport(), list, delta) === 0) return;
				session.scrolled = true;
				syncDragTarget(session, true);
			};
			/**
			* 滚动过的拖动自己定落点: 先把最新目标交给宿主的 over, 再拦下原生 drop.
			* 宿主的 dragend 会按 over 提交, 不会落到滚动前那一行.
			*
			* 补发失败时不拦 drop: 拦下来又没更新 over, 落点只会更糟, 不如让原生流程走完.
			* @param event - drop 事件.
			*/
			const onDrop = (event) => {
				const session = drag;
				if (session === null || !session.scrolled) return;
				if (!(event.target instanceof Element)) return;
				session.pointerX = event.clientX;
				session.pointerY = event.clientY;
				if (!syncDragTarget(session, true)) return;
				event.preventDefault();
				event.stopPropagation();
			};
			document.addEventListener("dragstart", onDragStart, true);
			document.addEventListener("dragover", onDragOver, true);
			document.addEventListener("dragend", stop, true);
			document.addEventListener("drop", onDrop, true);
			const wheelOptions = {
				capture: true,
				passive: false
			};
			document.addEventListener("wheel", onWheel, wheelOptions);
			return () => {
				document.removeEventListener("dragstart", onDragStart, true);
				document.removeEventListener("dragover", onDragOver, true);
				document.removeEventListener("dragend", stop, true);
				document.removeEventListener("drop", onDrop, true);
				document.removeEventListener("wheel", onWheel, wheelOptions);
				stop();
			};
		}
		//#endregion
		//#region src/client/locales.ts
		/** 本插件字典的命名空间. */
		const LOCALE_NS = "dsh-workspace-front";
		/** 中文字典. */
		const zh = { moveToFront: "将 Workspace 提到最前" };
		/** 英文字典. */
		const en = { moveToFront: "Move workspace to front" };
		//#endregion
		//#region src/placement.ts
		/**
		* 计算把指定 Workspace 提到最前时要锚住的当前第一项.
		* 列表是空的, 目标不在列表里, 或目标已经是第一项时, 返回 null.
		* @param items - 宿主登记顺序中的 Workspace.
		* @param workspaceId - 三个点所属的 Workspace.
		* @returns 当前第一项的 id, 或 null 表示不需要移动.
		*/
		function frontAnchor(items, workspaceId) {
			const first = items[0];
			if (first === void 0) return null;
			if (!items.some((item) => item.workspaceId === workspaceId)) return null;
			if (first.workspaceId === workspaceId) return null;
			return first.workspaceId;
		}
		//#endregion
		//#region src/client/workspace-menu.ts
		/**
		* 把 "将 Workspace 提到最前" 插进 Workspace 行的 "..." 菜单.
		*
		* 0.1.7-rc.2 里这个菜单还不是 slot, 只有重命名和删除工作区.
		* 新行复制这两行正在使用的 class, 高度, 字号, 内边距和图标尺寸因此跟它们一致,
		* 而不是另画一套更大的菜单单元.
		*/
		const MOUNT_ATTR = "data-dsh-workspace-front";
		const ROW_KEY_PREFIX = "workspace:";
		/**
		* 插件行在 Workspace 菜单里的优先位属性. 数字小的靠上, 也就更靠近宿主的
		* 重命名和删除工作区; 步长 100 留空档, 跟宿主 slot order 的惯例一致.
		* 规则见 README 的菜单行排序约定.
		*/
		const ORDER_ATTR = "data-dsh-workspace-menu-order";
		/** 本插件的优先位: 跟重命名和删除工作区一样, 动的是这个 Workspace 自己. */
		const MENU_ORDER = 100;
		/**
		* 取模板时冒充 Workspace 名字的哨兵, 只在本文件里用, 不会被渲染出来.
		*/
		const NAME_SENTINEL = "";
		/**
		* 被点的按钮是不是这一行的 Workspace 动作触发器.
		*
		* 宿主渲染行标题时会换掉自动命名的那个标题: 登记里是 `default-workspace` 的
		* Workspace 显示成本地化的默认名, 所以拿登记里的 title 去拼 aria 会漏掉它.
		* 这里只比名字之外的两段固定文字, 名字由宿主怎么写都不影响.
		* @param button - 行内的按钮.
		* @param workspaceT - 宿主文案.
		* @returns 是 Workspace 动作触发器时为 true.
		*/
		function isActionsTrigger(button, workspaceT) {
			const template = workspaceT("actions.workspace.aria", { name: NAME_SENTINEL });
			const at = template.indexOf(NAME_SENTINEL);
			if (at < 0) return false;
			const prefix = template.slice(0, at);
			const suffix = template.slice(at + 1);
			const aria = button.getAttribute("aria-label") ?? "";
			return aria.length > prefix.length + suffix.length && aria.startsWith(prefix) && aria.endsWith(suffix);
		}
		/**
		* 从三个点按钮所在的 Workspace 行读出 workspace id.
		* @param button - 行内的按钮.
		* @returns workspace id, 或按钮不在 Workspace 行上.
		*/
		function workspaceIdFromButton(button) {
			const key = button.closest("[data-row-key]")?.getAttribute("data-row-key") ?? "";
			if (!key.startsWith(ROW_KEY_PREFIX)) return void 0;
			const workspaceId = key.slice(10);
			return workspaceId.length > 0 ? workspaceId : void 0;
		}
		/**
		* 确认这是某个 Workspace 的三个点, 而不是同一行上的新建会话.
		* @param button - 被点到的按钮.
		* @param items - 当前 Workspace 列表.
		* @param workspaceT - 宿主文案.
		* @returns 对应的 Workspace, 或不是这个菜单的触发器.
		*/
		function workspaceForButton(button, items, workspaceT) {
			const workspaceId = workspaceIdFromButton(button);
			if (workspaceId === void 0) return void 0;
			const item = items.find((candidate) => candidate.workspaceId === workspaceId);
			if (item === void 0) return void 0;
			return isActionsTrigger(button, workspaceT) ? item : void 0;
		}
		/**
		* 打开的菜单是不是 Workspace 行的重命名 / 删除工作区菜单.
		* @param menu - 一个 role=menu 的节点.
		* @param workspaceT - 宿主文案.
		* @returns 两个内建项都在时为 true.
		*/
		function isWorkspaceMenu(menu, workspaceT) {
			const labels = [...menu.querySelectorAll("[role=\"menuitem\"]")].map((item) => item.textContent?.trim());
			return labels.includes(workspaceT("rename")) && labels.includes(workspaceT("delete.workspace"));
		}
		/**
		* 抄第一颗内建菜单行的 class. 重命名排在第一, 没有危险色.
		* @param menu - Workspace 菜单.
		* @returns 四段 class, 或结构对不上.
		*/
		function sampleRow(menu) {
			const button = menu.querySelector("button[role=\"menuitem\"]");
			if (!(button instanceof HTMLButtonElement)) return void 0;
			const spans = button.querySelectorAll(":scope > span");
			const icon = spans[0];
			const label = spans[1];
			const wrap = button.parentElement;
			if (icon === void 0 || label === void 0 || wrap === null) return void 0;
			return {
				wrapClass: wrap.className,
				buttonClass: button.className,
				iconClass: icon.className,
				labelClass: label.className
			};
		}
		/** 和宿主 IconChevronUpOutlineRegular 同一条路径, 尺寸交给抄来的图标 class. */
		function chevronUp() {
			const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.setAttribute("width", "14");
			svg.setAttribute("height", "14");
			svg.setAttribute("viewBox", "0 0 16 16");
			svg.setAttribute("fill", "none");
			svg.setAttribute("aria-hidden", "true");
			svg.setAttribute("stroke-width", "1");
			const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
			path.setAttribute("d", "M12 10L8.70711 6.70711C8.31658 6.31658 7.68342 6.31658 7.29289 6.70711L4 10");
			path.setAttribute("stroke", "currentColor");
			svg.append(path);
			return svg;
		}
		/**
		* 用抄来的 class 做一颗菜单行, 几何和重命名, 删除工作区相同.
		* @param sample - 内建行的 class.
		* @param label - 本插件文案.
		* @param disabled - 该 Workspace 已经排在最前时置灰, 跟内建行的禁用样式一致.
		* @param onSelect - 点击后移动并关闭菜单.
		* @returns 可插进菜单的行.
		*/
		function createRow(sample, label, disabled, onSelect) {
			const wrap = document.createElement("div");
			wrap.className = sample.wrapClass;
			const button = document.createElement("button");
			button.type = "button";
			button.setAttribute("role", "menuitem");
			button.className = sample.buttonClass;
			button.disabled = disabled;
			const icon = document.createElement("span");
			icon.className = sample.iconClass;
			icon.append(chevronUp());
			const text = document.createElement("span");
			text.className = sample.labelClass;
			text.textContent = label;
			button.append(icon, text);
			if (!disabled) button.addEventListener("click", (event) => {
				event.stopPropagation();
				onSelect();
			});
			wrap.append(button);
			return wrap;
		}
		/** 用 Escape 关掉宿主菜单, 跟键盘关闭走同一条路. */
		function closeMenu() {
			document.dispatchEvent(new KeyboardEvent("keydown", {
				key: "Escape",
				bubbles: true
			}));
		}
		/**
		* 把菜单里插件自己补的行按优先位重排: 数字小的靠上.
		*
		* 两边都不看对方是谁, 只看数字, 所以谁后补完谁重排, 而最后那次重排一定
		* 看得见全部行, 顺序因此与挂载先后无关. 宿主渲染的行不带这个属性, 不参与
		* 重排, 留在上面; 没声明优先位的行也不动, 落在最后.
		* @param viewport - 菜单里放行的容器.
		*/
		function orderPluginRows(viewport) {
			const rows = [...viewport.children].filter((node) => node instanceof HTMLElement && node.hasAttribute(ORDER_ATTR));
			rows.sort((a, b) => Number(a.getAttribute(ORDER_ATTR)) - Number(b.getAttribute(ORDER_ATTR)));
			for (const row of rows) viewport.append(row);
		}
		/**
		* 监听 Workspace 三个点, 在菜单打开后补上一行.
		* 行一直在, 只是该 Workspace 已经排在最前时置灰.
		* @param options - 列表, 文案和移动回调.
		* @returns 卸下监听的函数.
		*/
		function installWorkspaceMenu(options) {
			let pendingId;
			let mountedMenu;
			let mountedRow;
			let warned = false;
			const clearMounted = () => {
				mountedMenu = void 0;
				mountedRow = void 0;
				pendingId = void 0;
			};
			const mountIntoOpenMenu = () => {
				if (pendingId === void 0 || mountedRow?.isConnected === true) return;
				const workspaceId = pendingId;
				const anchor = frontAnchor(options.workspaces.getSnapshot().items, workspaceId);
				const menu = [...document.querySelectorAll("[role=\"menu\"]")].filter((menu) => isWorkspaceMenu(menu, options.workspaceT)).at(-1);
				if (menu === void 0) return;
				mountedMenu = menu;
				mountedRow = void 0;
				const sample = sampleRow(menu);
				if (sample === void 0) {
					if (!warned) {
						warned = true;
						options.warn("dsh-workspace-front: 宿主菜单行结构变了, 无法沿用重命名和删除工作区的样式");
					}
					return;
				}
				const viewport = menu.querySelector(":scope > [role=\"presentation\"]") ?? menu;
				const row = createRow(sample, options.rowT("moveToFront"), anchor === null, () => {
					if (anchor === null) return;
					options.moveToFront(workspaceId, anchor);
					closeMenu();
				});
				row.setAttribute(MOUNT_ATTR, "");
				row.setAttribute(ORDER_ATTR, String(MENU_ORDER));
				viewport.append(row);
				orderPluginRows(viewport);
				mountedRow = row;
			};
			const observer = new MutationObserver(() => {
				if (mountedMenu !== void 0 && !mountedMenu.isConnected) clearMounted();
				else if (mountedRow !== void 0 && !mountedRow.isConnected) mountedRow = void 0;
				mountIntoOpenMenu();
			});
			observer.observe(document.body, {
				childList: true,
				subtree: true
			});
			const onClick = (event) => {
				if (!(event.target instanceof Element)) return;
				const button = event.target.closest("button");
				if (!(button instanceof HTMLButtonElement)) return;
				const workspace = workspaceForButton(button, options.workspaces.getSnapshot().items, options.workspaceT);
				if (workspace === void 0) return;
				pendingId = workspace.workspaceId;
				mountedMenu = void 0;
				queueMicrotask(mountIntoOpenMenu);
			};
			document.addEventListener("click", onClick, true);
			return () => {
				document.removeEventListener("click", onClick, true);
				observer.disconnect();
				clearMounted();
			};
		}
		//#endregion
		//#region src/client/index.ts
		/** Client factory 等这些服务就绪后再装配. */
		const inject = ["locale", "workspaces"];
		/**
		* 登记字典, 并在 Workspace 三个点菜单里补上 "提到最前".
		* @param ctx - client root context.
		*/
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(LOCALE_NS, {
				zh,
				en
			}), "dsh-workspace-front: dictionaries");
			const moveToFront = (workspaceId, beforeWorkspaceId) => {
				const target = workspaceId;
				const anchor = beforeWorkspaceId;
				ctx.logger.info("dsh-workspace-front: 把 Workspace %s 插到 %s 之前", target, anchor);
				ctx.workspaces.insertBefore(target, anchor).then(() => {
					ctx.logger.info("dsh-workspace-front: Workspace %s 已提到列表最前", target);
				}, (error) => {
					const detail = error instanceof Error ? error.message : String(error);
					ctx.logger.error("dsh-workspace-front: 提到最前失败, workspace=%s, %s", target, detail);
				});
			};
			ctx.effect(() => installWorkspaceMenu({
				workspaces: ctx.workspaces.list,
				workspaceT: ctx.locale.bind("workspace"),
				rowT: ctx.locale.bind(LOCALE_NS),
				moveToFront,
				warn: (message) => {
					ctx.logger.error(message);
				}
			}), "dsh-workspace-front: workspace menu row");
			ctx.effect(() => installWorkspaceDragScroll({ log: (message) => {
				ctx.logger.debug(message);
			} }), "dsh-workspace-front: workspace drag scroll");
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map