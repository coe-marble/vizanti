const unsavedActivity = new Map();
const serverSession = document.body.dataset.vehicleActivitySession ?? "";
const operator = window.vizantiOperator;
const storagePrefix = operator ? `vizanti:${base_url}:operator-activity:${operator.settingsFile}`
	: `vizanti:${base_url}:vehicle-activity`;
const storageSessionKey = `${storagePrefix}:session`;

try {
	localStorage.setItem(storageSessionKey, serverSession);
} catch {
	// Logging can continue in memory when the browser blocks storage.
}

export function getVehicleActivity(vehicleId) {
	if (unsavedActivity.has(vehicleId)) return unsavedActivity.get(vehicleId);
	try {
		const saved = JSON.parse(localStorage.getItem(`${storagePrefix}:vehicle:${vehicleId}`));
		// A browser refresh keeps the current server's log. A server restart starts a new log.
		if (saved?.session === serverSession && Array.isArray(saved.entries)) return saved.entries;
	} catch {
		// A blocked storage backend or unreadable record should leave the log usable.
	}
	return [];
}

export function recordVehicleActivity(vehicleId, message, metadata = {}) {
	if (!vehicleId) return;
	if (operator && !metadata.key) {
		metadata = { key: "activityUpdate" };
		message = operator.t(metadata.key);
	}
	const history = getVehicleActivity(vehicleId);
	const entries = [...history.slice(-99), { ...metadata, stamp: new Date().toISOString(), message }];
	unsavedActivity.set(vehicleId, entries);
	try {
		// A tab left open across a server restart must not overwrite the new session's history.
		if (localStorage.getItem(storageSessionKey) === serverSession) {
			localStorage.setItem(
				`${storagePrefix}:vehicle:${vehicleId}`,
				JSON.stringify({ session: serverSession, entries }),
			);
			unsavedActivity.delete(vehicleId);
		}
	} catch {
		// Keep any entries that could not be saved in the current page.
	}
	window.dispatchEvent(new CustomEvent("vehicle_activity", { detail: vehicleId }));
}
