import { operatorProfile } from "./operator_workspace.js";

const operator = typeof window === "undefined" ? undefined : window.vizantiOperator;
const default_config = operator ? JSON.stringify(operator.settings) :
	(await import(`${base_url}/default_widget_config`)).default;
const storageKey = operator ? `vizanti:${base_url}:operator-view:${operator.settingsFile}` : "settings";
const legacyStorageKey = operator && `vizanti:${base_url}:operator-missions:${operator.settingsFile}`;

function restoreOperatorSettings(personal) {
	const profile = structuredClone(operator.settings);
	const stored = operatorProfile(operator.workspace.entries);
	const navbar = Array.isArray(stored?.navbar) ? stored.navbar : [];
	const missions = navbar.filter(widget => widget &&
		(widget.type === "waypoints" || widget.type === "survey") && /^operator_mission_\d+$/.test(widget.id));
	for (const { id, type } of missions) {
		profile.navbar.push({ id, type });
		profile[id] = stored[id] ?? {};
	}
	profile.operatorVehicleId = personal?.operatorVehicleId;
	profile.operatorTargetRadius = stored?.operatorTargetRadius;
	profile.operatorHiddenLayers = Array.isArray(stored?.operatorHiddenLayers)
		? stored.operatorHiddenLayers.filter(id => typeof id === "string") : [];
	profile.operatorGridLines = Object.fromEntries(profile.navbar
		.filter(({ id, type }) => type === "grid" && typeof stored?.operatorGridLines?.[id] === "boolean")
		.map(({ id }) => [id, stored.operatorGridLines[id]]));
	profile.operatorChartLayers = Object.fromEntries(profile.navbar.filter(widget => widget.type === "satelite")
		.map(({ id }) => [id, stored?.operatorChartLayers?.[id] ?? {}]));
	for (const [id, layers] of Object.entries(profile.operatorChartLayers)) {
		profile[id].openseamap_layers = { ...profile[id].openseamap_layers, ...layers };
	}
	if (personal?.view) profile.view = personal.view;
	return profile;
}

function writeSettings(settings) {
	if (!operator) {
		localStorage.setItem(storageKey, JSON.stringify(settings));
		return;
	}
	try {
		localStorage.setItem(storageKey, JSON.stringify({ view: settings.view, operatorVehicleId: settings.operatorVehicleId }));
	} catch { /* Optional personal preferences. */ }
	operator.saveWorkspace?.();
}

export function saveJsonToFile(data, filename) {
	const jsonData = JSON.stringify(data, null, 2);
	const blob = new Blob([jsonData], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
  
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
  
	URL.revokeObjectURL(url);
}

export class Settings {

	constructor() {
		if (operator) {
			let personal;
			try {
				personal = JSON.parse(localStorage.getItem(storageKey) ?? localStorage.getItem(legacyStorageKey));
			} catch { /* Optional personal preferences. */ }
			this.fromJSON(JSON.stringify(restoreOperatorSettings(personal)));
		} else if (localStorage.hasOwnProperty(storageKey)) {
			this.fromJSON(localStorage.getItem(storageKey));
		} else {
			this.fromJSON(default_config);
		}

		Object.defineProperties(this, {
			_saveTimeout: { value: null, writable: true, enumerable: false },
			_savePending: { value: false, writable: true, enumerable: false },
		});

		if (typeof window !== "undefined") {
			window.addEventListener("pagehide", () => this.flush());
		}
	}

	fromJSON(settings_object) {
		const storedSettings = JSON.parse(settings_object);
		if (!storedSettings || Array.isArray(storedSettings) || typeof storedSettings !== "object") {
			throw new TypeError("Settings must be a JSON object.");
		}

		// A settings import represents a complete application state. Remove all
		// existing persistent keys so stale widgets cannot survive an import.
		for (const key of Object.keys(this)) {
			delete this[key];
		}
		Object.assign(this, storedSettings);
	}

	resetToDefault() {
		this.fromJSON(default_config);
		this.flush();
	}

	save() {
		if (!this._saveTimeout) {
			writeSettings(this);
			this._saveTimeout = setTimeout(() => {
				this._saveTimeout = null;

				if (this._savePending) {
					this._savePending = false;
					this.save();
				}
			}, 400);
		} else {
			this._savePending = true;
		}
	}

	flush() {
		if (this._saveTimeout !== null) {
			clearTimeout(this._saveTimeout);
			this._saveTimeout = null;
		}
		this._savePending = false;
		writeSettings(this);
	}
}

export let settings = new Settings();
