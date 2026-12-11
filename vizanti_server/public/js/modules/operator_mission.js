import { endpointService } from "./endpoint_service.js";
import { defaultMissionName } from "./operator_i18n.js";

const missionLabelLimit = 10;
const missionLabelEllipsis = "...";
const missionNameSegmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter() : null;

export function bindMissionName({ id, type, input, label, savedName, save }) {
	// Store custom names only so generated names follow the operator's language.
	let customName = typeof savedName === "string" ? savedName.trim() : "";
	const displayName = () => customName || defaultMissionName(type, id);
	function showLabel() {
		const name = displayName();
		const characters = missionNameSegmenter
			? Array.from(missionNameSegmenter.segment(name), ({ segment }) => segment)
			: Array.from(name);
		label.textContent = characters.length > missionLabelLimit
			? characters.slice(0, missionLabelLimit - missionLabelEllipsis.length).join("") + missionLabelEllipsis
			: name;
		label.title = name;
	}
	function refresh() {
		input.value = displayName();
		showLabel();
	}
	input.addEventListener("input", () => {
		customName = input.value.trim();
		showLabel();
		save();
	});
	input.addEventListener("blur", refresh);
	window.addEventListener("operator_language_changed", refresh);
	refresh();
	return {
		get customName() { return customName; },
		get displayName() { return displayName(); },
		setName(name) {
			customName = typeof name === "string" ? name.trim() : "";
			refresh();
		},
		dispose() { window.removeEventListener("operator_language_changed", refresh); },
	};
}

export function operatorMissionEndpoint(type, vehicleId) {
	const vehicle = window.vizantiOperator?.vehicles.get(vehicleId);
	if (!vehicle) return null;
	return endpointService.createManualConfiguration({
		adapterId: "ros2",
		adapterValues: { namespace: vehicle.namespace, tfFrame: vehicle.frame },
		endpointType: "action",
		address: vehicle.missions[type].action,
		endpointValues: { actionType: "nav2_msgs/action/NavigateThroughPoses" },
	});
}

export function operatorMissionEditor(vehicleId) {
	return { value: { mode: "robotmodel", robotModelId: vehicleId } };
}
