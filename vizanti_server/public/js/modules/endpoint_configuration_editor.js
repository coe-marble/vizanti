import { ENDPOINT_TYPE } from "./adapters/contract.js";
import { createAdapterConfigurationEditor } from "./adapter_configuration_editor.js";

// Renders the endpoint fields declared by an adapter. In manual mode it also
// renders an adapter configuration. With a fixed adapter configuration, for
// example from a Robot Model, it renders only the plugin-owned choices.
export function createEndpointConfigurationEditor({
	container,
	endpointService,
	guiMessageType,
	endpointType = ENDPOINT_TYPE.TOPIC,
	configuration = null,
	fixedAdapterConfiguration = null,
	resolveEndpoints = true,
	onChange = () => {},
}) {
	let value = configuration;
	let fixedAdapter = fixedAdapterConfiguration;
	let endpointRefreshSequence = 0;
	const form = document.createElement("fieldset");
	form.className = "endpoint-configuration";
	const title = document.createElement("legend");
	title.textContent = "Endpoint Configuration";
	form.appendChild(title);
	container.appendChild(form);

	const adapter = document.createElement("select");
	const adapterFields = document.createElement("div");
	const endpointFieldsContainer = document.createElement("div");
	const outputMessage = document.createElement("select");
	const endpoint = document.createElement("select");
	const manualEndpointToggle = document.createElement("input");
	manualEndpointToggle.type = "checkbox";
	const manualEndpointInput = document.createElement("input");
	manualEndpointInput.type = "text";
	manualEndpointInput.placeholder = "";

	function addField(label, control, parent = form, className = "") {
		const row = document.createElement("div");
		row.className = `configuration-field ${className}`.trim();
		if (label !== "") {
			const labelElement = document.createElement("label");
			labelElement.textContent = label;
			row.appendChild(labelElement);
		}
		row.appendChild(control);
		parent.appendChild(row);
		return row;
	}

	function defaults(adapterId) {
		return endpointService.configurationFields(adapterId).reduce((values, field) => {
			values[field.id] = field.defaultValue || "";
			return values;
		}, {});
	}

	function currentAdapterId() {
		return fixedAdapter ? fixedAdapter.adapterId : value.adapterId;
	}

	function currentAdapterValues() {
		return fixedAdapter ? fixedAdapter.values : value.adapterValues;
	}

	function completeValue() {
		return {
			...value,
			endpointType,
			adapterId: currentAdapterId(),
			adapterValues: { ...(currentAdapterValues() || {}) },
			endpointValues: { ...(value.endpointValues || {}) },
		};
	}

	function emitChange() {
		onChange(completeValue());
	}

	function renderOptions(control, options, selectedId, disabledLabel = null) {
		control.innerHTML = "";
		if (disabledLabel !== null) {
			const option = document.createElement("option");
			option.value = "";
			option.textContent = disabledLabel;
			control.appendChild(option);
		}
		for (const item of options) {
			const option = document.createElement("option");
			option.value = item.id;
			option.textContent = item.label;
			control.appendChild(option);
		}
		control.value = selectedId || "";
	}

	function renderAdapterFields() {
		adapterFields.innerHTML = "";
		for (const field of endpointService.configurationFields(currentAdapterId())) {
			const input = document.createElement("input");
			input.type = field.type || "text";
			input.placeholder = field.placeholder || "";
			input.value = currentAdapterValues()[field.id] || field.defaultValue || "";
			input.addEventListener("input", () => {
				value = {
					...value,
					adapterValues: { ...value.adapterValues, [field.id]: input.value },
				};
				emitChange();
			});
			addField(`${field.label}:`, input, adapterFields);
		}
	}

	function endpointFields() {
		return endpointService.endpointFields(currentAdapterId(), endpointType, guiMessageType);
	}

	function hasEndpointControl() {
		return endpointFields().some((field) => field.control === "endpoint");
	}

	function hasMessageControl() {
		return endpointFields().some((field) => field.control === "message");
	}

	function allowsDiscovery() {
		return endpointService.allowsDiscovery(currentAdapterId(), endpointType, guiMessageType);
	}

	function endpointValue(field) {
		const values = value.endpointValues || {};
		if (values[field.id] !== undefined) {
			return values[field.id];
		}
		if (value[field.id] !== undefined) {
			return value[field.id];
		}
		return field.defaultValue || "";
	}

	function renderEndpointFields() {
		endpointFieldsContainer.innerHTML = "";
		for (const field of endpointFields()) {
			if (field.control === "message") {
				addField(`${field.label}:`, outputMessage, endpointFieldsContainer);
				continue;
			}

			if (field.control === "endpoint") {
				const canDiscover = allowsDiscovery();
				if (canDiscover) {
					addField(`${field.label}:`, endpoint, endpointFieldsContainer);
				}
				if (!field.manual) {
					if (!canDiscover) {
						throw new TypeError("An adapter without endpoint discovery must provide a manual endpoint field.");
					}
					continue;
				}

				manualEndpointInput.placeholder = field.manual.placeholder || "";
				if (!canDiscover) {
					addField(`${field.label}:`, manualEndpointInput, endpointFieldsContainer);
					continue;
				}

				const manualToggleLabel = document.createElement("label");
				manualToggleLabel.appendChild(manualEndpointToggle);
				manualToggleLabel.appendChild(document.createTextNode(` ${field.manual.label}`));
				const manualEndpointControl = document.createElement("div");
				manualEndpointControl.className = "configuration-manual-endpoint";
				manualEndpointControl.appendChild(manualToggleLabel);
				manualEndpointControl.appendChild(manualEndpointInput);
				addField("", manualEndpointControl, endpointFieldsContainer, "configuration-manual-toggle");
				continue;
			}

			if (field.control === "text") {
				const input = document.createElement("input");
				input.type = "text";
				input.placeholder = field.placeholder || "";
				input.value = endpointValue(field);
				input.addEventListener("input", async () => {
					value = {
						...value,
						endpointValues: { ...value.endpointValues, [field.id]: input.value },
					};
					if (hasEndpointControl()) {
						await refreshEndpoints();
					} else {
						emitChange();
					}
				});
				addField(`${field.label}:`, input, endpointFieldsContainer);
				continue;
			}

			throw new TypeError(`Unsupported endpoint field control: ${field.control}.`);
		}
	}

	function renderManualEndpointInput() {
		const manual = !allowsDiscovery() || value.endpointMode === "manual";
		manualEndpointToggle.checked = manual;
		manualEndpointToggle.hidden = !allowsDiscovery();
		manualEndpointInput.hidden = allowsDiscovery() && !manual;
		endpoint.disabled = manual;
		manualEndpointInput.value = value.manualEndpointId || "";
	}

	async function applyManualEndpoint() {
		const endpointId = manualEndpointInput.value.trim();
		const created = resolveEndpoints ? endpointService.createManualEndpoint(
			currentAdapterId(), currentAdapterValues(), endpointType, guiMessageType,
			value.outputMessageId, endpointId, value.endpointValues || {},
		) : null;
		value = {
			...value,
			endpointMode: "manual",
			manualEndpointId: endpointId,
			endpointId: created ? created.id : endpointId,
			endpoint: created ? created.endpoint : null,
		};
		emitChange();
	}

	async function refreshEndpoints() {
		const sequence = ++endpointRefreshSequence;
		if (!hasEndpointControl()) {
			return;
		}
		if (!resolveEndpoints) {
			// Keep plugin-owned fields editable while waiting for a Robot Model.
			// Preserve saved choices without discovering or resolving an endpoint
			// against the Manual adapter used only to describe the form.
			const choices = value.endpointId ? [{ id: value.endpointId, label: value.endpointId }] : [];
			renderOptions(endpoint, choices, value.endpointId, "Select a Robot Model first");
			renderManualEndpointInput();
			emitChange();
			return;
		}
		// A manually entered address is usable without a discovery round trip.
		if (!allowsDiscovery() || value.endpointMode === "manual") {
			value = { ...value, endpointMode: "manual" };
			renderOptions(endpoint, [], "", "(Disabled)");
			renderManualEndpointInput();
			await applyManualEndpoint();
			return;
		}
		const choices = await endpointService.discoverEndpoints({
			adapterConfiguration: {
				adapterId: currentAdapterId(), values: currentAdapterValues(),
			},
			endpointType,
			guiMessageType,
			outputMessageId: value.outputMessageId,
			endpointValues: value.endpointValues || {},
		});
		if (sequence !== endpointRefreshSequence) return;
		if (value.endpointMode === "manual") {
			renderOptions(endpoint, choices, "", "(Disabled)");
			renderManualEndpointInput();
			await applyManualEndpoint();
			return;
		}

		let selected = choices.find((choice) => choice.id === value.endpointId);
		if (!selected && value.endpointId && value.endpoint) {
			// Topic discovery can be temporarily empty while ROS reconnects. Keep
			// the saved endpoint usable instead of replacing the saved setting.
			selected = {
				id: value.endpointId,
				label: value.endpointId,
				endpoint: value.endpoint,
			};
			choices.push(selected);
		}
		value = {
			...value,
			endpointMode: "select",
			endpointId: selected ? selected.id : "",
			endpoint: selected ? selected.endpoint : null,
		};
		renderOptions(endpoint, choices, value.endpointId, "(Disabled)");
		renderManualEndpointInput();
		emitChange();
	}

	async function refreshOutputMessages() {
		if (!hasMessageControl()) {
			await refreshEndpoints();
			return;
		}
		const choices = endpointService.listOutputMessages(currentAdapterId(), guiMessageType);
		if (!choices.some((choice) => choice.id === value.outputMessageId)) {
			value = { ...value, outputMessageId: choices.length ? choices[0].id : "", endpointId: "", endpoint: null };
		}
		renderOptions(outputMessage, choices, value.outputMessageId);
		await refreshEndpoints();
	}

	async function refresh() {
		if (fixedAdapter) {
			if (!fixedAdapter.adapterId) {
				value = { outputMessageId: "", endpointId: "", endpoint: null, endpointMode: "select" };
				return;
			}
			value = { ...(value || {}), adapterId: fixedAdapter.adapterId, adapterValues: { ...fixedAdapter.values } };
		} else {
			const adapters = endpointService.listAdapters(guiMessageType, endpointType);
			if (!value || !adapters.some((item) => item.id === value.adapterId)) {
				const adapterId = adapters[0] ? adapters[0].id : "";
				value = {
					adapterId,
					adapterValues: defaults(adapterId),
					endpointValues: {},
					outputMessageId: "",
					endpointId: "",
					endpoint: null,
					endpointMode: "select",
				};
			}
			renderOptions(adapter, adapters, value.adapterId);
			renderAdapterFields();
		}
		renderEndpointFields();
		await refreshOutputMessages();
	}

	if (!fixedAdapter) {
		addField("Adapter:", adapter);
		form.appendChild(adapterFields);
		adapter.addEventListener("change", async () => {
			value = {
				adapterId: adapter.value,
				adapterValues: defaults(adapter.value),
				endpointValues: {},
				outputMessageId: "",
				endpointId: "",
				endpoint: null,
				endpointMode: "select",
			};
			renderAdapterFields();
			renderEndpointFields();
			await refreshOutputMessages();
		});
	}

	form.appendChild(endpointFieldsContainer);

	outputMessage.addEventListener("change", async () => {
		value = { ...value, outputMessageId: outputMessage.value, endpointId: "", endpoint: null };
		await refreshEndpoints();
	});
	endpoint.addEventListener("change", async () => {
		const choices = await endpointService.discoverEndpoints({
			adapterConfiguration: {
				adapterId: currentAdapterId(), values: currentAdapterValues(),
			},
			endpointType,
			guiMessageType,
			outputMessageId: value.outputMessageId,
			endpointValues: value.endpointValues || {},
		});
		const selected = choices.find((choice) => choice.id === endpoint.value);
		value = {
			...value,
			endpointMode: "select",
			endpointId: selected ? selected.id : "",
			endpoint: selected ? selected.endpoint : null,
		};
		renderManualEndpointInput();
		emitChange();
	});
	manualEndpointToggle.addEventListener("change", async () => {
		if (manualEndpointToggle.checked) {
			value = { ...value, endpointMode: "manual", manualEndpointId: value.manualEndpointId || "" };
		} else {
			value = { ...value, endpointMode: "select", endpointId: "", endpoint: null };
		}
		await refreshEndpoints();
	});
	manualEndpointInput.addEventListener("input", applyManualEndpoint);

	return Object.freeze({
		refresh,
		setAdapterConfiguration(configuration, options = {}) {
			fixedAdapter = configuration;
			resolveEndpoints = options.resolveEndpoints !== false;
			return refresh();
		},
		get value() { return completeValue(); },
	});
}

function adapterConfigurationOf(configuration) {
	if (!configuration || typeof configuration.adapterId !== "string") {
		return null;
	}
	return {
		adapterId: configuration.adapterId,
		values: { ...(configuration.values || configuration.adapterValues || {}) },
	};
}

function endpointConfigurationOf(configuration) {
	if (!configuration) {
		return null;
	}
	const { adapterId, adapterValues, endpointType, ...endpointConfiguration } = configuration;
	return endpointConfiguration;
}

function initialConfiguration(configuration) {
	const source = configuration || {};
	const mode = source.mode === "robotmodel" ? "robotmodel" : "manual";
	const legacyEndpoint = mode === "robotmodel" ? source.robotModel : source.manual;

	return {
		mode,
		robotModelId: source.robotModelId || "",
		manualAdapterConfiguration: adapterConfigurationOf(source.manualAdapterConfiguration)
			|| adapterConfigurationOf(source.manual),
		endpointConfiguration: endpointConfigurationOf(source.endpointConfiguration)
			|| endpointConfigurationOf(legacyEndpoint),
	};
}

// Renders one plugin-owned endpoint configuration. The selected mode only
// changes where the adapter configuration comes from: the Manual fields or a
// Robot Model. The message format and endpoint are shared by both modes.
export function createEndpointConfiguration({
	container,
	endpointService,
	guiMessageType,
	endpointType = ENDPOINT_TYPE.TOPIC,
	configuration = null,
	getRobotModels = () => [],
	legacyManualTfFrame,
	signal,
	onChange = () => {},
}) {
	let value = initialConfiguration(configuration);
	const manualAdapter = value.manualAdapterConfiguration;
	if (legacyManualTfFrame && (!manualAdapter || (manualAdapter.adapterId === "ros2"
		&& (!manualAdapter.values.tfFrame || manualAdapter.values.tfFrame === "base_link")))) {
		value.manualAdapterConfiguration = {
			adapterId: "ros2",
			values: { ...manualAdapter?.values, tfFrame: legacyManualTfFrame },
		};
	}
	const root = document.createElement("div");
	root.className = "endpoint-configuration-selector";
	container.appendChild(root);
	const mode = document.createElement("select");
	const manual = document.createElement("div");
	const robotModel = document.createElement("div");
	const robotModelSelector = document.createElement("select");
	const manualContainer = document.createElement("div");
	const endpointContainer = document.createElement("div");
	let endpointEditor = null;
	let initializingManualAdapter = true;

	function addField(label, control, parent = root) {
		const row = document.createElement("div");
		row.className = "configuration-field";
		const labelElement = document.createElement("label");
		labelElement.textContent = label;
		row.appendChild(labelElement);
		row.appendChild(control);
		parent.appendChild(row);
	}

	function emitChange() {
		onChange(value);
	}

	function selectedRobotModel() {
		return getRobotModels().find((robot) => robot.id === value.robotModelId) || null;
	}

	function activeAdapterConfiguration() {
		if (value.mode === "manual") {
			return value.manualAdapterConfiguration;
		}
		const robot = selectedRobotModel();
		return robot ? adapterConfigurationOf(robot.adapterConfiguration) : null;
	}

	function renderRobotModels() {
		robotModelSelector.innerHTML = "<option value=''>Select Robot Model</option>";
		for (const robot of getRobotModels()) {
			const option = document.createElement("option");
			option.value = robot.id;
			option.textContent = robot.name;
			robotModelSelector.appendChild(option);
		}
		robotModelSelector.value = value.robotModelId;
	}

	function updateMode() {
		const usesRobotModel = value.mode === "robotmodel";
		mode.value = value.mode;
		manual.hidden = usesRobotModel;
		robotModel.hidden = !usesRobotModel;
		robotModelSelector.disabled = !usesRobotModel;
	}

	async function refreshEndpoint() {
		if (!endpointEditor) {
			return;
		}
		const adapterConfiguration = activeAdapterConfiguration();
		await endpointEditor.setAdapterConfiguration(
			adapterConfiguration || value.manualAdapterConfiguration || { adapterId: "", values: {} },
			{ resolveEndpoints: Boolean(adapterConfiguration && adapterConfiguration.adapterId) },
		);
	}

	addField("Configuration:", mode);
	mode.innerHTML = "<option value='manual'>Manual</option><option value='robotmodel'>Robot Model</option>";
	manual.appendChild(manualContainer);
	addField("Robot Model:", robotModelSelector, robotModel);
	root.appendChild(manual);
	root.appendChild(robotModel);
	root.appendChild(endpointContainer);

	const manualAdapterEditor = createAdapterConfigurationEditor({
		container: manualContainer,
		endpointService,
		configuration: value.manualAdapterConfiguration,
		async onChange(adapterConfiguration) {
			value = { ...value, manualAdapterConfiguration: adapterConfiguration };
			if (initializingManualAdapter) {
				return;
			}
			// Namespace and other adapter fields affect the resolved address too.
			if (value.mode === "manual") {
				await refreshEndpoint();
			}
			emitChange();
		},
	});
	manualAdapterEditor.refresh();
	initializingManualAdapter = false;

	endpointEditor = createEndpointConfigurationEditor({
		container: endpointContainer,
		endpointService,
		guiMessageType,
		endpointType,
		configuration: value.endpointConfiguration,
		fixedAdapterConfiguration: activeAdapterConfiguration()
			|| value.manualAdapterConfiguration || { adapterId: "", values: {} },
		resolveEndpoints: Boolean(activeAdapterConfiguration()),
		onChange(endpointConfiguration) {
			value = { ...value, endpointConfiguration: endpointConfigurationOf(endpointConfiguration) };
			emitChange();
		},
	});

	mode.addEventListener("change", async () => {
		value = { ...value, mode: mode.value };
		updateMode();
		await refreshEndpoint();
		emitChange();
	});
	robotModelSelector.addEventListener("change", async () => {
		value = { ...value, robotModelId: robotModelSelector.value };
		await refreshEndpoint();
		emitChange();
	});

	const refreshForRobotModels = async () => {
		renderRobotModels();
		if (value.mode === "robotmodel") {
			await refreshEndpoint();
		}
	};
	if (typeof window !== "undefined") {
		window.addEventListener("vehicle_registry_changed", refreshForRobotModels, { signal });
	}

	return Object.freeze({
		async refresh() {
			renderRobotModels();
			updateMode();
			await refreshEndpoint();
		},
		async selectRobotModel(robotModelId) {
			// An empty selection clears the vehicle without changing the endpoint
			// choices or falling back to the Manual adapter configuration.
			if (robotModelId !== null && robotModelId !== "" && (typeof robotModelId !== "string"
				|| !getRobotModels().some((robot) => robot.id === robotModelId))) {
				return;
			}
			value = { ...value, mode: "robotmodel", robotModelId: robotModelId || "" };
			renderRobotModels();
			updateMode();
			await refreshEndpoint();
			emitChange();
		},
		get value() { return value; },
		get robotFrame() {
			const adapterFrame = activeAdapterConfiguration()?.values.tfFrame;
			return (value.mode === "robotmodel" ? selectedRobotModel()?.frame : adapterFrame)?.trim()
				|| adapterFrame?.trim() || "";
		},
		get activeConfiguration() {
			const adapterConfiguration = activeAdapterConfiguration();
			if (!adapterConfiguration || !adapterConfiguration.adapterId || !value.endpointConfiguration) return null;
			return {
				...value.endpointConfiguration,
				endpointType,
				adapterId: adapterConfiguration.adapterId,
				adapterValues: { ...adapterConfiguration.values },
			};
		},
	});
}
