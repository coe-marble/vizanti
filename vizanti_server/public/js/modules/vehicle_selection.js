import { isTouchInput, isTouchTap } from "./input_gestures.js";

// The currently targeted vehicle for vehicle-scoped ROS interactions.
// This is intentionally session-only: it represents the operator's current
// selection, rather than a dashboard setting.
export let selectedVehicle = null;
const registeredVehicles = new Map();

function emitSelectionChanged() {
	window.dispatchEvent(new CustomEvent("vehicle_selection_changed", {
		detail: selectedVehicle,
	}));
}

export function selectVehicle(vehicle) {
	if (!vehicle || typeof vehicle.namespace !== "string") {
		throw new TypeError("A selected vehicle must provide a ROS namespace.");
	}

	selectedVehicle = Object.freeze({ ...vehicle });
	emitSelectionChanged();
}

export function clearSelectedVehicle() {
	if (selectedVehicle === null) {
		return;
	}

	selectedVehicle = null;
	emitSelectionChanged();
}

export function getSelectedVehicle() {
	return selectedVehicle;
}

export function registerVehicle(vehicle) {
	if (!vehicle || typeof vehicle.id !== "string" || typeof vehicle.namespace !== "string") {
		throw new TypeError("A registered vehicle must provide an id and ROS namespace.");
	}

	registeredVehicles.set(vehicle.id, Object.freeze({ ...vehicle }));
	window.dispatchEvent(new CustomEvent("vehicle_registry_changed", {
		detail: registeredVehicles.get(vehicle.id),
	}));
}

export function getRegisteredVehicles() {
	for (const id of registeredVehicles.keys()) {
		if (!document.getElementById(`${id}_icon`)) {
			registeredVehicles.delete(id);
		}
	}

	return [...registeredVehicles.values()].sort((first, second) =>
		first.name.localeCompare(second.name),
	);
}

function isRobotModelIcon(target) {
	return [...registeredVehicles.keys()].some((id) =>
		target && typeof target.closest === "function" && target.closest(`#${id}_icon`));
}

function clearOnAppInteraction(event) {
	const map = document.getElementById("view_container");
	const inMap = map && event.target && map.contains(event.target);
	if (inMap && event.button === 2) {
		return;
	}
	// Choosing a destination command belongs to the current robot interaction.
	if (event.target && typeof event.target.closest === "function"
		&& event.target.closest("[data-preserve-vehicle-selection]")) {
		return;
	}
	if (isRobotModelIcon(event.target)) {
		return;
	}
	clearSelectedVehicle();
}

if (typeof document !== "undefined") {
	document.addEventListener("mousedown", event => {
		if (!isTouchInput(event)) clearOnAppInteraction(event);
	}, true);
	// A touch hold opens the map menu with the current vehicle still selected.
	document.addEventListener("pointerup", event => {
		if (isTouchTap(event)) clearOnAppInteraction(event);
	}, true);
}
