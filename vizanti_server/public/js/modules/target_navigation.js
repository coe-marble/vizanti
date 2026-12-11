import { endpointService } from "./endpoint_service.js";
import { getRegisteredVehicles, getSelectedVehicle } from "./vehicle_selection.js";
import { recordVehicleActivity } from "./vehicle_activity.js";

const actionType = "marble_ros2_interfaces/action/NavigateToTarget";
const activeActions = new Map();
let dialog;
let readTarget;

function recordActivity(run, message) {
	run.activity = message;
	recordVehicleActivity(run.vehicleId, message);
	if (dialog.open && dialog.querySelector("select[name=vehicle]").value === run.vehicleId) {
		dialog.querySelector("[role=status]").textContent = message;
	}
}

function vehicleConfiguration(vehicleId) {
	const vehicle = getRegisteredVehicles().find(entry => entry.id === vehicleId);
	const adapter = vehicle?.adapterConfiguration;
	if (adapter?.adapterId !== "ros2") return null;
	return endpointService.createManualConfiguration({
		adapterId: adapter.adapterId,
		adapterValues: adapter.values,
		endpointType: "action",
		address: "navigate_to_target",
		endpointValues: { actionType },
	});
}

function updateControls() {
	const vehicleId = dialog.querySelector("select[name=vehicle]").value;
	const configuration = vehicleConfiguration(vehicleId);
	const active = configuration && activeActions.get(configuration.endpoint.action);
	const status = dialog.querySelector("[role=status]");
	if (active?.activity && active.vehicleId === vehicleId && !status.textContent) status.textContent = active.activity;
	dialog.querySelector("button[type=submit]").disabled = !configuration || Boolean(active);
	const cancel = dialog.querySelector("[data-cancel]");
	cancel.hidden = !active || active.vehicleId !== vehicleId;
	cancel.disabled = !active?.handle || active.cancelRequested;
}

function createDialog() {
	const element = document.createElement("dialog");
	element.className = "target-navigation-dialog";
	element.setAttribute("aria-labelledby", "target_navigation_title");
	element.innerHTML = `
		<form>
			<h3 id="target_navigation_title">Target Navigation</h3>
			<p data-target></p>
			<p class="comment">Uses the AIS position at submission as a fixed reference for the maneuver.</p>
			<label for="target_navigation_vehicle">Vehicle</label>
			<select id="target_navigation_vehicle" name="vehicle" required></select>
			<label for="target_navigation_maneuver">Maneuver</label>
			<select id="target_navigation_maneuver" name="maneuver">
				<option value="1">Approach to stand-off distance</option>
				<option value="2">Orbit clockwise</option>
				<option value="3">Orbit counterclockwise</option>
			</select>
			<label for="target_navigation_distance">Stand-off distance (m)</label>
			<input id="target_navigation_distance" name="distance" type="number" min="0" step="any" required>
			<p role="status" aria-live="polite"></p>
			<div class="target-navigation-actions">
				<button type="submit">Submit target</button>
				<button type="button" data-cancel hidden>Cancel navigation</button>
				<button type="button" data-close>Close</button>
			</div>
		</form>`;
	element.querySelector("form").addEventListener("submit", submitNavigation);
	element.querySelector("select[name=vehicle]").addEventListener("change", () => {
		element.querySelector("[role=status]").textContent = "";
		updateControls();
	});
	element.querySelector("[data-cancel]").addEventListener("click", cancelNavigation);
	element.querySelector("[data-close]").addEventListener("click", () => element.close());
	document.body.appendChild(element);
	return element;
}

export function openTargetNavigation(getTarget) {
	const target = getTarget();
	if (!target) return;
	dialog ??= createDialog();
	readTarget = getTarget;
	dialog.querySelector("[data-target]").textContent = `${target.name || "AIS vessel"} · MMSI ${target.mmsi}`;
	const vehicles = getRegisteredVehicles().filter(vehicle => vehicle.adapterConfiguration?.adapterId === "ros2");
	const selector = dialog.querySelector("select[name=vehicle]");
	selector.replaceChildren(new Option("Select vehicle", ""));
	for (const vehicle of vehicles) {
		const label = vehicle.namespace ? `${vehicle.name} (${vehicle.namespace})` : vehicle.name;
		selector.add(new Option(label, vehicle.id));
	}
	const selectedId = getSelectedVehicle()?.id;
	selector.value = vehicles.find(vehicle => vehicle.id === selectedId)?.id ?? (vehicles.length === 1 ? vehicles[0].id : "");
	dialog.querySelector("[role=status]").textContent = vehicles.length ? "" : "Configure a ROS2 Robot Model first.";
	updateControls();
	if (!dialog.open) dialog.showModal();
}

async function submitNavigation(event) {
	event.preventDefault();
	const fields = event.currentTarget.elements;
	const target = readTarget();
	const status = dialog.querySelector("[role=status]");
	if (!target) {
		status.textContent = "No current AIS position. Select the vessel again once a report arrives.";
		return;
	}
	const configuration = vehicleConfiguration(fields.vehicle.value);
	if (!configuration) return;
	const address = configuration.endpoint.action;
	if (activeActions.has(address)) return;
	const standOff = fields.distance.valueAsNumber;
	if (!Number.isFinite(standOff) || standOff < 0) {
		status.textContent = "Enter a stand-off distance of 0 m or more.";
		return;
	}
	const run = { vehicleId: fields.vehicle.value, lastFeedback: "", cancelRequested: false };
	activeActions.set(address, run);
	recordActivity(run, `Sending ${fields.maneuver.selectedOptions[0].textContent.toLowerCase()} for ${target.name || target.mmsi} (${standOff} m).`);
	updateControls();
	try {
		run.handle = await endpointService.runAction(configuration, {
			target_mmsi: target.mmsi,
			latitude: target.latitude,
			longitude: target.longitude,
			maneuver: Number(fields.maneuver.value),
			stand_off_distance: standOff,
			behavior_tree: "",
		}, {
			requireConnected: true,
			onGoalAccepted() {
				recordActivity(run, "Target navigation accepted.");
				if (run.cancelRequested) void sendTargetCancellation(run);
			},
			onFeedback: ({ activity }) => {
				if (typeof activity !== "string" || !activity || activity === run.lastFeedback) return;
				run.lastFeedback = activity;
				recordActivity(run, activity);
			},
		});
		if (run.cancelRequested) void sendTargetCancellation(run);
		updateControls();
		const outcome = await run.handle.result;
		if (outcome.status === 4 && !outcome.result?.error_code) recordActivity(run, "Target navigation completed.");
		else if (outcome.status === 5) recordActivity(run, "Target navigation cancelled.");
		else recordActivity(run, outcome.result?.error_msg || `Target navigation ended with status ${outcome.status}.`);
	} catch (error) {
		recordActivity(run, `Target navigation failed: ${error.message}`);
	} finally {
		activeActions.delete(address);
		updateControls();
	}
}

async function cancelNavigation() {
	const vehicleId = dialog.querySelector("select[name=vehicle]").value;
	await cancelVehicleTargetNavigation(vehicleId);
}

export async function cancelVehicleTargetNavigation(vehicleId) {
	const configuration = vehicleConfiguration(vehicleId);
	const run = configuration && activeActions.get(configuration.endpoint.action);
	if (!run || run.cancelRequested) return;
	run.cancelRequested = true;
	updateControls();
	if (run.handle) await sendTargetCancellation(run);
}

async function sendTargetCancellation(run) {
	if (!run.handle || run.cancelSending) return;
	run.cancelSending = true;
	try {
		await run.handle.cancel();
		recordActivity(run, "Target navigation cancellation requested.");
	} catch (error) {
		run.cancelRequested = false;
		recordActivity(run, `Could not cancel target navigation: ${error.message}`);
		updateControls();
	} finally {
		run.cancelSending = false;
	}
}
