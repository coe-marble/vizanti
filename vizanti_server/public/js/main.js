import { settings } from './modules/persistent.js';
import { elementTemplatesPromise } from './modules/elements.js';
import { initializeToolbarControls } from './modules/toolbar_controls.js';
import { bindModalAction, setClickDelay } from './modules/input_gestures.js';

setClickDelay(settings.click_delay_ms);

var uid = NaN;
var element_templates = {};
const operator = window.vizantiOperator;

function set_unique(string, uniqueid) {
	return string.replaceAll('{uniqueID}', uniqueid);
}

function createElement(template, eid, type){
	let div = document.createElement("div");
	div.dataset.uniqueid = eid;
	if (operator && type) div.dataset.widgetType = type;
	div.innerHTML = set_unique(template, eid);
	return div;
}

function createIcon(template, eid, type) {
	const wrapper = createElement(template, eid, type);
	const control = wrapper.querySelector("[data-widget-modal]");
	if (!control) return wrapper;
	const icon = control.closest(".icon");
	const open = () => openModal(control.dataset.widgetModal);
	bindModalAction(icon, open);
	icon.tabIndex = 0;
	icon.setAttribute("role", "button");
	icon.setAttribute("aria-haspopup", "dialog");
	icon.addEventListener("keydown", event => {
		if (event.repeat || !["Enter", " "].includes(event.key)) return;
		event.preventDefault();
		open();
	});
	return wrapper;
}

function createScript(template, eid){
	let script = document.createElement("script");
	script.dataset.uniqueid = eid;
	script.type = "module";
	script.textContent = `
		(async () => {
			const __vizanti_uniqueID = ${JSON.stringify(eid)};
			const __vizanti_icon = document.getElementById(__vizanti_uniqueID + "_icon");
			const __vizanti_modal = document.getElementById(__vizanti_uniqueID + "_modal");
			const __vizanti_labelNode = __vizanti_icon && __vizanti_icon.querySelector(".icon-label");
			const __vizanti_refreshLabel = () => {
				if (!__vizanti_icon || !__vizanti_labelNode) return;
				if (typeof refresh_icon_label === "function") {
					const label = refresh_icon_label(__vizanti_uniqueID, __vizanti_icon);
					if (label !== undefined && label !== null && label !== "") {
						__vizanti_labelNode.textContent = String(label);
					}
				}
			};

			${set_unique(template, eid)}

			if (__vizanti_icon) {
				if (__vizanti_modal) {
					const __vizanti_fields = __vizanti_modal.querySelectorAll("input, textarea, select");
					for (const __field of __vizanti_fields) {
						__field.addEventListener("input", __vizanti_refreshLabel);
						__field.addEventListener("change", __vizanti_refreshLabel);
					}
				}
				__vizanti_refreshLabel();
			}
		})();
	`;
	return script;
}

function initializeNav() {
	const icon_container = document.getElementById("icon_container");
	const modal_container = document.getElementById("modal_container");
	const view_container = document.getElementById("view_container");
	const script_container = document.getElementById("script_container");

	let scripts = [];
	for(let i = 0; i < settings.navbar.length; i++){
		const type = settings.navbar[i].type;
		const eid = settings.navbar[i].id;
		const container = settings.navbar[i].container_id;
		const template = element_templates[type];
		if (!template || !template.icon) {
			console.warn(
				`Skipping widget ${eid}: template "${type}" is unavailable.`
			);
			continue;
		}

		if(typeof container === 'undefined' || container == "icon_container")
			icon_container.appendChild(createIcon(template.icon, eid, type));
		else if(typeof container !== 'undefined' && container !== "icon_container"){
			const container_element = document.getElementById(container);
			const add_button = container_element && container_element.querySelector("[data-uniqueid='addbutton']");
			if (container_element && add_button) {
				container_element.insertBefore(createIcon(template.icon, eid), add_button);
			} else {
				console.warn(`Widget ${eid} references missing container ${container}; placing it in the icon bar.`);
				icon_container.appendChild(createIcon(template.icon, eid));
			}
		}

		if (template.hasOwnProperty("modal"))
			modal_container.appendChild(createElement(template.modal, eid, type));

		if (template.hasOwnProperty("view"))
			view_container.appendChild(createElement(template.view, eid, type));

		if(template.hasOwnProperty("script"))
			scripts.push(createScript(template.script, eid));
	};

	if (!operator) {
		const add = element_templates["add"];
		modal_container.appendChild(createElement(add.modal, "addbutton"));
		icon_container.appendChild(createElement(add.icon, "addbutton"));
		scripts.push(createScript(add.script, "addbutton"));
	}

	scripts.forEach(element => {
		script_container.appendChild(element);
	});

	window.dispatchEvent(new Event("icons_changed"));
}

function loadAll(){
	if (!operator) initializeToolbarControls();
	Promise.all([elementTemplatesPromise]).then((values) => {
		element_templates = values[0];

		const modal_container = document.getElementById("modal_container");
		const view_container = document.getElementById("view_container");
		const script_container = document.getElementById("script_container");

		function mountWidget(type, id, containerId, topic) {
			const template = element_templates[type];
			const icon = createIcon(template.icon, id, type);
			if (topic !== undefined) icon.dataset.topic = topic;
			const container = document.getElementById(containerId);
			container.insertBefore(icon, container.querySelector("[data-uniqueid='addbutton']"));
			if (template.modal) modal_container.appendChild(createElement(template.modal, id, type));
			if (template.view) view_container.appendChild(createElement(template.view, id, type));
			if (template.script) script_container.appendChild(createScript(template.script, id));
			window.dispatchEvent(new Event("icons_changed"));
		}

		window.addEventListener("add_widget", (event) => {
			if (operator && (!["waypoints", "survey"].includes(event.widget_type) ||
				!operator.vehicles.has(event.vehicleId) || !/^operator_mission_\d+$/.test(event.missionId))) return;
			if(isNaN(uid)){
				if(isNaN(settings.uid))
					uid = 0;
				else
					uid = settings.uid;
			}

			const eid = operator ? event.missionId : event.widget_type+"_autoID_" + uid++;
			if (operator) {
				const vehicle = operator.vehicles.get(event.vehicleId);
				settings[eid] = {
					operator_vehicle_id: vehicle.id,
					operator_new: true,
					fixed_frame: vehicle.missions[event.widget_type].frame,
					use_navigate_through_poses: true,
				};
			}
			settings.navbar.push({ type: event.widget_type, id: eid, container_id: event.container_target });
			settings.uid = uid;
			settings.save();

			mountWidget(event.widget_type, eid, event.container_target, event.widget_topic);
		});

		window.addEventListener("remove_widget", (event) => {
			const uniqueID = event.uniqueID;
			if (operator && !/^operator_mission_\d+$/.test(uniqueID)) return;
			const elementIndex = settings.navbar.findIndex((item) => item.id === uniqueID);

			if (elementIndex !== -1) {
				const elements = document.querySelectorAll(`[data-uniqueid="${uniqueID}"]`);
				elements.forEach((element) => {
					element.remove();
				});

				settings.navbar.splice(elementIndex, 1);
				delete settings[uniqueID];

				if (!event.remote) settings.save();
				window.dispatchEvent(new Event("icons_changed"));
			}
		});

		initializeNav();
		if (operator) {
			operator.mountSharedMission = (id, mission) => {
				settings[id] = mission.settings;
				settings.navbar.push({ id, type: mission.type });
				mountWidget(mission.type, id, "icon_container");
			};
			window.dispatchEvent(new Event("operator_widgets_ready"));
		}
	});
}

if (document.readyState !== 'loading') {
    loadAll();
} else {
    document.addEventListener('DOMContentLoaded', function () {
        loadAll();
    });
}
