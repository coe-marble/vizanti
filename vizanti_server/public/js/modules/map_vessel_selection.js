import { isTouchTap } from "./input_gestures.js";
import { view } from "./view.js";

const layers = new Set();
const hitRadius = 16;
const dragThreshold = 8;
const map = document.getElementById("view_container");
let selection;
let panel;
let displayedVessel;
let press;

export function mapVesselAtPoint(x, y) {
	let hit;
	let nearest = hitRadius;
	for (const layer of layers) {
		for (const marker of layer.markers) {
			const distance = Math.hypot(marker.x - x, marker.y - y);
			if (distance > nearest) continue;
			nearest = distance;
			hit = { layer, id: marker.id };
		}
	}
	return hit;
}

function select(next) {
	const previous = selection;
	selection = next;
	displayedVessel = undefined;
	previous?.layer.onSelectionChange();
	if (next?.layer !== previous?.layer) next?.layer.onSelectionChange();
	if (!selection && panel) panel.hidden = true;
}

function createPanel() {
	const element = document.createElement("section");
	element.className = "map-object-details inputelement";
	element.setAttribute("aria-labelledby", "map_vessel_details_title");
	element.setAttribute("data-preserve-vehicle-selection", "");
	element.innerHTML = `
		<header>
			<strong id="map_vessel_details_title"></strong>
			<button type="button" class="map-object-details-close" aria-label="Close vessel details">×</button>
		</header>
		<dl></dl>
		<button type="button" data-set-target hidden>Set Target</button>`;
	element.querySelector("button").addEventListener("click", () => select(undefined));
	element.querySelector("[data-set-target]").addEventListener("click", () => {
		const selected = selection;
		selected?.layer.setTarget?.(() => selected.layer.getVessel(selected.id));
	});
	element.addEventListener("mousedown", event => event.stopPropagation());
	element.addEventListener("touchstart", event => event.stopPropagation());
	element.addEventListener("pointerup", event => event.stopPropagation());
	map.appendChild(element);
	return element;
}

function refreshSelection() {
	if (!selection) return;
	const vessel = selection.layer.getVessel(selection.id);
	if (!vessel) {
		select(undefined);
		return;
	}
	if (vessel === displayedVessel) return;
	displayedVessel = vessel;
	panel ??= createPanel();
	panel.querySelector("strong").textContent = vessel.name;
	panel.querySelector("[data-set-target]").hidden = !selection.layer.setTarget;
	const fields = [
		...(vessel.details ?? []),
		["Latitude", vessel.latitude.toFixed(5)],
		["Longitude", vessel.longitude.toFixed(5)],
		["Heading", Number.isFinite(vessel.headingDegrees) ? `${vessel.headingDegrees}°` : ""],
		["Course", Number.isFinite(vessel.courseDegrees) ? `${vessel.courseDegrees}°` : ""],
		["Speed", Number.isFinite(vessel.speedKnots) ? `${vessel.speedKnots.toFixed(1)} kn` : ""],
	];
	const list = panel.querySelector("dl");
	list.replaceChildren();
	for (const [label, value] of fields) {
		if (value == null || value === "") continue;
		const term = document.createElement("dt");
		const description = document.createElement("dd");
		term.textContent = label;
		description.textContent = value;
		list.append(term, description);
	}
	panel.hidden = false;
	panel.style.left = `${Math.max(8, Math.min(selection.x + 16, window.innerWidth - panel.offsetWidth - 8))}px`;
	panel.style.top = `${Math.max(8, Math.min(selection.y + 16, window.innerHeight - panel.offsetHeight - 8))}px`;
}

// Each source supplies visible marker positions and current details for its
// own IDs. Selection and hit testing are shared across all vessel layers.
export function registerMapVesselLayer({ getVessel, onSelectionChange, setTarget }) {
	const layer = { getVessel, onSelectionChange, setTarget, markers: [] };
	layers.add(layer);
	return {
		updateMarkers(markers) {
			layer.markers = markers;
			if (selection?.layer === layer) refreshSelection();
		},
		isSelected(id) {
			return selection?.layer === layer && selection.id === id;
		},
		remove() {
			layers.delete(layer);
			if (selection?.layer === layer) select(undefined);
		},
	};
}

document.addEventListener("pointerdown", event => {
	press = undefined;
	if (!event.isPrimary || event.button !== 0 || !layers.size) return;
	if (panel?.contains(event.target)) return;
	if (!map.contains(event.target) || event.target.closest(".inputelement")) {
		if (selection) select(undefined);
		return;
	}
	press = { id: event.pointerId, x: event.clientX, y: event.clientY };
}, true);

function movedBeyondTap(event) {
	return Math.hypot(event.clientX - press.x, event.clientY - press.y) > dragThreshold;
}

document.addEventListener("pointermove", event => {
	if (press?.id === event.pointerId && movedBeyondTap(event)) press = undefined;
}, true);

document.addEventListener("pointercancel", event => {
	if (press?.id === event.pointerId) press = undefined;
}, true);

map.addEventListener("pointerup", event => {
	if (press?.id !== event.pointerId) return;
	const tap = !movedBeyondTap(event) && (event.pointerType !== "touch" || isTouchTap(event));
	press = undefined;
	if (!tap || !view.input_movement || event.target.closest(".inputelement")) return;
	const hit = mapVesselAtPoint(event.clientX, event.clientY);
	if (!hit) {
		if (selection) select(undefined);
		return;
	}
	select({ ...hit, x: event.clientX, y: event.clientY });
	refreshSelection();
	// A vessel above a chart symbol owns the tap.
	event.stopPropagation();
}, true);

document.addEventListener("keydown", event => {
	if (event.key === "Escape" && selection) select(undefined);
});
