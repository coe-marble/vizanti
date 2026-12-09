const { bindContextAction } = await import(`${base_url}/js/modules/input_gestures.js`);
let viewModule = await import(`${base_url}/js/modules/view.js`);
let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let endpointEditorModule = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
let guiMessagesModule = await import(`${base_url}/js/modules/gui_messages.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let StatusModule = await import(`${base_url}/js/modules/status.js`);
let vehicleSelectionModule = await import(`${base_url}/js/modules/vehicle_selection.js`);
let georeferenceModule = await import(`${base_url}/js/modules/mission_georeference.js`);

let view = viewModule.view;
let endpointService = endpointServiceModule.endpointService;
let createEndpointConfiguration = endpointEditorModule.createEndpointConfiguration;
let guiMessages = guiMessagesModule;
let tf = endpointService.getTf();
let settings = persistentModule.settings;
let Status = StatusModule.Status;

let endpointConfiguration = null;
let endpointConfigurationEditor;
const navigationActionType = "nav2_msgs/action/NavigateThroughPoses";
let navigationConfiguration = defaultNavigationConfiguration();
let navigationEditor;
let activeNavigation = null;
let navigationStatus = null;
const endpointMessageType = guiMessages.GUI_MESSAGE_TYPE.PATH;
let status = new Status(
	document.getElementById("{uniqueID}_icon"),
	document.getElementById("{uniqueID}_status")
);

let fixed_frame = tf.fixed_frame;
let missionReference = null;
let missionVisible = true;
let drawProjection;
let base_link_frame = find_base_frame();
let seq = 0;
let mode = "IDLE";
let shift_pressed = false;

let polygon = [];
let start_marker = null;
let end_marker = null;
let survey_points = [];
let transect_labels = [];

let last_vertex_count = 0;
let survey_error = null;

let survey_seq = 0;
let survey_pending = null;
let survey_busy = false;

const INITIAL_MAX_LINES = 30;
const INITIAL_MIN_LINES = 5;
const INITIAL_TARGET_LINES = 10;

const worker_thread = new Worker(`${base_url}/templates/survey/survey_worker.js`);

const icon_bar = document.getElementById("icon_bar");
const icon = document.getElementById("{uniqueID}_icon");
const dropdown = document.getElementById("{uniqueID}_dropdown");
const buttontext = document.getElementById("{uniqueID}_buttontext");

const spacingBox = document.getElementById("{uniqueID}_spacing");
const angleBox = document.getElementById("{uniqueID}_angle");
const turnaroundBox = document.getElementById("{uniqueID}_turnaround");
const crosshatchCheckbox = document.getElementById("{uniqueID}_crosshatch");
const directTransitCheckbox = document.getElementById("{uniqueID}_directtransit");
const navigationCheckbox = document.getElementById("{uniqueID}_use_navigate_through_poses");
const topicConfigurationContainer = document.getElementById("{uniqueID}_endpoint_configuration");
const navigationConfigurationContainer = document.getElementById("{uniqueID}_navigation_endpoint");

const zSetButton = document.getElementById("{uniqueID}_z_set");
const deleteButton = document.getElementById("{uniqueID}_delete");

zSetButton.addEventListener('click', async ()=>{
	let zval = await prompt("Set the height of all polygon vertices to this value:", "0");
	if (zval != null) {
		const newz = parseFloat(zval);
		for (let i = 0; i < polygon.length; i++) {
			polygon[i].z = newz;
		}
		if(start_marker) start_marker.z = newz;
		if(end_marker) end_marker.z = newz;
		update();
	}
});

deleteButton.addEventListener('click', async ()=>{
	if(await confirm("Are you sure you want to delete the survey polygon?")){
		polygon = [];
		start_marker = null;
		end_marker = null;
		missionReference = null;
		update();
	}
});

// Settings

function defaultNavigationConfiguration(previousConfiguration) {
	const previousEndpoint = previousConfiguration?.endpointConfiguration;
	const previousAddress = previousEndpoint?.endpointMode === "manual"
		? previousEndpoint.manualEndpointId
		: previousEndpoint?.endpoint?.action ?? previousEndpoint?.endpointId;
	// Keep the previous endpoint's namespace when migrating the action.
	const namespace = typeof previousAddress === "string"
		? previousAddress.slice(0, previousAddress.lastIndexOf("/") + 1)
		: "";
	return {
		...previousConfiguration,
		mode: previousConfiguration?.mode ?? "manual",
		manualAdapterConfiguration: previousConfiguration?.manualAdapterConfiguration
			?? { adapterId: "ros2", values: { namespace: "" } },
		endpointConfiguration: {
			endpointValues: { actionType: navigationActionType },
			endpointMode: "manual",
			manualEndpointId: `${namespace}navigate_through_poses`,
		},
	};
}

if(settings.hasOwnProperty("{uniqueID}")){
	const loaded_data = settings["{uniqueID}"];
	endpointConfiguration = loaded_data.endpoint_configuration || null;
	navigationConfiguration = loaded_data.navigate_through_poses_endpoint_configuration
		?? defaultNavigationConfiguration(loaded_data.follow_path_endpoint_configuration);
	navigationCheckbox.checked = loaded_data.use_navigate_through_poses ?? loaded_data.use_follow_path ?? false;
	polygon = loaded_data.polygon ?? [];
	missionReference = loaded_data.mission_georeference ?? null;
	missionVisible = loaded_data.mission_visible !== false;
	start_marker = loaded_data.start_marker ?? null;
	end_marker = loaded_data.end_marker ?? null;
	fixed_frame = loaded_data.fixed_frame ?? tf.fixed_frame;
	base_link_frame = loaded_data.base_link_frame ?? "base_link";

	spacingBox.value = loaded_data.spacing ?? 1.0;
	angleBox.value = loaded_data.angle ?? 0;
	turnaroundBox.value = loaded_data.turnaround ?? 1.0;
	crosshatchCheckbox.checked = loaded_data.crosshatch ?? false;
	directTransitCheckbox.checked = loaded_data.direct_transit ?? false;

	for (let i = 0; i < polygon.length; i++) {
		if (polygon[i].z == null || polygon[i].z == undefined){
			polygon[i].z = 0;
		}
	}

	last_vertex_count = polygon.length;
}else{
	saveSettings();
}

function saveSettings(){
	if (!icon.isConnected) return;
	settings["{uniqueID}"] = {
		endpoint_configuration: endpointConfiguration,
		navigate_through_poses_endpoint_configuration: navigationConfiguration,
		use_navigate_through_poses: navigationCheckbox.checked,
		fixed_frame: fixed_frame,
		mission_georeference: missionReference,
		mission_visible: missionVisible,
		base_link_frame: base_link_frame,
		polygon: polygon,
		start_marker: start_marker,
		end_marker: end_marker,
		spacing: spacingBox.value,
		angle: angleBox.value,
		turnaround: turnaroundBox.value,
		crosshatch: crosshatchCheckbox.checked,
		direct_transit: directTransitCheckbox.checked,
	}
	settings.save();
}

function getMissionProjection(capture = false) {
	if (capture) {
		const reference = georeferenceModule.captureMissionReference(tf, fixed_frame, missionReference);
		if (reference !== missionReference) {
			missionReference = reference;
			saveSettings();
		}
	}
	return georeferenceModule.missionProjection(missionReference, tf, fixed_frame);
}

function getPublishTopic() {
	const configuration = endpointConfigurationEditor
		? endpointConfigurationEditor.activeConfiguration : null;
	if (!configuration || !configuration.endpoint) {
		status.setError("No path endpoint configured.");
		return null;
	}
	return configuration;
}

// Survey geometry

function getCCWPolygon(poly){
	let area = 0;
	for (let i = 0; i < poly.length; i++) {
		const a = poly[i];
		const b = poly[(i+1) % poly.length];
		area += a.x * b.y - b.x * a.y;
	}

	if(area < 0)
		return poly.slice().reverse();
	return poly.slice();
}

function offsetPolygon(poly, dist){
	if(dist <= 0){
		return poly.map(p => ({
			x: p.x,
			y: p.y,
			z: p.z
		}));
	}

	// outward miter offset, assumes CCW winding so outward normal of edge (a->b) is (dy, -dx)
	const count = poly.length;
	const result = [];

	for(let i = 0; i < count; i++){
		const prev = poly[(i - 1 + count) % count];
		const cur = poly[i];
		const next = poly[(i + 1) % count];

		let dir0X = cur.x - prev.x;
		let dir0Y = cur.y - prev.y;
		let dir1X = next.x - cur.x;
		let dir1Y = next.y - cur.y;

		const len0 = Math.hypot(dir0X, dir0Y) || 1;
		const len1 = Math.hypot(dir1X, dir1Y) || 1;

		dir0X /= len0;
		dir0Y /= len0;
		dir1X /= len1;
		dir1Y /= len1;

		const norm0 = {
			x: dir0Y,
			y: -dir0X
		};

		const norm1 = {
			x: dir1Y,
			y: -dir1X
		};

		let miterX = norm0.x + norm1.x;
		let miterY = norm0.y + norm1.y;
		const miterLen = Math.hypot(miterX, miterY);

		if(miterLen < 1e-9){
			result.push({
				x: cur.x + norm0.x * dist,
				y: cur.y + norm0.y * dist,
				z: cur.z
			});
			continue;
		}

		miterX /= miterLen;
		miterY /= miterLen;

		const dot = norm0.x * norm1.x + norm0.y * norm1.y;
		let scale = dist / Math.sqrt((1 + dot) * 0.5);

		if(scale > dist * 3)
			scale = dist * 3;

		result.push({
			x: cur.x + miterX * scale,
			y: cur.y + miterY * scale,
			z: cur.z
		});
	}

	return result;
}

function roundSpacing(value){
	if(value >= 100)
		return Math.round(value);

	if(value >= 10)
		return Math.round(value * 10) / 10;

	return Math.round(value * 100) / 100;
}

function transectExtent(poly, angleRad){
	const nrm = {x: -Math.sin(angleRad), y: Math.cos(angleRad)};

	let min = Infinity, max = -Infinity;
	for (const p of poly) {
		const c = p.x * nrm.x + p.y * nrm.y;
		if(c < min) min = c;
		if(c > max) max = c;
	}

	const extent = max - min;
	return extent > 0 ? extent : 0;
}

function countTransects(poly, angleRad, spacing){
	const extent = transectExtent(poly, angleRad);
	if(extent == 0 || !(spacing > 0))
		return 0;

	const lines = Math.ceil((extent - spacing * 0.5) / spacing);
	return lines > 0 ? lines : 0;
}

function countAllTransects(poly, angleRad, spacing){
	if(!crosshatchCheckbox.checked)
		return countTransects(poly, angleRad, spacing);
	return countTransects(poly, angleRad, spacing) + countTransects(poly, angleRad + Math.PI/2, spacing);
}


function requestSurvey(){
	const revision = ++survey_seq;
	if(polygon.length < 3 || !start_marker || !end_marker){
		survey_points = [];
		transect_labels = [];
		survey_error = null;
		survey_pending = null;
		return;
	}

	survey_pending = {
		seq: revision,
		polygon: polygon,
		start_marker: start_marker,
		end_marker: end_marker,
		spacing: Math.max(parseFloat(spacingBox.value) || 1.0, 0.05),
		angle: (parseInt(angleBox.value) || 0) * Math.PI / 180.0,
		turnaround: Math.max(parseFloat(turnaroundBox.value) || 0, 0),
		crosshatch: crosshatchCheckbox.checked,
		direct_transit: directTransitCheckbox.checked
	};

	dispatchSurvey();
}

function dispatchSurvey(){

	if(survey_busy || !survey_pending)
		return;

	const job = survey_pending;
	survey_pending = null;
	survey_busy = true;

	worker_thread.postMessage(job);
}

worker_thread.onmessage = (e) => {

	survey_busy = false;

	if(e.data.seq == survey_seq){
		survey_points = e.data.survey_points;
		transect_labels = e.data.transect_labels;
		survey_error = e.data.error;
	}

	dispatchSurvey();
	drawSurvey();
};

function autosizeSpacing(){
	const poly = getCCWPolygon(polygon);
	const angle = (parseInt(angleBox.value) || 0) * Math.PI / 180.0;
	const spacing = Math.max(parseFloat(spacingBox.value) || 1.0, 0.05);

	const lines = countAllTransects(poly, angle, spacing);
	if(lines >= INITIAL_MIN_LINES && lines <= INITIAL_MAX_LINES)
		return;

	const extent = transectExtent(poly, angle);
	if(extent == 0)
		return;

	const newspacing = Math.max(0.05, roundSpacing(extent / INITIAL_TARGET_LINES));
	if(newspacing == spacing)
		return;

	spacingBox.value = newspacing;
	turnaroundBox.value = newspacing;
}

function update(){

	const was_polygon = last_vertex_count >= 3;
	last_vertex_count = polygon.length;

	if(polygon.length >= 3 && !was_polygon)
		autosizeSpacing();

	if(polygon.length >= 3 && (!start_marker || !end_marker)){
		const origin = { x: 0, y: 0, z: 0 };
		const robot = getMissionProjection(true).fromFrame(origin, base_link_frame) ?? origin;

		const marker_offset = Math.max(parseFloat(spacingBox.value) || 2, 0.05);

		if(!start_marker){
			start_marker = {
				x: robot.x - marker_offset,
				y: robot.y,
				z: robot.z
			};
		}
		if(!end_marker){
			end_marker = {
				x: robot.x + marker_offset,
				y: robot.y,
				z: robot.z
			};
		}
	}

	requestSurvey();
	drawSurvey();
	saveSettings();
}

// Message sending

function buildSurveyPath(pointlist) {
	const projection = getMissionProjection(pointlist.length > 0);
	const positions = pointlist.map(point => projection.toFrame(point));
	if (positions.some(point => !point || ![point.x, point.y, point.z].every(Number.isFinite))) {
		const savedFrame = missionReference?.frameId ?? fixed_frame;
		throw new Error(`Could not project the survey from "${savedFrame}" into "${fixed_frame}". Check the output frame and TF connection.`);
	}
	const now = Date.now();
	const stamp = { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 };
	const frameId = fixed_frame;
	const poses = positions.map(({ x, y, z }, index) => {
		const first = positions[Math.min(index, Math.max(positions.length - 2, 0))];
		const second = positions[Math.min(index + 1, positions.length - 1)];
		const yaw = Math.atan2(second.y - first.y, second.x - first.x);
		return { frameId, stamp, position: { x, y, z }, orientation: Quaternion.fromEuler(yaw, 0, 0, "ZXY") };
	});
	return guiMessages.createPath({ frameId, stamp, poses });
}

function setNavigationStatus(level, message) {
	navigationStatus = { level, message };
	status[level](message);
}

async function sendNavigateThroughPoses(path) {
	const configuration = navigationEditor.activeConfiguration;
	if (configuration?.endpoint?.actionType !== navigationActionType) {
		setNavigationStatus("setError", "Configure a NavigateThroughPoses endpoint first.");
		return;
	}

	const run = { action: null, cancelRequested: false };
	activeNavigation = run;
	setNavigationStatus("setWarn", "Sending NavigateThroughPoses goal…");
	const header = { frame_id: path.frameId, stamp: path.stamp };
	try {
		run.action = await endpointService.runAction(configuration, {
			poses: {
				header,
				goals: path.poses.map(({ position, orientation }) => ({ header, pose: { position, orientation } })),
			},
			behavior_tree: "",
		}, {
			requireConnected: true,
			onGoalAccepted() {
				if (activeNavigation !== run) return;
				if (run.cancelRequested) {
					// The first cancellation can arrive before ROS has registered the goal.
					run.cancelSent = false;
					if (run.action) void cancelNavigation(run);
					return;
				}
				setNavigationStatus("setOK", "NavigateThroughPoses mission accepted.");
			},
		});
		if (run.cancelRequested) void cancelNavigation(run);
		const outcome = await run.action.result;
		if (outcome.status === 4 && !outcome.result?.error_code) {
			setNavigationStatus("setOK", "NavigateThroughPoses mission completed.");
		} else if (outcome.status === 5) {
			setNavigationStatus("setOK", "NavigateThroughPoses mission cancelled.");
		} else {
			setNavigationStatus("setError", outcome.result?.error_msg || `NavigateThroughPoses ended with status ${outcome.status}.`);
		}
	} catch (error) {
		setNavigationStatus("setError", `NavigateThroughPoses failed: ${error.message}`);
	} finally {
		activeNavigation = null;
	}
}

async function cancelNavigation(run = activeNavigation) {
	if (!run) {
		setNavigationStatus("setOK", "No NavigateThroughPoses mission is active.");
		return;
	}
	if (run.cancelSent) return;
	run.cancelRequested = true;
	setNavigationStatus("setWarn", "Cancelling NavigateThroughPoses mission…");
	if (!run.action) return;
	run.cancelSent = true;
	try {
		await run.action.cancel();
	} catch (error) {
		if (activeNavigation === run) {
			run.cancelRequested = false;
			run.cancelSent = false;
			setNavigationStatus("setError", `Could not cancel NavigateThroughPoses: ${error.message}`);
		}
	}
}

function sendMessage(pointlist) {
	if (activeNavigation && pointlist.length > 0) {
		setNavigationStatus("setWarn", "Stop the active survey mission before sending another one.");
		return;
	}
	if (pointlist.length === 0 && (activeNavigation || navigationCheckbox.checked)) {
		void cancelNavigation();
		return;
	}

	try {
		const path = buildSurveyPath(pointlist);
		if (navigationCheckbox.checked) {
			void sendNavigateThroughPoses(path);
		} else {
			const configuration = getPublishTopic();
			if (!configuration) return;
			endpointService.publish(configuration, path);
			navigationStatus = null;
			status.setOK();
		}
		setMode("IDLE");
		closeModal("{uniqueID}_modal");
	} catch (error) {
		status.setError(error.message);
	}
}

// Rendering

const canvas = document.getElementById('{uniqueID}_canvas');
const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
const view_container = document.getElementById("view_container");

function pointToScreen(point){
	return view.fixedToScreen(drawProjection.toView(point) ?? point);
}

function screenToPoint(click){
	return getMissionProjection(true).fromView(view.screenToFixed(click));
}

const POLY_COLOR = "#ffae5d";
const POLY_EDGE_COLOR = "rgba(229, 123, 43, 0.95)";
const SURVEY_COLOR = "#ff9a42";
const SURVEY_ACTIVE_COLOR = "#ffcb96";
const SURVEY_DARK = "#5c2e0d";
const TRANSIT_COLOR = "rgba(200, 200, 200, 0.75)";
const START_COLOR = "#3ecf5e";
const END_COLOR = "#e0483e";

function polygonCentroid(pts){
	let area = 0, cx = 0, cy = 0;

	for (let i = 0; i < pts.length; i++) {
		const a = pts[i];
		const b = pts[(i+1) % pts.length];
		const cross = a.x * b.y - b.x * a.y;
		area += cross;
		cx += (a.x + b.x) * cross;
		cy += (a.y + b.y) * cross;
	}

	if(Math.abs(area) < 1e-9){
		let sx = 0, sy = 0;
		for (const p of pts) {
			sx += p.x;
			sy += p.y;
		}
		return {x: sx / pts.length, y: sy / pts.length};
	}

	return {x: cx / (3 * area), y: cy / (3 * area)};
}

function drawHourglass(pos){

	ctx.fillStyle = "rgba(41, 41, 41, 0.85)";
	ctx.beginPath();
	ctx.arc(pos.x, pos.y, 15, 0, 2 * Math.PI, false);
	ctx.fill();

	ctx.fillStyle = "#e8e8e8";
	ctx.fillRect(pos.x - 6, pos.y - 8, 12, 1.5);
	ctx.fillRect(pos.x - 6, pos.y + 6.5, 12, 1.5);

	ctx.beginPath();
	ctx.moveTo(pos.x - 5, pos.y - 6.5);
	ctx.lineTo(pos.x + 5, pos.y - 6.5);
	ctx.lineTo(pos.x, pos.y);
	ctx.closePath();
	ctx.fill();

	ctx.beginPath();
	ctx.moveTo(pos.x - 5, pos.y + 6.5);
	ctx.lineTo(pos.x + 5, pos.y + 6.5);
	ctx.lineTo(pos.x, pos.y);
	ctx.closePath();
	ctx.fill();
}

function drawSurvey(){
	if (!canvas.isConnected) return;
	const active = mode != "IDLE";
	const wid = canvas.width;
	const hei = canvas.height;

	ctx.clearRect(0, 0, wid, hei);

	drawProjection = getMissionProjection(polygon.length > 0);
	if (!missionVisible && !active) return;
	if(!drawProjection.canDisplay){
		status.setError("The survey frame is unavailable in this view.");
		return;
	}

	const OUTLINE_PX = mode != "Z" ? 13 : 18;
	const INNER_PX = mode != "Z" ? 10 : 15;

	const viewPoly = polygon.map(pointToScreen);

	// stacked translucent fills: one layer for the turnaround area, another on the polygon itself
	const turnaround = Math.max(parseFloat(turnaroundBox.value) || 0, 0);
	if(polygon.length >= 3){
		ctx.fillStyle = "rgba(255, 154, 66, 0.12)";

		if(turnaround > 0){
			const outer = offsetPolygon(getCCWPolygon(polygon), turnaround).map(pointToScreen);
			ctx.beginPath();
			outer.forEach((p, i) => i == 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
			ctx.closePath();
			ctx.fill();
		}

		ctx.beginPath();
		viewPoly.forEach((p, i) => i == 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
		ctx.closePath();
		ctx.fill();
	}

	// Dashed polygon boundary.
	if(viewPoly.length >= 2){
		ctx.strokeStyle = POLY_EDGE_COLOR;
		ctx.lineWidth = 3;
		ctx.setLineDash([10, 8]);
		ctx.beginPath();
		viewPoly.forEach((p, i) => i == 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
		if(viewPoly.length >= 3)
			ctx.closePath();
		ctx.stroke();
	}
	ctx.setLineDash([]);

	if(survey_points.length >= 2){
		const viewSurvey = survey_points.map(pointToScreen);

		const pathColor = active ? SURVEY_ACTIVE_COLOR : SURVEY_COLOR;
		ctx.lineWidth = 2.5;
		ctx.lineJoin = "round";
		for (let i = 0; i < viewSurvey.length - 1; i++) {
			ctx.strokeStyle = survey_points[i+1].transit ? TRANSIT_COLOR : pathColor;
			ctx.beginPath();
			ctx.moveTo(viewSurvey[i].x, viewSurvey[i].y);
			ctx.lineTo(viewSurvey[i+1].x, viewSurvey[i+1].y);
			ctx.stroke();
		}

		// direction ticks halfway along each segment
		for (let i = 0; i < viewSurvey.length - 1; i++) {
			ctx.fillStyle = survey_points[i+1].transit ? TRANSIT_COLOR : pathColor;
			const a = viewSurvey[i];
			const b = viewSurvey[i+1];
			const len = Math.hypot(b.x - a.x, b.y - a.y);
			if(len < 50)
				continue;

			const t = 0.7;
			const mx = a.x + (b.x - a.x) * t;
			const my = a.y + (b.y - a.y) * t;

			const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
			ctx.beginPath();
			ctx.moveTo(mx + ux * 6, my + uy * 6);
			ctx.lineTo(mx - ux * 4 - uy * 5, my - uy * 4 + ux * 5);
			ctx.lineTo(mx - ux * 4 + uy * 5, my - uy * 4 - ux * 5);
			ctx.closePath();
			ctx.fill();
		}

		// waypoint dots
		ctx.fillStyle = SURVEY_DARK;
		ctx.beginPath();
		for (const p of viewSurvey) {
			ctx.moveTo(p.x + 4.5, p.y);
			ctx.arc(p.x, p.y, 4.5, 0, 2 * Math.PI, false);
		}
		ctx.fill();
		ctx.fillStyle = pathColor;
		ctx.beginPath();
		for (const p of viewSurvey) {
			ctx.moveTo(p.x + 3, p.y);
			ctx.arc(p.x, p.y, 3, 0, 2 * Math.PI, false);
		}
		ctx.fill();
	}

	function drawNode(pos, fill, label, sizeScale = 1.0){
		if(mode == "Z"){
			const w = INNER_PX * 3.5, h = INNER_PX * 1.3;
			const bw = (OUTLINE_PX - INNER_PX) * 2;
			ctx.fillStyle = "#292929";
			ctx.fillRect(pos.x - (w+bw)/2, pos.y - (h+bw)/2, w+bw, h+bw);
			ctx.fillStyle = fill;
			ctx.fillRect(pos.x - w/2, pos.y - h/2, w, h);
		}else{
			ctx.fillStyle = "#292929";
			ctx.beginPath();
			ctx.arc(pos.x, pos.y, OUTLINE_PX * sizeScale, 0, 2 * Math.PI, false);
			ctx.fill();
			ctx.fillStyle = fill;
			ctx.beginPath();
			ctx.arc(pos.x, pos.y, INNER_PX * sizeScale, 0, 2 * Math.PI, false);
			ctx.fill();
		}

		ctx.font = "bold 12px Monospace";
		ctx.textAlign = "center";
		ctx.fillStyle = "#21252b";
		ctx.fillText(label, pos.x, pos.y + 5);
	}

	function formatZ(num){
		if (Math.abs(num) >= 100) return Math.floor(num).toString();
		return num.toFixed(1);
	}

	// transect execution order labels
	if(mode != "Z"){
		ctx.font = "bold 11px Monospace";
		ctx.textAlign = "center";
		transect_labels.forEach((label, index) => {
			const pos = pointToScreen(label);
			ctx.fillStyle = SURVEY_DARK;
			ctx.beginPath();
			ctx.arc(pos.x, pos.y, 9, 0, 2 * Math.PI, false);
			ctx.fill();
			ctx.fillStyle = active ? SURVEY_ACTIVE_COLOR : SURVEY_COLOR;
			ctx.fillText(index + 1, pos.x, pos.y + 4);
		});
	}

	const nodeColor = active ? SURVEY_ACTIVE_COLOR : POLY_COLOR;
	viewPoly.forEach((pos, index) => {
		drawNode(pos, nodeColor, mode == "Z" ? formatZ(polygon[index].z)+"m" : "", 0.6);
	});

	if(polygon.length >= 3 && start_marker && end_marker){
		const sm = pointToScreen(start_marker);
		const em = pointToScreen(end_marker);
		drawNode(sm, active ? "#c8ffd4" : START_COLOR, mode == "Z" ? formatZ(start_marker.z)+"m" : "", 0.7);
		drawNode(em, active ? "#ffd2ce" : END_COLOR, mode == "Z" ? formatZ(end_marker.z)+"m" : "", 0.7);
	}

	if((survey_busy || survey_pending) && polygon.length >= 3){
		drawHourglass(polygonCentroid(viewPoly));
		status.setWarn("Generating path...");
	}else if(survey_error){
		status.setError(survey_error);
	}else if(navigationStatus){
		status[navigationStatus.level](navigationStatus.message);
	}else{
		status.setOK();
	}
}

// Input handling

let start_stamp = undefined;
let start_point = undefined;
let delta = undefined;
let drag_target = null;
let drag_point_z = 0;

function getEditablePoints(){
	const list = polygon.map((p, i) => ({point: p, type: "poly", index: i}));
	if(polygon.length >= 3 && start_marker && end_marker){
		list.push({point: start_marker, type: "start", index: -1});
		list.push({point: end_marker, type: "end", index: -1});
	}
	return list;
}

function findTarget(screenpos){
	let found = null;
	const radius = mode == "Z" ? 20 : 15;
	for (const entry of getEditablePoints()) {
		const sp = pointToScreen(entry.point);
		if(Math.hypot(sp.x - screenpos.x, sp.y - screenpos.y) < radius)
			found = entry;
	}
	return found;
}

const Z_SCALE_MULT = 170;

function linearToStepScale(y){
	y /= Z_SCALE_MULT;
	const absY = Math.abs(y);
	let result;
	if (absY <= 1) {
		result = absY;
	} else if (absY <= 2) {
		result = 1 + (absY - 1) * 9;
	} else if (absY <= 3) {
		result = 10 + (absY - 2) * 90;
	} else if (absY <= 4) {
		result = 100 + (absY - 3) * 900;
	} else if (absY <= 5) {
		result = 1000 + (absY - 4) * 9000;
	}else{
		result = 10000;
	}
	return result * Math.sign(y);
}

function startDrag(event){
	const { clientX, clientY } = event.touches ? event.touches[0] : event;
	start_point = {x: clientX, y: clientY};

	drag_target = findTarget(start_point);
	if(drag_target){
		view.setInputMovementEnabled(false);
		drag_point_z = drag_target.point.z;
	}

	start_stamp = new Date();
}

function drag(event){
	let { clientX, clientY } = event.touches ? event.touches[0] : event;

	if(shift_pressed){
		clientX = Math.round(clientX/20) * 20;
		clientY = Math.round(clientY/20) * 20;
	}

	if(mode == "XY" && drag_target){
		const newpos = screenToPoint({x: clientX, y: clientY});
		if (!newpos) return;
		drag_target.point.x = newpos.x;
		drag_target.point.y = newpos.y;
		requestSurvey();
		drawSurvey();
	}

	if (start_point === undefined)
		return;

	delta = {
		x: start_point.x - clientX,
		y: start_point.y - clientY,
	};

	if(mode == "Z" && drag_target){
		let z = drag_point_z + linearToStepScale(delta.y * 1.25);

		if(z > 9999.99)
			z = 9999;
		else if(z < -9999.99)
			z = -9999;

		if (Math.abs(z) >= 100)
			z = parseInt(z);
		else
			z = parseInt(z*10)/10;

		drag_target.point.z = z;
		requestSurvey();
		drawSurvey();
	}
}

function endDrag(event){

	if(drag_target){
		view.setInputMovementEnabled(true);
		drag_target = null;
		saveSettings();
	}

	let moveDist = 0;
	if(delta !== undefined){
		moveDist = Math.hypot(delta.x, delta.y);
	}

	if(moveDist < 10 && new Date() - start_stamp < 300 && mode == "XY"){

		start_stamp = new Date("2010-3-2"); //debounce

		const touch = event.changedTouches?.[0] ?? event.touches?.[0] ?? event;
		let { clientX, clientY } = touch;

		if(shift_pressed){
			clientX = Math.round(clientX/20) * 20;
			clientY = Math.round(clientY/20) * 20;
		}

		const newpoint = {x: clientX, y: clientY};
		const target = findTarget(newpoint);

		if(target){
			// start/end markers can be dragged but not deleted
			if(target.type == "poly") {
				polygon.splice(target.index, 1);
				if (polygon.length === 0) {
					start_marker = null;
					end_marker = null;
					missionReference = null;
				}
			}
		}else{
			const p = screenToPoint(newpoint);
			if (!p) return;

			if(polygon.length >= 3){
				// insert at the edge where the detour is smallest, so far away clicks
				// extend the nearest side instead of appending and self-intersecting
				let before = 1, bestCost = Infinity;
				for (let i = 0; i < polygon.length; i++) {
					const a = polygon[i];
					const b = polygon[(i+1) % polygon.length];
					const cost = Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(b.x - p.x, b.y - p.y) - Math.hypot(b.x - a.x, b.y - a.y);
					if(cost < bestCost){
						bestCost = cost;
						before = i + 1;
					}
				}

				const p0 = polygon[before-1];
				const p1 = polygon[before % polygon.length];
				const distP0P1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
				const distP0P = Math.hypot(p.x - p0.x, p.y - p0.y);
				p.z = distP0P1 > 0 ? p0.z + Math.min(distP0P / distP0P1, 1) * (p1.z - p0.z) : p0.z;
				polygon.splice(before, 0, p);
			}else{
				if (polygon.length > 0)
					p.z = polygon[polygon.length-1].z;
				polygon.push(p);
			}
		}
		update();
	}else{
		drawSurvey();
	}

	start_point = undefined;
	delta = undefined;
}

function resizeScreen(){
	canvas.height = window.innerHeight;
	canvas.width = window.innerWidth;
	drawSurvey();
}

window.addEventListener('resize', resizeScreen);
window.addEventListener('orientationchange', resizeScreen);
window.addEventListener("view_changed", drawSurvey);

window.addEventListener("tf_fixed_frame_changed", drawSurvey);
window.addEventListener("map_georeference_changed", drawSurvey);
window.addEventListener("remove_widget", function removeSurvey(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	if (activeNavigation) void cancelNavigation();
	if (mode !== "IDLE") setMode("IDLE");
	document.removeEventListener("click", dismissDropdownOnOutsideClick, true);
	worker_thread.terminate();
	window.removeEventListener("map_georeference_changed", drawSurvey);
	window.removeEventListener("remove_widget", removeSurvey);
});
window.addEventListener("tf_changed", ()=>{
	if(missionReference || fixed_frame != tf.fixed_frame){
		drawSurvey();
	}
});

view_container.addEventListener("mouseleave", (event) => {
	delta = undefined;
	endDrag(event);
});

function addListeners(){
	view_container.addEventListener('mousedown', startDrag);
	view_container.addEventListener('mousemove', drag);
	view_container.addEventListener('mouseup', endDrag);

	view_container.addEventListener('touchstart', startDrag);
	view_container.addEventListener('touchmove', drag);
	view_container.addEventListener('touchend', endDrag);
}

function removeListeners(){
	view_container.removeEventListener('mousedown', startDrag);
	view_container.removeEventListener('mousemove', drag);
	view_container.removeEventListener('mouseup', endDrag);

	view_container.removeEventListener('touchstart', startDrag);
	view_container.removeEventListener('touchmove', drag);
	view_container.removeEventListener('touchend', endDrag);
}

function setMode(newmode){
	mode = newmode;

	switch(mode){
		case "IDLE":
			removeListeners()
			icon.style.backgroundColor = "rgba(124, 124, 124, 0.3)";
			view_container.style.cursor = "";
			buttontext.innerText = "";
			canvas.style.zIndex = "2";
			break;

		case "XY":
			addListeners();
			icon.style.backgroundColor = "rgba(255, 255, 255, 1.0)";
			view_container.style.cursor = "pointer";
			buttontext.innerText = "X,Y ";
			canvas.style.zIndex = "999";
			break;

		case "Z":
			addListeners();
			icon.style.backgroundColor = "rgba(255, 255, 255, 1.0)";
			view_container.style.cursor = "pointer";
			buttontext.innerText = "Z ";
			canvas.style.zIndex = "999";
			break;
	}

	drawSurvey();
}

// Shift clamp to axis
function handleKeyDown(event) {
	if (event.key === "Shift") {
		shift_pressed = true;
	}
}

function handleKeyUp(event) {
	if (event.key === "Shift") {
		shift_pressed = false;
	}
}

window.addEventListener("keydown", handleKeyDown);
window.addEventListener("keyup", handleKeyUp);

// Frames
const fixedFrameBox = document.getElementById("{uniqueID}_fixed_frame");
const baseLinkFrameBox = document.getElementById("{uniqueID}_base_link_frame");

fixedFrameBox.addEventListener("change", (event) => {
	getMissionProjection(polygon.length > 0);
	fixed_frame = fixedFrameBox.value;
	update();
});

baseLinkFrameBox.addEventListener("change", (event) => {
	base_link_frame = baseLinkFrameBox.value;
	saveSettings();
});

for (const el of [spacingBox, angleBox, turnaroundBox]) {
	el.addEventListener("input", update);
}
crosshatchCheckbox.addEventListener("change", update);
directTransitCheckbox.addEventListener("change", update);

function find_base_frame(){
	for (const key of tf.frame_list.values()) {
		if (key.includes("base_link")) {
			return key
		}
	}
	for (const key of tf.frame_list.values()) {
		if (key.includes("base_footprint")) {
			return key
		}
	}
	for (const key of tf.frame_list.values()) {
		if (key.includes("base")) {
			return key
		}
	}
	return "base_link";
}

function refreshFrames(){
	let framelist = "";
	for (const key of tf.frame_list.values()) {
		framelist += "<option value='"+key+"'>"+key+"</option>"
	}
	fixedFrameBox.innerHTML = framelist;

	if(tf.frame_list.has(fixed_frame)){
		fixedFrameBox.value = fixed_frame;
	}else{
		framelist += "<option value='"+fixed_frame+"'>"+fixed_frame+"</option>"
		fixedFrameBox.innerHTML = framelist;
		fixedFrameBox.value = fixed_frame;
	}

	baseLinkFrameBox.innerHTML = framelist;

	if(tf.frame_list.has(base_link_frame)){
		baseLinkFrameBox.value = base_link_frame;
	}else{
		framelist += "<option value='"+base_link_frame+"'>"+base_link_frame+"</option>"
		baseLinkFrameBox.innerHTML = framelist;
		baseLinkFrameBox.value = base_link_frame;
	}
}

endpointConfigurationEditor = createEndpointConfiguration({
	container: topicConfigurationContainer,
	endpointService,
	guiMessageType: endpointMessageType,
	endpointType: "topic",
	configuration: endpointConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		endpointConfiguration = configuration;
		saveSettings();
	},
});
navigationEditor = createEndpointConfiguration({
	container: navigationConfigurationContainer,
	endpointService,
	endpointType: "action",
	configuration: navigationConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		navigationConfiguration = configuration;
		saveSettings();
	},
});

function updateOutputConfiguration() {
	topicConfigurationContainer.hidden = navigationCheckbox.checked;
	navigationConfigurationContainer.hidden = !navigationCheckbox.checked;
}

navigationCheckbox.addEventListener("change", () => {
	updateOutputConfiguration();
	saveSettings();
});
endpointConfigurationEditor.refresh();
navigationEditor.refresh();
updateOutputConfiguration();
refreshFrames();

//dropdown stuff

function dropdown_visibility(open){
	if(open){
		drop_visibility.querySelector("span").textContent = missionVisible ? "Hide on map" : "Show on map";
		drop_visibility.querySelector("path[visibility]").setAttribute("visibility", missionVisible ? "hidden" : "visible");
		dropdown.style.display = "block";
	}else{
		dropdown.style.display = "none";
	}
}

function setMissionVisible(visible) {
	missionVisible = visible;
	icon.classList.toggle("mission-hidden", !missionVisible);
	saveSettings();
	drawSurvey();
}

bindContextAction(icon, () => icon.click());
icon.addEventListener("click", (event) => {
	event.stopPropagation();
	if (event.detail > 1) return;

	if(mode != "IDLE"){
		setMode("IDLE");
	}else{
		const rect = icon.getBoundingClientRect();
		const dropdownWidth = 90;
		let top = rect.bottom + 5;
		let left = rect.left;

		if (left + dropdownWidth > window.innerWidth) {
			left = window.innerWidth - dropdownWidth - 5;
		}

		if (left < 5) {
			left = 5;
		}

		dropdown.style.top = `${top}px`;
		dropdown.style.left = `${left}px`;

		dropdown_visibility(dropdown.style.display == "none")
	}
});

icon.addEventListener("dblclick", (event) => {
	event.stopPropagation();
	dropdown_visibility(false);
	setMissionVisible(true);
	const missionPoints = [...polygon, ...survey_points, start_marker, end_marker].filter(Boolean);
	if (missionPoints.length === 0) return;
	const projection = getMissionProjection();
	if (!view.centerOnPoints(missionPoints.map(point => projection.toView(point)))) {
		status.setWarn("The survey frame is unavailable in this view.");
	}
});

function dismissDropdownOnOutsideClick(event) {
	if (!dropdown.contains(event.target) && !icon.contains(event.target)) {
		dropdown_visibility(false);
	}
}

// Capture the click before another widget icon can stop propagation.
document.addEventListener("click", dismissDropdownOnOutsideClick, true);

const drop_start = document.getElementById("{uniqueID}_sendAction");
const drop_stop = document.getElementById("{uniqueID}_stopAction");
const drop_xy = document.getElementById("{uniqueID}_editXY");
const drop_z = document.getElementById("{uniqueID}_editZ");
const drop_visibility = document.getElementById("{uniqueID}_toggle_visibility");
const drop_config = document.getElementById("{uniqueID}_config");

drop_visibility.addEventListener("click", () => {
	setMissionVisible(!missionVisible);
	dropdown_visibility(false);
});

drop_start.addEventListener("click", (event) => {
	if(survey_busy || survey_pending){
		status.setWarn("Path is still generating, try again in a moment.");
	}else if(survey_points.length == 0){
		status.setWarn("No survey path to send, define a polygon with at least 3 vertices.");
	}else{
		sendMessage(survey_points);
	}
	dropdown_visibility(false);
});

drop_stop.addEventListener("click", (event) => {
	sendMessage([]);
	dropdown_visibility(false);
});

drop_xy.addEventListener("click", (event) => {
	setMode("XY");
	dropdown_visibility(false);
});

drop_z.addEventListener("click", (event) => {
	setMode("Z");
	dropdown_visibility(false);
});

drop_config.addEventListener("click", (event) => {
	refreshFrames();
	openModal("{uniqueID}_modal");
	dropdown_visibility(false);
});

icon.classList.toggle("mission-hidden", !missionVisible);
requestSurvey();
resizeScreen();

console.log("Survey Widget Loaded {uniqueID}")
