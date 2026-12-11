let viewModule = await import(`${base_url}/js/modules/view.js`);
let endpointServiceModule = await import(`${base_url}/js/modules/endpoint_service.js`);
let persistentModule = await import(`${base_url}/js/modules/persistent.js`);
let StatusModule = await import(`${base_url}/js/modules/status.js`);
let utilModule = await import(`${base_url}/js/modules/util.js`);

let view = viewModule.view;
let endpointService = endpointServiceModule.endpointService;
let tf = endpointService.getTf();
let applyRotation = endpointService.applyRotation.bind(endpointService);
let settings = persistentModule.settings;
let Status = StatusModule.Status;

let status = new Status(
	document.getElementById("{uniqueID}_icon"),
	document.getElementById("{uniqueID}_status")
);
status.setWarn("No TF data received yet.");

const canvas = document.getElementById('{uniqueID}_canvas');
const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
const visualViewport = window.visualViewport;

const icon = document.getElementById("{uniqueID}_icon").getElementsByTagName('img')[0];

const namesCheckbox = document.getElementById('{uniqueID}_shownames');
const axesCheckbox = document.getElementById('{uniqueID}_showaxes');
const linesCheckbox = document.getElementById('{uniqueID}_showlines');
const originFrameBox = document.getElementById('{uniqueID}_origin_frame');

namesCheckbox.addEventListener('change', saveSettings);
axesCheckbox.addEventListener('change', saveSettings);
linesCheckbox.addEventListener('change', saveSettings);

let prev_transforms = new Set();
let renderedFrameNames = new Set();
let grouped_frames = [];
let frame_visibility = {};
let origin_frame = tf.fixed_frame;

// Settings

if (settings.hasOwnProperty('{uniqueID}')) {
	const loadedData = settings['{uniqueID}'];

	namesCheckbox.checked = loadedData.show_names;
	axesCheckbox.checked = loadedData.show_axes;
	linesCheckbox.checked = loadedData.show_lines;

	frame_visibility = loadedData.frame_visibility ?? {};
	origin_frame = loadedData.origin_frame ?? tf.fixed_frame;
	syncGlobalFixedFrameSetting();
	if(origin_frame !== "" && origin_frame !== tf.fixed_frame)
		tf.setFixedFrame(origin_frame);
}else{
	saveSettings();
}

function saveSettings() {
	settings['{uniqueID}'] = {
		show_names: namesCheckbox.checked,
		show_axes: axesCheckbox.checked,
		show_lines: linesCheckbox.checked,
		frame_visibility: frame_visibility,
		origin_frame: origin_frame
	};
	settings.save();
}

function syncGlobalFixedFrameSetting(){
	const globalSettingsWidget = settings.navbar?.find((widget) => widget.type === "settings");
	if(globalSettingsWidget && settings[globalSettingsWidget.id])
		settings[globalSettingsWidget.id].fixed_frame = origin_frame;
}

function setOriginFrameList(){
	const frameNames = new Set(tf.frame_list);
	if(origin_frame !== "")
		frameNames.add(origin_frame);

	const options = document.createDocumentFragment();
	for(const frameName of [...frameNames].sort()){
		const option = document.createElement("option");
		option.value = frameName;
		option.textContent = frameName;
		options.appendChild(option);
	}
	originFrameBox.replaceChildren(options);
	originFrameBox.value = origin_frame;
}

originFrameBox.addEventListener("change", () => {
	if(originFrameBox.value === "")
		return;

	origin_frame = originFrameBox.value;
	syncGlobalFixedFrameSetting();
	tf.setFixedFrame(origin_frame);
	status.setOK();
	saveSettings();
});

originFrameBox.addEventListener("click", setOriginFrameList);

// Rendering

async function drawLines(relative, absolute, screenPixel){

	ctx.strokeStyle = "#eba834";
	ctx.lineWidth = screenPixel;
	ctx.beginPath();

	Object.keys(absolute).forEach(key => {

		let transform = absolute[key];
		if (!transform || !transform.translation) {
			return;
		}

		let point = view.fixedToScreen({
			x: transform.translation.x,
			y: transform.translation.y,
		});

		if(relative[key])
		{
			let parent = absolute[relative[key].parent];
			if(parent !== undefined){
	
				let parentpoint = view.fixedToScreen({
					x: parent.translation.x,
					y: parent.translation.y,
				});
	
				ctx.moveTo(point.x, point.y);
				ctx.lineTo(parentpoint.x, parentpoint.y);
			}
		}	
	});

	ctx.stroke();

}

async function drawText(absolute, screenPixel){
	ctx.lineJoin = 'round';
	ctx.miterLimit = 2;
	ctx.font = `${12 * screenPixel}px monospace`;
	ctx.textAlign = "center";
	ctx.textBaseline = "top";
	ctx.fillStyle = "white";

	ctx.strokeStyle = "#161B21";
	ctx.lineWidth = 5 * screenPixel;

	Object.keys(absolute).forEach(key => {

		let transform = absolute[key];
		if (!transform || !transform.translation) {
			return;
		}

		let point = view.fixedToScreen({
			x: transform.translation.x,
			y: transform.translation.y,
		});

		const labelY = point.y + 3 * screenPixel;
		ctx.strokeText(key, point.x, labelY);
		ctx.fillText(key, point.x, labelY);
	});
}

function getBasis(rotation, translation, axisLength) {
	const w = rotation.w;
	const x = rotation.x;
	const y = rotation.y;
	const z = rotation.z;

	const xx = x * x;
	const yy = y * y;
	const zz = z * z;
	const xy = x * y;
	const xz = x * z;
	const yz = y * z;
	const wx = w * x;
	const wy = w * y;
	const wz = w * z;

	// Compute rotation matrix columns inline
	const v1x = 1 - 2 * (yy + zz);
	const v1y = 2 * (xy + wz);
	const v1z = 2 * (xz - wy);
	const v2x = 2 * (xy - wz);
	const v2y = 1 - 2 * (xx + zz);
	const v2z = 2 * (yz + wx);

	// Cross product
	const v3x = v1y * v2z - v1z * v2y;
	const v3y = v1z * v2x - v1x * v2z;
	const v3z = v1x * v2y - v1y * v2x;

	// Project the origin in map coordinates, then draw the rotated axes in screen coordinates.
	const origin = view.fixedToScreen(translation);
	const vx = { x: origin.x + v1x * axisLength, y: origin.y - v1y * axisLength };
	const vy = { x: origin.x + v2x * axisLength, y: origin.y - v2y * axisLength };
	const vz = { x: origin.x + v3x * axisLength, y: origin.y - v3y * axisLength };

	// Store as flat structure for better cache locality
	return [origin, vx, vy, vz, v3z < 0];
}

function drawAxes(absolute, screenPixel) {
	const axisLength = 20 * screenPixel;
	
	const frame_keys = Object.keys(absolute);
	const vectors = [];

	for (let i = 0; i < frame_keys.length; i++) {
		const transform = absolute[frame_keys[i]];
		if (!transform || !transform.translation || !transform.rotation) {
			continue;
		}
		vectors.push(getBasis(transform.rotation, transform.translation, axisLength));
	}
	ctx.lineWidth = 2 * screenPixel;

	// Red X
	ctx.strokeStyle = "#E0000B";
	ctx.beginPath();
	for (let i = 0; i < vectors.length; i++) {
		const p = vectors[i];
		ctx.moveTo(p[0].x, p[0].y);
		ctx.lineTo(p[1].x, p[1].y);
	}
	ctx.stroke();

	// Green Y
	ctx.strokeStyle = "#29FF26";
	ctx.beginPath();
	for (let i = 0; i < vectors.length; i++) {
		const p = vectors[i];
		ctx.moveTo(p[0].x, p[0].y);
		ctx.lineTo(p[2].x, p[2].y);
	}
	ctx.stroke();

	// Blue +Z
	ctx.strokeStyle = "#0084ff";
	ctx.beginPath();
	for (let i = 0; i < vectors.length; i++) {
		const p = vectors[i];
		if (!p[4]) {
			ctx.moveTo(p[0].x, p[0].y);
			ctx.lineTo(p[3].x, p[3].y);
		}
	}
	ctx.stroke();

	// Dark blue -Z
	ctx.strokeStyle = "#0003c0";
	ctx.beginPath();
	for (let i = 0; i < vectors.length; i++) {
		const p = vectors[i];
		if (p[4]) {
			ctx.moveTo(p[0].x, p[0].y);
			ctx.lineTo(p[3].x, p[3].y);
		}
	}
	ctx.stroke();
}

const framesDiv = document.getElementById('{uniqueID}_frames');

let visibleRelativeKeys = new Set();
let visibleAbsoluteKeys = new Set();

async function drawFrames() {
	if (!canvas.isConnected) return;
	ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

	const relative = Object.fromEntries(
		[...visibleRelativeKeys].map(k => [k, tf.transforms[k]])
	);
	const absolute = Object.fromEntries(
		[...visibleAbsoluteKeys].map(k => [k, tf.absoluteTransforms[k]])
	);
	// Cancel browser magnification for the axes, strokes and labels.
	const screenPixel = 1 / (visualViewport?.scale || 1);

	if(linesCheckbox.checked)
		drawLines(relative, absolute, screenPixel);

	if(axesCheckbox.checked)
		drawAxes(absolute, screenPixel);

	if(namesCheckbox.checked)
		drawText(absolute, screenPixel);
}

function updateVisibility(){

	//check for new frames and precompute filters once a second

	visibleRelativeKeys.clear();
	visibleAbsoluteKeys.clear();

	Object.keys(tf.transforms).forEach(key => {
		const child = key;
		const parent = tf.transforms[key].parent;

		if(!frame_visibility.hasOwnProperty(child)){
			frame_visibility[child] = true;
		}

		if(!frame_visibility.hasOwnProperty(parent)){
			frame_visibility[parent] = true;
		}

		if (frame_visibility[child]) {
			visibleRelativeKeys.add(child);
			if(tf.absoluteTransforms.hasOwnProperty(child)){
				visibleAbsoluteKeys.add(child);
			}
		}
		if (frame_visibility[parent]) {
			visibleRelativeKeys.add(parent);
			if(tf.absoluteTransforms.hasOwnProperty(parent)){
				visibleAbsoluteKeys.add(parent);
			}
		}
	});	
}

function updateGUI(){

	updateVisibility();

	const eqSet = (xs, ys) => xs.size === ys.size && [...xs].every((x) => ys.has(x));

	let current_transforms = new Set();
	Object.keys(tf.transforms).forEach(child => {
		current_transforms.add(child);
		current_transforms.add(tf.transforms[child].parent);
	});

	if (!eqSet(prev_transforms, current_transforms)){
		grouped_frames = utilModule.groupStringsByPrefix(Array.from(current_transforms), 2);
		prev_transforms = current_transforms;
	}


	function getEntry(key) {
		const checkbox = document.createElement('input');
		checkbox.type = 'checkbox';
		checkbox.id = `{uniqueID}_${key}`;
		checkbox.checked = frame_visibility[key];
		checkbox.addEventListener('change', (event) => {
			frame_visibility[key] = event.target.checked;
			saveSettings();
			updateVisibility();
			drawFrames();
		});

		const frame = tf.transforms[key];
		const label = document.createElement('label');

		function addSpan(text, color) {
			const span = document.createElement('span');
			if (color) span.style.color = color;
			span.textContent = text;
			label.appendChild(span);
		}
		
		addSpan(` ${key} `, 'white');

		if(frame != undefined){
			addSpan(`← ${frame.parent} `, 'darkgray');
			addSpan('(', 'darkgray');
			addSpan(frame.translation.x.toFixed(2), '#ff6666');  // soft red
			addSpan(' ', null);
			addSpan(frame.translation.y.toFixed(2), '#66cc66');  // soft green
			addSpan(' ', null);
			addSpan(frame.translation.z.toFixed(2), '#9aacc3ff');  // light blue
			addSpan(')', 'darkgray');
		}else{
			addSpan('(origin)', 'darkgray');
		}

		const div = document.createElement('div');
		div.classList.add('tf_label');
		div.appendChild(checkbox);
		div.appendChild(label);
		return div;
	}

	framesDiv.innerHTML = '';
	for(let i = 0; i < grouped_frames.length; i++){
		const elementlist = grouped_frames[i];

		if(elementlist.length == 1){
			framesDiv.appendChild(getEntry(elementlist[0]));
		}else{
			const detailsElement = document.createElement("details");
			detailsElement.setAttribute("open", "open");
			detailsElement.classList.add("tf_details");

			const summaryElement = document.createElement("summary");
			summaryElement.classList.add("tf_summary");
			summaryElement.textContent = elementlist[0].replace(/_+$/, '');

			detailsElement.appendChild(summaryElement);
			detailsElement.appendChild(document.createElement('br'));
			for(let j = 1; j < elementlist.length; j++){
				detailsElement.appendChild(getEntry(elementlist[j]));
				detailsElement.appendChild(document.createElement('br'));
			}		  
			framesDiv.appendChild(detailsElement);
		}

		framesDiv.appendChild(document.createElement('br'));
	}
	drawFrames();
}

document.getElementById('{uniqueID}_enable_all').addEventListener('click',  async () => {
	for (const [key, value] of Object.entries(frame_visibility)) {
		frame_visibility[key] = true;
	}
	saveSettings();
	updateGUI();
});

document.getElementById('{uniqueID}_standard_only').addEventListener('click', async () => {
	const standard_frames = ["world", "earth", "map", "odom", "base_link", "base_footprint", "base_stabilized"];
	const hasStandardFrame = (str) => standard_frames.some(frame => str.includes(frame));

	for (const key of Object.keys(frame_visibility)) {
		const isOrigin = tf.transforms[key] === undefined;
		frame_visibility[key] = isOrigin || hasStandardFrame(key);
	}

	saveSettings();
	updateGUI();
});

document.getElementById('{uniqueID}_disable_all').addEventListener('click',  async () => {
	for (const [key, value] of Object.entries(frame_visibility)) {
		frame_visibility[key] = false;
	}
	saveSettings();
	updateGUI();
});

icon.addEventListener("click", () => {
	setOriginFrameList();
	updateGUI();
});

function resizeScreen(){
	const width = window.innerWidth;
	const height = window.innerHeight;
	if (!width || !height) return;
	const pixelRatio = window.devicePixelRatio || 1;
	const pixelWidth = Math.round(width * pixelRatio);
	const pixelHeight = Math.round(height * pixelRatio);
	if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
	if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
	// The canvas uses device pixels while map positions and label metrics use CSS pixels.
	ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
	drawFrames();
}

function refreshFrameLists() {
	const frames = tf.frame_list;
	if (frames.size === renderedFrameNames.size && [...frames].every(frame => renderedFrameNames.has(frame))) return;
	renderedFrameNames = new Set(frames);
	setOriginFrameList();
	updateGUI();
}

window.addEventListener("tf_changed", ()=>{
	refreshFrameLists();
	if (tf.frame_list.size) status.setOK();
	else status.setWarn("No TF data received yet.");
	drawFrames();
});

window.addEventListener("tf_fixed_frame_changed", ()=>{
	setOriginFrameList();
	drawFrames();
});

// Static frames may be received only once, including during widget startup.
setInterval(refreshFrameLists, 1000);

window.addEventListener("view_changed", drawFrames);
window.addEventListener('resize', resizeScreen);
window.addEventListener('orientationchange', resizeScreen);
visualViewport?.addEventListener("resize", drawFrames);
window.addEventListener("remove_widget", function removeTfViewportListener(event) {
	if (event.uniqueID !== "{uniqueID}") return;
	visualViewport?.removeEventListener("resize", drawFrames);
	window.removeEventListener("remove_widget", removeTfViewportListener);
});

refreshFrameLists();
resizeScreen();
setOriginFrameList();

console.log("TF Widget Loaded {uniqueID}")
