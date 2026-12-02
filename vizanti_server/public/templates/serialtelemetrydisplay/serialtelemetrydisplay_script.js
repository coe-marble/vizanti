const { endpointService } = await import(`${base_url}/js/modules/endpoint_service.js`);
const { settings } = await import(`${base_url}/js/modules/persistent.js`);
const { Status } = await import(`${base_url}/js/modules/status.js`);

const widgetId = "{uniqueID}";
const icon = document.getElementById("{uniqueID}_icon");
if (!icon) return;

const status = new Status(icon, document.getElementById("{uniqueID}_status"));
const panel = document.getElementById("{uniqueID}_telemetry");
const panelStatus = document.getElementById("{uniqueID}_feedback_status");
const thrustValue = document.getElementById("{uniqueID}_thrust");
const rpmValue = document.getElementById("{uniqueID}_rpm");
const gearValue = document.getElementById("{uniqueID}_gear");
const configurationForm = document.getElementById("{uniqueID}_configuration");
const topicInput = document.getElementById("{uniqueID}_topic");
const delimiterInput = document.getElementById("{uniqueID}_delimiter");
const rpmSlopeInput = document.getElementById("{uniqueID}_rpm_slope");
const rpmOffsetInput = document.getElementById("{uniqueID}_rpm_offset");
const showPanelInput = document.getElementById("{uniqueID}_show_panel");
const dragHandle = document.getElementById("{uniqueID}_drag");
const resizeHandle = document.getElementById("{uniqueID}_resize");
const idleThrust = 30;
const fullThrust = 300;
const idleRpm = 1700;
const fullRpm = 8500;
const defaultRpmSlope = (fullRpm - idleRpm) / (fullThrust - idleThrust);
const defaultRpmOffset = idleRpm - idleThrust * defaultRpmSlope;
const feedbackTimeoutMs = 2000;
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

let configuration = {
	topic: getTopic(widgetId) || "/jetski/driver/feedback",
	delimiter: ",",
	// This calibration uses T. Earlier settings calibrated the TC command value.
	thrustRpmSlope: defaultRpmSlope,
	thrustRpmOffset: defaultRpmOffset,
	showPanel: true,
	...settings[widgetId],
};
let subscription = null;
let subscriptionGeneration = 0;
let latestFeedback = null;
let feedbackTimedOut = false;
let feedbackTimer;
let subscriptionError = "";
let visibleState = "";
let gesture = null;

topicInput.value = configuration.topic;
delimiterInput.value = configuration.delimiter;
rpmSlopeInput.value = configuration.thrustRpmSlope;
rpmOffsetInput.value = configuration.thrustRpmOffset;
showPanelInput.checked = configuration.showPanel;

function saveSettings() {
	settings[widgetId] = configuration;
	settings.save();
}

function layoutPanel(bounds = configuration.bounds ?? {}) {
	const width = Math.min(window.innerWidth, Math.max(220, bounds.width ?? 265));
	const minimumHeight = Math.max(140, Math.min(196, width * 0.37));
	const height = Math.min(window.innerHeight, Math.max(minimumHeight, bounds.height ?? 148));
	const left = Math.max(0, Math.min(window.innerWidth - width, bounds.left ?? window.innerWidth - width - 16));
	const top = Math.max(0, Math.min(window.innerHeight - height, bounds.top ?? window.innerHeight - height - 16));
	Object.assign(panel.style, {
		left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
		right: "auto", bottom: "auto",
	});
}

function onViewportResize() {
	layoutPanel();
}

function beginGesture(event, resize) {
	if (event.button !== 0 || gesture) return;
	event.preventDefault();
	event.stopPropagation();
	const { left, top, width, height } = panel.getBoundingClientRect();
	gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left, top, width, height, resize };
	event.currentTarget.setPointerCapture(event.pointerId);
}

function updateGesture(event) {
	if (event.pointerId !== gesture?.pointerId) return;
	const { x, y, left, top, width, height, resize } = gesture;
	const dx = event.clientX - x;
	const dy = event.clientY - y;
	if (resize) {
		layoutPanel({
			left, top,
			width: Math.min(width + dx, window.innerWidth - left),
			height: Math.min(height + dy, window.innerHeight - top),
		});
	} else {
		layoutPanel({ left: left + dx, top: top + dy, width, height });
	}
}

function endGesture(event) {
	if (event.pointerId !== gesture?.pointerId) return;
	gesture = null;
	const { left, top, width, height } = panel.getBoundingClientRect();
	configuration.bounds = { left, top, width, height };
	saveSettings();
}

for (const handle of [dragHandle, resizeHandle]) {
	handle.addEventListener("pointerdown", event => beginGesture(event, handle === resizeHandle));
	handle.addEventListener("pointermove", updateGesture);
	handle.addEventListener("lostpointercapture", endGesture);
}
// Mouse and touch events otherwise reach the map's drag handlers.
panel.addEventListener("mousedown", event => event.stopPropagation());
panel.addEventListener("touchstart", event => event.stopPropagation());
window.addEventListener("resize", onViewportResize);
layoutPanel();

function parseFeedback(data, delimiter) {
	if (typeof data !== "string") return null;
	const fields = data.split(delimiter).filter(field => field !== "");
	if (fields[0] !== "F" || fields[1] !== "SET" || fields[16] !== "T") return null;

	const thrust = Number(fields[17]);
	if (!Number.isSafeInteger(thrust)) return null;

	const joystickIndex = fields.indexOf("JOY", 21);
	// The gear switch is the third of the four states after JOY.
	const gearState = joystickIndex >= 0 && fields.length >= joystickIndex + 5
		? Number(fields[joystickIndex + 3]) : NaN;
	const gear = Number.isInteger(gearState) && gearState >= 0 && gearState <= 2
		? gearState + 1 : null;
	return { thrust, gear };
}

function updateStatus(level, message) {
	const state = `${level}:${message}`;
	if (state === visibleState) return;
	visibleState = state;
	panelStatus.textContent = message;
	status[level](message);
}

function renderTelemetry() {
	panel.hidden = !configuration.showPanel;
	const feedback = latestFeedback;
	const { thrustRpmSlope, thrustRpmOffset } = configuration;
	// The firmware uses the sign of T for direction. The scale uses its magnitude.
	const thrust = feedback ? Math.min(fullThrust, Math.max(idleThrust, Math.abs(feedback.thrust))) : null;
	const thrustPercent = thrust === null ? null : 100 * (thrust - idleThrust) / (fullThrust - idleThrust);
	const rpm = thrust === null ? null : thrust * thrustRpmSlope + thrustRpmOffset;

	thrustValue.textContent = thrustPercent === null ? "—" : `${numberFormat.format(thrustPercent)}%`;
	rpmValue.textContent = Number.isFinite(rpm) ? numberFormat.format(rpm) : "—";
	gearValue.textContent = feedback?.gear ?? "—";
	if (subscriptionError) updateStatus("setError", subscriptionError);
	else if (feedbackTimedOut) updateStatus("setWarn", "No serial feedback");
	else if (!feedback) updateStatus("setWarn", "Waiting for feedback");
	else if (feedback.gear === null) updateStatus("setWarn", "Live · Gear unavailable");
	else updateStatus("setOK", "Live");
}

function disconnectFeedback() {
	subscriptionGeneration += 1;
	window.clearTimeout(feedbackTimer);
	subscription?.unsubscribe();
	subscription = null;
}

function startFeedbackTimeout(generation) {
	window.clearTimeout(feedbackTimer);
	feedbackTimer = window.setTimeout(() => {
		if (generation !== subscriptionGeneration) return;
		latestFeedback = null;
		feedbackTimedOut = true;
		renderTelemetry();
	}, feedbackTimeoutMs);
}

function connectFeedback() {
	disconnectFeedback();
	latestFeedback = null;
	feedbackTimedOut = false;
	subscriptionError = "";
	const generation = subscriptionGeneration;
	try {
		const endpoint = endpointService.createManualConfiguration({
			endpointType: "topic",
			address: configuration.topic,
			endpointValues: { nativeMessageType: "std_msgs/msg/String" },
		});
		startFeedbackTimeout(generation);
		subscription = endpointService.subscribeRaw(endpoint, message => {
			if (generation !== subscriptionGeneration) return;
			const feedback = parseFeedback(message?.data, configuration.delimiter);
			if (!feedback) return;
			latestFeedback = feedback;
			feedbackTimedOut = false;
			startFeedbackTimeout(generation);
			renderTelemetry();
		}, { queueLength: 1 });
	} catch (error) {
		window.clearTimeout(feedbackTimer);
		subscriptionError = `Could not subscribe to feedback: ${error.message}`;
	}
	renderTelemetry();
}

configurationForm.addEventListener("submit", event => {
	event.preventDefault();
	const topic = topicInput.value.trim();
	if (!topic || /\s/.test(topic)) {
		status.setError("Enter a feedback topic without whitespace.");
		return;
	}
	const delimiter = delimiterInput.value;
	const reconnect = !subscription || topic !== configuration.topic || delimiter !== configuration.delimiter;
	configuration = {
		...configuration,
		topic,
		delimiter,
		thrustRpmSlope: Number.isFinite(rpmSlopeInput.valueAsNumber) ? rpmSlopeInput.valueAsNumber : defaultRpmSlope,
		thrustRpmOffset: Number.isFinite(rpmOffsetInput.valueAsNumber) ? rpmOffsetInput.valueAsNumber : defaultRpmOffset,
		showPanel: showPanelInput.checked,
	};
	visibleState = "";
	saveSettings();
	if (reconnect) connectFeedback();
	else renderTelemetry();
});

function onWidgetRemoved(event) {
	if (event.uniqueID !== widgetId) return;
	disconnectFeedback();
	window.removeEventListener("resize", onViewportResize);
	window.removeEventListener("remove_widget", onWidgetRemoved);
}
window.addEventListener("remove_widget", onWidgetRemoved);
connectFeedback();
