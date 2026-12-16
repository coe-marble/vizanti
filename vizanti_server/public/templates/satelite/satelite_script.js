const { bindMapContextAction, isTouchTap } = await import(`${base_url}/js/modules/input_gestures.js`);
const operator = window.vizantiOperator;
let viewModule = await import(`${base_url}/js/modules/view.js`);
let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let endpointEditorModule = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
let guiMessagesModule = await import(`${base_url}/js/modules/gui_messages.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let navsatModule = await import(`${base_url}/js/modules/navsat.js`);
let StatusModule = await import(`${base_url}/js/modules/status.js`);
let vehicleSelectionModule = await import(`${base_url}/js/modules/vehicle_selection.js`);
let georeferenceModule = await import(`${base_url}/js/modules/mission_georeference.js`);
const chartModule = await import(`${base_url}/js/modules/openseamap.js`);
const { serverApi } = await import(`${base_url}/js/modules/server_api.js`);

let view = viewModule.view;
let endpointService = endpointServiceModule.endpointService;
let createEndpointConfiguration = endpointEditorModule.createEndpointConfiguration;
let guiMessages = guiMessagesModule;
let tf = endpointService.getTf();
let settings = persistentModule.settings;
let navsat = navsatModule.navsat;
let Navsat = navsatModule.Navsat;
let Status = StatusModule.Status;

let status = new Status(
	document.getElementById("{uniqueID}_icon"),
	document.getElementById("{uniqueID}_status")
);

const openStreetMapTiles = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const satelliteTiles = "https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}";
const sportTiles = "https://tiles.openseamap.org/sport/{z}/{x}/{y}.png";
let server_url = openStreetMapTiles;
let zoomLevel = 12;

let endpointConfiguration = null;
let gotoTopicEndpointConfiguration = null;
let useGotoAction = false;
let gotoActionEndpointConfiguration = defaultGotoActionConfiguration();
let gotoActionEndpointConfigurationEditor;
const gotoActions = new Map();
let stopNavigationPending = false;
let useManualFix = false;
let manualOrigin = null;
let confirmedManualFrame;
let manualFrameRequestKey;
let manualFramePublicationError;
let endpointConfigurationEditor;
let gotoTopicEndpointConfigurationEditor;
const navSatFixMessageType = guiMessages.GUI_MESSAGE_TYPE.NAV_SAT_FIX;
let mapSubscription = undefined;
let map_fix = undefined;
let enu_origin = undefined;
let enuToScreenMat = undefined;
let last_fix_key = undefined;
let update_throttle = undefined;
let preserveStatusThroughNextDraw = false;

const icon = document.getElementById("{uniqueID}_icon").getElementsByTagName('img')[0];

const tileServerString = document.getElementById('{uniqueID}_tileserver');
const chartLayerSettings = document.getElementById('{uniqueID}_openseamap_layers');
const chartLayerStatus = document.getElementById('{uniqueID}_chart_layer_status');
const chartControls = [...chartLayerSettings.querySelectorAll("[data-chart-layer]")];
const chartOptions = Object.fromEntries(chartControls.map(control => [
	control.dataset.chartLayer, control.type === "checkbox" ? control.checked : control.value,
]));
const defaultChartOptions = { ...chartOptions };
const harbourLayer = { key: null, points: [], error: "", request: null };
const wikipediaLayer = { key: null, points: [], error: "", request: null };
const chartPointHits = [];
const chartHitRadius = 16;
const seamarkMatchRadiusMeters = 35;
const renderedSeamarkTiles = [];
const seamarkHitCanvas = document.createElement("canvas");
seamarkHitCanvas.width = seamarkHitCanvas.height = chartHitRadius * 2 + 1;
const seamarkHitContext = seamarkHitCanvas.getContext("2d", { willReadFrequently: true });
const opacitySlider = document.getElementById('{uniqueID}_opacity');
const opacityValue = document.getElementById('{uniqueID}_opacity_value');
const smoothingCheckbox = document.getElementById('{uniqueID}_smoothing');
const ignoreRotationCheckbox = document.getElementById('{uniqueID}_ignore_rotation');

const text_lat = document.getElementById("{uniqueID}_latitude");
const text_lon = document.getElementById("{uniqueID}_longitude");
const text_alt = document.getElementById("{uniqueID}_altitude");
const text_cov = document.getElementById("{uniqueID}_covariance");
const text_frame = document.getElementById("{uniqueID}_frame");
const fixedPointInput = document.getElementById("{uniqueID}_fixed_point");
const manualFixFrameInput = document.getElementById("{uniqueID}_manual_fix_frame_id");
const setFixedPointButton = document.getElementById("{uniqueID}_set_fixed_point");
const useTfOriginButton = document.getElementById("{uniqueID}_use_tf_origin");
const useManualFixBox = document.getElementById("{uniqueID}_configure_goto");
const manualFixSection = document.getElementById("{uniqueID}_manual_fix_section");
const navSatFixInputSection = document.getElementById("{uniqueID}_navsatfix_input_section");
const useGotoActionBox = document.getElementById("{uniqueID}_use_goto_action");
const gotoActionEndpointConfigurationContainer = document.getElementById("{uniqueID}_goto_action_endpoint_configuration");
const gotoTopicOptions = document.getElementById("{uniqueID}_goto_topic_options");
const gotoEndpointHeading = document.getElementById("{uniqueID}_goto_endpoint_heading");
const gotoTopicEndpointConfigurationContainer = document.getElementById("{uniqueID}_goto_topic_endpoint_configuration");
const contextMenu = document.getElementById("{uniqueID}_context_menu");
const chartDetails = document.getElementById("{uniqueID}_chart_details");
const chartDetailsTitle = document.getElementById("{uniqueID}_chart_details_title");
const chartDetailsContent = chartDetails.querySelector(".chart-details-content");
const mapPointer = document.getElementById("{uniqueID}_map_pointer");
const gotoPointAction = document.getElementById("{uniqueID}_goto_point_action");
const stopGotoPointAction = document.getElementById("{uniqueID}_stop_goto_point_action");
const setMapOriginAction = document.getElementById("{uniqueID}_set_map_origin_action");
let previousMapMovement;
let chartDetailsRequest;

contextMenu.addEventListener("mousedown", (event) => event.stopPropagation());
contextMenu.addEventListener("touchstart", (event) => event.stopPropagation());

function closeContextMenu(){
	contextMenu.style.display = "none";
	mapPointer.style.display = "none";
	if (previousMapMovement !== undefined) {
		view.setInputMovementEnabled(previousMapMovement);
		previousMapMovement = undefined;
	}
}

function defaultGotoActionConfiguration() {
	return {
		mode: "manual",
		manualAdapterConfiguration: {
			adapterId: "ros2",
			values: { namespace: "", tfFrame: "base_link" },
		},
		endpointConfiguration: {
			endpointValues: { actionType: "nav2_msgs/action/NavigateToPose" },
			endpointId: "navigate_to_pose",
			manualEndpointId: "navigate_to_pose",
			endpointMode: "manual",
			endpoint: null,
		},
	};
}

function getGotoPointEditor() {
	if (useGotoAction) return gotoActionEndpointConfigurationEditor;
	return gotoTopicEndpointConfigurationEditor;
}

function getGotoPointConfiguration() {
	const editor = getGotoPointEditor();
	const configured = editor?.activeConfiguration;
	const adapter = vehicleSelectionModule.getSelectedVehicle()?.adapterConfiguration;
	if (adapter?.adapterId !== "ros2") return configured ?? null;

	const fallback = endpointService.createManualConfiguration({
		adapterId: adapter.adapterId,
		adapterValues: { ...adapter.values, tfFrame: "" },
		endpointType: "action",
		address: "navigate_to_pose",
		endpointValues: { actionType: "nav2_msgs/action/NavigateToPose" },
	});
	const action = fallback.endpoint.action;
	const namespace = action.slice(0, action.lastIndexOf("/") + 1);
	const address = configured?.endpoint?.action ?? configured?.endpoint?.topic;
	if (configured?.adapterId === adapter.adapterId && address?.startsWith(namespace)
		&& (namespace !== "/" || !address.slice(1).includes("/"))) {
		if (configured.endpointType === "action" && editor.value.mode === "robotmodel") {
			// The model frame moves with the vehicle. Keep the clicked goal in the map view frame.
			return { ...configured, adapterValues: { ...configured.adapterValues, tfFrame: "" } };
		}
		return configured;
	}
	return fallback;
}

async function syncGotoVehicleSelection(vehicle) {
	updateStopGotoPointAvailability();
	// Robot clicks feed the destination editors; configuring an endpoint never
	// changes which robot is selected on the map.
	const editors = [gotoTopicEndpointConfigurationEditor, gotoActionEndpointConfigurationEditor];
	await Promise.all(editors.map(async (editor) => {
		if (!editor) return;
		if (vehicle) {
			await editor.selectRobotModel(vehicle.id);
		} else if (editor.value.mode === "robotmodel") {
			await editor.selectRobotModel(null);
		}
	}));
	updateGotoPointAvailability();
}

function updateGotoPointAvailability() {
	const configured = getGotoPointConfiguration();
	const hasEndpoint = Boolean(configured && configured.endpoint);
	const available = hasEndpoint;
	gotoPointAction.classList.toggle("menu-item-disabled", !available);
	gotoPointAction.setAttribute("aria-disabled", String(!available));
	if (!hasEndpoint) {
		gotoPointAction.title = "Configure a Go To Point endpoint first";
	} else {
		gotoPointAction.title = "Send Go To Point to the configured endpoint";
	}
}

window.addEventListener("vehicle_selection_changed", (event) => {
	void syncGotoVehicleSelection(event.detail).catch(error => {
		status.setError(`Could not update Go To Point vehicle: ${error.message}`);
	});
});

function updateGotoEndpointConfigurationVisibility() {
	useGotoActionBox.checked = useGotoAction;
	gotoTopicOptions.style.display = useGotoAction ? "none" : "";
	gotoActionEndpointConfigurationContainer.style.display = useGotoAction ? "" : "none";
	gotoEndpointHeading.innerText = useGotoAction ? "Action Configuration" : "Topic Output Configuration";
	gotoTopicEndpointConfigurationContainer.style.display = useGotoAction ? "none" : "";
	updateGotoPointAvailability();
}

function updateFixSourceVisibility() {
	useManualFixBox.checked = useManualFix;
	manualFixSection.style.display = useManualFix ? "" : "none";
	navSatFixInputSection.style.display = useManualFix ? "none" : "";
}

function setFixSource(manual) {
	if (useManualFix !== manual) {
		map_fix = undefined;
		enu_origin = undefined;
		scheduleDraw();
		window.dispatchEvent(new Event("map_georeference_changed"));
	}
	useManualFix = manual;
	updateFixSourceVisibility();
	if (mapSubscription !== undefined) {
		mapSubscription.unsubscribe();
		mapSubscription = undefined;
	}
}

const placeholder = new Image();
placeholder.src = "assets/tile_loading.png";


function fixedPointHasValidData(input){
	return input.trim() !== "";
}


function setOpacityText(val){
	if(val == 0.0)
		opacityValue.textContent = "0.0 (Tile rendering disabled)";
	else
		opacityValue.textContent = val;

	canvas.style.opacity = parseFloat(opacitySlider.value);
}

opacitySlider.addEventListener('input', function () {
	setOpacityText(this.value);
	saveSettings();
	scheduleDraw();
	window.dispatchEvent(new Event("map_georeference_changed"));
});

smoothingCheckbox.addEventListener('change', saveSettings);
ignoreRotationCheckbox.addEventListener('change', () => {
	saveSettings();
	scheduleDraw();
	window.dispatchEvent(new Event("map_georeference_changed"));
});

function isOpenSeaMap() {
	return /^https?:\/\/(?:[a-z0-9-]+\.)?openseamap\.org\/seamark\//i.test(server_url);
}

function resetPointLayer(layer) {
	layer.request?.abort();
	Object.assign(layer, { key: null, points: [], error: "", request: null });
}

function updateChartLayerSettings() {
	closeChartDetails();
	chartPointHits.length = 0;
	renderedSeamarkTiles.length = 0;
	const enabled = isOpenSeaMap();
	chartLayerSettings.style.display = enabled ? "" : "none";
	if (!enabled || !chartOptions.harbours) resetPointLayer(harbourLayer);
	if (!enabled || !chartOptions.wikipedia) resetPointLayer(wikipediaLayer);
}

for (const control of chartControls) {
	control.addEventListener("change", () => {
		const key = control.dataset.chartLayer;
		chartOptions[key] = control.type === "checkbox" ? control.checked : control.value;
		operator?.saveChartLayer("{uniqueID}", key, chartOptions[key]);
		updateChartLayerSettings();
		saveSettings();
		scheduleDraw();
	});
}

function applySharedChartLayer(event) {
	const { id, layer, value } = event.detail;
	if (id !== "{uniqueID}") return;
	const control = chartControls.find(input => input.dataset.chartLayer === layer);
	if (!control) return;
	const next = value ?? operator.settings[id]?.openseamap_layers?.[layer] ?? defaultChartOptions[layer];
	if (control.type === "checkbox") control.checked = chartOptions[layer] = next;
	else control.value = chartOptions[layer] = next;
	updateChartLayerSettings();
	scheduleDraw();
}
if (operator) window.addEventListener("operator_chart_layer_changed", applySharedChartLayer);

tileServerString.addEventListener('change', function () {
	const url = this.value.trim();
	if (!url || url === server_url) return;
	server_url = url;
	updateChartLayerSettings();
	saveSettings();
	scheduleDraw();
});

//dirty hack to show entire datalist when dropdown is clicked
let tileServer_prev = '';
tileServerString.addEventListener('focus', function () {
    if (this.value.trim() !== '') {
        tileServer_prev = this.value; // store for later
        this.setAttribute('placeholder', this.value);
    }
    this.value = '';
});
tileServerString.addEventListener('blur', function () {
    if (this.value.trim() === '') {
        this.value = tileServer_prev;
    }
});

let drawPending = false;
let requestedTiles = new Map();
let tileRequestTimer;

function updateTileRequests(tiles) {
	if (requestedTiles.size === tiles.size
		&& [...tiles.keys()].every(url => requestedTiles.has(url))) return;
	requestedTiles = tiles;
	clearTimeout(tileRequestTimer);
	navsat.setVisibleTiles("{uniqueID}", new Map());
	// Render cached tiles during a zoom gesture and request the settled view.
	if (tiles.size) {
		tileRequestTimer = setTimeout(() => navsat.setVisibleTiles("{uniqueID}", tiles), 120);
	}
}
function updateDrawStatus() {
	if (preserveStatusThroughNextDraw) {
		preserveStatusThroughNextDraw = false;
		return;
	}
	if (manualFramePublicationError?.key === manualFrameKey(map_fix) && useManualFix) {
		status.setWarn(manualFramePublicationError.message);
	} else if (map_fix.frame.localOnly) {
		status.setWarn(`Displaying local map for "${map_fix.frameId}" without TF alignment.`);
	} else {
		status.setOK();
	}
}

function scheduleDraw() {
    if (!drawPending) {
        drawPending = true;
        requestAnimationFrame(() => {
            drawPending = false;
            drawTiles();
        });
    }
}

const canvas = document.getElementById('{uniqueID}_canvas');
const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });

// The widget framework disables clip() on this context (see below), but the
// quad renderer needs real clipping for triangle texture mapping. Grab the
// native implementation off the prototype before the override so we can call
// it explicitly, scoped inside save()/restore() so no clip state ever leaks.
const nativeClip = CanvasRenderingContext2D.prototype.clip;
ctx.clip = function(){};

if(settings.hasOwnProperty("{uniqueID}")){
	const loaded_data  = settings["{uniqueID}"];
	endpointConfiguration = loaded_data.endpoint_configuration || null;
	// Preserve the previously selected output when migrating to one Message dropdown.
	gotoTopicEndpointConfiguration = loaded_data.goto_topic_endpoint_configuration
		|| (loaded_data.goto_message_mode === "pose_stamped"
			? loaded_data.goto_pose_endpoint_configuration : loaded_data.goto_navsatfix_endpoint_configuration)
		|| null;
	gotoActionEndpointConfiguration = loaded_data.goto_action_endpoint_configuration || defaultGotoActionConfiguration();
	useGotoAction = loaded_data.use_goto_action === true;
	useManualFix = loaded_data.use_manual_fix === true;
	server_url = loaded_data.server_url || openStreetMapTiles;
	for (const control of chartControls) {
		const key = control.dataset.chartLayer;
		const saved = loaded_data.openseamap_layers?.[key];
		if (control.type === "checkbox" && typeof saved === "boolean") {
			control.checked = chartOptions[key] = saved;
		} else if (control.type !== "checkbox" && [...control.options].some(option => option.value === saved)) {
			control.value = chartOptions[key] = saved;
		}
	}

	tileServerString.value = server_url;
	manualOrigin = loaded_data.manual_origin ?? null;
	confirmedManualFrame = loaded_data.confirmed_manual_frame;
	if (manualOrigin) {
		const { latitude, longitude, altitude } = manualOrigin.datum;
		manualFixFrameInput.value = manualOrigin.frameId;
		fixedPointInput.value = [latitude, longitude, altitude].join(",");
	} else {
		const fixParts = (loaded_data.fixed_point || "0.0,0.0,0.0").split(",");
		const legacyFrame = fixParts.length === 4 ? fixParts.shift().trim() : "";
		const frameId = loaded_data.manual_fix_frame_id || legacyFrame || tf.fixed_frame || "map";
		manualFixFrameInput.value = frameId;
		fixedPointInput.value = fixParts.join(",");
		const [latitude, longitude, altitude] = fixParts.map(value => parseFloat(value));
		if (fixParts.length === 3 && [latitude, longitude, altitude].every(Number.isFinite)) {
			manualOrigin = { frameId, position: { x: 0, y: 0, z: 0 }, datum: { latitude, longitude, altitude } };
		}
	}

	smoothingCheckbox.checked = loaded_data.smoothing;
	ignoreRotationCheckbox.checked = loaded_data.ignore_rotation ?? false;
	opacitySlider.value = loaded_data.opacity;
	setOpacityText(loaded_data.opacity);
}else{
	saveSettings();
}
updateChartLayerSettings();
operator?.mountChartLayers(chartLayerSettings);

function saveSettings(){
	settings["{uniqueID}"] = {
		endpoint_configuration: endpointConfiguration,
		goto_topic_endpoint_configuration: gotoTopicEndpointConfiguration,
		use_goto_action: useGotoAction,
		goto_action_endpoint_configuration: gotoActionEndpointConfiguration,
		use_manual_fix: useManualFix,
		manual_origin: manualOrigin,
		confirmed_manual_frame: confirmedManualFrame,
		server_url: server_url,
		openseamap_layers: { ...chartOptions },
		opacity: opacitySlider.value,
		smoothing: smoothingCheckbox.checked,
		ignore_rotation: ignoreRotationCheckbox.checked,
	}
	settings.save();
}

function getMapFixTransform(fix) {
	// The TF cache can contain a partial transform for frames in disconnected trees.
	const disconnected = useManualFix && fix.frameId !== tf.fixed_frame
		&& tf.findPath(fix.frameId, tf.fixed_frame).includes(null);
	const transform = disconnected ? null : tf.getAbsoluteTransform({ frameId: fix.frameId, stamp: fix.stamp });
	if (!transform && useManualFix) {
		// Use the manual frame's own ENU axes and anchor until TF can align it with the view.
		const localFrame = tf.getZeroFrame();
		return { ...localFrame, translation: fix.position ?? localFrame.translation, localOnly: true };
	}
	if (!transform || !fix.position) return transform;
	// The saved anchor is relative to the fix frame. Resolve it in the current view frame.
	const { translation, rotation } = transform;
	const offset = tf.applyRotation(fix.position, rotation, false);
	return {
		translation: { x: translation.x + offset.x, y: translation.y + offset.y, z: translation.z + offset.z },
		rotation,
	};
}

function manualFrameKey({ frameId, latitude, longitude, altitude }) {
	return JSON.stringify([frameId, latitude, longitude, altitude]);
}

async function publishManualFrame() {
	if (window.vizantiOperator) return;
	if (!useManualFix || !map_fix || map_fix.frameId === "earth") return;
	const key = manualFrameKey(map_fix);
	if (confirmedManualFrame !== key || manualFrameRequestKey === key) return;
	manualFrameRequestKey = key;
	manualFramePublicationError = undefined;
	const { sLat, cLat, sLon, cLon, ecef } = enu_origin;
	// The columns are east, north and up expressed in Earth-centered coordinates.
	const rotation = Quaternion.fromMatrix([
		-sLon, -sLat * cLon, cLat * cLon,
		cLon, -sLat * sLon, cLat * sLon,
		0, cLat, sLat,
	]);
	const anchorOffset = tf.applyRotation(map_fix.position, rotation, false);
	const frameId = map_fix.frameId;
	try {
		await serverApi.addManualMapFrame({
			frameId,
			translation: { x: ecef.x - anchorOffset.x, y: ecef.y - anchorOffset.y, z: ecef.z - anchorOffset.z },
			rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
		});
	} catch (error) {
		if (manualFrameRequestKey !== key) return;
		manualFrameRequestKey = undefined;
		manualFramePublicationError = { key, message: `Using local frame "${frameId}". The Vizanti server could not publish it to ROS.` };
		console.error("Could not publish the manual map frame:", error);
		scheduleDraw();
	}
}

function refreshMapFixFrame(){
	if (!map_fix) return false;
	map_fix.frame = getMapFixTransform(map_fix);
	if (!map_fix.frame) {
		status.setError(`Required transform frame "${map_fix.frameId}" not found.`);
		return false;
	}
	return true;
}

function centerViewOnFix(){
	const position = map_fix.frame.translation;
	view.center = { x: position.x, y: position.y };
	settings.view.center = view.center;
	settings.save();
	view.sendUpdateEvent();
}

function findParentTile(urlTemplate, x, y, z, maxLevelsUp = 4) {
	for (let dz = 1; dz <= maxLevelsUp && (z - dz) >= 0; dz++) {
		const parentX = x >> dz;
		const parentY = y >> dz;
		const parentURL = urlTemplate.replace("{z}", z - dz).replace("{x}", parentX).replace("{y}", parentY);
		const parentImage = navsat.live_cache[parentURL];
		if (parentImage && parentImage.complete) {
			const regionSize = navsat.tile_size >> dz; // size of our tile's region within the parent
			const srcX = (x % (1 << dz)) * regionSize;
			const srcY = (y % (1 << dz)) * regionSize;
			return { image: parentImage, srcX, srcY, srcSize: regionSize };
		}
	}
	return null;
}

// A parent tile is an effective temporary fallback while zooming in, but it
// cannot help while zooming out: the tiles already on screen are children of
// the newly requested tile. Draw available children in that case so an LOD
// transition never leaves the map blank while the lower-resolution tile is
// read from the cache or downloaded.
function findChildTiles(urlTemplate, x, y, z, maxLevelsDown = 4) {
	for (let dz = 1; dz <= maxLevelsDown && (z + dz) <= 19; dz++) {
		const scale = 1 << dz;
		const childZoom = z + dz;
		const children = [];

		for (let childY = 0; childY < scale; childY++) {
			for (let childX = 0; childX < scale; childX++) {
				const tileX = x * scale + childX;
				const tileY = y * scale + childY;
				const maxTile = (1 << childZoom) - 1;
				const wrappedX = ((tileX % (maxTile + 1)) + (maxTile + 1)) % (maxTile + 1);
				const tileURL = urlTemplate
					.replace("{z}", childZoom)
					.replace("{x}", wrappedX)
					.replace("{y}", tileY);
				const image = navsat.live_cache[tileURL];
				if (image && image.complete) {
					children.push({ image, x: tileX, y: tileY, z: childZoom });
				}
			}
		}

		if (children.length > 0) {
			return children;
		}
	}
	return [];
}

// Adjacent tiles share ENU corners. Clear them when the datum changes.
const cornerCache = new Map();
const screenQuads = new Map();
function tileCornerEnu(x, y, z){
	const key = x + "," + y + "," + z;
	let v = cornerCache.get(key);
	if(v === undefined){
		const c = Navsat.tileToCoord(x, y, z);
		v = Navsat.llaToEnu(c.latitude, c.longitude, undefined, enu_origin); // at origin altitude

		//clear if it gets over 1MB
		if (cornerCache.size > 16384)
			cornerCache.clear();

		cornerCache.set(key, v);
	}
	return v;
}

// Texture-map one triangle of an image onto three screen points.
//
// (su, sv) are source coordinates in image pixels, p* are destination screen
// points. The affine is solved exactly so each source vertex lands exactly on
// its destination vertex; the clip confines the draw to this triangle so two
// of these calls render an arbitrary quadrilateral.
//
// The clip path is inflated by ~0.75 px outward from the triangle centroid to
// hide antialiasing hairlines along the internal diagonal and between tiles.
// The affine itself is fitted to the exact (un-inflated) corners so geometry
// stays exact; the inflated rim just shows a sliver of extrapolated texture.
function drawImageTriangle(img, su0, sv0, su1, sv1, su2, sv2, p0, p1, p2, context) {
	const cx = (p0.x + p1.x + p2.x) / 3;
	const cy = (p0.y + p1.y + p2.y) / 3;
	const GROW = 1.1; // px

	function inflate(p) {
		const dx = p.x - cx, dy = p.y - cy;
		const len = Math.hypot(dx, dy) || 1;
		return { x: p.x + (dx / len) * GROW, y: p.y + (dy / len) * GROW };
	}
	const q0 = inflate(p0), q1 = inflate(p1), q2 = inflate(p2);

	// Solve the affine T with T(su,sv) = p for all three vertices.
	const du1 = su1 - su0, dv1 = sv1 - sv0;
	const du2 = su2 - su0, dv2 = sv2 - sv0;
	const det = du1 * dv2 - du2 * dv1;
	if (det === 0) return;

	const a = ((p1.x - p0.x) * dv2 - (p2.x - p0.x) * dv1) / det;
	const b = ((p1.y - p0.y) * dv2 - (p2.y - p0.y) * dv1) / det;
	const c = ((p2.x - p0.x) * du1 - (p1.x - p0.x) * du2) / det;
	const d = ((p2.y - p0.y) * du1 - (p1.y - p0.y) * du2) / det;
	const e = p0.x - a * su0 - c * sv0;
	const f = p0.y - b * su0 - d * sv0;

	context.save();
	context.setTransform(1, 0, 0, 1, 0, 0);
	context.beginPath();
	context.moveTo(q0.x, q0.y);
	context.lineTo(q1.x, q1.y);
	context.lineTo(q2.x, q2.y);
	context.closePath();
	nativeClip.call(context);
	context.setTransform(a, b, c, d, e, f);
	context.drawImage(img, 0, 0);
	context.restore();
}

// Draw an image (or a sub-rectangle of it) onto an arbitrary screen-space
// quadrilateral, split along the NW-SE... actually the NE-SW diagonal:
//   triangle 1: NW, NE, SW    triangle 2: NE, SE, SW
// Because all four corners are mapped exactly (no parallelogram extrapolation
// of SE), adjacent tiles share identical corner positions and identical edge
// chords, so the tile mosaic is gap-free at every zoom level by construction.
function drawImageQuad(img, sx, sy, sw, sh, quad, context = ctx) {
	const [pNW, pNE, pSW, pSE] = quad;
	drawImageTriangle(img, sx, sy, sx + sw, sy, sx, sy + sh, pNW, pNE, pSW, context);
	drawImageTriangle(img, sx + sw, sy, sx + sw, sy + sh, sx, sy + sh, pNE, pSE, pSW, context);
}

function tileScreenQuad(x, y, z, inflate = true) {
	const nw = tileCornerEnu(x,     y,     z);
	const ne = tileCornerEnu(x + 1, y,     z);
	const sw = tileCornerEnu(x,     y + 1, z);
	const se = tileCornerEnu(x + 1, y + 1, z);
	const m = enuToScreenMat;
	const toScreen = (point) => ({
		x: m.a * point.x + m.b * point.y + m.e,
		y: m.c * point.x + m.d * point.y + m.f,
	});
	const corners = [toScreen(nw), toScreen(ne), toScreen(sw), toScreen(se)];

	if (!inflate) {
		return corners;
	}

	const centerX = corners.reduce((sum, point) => sum + point.x, 0) / 4;
	const centerY = corners.reduce((sum, point) => sum + point.y, 0) / 4;
	return corners.map((point) => {
		const dx = point.x - centerX;
		const dy = point.y - centerY;
		const length = Math.hypot(dx, dy) || 1;
		return { x: point.x + (dx / length) * 1.4, y: point.y + (dy / length) * 1.4 };
	});
}

function drawTileImage(image, x, y, z, { sx = 0, sy = 0, size, seamarks = false } = {}) {
	const key = `${z}/${x}/${y}`;
	let quad = screenQuads.get(key);
	if (!quad) {
		quad = tileScreenQuad(x, y, z);
		screenQuads.set(key, quad);
	}
	const width = size ?? image.naturalWidth;
	const height = size ?? image.naturalHeight;
	if (seamarks) renderedSeamarkTiles.push({ image, sx, sy, width, height, quad });
	drawImageQuad(image, sx, sy, width, height, quad);
}

function drawTile(urlTemplate, tx, ty, zoom, tiles, { overlay, depthTile, seamarks }) {
	// proper positive modulo for horizontal antimeridian wrap (any negative tx)
	const tileCount = 1 << zoom;
	const wrappedX = ((tx % tileCount) + tileCount) % tileCount;

	const tileURL = urlTemplate.replace("{z}", zoom).replace("{x}", wrappedX).replace("{y}", ty);
	tiles.set(tileURL, depthTile);
	const tileImage = navsat.live_cache[tileURL];
	if (tileImage?.complete) {
		drawTileImage(tileImage, tx, ty, zoom, { seamarks });
		return;
	}

	const parent = findParentTile(urlTemplate, wrappedX, ty, zoom, depthTile ? 6 : 4);
	if (parent) {
		drawTileImage(parent.image, tx, ty, zoom, {
			sx: parent.srcX, sy: parent.srcY, size: parent.srcSize, seamarks,
		});
		return;
	}

	if (!overlay && placeholder.complete && placeholder.naturalWidth) {
		drawTileImage(placeholder, tx, ty, zoom);
	}
	for (const child of findChildTiles(urlTemplate, tx, ty, zoom, overlay ? 2 : 4)) {
		drawTileImage(child.image, child.x, child.y, child.z, { seamarks });
	}
}

function clamp(val, from, to){
    if(val > to)
        return to;
    if(val < from)
        return from;
    return val;
}

function getEnuToScreenMatrix(frame) {
	const { a, b, c, d, x, y } = georeferenceModule.horizontalPlane(frame, ignoreRotationCheckbox.checked);
	const p0 = view.fixedToScreen({x, y});
	const s = view.scale;
	return {
		a:  s * a, b:  s * b, e: p0.x,
		c: -s * c, d: -s * d, f: p0.y
	};
}

function chartPointToScreen(latitude, longitude) {
	const point = Navsat.llaToEnu(latitude, longitude, undefined, enu_origin);
	const { a, b, c, d, e, f } = enuToScreenMat;
	return { x: a * point.x + b * point.y + e, y: c * point.x + d * point.y + f };
}

function chartBounds(corners) {
	const reference = corners[0].longitude;
	const longitudes = corners.map(({ longitude }) => longitudeNear(longitude, reference));
	const latitudes = corners.map(({ latitude }) => latitude);
	return {
		west: Math.min(...longitudes), east: Math.max(...longitudes),
		south: Math.min(...latitudes), north: Math.max(...latitudes),
	};
}

function longitudeNear(longitude, reference) {
	return longitude + 360 * Math.round((reference - longitude) / 360);
}

function drawCoordinateGrid(bounds) {
	const { west, east, south, north } = bounds;
	const target = Math.max(east - west, north - south) / 6;
	const increments = [0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 45, 90];
	const spacing = increments.find(value => value >= target) ?? 90;
	function line(start, end, project) {
		for (let segment = 0; segment <= 12; segment++) {
			const point = project(start + (end - start) * segment / 12);
			if (segment === 0) ctx.moveTo(point.x, point.y);
			else ctx.lineTo(point.x, point.y);
		}
	}

	ctx.save();
	ctx.strokeStyle = "rgba(60, 130, 170, 0.65)";
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (let longitude = Math.ceil(west / spacing) * spacing; longitude <= east; longitude += spacing) {
		line(south, north, latitude => chartPointToScreen(latitude, longitude));
	}
	for (let latitude = Math.ceil(south / spacing) * spacing; latitude <= north; latitude += spacing) {
		line(west, east, longitude => chartPointToScreen(latitude, longitude));
	}
	ctx.stroke();
	ctx.restore();
}

function drawChartCompass() {
	const length = Math.hypot(enuToScreenMat.b, enuToScreenMat.d);
	if (!length) return;
	const x = canvas.width - 35;
	const y = 35;
	const northX = enuToScreenMat.b / length;
	const northY = enuToScreenMat.d / length;
	ctx.save();
	ctx.beginPath();
	ctx.arc(x, y, 25, 0, 2 * Math.PI);
	ctx.fillStyle = "#182634dd";
	ctx.fill();
	ctx.beginPath();
	ctx.moveTo(x + northX * 14, y + northY * 14);
	ctx.lineTo(x - northX * 8 - northY * 5, y - northY * 8 + northX * 5);
	ctx.lineTo(x - northX * 8 + northY * 5, y - northY * 8 - northX * 5);
	ctx.closePath();
	ctx.fillStyle = "white";
	ctx.fill();
	ctx.font = "bold 10px sans-serif";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(operator ? operator.t("north") : "N", x + northX * 19, y + northY * 19);
	ctx.restore();
}

function requestChartPoints(layer, key, load) {
	if (layer.key === key) return;
	resetPointLayer(layer);
	const request = new AbortController();
	layer.key = key;
	layer.request = request;
	void load(request.signal).then(points => {
		if (!request.signal.aborted) layer.points = points;
	}).catch(() => {
		if (!request.signal.aborted) layer.error = "Source unavailable";
	}).finally(() => {
		if (!request.signal.aborted && canvas.isConnected) scheduleDraw();
	});
}

function drawChartPoints(points, bounds, marker, color) {
	ctx.save();
	ctx.font = "12px sans-serif";
	ctx.textBaseline = "middle";
	for (const feature of points) {
		const { latitude, longitude, name } = feature;
		const localLongitude = longitudeNear(longitude, bounds.west);
		if (latitude < bounds.south || latitude > bounds.north
			|| localLongitude < bounds.west || localLongitude > bounds.east) continue;
		const point = chartPointToScreen(latitude, longitude);
		chartPointHits.push({ ...point, feature });
		ctx.beginPath();
		ctx.arc(point.x, point.y, 7, 0, 2 * Math.PI);
		ctx.fillStyle = color;
		ctx.fill();
		ctx.fillStyle = "white";
		ctx.fillText(marker, point.x - 4, point.y);
		if (name && zoomLevel >= 13) {
			ctx.strokeStyle = "#20272f";
			ctx.lineWidth = 3;
			ctx.strokeText(name, point.x + 10, point.y);
			ctx.fillText(name, point.x + 10, point.y);
		}
	}
	ctx.restore();
}

function drawChartDetails(bounds) {
	const messages = [];
	if (chartOptions.grid) drawCoordinateGrid(bounds);
	if (chartOptions.harbours) {
		requestChartPoints(harbourLayer, "world", chartModule.getHarbours);
		drawChartPoints(harbourLayer.points, bounds, "⚓", "#17658b");
		if (harbourLayer.error) messages.push(operator ? operator.t("harboursUnavailable") : "Harbours unavailable");
	}
	if (chartOptions.wikipedia && zoomLevel >= 12) {
		const center = Navsat.coordToTile((bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2, 12);
		const tileX = ((center.x % 4096) + 4096) % 4096;
		const location = Navsat.tileToCoord(tileX + 0.5, center.y + 0.5, 12);
		requestChartPoints(wikipediaLayer, `${tileX}/${center.y}`,
			signal => chartModule.getWikipediaPlaces(location, signal));
		drawChartPoints(wikipediaLayer.points, bounds, "W", "#343b50");
		if (wikipediaLayer.error) messages.push(operator ? operator.t("wikipediaUnavailable") : "Wikipedia places unavailable");
	} else if (chartOptions.wikipedia) {
		messages.push(operator ? operator.t("wikipediaZoom") : "Zoom in to see Wikipedia places");
	}
	if (chartOptions.compass) drawChartCompass();
	chartLayerStatus.hidden = messages.length === 0;
	chartLayerStatus.textContent = messages.join(" · ");
}

//Rendering
async function drawTiles(){

	const wid = canvas.width;
    const hei = canvas.height;

	ctx.clearRect(0, 0, wid, hei);
	chartPointHits.length = 0;
	renderedSeamarkTiles.length = 0;
	ctx.globalAlpha = 1.0;
	ctx.imageSmoothingEnabled = smoothingCheckbox.checked;

	if (!canvas.isConnected || operator?.isLayerVisible("{uniqueID}") === false ||
		!map_fix || !refreshMapFixFrame()) {
		updateTileRequests(new Map());
		return;
	}

	if(opacitySlider.value == 0.0){
		updateTileRequests(new Map());
		updateDrawStatus();
		return;
	}

	zoomLevel = clamp(Math.round(Math.log2(view.scale) + 17), 7, 19);

	// Compute the affine transform once for all tile corners in this draw.
	const frame = map_fix.frame;
	enuToScreenMat = getEnuToScreenMatrix(frame);
	screenQuads.clear();

	const corners = [
		{ x: 0, y: 0, z: 0 },
		{ x: wid, y: 0, z: 0 },
		{ x: wid, y: hei, z: 0  },
		{ x: 0, y: hei, z: 0  },
	];

	// Convert the corners from pixels to ENU meters in the map_fix frame,
	// then invert the exact same ENU projection used for tile placement to
	// get latitude/longitude. Because culling and drawing now use one and
	// the same (exact, invertible) mapping, they can never diverge no
	// matter how far the view moves from the origin.
	// Note: the inverse transform uses the same stamped absolute transform
	// ("frame") that transformPoseStamped uses in drawTile, so cull and
	// draw also agree on the TF sample.
	const cornerCoords = corners.map((corner) => {
		const meters = view.screenToFixed(corner);
		const d = {
			x: meters.x - frame.translation.x,
			y: meters.y - frame.translation.y,
			z: -frame.translation.z
		};

		let local;
		if(ignoreRotationCheckbox.checked){
			local = d;
		}else{
			local = tf.applyRotation(d, frame.rotation, true);
		}

		return Navsat.enuGroundToLla(local.x, local.y, enu_origin);
	});

	const bounds = chartBounds(cornerCoords);
	const tiles = new Map();
	const coverage = new Map();
	function drawLayer(urlTemplate, { overlay = false, maxZoom = 19, depthTile = false, seamarks = false } = {}) {
		const zoom = Math.min(zoomLevel, maxZoom);
		let coordinates = coverage.get(zoom);
		if (!coordinates) {
			// Longitude can extend past 180° so the viewport stays continuous
			// across the antimeridian. Wrap only when building each request.
			const limit = 85.05112878;
			const nw = Navsat.coordToTile(bounds.west, clamp(bounds.north, -limit, limit), zoom);
			const se = Navsat.coordToTile(bounds.east, clamp(bounds.south, -limit, limit), zoom);
			const centerX = (nw.x + se.x) / 2;
			const centerY = (nw.y + se.y) / 2;
			const maxY = (1 << zoom) - 1;
			coordinates = [];
			for (let y = Math.max(0, nw.y - 1); y <= Math.min(maxY, se.y + 1); y++) {
				for (let x = nw.x - 1; x <= se.x + 1; x++) {
					coordinates.push({ x, y, distance: (x - centerX) ** 2 + (y - centerY) ** 2 });
				}
			}
			coordinates.sort((a, b) => a.distance - b.distance);
			coverage.set(zoom, coordinates);
		}
		for (const { x, y } of coordinates) {
			drawTile(urlTemplate, x, y, zoom, tiles, { overlay, depthTile, seamarks });
		}
	}

	const chartEnabled = isOpenSeaMap();
	const baseTiles = chartEnabled
		? { street: openStreetMapTiles, satellite: satelliteTiles, none: "" }[chartOptions.basemap]
		: server_url;
	if (baseTiles) drawLayer(baseTiles);
	if (chartEnabled) {
		const depthTiles = layer => `${base_url}/api/openseamap/${layer}/{z}/{x}/{y}.png`;
		const depthLayer = { overlay: true, depthTile: true };
		if (chartOptions.gebco) {
			ctx.globalAlpha = 0.55;
			// Use cached parents during zooming and render GEBCO at the
			// settled zoom to avoid stretching its shaded coastline.
			drawLayer(depthTiles("gebco"), depthLayer);
			ctx.globalAlpha = 1.0;
		}
		const surveyLayer = { ...depthLayer, maxZoom: 17 };
		if (chartOptions.contours) drawLayer(depthTiles("contours"), surveyLayer);
		if (chartOptions.soundings !== "off") drawLayer(depthTiles(chartOptions.soundings), surveyLayer);
		if (chartOptions.sport) drawLayer(sportTiles, { overlay: true });
		if (chartOptions.seamarks) drawLayer(server_url, { overlay: true, seamarks: true });
	}
	updateTileRequests(tiles);

	//transform reset
	ctx.setTransform(1, 0, 0, 1, 0, 0);

	if (chartEnabled) drawChartDetails(bounds);

	const credits = [];
	if (baseTiles.includes("tile.openstreetmap.org")) credits.push("© OpenStreetMap contributors");
	if (chartEnabled) {
		if (chartOptions.basemap === "satellite") credits.push("© Google");
		if (chartOptions.seamarks || chartOptions.sport || chartOptions.soundings !== "off"
			|| chartOptions.contours) credits.push("OpenSeaMap contributors");
		if (chartOptions.gebco) credits.push("GEBCO");
		if (chartOptions.harbours) credits.push("NGA World Port Index");
		if (chartOptions.wikipedia) credits.push("Wikipedia");
	}
	const copyright = credits.join(" · ");
	if (copyright) {
		ctx.font = "12px Monospace";
		ctx.globalAlpha = 0.6;
		ctx.fillStyle = "#171717";
		ctx.fillRect(0, hei-20, ctx.measureText(copyright).width + 10, 20);

		ctx.globalAlpha = 1.0;
		ctx.fillStyle = "white";
		ctx.fillText(copyright, 5, hei-5);
	}

	updateDrawStatus();
}

const COVARIANCE_TYPE = {
	0: "(unknown)",
	1: "(approximated)",
	2: "(diagonal known)",
	3: "(known)"
}

//Topic
function connect(){
	if (useManualFix) return;
	if (mapSubscription !== undefined) {
		mapSubscription.unsubscribe();
		mapSubscription = undefined;
	}
	const configuration = endpointConfigurationEditor
		? endpointConfigurationEditor.activeConfiguration : null;
	if (!configuration) {
		if (!fixedPointHasValidData(fixedPointInput.value)) {
			status.setError("No NavSatFix endpoint configured.");
		}
		return;
	}

	tf = endpointService.getTf(configuration.adapterId);

	status.setWarn("No data received.");
	text_lat.innerText = "Latitude: ?";
	text_lon.innerText = "Longitude: ?";
	text_alt.innerText = "Altitude: ?";
	text_cov.innerText = "Ground Covariance: ?";
	text_frame.innerText = "TF Frame: ?";

	last_fix_key = undefined;
	update_throttle = new Date("2010-3-2");

	mapSubscription = endpointService.subscribe(configuration, navSatFixMessageType, (message) => {
		if (useManualFix) return;

		if(new Date() - update_throttle < 4000) //reduces jitter and CPU load in raw receiver mode
			return;

		update_throttle = new Date();

		const cov_mat = message.positionCovariance;
		const covariance_meters = Math.hypot(Math.sqrt(cov_mat[0]), Math.sqrt(cov_mat[4]))

		text_lat.innerText = "Latitude: " + message.latitude.toFixed(8)+"°";

		text_lon.innerText = "Longitude: " + message.longitude.toFixed(8)+"°";

		text_alt.innerText = "Altitude: " + message.altitude.toFixed(2)+" m";

		text_cov.innerText = "Ground Covariance: " + covariance_meters.toFixed(2)+ " m " + COVARIANCE_TYPE[message.positionCovarianceType];

		if(message.status == -1 || Number.isNaN(message.longitude) || Number.isNaN(message.latitude)){
			status.setWarn("No fix.");
			return;
		}

		text_frame.innerText = "TF Frame: "+message.frameId;

		// Retain the fix even if its transform arrives later. TF updates trigger a redraw.
		map_fix = { ...message };

		// Only rebuild the ENU origin and tile state if the actual fix changed.
		// If it's the same position with a new header, no need to dump the corner cache and redo all the tile math.
		const cov = message.positionCovariance;
		const fix_key = `${message.latitude},${message.longitude},${message.altitude},${cov[0]},${cov[4]},${cov[8]}`;
		if(fix_key !== last_fix_key){
			last_fix_key = fix_key;
			updateFixData();
		}

		drawTiles();
		window.dispatchEvent(new Event("map_georeference_changed"));
	}, { throttleRate: 100, queueLength: 1 });

	saveSettings();
}

function updateFixData(){
	cornerCache.clear();

	// The ENU tangent plane is anchored at the fix coordinate. If the backend
	// projects GNSS with a fixed datum (recommended), make sure this endpoint
	// publishes that datum so both ENU frames coincide exactly.
	const alt = Number.isFinite(map_fix.altitude) ? map_fix.altitude : 0;
	enu_origin = Navsat.buildEnuOrigin(map_fix.latitude, map_fix.longitude, alt);
}

function handleGotoPoint(pointX, pointY) {
	const configuration = getGotoPointConfiguration();
	if (!configuration?.endpoint) return;
	const localFrame = useManualFix && map_fix && getMapFixTransform(map_fix)?.localOnly;
	const sourceFrame = localFrame ? map_fix.frameId : tf.fixed_frame;
	const rect = canvas.getBoundingClientRect();
	const mapPoint = view.screenToFixed({ x: pointX - rect.left, y: pointY - rect.top });
	if (configuration.endpointType === "action") {
		void publishGotoPoint(configuration, mapPoint, undefined, sourceFrame);
		return;
	}
	if (!map_fix || !enu_origin) {
		status.setError("No map fix available for Go To Point.");
		return;
	}
	if (!refreshMapFixFrame()) return;
	const frame = map_fix.frame;
	const d = {
		x: mapPoint.x - frame.translation.x,
		y: mapPoint.y - frame.translation.y,
		z: -frame.translation.z
	};

	const displayedLocal = ignoreRotationCheckbox.checked
		? d : tf.applyRotation(d, frame.rotation, true);
	const lla = Navsat.enuGroundToLla(displayedLocal.x, displayedLocal.y, enu_origin);
	void publishGotoPoint(configuration, mapPoint, lla, sourceFrame);
}

function getMapOriginAtClick(event) {
	if (!map_fix || !enu_origin || !refreshMapFixFrame()) return null;

	// Invert the same planar projection used to place the tiles on screen.
	const { a, b, c, d, e, f } = getEnuToScreenMatrix(map_fix.frame);
	const determinant = a * d - b * c;
	if (Math.abs(determinant) <= Number.EPSILON * view.scale ** 2) return null;

	const rect = canvas.getBoundingClientRect();
	const x = event.clientX - rect.left - e;
	const y = event.clientY - rect.top - f;
	const east = (d * x - b * y) / determinant;
	const north = (a * y - c * x) / determinant;
	const { latitude, longitude } = Navsat.enuGroundToLla(east, north, enu_origin);
	if (![latitude, longitude].every(Number.isFinite)) return null;

	// Tiles use the current fix altitude across the entire map.
	return { latitude, longitude, altitude: enu_origin.altitude };
}

function closeChartDetails() {
	chartDetailsRequest?.abort();
	chartDetailsRequest = undefined;
	chartDetails.hidden = true;
}

function closestChartFeature(hits, x, y, radius = chartHitRadius) {
	let closest;
	let distance = radius;
	for (const hit of hits) {
		const candidateDistance = Math.hypot(hit.x - x, hit.y - y);
		if (candidateDistance > distance) continue;
		distance = candidateDistance;
		closest = hit.feature;
	}
	return closest;
}

function seamarkPixelNear(x, y) {
	const radius = chartHitRadius;
	const size = seamarkHitCanvas.width;
	const left = Math.round(x) - radius;
	const top = Math.round(y) - radius;
	seamarkHitContext.clearRect(0, 0, size, size);
	seamarkHitContext.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
	// Reuse the tiles actually drawn, including any parent or child fallback.
	// Only the seamark layer is sampled, so the basemap and depth are transparent here.
	let sampled = false;
	for (const { image, sx, sy, width, height, quad } of renderedSeamarkTiles) {
		if (quad.every(point => point.x < left)
			|| quad.every(point => point.x > left + size)
			|| quad.every(point => point.y < top)
			|| quad.every(point => point.y > top + size)) continue;
		const offsetQuad = quad.map(point => ({ x: point.x - left, y: point.y - top }));
		drawImageQuad(image, sx, sy, width, height, offsetQuad, seamarkHitContext);
		sampled = true;
	}
	if (!sampled) return null;
	const pixels = seamarkHitContext.getImageData(0, 0, size, size).data;
	let distanceSquared = radius ** 2;
	let nearest = null;
	for (let row = 0; row < size; row++) {
		for (let column = 0; column < size; column++) {
			const distance = (column - radius) ** 2 + (row - radius) ** 2;
			if (distance > distanceSquared || pixels[(row * size + column) * 4 + 3] < 32) continue;
			distanceSquared = distance;
			nearest = { x: left + column + 0.5, y: top + row + 0.5 };
		}
	}
	return nearest;
}

function showChartDetails(event, title, { fields = [], message, source } = {}) {
	chartDetailsTitle.textContent = title;
	chartDetailsContent.textContent = message ?? "";
	const details = document.createElement("dl");
	for (const [label, value] of fields) {
		if (value == null || value === "") continue;
		const term = document.createElement("dt");
		const description = document.createElement("dd");
		term.textContent = operator?.t(label.toLowerCase()) || label;
		description.textContent = value;
		details.append(term, description);
	}
	if (details.childElementCount) chartDetailsContent.append(details);
	if (source) {
		const link = document.createElement("a");
		const [label, url] = source;
		link.textContent = operator ? operator.t("chartSource") : label;
		link.href = url;
		link.target = "_blank";
		link.rel = "noopener noreferrer";
		chartDetailsContent.append(link);
	}
	chartDetails.hidden = false;
	chartDetails.style.left = `${clamp(event.clientX + 12, 8, window.innerWidth - chartDetails.offsetWidth - 8)}px`;
	chartDetails.style.top = `${clamp(event.clientY + 12, 8, window.innerHeight - chartDetails.offsetHeight - 8)}px`;
}

function showChartFeature(event, feature) {
	const fields = [
		...(feature.name ? [["Type", feature.type]] : []),
		["Coordinates", `${feature.latitude.toFixed(5)}, ${feature.longitude.toFixed(5)}`],
		...(feature.fields ?? []),
	];
	const title = feature.name || (operator ? operator.t(feature.type.toLowerCase()) || operator.t("chartFeature") :
		feature.type[0].toUpperCase() + feature.type.slice(1));
	showChartDetails(event, title, { fields: operator ? fields.filter(([key]) => operator.t(key.toLowerCase())) : fields,
		source: feature.source });
}

async function inspectChart(event) {
	if (operator?.isLayerVisible("{uniqueID}") === false) return;
	if (!isOpenSeaMap() || !view.input_movement || Number(opacitySlider.value) === 0) return;
	closeChartDetails();
	const rect = canvas.getBoundingClientRect();
	const hit = closestChartFeature(chartPointHits, event.clientX - rect.left, event.clientY - rect.top);
	if (hit) {
		showChartFeature(event, hit);
		return;
	}
	if (!chartOptions.seamarks) return;
	const seamark = seamarkPixelNear(event.clientX - rect.left, event.clientY - rect.top);
	if (!seamark) return;
	const location = getMapOriginAtClick({
		clientX: rect.left + seamark.x,
		clientY: rect.top + seamark.y,
	});
	if (!location) return;

	const request = new AbortController();
	chartDetailsRequest = request;
	const { latitude, longitude } = location;
	const coordinates = new URLSearchParams({ mlat: latitude, mlon: longitude });
	const source = ["View this point on OpenStreetMap",
		`https://www.openstreetmap.org/?${coordinates}#map=18/${latitude}/${longitude}`];
	const fields = [["Coordinates", `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`]];
	showChartDetails(event, operator ? operator.t("seamark") : "Seamark", { fields, source });
	try {
		// The click has already hit a visible symbol. Its raster position can
		// differ from the vector record, especially when zoomed in.
		const radius = clamp(Math.ceil(view.getPixelsInMapUnits(chartHitRadius)), seamarkMatchRadiusMeters, 300);
		const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
		const candidates = await chartModule.getNearbySeamarks(location, radius, signal);
		if (request.signal.aborted) return;
		const point = chartPointToScreen(location.latitude, location.longitude);
		const feature = closestChartFeature(candidates.map(candidate => ({
			...chartPointToScreen(candidate.latitude, candidate.longitude), feature: candidate,
		})), point.x, point.y, view.getMapUnitsInPixels(radius));
		if (feature) showChartFeature(event, feature);
	} catch (error) {
		if (request.signal.aborted) return;
		console.warn("Could not load seamark details", error);
		showChartDetails(event, operator ? operator.t("seamark") : "Seamark", {
			fields, source, message: operator ? operator.t("couldNotLoadChart") : "Chart details could not be loaded.",
		});
	} finally {
		if (chartDetailsRequest === request) chartDetailsRequest = undefined;
	}
}

function localGotoActionsToStop(vehicle) {
	const active = [...gotoActions.values()].filter(state =>
		state.replacementPending || (state.active && !state.active.cancelRequested));
	return vehicle ? active.filter(state => state.vehicleId === vehicle.id) : active.slice(-1);
}

function cancelPendingVehicleGoto(event) {
	if (!event.detail?.id) return;
	for (const state of localGotoActionsToStop(event.detail)) void stopGotoPoint(state);
}

function updateStopGotoPointAvailability() {
	const vehicle = vehicleSelectionModule.getSelectedVehicle();
	const hasLocalGoal = localGotoActionsToStop(vehicle).length > 0;
	const available = !stopNavigationPending && (hasLocalGoal || vehicle?.adapterConfiguration?.adapterId === "ros2");
	stopGotoPointAction.classList.toggle("menu-item-disabled", !available);
	stopGotoPointAction.setAttribute("aria-disabled", String(!available));
	stopGotoPointAction.title = stopNavigationPending ? "Waiting for cancellation"
		: available ? "Cancel navigation" : "Select a vehicle to stop navigation";
}

async function cancelGotoAction(state, record) {
	if (!record.handle) return true;
	try {
		await record.handle.cancel();
		if (state.active === record) status.setOK("Go To Point cancellation requested.");
		return true;
	} catch (error) {
		record.cancelRequested = false;
		if (state.active === record) {
			status.setError(`Could not stop Go To Point: ${error.message}`);
			updateStopGotoPointAvailability();
		}
		return false;
	}
}

async function stopGotoPoint(state, cancelReplacement = true) {
	if (cancelReplacement && state.replacementPending) {
		state.replacementPending = false;
		++state.sequence;
		status.setOK("Pending Go To Point goal cancelled.");
		updateStopGotoPointAvailability();
	}
	const record = state.active;
	if (!record || record.cancelRequested) return true;
	record.cancelRequested = true;
	updateStopGotoPointAvailability();
	// If submission is still pending, cancel as soon as its handle arrives.
	return cancelGotoAction(state, record);
}

async function stopSelectedNavigation() {
	if (stopNavigationPending || stopGotoPointAction.getAttribute("aria-disabled") === "true") return;
	const vehicle = vehicleSelectionModule.getSelectedVehicle();
	const adapter = vehicle?.adapterConfiguration;
	const localActions = localGotoActionsToStop(vehicle);
	stopNavigationPending = true;
	updateStopGotoPointAvailability();
	try {
		const localStops = localActions.map(state => stopGotoPoint(state));
		if (adapter?.adapterId !== "ros2") {
			await Promise.all(localStops);
			return;
		}
		// A zero goal ID and timestamp cancel active goals on each named Nav2 server.
		const request = { goal_info: { goal_id: { uuid: Array(16).fill(0) }, stamp: { sec: 0, nanosec: 0 } } };
		const cancelServices = ["navigate_to_pose", "navigate_through_poses"].map(async action => {
			const configuration = endpointService.createManualConfiguration({
				adapterId: adapter.adapterId,
				adapterValues: adapter.values,
				endpointType: "service",
				address: `${action}/_action/cancel_goal`,
				endpointValues: { serviceType: "action_msgs/srv/CancelGoal" },
			});
			return endpointService.call(configuration, request, { requireConnected: true });
		});
		const [results] = await Promise.all([Promise.allSettled(cancelServices), Promise.all(localStops)]);
		if (results.some(result => result.status === "fulfilled" && result.value?.goals_canceling?.length)) {
			status.setOK(`Navigation cancellation requested for ${vehicle.name}.`);
		} else if (results.every(result => result.status === "rejected")) {
			status.setError(`Could not reach ${vehicle.name} navigation servers: ${results[0].reason}`);
		} else if (!localActions.length) {
			status.setWarn(`No navigation goal accepted cancellation for ${vehicle.name}.`);
		}
	} catch (error) {
		status.setError(`Could not stop navigation: ${error.message}`);
	} finally {
		stopNavigationPending = false;
		updateStopGotoPointAvailability();
	}
}

function getGotoPose(configuration, mapPoint, stamp, sourceFrame = tf.fixed_frame) {
	const configuredFrame = configuration.adapterValues && configuration.adapterValues.tfFrame;
	const frameId = typeof configuredFrame === "string" && configuredFrame.trim()
		? configuredFrame.trim() : sourceFrame;
	if (!frameId) throw new Error("Select a map view frame for Go To Point.");
	let position = { x: mapPoint.x, y: mapPoint.y, z: Number.isFinite(mapPoint.z) ? mapPoint.z : 0 };
	let orientation = { x: 0, y: 0, z: 0, w: 1 };
	if (frameId !== sourceFrame && sourceFrame !== tf.fixed_frame) {
		if (tf.findPath(sourceFrame, frameId).includes(null)) {
			throw new Error(`No transform from ${sourceFrame} to configured frame ${frameId}.`);
		}
		const transform = tf.transformPose(sourceFrame, frameId, position, new Quaternion());
		position = transform.translation;
		const { x, y, z, w } = transform.rotation;
		orientation = { x, y, z, w };
	} else if (frameId !== sourceFrame) {
		const transform = tf.getAbsoluteTransform({ frame_id: frameId, stamp });
		if (!transform) {
			throw new Error(`No transform from ${tf.fixed_frame} to configured frame ${frameId}.`);
		}
		position = tf.applyRotation({
			x: position.x - transform.translation.x,
			y: position.y - transform.translation.y,
			z: position.z - transform.translation.z,
		}, transform.rotation, true);
		const inverse = transform.rotation.inverse();
		orientation = { x: inverse.x, y: inverse.y, z: inverse.z, w: inverse.w };
	}
	return guiMessages.createPose({ frameId, stamp, position, orientation });
}

async function publishGotoPoint(configuration, mapPoint, lla, sourceFrame) {
	const now = Date.now();
	let stamp = { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 };
	try {
		if (configuration.endpointType === "action") {
			let pose = getGotoPose(configuration, mapPoint, stamp, sourceFrame);
			const address = configuration.endpoint.action;
			const vehicleId = vehicleSelectionModule.getSelectedVehicle()?.id ?? null;
			const state = gotoActions.get(address) ?? { sequence: 0, active: null, replacementPending: false };
			state.vehicleId = vehicleId;
			// With no selected vehicle, Stop targets the most recent local Go To Point.
			gotoActions.delete(address);
			gotoActions.set(address, state);
			const sequence = ++state.sequence;
			if (state.active || state.replacementPending) {
				state.replacementPending = true;
				if (!await stopGotoPoint(state, false)) {
					if (sequence === state.sequence) state.replacementPending = false;
					updateStopGotoPointAvailability();
					return;
				}
				if (sequence !== state.sequence) return;
				status.setOK("Waiting one second before sending the new Go To Point goal.");
				await new Promise(resolve => setTimeout(resolve, 1000));
				if (sequence !== state.sequence) return;
				state.replacementPending = false;
				// The robot may have moved during cancellation; use a fresh pose
				// transform and timestamp when expressing the clicked map point.
				const refreshedNow = Date.now();
				stamp = { sec: Math.floor(refreshedNow / 1000), nanosec: (refreshedNow % 1000) * 1e6 };
				pose = getGotoPose(configuration, mapPoint, stamp, sourceFrame);
			}
			// Rapid updates can overlap while cancellation is being sent.
			// Start only the most recently requested replacement.
			if (sequence !== state.sequence) return;
			const record = { handle: null, cancelRequested: false };
			state.active = record;
			updateStopGotoPointAvailability();
			try {
				const action = await endpointService.runAction(configuration, {
					pose: {
						header: { frame_id: pose.frameId, stamp },
						pose: { position: pose.position, orientation: pose.orientation },
					},
					behavior_tree: "",
				}, {
					requireConnected: true,
					onGoalAccepted() {
						if (state.active === record && !record.cancelRequested) {
							status.setOK("Go To Point goal accepted.");
						}
					},
				});
				record.handle = action;
				if (record.cancelRequested) await cancelGotoAction(state, record);
				else if (state.active === record) status.setOK("Go To Point goal sent.");
				const result = await action.result;
				if (state.active !== record) return;
				if (result.status === 4) status.setOK("Go To Point completed.");
				else if (result.status === 5) status.setOK("Go To Point cancelled.");
				else {
					const detail = result.result && result.result.error_msg;
					status.setError(`Go To Point ended with action status ${result.status}.${detail ? ` ${detail}` : ""}`);
				}
			} catch (error) {
				if (state.active === record) status.setError(`Go To Point failed: ${error.message}`);
			} finally {
				if (state.active === record) {
					state.active = null;
					if (!state.replacementPending) gotoActions.delete(address);
					updateStopGotoPointAvailability();
				}
			}
			return;
		} else {
			await endpointService.publish(configuration, guiMessages.createNavigationTarget({
				// NavSatFix has its own coordinate frame and does not require a
				// transform into the pose output frame.
				pose: getGotoPose(configuration.outputMessageId === "sensor_msgs/msg/NavSatFix"
					? {} : configuration, mapPoint, stamp, sourceFrame),
				fix: guiMessages.createNavSatFix({
					frameId: map_fix.frameId,
					stamp,
					status: 0,
					service: 0,
					latitude: lla.latitude,
					longitude: lla.longitude,
					altitude: lla.altitude ?? 0.0,
					positionCovariance: Array(9).fill(0),
					positionCovarianceType: 0,
				}),
			}));
		}
	} catch (error) {
		updateStopGotoPointAvailability();
		status.setError(`Go To Point failed: ${error.message}`);
		return;
	}
	status.setOK();
}


gotoPointAction.addEventListener("click", () => {
	if (gotoPointAction.getAttribute("aria-disabled") === "true") return;
	handleGotoPoint(gotoClickPosition.x, gotoClickPosition.y);
	closeContextMenu();
});
stopGotoPointAction.addEventListener("click", () => {
	if (stopGotoPointAction.getAttribute("aria-disabled") === "true") return;
	void stopSelectedNavigation();
	closeContextMenu();
});
updateStopGotoPointAvailability();
let gotoClickPosition = { x: 0, y: 0 };
let clickedMapOrigin = null;


function initialize(){
	if (useManualFix) {
		preserveStatusThroughNextDraw = true;
		applyFixedPoint(false);
	} else {
		connect();
	}
}


const unbindMapContext = bindMapContextAction(canvas, event => {
	if (operator && !view.input_movement && previousMapMovement === undefined) return;
	closeChartDetails();
	gotoClickPosition = { x: event.clientX, y: event.clientY };
	updateGotoPointAvailability();
	updateStopGotoPointAvailability();
	if (operator) {
		const label = operator.t("goToPoint");
		contextMenu.setAttribute("aria-label", label);
		gotoPointAction.textContent = label;
		stopGotoPointAction.textContent = operator.t("stop");
	} else {
		clickedMapOrigin = getMapOriginAtClick(event);
		setMapOriginAction.classList.toggle("menu-item-disabled", !clickedMapOrigin);
		setMapOriginAction.setAttribute("aria-disabled", String(!clickedMapOrigin));
		setMapOriginAction.title = clickedMapOrigin ? "" : "A map fix and transform are required";
	}
	let w = mapPointer.style.width.replace("px", "");
	let h = mapPointer.style.height.replace("px", "");
	mapPointer.style.left = `${event.pageX-w/2}px`;
	mapPointer.style.top = `${event.pageY-h}px`;
	mapPointer.style.display = "block";
	contextMenu.style.display = "block";
	const maxMenuLeft = window.scrollX + window.innerWidth - contextMenu.offsetWidth;
	const maxMenuTop = window.scrollY + window.innerHeight - contextMenu.offsetHeight;
	contextMenu.style.left = `${Math.max(window.scrollX, Math.min(event.pageX + 10, maxMenuLeft))}px`;
	contextMenu.style.top = `${Math.max(window.scrollY, Math.min(event.pageY + 10, maxMenuTop))}px`;
	previousMapMovement ??= view.input_movement;
	view.handleDragEnd();
	view.setInputMovementEnabled(false);
	if (event.pointerType !== "touch") contextMenu.focus({ preventScroll: true });
}, () => operator?.isLayerVisible("{uniqueID}") !== false);


function dismissContextMenu(event) {
	if (previousMapMovement === undefined) return;
	if (event.type === "keydown" ? event.key === "Escape" : !contextMenu.contains(event.target)) {
		closeContextMenu();
	}
}

document.addEventListener("pointerdown", dismissContextMenu, true);
document.addEventListener("keydown", dismissContextMenu);

let chartPress;
canvas.addEventListener("pointerdown", event => {
	chartPress = event.isPrimary && event.button === 0
		? { x: event.clientX, y: event.clientY } : undefined;
});
canvas.addEventListener("pointermove", event => {
	if (chartPress && Math.hypot(event.clientX - chartPress.x, event.clientY - chartPress.y) > 8) {
		chartPress = undefined;
	}
});
canvas.addEventListener("pointercancel", () => { chartPress = undefined; });
canvas.addEventListener("pointerup", event => {
	const tap = chartPress && event.isPrimary && event.button === 0
		&& Math.hypot(event.clientX - chartPress.x, event.clientY - chartPress.y) <= 8
		&& (event.pointerType !== "touch" || isTouchTap(event));
	chartPress = undefined;
	if (tap) void inspectChart(event);
});
chartDetails.addEventListener("mousedown", event => event.stopPropagation());
chartDetails.addEventListener("touchstart", event => event.stopPropagation());
chartDetails.querySelector(".map-object-details-close").addEventListener("click", closeChartDetails);

function dismissChartDetails(event) {
	if (event.type === "keydown" ? event.key === "Escape" : !chartDetails.contains(event.target)) {
		closeChartDetails();
	}
}

document.addEventListener("pointerdown", dismissChartDetails, true);
document.addEventListener("keydown", dismissChartDetails);


function applyFixedPoint(reportStatus = true, confirmFrame = false) {
	const input = fixedPointInput.value.trim();

	if(!fixedPointHasValidData(input)){
		status.setError("Fixed point input is empty.");
		return false;
	}

	const parts = input.split(",");
	if(parts.length != 3){
		status.setError("Fixed point input must be in the format: latitude,longitude,altitude");
		return false;
	}

	const lat = parseFloat(parts[0].trim());
	const lon = parseFloat(parts[1].trim());
	const alt = parseFloat(parts[2].trim());
	const frameId = manualFixFrameInput.value.trim();

	if (!frameId) {
		status.setError("Manual fix Frame ID must be specified.");
		return false;
	}
	if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(frameId) || Object.hasOwn(Object.prototype, frameId)) {
		status.setError("Use letters, numbers, underscores, dots, or hyphens in the Frame ID. Separate nested names with slashes.");
		return false;
	}

	if (![lat, lon, alt].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
		status.setError("Latitude, longitude, and altitude must be valid.");
		return false;
	}

	text_lat.innerText = "Latitude: " + lat.toFixed(8)+"°";
	text_lon.innerText = "Longitude: " + lon.toFixed(8)+"°";
	text_alt.innerText = "Altitude: " + alt.toFixed(2)+" m";
	text_cov.innerText = "Ground Covariance: ?";

	text_frame.innerText = "TF Frame: " + frameId;
	manualFixFrameInput.value = frameId;
	fixedPointInput.value = parts.map(part => part.trim()).join(",");

	const stamp = { sec: 0, nanosec: 0 };
	const position = manualOrigin?.frameId === frameId ? manualOrigin.position : { x: 0, y: 0, z: 0 };
	manualOrigin = { frameId, position, datum: { latitude: lat, longitude: lon, altitude: alt } };

	map_fix = {
		frameId,
		position,
		stamp,
		...manualOrigin.datum,
		positionCovariance: [0,0,0,0,0,0,0,0,0],
		positionCovarianceType: 0
	};
	// Enabling manual mode can display the default coordinates before the operator presses Set.
	if (confirmFrame) confirmedManualFrame = manualFrameKey(map_fix);
	// The tile corner cache is expressed in the datum's ENU frame. Rebuild it
	// with the new datum before culling or drawing any tiles.
	updateFixData();
	void publishManualFrame();
	window.dispatchEvent(new Event("map_georeference_changed"));
	saveSettings();
	if (!refreshMapFixFrame()) {
		scheduleDraw();
		return false;
	}

	scheduleDraw();
	if (reportStatus) {
		status.setOK();
	}
	return true;
}

function applyAndCenterFixedPoint() {
	closeContextMenu();
	view.setInputMovementEnabled(true);
	view.handleDragEnd();
	if (applyFixedPoint(true, true)) {
		centerViewOnFix();
		settings.flush();
	}
}

setFixedPointButton.addEventListener("click", applyAndCenterFixedPoint);
useTfOriginButton.addEventListener("click", () => {
	const frameId = manualFixFrameInput.value.trim();
	const origin = georeferenceModule.frameOriginLla(tf, frameId);
	if (!origin) {
		status.setError(`No Earth transform is available for frame "${frameId}".`);
		return;
	}
	const { latitude, longitude, altitude } = origin;
	manualOrigin = { frameId, position: { x: 0, y: 0, z: 0 }, datum: origin };
	fixedPointInput.value = [latitude, longitude, altitude].join(",");
	ignoreRotationCheckbox.checked = false;
	applyAndCenterFixedPoint();
});

setMapOriginAction.addEventListener("click", () => {
	if (!clickedMapOrigin) return;
	closeContextMenu();

	const { latitude, longitude, altitude } = clickedMapOrigin;
	fixedPointInput.value = [latitude, longitude, altitude].join(",");
	manualFixFrameInput.value = manualFixFrameInput.value.trim() || tf.fixed_frame || "map";
	setFixSource(true);
	if (applyFixedPoint(true, true)) {
		centerViewOnFix();
	}
	settings.flush();
});

icon.addEventListener("click", (event) => {
	initialize();
});

endpointConfigurationEditor = createEndpointConfiguration({
	container: document.getElementById("{uniqueID}_endpoint_configuration"),
	endpointService,
	guiMessageType: navSatFixMessageType,
	endpointType: "topic",
	configuration: endpointConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		if (!canvas.isConnected) return;
		endpointConfiguration = configuration;
		saveSettings();
		if (!useManualFix) {
			connect();
		}
	},
});

gotoTopicEndpointConfigurationEditor = createEndpointConfiguration({
	container: gotoTopicEndpointConfigurationContainer,
	endpointService,
	guiMessageType: guiMessages.GUI_MESSAGE_TYPE.NAVIGATION_TARGET,
	endpointType: "topic",
	configuration: gotoTopicEndpointConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		if (!canvas.isConnected) return;
		gotoTopicEndpointConfiguration = configuration;
		saveSettings();
		updateGotoPointAvailability();
	},
});

gotoActionEndpointConfigurationEditor = createEndpointConfiguration({
	container: gotoActionEndpointConfigurationContainer,
	endpointService,
	endpointType: "action",
	configuration: gotoActionEndpointConfiguration,
	getRobotModels: vehicleSelectionModule.getRegisteredVehicles,
	onChange(configuration) {
		if (!canvas.isConnected) return;
		gotoActionEndpointConfiguration = configuration;
		saveSettings();
		updateGotoPointAvailability();
	},
});

useGotoActionBox.addEventListener("change", () => {
	useGotoAction = useGotoActionBox.checked;
	updateGotoEndpointConfigurationVisibility();
	saveSettings();
});

useManualFixBox.addEventListener("change", () => {
	setFixSource(useManualFixBox.checked);
	saveSettings();
	initialize();
});

updateGotoEndpointConfigurationVisibility();
updateFixSourceVisibility();
georeferenceModule.registerMapGeoreference("{uniqueID}", () => {
	if (!canvas.isConnected || !map_fix || !enu_origin || parseFloat(opacitySlider.value) === 0) return null;
	const frame = getMapFixTransform(map_fix);
	const useLocalFrame = useManualFix && (frame?.localOnly || !tf.frame_list.has(map_fix.frameId));
	return frame && {
		origin: enu_origin,
		plane: georeferenceModule.horizontalPlane(frame, ignoreRotationCheckbox.checked),
		localFrameId: useLocalFrame ? map_fix.frameId : undefined,
	};
});
window.addEventListener("rosbridge_change", publishManualFrame);
window.addEventListener("vehicle_stop_requested", cancelPendingVehicleGoto);
function applyOperatorLayerVisibility(event) {
	if (event.detail.id !== "{uniqueID}") return;
	closeContextMenu();
	closeChartDetails();
	scheduleDraw();
}
if (operator) window.addEventListener("operator_layer_visibility", applyOperatorLayerVisibility);
window.addEventListener("remove_widget", function removeGeoreference(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	closeContextMenu();
	closeChartDetails();
	unbindMapContext();
	updateTileRequests(new Map());
	window.removeEventListener("rosbridge_change", publishManualFrame);
	window.removeEventListener("vehicle_stop_requested", cancelPendingVehicleGoto);
	window.removeEventListener("operator_layer_visibility", applyOperatorLayerVisibility);
	window.removeEventListener("operator_chart_layer_changed", applySharedChartLayer);
	document.removeEventListener("pointerdown", dismissContextMenu, true);
	document.removeEventListener("keydown", dismissContextMenu);
	document.removeEventListener("pointerdown", dismissChartDetails, true);
	document.removeEventListener("keydown", dismissChartDetails);
	georeferenceModule.unregisterMapGeoreference("{uniqueID}");
	window.removeEventListener("remove_widget", removeGeoreference);
});
function resizeScreen(){
	canvas.height = window.innerHeight;
	canvas.width = window.innerWidth;
	scheduleDraw();
}

window.addEventListener("navsat_tilecache_updated", scheduleDraw);
if (operator) window.addEventListener("operator_language_changed", () => {
	closeChartDetails();
	scheduleDraw();
});
window.addEventListener("tf_fixed_frame_changed", () => {
	refreshMapFixFrame();
	scheduleDraw();
});
window.addEventListener("tf_changed", ()=>{
	if (useManualFix && !map_fix) {
		applyFixedPoint();
	} else if(map_fix){
		scheduleDraw();
	}
});

window.addEventListener("view_changed", scheduleDraw);
window.addEventListener('resize', resizeScreen);
window.addEventListener('orientationchange', resizeScreen);

document.getElementById("{uniqueID}_export_DB").addEventListener("click", async (event) =>{

	let filename = await prompt("Enter file name for tile DB export (.json will be appended automatically):", "navsat_tile_db");
	if (filename != null) {
		navsatModule.exportDatabase(filename+'.json');
	}
});

document.getElementById("{uniqueID}_import_DB").addEventListener("click", (event) =>{

	const input = document.createElement('input');
	input.type = 'file';
	input.accept = '.json';

	input.onchange = (event) => {
		const file = event.target.files[0];
		const reader = new FileReader();
		reader.onload = () => {
			try {
				navsatModule.importDatabase(reader.result);
			} catch (error) {
				console.error('Error importing DB file:', error);
			}
		};

		reader.readAsText(file);
	};

	input.click();
});


resizeScreen();
if (useManualFix) initialize();

// Endpoint discovery waits for rosbridge. The manual map can start independently.
void endpointConfigurationEditor.refresh().catch(error => {
	console.error("Could not refresh the NavSatFix endpoint:", error);
});
void Promise.all([
	gotoTopicEndpointConfigurationEditor.refresh(),
	gotoActionEndpointConfigurationEditor.refresh(),
]).then(() => {
	if (canvas.isConnected) return syncGotoVehicleSelection(vehicleSelectionModule.getSelectedVehicle());
}).catch(error => {
	console.error("Could not refresh the Go To Point endpoints:", error);
});

console.log("Satelite Widget Loaded {uniqueID}")
