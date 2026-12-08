import { describe, expect, it } from 'vitest';
import { crc32, zipStore } from './zip.js';

const enc = new TextEncoder();

describe('zipStore', () => {
	it('el CRC-32 es el de ZIP', () => {
		expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
		expect(crc32(new Uint8Array())).toBe(0);
	});

	it('cada archivo va entero, con su nombre, y el índice del final los encuentra', () => {
		const files = [
			{ name: '2026-12-agenda-01-portada.png', data: enc.encode('uno') },
			{ name: '2026-12-agenda-02-eventos.png', data: enc.encode('dos y más') }
		];
		const zip = zipStore(files, new Date(2026, 11, 2, 10, 30));
		const v = new DataView(zip.buffer);
		const end = zip.length - 22;
		expect(v.getUint32(end, true)).toBe(0x06054b50);
		expect(v.getUint16(end + 10, true)).toBe(2);
		let at = v.getUint32(end + 16, true);
		const dec = new TextDecoder();
		for (const f of files) {
			expect(v.getUint32(at, true)).toBe(0x02014b50);
			const nameLen = v.getUint16(at + 28, true);
			expect(dec.decode(zip.slice(at + 46, at + 46 + nameLen))).toBe(f.name);
			const local = v.getUint32(at + 42, true);
			expect(v.getUint32(local, true)).toBe(0x04034b50);
			expect(v.getUint32(local + 14, true)).toBe(crc32(f.data));
			const start = local + 30 + v.getUint16(local + 26, true);
			expect(dec.decode(zip.slice(start, start + f.data.length))).toBe(dec.decode(f.data));
			at += 46 + nameLen;
		}
	});
});
