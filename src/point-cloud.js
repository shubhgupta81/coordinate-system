const MAX_VERTICES = 100_000;
const MAX_ABS_COORDINATE = 10_000;
const MAX_LAS_COORDINATE = 1_000_000_000;
const PROPERTY_TYPES = {
  char: ['getInt8', 1], int8: ['getInt8', 1],
  uchar: ['getUint8', 1], uint8: ['getUint8', 1],
  short: ['getInt16', 2], int16: ['getInt16', 2],
  ushort: ['getUint16', 2], uint16: ['getUint16', 2],
  int: ['getInt32', 4], int32: ['getInt32', 4],
  uint: ['getUint32', 4], uint32: ['getUint32', 4],
  float: ['getFloat32', 4], float32: ['getFloat32', 4],
  double: ['getFloat64', 8], float64: ['getFloat64', 8]
};

function validatePoint(point, lineNumber) {
  if (![point.x, point.y, point.z].every(Number.isFinite)) throw new Error(`Point ${lineNumber} does not contain three finite coordinates.`);
  if ([point.x, point.y, point.z].some(value => Math.abs(value) > MAX_ABS_COORDINATE)) throw new Error('Coordinates exceed 10,000 m. Export this scan in meters and local coordinates.');
  return point;
}

function parsePlyHeader(headerText) {
  const lines = headerText.split(/\r?\n/).map(line => line.trim());
  if (lines[0] !== 'ply') throw new Error('This is not a PLY point cloud.');
  const format = lines.find(line => line.startsWith('format '))?.split(/\s+/)[1];
  if (!['ascii', 'binary_little_endian', 'binary_big_endian'].includes(format)) throw new Error('Unsupported PLY encoding. Use ASCII or binary PLY, or XYZ/CSV/TXT.');
  const count = Number(lines.find(line => /^element\s+vertex\s+\d+\s*$/.test(line))?.split(/\s+/)[2]);
  if (!Number.isInteger(count) || count < 1 || count > MAX_VERTICES) throw new Error(`PLY must contain between 1 and ${MAX_VERTICES.toLocaleString()} points.`);
  let inVertices = false;
  const properties = [];
  for (const line of lines) {
    if (line.startsWith('element ')) inVertices = /^element\s+vertex\s+\d+\s*$/.test(line);
    if (!inVertices || !line.startsWith('property ')) continue;
    const parts = line.split(/\s+/);
    if (parts[1] === 'list') throw new Error('PLY vertex list properties are not supported. Export only X/Y/Z points.');
    const [, type, name] = parts;
    const descriptor = PROPERTY_TYPES[type];
    if (!descriptor) throw new Error(`Unsupported PLY coordinate type: ${type}.`);
    properties.push({ name, type, bytes: descriptor[1] });
  }
  const axisIndices = ['x', 'y', 'z'].map(axis => properties.findIndex(property => property.name === axis));
  if (axisIndices.some(index => index < 0)) throw new Error('PLY vertices must include x, y, and z properties.');
  return { format, count, properties, axisIndices };
}

function readAsciiPly(text) {
  const marker = text.indexOf('end_header');
  if (marker < 0) throw new Error('The PLY header is incomplete.');
  const header = parsePlyHeader(text.slice(0, marker));
  if (header.format !== 'ascii') throw new Error('This PLY file uses binary data. Choose it directly from your device so the binary points can be read.');
  const bodyStart = text.indexOf('\n', marker);
  const body = text.slice(bodyStart < 0 ? marker + 10 : bodyStart + 1).trim().split(/\r?\n/);
  if (body.length < header.count) throw new Error('PLY point data ends before all declared vertices are present.');
  return body.slice(0, header.count).map((line, index) => {
    const values = line.trim().split(/\s+/).map(Number);
    const [x, y, z] = header.axisIndices.map(axisIndex => values[axisIndex]);
    return validatePoint({ x, y, z }, index + 1);
  });
}

function findBytes(bytes, sequence) {
  outer: for (let index = 0; index <= bytes.length - sequence.length; index += 1) {
    for (let offset = 0; offset < sequence.length; offset += 1) if (bytes[index + offset] !== sequence[offset]) continue outer;
    return index;
  }
  return -1;
}

function readBinaryPly(buffer) {
  const bytes = new Uint8Array(buffer);
  const marker = new TextEncoder().encode('end_header');
  const markerIndex = findBytes(bytes, marker);
  if (markerIndex < 0) throw new Error('The PLY header is incomplete.');
  let bodyOffset = markerIndex + marker.length;
  while (bodyOffset < bytes.length && bytes[bodyOffset] !== 10) bodyOffset += 1;
  if (bodyOffset >= bytes.length) throw new Error('The PLY header has no point data.');
  bodyOffset += 1;
  const header = parsePlyHeader(new TextDecoder().decode(bytes.subarray(0, markerIndex)));
  if (header.format === 'ascii') throw new Error('This is an ASCII PLY file; choose it as a text point cloud.');
  const littleEndian = header.format === 'binary_little_endian';
  const stride = header.properties.reduce((sum, property) => sum + property.bytes, 0);
  if (stride === 0 || bodyOffset + stride * header.count > buffer.byteLength) throw new Error('The PLY file ends before all vertex data is present.');
  const data = new DataView(buffer);
  const points = [];
  for (let index = 0; index < header.count; index += 1) {
    const values = [];
    let offset = bodyOffset + index * stride;
    for (const property of header.properties) {
      const [getter, bytesPerValue] = PROPERTY_TYPES[property.type];
      values.push(data[getter](offset, littleEndian));
      offset += bytesPerValue;
    }
    const [x, y, z] = header.axisIndices.map(axisIndex => values[axisIndex]);
    points.push(validatePoint({ x, y, z }, index + 1));
  }
  return points;
}

function readDelimited(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!lines.length) throw new Error('This point file is empty.');
  const delimiter = lines[0].includes(',') ? ',' : lines[0].includes('\t') ? '\t' : /\s+/;
  const fields = line => typeof delimiter === 'string' ? line.split(delimiter).map(value => value.trim()) : line.split(delimiter);
  const first = fields(lines[0]).map(value => value.toLowerCase());
  const hasHeader = ['x', 'y', 'z'].every(axis => first.includes(axis));
  const indices = hasHeader ? ['x', 'y', 'z'].map(axis => first.indexOf(axis)) : [0, 1, 2];
  const rows = hasHeader ? lines.slice(1) : lines;
  if (!rows.length || rows.length > MAX_VERTICES) throw new Error(`Point file must contain between 1 and ${MAX_VERTICES.toLocaleString()} points.`);
  return rows.map((line, index) => {
    const values = fields(line).map(value => Number(value));
    return validatePoint({ x: values[indices[0]], y: values[indices[1]], z: values[indices[2]] }, index + 1);
  });
}

export function parsePointCloud(text, filename = 'scan.xyz') {
  if (typeof text !== 'string' || !text.trim()) throw new Error('This scan file is empty.');
  return filename.toLowerCase().endsWith('.ply') || text.trimStart().startsWith('ply') ? readAsciiPly(text) : readDelimited(text);
}

export function parsePointCloudBuffer(buffer, filename = 'scan.ply') {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0) throw new Error('This scan file is empty.');
  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.las')) return readLas(buffer);
  if (!lowerName.endsWith('.ply')) throw new Error('Binary point-cloud import currently supports PLY and LAS files.');
  return readBinaryPly(buffer);
}

const LAS_MIN_RECORD_LENGTH = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];

function readLas(buffer) {
  const data = new DataView(buffer);
  const signature = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)));
  if (signature !== 'LASF') throw new Error('This is not a LAS LiDAR point-cloud file.');
  if (buffer.byteLength < 227) throw new Error('The LAS header is incomplete.');
  const major = data.getUint8(24), minor = data.getUint8(25);
  if (major !== 1 || minor > 4) throw new Error('Use an uncompressed LAS 1.0–1.4 file.');
  const headerSize = data.getUint16(94, true);
  const pointOffset = data.getUint32(96, true);
  const formatByte = data.getUint8(104);
  if (formatByte & 0xc0) throw new Error('Compressed or reserved LAS point formats are not supported. Use an uncompressed .las export.');
  const pointFormat = formatByte & 0x3f;
  if (pointFormat > 10 || (pointFormat >= 6 && minor < 4)) throw new Error('This LAS point record format is not supported. Export LAS point format 0–10.');
  const recordLength = data.getUint16(105, true);
  if (recordLength < LAS_MIN_RECORD_LENGTH[pointFormat]) throw new Error('The LAS point records are shorter than the declared format.');
  if (headerSize < 227 || pointOffset < headerSize || pointOffset > buffer.byteLength) throw new Error('The LAS point-data offset is invalid.');

  let pointCount = BigInt(data.getUint32(107, true));
  if (minor >= 4 && headerSize >= 375 && buffer.byteLength >= 255) {
    const extendedCount = data.getBigUint64(247, true);
    if (extendedCount > 0n) pointCount = extendedCount;
  }
  if (pointCount < 1n || pointCount > BigInt(MAX_VERTICES)) throw new Error(`LAS must contain between 1 and ${MAX_VERTICES.toLocaleString()} points.`);
  const count = Number(pointCount);
  if (pointOffset + count * recordLength > buffer.byteLength) throw new Error('The LAS file ends before all declared point records are present.');

  const scales = [131, 139, 147].map(offset => data.getFloat64(offset, true));
  const offsets = [155, 163, 171].map(offset => data.getFloat64(offset, true));
  if (!scales.every(value => Number.isFinite(value) && value > 0) || !offsets.every(Number.isFinite)) throw new Error('The LAS scale or offset values are invalid.');
  const points = [];
  for (let index = 0; index < count; index += 1) {
    const base = pointOffset + index * recordLength;
    const values = [0, 1, 2].map(axis => data.getInt32(base + axis * 4, true) * scales[axis] + offsets[axis]);
    if (!values.every(Number.isFinite) || values.some(value => Math.abs(value) > MAX_LAS_COORDINATE)) throw new Error(`LAS point ${index + 1} has invalid coordinates.`);
    points.push({ x: values[0], y: values[1], z: values[2] });
  }
  return points;
}
