const contextActions = new WeakMap();
const mapContextLayers = new WeakMap();
const mapTapActions = new WeakMap();
const doubleActions = new WeakMap();
export const toolbarIcon = "#icon_bar .icon, .folder_icon_container .icon";
const holdDelay = 500;
export const holdSlop = 10;
const defaultClickDelay = 250;
export const clickDelayRange = Object.freeze({ min: 100, max: 1000 });
let clickDelay = defaultClickDelay;
let press;
let interruptedHold;
let handledTouchContext = false;
let pendingClick;
let suppressClick = false;
let pointerType;
const touchTaps = new WeakSet();

export function getClickDelay() {
	return clickDelay;
}

export function setClickDelay(milliseconds) {
	clickDelay = Number.isInteger(milliseconds) && milliseconds >= clickDelayRange.min
		&& milliseconds <= clickDelayRange.max ? milliseconds : defaultClickDelay;
}

export function bindContextAction(element, action, matches = () => true) {
	contextActions.set(element, { action, matches });
}

export function bindMapContextAction(canvas, action, isActive = () => true) {
	const map = canvas.closest("#view_container");
	let layers = mapContextLayers.get(map);
	if (!layers) {
		layers = new Map();
		mapContextLayers.set(map, layers);
		// The background may receive the gesture instead of the satellite canvas.
		const activeLayer = () => [...layers].findLast(([layer, binding]) => layer.isConnected && binding.isActive());
		bindContextAction(map, event => activeLayer()?.[1].action(event),
			target => (target === map || target.matches?.("canvas")) && Boolean(activeLayer()));
	}
	layers.set(canvas, { action, isActive });
	bindContextAction(canvas, action, isActive);
	return () => {
		layers.delete(canvas);
		contextActions.delete(canvas);
	};
}

// Returning true consumes the map tap and its subsequent native click.
export function bindMapTapAction(map, action) {
	mapTapActions.set(map, action);
}

export function bindDoubleAction(element, action, matches = () => true) {
	doubleActions.set(element, { action, matches });
	element.classList.add("double-action");
}

export function bindModalAction(element, open) {
	bindDoubleAction(element, open);
	bindContextAction(element, open);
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

function doubleTarget(target) {
	for (let element = target; element; element = element.parentElement) {
		const binding = doubleActions.get(element);
		if (binding?.matches(target)) return { element, action: binding.action };
	}
	return null;
}

function finishPendingClick(dispatchSingle) {
	const pending = pendingClick;
	if (!pending) return;
	pendingClick = undefined;
	clearTimeout(pending.timer);
	if (dispatchSingle && pending.event.target.isConnected) {
		pending.event.target.dispatchEvent(new MouseEvent("click", {
			bubbles: true, cancelable: true, composed: true, detail: 1,
			clientX: pending.event.clientX, clientY: pending.event.clientY,
			shiftKey: pending.event.shiftKey, ctrlKey: pending.event.ctrlKey,
			altKey: pending.event.altKey, metaKey: pending.event.metaKey,
		}));
	}
}

function cancelHold() {
	clearTimeout(press?.timer);
	press = null;
}

function openHeldContext({ context, event }) {
	cancelHold();
	interruptedHold = undefined;
	if (!context.element.isConnected) return;
	handledTouchContext = true;
	suppressClick = true;
	context.action(event);
}

if (typeof document !== "undefined") {
	document.addEventListener("pointerdown", event => {
		cancelHold();
		interruptedHold = undefined;
		handledTouchContext = false;
		if (!event.isPrimary) return;
		pointerType = event.pointerType;
		suppressClick = false;
		if (event.button !== 0) return;
		const touch = event.pointerType === "touch";
		const doubleAction = doubleTarget(event.target);
		const map = event.target.closest?.("#view_container");
		const mapTap = map && mapTapActions.get(map);
		if (!touch && !doubleAction && !mapTap) return;
		const context = touch ? contextTarget(event.target) : null;
		press = { id: event.pointerId, x: event.clientX, y: event.clientY, touch, doubleAction, mapTap, context, event };
		if (context) {
			const held = press;
			press.timer = setTimeout(() => openHeldContext(held), holdDelay);
		}
	}, true);

	document.addEventListener("pointermove", event => {
		if (event.pointerId === press?.id
			&& Math.hypot(event.clientX - press.x, event.clientY - press.y) > holdSlop) {
			if (press.doubleAction) suppressClick = true;
			cancelHold();
		}
	}, true);

	document.addEventListener("pointerup", event => {
		if (event.pointerId !== press?.id) return;
		const { touch, mapTap, x, y } = press;
		cancelHold();
		if (Math.hypot(event.clientX - x, event.clientY - y) > holdSlop) return;
		if (touch) touchTaps.add(event);
		if (mapTap?.(event)) {
			suppressClick = true;
			event.stopPropagation();
		}
	}, true);

	document.addEventListener("pointercancel", event => {
		if (event.pointerId !== press?.id) return;
		// Some browsers cancel the pointer before reporting a touch context menu.
		if (press.context) interruptedHold = { press, timeStamp: event.timeStamp };
		cancelHold();
	}, true);

	window.addEventListener("contextmenu", event => {
		// Native events can be retargeted after the app menu opens under the finger.
		if (handledTouchContext) {
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const touch = isTouchInput(event);
		const recentInterruption = interruptedHold && event.timeStamp - interruptedHold.timeStamp <= holdDelay;
		const held = touch ? (press ?? (recentInterruption ? interruptedHold.press : null)) : null;
		const target = held?.context ?? contextTarget(event.target);
		if (!target && !(touch && suppressClick)) return;
		event.preventDefault();
		event.stopPropagation();
		if (!touch) target.action(event);
		else if (held?.context) openHeldContext(held);
	}, { capture: true, passive: false });

	document.addEventListener("click", event => {
		if (!event.isTrusted || event.detail === 0) return;
		if (suppressClick) {
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}
		const target = doubleTarget(event.target);
		if (!target) {
			finishPendingClick(true);
			return;
		}
		event.preventDefault();
		event.stopImmediatePropagation();
		const previous = pendingClick;
		if (previous?.element === target.element
			&& previous.pointerType === (event.pointerType || pointerType)
			&& event.timeStamp - previous.event.timeStamp <= previous.delay
			&& Math.hypot(event.clientX - previous.event.clientX, event.clientY - previous.event.clientY) <= holdSlop) {
			finishPendingClick(false);
			target.action(event);
			return;
		}
		// Defer the single action only for surfaces with a double action. A
		// double-click on a command widget must not publish the single command.
		finishPendingClick(true);
		pendingClick = {
			element: target.element, event, pointerType: event.pointerType || pointerType, delay: clickDelay,
			timer: setTimeout(() => finishPendingClick(true), clickDelay),
		};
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
