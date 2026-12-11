const MAX_VERTICES = 100_000;
const MAX_ABS_COORDINATE = 10_000;

function validatePoint(point, lineNumber) {
  if (![point.x, point.y, point.z].every(Number.isFinite)) throw new Error(`Point ${lineNumber} does not contain three finite coordinates.`);
  if ([point.x, point.y, point.z].some(value => Math.abs(value) > MAX_ABS_COORDINATE)) throw new Error('Coordinates exceed 10,000 m. Export this scan in meters and local coordinates.');
  return point;
}

function readAsciiPly(text) {
  const headerEnd = text.indexOf('end_header');
  if (headerEnd < 0) throw new Error('The PLY header is incomplete.');
  const header = text.slice(0, headerEnd).split(/\r?\n/);
  if (!header.some(line => /^format\s+ascii\s+1\.0\s*$/.test(line.trim()))) throw new Error('Only ASCII PLY point clouds are supported. Export as ASCII PLY or XYZ/CSV.');
  const countLine = header.find(line => /^element\s+vertex\s+\d+\s*$/.test(line.trim()));
  const count = Number(countLine?.trim().split(/\s+/)[2]);
  if (!Number.isInteger(count) || count < 1 || count > MAX_VERTICES) throw new Error(`PLY must contain between 1 and ${MAX_VERTICES.toLocaleString()} points.`);
  const properties = header.filter(line => /^property\s+\S+\s+\S+\s*$/.test(line.trim())).map(line => line.trim().split(/\s+/).at(-1));
  const indices = ['x', 'y', 'z'].map(axis => properties.indexOf(axis));
  if (indices.some(index => index < 0)) throw new Error('PLY vertices must include x, y, and z properties.');
  const body = text.slice(headerEnd + 'end_header'.length).trim().split(/\r?\n/);
  if (body.length < count) throw new Error('PLY point data ends before all declared vertices are present.');
  return body.slice(0, count).map((line, index) => {
    const values = line.trim().split(/\s+/).map(Number);
    return validatePoint({ x: values[indices[0]], y: values[indices[1]], z: values[indices[2]] }, index + 1);
  });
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
  const isPly = filename.toLowerCase().endsWith('.ply') || text.trimStart().startsWith('ply');
  return isPly ? readAsciiPly(text) : readDelimited(text);
}
