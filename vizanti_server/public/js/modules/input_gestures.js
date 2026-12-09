const contextActions = new WeakMap();
export const toolbarIcon = "#icon_bar .icon, .folder_icon_container .icon";
const holdDelay = 500;
const holdSlop = 10;
let press;
let suppressClick = false;
let pointerType;
const touchTaps = new WeakSet();

export function bindContextAction(element, action, matches = () => true) {
	contextActions.set(element, { action, matches });
}

export function isTouchInput(event) {
	return (event.pointerType || pointerType) === "touch";
}

export function isTouchTap(event) {
	return touchTaps.has(event);
}

function contextTarget(target) {
	for (let element = target; element; element = element.parentElement) {
		const binding = contextActions.get(element);
		if (binding?.matches(target)) return { element, action: binding.action };
		if (element.matches?.(toolbarIcon)) {
			const control = element.matches("[onclick]") ? element : element.querySelector("[onclick]");
			if (control) return { element, action: () => control.click() };
		}
	}
	return null;
}

function cancelHold() {
	clearTimeout(press?.timer);
	press = null;
}

if (typeof document !== "undefined") {
	document.addEventListener("pointerdown", event => {
		cancelHold();
		if (!event.isPrimary) return;
		pointerType = event.pointerType;
		suppressClick = false;
		if (event.pointerType !== "touch" || event.button !== 0) return;
		const target = contextTarget(event.target);
		press = { id: event.pointerId, x: event.clientX, y: event.clientY };
		if (target) {
			press.timer = setTimeout(() => {
				cancelHold();
				if (!target.element.isConnected) return;
				suppressClick = true;
				target.action(event);
			}, holdDelay);
		}
	}, true);

	document.addEventListener("pointermove", event => {
		if (event.pointerId === press?.id
			&& Math.hypot(event.clientX - press.x, event.clientY - press.y) > holdSlop) {
			cancelHold();
		}
	}, true);

	document.addEventListener("pointerup", event => {
		if (event.pointerId !== press?.id) return;
		touchTaps.add(event);
		cancelHold();
	}, true);

	document.addEventListener("pointercancel", event => {
		if (event.pointerId === press?.id) cancelHold();
	}, true);

	document.addEventListener("contextmenu", event => {
		const target = contextTarget(event.target);
		if (!target) return;
		event.preventDefault();
		event.stopPropagation();
		// The touch timer owns the gesture, including browsers that also emit contextmenu.
		if (!isTouchInput(event)) target.action(event);
	}, true);

	document.addEventListener("click", event => {
		if (!suppressClick || !event.isTrusted || event.detail === 0) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}, true);
}

// Capture the active pointer so a small handle can continue a drag outside its bounds.
export function bindPointerDrag(handle, start, move, finish) {
	let drag;

	handle.addEventListener("pointerdown", event => {
		if (drag || !event.isPrimary || event.button !== 0) return;
		const state = start(event);
		if (!state) return;
		event.preventDefault();
		event.stopPropagation();
		drag = { id: event.pointerId, state };
		handle.setPointerCapture(event.pointerId);
	});

	handle.addEventListener("pointermove", event => {
		if (event.pointerId === drag?.id) move(event, drag.state);
	});

	handle.addEventListener("lostpointercapture", event => {
		if (event.pointerId !== drag?.id) return;
		drag = null;
		finish?.();
	});
}
