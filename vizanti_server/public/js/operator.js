import { defaultMissionName, operatorLocale, operatorText, setOperatorLocale, translateOperatorContent } from "./modules/operator_i18n.js";
import { createOperatorVisibility } from "./modules/operator_visibility.js";
import { createOperatorWorkspace } from "./modules/operator_workspace.js";
import { initializeFullscreenControl } from "./modules/toolbar_controls.js";

const pageStatus = document.getElementById("operator-page-status");
let pageStatusKey = "loading";
function showStatus(key) {
	pageStatusKey = key;
	pageStatus.textContent = operatorText(key);
}
const language = document.getElementById("operator-language");
language.value = operatorLocale();
language.addEventListener("change", () => setOperatorLocale(language.value));
window.addEventListener("operator_language_changed", () => {
	document.title = operatorText("operatorTitle");
	pageStatus.textContent = operatorText(pageStatusKey);
});
setOperatorLocale(operatorLocale());

const options = document.getElementById("operator-options");
document.getElementById("operator-options-button").addEventListener("click", () => options.showModal());
const updateFullscreen = initializeFullscreenControl(
	document.getElementById("operator-fullscreen-toggle"),
	document.getElementById("operator-fullscreen-status"),
	operatorText,
);
window.addEventListener("operator_language_changed", updateFullscreen);

const missionMenu = document.getElementById("operator-mission-menu");
const missionButton = document.getElementById("operator-add-mission");
function setMissionMenuOpen(open) {
	missionMenu.hidden = !open;
	missionButton.setAttribute("aria-expanded", String(open));
}
missionButton.addEventListener("click", () => setMissionMenuOpen(missionMenu.hidden));
document.addEventListener("click", event => {
	if (!missionMenu.hidden && !event.target.closest("#operator-mission-controls")) setMissionMenuOpen(false);
});
document.addEventListener("keydown", event => {
	if (event.key !== "Escape" || missionMenu.hidden) return;
	setMissionMenuOpen(false);
	missionButton.focus();
});

function caption(element, key, preserveIcon = false) {
	if (preserveIcon) {
		for (const node of [...element.childNodes]) if (node.nodeType === Node.TEXT_NODE) node.remove();
		const label = document.createElement("span");
		element.append(label);
		element = label;
	}
	element.dataset.i18n = key;
	element.textContent = operatorText(key);
}

let vehicleChoiceGroup = 0;
function vehicleChoices(vehicles, selectedId, onChange) {
	const options = document.createElement("fieldset");
	options.className = "operator-vehicle-choices";
	const legend = document.createElement("legend");
	caption(legend, "vehicle");
	options.append(legend);
	const name = `operator-vehicle-choice-${vehicleChoiceGroup++}`;
	for (const vehicle of vehicles) {
		const label = document.createElement("label");
		const input = document.createElement("input");
		input.type = "radio";
		input.name = name;
		input.value = vehicle.id;
		input.checked = vehicle.id === selectedId;
		input.addEventListener("change", () => onChange(vehicle.id));
		label.append(input, vehicle.name);
		options.append(label);
	}
	return options;
}

function bindMission(vehicles, id, type, vehicleId, assignVehicle) {
	const inner = document.getElementById(`${id}_modal`).querySelector(".modal_inner");
	const legacy = document.createElement("div");
	legacy.hidden = true;
	legacy.append(...inner.childNodes);
	const heading = document.createElement("h3");
	caption(heading, type);
	const status = legacy.querySelector(`#${id}_status`);
	const controls = document.createElement("div");
	controls.className = "operator-mission-options";
	controls.append(vehicleChoices(vehicles.values(), vehicleId, assignVehicle));

	const fields = type === "survey"
		? { mission_name: "missionName", spacing: "spacing", angle: "angle", turnaround: "turnaround", directtransit: "directTransit", crosshatch: "crosshatch" }
		: { mission_name: "missionName", margin: "margin", startclosest: "startClosest" };
	for (const [fieldId, key] of Object.entries(fields)) {
		const input = legacy.querySelector(`#${id}_${fieldId}`);
		const wrapper = document.createElement("label");
		const fieldLabel = document.createElement("span");
		caption(fieldLabel, key);
		wrapper.append(fieldLabel, input);
		controls.append(wrapper);
	}
	const actions = document.createElement("div");
	actions.className = "operator-mission-buttons";
	for (const [buttonId, key] of [
		[type === "survey" ? "reset_endpoints" : "flip", type === "survey" ? "resetEndpoints" : "reverse"],
		["delete", type === "survey" ? "clearSurvey" : "clearWaypoints"], ["remove", "removeMission"],
	]) {
		const button = legacy.querySelector(`#${id}_${buttonId}`);
		caption(button, key);
		actions.append(button);
	}
	inner.replaceChildren(heading, status, controls, actions, legacy);

	for (const [itemId, key] of [
		["sendAction", "start"], ["stopAction", "stop"], ["editXY", "edit"], ["focus", "focus"], ["config", "settings"],
	]) caption(document.getElementById(`${id}_${itemId}`), key, true);
	document.getElementById(`${id}_editZ`).hidden = true;
	return vehicleId => {
		for (const input of controls.querySelectorAll("input[type=radio]")) {
			input.checked = input.value === vehicleId;
		}
	};
}

async function start(layout, workspace) {
	const vehicles = new Map(layout.vehicles.map(vehicle => [vehicle.id, vehicle]));
	const sharedMissions = new Map();
	window.vizantiOperator = {
		settings: layout.settings, settingsFile: layout.selected, vehicles, workspace,
		t: operatorText, locale: operatorLocale,
		defaultMissionName,
		vehicleChoices,
		bindMission: (...args) => bindMission(vehicles, ...args),
		registerSharedMission(id, update) {
			sharedMissions.set(id, update);
			return () => sharedMissions.delete(id);
		},
		targetRadius: () => settings.operatorTargetRadius,
		selectedVehicleId: () => settings.operatorVehicleId,
	};
	const [{ settings }, { endpointService }, selection] = await Promise.all([
		import("./modules/persistent.js"), import("./modules/endpoint_service.js"), import("./modules/vehicle_selection.js"),
	]);
	Object.assign(window.vizantiOperator, createOperatorVisibility(settings, vehicles, options));
	const tf = endpointService.getTf();
	tf.setFixedFrame(layout.fixedFrame);
	const initialVehicle = vehicles.has(settings.operatorVehicleId) ? settings.operatorVehicleId : layout.vehicles[0].id;
	settings.operatorVehicleId = initialVehicle;
	function syncVehicle() {
		const vehicleId = settings.operatorVehicleId ?? initialVehicle;
		const vehicle = selection.getRegisteredVehicles().find(entry => entry.id === vehicleId);
		if (vehicle && selection.getSelectedVehicle()?.id !== vehicle.id) selection.selectVehicle(vehicle);
	}
	window.addEventListener("vehicle_selection_changed", event => {
		if (!vehicles.has(event.detail?.id)) return;
		if (settings.operatorVehicleId === event.detail.id) return;
		settings.operatorVehicleId = event.detail.id;
		settings.save();
	});
	window.addEventListener("vehicle_registry_changed", syncVehicle);

	const radius = document.getElementById("operator-target-radius");
	document.getElementById("operator-radius-control").hidden = false;
	radius.value = settings.operatorTargetRadius ?? 50;
	settings.operatorTargetRadius = radius.valueAsNumber;
	function applySharedEntry(key, value) {
		const operator = window.vizantiOperator;
		const [kind, id, layer] = key.split(":");
		switch (kind) {
			case "mission": {
				if (!operator.mountSharedMission) return false;
				if (!value) {
					const event = new Event("remove_widget");
					event.uniqueID = id;
					event.remote = true;
					window.dispatchEvent(event);
				} else if (!Object.hasOwn(settings, id)) {
					operator.mountSharedMission(id, value);
				} else {
					const update = sharedMissions.get(id);
					if (!update) return false;
					settings[id] = value.settings;
					update(value.settings);
					operator.refreshMissionVisibility();
				}
				break;
			}
			case "language":
				setOperatorLocale(value ?? "en");
				language.value = operatorLocale();
				break;
			case "radius":
				settings.operatorTargetRadius = value ?? 50;
				radius.value = settings.operatorTargetRadius;
				break;
			case "grid":
			case "layer":
				operator.applySharedVisibility(kind, id, value);
				break;
			case "chart": {
				const overrides = settings.operatorChartLayers[id] ??= {};
				if (value === undefined) delete overrides[layer];
				else overrides[layer] = value;
				window.dispatchEvent(new CustomEvent("operator_chart_layer_changed", { detail: { id, layer, value } }));
				break;
			}
		}
		return true;
	}
	window.vizantiOperator.saveWorkspace = workspace.bind(settings, applySharedEntry, layout);
	radius.addEventListener("change", () => {
		if (!radius.checkValidity() || !Number.isFinite(radius.valueAsNumber)) {
			radius.value = settings.operatorTargetRadius;
			return;
		}
		settings.operatorTargetRadius = radius.valueAsNumber;
		settings.save();
	});
	for (const [buttonId, type] of [["operator-add-waypoints", "waypoints"], ["operator-add-survey", "survey"]]) {
		const button = document.getElementById(buttonId);
		button.addEventListener("click", async () => {
			setMissionMenuOpen(false);
			missionButton.disabled = true;
			try {
				const vehicleId = settings.operatorVehicleId ?? initialVehicle;
				const missionId = await workspace.reserveMission();
				if (!missionId) return;
				const event = new Event("add_widget");
				event.widget_type = type;
				event.container_target = "icon_container";
				event.vehicleId = vehicleId;
				event.missionId = missionId;
				window.dispatchEvent(event);
			} catch (error) {
				console.error(error);
				showStatus("workspaceUnavailable");
			} finally {
				missionButton.disabled = false;
				missionButton.focus();
			}
		});
	}
	window.addEventListener("operator_widgets_ready", () => { missionButton.disabled = false; }, { once: true });
	document.getElementById("operator-mission-controls").hidden = false;
	const header = document.getElementById("operator-header");
	const bar = document.getElementById("icon_bar");
	bar.hidden = false;
	const resize = new ResizeObserver(() => {
		document.documentElement.style.setProperty("--operator-header-height", `${header.offsetHeight}px`);
		document.documentElement.style.setProperty("--vizanti-toolbar-height", `${header.offsetHeight + bar.offsetHeight}px`);
	});
	resize.observe(header);
	resize.observe(bar);
	await import("./main.js");
}

async function load() {
	try {
		const response = await fetch(`${base_url}/api/operator/layout`);
		const layout = await response.json();
		const workspace = createOperatorWorkspace(layout.workspace, operatorLocale, showStatus);
		const selector = document.getElementById("operator-settings");
		const files = layout.files ?? [];
		for (const filename of files) selector.add(new Option(filename, filename));
		document.getElementById("settings-control").hidden = files.length === 0;
		selector.value = layout.selected ?? "";
		selector.addEventListener("change", async () => {
			selector.disabled = true;
			try {
				await workspace.select(selector.value);
			} catch (error) {
				console.error(error);
				selector.value = layout.selected ?? "";
				showStatus("workspaceUnavailable");
			} finally {
				selector.disabled = false;
			}
		});
		if (!response.ok) {
			pageStatusKey = layout.error ?? "layoutUnavailable";
			workspace.watchSelection();
		} else if (!layout.vehicles.length) {
			pageStatusKey = files.length ? "noVehicles" : "noSettings";
			workspace.watchSelection();
		} else {
			await workspace.adoptLegacySettings();
			setOperatorLocale(workspace.entries.language ?? "en");
			language.value = operatorLocale();
			await start(layout, workspace);
			pageStatusKey = "";
		}
	} catch (error) {
		console.error(error);
		pageStatusKey = "layoutUnavailable";
	}
	pageStatus.textContent = operatorText(pageStatusKey);
	translateOperatorContent();
}

void load();
