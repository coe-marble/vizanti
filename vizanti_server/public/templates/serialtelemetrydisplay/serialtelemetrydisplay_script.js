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
const gearNames = ["Slow", "Medium", "Fast", "Invalid"];
const feedbackTimeoutMs = 2000;
const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

let configuration = {
	topic: getTopic(widgetId) || "/jetski/driver/feedback",
	delimiter: ",",
	rpmSlope: null,
	rpmOffset: null,
	showPanel: true,
	...settings[widgetId],
};
let subscription = null;
let subscriptionGeneration = 0;
let latestFeedback = null;
let feedbackIsStale = false;
let staleTimer;
let subscriptionError = "";
let visibleState = "";
let gesture = null;

topicInput.value = configuration.topic;
delimiterInput.value = configuration.delimiter;
rpmSlopeInput.value = configuration.rpmSlope ?? "";
rpmOffsetInput.value = configuration.rpmOffset ?? "";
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

	// Older feedback frames end at the limit switches and omit TC and TM.
	if (fields.length === 21) return { thrust: null, gear: null };
	if (fields[29] !== "TM" || fields[31] !== "TC") return null;

	const mode = Number(fields[30]);
	const thrust = Number(fields[32]);
	if (!Number.isInteger(mode) || !gearNames[mode] || !Number.isSafeInteger(thrust)) return null;
	return { thrust, gear: gearNames[mode] };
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
	const feedback = feedbackIsStale ? null : latestFeedback;
	const thrust = feedback?.thrust;
	const { rpmSlope, rpmOffset } = configuration;
	const calibrated = Number.isFinite(rpmSlope) && Number.isFinite(rpmOffset);
	const rpm = Number.isFinite(thrust) && calibrated ? thrust * rpmSlope + rpmOffset : null;

	thrustValue.textContent = Number.isFinite(thrust) ? numberFormat.format(thrust) : "—";
	rpmValue.textContent = Number.isFinite(rpm) ? numberFormat.format(rpm) : "—";
	gearValue.textContent = feedback?.gear ?? "—";
	if (subscriptionError) updateStatus("setError", subscriptionError);
	else if (feedbackIsStale) updateStatus("setWarn", "Feedback stale");
	else if (!feedback) updateStatus("setWarn", "Waiting for feedback");
	else if (thrust === null) updateStatus("setWarn", "Feedback has no thrust command or gear");
	else if (!calibrated) updateStatus("setOK", "Live · RPM calibration required");
	else updateStatus("setOK", "Live");
}

function disconnectFeedback() {
	subscriptionGeneration += 1;
	window.clearTimeout(staleTimer);
	subscription?.unsubscribe();
	subscription = null;
}

function connectFeedback() {
	disconnectFeedback();
	latestFeedback = null;
	feedbackIsStale = false;
	subscriptionError = "";
	const generation = subscriptionGeneration;
	try {
		const endpoint = endpointService.createManualConfiguration({
			endpointType: "topic",
			address: configuration.topic,
			endpointValues: { nativeMessageType: "std_msgs/msg/String" },
		});
		subscription = endpointService.subscribeRaw(endpoint, message => {
			if (generation !== subscriptionGeneration) return;
			const feedback = parseFeedback(message?.data, configuration.delimiter);
			if (!feedback) return;
			latestFeedback = feedback;
			feedbackIsStale = false;
			window.clearTimeout(staleTimer);
			staleTimer = window.setTimeout(() => {
				feedbackIsStale = true;
				renderTelemetry();
			}, feedbackTimeoutMs);
			renderTelemetry();
		}, { queueLength: 1 });
	} catch (error) {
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
		rpmSlope: Number.isFinite(rpmSlopeInput.valueAsNumber) ? rpmSlopeInput.valueAsNumber : null,
		rpmOffset: Number.isFinite(rpmOffsetInput.valueAsNumber) ? rpmOffsetInput.valueAsNumber : null,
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
