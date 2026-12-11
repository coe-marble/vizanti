const missionIdPattern = /^operator_mission_\d+$/;
const missionFields = [
	"operator_vehicle_id", "fixed_frame", "mission_georeference", "mission_visible", "mission_name",
	"points", "margin", "start_closest", "polygon", "survey_endpoints_explicit", "start_marker",
	"end_marker", "spacing", "angle", "turnaround", "crosshatch", "direct_transit",
];

function missionSettings(value) {
	return Object.fromEntries(missionFields.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
}

function sharedEntries(settings, language) {
	const entries = {};
	if (language) entries.language = language;
	if (Number.isFinite(settings.operatorTargetRadius)) entries.radius = settings.operatorTargetRadius;
	for (const { id, type } of settings.navbar ?? []) {
		if ((type === "waypoints" || type === "survey") && missionIdPattern.test(id)) {
			entries[`mission:${id}`] = { type, settings: missionSettings(settings[id] ?? {}) };
		}
	}
	for (const id of settings.operatorHiddenLayers ?? []) entries[`layer:${id}`] = false;
	for (const [id, visible] of Object.entries(settings.operatorGridLines ?? {})) {
		entries[`grid:${id}`] = visible;
	}
	for (const [id, layers] of Object.entries(settings.operatorChartLayers ?? {})) {
		for (const [name, value] of Object.entries(layers)) entries[`chart:${id}:${name}`] = value;
	}
	return entries;
}

export function operatorProfile(entries) {
	const profile = {
		navbar: [], operatorTargetRadius: entries.radius, operatorHiddenLayers: [],
		operatorGridLines: {}, operatorChartLayers: {},
	};
	for (const [key, value] of Object.entries(entries)) {
		const [kind, id, layer] = key.split(":");
		switch (kind) {
			case "mission":
				profile.navbar.push({ id, type: value.type });
				profile[id] = missionSettings(value.settings);
				break;
			case "layer":
				if (value === false) profile.operatorHiddenLayers.push(id);
				break;
			case "grid":
				profile.operatorGridLines[id] = value;
				break;
			case "chart":
				(profile.operatorChartLayers[id] ??= {})[layer] = value;
				break;
		}
	}
	profile.navbar.sort((first, second) => Number(first.id.split("_").at(-1)) - Number(second.id.split("_").at(-1)));
	return profile;
}

function sameValue(first, second) {
	if (first === second) return true;
	if (first == null || second == null || typeof first !== "object" || typeof second !== "object") return false;
	const keys = Object.keys(first);
	return keys.length === Object.keys(second).length && keys.every(key => sameValue(first[key], second[key]));
}

export function createOperatorWorkspace(initial, getLanguage, showStatus) {
	const address = `${base_url}/api/operator/workspace`;
	const selected = initial.selected;
	let baseline = initial.entries;
	let published;
	let layoutVersion = initial.layoutVersion;
	let needsLayoutRefresh = false;
	const conflicts = new Set();
	let runningSync;
	let savingTimer;
	let flush;
	let lastInteraction = performance.now();
	const pointers = new Set();
	const editingMissions = new Set();
	const navigationRuns = new Set();
	const editable = "textarea, input:not([type=checkbox],[type=radio]), [contenteditable=true]";

	async function request(update) {
		const body = update && JSON.stringify({ selected, ...update });
		const response = await fetch(address, update ? {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body,
			keepalive: new Blob([body]).size < 60000,
		} : { cache: "no-cache" });
		const snapshot = await response.json();
		if (response.status === 409) return snapshot;
		if (!response.ok) throw new Error(snapshot.error || "workspaceUnavailable");
		return snapshot;
	}

	async function adoptLegacySettings() {
		if (!initial.pristine) return;
		let legacy;
		try {
			legacy = JSON.parse(localStorage.getItem(`vizanti:${base_url}:operator-missions:${selected}`));
		} catch { return; }
		if (!legacy) return;
		const entries = sharedEntries(legacy);
		if (Object.keys(entries).length === 0) return;
		const changes = Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, { before: null, value }]));
		const snapshot = await request({ initialize: true, changes });
		baseline = snapshot.entries;
		if (snapshot.selected !== selected) window.location.reload();
	}

	function bind(settings, applyEntry, layout) {
		const capture = () => JSON.parse(JSON.stringify(sharedEntries(settings, getLanguage())));
		published = capture();
		document.addEventListener("pointerdown", event => pointers.add(event.pointerId), true);
		for (const name of ["pointerup", "pointercancel"]) {
			window.addEventListener(name, event => {
				pointers.delete(event.pointerId);
				lastInteraction = performance.now();
			}, true);
		}
		window.addEventListener("blur", () => pointers.clear());
		for (const name of ["input", "keydown", "wheel"]) {
			document.addEventListener(name, () => { lastInteraction = performance.now(); }, true);
		}

		function canApply(key, value) {
			const [kind, id] = key.split(":");
			const focused = document.activeElement;
			if (kind === "mission") {
				if (editingMissions.has(id) || (focused?.matches(editable)
					&& document.getElementById(`${id}_modal`)?.contains(focused))) return false;
				if (value === undefined && [...navigationRuns].some(run => run.missionId === id)) return false;
			}
			if (kind === "language" && focused?.matches(editable)) return false;
			return kind !== "radius" || focused?.id !== "operator-target-radius";
		}

		async function checkLayout(snapshot) {
			if (snapshot.selected !== selected) return true;
			if (snapshot.layoutVersion === layoutVersion) return false;
			const response = await fetch(`${base_url}/api/operator/layout`, { cache: "no-cache" });
			if (!response.ok) return false;
			const updated = await response.json();
			if (updated.selected !== selected || !["settings", "vehicles", "fixedFrame"]
				.every(key => sameValue(layout[key], updated[key]))) return true;
			// A file can be saved again with identical settings.
			layoutVersion = updated.workspace.layoutVersion;
			return false;
		}

		async function synchronize(poll) {
			try {
				const current = capture();
				const changes = {};
				for (const key of new Set([...Object.keys(published), ...Object.keys(current)])) {
					if (!conflicts.has(key) && !sameValue(published[key], current[key])) {
						changes[key] = { before: baseline[key] ?? null, value: current[key] ?? null };
					}
				}
				const hasChanges = Object.keys(changes).length > 0;
				if (!hasChanges && !poll) return true;
				const snapshot = await request(hasChanges ? { changes } : undefined);
				let pendingChanges = false;
				if (snapshot.selected === selected) {
					for (const [key, { value }] of Object.entries(changes)) {
						if (snapshot.conflicts?.includes(key)) {
							conflicts.add(key);
							continue;
						}
						if (value === null) delete baseline[key];
						else baseline[key] = value;
					}
					published = current;
					const live = capture();
					const applied = [];
					for (const key of new Set([...Object.keys(baseline), ...Object.keys(snapshot.entries), ...conflicts])) {
						const value = snapshot.entries[key];
						if (sameValue(baseline[key], value) && !conflicts.has(key)) continue;
						if (!sameValue(current[key], live[key]) || !canApply(key, value)
							|| !applyEntry(key, structuredClone(value))) {
							pendingChanges = true;
							continue;
						}
						conflicts.delete(key);
						if (value === undefined) delete baseline[key];
						else baseline[key] = value;
						applied.push(key);
					}
					if (applied.length) {
						// Received changes must not be sent back as local edits.
						const hydrated = capture();
						for (const key of applied) {
							if (hydrated[key] === undefined) delete published[key];
							else published[key] = hydrated[key];
						}
					}
				}
				needsLayoutRefresh = await checkLayout(snapshot);
				showStatus(conflicts.size ? "workspaceConflict" : pendingChanges || needsLayoutRefresh ? "workspaceChanged" : "");
				// A different source layout replaces the widget configuration and its live ROS connections.
				if (needsLayoutRefresh && !pointers.size && !editingMissions.size && !navigationRuns.size
					&& performance.now() - lastInteraction > 1200
					&& !document.activeElement?.matches(editable) && sameValue(published, capture())) {
					window.location.reload();
				}
				return snapshot.selected === selected;
			} catch (error) {
				console.error(error);
				showStatus("workspaceUnavailable");
				return false;
			}
		}

		function sync(poll = false) {
			runningSync ??= synchronize(poll).finally(() => { runningSync = undefined; });
			return runningSync;
		}
		flush = async () => {
			await runningSync;
			return sync();
		};
		const schedule = () => {
			if (savingTimer !== undefined) return;
			savingTimer = setTimeout(() => {
				savingTimer = undefined;
				void sync();
			}, 150);
		};
		window.addEventListener("operator_language_changed", schedule);
		window.addEventListener("pagehide", () => { void sync(); });
		setInterval(() => { void sync(true); }, 1500);
		return schedule;
	}

	return {
		adoptLegacySettings,
		bind,
		get entries() { return baseline; },
		setMissionEditing(id, editing) {
			if (editing) editingMissions.add(id);
			else editingMissions.delete(id);
		},
		setNavigationActive(run, active) {
			if (active) navigationRuns.add(run);
			else navigationRuns.delete(run);
		},
		watchSelection() {
			setInterval(async () => {
				try {
					const snapshot = await request();
					if (snapshot.selected !== selected || snapshot.layoutVersion !== initial.layoutVersion) window.location.reload();
				} catch (error) {
					console.error(error);
				}
			}, 1500);
		},
		async select(filename) {
			if (flush && !await flush()) throw new Error("workspaceUnavailable");
			await request({ select: filename });
			window.location.reload();
		},
		async reserveMission() {
			const { id } = await request({ reserveMission: true });
			return id;
		},
	};
}
