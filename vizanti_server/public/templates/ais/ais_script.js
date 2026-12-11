const { endpointService } = await import(`${base_url}/js/modules/endpoint_service.js`);
const { createEndpointConfiguration } = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
const { GUI_MESSAGE_TYPE } = await import(`${base_url}/js/modules/gui_messages.js`);
const { geographicProjection } = await import(`${base_url}/js/modules/mission_georeference.js`);
const { registerMapVesselLayer } = await import(`${base_url}/js/modules/map_vessel_selection.js`);
const { openTargetNavigation } = await import(`${base_url}/js/modules/target_navigation.js`);
const { settings } = await import(`${base_url}/js/modules/persistent.js`);
const { Status } = await import(`${base_url}/js/modules/status.js`);
const { getRegisteredVehicles } = await import(`${base_url}/js/modules/vehicle_selection.js`);
const { view } = await import(`${base_url}/js/modules/view.js`);

const widgetId = "{uniqueID}";
const canvas = document.getElementById(`${widgetId}_canvas`);
const ctx = canvas.getContext("2d");
const status = new Status(
	document.getElementById(`${widgetId}_icon`),
	document.getElementById(`${widgetId}_status`),
);
const expiry = document.getElementById(`${widgetId}_expiry`);
const labels = document.getElementById(`${widgetId}_labels`);
const colourMode = document.getElementById(`${widgetId}_colour_mode`);
const lifecycle = new AbortController();
const targets = new Map();
const isLayerVisible = () => window.vizantiOperator?.isLayerVisible(widgetId) !== false;
const vesselLayer = registerMapVesselLayer({
	isVisible: isLayerVisible,
	getVessel(id) {
		const target = targets.get(id);
		if (target && performance.now() - target.receivedAt < expirationSeconds * 1000) return target.vessel;
	},
	onSelectionChange: scheduleDraw,
	setTarget: openTargetNavigation,
});
const messageType = GUI_MESSAGE_TYPE.AIS_POSITION_REPORT;
const defaultTopic = "ais/position_report";
const defaultExpiry = 300;
const vesselPalette = ["#69d7f0", "#ffbd69", "#8ce99a", "#f7a8d1", "#ffe066", "#b9a2ff", "#ff8e86", "#73e2c7"];
const saved = settings[widgetId] || {};
const eventOptions = { signal: lifecycle.signal };
let endpointEditor;
let subscription;
let subscribedEndpoint = "";
let animationFrame = null;
let expirationSeconds = Number(saved.expiration_seconds);
if (!Number.isInteger(expirationSeconds) || expirationSeconds < 1) expirationSeconds = defaultExpiry;
expiry.value = expirationSeconds;
labels.checked = saved.show_labels ?? true;
colourMode.value = saved.colour_mode === "palette" ? "palette" : "shared";

function saveSettings() {
	settings[widgetId] = {
		endpoint_configuration: endpointEditor.value,
		expiration_seconds: expirationSeconds,
		show_labels: labels.checked,
		colour_mode: colourMode.value,
	};
	settings.save();
}

function scheduleDraw() {
	if (animationFrame !== null || lifecycle.signal.aborted) return;
	animationFrame = requestAnimationFrame(() => {
		animationFrame = null;
		drawTargets();
	});
}

function resize() {
	canvas.width = window.innerWidth;
	canvas.height = window.innerHeight;
	scheduleDraw();
}

function expireTargets() {
	const now = performance.now();
	for (const [mmsi, target] of targets) {
		if (now - target.receivedAt >= expirationSeconds * 1000) {
			targets.delete(mmsi);
			scheduleDraw();
		}
	}
}

function nextVesselColour() {
	const useCounts = vesselPalette.map(() => 0);
	for (const { colourIndex } of targets.values()) useCounts[colourIndex]++;
	return useCounts.indexOf(Math.min(...useCounts));
}

function pointAhead(report, heading) {
	const radians = Math.PI / 180;
	const distance = 30 / 6371000;
	const latitude = report.latitude * radians;
	const bearing = heading * radians;
	const nextLatitude = Math.asin(Math.sin(latitude) * Math.cos(distance)
		+ Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing));
	const deltaLongitude = Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude),
		Math.cos(distance) - Math.sin(latitude) * Math.sin(nextLatitude));
	return { latitude: nextLatitude / radians, longitude: report.longitude + deltaLongitude / radians };
}

function drawTargets() {
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (!subscription || !isLayerVisible()) {
		vesselLayer.updateMarkers([]);
		return;
	}
	if (!targets.size) {
		vesselLayer.updateMarkers([]);
		status.setWarn("Waiting for AIS vessel positions.");
		return;
	}
	const project = geographicProjection();
	if (!project) {
		vesselLayer.updateMarkers([]);
		status.setWarn("Configure a Satellite Tiles widget with a geographic fix to place AIS targets.");
		return;
	}

	ctx.font = "12px sans-serif";
	ctx.textBaseline = "middle";
	ctx.lineWidth = 2;
	ctx.strokeStyle = "#17232d";
	const markers = [];
	for (const [id, { report, vessel, colourIndex }] of targets) {
		const { x, y } = view.fixedToScreen(project(report));
		if (!Number.isFinite(x) || !Number.isFinite(y)
			|| x < -15 || y < -15 || x > canvas.width + 15 || y > canvas.height + 15) continue;

		markers.push({ id, x, y });
		ctx.fillStyle = vesselPalette[colourMode.value === "palette" ? colourIndex : 0];
		ctx.save();
		ctx.translate(x, y);
		if (vesselLayer.isSelected(id)) {
			ctx.save();
			ctx.beginPath();
			ctx.arc(0, 0, 13, 0, 2 * Math.PI);
			ctx.lineWidth = 4;
			ctx.stroke();
			ctx.lineWidth = 2;
			ctx.strokeStyle = ctx.fillStyle;
			ctx.stroke();
			ctx.restore();
		}
		ctx.beginPath();
		const heading = report.heading ?? report.course;
		if (heading === null) {
			ctx.arc(0, 0, 6, 0, 2 * Math.PI);
		} else {
			const ahead = view.fixedToScreen(project(pointAhead(report, heading)));
			ctx.rotate(Math.atan2(ahead.y - y, ahead.x - x) + Math.PI / 2);
			ctx.moveTo(0, -11);
			ctx.lineTo(7, 8);
			ctx.lineTo(0, 5);
			ctx.lineTo(-7, 8);
			ctx.closePath();
		}
		ctx.fill();
		ctx.stroke();
		ctx.restore();
		if (labels.checked) {
			const name = vessel.name;
			const label = report.speed === null ? name : `${name} · ${report.speed.toFixed(1)} kn`;
			ctx.strokeText(label, x + 12, y);
			ctx.fillText(label, x + 12, y);
		}
	}
	vesselLayer.updateMarkers(markers);
	status.setOK(`${markers.length} visible · ${targets.size} tracked`);
}

function connect() {
	if (lifecycle.signal.aborted) return;
	const configuration = endpointEditor.activeConfiguration;
	const key = configuration?.endpoint
		? JSON.stringify([configuration.adapterId, configuration.adapterValues, configuration.endpoint])
		: "";
	if (key === subscribedEndpoint && subscription) return;
	subscription?.unsubscribe();
	subscription = undefined;
	subscribedEndpoint = "";
	targets.clear();
	vesselLayer.updateMarkers([]);
	scheduleDraw();
	if (!key) {
		status.setWarn("Select a ROS AIS position report topic.");
		return;
	}
	try {
		subscription = endpointService.subscribe(configuration, messageType, report => {
			if (!report) return;
			const previous = targets.get(report.mmsi);
			const vesselName = report.vesselName || previous?.vesselName || "";
			const mmsi = String(report.mmsi).padStart(9, "0");
			targets.set(report.mmsi, {
				report,
				receivedAt: performance.now(),
				vesselName,
				colourIndex: previous?.colourIndex ?? nextVesselColour(),
				vessel: {
					mmsi: report.mmsi,
					name: vesselName || mmsi,
					latitude: report.latitude,
					longitude: report.longitude,
					headingDegrees: report.heading,
					courseDegrees: report.course,
					speedKnots: report.speed,
					details: [["MMSI", mmsi], ["Source", "AIS"]],
				},
			});
			scheduleDraw();
		}, { queueLength: 100 });
		subscribedEndpoint = key;
	} catch (error) {
		status.setError(error.message);
	}
}

endpointEditor = createEndpointConfiguration({
	container: document.getElementById(`${widgetId}_endpoint_configuration`),
	endpointService,
	guiMessageType: messageType,
	endpointType: "topic",
	configuration: saved.endpoint_configuration || {
		mode: "manual",
		manualAdapterConfiguration: { adapterId: "ros2", values: { namespace: "" } },
		endpointConfiguration: {
			outputMessageId: "marble_ros2_interfaces/msg/AISPositionReport",
			endpointMode: "manual", manualEndpointId: defaultTopic, endpointId: defaultTopic,
		},
	},
	getRobotModels: getRegisteredVehicles,
	signal: lifecycle.signal,
	onChange() {
		if (!endpointEditor || lifecycle.signal.aborted) return;
		saveSettings();
		connect();
	},
});
void endpointEditor.refresh().catch(error => {
	if (!lifecycle.signal.aborted) status.setError(error.message);
});

expiry.addEventListener("change", () => {
	if (expiry.validity.valid && expiry.value !== "") expirationSeconds = Number(expiry.value);
	expiry.value = expirationSeconds;
	saveSettings();
	expireTargets();
}, eventOptions);
labels.addEventListener("change", () => {
	saveSettings();
	scheduleDraw();
}, eventOptions);
colourMode.addEventListener("change", () => {
	saveSettings();
	scheduleDraw();
}, eventOptions);
window.addEventListener("resize", resize, eventOptions);
window.addEventListener("operator_layer_visibility", event => {
	if (event.detail.id !== widgetId) return;
	if (!event.detail.visible) vesselLayer.updateMarkers([]);
	scheduleDraw();
}, eventOptions);
for (const event of ["view_changed", "map_georeference_changed", "tf_changed", "tf_fixed_frame_changed"]) {
	window.addEventListener(event, scheduleDraw, eventOptions);
}
const expiryTimer = setInterval(expireTargets, 1000);
window.addEventListener("remove_widget", event => {
	if (event.uniqueID !== widgetId) return;
	lifecycle.abort();
	vesselLayer.remove();
	subscription?.unsubscribe();
	clearInterval(expiryTimer);
	if (animationFrame !== null) cancelAnimationFrame(animationFrame);
}, eventOptions);
resize();
