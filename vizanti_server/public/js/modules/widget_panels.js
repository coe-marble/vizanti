import { bindContextAction, bindPointerDrag, toolbarIcon } from "./input_gestures.js";

const panels = new Map();
let frontPanel;
let activeMenu;

function closeMenu() {
	if (!activeMenu) return;
	activeMenu.remove();
	activeMenu = null;
}

function closeOtherPanels(icon) {
	for (const [otherIcon, panel] of panels) {
		if (otherIcon !== icon && !panel.pinned && !panel.element.hidden) panel.setOpen(false);
	}
}

document.addEventListener("click", event => {
	const icon = event.target.closest?.(toolbarIcon);
	if (icon) closeOtherPanels(icon);
}, true);

document.addEventListener("pointerdown", event => {
	if (!activeMenu?.contains(event.target)) closeMenu();
}, true);

document.addEventListener("keydown", event => {
	if (event.key === "Escape") closeMenu();
});

export function registerWidgetPanel({ icon, panel, pinned = false, onVisibility, onPin, configure }) {
	const id = icon.parentElement.dataset.uniqueid;
	const entry = { element: panel, pinned, setOpen };
	panels.set(icon, entry);
	setPinned(pinned);
	icon.setAttribute("aria-controls", panel.id);

	function setOpen(open) {
		if (open) {
			closeOtherPanels(icon);
			frontPanel?.classList.remove("widget-panel-front");
			frontPanel = panel;
			panel.classList.add("widget-panel-front");
			const folder = icon.closest(".folder_icon_container")?.closest(".modal_outer");
			if (folder) closeModal(folder.id);
		} else if (frontPanel === panel) {
			panel.classList.remove("widget-panel-front");
			frontPanel = null;
		}
		icon.setAttribute("aria-expanded", String(open));
		if (panel.hidden === !open) return;
		panel.hidden = !open;
		onVisibility?.(open);
	}

	function setPinned(value) {
		entry.pinned = value;
		panel.classList.toggle("widget-panel-pinned", value);
		icon.classList.toggle("widget-icon-pinned", value);
	}

	function showMenu(event) {
		closeMenu();
		const menu = document.createElement("div");
		menu.className = "widget-context-menu";
		menu.setAttribute("role", "group");
		menu.setAttribute("aria-label", "Widget options");
		function option(label, action) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = label;
			button.addEventListener("click", () => {
				closeMenu();
				action();
			});
			menu.append(button);
			return button;
		}
		const pin = option("Always on top", () => {
			setPinned(!entry.pinned);
			if (entry.pinned) setOpen(true);
			onPin?.(entry.pinned);
		});
		pin.setAttribute("aria-pressed", String(entry.pinned));
		option("Configure", configure);
		document.body.append(menu);
		const bounds = icon.getBoundingClientRect();
		const x = event.clientX || bounds.left;
		const y = event.clientY || bounds.bottom;
		menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth))}px`;
		menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight))}px`;
		activeMenu = menu;
		pin.focus({ preventScroll: true });
	}

	bindContextAction(icon, showMenu);
	const header = panel.querySelector(".widget-header");
	if (header) bindContextAction(header, showMenu, target => !target.closest("button, select, input, a"));
	icon.tabIndex = 0;
	icon.setAttribute("role", "button");
	icon.addEventListener("keydown", event => {
		if (event.repeat || !["Enter", " "].includes(event.key)) return;
		event.preventDefault();
		icon.click();
	});
	icon.setAttribute("aria-expanded", String(!panel.hidden));
	function onRemove(event) {
		if (event.uniqueID !== id) return;
		panels.delete(icon);
		if (frontPanel === panel) frontPanel = null;
		closeMenu();
		window.removeEventListener("remove_widget", onRemove);
	}
	window.addEventListener("remove_widget", onRemove);
	return { setOpen, toggle: () => setOpen(panel.hidden || frontPanel !== panel) };
}

export function bindDockResize(panel, handle, onResize, isMaximized = () => false) {
	bindPointerDrag(handle, event => {
		if (isMaximized()) return null;
		return { x: event.clientX, width: panel.getBoundingClientRect().width };
	}, (event, start) => {
		const width = start.width + start.x - event.clientX;
		panel.style.width = `${Math.max(window.innerWidth / 3, Math.min(window.innerWidth * 0.94, width))}px`;
	}, onResize);
}

export function trackToolbarHeight() {
	const toolbar = document.getElementById("icon_bar");
	const update = () => {
		document.documentElement.style.setProperty("--vizanti-toolbar-height", `${toolbar.offsetHeight}px`);
	};
	new ResizeObserver(update).observe(toolbar);
	update();
}
