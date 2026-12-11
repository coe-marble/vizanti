import { defaultMissionName, operatorLocale, operatorText, translateOperatorContent } from "./operator_i18n.js";

const chartLabels = {
	basemap: "chartBackground", seamarks: "seamarks", harbours: "harbours", sport: "sport",
	gebco: "depthShading", soundings: "soundings", contours: "contours", grid: "chartGrid",
	compass: "compass", wikipedia: "wikipedia",
};

function isMission(type) {
	return type === "waypoints" || type === "survey";
}

export function createOperatorVisibility(settings, vehicles, dialog) {
	const section = document.getElementById("operator-map-visibility");
	const layerList = document.getElementById("operator-visible-layers");
	const chartList = document.getElementById("operator-chart-layers");
	const hidden = new Set(settings.operatorHiddenLayers);

	function areGridLinesVisible(id) {
		return settings.operatorGridLines[id] ?? (!hidden.has(id) && settings[id]?.visible !== false);
	}

	function applyLayerVisibility() {
		for (const view of document.querySelectorAll("#view_container > [data-widget-type]")) {
			// Missions use their own visibility state so their menus and hit targets stay in sync.
			// The grid renderer keeps drawing the scale when its lines are hidden.
			// Hide only the view so live subscriptions keep receiving data.
			const type = view.dataset.widgetType;
			if (type !== "grid" && !isMission(type)) view.hidden = hidden.has(view.dataset.uniqueid);
		}
	}

	function setVisible(widget, visible) {
		if (isMission(widget.type)) {
			settings[widget.id].mission_visible = visible;
			settings.save();
			window.dispatchEvent(new CustomEvent("operator_mission_visibility", { detail: { id: widget.id, visible } }));
			return;
		}
		if (widget.type === "grid") {
			settings.operatorGridLines[widget.id] = visible;
		} else {
			if (visible) hidden.delete(widget.id);
			else hidden.add(widget.id);
			settings.operatorHiddenLayers = [...hidden];
		}
		settings.save();
		applyLayerVisibility();
		window.dispatchEvent(new CustomEvent("operator_layer_visibility", { detail: { id: widget.id, visible } }));
	}

	function render() {
		const groups = new Map([
			["mapLayers", []], ["vehicles", []], ["missions", []],
		]);
		for (const widget of settings.navbar) {
			const { id, type } = widget;
			if (isMission(type)) groups.get("missions").push(widget);
			else if (type === "robotmodel") groups.get("vehicles").push(widget);
			else groups.get("mapLayers").push(widget);
		}
		const fields = [];
		for (const [heading, widgets] of groups) {
			if (!widgets.length) continue;
			const group = document.createElement("fieldset");
			const legend = document.createElement("legend");
			legend.textContent = operatorText(heading);
			group.append(legend);
			for (const widget of widgets) {
				const { id, type } = widget;
				const label = document.createElement("label");
				label.className = "operator-layer-toggle";
				const checkbox = document.createElement("input");
				checkbox.type = "checkbox";
				if (type === "grid") checkbox.checked = areGridLinesVisible(id);
				else checkbox.checked = isMission(type) ? settings[id]?.mission_visible !== false : !hidden.has(id);
				checkbox.addEventListener("change", () => setVisible(widget, checkbox.checked));
				const knownName = type === "robotmodel" ? vehicles.get(id)?.name : settings[id]?.mission_name;
				let name = knownName || (isMission(type)
					? defaultMissionName(type, id)
					: operatorText(type));
				if (heading === "mapLayers") {
					const matchingLayers = widgets.filter(other => other.type === type);
					if (matchingLayers.length > 1) {
						const number = (matchingLayers.indexOf(widget) + 1).toLocaleString(operatorLocale());
						name = `${name} ${number}`;
					}
				}
				label.append(checkbox, name);
				group.append(label);
			}
			fields.push(group);
		}
		layerList.replaceChildren(...fields);
		section.hidden = fields.length === 0;
	}

	for (const name of ["icons_changed", "operator_widgets_ready"]) {
		window.addEventListener(name, () => {
			applyLayerVisibility();
			if (dialog.open || section.hidden) render();
		});
	}
	window.addEventListener("operator_language_changed", () => { if (dialog.open) render(); });
	document.getElementById("operator-options-button").addEventListener("click", render);

	return {
		areGridLinesVisible,
		isLayerVisible(id) { return !hidden.has(id); },
		applySharedVisibility(kind, id, value) {
			let visible;
			if (kind === "grid") {
				if (value === undefined) delete settings.operatorGridLines[id];
				else settings.operatorGridLines[id] = value;
				visible = areGridLinesVisible(id);
			} else {
				visible = value !== false;
				if (visible) hidden.delete(id);
				else hidden.add(id);
				settings.operatorHiddenLayers = [...hidden];
				applyLayerVisibility();
			}
			window.dispatchEvent(new CustomEvent("operator_layer_visibility", { detail: { id, visible } }));
			if (dialog.open) render();
		},
		refreshMissionVisibility() {
			if (dialog.open) render();
		},
		saveChartLayer(id, key, value) {
			settings.operatorChartLayers[id] = { ...settings.operatorChartLayers[id], [key]: value };
		},
		mountChartLayers(fieldset) {
			fieldset.querySelector("legend").dataset.i18n = "chartLayers";
			fieldset.querySelector(".comment").dataset.i18n = "chartLayerHelp";
			for (const input of fieldset.querySelectorAll("[data-chart-layer]")) {
				const label = input.labels[0];
				const key = chartLabels[input.dataset.chartLayer];
				if (label && key) {
					for (const node of [...label.childNodes]) if (node.nodeType === Node.TEXT_NODE) node.remove();
					const caption = document.createElement("span");
					caption.dataset.i18n = key;
					label.append(caption);
				}
			}
			for (const option of fieldset.querySelectorAll("option")) {
				const key = { satellite: "satelliteImagery", none: "noBackground", off: "off",
					"10m": "soundingSpacing", "100m": "soundingSpacing" }[option.value];
				if (key) option.dataset.i18n = key;
				if (key === "soundingSpacing") option.dataset.i18nCount = parseInt(option.value, 10);
			}
			translateOperatorContent(fieldset);
			chartList.append(fieldset);
		},
	};
}
