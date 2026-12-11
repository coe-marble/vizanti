// Read point features from one layer of a Mapbox Vector Tile (MVT v2).
// Field numbers are defined by vector_tile.proto.
const decoder = new TextDecoder();

function readVarint(data, cursor) {
	let value = 0;
	for (let shift = 0; shift < 70 && cursor.offset < data.length; shift += 7) {
		const byte = data[cursor.offset++];
		value += (byte & 127) * 2 ** shift;
		if (byte < 128) return value;
	}
	throw new TypeError("Invalid vector tile varint");
}

function* fields(data) {
	const cursor = { offset: 0 };
	while (cursor.offset < data.length) {
		const tag = readVarint(data, cursor);
		const wireType = tag % 8;
		const number = Math.floor(tag / 8);
		if (wireType === 0) {
			yield [number, readVarint(data, cursor)];
			continue;
		}
		let length;
		if (wireType === 2) length = readVarint(data, cursor);
		else if (wireType === 1) length = 8;
		else if (wireType === 5) length = 4;
		else throw new TypeError("Unsupported vector tile wire type");
		const end = cursor.offset + length;
		if (end > data.length) throw new TypeError("Truncated vector tile field");
		yield [number, data.subarray(cursor.offset, end)];
		cursor.offset = end;
	}
}

function signed(value) {
	return value % 2 ? -(value + 1) / 2 : value / 2;
}

function tileValue(data) {
	for (const [number, value] of fields(data)) {
		if (number === 1) return decoder.decode(value);
		if (number === 2 || number === 3) {
			const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
			return number === 2 ? view.getFloat32(0, true) : view.getFloat64(0, true);
		}
		if (number === 4 || number === 5) return value;
		if (number === 6) return signed(value);
		if (number === 7) return Boolean(value);
	}
}

function pointFeature(data, keys, values, extent) {
	let type;
	let tags;
	let geometry;
	for (const [number, value] of fields(data)) {
		if (number === 2) tags = value;
		if (number === 3) type = value;
		if (number === 4) geometry = value;
	}
	if (type !== 1 || !tags || !geometry) return [];
	const tagCursor = { offset: 0 };
	const properties = Object.create(null);
	while (tagCursor.offset < tags.length) {
		const key = keys[readVarint(tags, tagCursor)];
		const value = values[readVarint(tags, tagCursor)];
		if (key !== undefined) properties[key] = value;
	}
	const cursor = { offset: 0 };
	const command = readVarint(geometry, cursor);
	if (command % 8 !== 1) return [];
	const points = [];
	let x = 0;
	let y = 0;
	for (let count = 0; count < Math.floor(command / 8); count++) {
		x += signed(readVarint(geometry, cursor));
		y += signed(readVarint(geometry, cursor));
		points.push({ x: x / extent, y: y / extent, properties });
	}
	return points;
}

export function readVectorTilePoints(buffer, layerName) {
	for (const [tileField, layer] of fields(new Uint8Array(buffer))) {
		if (tileField !== 3) continue;
		const entries = [...fields(layer)];
		const name = entries.find(([number]) => number === 1)?.[1];
		if (!name || decoder.decode(name) !== layerName) continue;
		const extent = entries.find(([number]) => number === 5)?.[1] ?? 4096;
		const keys = entries.filter(([number]) => number === 3).map(([, value]) => decoder.decode(value));
		const values = entries.filter(([number]) => number === 4).map(([, value]) => tileValue(value));
		return entries.filter(([number]) => number === 2)
			.flatMap(([, feature]) => pointFeature(feature, keys, values, extent));
	}
	return [];
}
