let viewModule = await import(`${base_url}/js/modules/view.js`);
let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let endpointEditorModule = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
let guiMessagesModule = await import(`${base_url}/js/modules/gui_messages.js`);
let vehicleSelectionModule = await import(`${base_url}/js/modules/vehicle_selection.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let StatusModule = await import(`${base_url}/js/modules/status.js`);
let utilModule = await import(`${base_url}/js/modules/util.js`);
const { localMapFrameId } = await import(`${base_url}/js/modules/mission_georeference.js`);

let view = viewModule.view;
let endpointService = endpointServiceModule.endpointService;
let createEndpointConfiguration = endpointEditorModule.createEndpointConfiguration;
let guiMessages = guiMessagesModule;
let tf = endpointService.getTf();
let settings = persistentModule.settings;
let Status = StatusModule.Status;
const operator = window.vizantiOperator;

let endpointConfiguration = null;
let endpointConfigurationEditor;
const endpointMessageType = guiMessages.GUI_MESSAGE_TYPE.PATH;
let status = new Status(
	document.getElementById("{uniqueID}_icon"),
	document.getElementById("{uniqueID}_status")
);

let subscription = undefined;

let pose_array = undefined;
let lastPathMessage;
let pathFrames = new Set();
let renderedPathFrame;
let lastPathReceivedAt = null;
let pathExpiryTimer = null;

const text_frameid = document.getElementById("{uniqueID}_frame_text");
const text_point_count = document.getElementById("{uniqueID}_points_text");
const text_total_dist = document.getElementById("{uniqueID}_distance_text");

const click_icon = document.getElementById("{uniqueID}_icon");
const icon = click_icon.getElementsByTagName('object')[0];

const canvas = document.getElementById('{uniqueID}_canvas');
const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });

const colourpicker = document.getElementById("{uniqueID}_colorpicker");
colourpicker.addEventListener("input", (event) =>{
	utilModule.setIconColor(icon, colourpicker.value);
	saveSettings();
	drawPath();
});

const throttle = document.getElementById('{uniqueID}_throttle');
throttle.addEventListener("input", (event) =>{
	saveSettings();
	connect();
});

const pathTimeout = document.getElementById('{uniqueID}_path_timeout');
pathTimeout.addEventListener("input", () => {
	const seconds = Number(pathTimeout.value);
	if (!Number.isFinite(seconds) || seconds < 0) return;
	saveSettings();
	schedulePathExpiry();
});

function clearPathExpiryTimer() {
	if (pathExpiryTimer !== null) clearTimeout(pathExpiryTimer);
	pathExpiryTimer = null;
}

function schedulePathExpiry() {
	clearPathExpiryTimer();
	const seconds = Number(pathTimeout.value);
	if (lastPathReceivedAt === null || !Number.isFinite(seconds) || seconds <= 0) return;
	const remainingMs = seconds * 1000 - (performance.now() - lastPathReceivedAt);
	if (remainingMs > 0) {
		pathExpiryTimer = setTimeout(schedulePathExpiry, Math.min(remainingMs, 2147483647));
		return;
	}
	pose_array = undefined;
	lastPathMessage = undefined;
	lastPathReceivedAt = null;
	text_frameid.innerText = "Frame: ?";
	text_point_count.innerText = "Points: 0";
	text_total_dist.innerText = "Distance: 0 m";
	drawPath();
	status.setWarn("Path expired: no new path message received.");
}

const opacitySlider = document.getElementById('{uniqueID}_opacity');
const opacityValue = document.getElementById('{uniqueID}_opacity_value');

function setOpacityText(val){
	if(val == 0.0)
		opacityValue.textContent = "0.0 (Path rendering disabled)";
	else
		opacityValue.textContent = val;
}

opacitySlider.addEventListener('input', () =>  {
	setOpacityText(opacitySlider.value);
	saveSettings();
	drawPath();
});


//Settings
if(settings.hasOwnProperty("{uniqueID}")){
	const loaded_data  = settings["{uniqueID}"];
	endpointConfiguration = loaded_data.endpoint_configuration || null;

	opacitySlider.value = loaded_data.opacity ?? 1.0;
	setOpacityText(loaded_data.opacity);

	colourpicker.value = loaded_data.color ?? "#54db67";
	throttle.value = loaded_data.throttle ?? 100;
	pathTimeout.value = loaded_data.path_timeout_seconds ?? pathTimeout.defaultValue;
}else{
	saveSettings();
}

//update the icon colour when it's loaded or when the image source changes
icon.onload = () => {
	utilModule.setIconColor(icon, colourpicker.value);
};
if (icon.contentDocument) {
	utilModule.setIconColor(icon, colourpicker.value);
}

function saveSettings(){
	settings["{uniqueID}"] = {
		endpoint_configuration: endpointConfiguration,
		color: colourpicker.value,
		throttle: throttle.value,
		path_timeout_seconds: Number(pathTimeout.value),
		opacity: opacitySlider.value
	}
	settings.save();
}

function activeEndpointConfiguration() {
	return endpointConfigurationEditor ? endpointConfigurationEditor.activeConfiguration : null;
}

function getDistance(poses) {
	if (!Array.isArray(poses) || poses.length < 2) return 0;
	return poses.slice(1).reduce((distance, pose, index) => {
		const previous = poses[index];
		const dx = pose.position.x - previous.position.x;
		const dy = pose.position.y - previous.position.y;
		const dz = pose.position.z - previous.position.z;
		return distance + Math.sqrt(dx * dx + dy * dy + dz * dz);
	}, 0);
}

function pathFrameInView(frameId, viewFrame) {
	return Boolean(frameId && viewFrame && (frameId === viewFrame || (tf.frame_list.has(frameId)
		&& tf.frame_list.has(viewFrame) && !tf.findPath(frameId, viewFrame).includes(null))));
}

function updatePathInView() {
	if (!lastPathMessage || !canvas.isConnected) return;
	const { frameId: pathFrame, poses } = lastPathMessage;
	const viewFrame = localMapFrameId() ?? tf.fixed_frame;
	for (const frameId of pathFrames) {
		if (pathFrameInView(frameId, viewFrame)) continue;
		pose_array = undefined;
		drawPath();
		status.setWarn(frameId
			? `Path frame "${frameId}" has no TF connection to "${viewFrame}".`
			: "Path frame is missing from the message.");
		return;
	}

	pose_array = poses.map(pose => {
		const frameId = pose.frameId || pathFrame;
		if (frameId === viewFrame) return { translation: pose.position };
		if (viewFrame !== tf.fixed_frame) {
			return tf.transformPose(frameId, viewFrame, pose.position, pose.orientation);
		}
		return tf.transformPoseStamped({ frameId, stamp: pose.stamp }, pose.position, pose.orientation);
	});
	renderedPathFrame = viewFrame;
	drawPath();
	status.setOK();
}

function refreshPathFrame() {
	if (!lastPathMessage) return;
	const viewFrame = localMapFrameId() ?? tf.fixed_frame;
	if (!pose_array || renderedPathFrame !== viewFrame
		|| [...pathFrames].some(frameId => !pathFrameInView(frameId, viewFrame))) {
		updatePathInView();
	}
}

//Rendering
async function drawPath(){
	if (operator?.isLayerVisible("{uniqueID}") === false) return;

	const wid = canvas.width;
    const hei = canvas.height;
	ctx.clearRect(0, 0, wid, hei);

	ctx.globalAlpha = opacitySlider.value;

	if(pose_array === undefined || pose_array.length < 2 || opacitySlider.value == 0.0){
		return false;
	}

	ctx.lineWidth = 2;
	ctx.strokeStyle = colourpicker.value;
	ctx.beginPath();

	const firstPos = view.fixedToScreen({
		x: pose_array[0].translation.x,
		y: pose_array[0].translation.y
	});
	ctx.moveTo(firstPos.x, firstPos.y);

	for (let i = 1; i < pose_array.length; i++) {
		const point = pose_array[i];
		const pos = view.fixedToScreen({
			x: point.translation.x,
			y: point.translation.y
		});
		ctx.lineTo(pos.x, pos.y);
	}

	ctx.stroke();
}

function connect(){
	if (subscription) subscription.unsubscribe();
	clearPathExpiryTimer();
	lastPathReceivedAt = null;
	pose_array = undefined;
	lastPathMessage = undefined;
	drawPath();
	subscription = undefined;
	const configuration = activeEndpointConfiguration();
	if (!configuration || !configuration.endpoint) {
		status.setError("No path endpoint configured.");
		return;
	}
	tf = endpointService.getTf(configuration.adapterId);

	status.setWarn("No data received.");
	subscription = endpointService.subscribe(configuration, endpointMessageType, (message) => {
		text_frameid.innerText = `Frame: ${message.frameId}`;
		text_point_count.innerText = `Points: ${message.poses.length}`;
		let dist = getDistance(message.poses);

		if(dist > 1000.0){
			text_total_dist.innerText = `Distance: ${(dist / 1000.0).toFixed(3)} km`;
		}else if(dist < 1.0){
			text_total_dist.innerText = `Distance: ${(dist * 100.0).toFixed(1)} cm`;
		}else{
			text_total_dist.innerText = `Distance: ${dist.toFixed(2)} m`;
		}

		lastPathMessage = message;
		pathFrames = new Set(message.poses.map(pose => pose.frameId || message.frameId));
		lastPathReceivedAt = performance.now();
		schedulePathExpiry();
		updatePathInView();
	}, { throttleRate: parseInt(throttle.value), queueLength: 1 });

	saveSettings();
}

endpointConfigurationEditor = createEndpointConfiguration({
	container: document.getElementById("{uniqueID}_endpoint_configuration"),
	endpointService,
	guiMessageType: endpointMessageType,
	endpointType: "topic",
	configuration: endpointConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		endpointConfiguration = configuration;
		pose_array = undefined;
		connect();
	},
});
endpointConfigurationEditor.refresh();

function resizeScreen(){
	canvas.height = window.innerHeight;
	canvas.width = window.innerWidth;
	drawPath();
}

window.addEventListener("tf_fixed_frame_changed", refreshPathFrame);
window.addEventListener("tf_changed", refreshPathFrame);
window.addEventListener("map_georeference_changed", refreshPathFrame);
window.addEventListener("view_changed", drawPath);
function applyOperatorLayerVisibility(event) {
	// Keep the topic live and render the most recent path when shown again.
	if (event.detail.id === "{uniqueID}" && event.detail.visible) drawPath();
}
if (operator) window.addEventListener("operator_layer_visibility", applyOperatorLayerVisibility);
window.addEventListener('resize', resizeScreen);
window.addEventListener('orientationchange', resizeScreen);
window.addEventListener("remove_widget", function removePath(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	subscription?.unsubscribe();
	clearPathExpiryTimer();
	window.removeEventListener("tf_fixed_frame_changed", refreshPathFrame);
	window.removeEventListener("tf_changed", refreshPathFrame);
	window.removeEventListener("map_georeference_changed", refreshPathFrame);
	window.removeEventListener("view_changed", drawPath);
	window.removeEventListener("operator_layer_visibility", applyOperatorLayerVisibility);
	window.removeEventListener("resize", resizeScreen);
	window.removeEventListener("orientationchange", resizeScreen);
	window.removeEventListener("remove_widget", removePath);
});

resizeScreen();

console.log("Path Widget Loaded {uniqueID}")
