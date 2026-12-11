import { bindMapTapAction } from "./input_gestures.js";
import { mapVesselAtPoint } from "./map_vessel_selection.js";
import { view } from "./view.js";

const map = document.getElementById("view_container");
const layers = new Set();
const hitRadius = 16;
let openLayer;
let pointEditor;

function closeMenu() {
	if (!openLayer) return;
	openLayer.setOpen(false);
	openLayer = undefined;
}

document.addEventListener("click", event => {
	if (openLayer && !openLayer.menu.contains(event.target) && !openLayer.icon.contains(event.target)) {
		closeMenu();
	}
}, true);

bindMapTapAction(map, event => {
	if (!map.contains(event.target) || event.target.closest(".inputelement")) return false;
	// An edit tap belongs to the active editor even when it hits an existing marker.
	if (pointEditor) {
		pointEditor.editPoint(event);
		return true;
	}
	if (!view.input_movement) return false;
	if (mapVesselAtPoint(event.clientX, event.clientY)) {
		closeMenu();
		return false;
	}
	let hit;
	let nearest = hitRadius;
	for (const layer of layers) {
		for (const marker of layer.getMarkers()) {
			const distance = Math.hypot(marker.x - event.clientX, marker.y - event.clientY);
			if (distance > nearest) continue;
			nearest = distance;
			hit = { layer, marker };
		}
	}
	if (!hit) {
		closeMenu();
		return false;
	}
	activate(hit.layer, hit.marker.x, hit.marker.y);
	return true;
});

export function bindMissionPointEditor(editPoint, exitEditing) {
	pointEditor?.exitEditing();
	const editor = { editPoint, exitEditing };
	pointEditor = editor;
	closeMenu();
	return () => {
		if (pointEditor === editor) pointEditor = undefined;
	};
}

function activate(layer, x, y) {
	const alreadyOpen = openLayer === layer && layer.menu.style.display !== "none";
	closeMenu();
	if (layer.exitEditing() || alreadyOpen) return;
	openLayer = layer;
	layer.setOpen(true);
	layer.menu.style.left = `${Math.max(5, Math.min(x, window.innerWidth - layer.menu.offsetWidth - 5))}px`;
	layer.menu.style.top = `${Math.max(5, Math.min(y + 5, window.innerHeight - layer.menu.offsetHeight - 5))}px`;
}

export function bindMissionMenu({ icon, menu, getMarkers, setOpen, exitEditing }) {
	const layer = { icon, menu, getMarkers, exitEditing, setOpen };
	layers.add(layer);
	icon.classList.add("mission-menu-trigger");
	icon.setAttribute("aria-controls", menu.id);
	icon.setAttribute("aria-expanded", "false");
	// A map marker can open this menu even while its toolbar or folder is hidden.
	document.body.append(menu);
	icon.addEventListener("click", event => {
		event.stopPropagation();
		if (event.detail > 1) return;
		const bounds = icon.getBoundingClientRect();
		// A folder's full-screen overlay intercepts map input even after the menu closes.
		const folder = icon.closest(".folder_icon_container")?.closest(".modal_outer");
		if (folder) closeModal(folder.id);
		activate(layer, bounds.left, bounds.bottom);
	});

	return () => {
		if (openLayer === layer) closeMenu();
		layers.delete(layer);
		menu.remove();
	};
}
