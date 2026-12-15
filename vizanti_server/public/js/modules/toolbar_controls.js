const fullscreenLabels = {
	enterFullscreen: "Full Screen",
	exitFullscreen: "Exit Full Screen",
	fullscreenFailed: "Could not change full screen mode.",
};

export function initializeFullscreenControl(button, status, translate = key => fullscreenLabels[key]) {
	const fullscreenDisplay = window.matchMedia("(display-mode: fullscreen)");
	const fullscreenSupported = document.fullscreenEnabled;

	function update() {
		const elementFullscreen = Boolean(document.fullscreenElement);
		// An installed app can already fill the display without a fullscreen element.
		button.hidden = !fullscreenSupported || (fullscreenDisplay.matches && !elementFullscreen);
		button.textContent = translate(elementFullscreen ? "exitFullscreen" : "enterFullscreen");
		if (!status.hidden) status.textContent = translate("fullscreenFailed");
	}

	if (fullscreenSupported) {
		button.addEventListener("click", async () => {
			try {
				if (document.fullscreenElement) {
					await document.exitFullscreen();
				} else {
					await document.documentElement.requestFullscreen({ navigationUI: "hide" });
				}
			} catch {
				status.hidden = false;
				update();
			}
		});
		document.addEventListener("fullscreenchange", () => {
			status.hidden = true;
			status.textContent = "";
			update();
		});
		fullscreenDisplay.addEventListener?.("change", update);
	}
	update();
	return update;
}

export function initializeToolbarControls() {
	const toolbar = document.getElementById("icon_bar");
	const controls = document.getElementById("icon_bar_controls") ?? document.createElement("div");
	controls.id = "icon_bar_controls";
	controls.setAttribute("data-preserve-vehicle-selection", "");
	controls.innerHTML = `
		<div id="icon_bar_control_strip">
			<button id="icon_bar_toggle" type="button" aria-controls="icon_bar"></button>
			<button id="fullscreen_toggle" type="button" hidden>Full Screen</button>
			<span id="fullscreen_status" role="status" hidden></span>
		</div>`;
	toolbar.after(controls);

	const toggle = controls.querySelector("#icon_bar_toggle");
	const fullscreenToggle = controls.querySelector("#fullscreen_toggle");
	const fullscreenStatus = controls.querySelector("#fullscreen_status");
	const rootStyle = document.documentElement.style;

	function updateToolbarHeight() {
		const pluginBarHeight = toolbar.inert ? 0 : toolbar.offsetHeight;
		rootStyle.setProperty("--vizanti-plugin-bar-height", `${pluginBarHeight}px`);
		rootStyle.setProperty("--vizanti-toolbar-height", `${pluginBarHeight + controls.offsetHeight}px`);
	}

	function setPluginsHidden(hidden) {
		toolbar.inert = hidden;
		toolbar.classList.toggle("icon-bar-collapsed", hidden);
		toggle.setAttribute("aria-expanded", String(!hidden));
		const label = hidden ? "Show plugins" : "Hide plugins";
		toggle.setAttribute("aria-label", label);
		toggle.title = label;
		updateToolbarHeight();
		window.dispatchEvent(new Event("iconbar_height_change"));
	}

	toolbar.hidden = false;
	setPluginsHidden(localStorage.getItem("iconBarHidden") === "true");
	toggle.addEventListener("click", () => {
		const hidden = !toolbar.inert;
		setPluginsHidden(hidden);
		localStorage.setItem("iconBarHidden", String(hidden));
	});

	initializeFullscreenControl(fullscreenToggle, fullscreenStatus);

	const sizeObserver = new ResizeObserver(updateToolbarHeight);
	sizeObserver.observe(toolbar);
	sizeObserver.observe(controls);
}
