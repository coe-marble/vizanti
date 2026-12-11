import { endpointService } from "./endpoint_service.js";

const navigationActions = ["navigate_to_pose", "navigate_through_poses", "navigate_to_target", "run_behavior_tree"];
const cancelAllGoals = { goal_info: { goal_id: { uuid: Array(16).fill(0) }, stamp: { sec: 0, nanosec: 0 } } };

function callService(adapter, address, serviceType, request) {
	const configuration = endpointService.createManualConfiguration({
		adapterId: adapter.adapterId,
		adapterValues: adapter.values,
		endpointType: "service",
		address,
		endpointValues: { serviceType },
	});
	return withTimeout(endpointService.call(configuration, request, { requireConnected: true }), address);
}

async function withTimeout(promise, address) {
	let timer;
	try {
		return await Promise.race([promise, new Promise((resolve, reject) => {
			timer = setTimeout(() => reject(new Error(`${address} did not respond.`)), 3000);
		})]);
	} finally {
		clearTimeout(timer);
	}
}

export async function cancelVehicleGoals(adapter, log) {
	if (adapter?.adapterId !== "ros2") throw new Error("Configure the vehicle's ROS2 adapter first.");
	const namespace = (adapter.values.namespace ?? "").trim().replace(/^\/+|\/+$/g, "");
	const prefix = namespace ? `/${namespace}/` : "/";
	const belongsToVehicle = name => typeof name === "string" && name.startsWith(prefix)
		&& (namespace !== "" || !name.slice(1).includes("/"));
	let actions;
	let discovered = false;
	try {
		const result = await callService(adapter, "/rosapi/action_servers", "rosapi_msgs/srv/GetActionServers", {});
		if (!Array.isArray(result.action_servers)) throw new Error("ROS returned an invalid action list.");
		actions = [...new Set(result.action_servers.filter(belongsToVehicle))];
		discovered = true;
	} catch (error) {
		log(`Action discovery failed. Cancelling known navigation actions: ${error.message}`);
		actions = navigationActions.map(action => `${prefix}${action}`);
	}

	let cancelled = 0;
	let failures = 0;
	await Promise.all(actions.map(async action => {
		try {
			const response = await callService(adapter, `${action}/_action/cancel_goal`,
				"action_msgs/srv/CancelGoal", cancelAllGoals);
			if (response.return_code === 0 && Array.isArray(response.goals_canceling)) {
				cancelled += response.goals_canceling.length;
			} else if (response.return_code !== 1) {
				failures++;
				log(`${action} returned cancellation code ${response.return_code}.`);
			}
		} catch (error) {
			failures++;
			log(`Could not cancel ${action}: ${error.message}`);
		}
	}));
	log(`${cancelled} goals accepted cancellation across ${actions.length} action servers.`);
	return { cancelled, incomplete: !discovered || failures > 0 };
}
