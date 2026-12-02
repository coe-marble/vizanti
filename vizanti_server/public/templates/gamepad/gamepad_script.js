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
const startButton = document.getElementById("{uniqueID}_start");
const stopButton = document.getElementById("{uniqueID}_stop");
const eventScope = new AbortController();
const sampleIntervalMs = 1000 / 30;

let activeStream = null;
let animationFrame = null;
let nextSampleTime = 0;
let controllerOptionsKey = "";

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
		settings[widgetId] = { endpoint_configuration: configuration };
		settings.save();
	},
});

function connectedControllers() {
	if (typeof navigator.getGamepads !== "function") {
		throw new Error("The Gamepad API is unavailable in this browser or page.");
	}
	return Array.from(navigator.getGamepads()).filter(controller => controller?.connected);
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
	for (const { index, id } of controllers) {
		const name = id || "Controller";
		controllerSelect.add(new Option(`${index + 1}. ${name}`, String(index)));
	}
	if (controllers.some(({ index }) => String(index) === previousSelection)) {
		controllerSelect.value = previousSelection;
	}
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
			axesPreview.textContent = `[${axes.map(axis => axis.toFixed(3)).join(", ")}]`;
			buttonsPreview.textContent = `[${buttons.join(", ")}]`;

			if (activeStream && (controller?.index !== activeStream.index || controller.id !== activeStream.id)) {
				stopPublishing("Controller disconnected. Publishing stopped.");
			} else if (activeStream && !activeStream.publisher.publish(joyMessage(axes, buttons))) {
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
			neutralAxes: Array(controller.axes.length).fill(0),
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
controllerSelect.addEventListener("change", () => stopPublishing("Controller changed. Publishing stopped."));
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
