import { endpointService } from "./endpoint_service.js";
import { createPath, GUI_MESSAGE_TYPE } from "./gui_messages.js";
import { recordVehicleActivity } from "./vehicle_activity.js";
import { getRegisteredVehicles } from "./vehicle_selection.js";

const activeActions = new Set();
const publishedPaths = new Map();

function missionVehicleId(editor, configuration) {
	if (editor?.value?.mode === "robotmodel") return editor.value.robotModelId;
	if (configuration.adapterId !== "ros2") return undefined;

	const address = configuration.endpoint.action ?? configuration.endpoint.topic;
	if (typeof address !== "string") return undefined;
	const candidates = getRegisteredVehicles().filter(vehicle => vehicle.adapterConfiguration?.adapterId === "ros2")
		.map(vehicle => ({ id: vehicle.id, namespace: vehicle.namespace.trim().replace(/^\/+|\/+$/g, "") }))
		.filter(({ namespace }) => namespace ? address.startsWith(`/${namespace}/`) : /^\/[^/]+$/.test(address))
		.sort((first, second) => second.namespace.length - first.namespace.length);
	const [vehicle, next] = candidates;
	// A manual endpoint is attributable only when its namespace identifies one vehicle.
	if (vehicle && vehicle.namespace !== next?.namespace) return vehicle.id;
	return undefined;
}

export function publishMissionPath(editor, configuration, path, label) {
	endpointService.publish(configuration, path);
	const key = JSON.stringify([configuration.adapterId, configuration.endpoint.topic]);
	const previous = publishedPaths.get(key);
	const vehicleId = missionVehicleId(editor, configuration);
	if (path.poses.length > 0) {
		publishedPaths.set(key, { vehicleId, configuration, frameId: path.frameId, label });
		recordVehicleActivity(vehicleId, `${label} path published (${path.poses.length} poses).`);
	} else {
		publishedPaths.delete(key);
		recordVehicleActivity(previous?.vehicleId ?? vehicleId, `${label} path cleared.`);
	}
}

export function startMissionAction(editor, configuration, goal, label, onStatus, name = "", missionId) {
	const run = {
		vehicleId: missionVehicleId(editor, configuration),
		label,
		name,
		missionId,
		onStatus,
		cancelRequested: false,
		cancelSent: false,
	};
	activeActions.add(run);
	window.vizantiOperator?.workspace.setNavigationActive(run, true);
	run.finished = Promise.resolve().then(() => executeMissionAction(run, configuration, goal));
	return run;
}

function report(run, level, message, key, count) {
	const operator = window.vizantiOperator;
	if (operator) {
		const missionKey = run.label === "Survey" ? "survey" : "waypoints";
		const mission = run.name || (run.missionId ? operator.defaultMissionName(missionKey, run.missionId) : operator.t(missionKey));
		const parameters = { missionKey, missionName: run.name, missionId: run.missionId, mission, count };
		recordVehicleActivity(run.vehicleId, operator.t(key, parameters), { key, parameters });
		run.onStatus(level, { key, parameters }, run);
		return;
	}
	if (run.name) message = `${run.name} · ${message}`;
	recordVehicleActivity(run.vehicleId, message);
	run.onStatus(level, message, run);
}

async function executeMissionAction(run, configuration, goal) {
	let previousRemaining;
	try {
		if (run.cancelRequested) {
			report(run, "setOK", `${run.label} mission cancelled before submission.`, "missionCancelled");
			return;
		}
		report(run, "setWarn", `Sending ${run.label.toLowerCase()} mission (${goal.poses.goals.length} poses)…`,
			"missionSending", goal.poses.goals.length);
		run.action = await endpointService.runAction(configuration, goal, {
			requireConnected: true,
			onGoalAccepted() {
				if (run.cancelRequested) {
					// Cancellation sent before the action server registered the goal can be missed.
					run.cancelSent = false;
					void requestMissionCancellation(run);
				} else {
					report(run, "setOK", `${run.label} mission accepted.`, "missionAccepted");
				}
			},
			onFeedback({ number_of_poses_remaining: remaining }) {
				if (run.cancelRequested || !Number.isInteger(remaining) || remaining < 0 ||
					remaining === previousRemaining) return;
				previousRemaining = remaining;
				report(run, "setOK", `${run.label} mission in progress (${remaining} poses remaining).`, "missionProgress", remaining);
			},
		});
		if (run.cancelRequested) void requestMissionCancellation(run);
		const outcome = await run.action.result;
		if (outcome.status === 4 && !outcome.result?.error_code) {
			report(run, "setOK", `${run.label} mission completed.`, "missionCompleted");
		} else if (outcome.status === 5) {
			report(run, "setOK", `${run.label} mission cancelled.`, "missionCancelled");
		} else {
			const detail = outcome.result?.error_msg || `action status ${outcome.status}`;
			report(run, "setError", `${run.label} mission failed: ${detail}`, "missionFailed");
		}
	} catch (error) {
		report(run, "setError", `${run.label} mission failed: ${error.message}`, "missionFailed");
	} finally {
		activeActions.delete(run);
		window.vizantiOperator?.workspace.setNavigationActive(run, false);
	}
}

export async function requestMissionCancellation(run) {
	if (!activeActions.has(run)) return true;
	if (!run.cancelRequested) report(run, "setWarn", `Cancelling ${run.label.toLowerCase()} mission…`, "missionCancelling");
	run.cancelRequested = true;
	if (!run.action || run.cancelSent) return true;
	run.cancelSent = true;
	try {
		await run.action.cancel();
		return true;
	} catch (error) {
		run.cancelSent = false;
		run.cancelRequested = false;
		report(run, "setError", `Could not cancel ${run.label.toLowerCase()} mission: ${error.message}`, "missionCancelFailed");
		return false;
	}
}

export function cancelVehicleMissions(vehicleId) {
	for (const run of activeActions) {
		if (run.vehicleId === vehicleId) void requestMissionCancellation(run);
	}
	for (const [key, path] of publishedPaths) {
		if (path.vehicleId !== vehicleId) continue;
		try {
			// Path publishers use an empty path as their stop command.
			const now = Date.now();
			const stopPath = createPath({
				frameId: path.frameId,
				stamp: { sec: Math.floor(now / 1000), nanosec: (now % 1000) * 1e6 },
				poses: [],
			});
			const publisher = endpointService.openPublisher(path.configuration, GUI_MESSAGE_TYPE.PATH);
			try {
				if (!publisher.publish(stopPath)) throw new Error("The ROS connection is unavailable.");
			} finally {
				publisher.close();
			}
			publishedPaths.delete(key);
			recordVehicleActivity(vehicleId, `Sent empty path to stop the ${path.label.toLowerCase()} mission.`);
		} catch (error) {
			recordVehicleActivity(vehicleId, `Could not clear ${path.label.toLowerCase()} path: ${error.message}`);
		}
	}
}
