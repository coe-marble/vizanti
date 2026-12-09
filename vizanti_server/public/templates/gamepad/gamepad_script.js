const { bindContextAction } = await import(`${base_url}/js/modules/input_gestures.js`);
const { settings } = await import(`${base_url}/js/modules/persistent.js`);
const { Status } = await import(`${base_url}/js/modules/status.js`);
const { endpointService } = await import(`${base_url}/js/modules/endpoint_service.js`);
const { createEndpointConfiguration } = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
const { createJoy, GUI_MESSAGE_TYPE } = await import(`${base_url}/js/modules/gui_messages.js`);
const { getRegisteredVehicles } = await import(`${base_url}/js/modules/vehicle_selection.js`);

const widgetId = "{uniqueID}";
const icon = document.getElementById("{uniqueID}_icon");
const modal = document.getElementById("{uniqueID}_modal");
if (!icon || !modal) return;

const status = new Status(icon, document.getElementById("{uniqueID}_status"));
const controllerSelect = document.getElementById("{uniqueID}_controller");
const axesPreview = document.getElementById("{uniqueID}_axes");
const buttonsPreview = document.getElementById("{uniqueID}_buttons");
const publishedAxesPreview = document.getElementById("{uniqueID}_published_axes");
const axisXSelect = document.getElementById("{uniqueID}_axis_x");
const axisYSelect = document.getElementById("{uniqueID}_axis_y");
const startButton = document.getElementById("{uniqueID}_start");
const stopButton = document.getElementById("{uniqueID}_stop");
const eventScope = new AbortController();
const sampleIntervalMs = 1000 / 30;

let activeStream = null;
let animationFrame = null;
let nextSampleTime = 0;
let controllerOptionsKey = "";
let axisOptionsCount = -1;

// Thrustmaster USB vendor id is 044f. Its HOTAS Warthog stick (product 0402) reports
// X, Y and the hat switch as two more axes, plus 19 buttons.
const THRUSTMASTER_VENDOR_ID = "044f";
const savedSettings = settings[widgetId] || {};
let preferredControllerId = savedSettings.controller_id || "";
let axisSelection = [
	Number.isInteger(savedSettings.axis_x) ? savedSettings.axis_x : 0,
	Number.isInteger(savedSettings.axis_y) ? savedSettings.axis_y : 1,
];

function saveSettings(changes) {
	settings[widgetId] = { ...(settings[widgetId] || {}), ...changes };
	settings.save();
}

const endpointEditor = createEndpointConfiguration({
	container: document.getElementById("{uniqueID}_endpoint_configuration"),
	endpointService,
	guiMessageType: GUI_MESSAGE_TYPE.JOY,
	endpointType: "topic",
	getRobotModels: getRegisteredVehicles,
	signal: eventScope.signal,
	configuration: settings[widgetId]?.endpoint_configuration || {
		mode: "manual",
		manualAdapterConfiguration: { adapterId: "ros2", values: { namespace: "" } },
		endpointConfiguration: {
			outputMessageId: "sensor_msgs/msg/Joy",
			endpointMode: "manual",
			manualEndpointId: getTopic(widgetId) || "/joy",
		},
	},
	onChange(configuration) {
		if (!icon.isConnected) return;
		stopPublishing("Topic configuration changed. Publishing stopped.");
		saveSettings({ endpoint_configuration: configuration });
	},
});

function connectedControllers() {
	if (typeof navigator.getGamepads !== "function") {
		throw new Error("The Gamepad API is unavailable in this browser or page.");
	}
	return Array.from(navigator.getGamepads()).filter(controller => controller?.connected);
}

function isThrustmaster(id) {
	// Chrome: "Name (Vendor: 044f Product: 0402)", Firefox: "044f-0402-Name".
	// The Warthog firmware misspells the vendor as "Thustmaster".
	return new RegExp(`vendor:\\s*${THRUSTMASTER_VENDOR_ID}\\b|^${THRUSTMASTER_VENDOR_ID}-`, "i").test(id)
		|| /thr?ustmaster/i.test(id);
}

function controllerLabel({ index, id }) {
	const name = id || "Controller";
	if (!isThrustmaster(name)) return `${index + 1}. ${name}`;
	const product = name
		.replace(/\s*\(.*?Vendor:.*\)\s*$/i, "")
		.replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, "")
		.replace(/^thr?ustmaster\s*/i, "")
		.trim();
	return `${index + 1}. Thrustmaster ${product || "Joystick"}`;
}

function updateControllerOptions(controllers) {
	const optionsKey = JSON.stringify(controllers.map(({ index, id }) => [index, id]));
	if (optionsKey === controllerOptionsKey) return;
	controllerOptionsKey = optionsKey;

	const previousSelection = controllerSelect.value;
	controllerSelect.replaceChildren();
	if (controllers.length === 0) {
		controllerSelect.add(new Option("No controller detected", ""));
		return;
	}
	for (const controller of controllers) {
		controllerSelect.add(new Option(controllerLabel(controller), String(controller.index)));
	}
	// Keep the current choice, else the last chosen controller, else a Thrustmaster, else the first one.
	const choice = controllers.find(({ index }) => String(index) === previousSelection)
		|| controllers.find(({ id }) => preferredControllerId && id === preferredControllerId)
		|| controllers.find(({ id }) => isThrustmaster(id))
		|| controllers[0];
	controllerSelect.value = String(choice.index);
}

function updateAxisOptions(axisCount) {
	if (axisCount === axisOptionsCount) return;
	axisOptionsCount = axisCount;
	const axisNames = ["X", "Y", "Hat X / axis 2", "Hat Y / axis 3"];
	for (const [slot, select] of [axisXSelect, axisYSelect].entries()) {
		select.replaceChildren();
		if (axisCount === 0) {
			select.add(new Option(`Axis ${axisSelection[slot]}`, String(axisSelection[slot])));
			continue;
		}
		for (let axis = 0; axis < axisCount; axis++) {
			select.add(new Option(`Axis ${axis}${axisNames[axis] ? ` (${axisNames[axis]})` : ""}`, String(axis)));
		}
		select.value = String(Math.min(axisSelection[slot], axisCount - 1));
	}
}

function selectedAxes(axes) {
	return axisSelection.map(axis => {
		const value = axes[axis];
		return Number.isFinite(value) ? value : 0;
	});
}

function selectedController(controllers) {
	return controllers.find(({ index }) => String(index) === controllerSelect.value);
}

function updateButtons(controllerAvailable) {
	startButton.disabled = !controllerAvailable || activeStream !== null;
	stopButton.disabled = activeStream === null;
}

function joyMessage(axes, buttons) {
	const now = Date.now();
	return createJoy({
		stamp: { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 },
		axes,
		buttons,
	});
}

function stopPublishing(message) {
	if (!activeStream) return;
	const { publisher, neutralAxes, releasedButtons } = activeStream;
	activeStream = null;
	try {
		// If ROS is still connected, release the last controller state before closing.
		try {
			publisher.publish(joyMessage(neutralAxes, releasedButtons));
		} finally {
			publisher.close();
		}
		status.setOK(message);
	} catch (error) {
		status.setError(`Could not release the joystick state: ${error.message}`);
	} finally {
		updateButtons(controllerSelect.value !== "");
	}
}

function pollController(now) {
	animationFrame = null;
	if (document.hidden || (modal.style.display !== "flex" && !activeStream)) return;
	if (now >= nextSampleTime) {
		nextSampleTime += sampleIntervalMs;
		if (nextSampleTime <= now) nextSampleTime = now + sampleIntervalMs;
		try {
			const controllers = connectedControllers();
			updateControllerOptions(controllers);
			const controller = selectedController(controllers);
			const axes = controller ? Array.from(controller.axes) : [];
			const buttons = controller ? Array.from(controller.buttons, button => Number(button.pressed)) : [];
			const publishedAxes = selectedAxes(axes);
			updateAxisOptions(axes.length);
			axesPreview.textContent = `[${axes.map(axis => axis.toFixed(3)).join(", ")}]`;
			publishedAxesPreview.textContent = `[${publishedAxes.map(axis => axis.toFixed(3)).join(", ")}]`;
			buttonsPreview.textContent = `[${buttons.join(", ")}]`;

			if (activeStream && (controller?.index !== activeStream.index || controller.id !== activeStream.id)) {
				stopPublishing("Controller disconnected. Publishing stopped.");
			} else if (activeStream && !activeStream.publisher.publish(joyMessage(publishedAxes, buttons))) {
				stopPublishing("ROS connection lost. Publishing stopped.");
			}
			updateButtons(Boolean(controller));
		} catch (error) {
			stopPublishing("Publishing stopped.");
			updateButtons(false);
			status.setError(`Joystick unavailable: ${error.message}`);
			return;
		}
	}
	schedulePoll();
}

function schedulePoll() {
	if (animationFrame === null) animationFrame = requestAnimationFrame(pollController);
}

startButton.addEventListener("click", () => {
	if (activeStream || document.hidden) return;
	try {
		const controller = selectedController(connectedControllers());
		if (!controller) throw new Error("Select a connected controller.");
		const configuration = endpointEditor.activeConfiguration;
		if (!configuration?.endpoint) throw new Error("Configure a Joy topic first.");
		const publisher = endpointService.openPublisher(configuration, GUI_MESSAGE_TYPE.JOY);
		activeStream = {
			publisher,
			index: controller.index,
			id: controller.id,
			neutralAxes: Array(axisSelection.length).fill(0),
			releasedButtons: Array(controller.buttons.length).fill(0),
		};
		updateButtons(true);
		status.setOK("Publishing joystick input.");
		schedulePoll();
	} catch (error) {
		status.setError(`Could not start publishing: ${error.message}`);
	}
});

stopButton.addEventListener("click", () => stopPublishing("Publishing stopped."));
controllerSelect.addEventListener("change", () => {
	stopPublishing("Controller changed. Publishing stopped.");
	const controller = controllerSelect.value === "" ? null : navigator.getGamepads?.()[Number(controllerSelect.value)];
	if (controller?.id) {
		preferredControllerId = controller.id;
		saveSettings({ controller_id: controller.id });
	}
});
for (const [slot, select] of [axisXSelect, axisYSelect].entries()) {
	select.addEventListener("change", () => {
		axisSelection[slot] = Number(select.value);
		saveSettings({ axis_x: axisSelection[0], axis_y: axisSelection[1] });
	});
}
updateAxisOptions(0);
bindContextAction(icon, () => icon.click());
icon.addEventListener("click", () => {
	openModal("{uniqueID}_modal");
	schedulePoll();
});

const listenerOptions = { signal: eventScope.signal };
window.addEventListener("gamepaddisconnected", ({ gamepad }) => {
	if (gamepad.index === activeStream?.index) stopPublishing("Controller disconnected. Publishing stopped.");
}, listenerOptions);
window.addEventListener("blur", () => stopPublishing("Vizanti lost focus. Publishing stopped."), listenerOptions);
document.addEventListener("visibilitychange", () => {
	if (document.hidden) {
		stopPublishing("Vizanti is hidden. Publishing stopped.");
		cancelAnimationFrame(animationFrame);
		animationFrame = null;
	} else if (modal.style.display === "flex") {
		schedulePoll();
	}
}, listenerOptions);
window.addEventListener("pagehide", () => stopPublishing("Publishing stopped."), listenerOptions);
window.addEventListener("remove_widget", (event) => {
	if (event.uniqueID !== widgetId) return;
	stopPublishing("Publishing stopped.");
	cancelAnimationFrame(animationFrame);
	eventScope.abort();
}, listenerOptions);

void endpointEditor.refresh().catch(error => status.setError(`Could not configure the Joy topic: ${error.message}`));
