/**
 * Un ZIP sin comprimir («store»), para bajar varias placas juntas (Agenda impresa › Instagram):
 * los PNG ya vienen comprimidos, así que comprimir de nuevo no achica nada y alcanza con poner
 * cada archivo con su CRC-32. Sin dependencias; nombres en UTF-8.
 */

/** La tabla del CRC-32 (el polinomio de ZIP). */
const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

/** @param {Uint8Array} data */
export function crc32(data) {
	let c = 0xffffffff;
	for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

/**
 * Arma el ZIP con los archivos en ese orden.
 * @param {{ name: string, data: Uint8Array }[]} files
 * @param {Date} [date] la fecha de los archivos (hora local, como la guarda ZIP)
 * @returns {Uint8Array}
 */
export function zipStore(files, date = new Date()) {
	const enc = new TextEncoder();
	const time =
		((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
	const day =
		((Math.max(0, date.getFullYear() - 1980) << 9) |
			((date.getMonth() + 1) << 5) |
			date.getDate()) &
		0xffff;
	/** @type {Uint8Array[]} */
	const parts = [];
	/** @type {Uint8Array[]} */
	const central = [];
	let offset = 0;
	for (const f of files) {
		const name = enc.encode(f.name);
		const crc = crc32(f.data);
		const size = f.data.length;
		const local = new Uint8Array(30 + name.length);
		const l = new DataView(local.buffer);
		l.setUint32(0, 0x04034b50, true);
		l.setUint16(4, 20, true);
		l.setUint16(6, 0x0800, true); // nombre en UTF-8
		l.setUint16(10, time, true);
		l.setUint16(12, day, true);
		l.setUint32(14, crc, true);
		l.setUint32(18, size, true);
		l.setUint32(22, size, true);
		l.setUint16(26, name.length, true);
		local.set(name, 30);
		const entry = new Uint8Array(46 + name.length);
		const c = new DataView(entry.buffer);
		c.setUint32(0, 0x02014b50, true);
		c.setUint16(4, 20, true);
		c.setUint16(6, 20, true);
		c.setUint16(8, 0x0800, true);
		c.setUint16(12, time, true);
		c.setUint16(14, day, true);
		c.setUint32(16, crc, true);
		c.setUint32(20, size, true);
		c.setUint32(24, size, true);
		c.setUint16(28, name.length, true);
		c.setUint32(42, offset, true);
		entry.set(name, 46);
		parts.push(local, f.data);
		central.push(entry);
		offset += local.length + size;
	}
	const centralSize = central.reduce((t, e) => t + e.length, 0);
	const end = new Uint8Array(22);
	const e = new DataView(end.buffer);
	e.setUint32(0, 0x06054b50, true);
	e.setUint16(8, files.length, true);
	e.setUint16(10, files.length, true);
	e.setUint32(12, centralSize, true);
	e.setUint32(16, offset, true);
	const all = [...parts, ...central, end];
	const out = new Uint8Array(all.reduce((t, p) => t + p.length, 0));
	let at = 0;
	for (const p of all) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}
