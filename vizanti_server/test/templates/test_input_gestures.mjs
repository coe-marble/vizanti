import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../../public/js/modules/input_gestures.js", import.meta.url), "utf8")
	.replace(/^export /gm, "");

function createGestureHarness() {
	const listeners = new Map();
	const timers = new Map();
	const calls = [];
	let timerId = 0;
	const icon = {
		isConnected: true,
		classList: { add() {} },
		dispatchEvent() { calls.push("single"); },
	};
	const context = vm.createContext({
		document: { addEventListener: (type, handler) => listeners.set(type, handler) },
		window: { addEventListener: (type, handler) => listeners.set(type, handler) },
		setTimeout(callback, delay) {
			timers.set(++timerId, { callback, delay });
			return timerId;
		},
		clearTimeout: id => timers.delete(id),
		MouseEvent: class {},
	});
	vm.runInContext(source, context);
	context.bindDoubleAction(icon, () => calls.push("double"));
	context.bindContextAction(icon, () => calls.push("context"));

	function dispatch(type, options = {}) {
		listeners.get(type)({
			target: icon, isTrusted: true, isPrimary: true, button: 0, detail: 1,
			pointerId: 1, pointerType: "mouse", clientX: 10, clientY: 10, timeStamp: 0,
			preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {},
			...options,
		});
	}

	function elapsed(delay) {
		for (const [id, timer] of timers) {
			if (timer.delay > delay) continue;
			timers.delete(id);
			timer.callback();
		}
	}

	return { dispatch, elapsed, calls, context };
}

describe("shared widget gestures", () => {
	it("runs one single action when no second click arrives", () => {
		const { dispatch, elapsed, calls } = createGestureHarness();
		dispatch("click");
		elapsed(249);
		assert.deepEqual(calls, []);
		elapsed(250);
		assert.deepEqual(calls, ["single"]);
	});

	it("uses the global setting to shorten the single-click delay", () => {
		const { dispatch, elapsed, calls, context } = createGestureHarness();
		context.setClickDelay(150);
		dispatch("click");
		elapsed(149);
		assert.deepEqual(calls, []);
		elapsed(150);
		assert.deepEqual(calls, ["single"]);
	});

	for (const pointerType of ["mouse", "touch"]) {
		it(`opens the double action without invoking the single command with ${pointerType}`, () => {
			const { dispatch, elapsed, calls } = createGestureHarness();
			dispatch("click", { pointerType });
			dispatch("click", { pointerType, timeStamp: 180 });
			elapsed(500);
			assert.deepEqual(calls, ["double"]);
		});
	}

	it("runs the same context action for right-click and long press", () => {
		const { dispatch, elapsed, calls } = createGestureHarness();
		dispatch("contextmenu", { button: 2 });
		dispatch("pointerdown", { pointerType: "touch" });
		elapsed(500);
		dispatch("contextmenu", { pointerType: "touch" });
		dispatch("pointerup", { pointerType: "touch" });
		dispatch("click", { pointerType: "touch" });
		elapsed(350);
		assert.deepEqual(calls, ["context", "context"]);
	});

	it("opens the map destination dialog from both the canvas and its background", () => {
		const { dispatch, elapsed, calls, context } = createGestureHarness();
		const map = {};
		const canvas = { closest: () => map, parentElement: map, isConnected: true };
		const remove = context.bindMapContextAction(canvas, event => {
			calls.push([event.clientX, event.clientY]);
		});

		dispatch("contextmenu", { target: canvas, button: 2, clientX: 40 });
		dispatch("pointerdown", { target: map, pointerType: "touch", clientX: 60 });
		elapsed(500);
		remove();
		dispatch("pointerdown", { target: map, pointerType: "touch", clientX: 80 });
		elapsed(500);
		assert.deepEqual(calls, [[40, 10], [60, 10]]);
	});

	it("uses an early native touch context menu after the browser cancels the pointer", () => {
		const { dispatch, elapsed, calls } = createGestureHarness();
		let nativeMenuPrevented = false;
		dispatch("pointerdown", { pointerType: "touch" });
		dispatch("pointercancel", { pointerType: "touch", timeStamp: 450 });
		dispatch("contextmenu", {
			pointerType: "touch", timeStamp: 451,
			preventDefault() { nativeMenuPrevented = true; },
		});
		elapsed(500);
		assert.equal(nativeMenuPrevented, true);
		assert.deepEqual(calls, ["context"]);
	});

	it("keeps a touch drag from opening either context menu", () => {
		const { dispatch, elapsed, calls } = createGestureHarness();
		let nativeMenuPrevented = false;
		dispatch("pointerdown", { pointerType: "touch" });
		dispatch("pointermove", { pointerType: "touch", clientX: 35 });
		dispatch("contextmenu", {
			pointerType: "touch",
			preventDefault() { nativeMenuPrevented = true; },
		});
		elapsed(500);
		assert.equal(nativeMenuPrevented, true);
		assert.deepEqual(calls, []);
	});

	it("suppresses a retargeted native menu after the touch menu has opened", () => {
		const { dispatch, elapsed, calls } = createGestureHarness();
		let nativeMenuPrevented = false;
		dispatch("pointerdown", { pointerType: "touch" });
		elapsed(500);
		dispatch("contextmenu", {
			target: {}, pointerType: "mouse",
			preventDefault() { nativeMenuPrevented = true; },
		});
		assert.equal(nativeMenuPrevented, true);
		assert.deepEqual(calls, ["context"]);
	});
});
