const messages = {
	en: {
		operatorTitle: "Vizanti Operator", settingsFile: "Settings file", language: "Language", vehicle: "Vehicle",
		addMission: "Add mission", options: "Options", missionName: "Mission name", targetRadius: "Target stand-off (m)",
		enterFullscreen: "Full Screen", exitFullscreen: "Exit Full Screen", fullscreenFailed: "Could not change full screen mode.",
		goToPoint: "Go To Point",
		mapVisibility: "Map visibility", mapLayers: "Map layers", vehicles: "Vehicles", missions: "Missions",
		satelite: "Chart", map: "Occupancy map", grid: "Map grid", gridcells: "Grid cells", ais: "AIS vessels", path: "Path",
		chartLayers: "Chart overlays", chartBackground: "Background", satelliteImagery: "Satellite imagery", noBackground: "None",
		seamarks: "Seamarks", harbours: "Harbours", sport: "Sport and recreation", depthShading: "GEBCO depth shading",
		soundings: "Depth soundings", off: "Off", soundingSpacing: "{count} m spacing", contours: "Depth contours",
		chartGrid: "Latitude and longitude grid", compass: "Compass rose", wikipedia: "Wikipedia places",
		chartLayerHelp: "Select a chart marker to see its details.",
		loading: "Loading settings…", noSettings: "No operator settings files are available.",
		noVehicles: "This file has no configured vehicles.", settingsNotFound: "The settings file was not found.",
		invalidLayout: "This file does not contain valid Vizanti settings.", layoutUnavailable: "Could not load operator settings.",
		workspaceUnavailable: "Shared settings could not sync. Reconnecting…",
		workspaceChanged: "Shared settings changed. The update will load once editing and navigation finish.",
		workspaceConflict: "Another device changed the same settings. The shared version will load when you finish editing.",
		waypoints: "Waypoint mission", survey: "Survey mission", target: "Target navigation",
		waypointsShort: "Route {count}", surveyShort: "Survey {count}", start: "Start", stop: "Stop",
		edit: "Edit on map", focus: "Focus on map", settings: "Settings", hide: "Hide on map", show: "Show on map",
		removeMission: "Remove mission", clearWaypoints: "Clear waypoints", clearSurvey: "Clear survey",
		reverse: "Reverse waypoint order", startClosest: "Start at the closest waypoint",
		margin: "Display margin (m)", spacing: "Line spacing (m)", angle: "Line angle (°)",
		turnaround: "Turnaround distance (m)", directTransit: "Allow direct transit across gaps",
		crosshatch: "Repeat at 90°", resetEndpoints: "Reset start and finish",
		chooseVehicle: "Select a vehicle", missingVehicle: "Select a vehicle for this mission.",
		cannotProject: "The mission cannot be sent from this map yet.", waitingSurvey: "Generating the survey path…",
		invalidSurvey: "The survey could not be generated.", drawSurvey: "Mark at least three boundary points.",
		drawWaypoints: "Add at least one waypoint.",
		clearWaypointsConfirm: "Clear all waypoints?", clearSurveyConfirm: "Clear all survey points?",
		vehicleLog: "Vehicle log", log: "Log", noActivity: "No vehicle activity recorded.",
		cancelAll: "Cancel vehicle missions", cancellingAll: "Cancelling vehicle missions…",
		cancelledCount: "{count} goals accepted cancellation.", cancelIncomplete: "Some cancellations could not be confirmed.",
		cancelAllFailed: "Could not cancel vehicle missions.", ready: "Ready", attention: "Waiting for map or vehicle data.",
		unavailable: "Currently unavailable.", activityUpdate: "Vehicle activity updated.",
		missionSending: "{mission} · Sending {count} poses…", missionAccepted: "{mission} · Accepted",
		missionProgress: "{mission} · {count} poses remaining", missionCompleted: "{mission} · Completed",
		missionCancelled: "{mission} · Cancelled", missionCancelling: "{mission} · Cancelling…",
		missionFailed: "{mission} · Failed", missionCancelFailed: "{mission} · Could not cancel",
		noActiveMission: "No active mission.", maneuver: "Maneuver", approach: "Approach",
		orbitClockwise: "Orbit clockwise", orbitCounterclockwise: "Orbit counterclockwise",
		targetSnapshot: "Uses the target position reported when you submit.", submitTarget: "Submit target",
		cancelNavigation: "Cancel navigation", close: "Close", aisVessel: "AIS vessel", setTarget: "Set target",
		latitude: "Latitude", longitude: "Longitude", heading: "Heading", course: "Course", speed: "Speed",
		source: "Source", targetUnavailable: "No current target position.", invalidRadius: "Enter a stand-off of 0 m or more.",
		coordinates: "Coordinates", seamark: "Seamark", harbour: "Harbour", chartFeature: "Chart feature",
		couldNotLoadChart: "Chart details could not be loaded.", harboursUnavailable: "Harbours unavailable",
		wikipediaUnavailable: "Wikipedia places unavailable", wikipediaZoom: "Zoom in to see Wikipedia places",
		mapUnavailable: "Map tiles unavailable", chartSource: "Open source",
		north: "N", country: "Country", "chart reference": "Chart reference", type: "Type",
		"wikipedia place": "Wikipedia place", "openstreetmap contributors": "OpenStreetMap contributors",
		"openseamap contributors": "OpenSeaMap contributors",
		targetSending: "Sending target {name} at {distance} m stand-off…", targetPlanning: "Planning a stand-off route.",
		targetFollowing: "Following the stand-off route.", targetProgress: "Target navigation in progress.",
	},
	hr: {
		operatorTitle: "Vizanti za operatere", settingsFile: "Datoteka postavki", language: "Jezik", vehicle: "Vozilo",
		addMission: "Dodaj misiju", options: "Opcije", missionName: "Naziv misije", targetRadius: "Odmak od cilja (m)",
		enterFullscreen: "Cijeli zaslon", exitFullscreen: "Izađi iz cijelog zaslona", fullscreenFailed: "Promjena prikaza preko cijelog zaslona nije uspjela.",
		goToPoint: "Idi do točke",
		mapVisibility: "Vidljivost na karti", mapLayers: "Slojevi karte", vehicles: "Vozila", missions: "Misije",
		satelite: "Pomorska karta", map: "Karta zauzetosti", grid: "Mreža karte", gridcells: "Ćelije mreže", ais: "AIS plovila", path: "Putanja",
		chartLayers: "Slojevi pomorske karte", chartBackground: "Podloga", satelliteImagery: "Satelitske snimke", noBackground: "Bez podloge",
		seamarks: "Pomorske oznake", harbours: "Luke", sport: "Sport i rekreacija", depthShading: "Sjenčanje dubina GEBCO",
		soundings: "Mjerenja dubine", off: "Isključeno", soundingSpacing: "Razmak {count} m", contours: "Izobate",
		chartGrid: "Mreža zemljopisne širine i dužine", compass: "Ruža kompasa", wikipedia: "Lokacije s Wikipedije",
		chartLayerHelp: "Odaberite oznaku na karti za prikaz pojedinosti.",
		loading: "Učitavanje postavki…", noSettings: "Nema dostupnih datoteka postavki.",
		noVehicles: "Ova datoteka ne sadrži konfigurirana vozila.", settingsNotFound: "Datoteka postavki nije pronađena.",
		invalidLayout: "Datoteka ne sadrži valjane postavke za Vizanti.", layoutUnavailable: "Učitavanje postavki nije uspjelo.",
		workspaceUnavailable: "Sinkronizacija zajedničkih postavki nije uspjela. Ponovno povezivanje…",
		workspaceChanged: "Zajedničke su postavke promijenjene. Promjene će se učitati nakon uređivanja i navigacije.",
		workspaceConflict: "Drugi je uređaj promijenio iste postavke. Zajednička verzija učitat će se kad završite uređivanje.",
		waypoints: "Misija po točkama", survey: "Snimanje područja", target: "Navigacija do cilja",
		waypointsShort: "Ruta {count}", surveyShort: "Snimanje {count}", start: "Pokreni", stop: "Zaustavi",
		edit: "Uredi na karti", focus: "Prikaži na karti", settings: "Postavke", hide: "Sakrij na karti", show: "Prikaži na karti",
		removeMission: "Ukloni misiju", clearWaypoints: "Obriši točke rute", clearSurvey: "Obriši područje",
		reverse: "Obrni redoslijed točaka", startClosest: "Počni od najbliže točke",
		margin: "Prikaz margine (m)", spacing: "Razmak između linija (m)", angle: "Kut linija (°)",
		turnaround: "Udaljenost za okret (m)", directTransit: "Dopusti izravan prijelaz preko praznina",
		crosshatch: "Ponovi pod kutom od 90°", resetEndpoints: "Vrati početak i kraj",
		chooseVehicle: "Odaberite vozilo", missingVehicle: "Odaberite vozilo za ovu misiju.",
		cannotProject: "Misija se još ne može poslati s ove karte.", waitingSurvey: "Izrada putanje za snimanje…",
		invalidSurvey: "Izrada putanje za snimanje nije uspjela.", drawSurvey: "Označite najmanje tri rubne točke.",
		drawWaypoints: "Dodajte najmanje jednu točku rute.",
		clearWaypointsConfirm: "Obrisati sve točke rute?", clearSurveyConfirm: "Obrisati sve rubne točke?",
		vehicleLog: "Dnevnik vozila", log: "Dnevnik", noActivity: "Nema zabilježenih aktivnosti vozila.",
		cancelAll: "Otkaži misije vozila", cancellingAll: "Otkazivanje misija vozila…",
		cancelledCount: "Prihvaćeno je otkazivanje ciljeva ({count}).", cancelIncomplete: "Neka otkazivanja nisu potvrđena.",
		cancelAllFailed: "Otkazivanje misija nije uspjelo.", ready: "Spremno", attention: "Čekaju se podaci karte ili vozila.",
		unavailable: "Trenutačno nedostupno.", activityUpdate: "Aktivnost vozila je ažurirana.",
		missionSending: "{mission} · Slanje točaka ({count})…", missionAccepted: "{mission} · Prihvaćeno",
		missionProgress: "{mission} · Preostalo točaka ({count})", missionCompleted: "{mission} · Dovršeno",
		missionCancelled: "{mission} · Otkazano", missionCancelling: "{mission} · Otkazivanje…",
		missionFailed: "{mission} · Neuspjelo", missionCancelFailed: "{mission} · Otkazivanje nije uspjelo",
		noActiveMission: "Nema aktivne misije.", maneuver: "Manevar", approach: "Prilaz",
		orbitClockwise: "Kruži u smjeru kazaljke na satu", orbitCounterclockwise: "Kruži suprotno od kazaljke na satu",
		targetSnapshot: "Koristi se položaj cilja prijavljen u trenutku slanja.", submitTarget: "Pošalji cilj",
		cancelNavigation: "Otkaži navigaciju", close: "Zatvori", aisVessel: "AIS plovilo", setTarget: "Postavi cilj",
		latitude: "Geografska širina", longitude: "Geografska dužina", heading: "Pramčani smjer", course: "Kurs", speed: "Brzina",
		source: "Izvor", targetUnavailable: "Trenutačni položaj cilja nije dostupan.", invalidRadius: "Unesite odmak od najmanje 0 m.",
		coordinates: "Koordinate", seamark: "Pomorska oznaka", harbour: "Luka", chartFeature: "Objekt na karti",
		couldNotLoadChart: "Podaci o objektu na karti nisu dostupni.", harboursUnavailable: "Podaci o lukama nisu dostupni",
		wikipediaUnavailable: "Lokacije s Wikipedije nisu dostupne", wikipediaZoom: "Povećajte kartu za prikaz lokacija s Wikipedije",
		mapUnavailable: "Podloga karte nije dostupna", chartSource: "Otvori izvor",
		north: "S", country: "Država", "chart reference": "Oznaka karte", type: "Vrsta",
		"wikipedia place": "Lokacija s Wikipedije", "openstreetmap contributors": "Suradnici OpenStreetMapa",
		"openseamap contributors": "Suradnici OpenSeaMapa",
		targetSending: "Slanje cilja {name} s odmakom od {distance} m…", targetPlanning: "Planiranje rute s odmakom.",
		targetFollowing: "Praćenje planirane rute s odmakom.", targetProgress: "Navigacija do cilja je u tijeku.",
	},
};

const storageKey = `vizanti:${base_url}:operator-language`;
let preferred;
try { preferred = localStorage.getItem(storageKey); } catch { /* Optional storage. */ }
let locale = [preferred, ...(navigator.languages ?? [navigator.language]), "en"]
	.map(value => value?.split("-")[0]).find(value => Object.hasOwn(messages, value));

export function operatorText(key, parameters = {}) {
	const phrase = messages[locale][key] ?? messages.en[key] ?? "";
	return phrase.replace(/\{(\w+)\}/g, (_, name) => {
		const value = parameters[name];
		return typeof value === "number" ? value.toLocaleString(locale) : value ?? "";
	});
}

export function defaultMissionName(type, id) {
	const sequence = /_(\d+)$/.exec(id);
	const count = sequence ? Number(sequence[1]) + 1 : undefined;
	if (window.vizantiOperator) {
		if (count === undefined) return operatorText(type);
		return operatorText(type === "survey" ? "surveyShort" : "waypointsShort", { count });
	}
	const label = type === "survey" ? "Survey" : "Route";
	return count === undefined ? label : `${label} ${count}`;
}

export function translateOperatorContent(root = document) {
	for (const element of root.querySelectorAll("[data-i18n]")) {
		const count = element.dataset.i18nCount;
		element.textContent = operatorText(element.dataset.i18n, count === undefined ? {} : { count: Number(count) });
	}
}

export function operatorLocale() { return locale; }

export function setOperatorLocale(language) {
	if (!Object.hasOwn(messages, language)) return;
	locale = language;
	document.documentElement.lang = language;
	try { localStorage.setItem(storageKey, language); } catch { /* Optional storage. */ }
	translateOperatorContent();
	window.dispatchEvent(new Event("operator_language_changed"));
}
