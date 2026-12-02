import { Navsat } from "./navsat.js";

const mapLayers = new Map();
const coordinatesByReference = new WeakMap();

export function registerMapGeoreference(id, getProjection) {
	mapLayers.set(id, getProjection);
}

export function unregisterMapGeoreference(id) {
	mapLayers.delete(id);
	window.dispatchEvent(new Event("map_georeference_changed"));
}

function currentMap() {
	for (const getProjection of [...mapLayers.values()].reverse()) {
		const projection = getProjection();
		if (projection && invertible(projection.plane)) return projection;
	}
	return null;
}

export function horizontalPlane({ translation, rotation }, ignoreRotation = false) {
	const { w, x, y, z } = rotation;
	return {
		a: ignoreRotation ? 1 : 1 - 2 * (y * y + z * z),
		b: ignoreRotation ? 0 : 2 * (x * y - w * z),
		c: ignoreRotation ? 0 : 2 * (x * y + w * z),
		d: ignoreRotation ? 1 : 1 - 2 * (x * x + z * z),
		x: translation.x, y: translation.y, z: translation.z,
	};
}

function invertible({ a, b, c, d }) {
	return Math.abs(a * d - b * c) > 1e-10;
}

function project(plane, { x, y, z = 0 }) {
	return { x: plane.a * x + plane.b * y + plane.x, y: plane.c * x + plane.d * y + plane.y, z: z + plane.z };
}

function unproject(plane, point) {
	const { a, b, c, d } = plane;
	const determinant = a * d - b * c;
	const x = point.x - plane.x;
	const y = point.y - plane.y;
	return { x: (d * x - b * y) / determinant, y: (a * y - c * x) / determinant, z: (point.z ?? 0) - plane.z };
}

function framesConnected(tf, from, to) {
	return from === to || (tf.frame_list.has(from) && tf.frame_list.has(to)
		&& !tf.findPath(from, to).includes(null));
}

function transformPoint(tf, from, to, point) {
	if (!framesConnected(tf, from, to)) return null;
	return tf.transformPose(from, to, point, new Quaternion()).translation;
}

export function frameOriginLla(tf, frameId) {
	const origin = transformPoint(tf, frameId, "earth", { x: 0, y: 0, z: 0 });
	if (!origin || ![origin.x, origin.y, origin.z].every(Number.isFinite)
		|| Math.hypot(origin.x, origin.y, origin.z) < 6e6) return null;
	return Navsat.ecefToLla(origin.x, origin.y, origin.z);
}

export function captureMissionReference(tf, frameId) {
	const map = currentMap();
	const frame = tf.getAbsoluteTransform({ frameId });
	if (!map || !frame || !framesConnected(tf, frameId, tf.fixed_frame)) return null;

	const framePlane = horizontalPlane(frame);
	if (!invertible(framePlane)) return null;
	const { latitude, longitude, altitude } = map.origin;
	// Preserve the mission's meter grid and the WGS84 reference it was drawn against.
	return { frameId, datum: { latitude, longitude, altitude }, mapPlane: map.plane, framePlane };
}

export function missionProjection(reference, tf, frameId) {
	const storageFrame = reference?.frameId ?? frameId;
	const map = reference && currentMap();
	const origin = reference && Navsat.buildEnuOrigin(
		reference.datum.latitude, reference.datum.longitude, reference.datum.altitude,
	);
	const sameDatum = map && map.origin.latitude === origin.latitude
		&& map.origin.longitude === origin.longitude && map.origin.altitude === origin.altitude;
	let savedCoordinates;
	if (reference) {
		savedCoordinates = coordinatesByReference.get(reference);
		if (!savedCoordinates) {
			savedCoordinates = new WeakMap();
			coordinatesByReference.set(reference, savedCoordinates);
		}
	}

	function toLocalEnu(point) {
		return unproject(reference.mapPlane, project(reference.framePlane, point));
	}

	function toLla(point) {
		const cached = savedCoordinates.get(point);
		if (cached && cached.x === point.x && cached.y === point.y && cached.z === point.z) return cached.lla;
		const local = toLocalEnu(point);
		const lla = {
			...Navsat.enuGroundToLla(local.x, local.y, origin),
			altitude: origin.altitude + local.z,
		};
		savedCoordinates.set(point, { x: point.x, y: point.y, z: point.z, lla });
		return lla;
	}

	function fromLla({ latitude, longitude, altitude }) {
		const enu = Navsat.llaToEnu(latitude, longitude, undefined, origin);
		enu.z = altitude - origin.altitude;
		return unproject(reference.framePlane, project(reference.mapPlane, enu));
	}

	function fromFrame(point, fromFrame, { useEarth = true } = {}) {
		if (useEarth && reference && framesConnected(tf, fromFrame, "earth")) {
			const { x, y, z } = transformPoint(tf, fromFrame, "earth", point);
			return fromLla(Navsat.ecefToLla(x, y, z));
		}
		return transformPoint(tf, fromFrame, storageFrame, point);
	}

	function toFrame(point, targetFrame = frameId, { useEarth = true } = {}) {
		if (useEarth && reference && framesConnected(tf, "earth", targetFrame)) {
			const { latitude, longitude, altitude } = toLla(point);
			return transformPoint(tf, "earth", targetFrame, Navsat.llaToEcef(latitude, longitude, altitude));
		}
		return transformPoint(tf, storageFrame, targetFrame, point);
	}

	return {
		toView(point) {
			if (!map) return toFrame(point, tf.fixed_frame);
			if (sameDatum) return project(map.plane, toLocalEnu(point));
			const { latitude, longitude } = toLla(point);
			return project(map.plane, Navsat.llaToEnu(latitude, longitude, undefined, map.origin));
		},
		fromView(point) {
			if (!map) return fromFrame(point, tf.fixed_frame);
			const local = unproject(map.plane, point);
			if (sameDatum) return unproject(reference.framePlane, project(reference.mapPlane, local));
			const { latitude, longitude } = Navsat.enuGroundToLla(local.x, local.y, map.origin);
			return fromLla({ latitude, longitude, altitude: map.origin.altitude + local.z });
		},
		fromFrame,
		toFrame,
		canDisplay: Boolean(map) || framesConnected(tf, storageFrame, tf.fixed_frame)
			|| Boolean(reference && framesConnected(tf, "earth", tf.fixed_frame)),
	};
}
