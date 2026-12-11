import { Navsat } from "./navsat.js";
import { readVectorTilePoints } from "./vector_tile.js";

// The published OpenSeaMap harbour endpoint is unavailable. Use the World Port
// Index mirror for this layer. Marinas tagged in OSM appear in the seamarks.
const portIndex = "https://services9.arcgis.com/j1CY4yzWfwptbTWN/arcgis/rest/services/WorldPortIndex_WFL1/FeatureServer/0/query";
const seamarkTiles = "https://tiles.openwaters.io/seamap";
const seamarkZoom = 14;
const seamarkCache = new Map();
let harbourRequest;

async function fetchJson(url, params, signal) {
	const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const result = await response.json();
	if (result.error) throw new Error(result.error.message);
	return result;
}

async function loadHarbours() {
	const ports = [];
	let offset = 0;
	while (true) {
		const result = await fetchJson(portIndex, {
			where: "1=1", outFields: "PORT_NAME,COUNTRY,CHART", outSR: 4326, f: "json",
			orderByFields: "OBJECTID", resultRecordCount: 1000, resultOffset: offset,
		}, AbortSignal.timeout(10000));
		for (const { attributes, geometry } of result.features) {
			if (Number.isFinite(geometry?.x) && Number.isFinite(geometry?.y)) {
				ports.push({
					longitude: geometry.x, latitude: geometry.y, name: attributes.PORT_NAME,
					type: "Harbour",
					fields: [["Country", attributes.COUNTRY], ["Chart reference", attributes.CHART]],
					source: ["NGA World Port Index", "https://msi.nga.mil/Publications/WPI"],
				});
			}
		}
		if (!result.exceededTransferLimit || !result.features.length) return ports;
		offset += result.features.length;
	}
}

export function getHarbours() {
	harbourRequest ??= loadHarbours().catch(error => {
		harbourRequest = undefined;
		throw error;
	});
	return harbourRequest;
}

export async function getWikipediaPlaces({ latitude, longitude }, signal) {
	const result = await fetchJson("https://en.wikipedia.org/w/api.php", {
		action: "query", list: "geosearch", gscoord: `${latitude}|${longitude}`,
		gsradius: 10000, gslimit: 50, format: "json", origin: "*",
	}, signal);
	return result.query.geosearch.map(({ lat, lon, title, pageid }) => ({
		latitude: lat, longitude: lon, name: title, type: "Wikipedia place",
		source: ["Read on Wikipedia", `https://en.wikipedia.org/?curid=${encodeURIComponent(pageid)}`],
	}));
}

function readableTag(value) {
	return typeof value === "string" ? value.replaceAll("_", " ").replaceAll(";", ", ") : value;
}

function seamarkDetails(tags, { latitude, longitude }) {
	const kind = tags["seamark:type"] ?? tags.type;
	if (typeof kind !== "string" || !kind) return null;
	const fields = [
		["Category", readableTag(tags[`seamark:${kind}:category`] ?? tags.category)],
		["Shape", readableTag(tags[`seamark:${kind}:shape`] ?? tags.shape)],
		["Colour", readableTag(tags[`seamark:${kind}:colour`] ?? tags.color)],
		["Light", tags.light],
	];
	const lightLabels = {
		character: "Character", group: "Group", colour: "Colour",
		height: "Height (m)", period: "Period (s)", range: "Range (NM)",
	};
	for (const [key, value] of Object.entries(tags).sort()) {
		const light = /^seamark:light(?::(\d+))?:([a-z]+)$/.exec(key);
		if (!light || !Object.hasOwn(lightLabels, light[2])) continue;
		const [, number, property] = light;
		fields.push([`Light${number ? ` ${number}` : ""} · ${lightLabels[property]}`, readableTag(value)]);
	}
	return {
		latitude, longitude, name: tags["seamark:name"] || tags.name, type: readableTag(kind),
		fields, source: ["© Open Waters: Seamap · © OpenStreetMap contributors",
			"https://openwaters.io/charts/seamap/"],
	};
}

async function loadSeamarkTile(x, y, signal) {
	const key = `${seamarkZoom}/${x}/${y}`;
	if (seamarkCache.has(key)) return seamarkCache.get(key);
	const response = await fetch(`${seamarkTiles}/${key}.pbf`, { signal });
	if (!response.ok && response.status !== 404 && response.status !== 204) {
		throw new Error(`Seamark tile request failed with HTTP ${response.status}`);
	}
	const points = response.ok && response.status !== 204
		? readVectorTilePoints(await response.arrayBuffer(), "seamark") : [];
	const features = points.map(point => seamarkDetails(point.properties,
		Navsat.tileToCoord(x + point.x, y + point.y, seamarkZoom))).filter(Boolean);
	if (seamarkCache.size >= 64) seamarkCache.delete(seamarkCache.keys().next().value);
	seamarkCache.set(key, features);
	return features;
}

export async function getNearbySeamarks({ latitude, longitude }, radius, signal) {
	const limit = 85.05112878;
	if (Math.abs(latitude) > limit) return [];
	const latitudeDelta = radius / 110000;
	const longitudeDelta = latitudeDelta / Math.cos(latitude * Math.PI / 180);
	const northwest = Navsat.coordToTile(longitude - longitudeDelta,
		Math.min(limit, latitude + latitudeDelta), seamarkZoom);
	const southeast = Navsat.coordToTile(longitude + longitudeDelta,
		Math.max(-limit, latitude - latitudeDelta), seamarkZoom);
	const count = 2 ** seamarkZoom;
	const requests = [];
	for (let y = Math.max(0, northwest.y); y <= Math.min(count - 1, southeast.y); y++) {
		for (let x = northwest.x; x <= southeast.x; x++) {
			requests.push(loadSeamarkTile(((x % count) + count) % count, y, signal));
		}
	}
	const results = await Promise.allSettled(requests);
	const loaded = results.filter(result => result.status === "fulfilled");
	if (loaded.length === 0 && results.length) throw results[0].reason;
	return loaded.flatMap(result => result.value);
}
