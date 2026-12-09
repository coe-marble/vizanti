const { bindContextAction } = await import(`${base_url}/js/modules/input_gestures.js`);
let viewModule = await import(`${base_url}/js/modules/view.js`);
let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let endpointEditorModule = await import(`${base_url}/js/modules/endpoint_configuration_editor.js`);
let guiMessagesModule = await import(`${base_url}/js/modules/gui_messages.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let navsatModule = await import(`${base_url}/js/modules/navsat.js`);
let StatusModule = await import(`${base_url}/js/modules/status.js`);
let vehicleSelectionModule = await import(`${base_url}/js/modules/vehicle_selection.js`);
let georeferenceModule = await import(`${base_url}/js/modules/mission_georeference.js`);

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

let copyright = "© OpenStreetMap";
let server_url = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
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
let endpointConfigurationEditor;
let gotoTopicEndpointConfigurationEditor;
const navSatFixMessageType = guiMessages.GUI_MESSAGE_TYPE.NAV_SAT_FIX;
let mapSubscription = undefined;
let map_fix = undefined;
let fix_data = undefined;
let enu_origin = undefined;
let enuToScreenMat = undefined;
let last_fix_key = undefined;
let update_throttle = undefined;
let preserveStatusThroughNextDraw = false;

const icon = document.getElementById("{uniqueID}_icon").getElementsByTagName('img')[0];

const tileServerString = document.getElementById('{uniqueID}_tileserver');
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
const mapPointer = document.getElementById("{uniqueID}_map_pointer");
const gotoPointAction = document.getElementById("{uniqueID}_goto_point_action");
const stopGotoPointAction = document.getElementById("{uniqueID}_stop_goto_point_action");
const setMapOriginAction = document.getElementById("{uniqueID}_set_map_origin_action");
let contextMenuLocksMapInput = false;

contextMenu.addEventListener("mousedown", (event) => event.stopPropagation());
contextMenu.addEventListener("touchstart", (event) => event.stopPropagation());

function closeContextMenu(){
	contextMenu.style.display = "none";
	mapPointer.style.display = "none";
	if(contextMenuLocksMapInput){
		view.setInputMovementEnabled(true);
		contextMenuLocksMapInput = false;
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
	window.dispatchEvent(new Event("map_georeference_changed"));
});

smoothingCheckbox.addEventListener('change', saveSettings);
ignoreRotationCheckbox.addEventListener('change', () => {
	saveSettings();
	scheduleDraw();
	window.dispatchEvent(new Event("map_georeference_changed"));
});

tileServerString.addEventListener('input', function () {
	server_url = this.value;

	if(server_url.includes("tile.openstreetmap.org"))
		copyright = "© OpenStreetMap";
	else
		copyright = "";

	saveSettings();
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
function setDrawStatusOK(){
	if (!preserveStatusThroughNextDraw) {
		status.setOK();
	} else {
		preserveStatusThroughNextDraw = false;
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
	server_url = loaded_data.server_url;

	if(server_url.includes("tile.openstreetmap.org"))
		copyright = "© OpenStreetMap";
	else
		copyright = "";

	tileServerString.value = server_url;
	manualOrigin = loaded_data.manual_origin ?? null;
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

function saveSettings(){
	settings["{uniqueID}"] = {
		endpoint_configuration: endpointConfiguration,
		goto_topic_endpoint_configuration: gotoTopicEndpointConfiguration,
		use_goto_action: useGotoAction,
		goto_action_endpoint_configuration: gotoActionEndpointConfiguration,
		use_manual_fix: useManualFix,
		manual_origin: manualOrigin,
		server_url: server_url,
		opacity: opacitySlider.value,
		smoothing: smoothingCheckbox.checked,
		ignore_rotation: ignoreRotationCheckbox.checked,
	}
	settings.save();
}

function getMapFixTransform(fix) {
	const transform = tf.getAbsoluteTransform({ frameId: fix.frameId, stamp: fix.stamp });
	if (!transform || !fix.position) return transform;
	// The saved anchor is relative to the fix frame. Resolve it in the current view frame.
	const { translation, rotation } = transform;
	const offset = tf.applyRotation(fix.position, rotation, false);
	return {
		translation: { x: translation.x + offset.x, y: translation.y + offset.y, z: translation.z + offset.z },
		rotation,
	};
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

function findParentTile(x, y, z, maxLevelsUp = 4) {
	for (let dz = 1; dz <= maxLevelsUp && (z - dz) >= 0; dz++) {
		const parentX = x >> dz;
		const parentY = y >> dz;
		const parentURL = server_url.replace("{z}", z - dz).replace("{x}", parentX).replace("{y}", parentY);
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
function findChildTiles(x, y, z, maxLevelsDown = 4) {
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
				const tileURL = server_url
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

// Per-frame cache of tile corner ENU positions (corners are shared between
// neighbouring tiles, so this saves ~4x the trig). Cleared at the start of
// every drawTiles() pass, so it can never go stale w.r.t. the ENU origin.
const cornerCache = new Map();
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
function drawImageTriangle(img, su0, sv0, su1, sv1, su2, sv2, p0, p1, p2) {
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

	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.beginPath();
	ctx.moveTo(q0.x, q0.y);
	ctx.lineTo(q1.x, q1.y);
	ctx.lineTo(q2.x, q2.y);
	ctx.closePath();
	nativeClip.call(ctx);
	ctx.setTransform(a, b, c, d, e, f);
	ctx.drawImage(img, 0, 0);
	ctx.restore();
}

// Draw an image (or a sub-rectangle of it) onto an arbitrary screen-space
// quadrilateral, split along the NW-SE... actually the NE-SW diagonal:
//   triangle 1: NW, NE, SW    triangle 2: NE, SE, SW
// Because all four corners are mapped exactly (no parallelogram extrapolation
// of SE), adjacent tiles share identical corner positions and identical edge
// chords, so the tile mosaic is gap-free at every zoom level by construction.
function drawImageQuad(img, sx, sy, sw, sh, pNW, pNE, pSW, pSE) {
	drawImageTriangle(img, sx, sy, sx + sw, sy, sx, sy + sh, pNW, pNE, pSW);
	drawImageTriangle(img, sx + sw, sy, sx + sw, sy + sh, sx, sy + sh, pNE, pSE, pSW);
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

function drawTileImage(image, x, y, z, sx = 0, sy = 0, sw = undefined, sh = undefined) {
	const [pNW, pNE, pSW, pSE] = tileScreenQuad(x, y, z);
	const width = sw ?? (image.naturalWidth || navsat.tile_size);
	const height = sh ?? (image.naturalHeight || navsat.tile_size);
	drawImageQuad(image, sx, sy, width, height, pNW, pNE, pSW, pSE);
}

function drawTile(i, j, tempZoomLevel, maxtile) {
	const tx = fix_data.tilePos.x + i;
	const ty = fix_data.tilePos.y + j;

	// web mercator never wraps vertically — skip out-of-range rows instead
	if (ty < 0 || ty > maxtile)
		return;

	// proper positive modulo for horizontal antimeridian wrap (any negative tx)
	const wrappedX = ((tx % (maxtile + 1)) + (maxtile + 1)) % (maxtile + 1);

	const tileURL = server_url.replace("{z}", tempZoomLevel).replace("{x}", wrappedX).replace("{y}", ty);
	let tileImage = navsat.live_cache[tileURL];
	let parentCrop = null;

	if (!tileImage || !tileImage.complete) {
		navsat.enqueue(tileURL);
		parentCrop = findParentTile(wrappedX, ty, tempZoomLevel);
		if (!parentCrop)
			tileImage = placeholder;
	}

	// Map the image onto the exact quadrilateral. The SE corner is no longer
	// extrapolated as a parallelogram (NE + SW - NW) — the tile footprint in a
	// tangent plane is a trapezoid, and that extrapolation is what produced
	// the triangular gaps between the bottom corners of adjacent tiles when
	// zoomed far out.
	if (parentCrop){
		drawTileImage(parentCrop.image, tx, ty, tempZoomLevel, parentCrop.srcX, parentCrop.srcY, parentCrop.srcSize, parentCrop.srcSize);
	}
	else {
		drawTileImage(tileImage, tx, ty, tempZoomLevel);

		if (tileImage === placeholder) {
			for (const child of findChildTiles(tx, ty, tempZoomLevel)) {
				drawTileImage(child.image, child.x, child.y, child.z);
			}
		}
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

//Rendering
async function drawTiles(){

	const wid = canvas.width;
    const hei = canvas.height;

	ctx.clearRect(0, 0, wid, hei);
	ctx.globalAlpha = 1.0;
	ctx.imageSmoothingEnabled = smoothingCheckbox.checked;

	if(!map_fix){
		return;
	}
	if (!refreshMapFixFrame()) return;

	if(opacitySlider.value == 0.0){
		setDrawStatusOK();
		return;
	}

	let	tempZoomLevel = Math.round(Math.log2(view.scale)+17);
	tempZoomLevel = clamp(tempZoomLevel, 7, 19);
	if(tempZoomLevel != zoomLevel){
		zoomLevel = tempZoomLevel;
		updateFixData();
	}

	// Compute the affine transform once for all tile corners in this draw.
	const frame = map_fix.frame;
	enuToScreenMat = getEnuToScreenMatrix(frame);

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

	// Convert the corners to tile coordinates (exact mercator)
	const cornerTileCoords = cornerCoords.map((coord) =>
		Navsat.coordToTile(coord.longitude, coord.latitude, tempZoomLevel)
	);

	// Calculate the range of tiles to cover the screen
	const minX = Math.min(...cornerTileCoords.map((coord) => coord.x)) - fix_data.tilePos.x - 1;
	const maxX = Math.max(...cornerTileCoords.map((coord) => coord.x)) - fix_data.tilePos.x + 1;
	const minY = Math.min(...cornerTileCoords.map((coord) => coord.y)) - fix_data.tilePos.y - 1;
	const maxY = Math.max(...cornerTileCoords.map((coord) => coord.y)) - fix_data.tilePos.y + 1;

	//draw tiles in concentric circles, starting from the center of the screen
	const matrixWidth = (maxX - minX)+2;
	const matrixHeight = (maxY - minY)+2;
	const centerX = Math.round((maxX+minX)/2);
	const centerY = Math.round((maxY+minY)/2)-1;
	const maxtile = Math.pow(2, tempZoomLevel) - 1;

	let x = 0;
	let y = 0;
	let dx = 0;
	let dy = -1;

	const maxDimension = Math.max(matrixWidth, matrixHeight);
	for (let i = 0; i < maxDimension ** 2; i++) {
		if (-matrixWidth / 2 < x && x <= matrixWidth / 2 && -matrixHeight / 2 < y && y <= matrixHeight / 2) {
			drawTile(centerX+x, centerY+y, tempZoomLevel, maxtile);
		}
		if (x === y || (x < 0 && x === -y) || (x > 0 && x === 1 - y)) {
			[dx, dy] = [-dy, dx];
		}
		x += dx;
		y += dy;
	}

	//transform reset
	ctx.setTransform(1, 0, 0, 1, 0, 0);

	if(copyright != ""){
		ctx.globalAlpha = 0.6;
		ctx.fillStyle = "#171717";
		ctx.fillRect(0, hei-20, 120, 20);

		ctx.globalAlpha = 1.0;
		ctx.font = "12px Monospace";
		ctx.fillStyle = "white";
		ctx.fillText(copyright, 5, hei-5);
	}

	setDrawStatusOK();
}

const COVARIANCE_TYPE = {
	0: "(unknown)",
	1: "(approximated)",
	2: "(diagonal known)",
	3: "(known)"
}

let connect_retry = 0;

//Topic
function connect(){
	if (useManualFix) return;
	const configuration = endpointConfigurationEditor
		? endpointConfigurationEditor.activeConfiguration : null;
	if (!configuration) {
		if (!fixedPointHasValidData(fixedPointInput.value)) {
			status.setError("No NavSatFix endpoint configured.");
		}
		return;
	}

	if (mapSubscription !== undefined) {
		mapSubscription.unsubscribe();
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

		if(new Date() - update_throttle < 4000 || opacitySlider.value == 0.0) //reduces jitter and CPU load in raw receiver mode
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

		const frame = tf.getAbsoluteTransform({ frame_id: message.frameId, stamp: message.stamp });

		if(!frame){
			status.setError("Required transform frame \""+message.frameId+"\" not found.");
			connect_retry = (connect_retry + 1) % 5;
			if(connect_retry != 0){
				console.log("Satelite tiles connect retry...")
				setTimeout(connect, 500);
				return;
			}
			return;
		}

		connect_retry = 0;
		map_fix = { ...message, frame };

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

	fix_data = {
		tilePos: Navsat.coordToTile(map_fix.longitude, map_fix.latitude, zoomLevel)
	};
}

function handleGotoPoint(pointX, pointY) {
	const configuration = getGotoPointConfiguration();
	if (!configuration?.endpoint) return;
	const rect = canvas.getBoundingClientRect();
	const mapPoint = view.screenToFixed({ x: pointX - rect.left, y: pointY - rect.top });
	if (configuration.endpointType === "action") {
		void publishGotoPoint(configuration, mapPoint);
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
	void publishGotoPoint(configuration, mapPoint, lla);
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

function localGotoActionsToStop(vehicle) {
	const active = [...gotoActions.values()].filter(state =>
		state.replacementPending || (state.active && !state.active.cancelRequested));
	return vehicle ? active.filter(state => state.vehicleId === vehicle.id) : active.slice(-1);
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

function getGotoPose(configuration, mapPoint, stamp) {
	const configuredFrame = configuration.adapterValues && configuration.adapterValues.tfFrame;
	const frameId = typeof configuredFrame === "string" && configuredFrame.trim()
		? configuredFrame.trim() : tf.fixed_frame;
	if (!frameId) throw new Error("Select a map view frame for Go To Point.");
	let position = { x: mapPoint.x, y: mapPoint.y, z: Number.isFinite(mapPoint.z) ? mapPoint.z : 0 };
	let orientation = { x: 0, y: 0, z: 0, w: 1 };
	if (frameId !== tf.fixed_frame) {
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

async function publishGotoPoint(configuration, mapPoint, lla) {
	const now = Date.now();
	let stamp = { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 };
	try {
		if (configuration.endpointType === "action") {
			let pose = getGotoPose(configuration, mapPoint, stamp);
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
				pose = getGotoPose(configuration, mapPoint, stamp);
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
					? {} : configuration, mapPoint, stamp),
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
	handleGotoPoint(gotoClickPosition.x, gotoClickPosition.y);
	closeContextMenu();
});
stopGotoPointAction.addEventListener("click", () => {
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


bindContextAction(canvas, (event) => {
	gotoClickPosition = { x: event.clientX, y: event.clientY };
	updateGotoPointAvailability();
	updateStopGotoPointAvailability();
	clickedMapOrigin = getMapOriginAtClick(event);
	setMapOriginAction.classList.toggle("menu-item-disabled", !clickedMapOrigin);
	setMapOriginAction.setAttribute("aria-disabled", String(!clickedMapOrigin));
	setMapOriginAction.title = clickedMapOrigin ? "" : "A map fix and transform are required";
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
	view.setInputMovementEnabled(false);
	contextMenuLocksMapInput = true;
});


function dismissContextMenuOnOutsidePress(event) {
	if (contextMenuLocksMapInput && !contextMenu.contains(event.target)) {
		closeContextMenu();
	}
}

document.addEventListener("pointerdown", dismissContextMenuOnOutsidePress, true);


function applyFixedPoint(reportStatus = true) {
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

	if(![lat, lon, alt].every(Number.isFinite)){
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
	// The tile corner cache is expressed in the datum's ENU frame. Rebuild it
	// with the new datum before culling or drawing any tiles.
	updateFixData();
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
	if (applyFixedPoint()) {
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
	closeContextMenu();
	if (!clickedMapOrigin) return;

	const { latitude, longitude, altitude } = clickedMapOrigin;
	fixedPointInput.value = [latitude, longitude, altitude].join(",");
	manualFixFrameInput.value = manualFixFrameInput.value.trim() || tf.fixed_frame || "map";
	setFixSource(true);
	if (applyFixedPoint()) {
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
	onChange(configuration) {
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

await endpointConfigurationEditor.refresh();
await gotoTopicEndpointConfigurationEditor.refresh();
await gotoActionEndpointConfigurationEditor.refresh();
await syncGotoVehicleSelection(vehicleSelectionModule.getSelectedVehicle());
updateGotoEndpointConfigurationVisibility();
updateFixSourceVisibility();
georeferenceModule.registerMapGeoreference("{uniqueID}", () => {
	if (!canvas.isConnected || !map_fix || !enu_origin || parseFloat(opacitySlider.value) === 0) return null;
	const frame = getMapFixTransform(map_fix);
	return frame && { origin: enu_origin, plane: georeferenceModule.horizontalPlane(frame, ignoreRotationCheckbox.checked) };
});
window.addEventListener("remove_widget", function removeGeoreference(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	closeContextMenu();
	document.removeEventListener("pointerdown", dismissContextMenuOnOutsidePress, true);
	georeferenceModule.unregisterMapGeoreference("{uniqueID}");
	window.removeEventListener("remove_widget", removeGeoreference);
});
initialize();


function resizeScreen(){
	canvas.height = window.innerHeight;
	canvas.width = window.innerWidth;
	scheduleDraw();
}

window.addEventListener("navsat_tilecache_updated", scheduleDraw);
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

console.log("Satelite Widget Loaded {uniqueID}")
