const { bindContextAction } = await import(`${base_url}/js/modules/input_gestures.js`);
const { bindMissionMenu, bindMissionPointEditor } = await import(`${base_url}/js/modules/mission_menu.js`);
const { publishMissionPath, startMissionAction, requestMissionCancellation } =
	await import(`${base_url}/js/modules/mission_execution.js`);
const { operatorMissionEndpoint, operatorMissionEditor, bindMissionName } =
	await import(`${base_url}/js/modules/operator_mission.js`);
const operator = window.vizantiOperator;
let editNewOperatorMission = false;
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

let topicEndpointConfiguration = null;
let actionEndpointConfiguration = null;
let topicEndpointConfigurationEditor;
let actionEndpointConfigurationEditor;
let useNavigateThroughPoses = false;
let activeNavigateThroughPosesAction = null;
let operatorVehicleId;
const endpointMessageType = guiMessages.GUI_MESSAGE_TYPE.PATH;
let status = new Status(
	document.getElementById("{uniqueID}_icon"),
	document.getElementById("{uniqueID}_status")
);

let fixed_frame = tf.fixed_frame;
let missionReference = null;
let missionVisible = true;
let missionMarkers = [];
let unbindMissionMenu;
let unregisterSharedMission;
const lifecycle = new AbortController();
const eventOptions = { signal: lifecycle.signal };
let drawProjection;
let legacyManualTfFrame;
let mode = "IDLE";
let points = [];
let shift_pressed = false;

const icon_bar = document.getElementById("icon_bar");
const icon = document.getElementById("{uniqueID}_icon");
const dropdown = document.getElementById("{uniqueID}_dropdown");

const buttontext = document.getElementById("{uniqueID}_buttontext");
const missionName = bindMissionName({
	id: "{uniqueID}", type: "waypoints",
	input: document.getElementById("{uniqueID}_mission_name"),
	label: icon.querySelector(".mission-icon-label"),
	savedName: settings["{uniqueID}"]?.mission_name,
	save: saveSettings,
});
const margin = document.getElementById("{uniqueID}_margin");
const startCheckbox = document.getElementById('{uniqueID}_startclosest');
const navigateThroughPosesCheckbox = document.getElementById(
	"{uniqueID}_navigate_through_poses"
);
const topicEndpointConfigurationContainer = document.getElementById(
	"{uniqueID}_topic_endpoint_configuration"
);
const actionEndpointConfigurationContainer = document.getElementById(
	"{uniqueID}_action_endpoint_configuration"
);

const flipButton = document.getElementById("{uniqueID}_flip");
const zSetButton = document.getElementById("{uniqueID}_z_set");
const deleteButton = document.getElementById("{uniqueID}_delete");

flipButton.addEventListener('click', ()=>{
	points.reverse();
	drawWaypoints();
	saveSettings();
});

zSetButton.addEventListener('click', async ()=>{
	let zval = await prompt("Set the height of all points to this value:", "0");
	if (zval != null) {
		const newz = parseFloat(zval);
		for (let i = 0; i < points.length; i++) {
			points[i].z = newz;
		}
	}
});

deleteButton.addEventListener('click', async ()=>{
	if(await confirm(operator ? operator.t("clearWaypointsConfirm") : "Are you sure you want to delete all waypoints?")){
		points = [];
		missionReference = null;
		drawWaypoints();
		saveSettings();
	}
});

startCheckbox.addEventListener('change', ()=>{
	drawWaypoints();
	saveSettings();
});

const importCSVButton = document.getElementById("{uniqueID}_importcsv");
const importCSVInput = document.getElementById("{uniqueID}_importcsv_input");

importCSVButton.addEventListener('click', ()=>{
	importCSVInput.click();
});

importCSVInput.addEventListener('change', async (event)=>{

	const file = event.target.files[0];
	if(!file){
		return;
	}

	try{
		const text = await file.text();
		const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);

		if(lines.length < 2){
			status.setError("CSV file is empty.");
			return;
		}

		const headers = lines[0].split(",").map(h => h.trim().toLowerCase());
		const xIndex = headers.findIndex(h => h === "x");
		const yIndex = headers.findIndex(h => h === "y");
		const zIndex = headers.findIndex(h => h === "z");

		if(xIndex < 0 || yIndex < 0){
			status.setError("CSV must contain X and Y columns.");
			return;
		}

		const imported_points = [];

		for(let i = 1; i < lines.length; i++){

			const cols = lines[i].split(",").map(c => c.trim());
			const x = parseFloat(cols[xIndex]);
			const y = parseFloat(cols[yIndex]);

			let z = 0;
			if(zIndex >= 0){
				z = parseFloat(cols[zIndex]);
				if(Number.isNaN(z)){
					z = 0;
				}
			}

			if(Number.isNaN(x) || Number.isNaN(y)){
				continue;
			}

			imported_points.push({
				x: x,
				y: y,
				z: z
			});
		}

		if(imported_points.length === 0){
			status.setError("No valid points found in CSV.");
			return;
		}

		const projection = getMissionProjection(true);
		const missionPoints = imported_points.map(point => projection.fromFrame(point, fixed_frame));
		if (missionPoints.some(point => !point)) {
			status.setError("Could not transform the CSV from the selected output frame.");
			return;
		}
		points = missionPoints;

		drawWaypoints();
		saveSettings();
		status.setOK(`Imported ${points.length} waypoints.`);

	}catch(error){
		console.error(error);
		status.setError("Failed to import CSV.");
	}

	importCSVInput.value = "";
});

// Settings

function legacyEndpointConfiguration(topic) {
	const endpointId = typeof topic === "string" ? topic.trim() : "";

	return {
		mode: "manual",
		robotModelId: "",
		manualAdapterConfiguration: {
			adapterId: "ros2",
			values: {
				namespace: "",
				tfFrame: "base_link",
			},
		},
		endpointConfiguration: {
			endpointValues: {},
			outputMessageId: "",
			endpointId,
			manualEndpointId: endpointId,
			endpoint: null,
			endpointMode: "manual",
		},
	};
}

function defaultNavigateThroughPosesActionConfiguration() {
	return {
		mode: "manual",
		robotModelId: "",
		manualAdapterConfiguration: {
			adapterId: "ros2",
			values: {
				namespace: "",
				tfFrame: "base_link",
			},
		},
		endpointConfiguration: {
			endpointValues: {
				actionType: "nav2_msgs/action/NavigateThroughPoses",
			},
			endpointId: "navigate_through_poses",
			manualEndpointId: "navigate_through_poses",
			endpoint: null,
			endpointMode: "manual",
		},
	};
}

if(settings.hasOwnProperty("{uniqueID}")){
	const loaded_data  = settings["{uniqueID}"];
	editNewOperatorMission = Boolean(operator && loaded_data.operator_new);
	topicEndpointConfiguration = loaded_data.topic_endpoint_configuration
		?? loaded_data.endpoint_configuration
		?? legacyEndpointConfiguration(loaded_data.topic);
	actionEndpointConfiguration = loaded_data.navigate_through_poses_endpoint_configuration
		?? defaultNavigateThroughPosesActionConfiguration();
	useNavigateThroughPoses = Boolean(operator) || (loaded_data.use_navigate_through_poses ?? false);
	legacyManualTfFrame = loaded_data.base_link_frame;
	loadMissionFields(loaded_data);
}else{
	topicEndpointConfiguration = legacyEndpointConfiguration("");
	actionEndpointConfiguration = defaultNavigateThroughPosesActionConfiguration();
	saveSettings();
}

function loadMissionFields(loaded_data) {
	operatorVehicleId = loaded_data.operator_vehicle_id;
	points = loaded_data.points ?? [];
	missionReference = loaded_data.mission_georeference ?? null;
	missionVisible = loaded_data.mission_visible !== false;
	fixed_frame = loaded_data.fixed_frame ?? tf.fixed_frame;
	if (operator?.vehicles.has(operatorVehicleId)) {
		if (points.length && !missionReference) missionReference = { frameId: fixed_frame };
		fixed_frame = operator.vehicles.get(operatorVehicleId).missions.waypoints.frame;
	}
	margin.value = loaded_data.margin ?? 0.8;
	startCheckbox.checked = loaded_data.start_closest;

	for (let i = 0; i < points.length; i++) {
		if (points[i].z == null || points[i].z == undefined)
			points[i].z = 0;
	}
}

function saveSettings(){
	if (!icon.isConnected) return;
	settings["{uniqueID}"] = {
		// Keep the legacy key so saved widgets remain compatible with older
		// Vizanti clients that only publish Path topics.
		endpoint_configuration: topicEndpointConfiguration,
		topic_endpoint_configuration: topicEndpointConfiguration,
		navigate_through_poses_endpoint_configuration: actionEndpointConfiguration,
		use_navigate_through_poses: useNavigateThroughPoses,
		...(operator && { operator_vehicle_id: operatorVehicleId }),
		fixed_frame: fixed_frame,
		mission_georeference: missionReference,
		mission_visible: missionVisible,
		mission_name: missionName.customName,
		points: points,
		start_closest: startCheckbox.checked,
		margin: margin.value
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
	const configuration = topicEndpointConfigurationEditor
		? topicEndpointConfigurationEditor.activeConfiguration : null;
	if (!configuration || !configuration.endpoint) {
		status.setError("No path endpoint configured.");
		return null;
	}
	return configuration;
}

function getNavigateThroughPosesAction() {
	if (operator) return operatorMissionEndpoint("waypoints", operatorVehicleId);
	const configuration = actionEndpointConfigurationEditor
		? actionEndpointConfigurationEditor.activeConfiguration : null;
	if (!configuration || !configuration.endpoint) {
		status.setError("No NavigateThroughPoses action configured.");
		return null;
	}
	return configuration;
}

function updateEndpointConfigurationVisibility() {
	topicEndpointConfigurationContainer.hidden = useNavigateThroughPoses;
	actionEndpointConfigurationContainer.hidden = !useNavigateThroughPoses;
}

// Message sending

function getStamp(){
	const currentTime = new Date();
	const currentTimeSecs = Math.floor(currentTime.getTime() / 1000);
	const currentTimeNsecs = (currentTime.getTime() % 1000) * 1e6;

	return {
		sec: currentTimeSecs,
		nanosec: currentTimeNsecs
	}
}

function getPoseStamped(index, timeStamp, x, y, z, quat){
	return {
		frameId: fixed_frame,
		stamp: timeStamp,
		position: { x, y, z },
		orientation: quat,
	};
}

function getPose(x, y, z, quat){
	return { frameId: fixed_frame, stamp: getStamp(), position: { x, y, z }, orientation: quat };
}

async function sendMessage(pointlist){
	if (pointlist.length === 0 && (activeNavigateThroughPosesAction || useNavigateThroughPoses)) {
		await cancelNavigateThroughPoses();
		return;
	}

	const projection = getMissionProjection(pointlist.length > 0);
	pointlist = pointlist.map(point => projection.toFrame(point));
	if (pointlist.some(point => !point || ![point.x, point.y, point.z].every(Number.isFinite))) {
		status.setError(operator ? { key: "cannotProject" } : "Could not project the waypoints into the selected output frame.");
		return;
	}

	if (useNavigateThroughPoses) {
		await sendNavigateThroughPoses(pointlist);
		return;
	}

	const configuration = getPublishTopic();
	if (!configuration) {
		return;
	}

	let timeStamp = getStamp();
	let poseList = [];
	const stamped = true;

	if(pointlist.length > 0)
	{
		if(pointlist.length  == 1){
			if(stamped){
				poseList.push(getPoseStamped(0, timeStamp, pointlist[0].x, pointlist[0].y, pointlist[0].z, new Quaternion()));
			}else{
				poseList.push(getPose(pointlist[0].x, pointlist[0].y, pointlist[0].z, new Quaternion()));
			}
		}else{
			pointlist.forEach((point, index) => {
				let p0;
				let p1;

				if(index < pointlist.length-1){
					p0 = point;
					p1 = pointlist[index+1];
				}else{
					p0 = pointlist[index-1];
					p1 = point;
				}

				const rotation = Quaternion.fromEuler(Math.atan2(p1.y - p0.y, p1.x - p0.x), 0, 0, 'ZXY');

				if(stamped){
					poseList.push(getPoseStamped(index, timeStamp, point.x, point.y, point.z, rotation));
				}else{
					poseList.push(getPose(point.x, point.y, point.z, rotation));
				}
			});
		}
	}

	try {
		publishMissionPath(topicEndpointConfigurationEditor, configuration, guiMessages.createPath({
			frameId: fixed_frame,
			stamp: timeStamp,
			poses: poseList,
		}), "Waypoint");
	} catch (error) {
		status.setError(`Could not publish the waypoint path: ${error.message}`);
		return;
	}
	status.setOK();

	setMode("IDLE");
	closeModal("{uniqueID}_modal");
}

function navigateThroughPosesGoal(pointlist) {
	const timeStamp = getStamp();
	const poses = pointlist.map((point, index) => {
		let yaw = 0.0;
		if (pointlist.length > 1) {
			const nextPoint = pointlist[Math.min(index + 1, pointlist.length - 1)];
			const previousPoint = pointlist[Math.max(index - 1, 0)];
			yaw = Math.atan2(
				nextPoint.y - previousPoint.y,
				nextPoint.x - previousPoint.x,
			);
		}
		const orientation = Quaternion.fromEuler(yaw, 0, 0, 'ZXY');
		return {
			header: {
				frame_id: fixed_frame,
				stamp: timeStamp,
			},
			pose: {
				position: { x: point.x, y: point.y, z: point.z },
				orientation,
			},
		};
	});
	return {
		poses: {
			header: { frame_id: fixed_frame, stamp: timeStamp },
			goals: poses,
		},
		behavior_tree: "",
	};
}

async function sendNavigateThroughPoses(pointlist) {
	const configuration = getNavigateThroughPosesAction();
	if (!configuration) {
		if (operator) status.setError({ key: "missingVehicle" });
		return;
	}
	const previousRun = activeNavigateThroughPosesAction;
	if (previousRun && !await requestMissionCancellation(previousRun)) return;
	if (activeNavigateThroughPosesAction && activeNavigateThroughPosesAction !== previousRun) return;

	const run = startMissionAction(operator ? operatorMissionEditor(operatorVehicleId) : actionEndpointConfigurationEditor, configuration,
		navigateThroughPosesGoal(pointlist), "Waypoint", (level, message, mission) => {
			if (activeNavigateThroughPosesAction === mission) status[level](message);
		}, operator ? missionName.customName : missionName.displayName, "{uniqueID}");
	activeNavigateThroughPosesAction = run;
	void run.finished.then(() => {
		if (activeNavigateThroughPosesAction === run) activeNavigateThroughPosesAction = null;
	});
	setMode("IDLE");
	closeModal("{uniqueID}_modal");
}

async function cancelNavigateThroughPoses() {
	if (activeNavigateThroughPosesAction === null) {
		status.setOK(operator ? { key: "noActiveMission" } : "No NavigateThroughPoses mission is active.");
		return;
	}

	await requestMissionCancellation(activeNavigateThroughPosesAction);
}

const canvas = document.getElementById('{uniqueID}_canvas');
const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });

const view_container = document.getElementById("view_container");

function getStartIndex(projection = getMissionProjection()){
	const editor = useNavigateThroughPoses ? actionEndpointConfigurationEditor : topicEndpointConfigurationEditor;
	const robotFrame = operator ? operator.vehicles.get(operatorVehicleId)?.frame : editor?.robotFrame;
	if (!robotFrame) return 0;
	const robot = projection.fromFrame({ x: 0, y: 0, z: 0 }, robotFrame);
	if (!robot) return 0;

    let minDistance = Number.POSITIVE_INFINITY;
    let minIndex = 0;

    for (let i = 0; i < points.length; i++) {
        let distance = 0;

		distance += Math.pow((robot.x - points[i].x), 2);
		distance += Math.pow((robot.y - points[i].y), 2);
		distance += Math.pow((robot.z - points[i].z), 2);

        if (distance < minDistance) {
            minDistance = distance;
            minIndex = i;
        }
    }
    return minIndex;
}

function pointToScreen(point){
	return view.fixedToScreen(drawProjection.toView(point) ?? point);
}

function screenToPoint(click){
	const manualFrame = georeferenceModule.localMapFrameId();
	if (!operator && points.length === 0 && !missionReference && manualFrame && fixed_frame !== manualFrame) {
		// A new mission on the manual map can use its ENU frame before ROS sees it.
		fixed_frame = manualFrame;
		refreshFrames();
	}
	const point = getMissionProjection(true).fromView(view.screenToFixed(click));
	if (!point) status.setWarn("Select a mission frame connected to the view frame in Setup.");
	return point;
}

function strokeWaypointRange(viewPoints, first, last) {
	if (first >= last) return;
	ctx.beginPath();
	ctx.moveTo(viewPoints[first].x, viewPoints[first].y);
	for (let i = first + 1; i <= last; i++) {
		const point = viewPoints[i];
		ctx.lineTo(point.x, point.y);
	}
	ctx.stroke();
}

const LIGHT_YELLOW = [255, 248, 199];
const PURE_YELLOW =  [235, 206, 0];
const DARK_YELLOW = [54, 47, 0];

const LIGHT_BLUE = [181, 209, 255];
const PURE_BLUE = [105, 162, 255];
const DARK_BLUE = [0, 25, 69];

function drawWaypoints() {
	if (!canvas.isConnected) return;

	const active = mode != "IDLE";
    const wid = canvas.width;
    const hei = canvas.height;

    ctx.clearRect(0, 0, wid, hei);

	missionMarkers = [];
	drawProjection = getMissionProjection(points.length > 0);
	if (!missionVisible && !active) return;
	const transformAvailable = drawProjection.canDisplay;
	if (!transformAvailable) {
		if (missionReference) {
			status.setWarn("The route frame is unavailable in this view.");
			return;
		}
		status.setWarn("Fixed transform is unavailable; rendering waypoints in the current view.");
	}

	const color = mode != "Z" ? "#EBCE00" : "#abcbff";
	const OUTLINE_PX = mode != "Z" ? 13 : 18;
	const INNER_PX = mode != "Z" ? 10 : 15;

	const startIndex = startCheckbox.checked ? getStartIndex(drawProjection) : 0;
	const viewPoints = points.map((point) =>
		pointToScreen(point)
	);
	missionMarkers = viewPoints;

	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	if(margin.value > 0){
		ctx.lineWidth = margin.value * view.getMapUnitsInPixels(1.0);
		ctx.strokeStyle = "rgba(20,20,20,0.35)";
		// One stroke keeps the translucent margin from overlapping at each waypoint.
		strokeWaypointRange(viewPoints, startIndex, viewPoints.length - 1);
	}

	ctx.lineWidth = 3;

	const minZ = Math.min(...points.map(p => p.z));
	const maxZ = Math.max(...points.map(p => p.z));

	//draw path gradients
	if(minZ != maxZ)
	{
		function scale_color(x, y, z, scale){
			let r = y[0];
			let g = y[1];
			let b = y[2];
			if(scale < 0.5){
				scale = scale*2;
				const scaleinv = 1.0 - scale;
				r = scaleinv*x[0] + scale*r;
				g = scaleinv*x[1] + scale*g;
				b = scaleinv*x[2] + scale*b;
			}else if(scale > 0.5){
				scale = (scale-0.5)*2;
				const scaleinv = 1.0 - scale;
				r = scale*z[0] + scaleinv*r;
				g = scale*z[1] + scaleinv*g;
				b = scale*z[2]+ scaleinv*b;
			}
			return `rgba(${r},${g},${b},1.0)`;
		}

		for (let i = 0; i < viewPoints.length-1; i++) {
			const pos = viewPoints[i];
			const next = viewPoints[i+1];

			const grad = ctx.createLinearGradient(pos.x, pos.y, next.x, next.y)
			const start_scale = (points[i].z - minZ) / (maxZ - minZ);
			const end_scale = (points[i+1].z - minZ) / (maxZ - minZ);
			const mid_scale = (start_scale + end_scale) * 0.5;

			if(mode != "Z"){
				grad.addColorStop(0.0, scale_color(DARK_YELLOW, PURE_YELLOW, LIGHT_YELLOW, start_scale));
				grad.addColorStop(0.5, scale_color(DARK_YELLOW, PURE_YELLOW, LIGHT_YELLOW, mid_scale));
				grad.addColorStop(1.0, scale_color(DARK_YELLOW, PURE_YELLOW, LIGHT_YELLOW, end_scale));
			}else{//blue
				grad.addColorStop(0.0, scale_color(DARK_BLUE, PURE_BLUE, LIGHT_BLUE, start_scale));
				grad.addColorStop(0.5, scale_color(DARK_BLUE, PURE_BLUE, LIGHT_BLUE, mid_scale));
				grad.addColorStop(1.0, scale_color(DARK_BLUE, PURE_BLUE, LIGHT_BLUE, end_scale));
			}

			if(i < startIndex){
				ctx.strokeStyle = "#545454";
			}else{
				ctx.strokeStyle = grad;
			}
				
			ctx.beginPath();
			ctx.moveTo(pos.x, pos.y);
			ctx.lineTo(next.x, next.y);
			ctx.stroke();
		}
		
	}
	else {
		ctx.strokeStyle = "#4a4a4a";
		strokeWaypointRange(viewPoints, 0, startIndex);
		ctx.strokeStyle = color;
		strokeWaypointRange(viewPoints, startIndex, viewPoints.length - 1);
	}

	function drawCircles(){
		//circle outlines
		ctx.fillStyle = "#292929";
		ctx.beginPath();
		for (let i = 0; i < viewPoints.length; i++) {
			const pos = viewPoints[i];
			ctx.moveTo(pos.x+OUTLINE_PX, pos.y);
			ctx.arc(pos.x, pos.y, OUTLINE_PX, 0, 2 * Math.PI, false);
		};
		ctx.fill();

		//circle middle
		if(startCheckbox.checked)
		{
			ctx.fillStyle = active ? "white" : "#827c52";
			ctx.beginPath();
			for (let i = 0; i < startIndex; i++) {
				const pos = viewPoints[i];
				ctx.moveTo(pos.x+INNER_PX, pos.y);
				ctx.arc(pos.x, pos.y, INNER_PX, 0, 2 * Math.PI, false);
			}
			ctx.fill();

			ctx.fillStyle = active ? "white" : color;
			ctx.beginPath();
			for (let i = startIndex; i < viewPoints.length; i++) {
				const pos = viewPoints[i];
				ctx.moveTo(pos.x+INNER_PX, pos.y);
				ctx.arc(pos.x, pos.y, INNER_PX, 0, 2 * Math.PI, false);
			}
			ctx.fill();
		}
		else
		{
			ctx.fillStyle = active ? "white" : color;
			ctx.beginPath();
			for (let i = 0; i < viewPoints.length; i++) {
				const pos = viewPoints[i];
				ctx.moveTo(pos.x+INNER_PX, pos.y);
				ctx.arc(pos.x, pos.y, INNER_PX, 0, 2 * Math.PI, false);
			}
			ctx.fill();
		}
	}

	function drawRectangles(){

		function traceRect(pos, width, height){
			const x = pos.x - width/2;
			const y = pos.y - height/2;
			ctx.moveTo(x, y);
			ctx.lineTo(x + width, y);
			ctx.lineTo(x + width, y + height);
			ctx.lineTo(x, y + height);
			ctx.lineTo(x, y);
		}

		const BORDER_PX = (OUTLINE_PX - INNER_PX) * 2;

		//rect outlines
		ctx.lineWidth = 1;
		ctx.fillStyle = "#292929";
		ctx.beginPath();
		for (let i = 0; i < viewPoints.length; i++) {
			traceRect(viewPoints[i], INNER_PX*3.5+BORDER_PX, INNER_PX*1.3+BORDER_PX);
		}
		ctx.fill();

		//rect middle
		ctx.fillStyle = active ? "white" : color;
		ctx.beginPath();
		for (let i = 0; i < viewPoints.length; i++) {
			traceRect(viewPoints[i], INNER_PX*3.5, INNER_PX*1.3);
		}
		ctx.fill();

		//draw depth scale
		if(drag_point >= 0){
			const p = viewPoints[drag_point];
			const toolbarHeight = icon_bar.inert ? 0 : icon_bar.offsetHeight;

			const grad = ctx.createLinearGradient(p.x-60, p.y, p.x+25, p.y)
			grad.addColorStop(0.0, "rgba(0, 0, 0, 0.75)");
			grad.addColorStop(1.0, "transparent");
			ctx.fillStyle = grad;
			ctx.fillRect(p.x-60, toolbarHeight, 85, window.innerHeight-toolbarHeight)

			ctx.lineWidth = 2;
			ctx.strokeStyle = "white";
			ctx.beginPath();

			//0
			ctx.moveTo(p.x-60, p.y);
			ctx.lineTo(p.x-30, p.y);

			const steps = [1, 10, 100, 1000, 10000]
			for(const i of steps){
				const scaled = stepToLinearScale(i) / 1.25;
				ctx.moveTo(p.x-60, p.y+scaled);
				ctx.lineTo(p.x, p.y+scaled);

				ctx.moveTo(p.x-60, p.y-scaled);
				ctx.lineTo(p.x, p.y-scaled);
			}
			ctx.stroke();

			ctx.lineJoin = 'round';
			ctx.miterLimit = 2;
			ctx.font = (12)+"px Monospace";
			ctx.textAlign = "left";
			ctx.fillStyle = "white";

			for(const i of steps){
				const scaled = stepToLinearScale(i) / 1.25;

				const text = Math.round(drag_point_z+i).toFixed(0);
				const text_neg = Math.round(drag_point_z-i).toFixed(0);

				ctx.fillText(text_neg, p.x-25, p.y+scaled-5);
				ctx.fillText(text, p.x-25, p.y-scaled-5);
			}

			ctx.lineWidth = 1;
			ctx.strokeStyle = "lightgray";
			ctx.beginPath();
			const micro_steps = [
				0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9,
				1, 2, 3, 4, 5, 6, 7, 8, 9,
				10, 20, 30, 40, 50, 60, 70, 80, 90, 
				100, 200, 300, 400, 500, 600, 700, 800, 900,
				1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000
			]

			for(const i of micro_steps){
				const scaled = stepToLinearScale(i) / 1.25;
				ctx.moveTo(p.x-60, p.y+scaled);
				ctx.lineTo(p.x-30, p.y+scaled);

				ctx.moveTo(p.x-60, p.y-scaled);
				ctx.lineTo(p.x-30, p.y-scaled);
			}

			ctx.stroke();

			ctx.lineWidth = 5;
			ctx.strokeStyle = "#446294";
			ctx.beginPath();
			ctx.moveTo(p.x-60, toolbarHeight);
			ctx.lineTo(p.x-60, window.innerHeight);

			//up arrow
			ctx.moveTo(p.x-65, toolbarHeight+10);
			ctx.lineTo(p.x-60, toolbarHeight);
			ctx.lineTo(p.x-55, toolbarHeight+10);

			//down arrow
			ctx.moveTo(p.x-65, window.innerHeight-10);
			ctx.lineTo(p.x-60, window.innerHeight);
			ctx.lineTo(p.x-55, window.innerHeight-10);
			ctx.stroke();
		}
		
	}

	if(mode == "Z")
		drawRectangles();
	else
		drawCircles();

	ctx.font = "bold 12px Monospace";
	ctx.textAlign = "center";
	ctx.fillStyle = "#21252b";

	function formatZ(num) {
		if(num > 0){
			if (num >= 10000) return "9999";
			if (num >= 100) return Math.floor(num).toString();
			return num.toFixed(1);
		}
		const absnum = Math.abs(num);
		if (absnum >= 10000) return "-9999";
		if (absnum >= 100) return Math.floor(num).toString();
		return num.toFixed(1);
	}
	viewPoints.forEach((pos, index) => {
		if(mode == "Z")
			ctx.fillText(formatZ(points[index].z)+"m", pos.x, pos.y+5);
		else
			ctx.fillText(index, pos.x, pos.y+5);
	});

	if(transformAvailable)
		status.setOK();
}

let start_point = undefined;
let pointDragStarted = false;
let unbindPointEditor;
let drag_point = -1;
let drag_point_z = 0;

function findPoint(newpoint){
	let i = -1;
	points.forEach((point, index) => {
		const screenpoint = pointToScreen(point);
		const dist = Math.hypot(
			screenpoint.x - newpoint.x,
			screenpoint.y - newpoint.y,
		)
		if(mode == "XY" && dist < 15){
			i = index;
		}else if(mode == "Z" && dist < 20){
			i = index;
		}
	});
	return i;
}

const Z_SCALE_MULT = 170;

function stepToLinearScale(x) {
    const absX = Math.abs(x);
    let result;
    if (absX <= 1) {
        result = absX;
    } else if (absX <= 10) {
        result = 1 + (absX - 1) / 9;
    } else if (absX <= 100) {
        result = 2 + (absX - 10) / 90;
    } else if (absX <= 1000) {
        result = 3 + (absX - 100) / 900;
    } else if (absX <= 10000) {
        result = 4 + (absX - 1000) / 9000;
    } else {
        result = 5;
    }
    return result * Math.sign(x) * Z_SCALE_MULT;
}

function linearToStepScale(y) {
	y/=Z_SCALE_MULT;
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
	if (event.touches ? event.touches.length !== 1 : event.button !== 0) {
		endDrag();
		return;
	}

	const { clientX, clientY } = event.touches ? event.touches[0] : event;
	start_point = {
		x: clientX,
		y: clientY
	};

	drag_point = findPoint(start_point);
	if(drag_point >= 0){
		view.setInputMovementEnabled(false);
		drag_point_z = points[drag_point].z;
	}
}

function drag(event){
	if (!start_point || (event.touches && event.touches.length !== 1)) return;
	let { clientX, clientY } = event.touches ? event.touches[0] : event;
	// Give a short tap to the map gesture handler without moving the point first.
	if (!pointDragStarted && Math.hypot(clientX - start_point.x, clientY - start_point.y) <= 10) return;
	pointDragStarted = true;

	if(shift_pressed){
		clientX = Math.round(clientX/20) * 20;
		clientY = Math.round(clientY/20) * 20;
	}

	if(mode == "XY"){
		if(drag_point >= 0){
			const newpos = screenToPoint({
				x: clientX,
				y: clientY
			})
			if (!newpos) return;
	
			points[drag_point].x = newpos.x;
			points[drag_point].y = newpos.y;
			drawWaypoints();
		}
	} 

	if(mode == "Z" && drag_point >= 0){	
		points[drag_point].z = drag_point_z + linearToStepScale((start_point.y - clientY) * 1.25);

		if(points[drag_point].z > 9999.99)
			points[drag_point].z = 9999;
		else if(points[drag_point].z < -9999.99)
			points[drag_point].z = -9999;

		if (Math.abs(points[drag_point].z) >= 100)
			points[drag_point].z = parseInt(points[drag_point].z);
		else
			points[drag_point].z = parseInt(points[drag_point].z*10)/10;

		drawWaypoints();
	}
}

function distancePointToLineSegment(px, py, x1, y1, x2, y2) {
	const dx = x2 - x1;
	const dy = y2 - y1;
	const lengthSquared = dx * dx + dy * dy;

	let t = ((px - x1) * dx + (py - y1) * dy) / lengthSquared;
	t = Math.max(0, Math.min(1, t));

	const closestX = x1 + t * dx;
	const closestY = y1 + t * dy;

	const distanceSquared = (px - closestX) * (px - closestX) + (py - closestY) * (py - closestY);

	return Math.sqrt(distanceSquared);
}

function endDrag(){
	if(drag_point >= 0){
		view.setInputMovementEnabled(true);
		drag_point = -1;
		if (pointDragStarted) saveSettings();
	}
	start_point = undefined;
	pointDragStarted = false;
}

function findWaypointInsertionIndex(screenPoint) {
	for (let i = 0; i < points.length - 1; i++) {
		const start = pointToScreen(points[i]);
		const end = pointToScreen(points[i + 1]);
		const distance = distancePointToLineSegment(screenPoint.x, screenPoint.y, start.x, start.y, end.x, end.y);
		if (distance <= 10) return i + 1;
	}
	return -1;
}

function editPoint(event) {
	if (mode !== "XY") return;
	let { clientX, clientY } = event;
	if(shift_pressed){
		clientX = Math.round(clientX/20) * 20;
		clientY = Math.round(clientY/20) * 20;
	}

	const screenPoint = { x: clientX, y: clientY };
	const index = findPoint(screenPoint);

	if (index >= 0) {
		points.splice(index, 1);
		if (points.length === 0) missionReference = null;
	} else {
		const point = screenToPoint(screenPoint);
		if (!point) return;
		// Touch taps append in selection order, even when they land near an earlier segment.
		const before = event.pointerType === "touch" ? -1 : findWaypointInsertionIndex(screenPoint);
		if (before > 0) {
			const start = points[before - 1];
			const end = points[before];
			const segmentLength = Math.hypot(end.x - start.x, end.y - start.y);
			const distanceFromStart = Math.hypot(point.x - start.x, point.y - start.y);
			point.z = segmentLength > 0 ? start.z + distanceFromStart / segmentLength * (end.z - start.z) : start.z;
			points.splice(before, 0, point);
		} else {
			point.z = points.at(-1)?.z ?? point.z;
			points.push(point);
		}
	}
	saveSettings();
	drawWaypoints();
}

function resizeScreen(){
	canvas.height = window.innerHeight;
	canvas.width = window.innerWidth;
	drawWaypoints();
}

window.addEventListener('resize', resizeScreen, eventOptions);
window.addEventListener('orientationchange', resizeScreen, eventOptions);
window.addEventListener("view_changed", drawWaypoints, eventOptions);

window.addEventListener("tf_fixed_frame_changed", drawWaypoints, eventOptions);
window.addEventListener("map_georeference_changed", drawWaypoints, eventOptions);
window.addEventListener("remove_widget", function removeWaypointGeoreference(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	if (!event.remote && operator && activeNavigateThroughPosesAction) void cancelNavigateThroughPoses();
	if (mode !== "IDLE") setMode("IDLE");
	unbindMissionMenu?.();
	missionName.dispose();
	unregisterSharedMission?.();
	lifecycle.abort();
}, eventOptions);
window.addEventListener("tf_changed", ()=>{
	if(missionReference || fixed_frame != tf.fixed_frame){
		drawWaypoints();
	}
}, eventOptions);

function addListeners(){
	unbindPointEditor ??= bindMissionPointEditor(editPoint, () => setMode("IDLE"));
	view_container.addEventListener('mouseleave', endDrag);
	view_container.addEventListener('mousedown', startDrag);
	view_container.addEventListener('mousemove', drag);
	view_container.addEventListener('mouseup', endDrag);

	view_container.addEventListener('touchstart', startDrag);
	view_container.addEventListener('touchmove', drag);
	view_container.addEventListener('touchend', endDrag);
	view_container.addEventListener('touchcancel', endDrag);
}

function removeListeners(){
	unbindPointEditor?.();
	unbindPointEditor = undefined;
	endDrag();
	view_container.removeEventListener('mouseleave', endDrag);
	view_container.removeEventListener('mousedown', startDrag);
	view_container.removeEventListener('mousemove', drag);
	view_container.removeEventListener('mouseup', endDrag);

	view_container.removeEventListener('touchstart', startDrag);
	view_container.removeEventListener('touchmove', drag);
	view_container.removeEventListener('touchend', endDrag);
	view_container.removeEventListener('touchcancel', endDrag);
}

function setMode(newmode){
	mode = newmode;
	operator?.workspace.setMissionEditing("{uniqueID}", mode !== "IDLE");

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
			buttontext.innerText = "X,Y";
			canvas.style.zIndex = "999";
			break;

		case "Z":
			addListeners();
			icon.style.backgroundColor = "rgba(255, 255, 255, 1.0)";
			view_container.style.cursor = "pointer";
			buttontext.innerText = "Z";
			canvas.style.zIndex = "999";
			break;
	}

	drawWaypoints();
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

window.addEventListener("keydown", handleKeyDown, eventOptions);
window.addEventListener("keyup", handleKeyUp, eventOptions);

// Topics
const fixedFrameBox = document.getElementById("{uniqueID}_fixed_frame");

fixedFrameBox.addEventListener("change", (event) => {
	getMissionProjection(points.length > 0);
	fixed_frame = fixedFrameBox.value;
	drawWaypoints();
	saveSettings();
});

margin.addEventListener("input", (event) =>{
	drawWaypoints();
	saveSettings();
});

function refreshFrames(){
	const frames = new Set(tf.frame_list);
	const manualFrame = georeferenceModule.localMapFrameId();
	if (manualFrame) frames.add(manualFrame);
	frames.add(fixed_frame);
	fixedFrameBox.replaceChildren(...Array.from(frames, frame => new Option(frame, frame)));
	fixedFrameBox.value = fixed_frame;
}

topicEndpointConfigurationEditor = createEndpointConfiguration({
	container: topicEndpointConfigurationContainer,
	endpointService,
	guiMessageType: endpointMessageType,
	endpointType: "topic",
	configuration: topicEndpointConfiguration,
	legacyManualTfFrame,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	signal: lifecycle.signal,
	onChange(configuration) {
		topicEndpointConfiguration = configuration;
		if (!operator) saveSettings();
		if (!useNavigateThroughPoses && startCheckbox.checked) drawWaypoints();
	},
});
actionEndpointConfigurationEditor = createEndpointConfiguration({
	container: actionEndpointConfigurationContainer,
	endpointService,
	guiMessageType: endpointMessageType,
	endpointType: "action",
	configuration: actionEndpointConfiguration,
	legacyManualTfFrame,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	signal: lifecycle.signal,
	onChange(configuration) {
		actionEndpointConfiguration = configuration;
		if (!operator) saveSettings();
		if (useNavigateThroughPoses && startCheckbox.checked) drawWaypoints();
	},
});
topicEndpointConfigurationEditor.refresh();
actionEndpointConfigurationEditor.refresh();
navigateThroughPosesCheckbox.checked = useNavigateThroughPoses;
updateEndpointConfigurationVisibility();
refreshFrames();

//dropdown stuff

function dropdown_visibility(open){
	icon.setAttribute("aria-expanded", String(open));
	if(open){
		drop_visibility.querySelector("span").textContent = operator ? operator.t(missionVisible ? "hide" : "show")
			: missionVisible ? "Hide on map" : "Show on map";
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
	drawWaypoints();
}

function applyOperatorMissionVisibility(event) {
	if (event.detail.id !== "{uniqueID}") return;
	if (!event.detail.visible && mode !== "IDLE") setMode("IDLE");
	setMissionVisible(event.detail.visible);
}
if (operator) window.addEventListener("operator_mission_visibility", applyOperatorMissionVisibility, eventOptions);

document.getElementById("{uniqueID}_focus").addEventListener("click", () => {
	dropdown_visibility(false);
	setMissionVisible(true);
	if (points.length === 0) return;
	const projection = getMissionProjection();
	if (!view.centerOnPoints(points.map(point => projection.toView(point)))) {
		status.setWarn("The route frame is unavailable in this view.");
	}
});

const drop_start = document.getElementById("{uniqueID}_sendAction");
const drop_stop = document.getElementById("{uniqueID}_stopAction");
const drop_xy = document.getElementById("{uniqueID}_editXY");
const drop_z = document.getElementById("{uniqueID}_editZ");
const drop_visibility = document.getElementById("{uniqueID}_toggle_visibility");
unbindMissionMenu = bindMissionMenu({
	icon,
	menu: dropdown,
	getMarkers: () => missionMarkers,
	setOpen: dropdown_visibility,
	exitEditing() {
		if (mode === "IDLE") return false;
		setMode("IDLE");
		return true;
	},
});
const drop_config = document.getElementById("{uniqueID}_config");

drop_visibility.addEventListener("click", () => {
	setMissionVisible(!missionVisible);
	dropdown_visibility(false);
});

drop_start.addEventListener("click", (event) => {
	if (operator && points.length === 0) {
		status.setWarn({ key: "drawWaypoints" });
		dropdown_visibility(false);
		openModal("{uniqueID}_modal");
		return;
	}
	if(startCheckbox.checked)
		void sendMessage(points.slice(getStartIndex()))
	else
		void sendMessage(points)
	dropdown_visibility(false);
});

drop_stop.addEventListener("click", (event) => {
	void sendMessage([]);
	dropdown_visibility(false);
});

drop_xy.addEventListener("click", (event) => {
	if (!missionVisible) setMissionVisible(true);
	setMode("XY");
	dropdown_visibility(false);
});

drop_z.addEventListener("click", (event) => {
	if (!missionVisible) setMissionVisible(true);
	setMode("Z");
	dropdown_visibility(false);
});

function configureMission() {
	refreshFrames();
	openModal("{uniqueID}_modal");
	dropdown_visibility(false);
}

if (operator) {
	const updateVehicleChoice = operator.bindMission("{uniqueID}", "waypoints", operatorVehicleId, id => {
		getMissionProjection(points.length > 0);
		operatorVehicleId = id;
		fixed_frame = operator.vehicles.get(id).missions.waypoints.frame;
		refreshFrames();
		saveSettings();
		drawWaypoints();
	});
	unregisterSharedMission = operator.registerSharedMission("{uniqueID}", data => {
		loadMissionFields(data);
		missionName.setName(data.mission_name);
		updateVehicleChoice(operatorVehicleId);
		refreshFrames();
		icon.classList.toggle("mission-hidden", !missionVisible);
		drawWaypoints();
	});
	if (editNewOperatorMission) {
		setMode("XY");
		saveSettings();
	}
}
drop_config.addEventListener("click", configureMission);
bindContextAction(icon, configureMission);

navigateThroughPosesCheckbox.addEventListener("change", () => {
	useNavigateThroughPoses = navigateThroughPosesCheckbox.checked;
	updateEndpointConfigurationVisibility();
	saveSettings();
	if (startCheckbox.checked) drawWaypoints();
});

icon.classList.toggle("mission-hidden", !missionVisible);
resizeScreen();

console.log("Waypoints Widget Loaded {uniqueID}")
