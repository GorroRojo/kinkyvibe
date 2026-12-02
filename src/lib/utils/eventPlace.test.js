import { describe, expect, it } from 'vitest';
import {
	MAP_LINK_ERROR,
	checkMapLink,
	eventMode,
	eventPlace,
	eventPlaceSchema,
	hasOnlineTag,
	isOnlineEvent,
	isOnlinePlace,
	isOnlineWord,
	modalidadOf,
	placeLine,
	placeShort,
	recordedChoice,
	recordedFromChoice,
	recordedLine,
	recordedOf,
	regionAddress,
	salePlaceText,
	stripMdPlace,
	venuePlaceMeta,
	venueShortLabel
} from './eventPlace.js';
import { venueView } from './venues.js';

describe('link al mapa del «Dónde»', () => {
	it('vacío vale (es opcional)', () => {
		expect(checkMapLink('')).toEqual({ ok: true, url: '' });
		expect(checkMapLink('   ')).toEqual({ ok: true, url: '' });
		expect(checkMapLink(undefined)).toEqual({ ok: true, url: '' });
	});

	it('acepta https de OpenStreetMap y Google Maps', () => {
		for (const url of [
			'https://www.openstreetmap.org/?mlat=-34.6&mlon=-58.4#map=17/-34.6/-58.4',
			'https://openstreetmap.org/node/123',
			'https://osm.org/go/abc',
			'https://www.google.com/maps/place/Plaza+de+Prueba',
			'https://google.com/maps?q=-34.6,-58.4',
			'https://www.google.com.ar/maps/@-34.6,-58.4,17z',
			'https://maps.google.com/?q=plaza',
			'https://maps.app.goo.gl/AbCdEf123',
			'https://goo.gl/maps/AbCdEf123'
		]) {
			expect(checkMapLink(`  ${url} `), url).toMatchObject({ ok: true });
		}
		expect(checkMapLink('https://osm.org/go/abc')).toEqual({
			ok: true,
			url: 'https://osm.org/go/abc'
		});
	});

	it('rechaza lo que no es https de un sitio de mapas', () => {
		for (const url of [
			'http://www.openstreetmap.org/node/1',
			'javascript:alert(1)',
			'https://www.google.com/search?q=plaza',
			'https://openstreetmap.org.ejemplo.com/node/1',
			'https://ejemplo.com/maps',
			'https://usuario:clave@www.openstreetmap.org/',
			'https://www.openstreetmap.org:8443/',
			'www.openstreetmap.org/node/1',
			'https://www.openstreetmap.org/ con espacio',
			`https://www.openstreetmap.org/${'x'.repeat(500)}`
		]) {
			expect(checkMapLink(url), url).toEqual({ ok: false, message: MAP_LINK_ERROR });
		}
	});
});

describe('lo que muestran la página y el .ics', () => {
	const meta = {
		location: '  Plaza de Prueba, frente a la fuente ',
		location_map: 'https://www.openstreetmap.org/node/1'
	};

	it('sin lugar: el «Dónde» del .md y su link al mapa', () => {
		expect(eventPlace(meta)).toEqual({
			text: 'Plaza de Prueba, frente a la fuente',
			mapUrl: 'https://www.openstreetmap.org/node/1',
			fromVenue: false
		});
		// Sin nada cargado no se inventa que es online (antes decía «Online»).
		expect(eventPlace({})).toEqual({ text: '', mapUrl: '', fromVenue: false });
		// Un link que no sirve no se muestra.
		expect(eventPlace({ ...meta, location_map: 'http://ejemplo.com' }).mapUrl).toBe('');
	});

	it('con nombre y dirección, «Nombre · Dirección» (como un lugar); con uno solo, ese', () => {
		const both = { location_name: ' Galpón Inventado ', location: 'Calle Falsa 123' };
		expect(eventPlace(both).text).toBe('Galpón Inventado · Calle Falsa 123');
		// Solo el nombre (antes decía «Online»).
		expect(eventPlace({ location_name: 'Zona Inventada | Lugar de Prueba' }).text).toBe(
			'Zona Inventada | Lugar de Prueba'
		);
		expect(eventPlace({ location: 'Calle Falsa 123' }).text).toBe('Calle Falsa 123');
		// El mismo texto en los dos, una sola vez.
		expect(eventPlace({ location_name: 'Plaza Falsa', location: 'plaza falsa' }).text).toBe(
			'Plaza Falsa'
		);
	});

	it('«Online» solo si el evento es online', () => {
		const online = { text: 'Online', mapUrl: '', fromVenue: false };
		expect(eventPlace({ location: 'Online' })).toEqual(online);
		expect(eventPlace({ location: ' virtual ' })).toEqual(online);
		expect(eventPlace({ tags: ['charla', 'Online'] })).toEqual(online);
		expect(eventPlace({ modalidad: 'online', location_name: 'Sala Virtual' })).toEqual(online);
		// La etiqueta «Online» con dirección, o `modalidad: presencial`, no es online.
		expect(eventPlace({ tags: ['Online'], location: 'Calle Falsa 123' }).text).toBe(
			'Calle Falsa 123'
		);
		expect(isOnlinePlace({ modalidad: 'presencial', tags: ['Online'] })).toBe(false);
		// Un nombre de lugar con la etiqueta «Online» (quedada de otra edición) es presencial.
		expect(eventPlace({ location_name: 'Zona Inventada', tags: ['Online'] }).text).toBe(
			'Zona Inventada'
		);
		expect(isOnlinePlace({ location_name: 'Galpón Inventado' })).toBe(false);
		expect(isOnlinePlace({})).toBe(false);
	});

	it('con lugar vinculado («Sucede en»), manda el lugar y no se usa el link del .md', () => {
		expect(
			eventPlace(meta, { level: 'public', name: 'Lugar de Prueba', address: 'Calle Falsa 123' })
		).toEqual({ text: 'Lugar de Prueba · Calle Falsa 123', mapUrl: '', fromVenue: true });
		expect(eventPlace(meta, { level: 'area', area: 'Barrio Inventado' }).text).toBe(
			'Barrio Inventado'
		);
	});
});

describe('los datos estructurados (schema.org)', () => {
	const OFFLINE = 'https://schema.org/OfflineEventAttendanceMode';
	it('con «Dónde» (nombre, dirección o los dos), presencial con un Place', () => {
		expect(eventPlaceSchema({ location_name: 'Galpón Inventado' }, null)).toEqual({
			eventAttendanceMode: OFFLINE,
			location: { '@type': 'Place', name: 'Galpón Inventado' }
		});
		expect(
			eventPlaceSchema({ location_name: 'Galpón Inventado', location: 'Calle Falsa 123' }, null)
		).toEqual({
			eventAttendanceMode: OFFLINE,
			location: {
				'@type': 'Place',
				name: 'Galpón Inventado',
				address: { '@type': 'PostalAddress', streetAddress: 'Calle Falsa 123' }
			}
		});
	});

	it('el nombre del lugar nunca es el título del evento; sin nombre, sin `name`', () => {
		const out = eventPlaceSchema({ title: 'Fiesta de prueba', location: 'Calle Falsa 123' }, null);
		expect(out.location).toEqual({
			'@type': 'Place',
			address: { '@type': 'PostalAddress', streetAddress: 'Calle Falsa 123' }
		});
	});

	it('la región de las etiquetas completa la dirección que falta (ciudad o país, nunca calle)', () => {
		expect(regionAddress(['fiesta', 'Córdoba'])).toEqual({
			'@type': 'PostalAddress',
			addressLocality: 'Córdoba',
			addressRegion: 'Córdoba',
			addressCountry: 'AR'
		});
		expect(regionAddress(['amba'])?.addressLocality).toBe('Buenos Aires');
		expect(regionAddress(['Montevideo'])?.addressCountry).toBe('UY');
		expect(regionAddress(['Chile'])).toEqual({ '@type': 'PostalAddress', addressCountry: 'CL' });
		expect(regionAddress(['Región Inventada'])).toBeUndefined();
		expect(regionAddress(undefined)).toBeUndefined();
		// Sin «Dónde», con región: presencial con un Place sin nombre.
		expect(eventPlaceSchema({ title: 'Evento de prueba', tags: ['Córdoba'] }, null)).toEqual({
			eventAttendanceMode: OFFLINE,
			location: { '@type': 'Place', address: regionAddress(['Córdoba']) }
		});
		// Solo el nombre del «Dónde»: la región como dirección.
		expect(
			eventPlaceSchema({ location_name: 'Galpón Inventado', tags: ['AMBA'] }, null).location
		).toEqual({
			'@type': 'Place',
			name: 'Galpón Inventado',
			address: regionAddress(['AMBA'])
		});
		// Con la dirección del «Dónde», la región se suma (sin partir el texto).
		expect(
			eventPlaceSchema({ location: 'Calle Falsa 123', tags: ['AMBA'] }, null).location.address
		).toEqual({
			'@type': 'PostalAddress',
			streetAddress: 'Calle Falsa 123',
			addressLocality: 'Buenos Aires',
			addressCountry: 'AR'
		});
		// Online sigue online aunque tenga una región.
		expect(eventPlaceSchema({ location: 'Online', tags: ['AMBA'] }, null).location['@type']).toBe(
			'VirtualLocation'
		);
	});

	it('online, VirtualLocation; sin nada, ni modo ni lugar', () => {
		expect(eventPlaceSchema({ location: 'Online' }, null, 'https://example.com/sala')).toEqual({
			eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
			location: { '@type': 'VirtualLocation', url: 'https://example.com/sala' }
		});
		expect(eventPlaceSchema({ title: 'Evento de prueba' }, null)).toEqual({});
	});

	it('con lugar vinculado, presencial con lo que su nivel deja ver', () => {
		const out = eventPlaceSchema(
			{ location: 'Online' },
			{ level: 'public', name: 'Lugar de Prueba', address: 'Calle Falsa 123' }
		);
		expect(out.eventAttendanceMode).toBe(OFFLINE);
		expect(out.location.name).toBe('Lugar de Prueba');
	});
});

describe('un lugar vinculado manda sobre el «Dónde» del .md (salidas públicas)', () => {
	// Datos inventados.
	const MD = {
		title: 'Fiesta de prueba',
		location: 'Calle Del Archivo 111',
		location_name: 'Nombre Del Archivo',
		location_map: 'https://www.openstreetmap.org/node/111'
	};
	const VENUE = {
		title: 'Galpón Inventado',
		data: {
			address: 'Calle Del Lugar 222',
			area: 'Barrio Inventado',
			city: 'Ciudad Inventada',
			lat: -34.5,
			lng: -58.5,
			how_to_get_there: 'Tocar timbre inventado'
		}
	};
	/** @param {import('./venues.js').VenuePrivacy} level */
	const view = (level) => venueView(VENUE, level, '/amigues/galpon-inventado');
	const MD_TEXT = /Calle Del Archivo|Nombre Del Archivo|node\/111/;

	it('stripMdPlace saca los tres campos y deja el resto', () => {
		expect(stripMdPlace(MD)).toEqual({ title: 'Fiesta de prueba' });
		expect(MD.location).toBe('Calle Del Archivo 111'); // no toca el original
	});

	it('sin lugar, la meta como está', () => {
		expect(venuePlaceMeta(MD, null)).toBe(MD);
		expect(venuePlaceMeta(MD, undefined)).toBe(MD);
	});

	it('en cada nivel, nada del .md y solo lo que el nivel deja ver', () => {
		/** @type {Record<string, { location_name: string, location: string }>} */
		const expected = {
			public: { location_name: 'Galpón Inventado', location: 'Calle Del Lugar 222' },
			name: { location_name: 'Galpón Inventado', location: 'Galpón Inventado' },
			address: {
				location_name: 'Calle Del Lugar 222, Barrio Inventado, Ciudad Inventada',
				location: 'Calle Del Lugar 222, Barrio Inventado, Ciudad Inventada'
			},
			area: {
				location_name: 'Barrio Inventado, Ciudad Inventada',
				location: 'Barrio Inventado, Ciudad Inventada'
			},
			hidden: { location_name: 'Lugar a confirmar', location: 'Lugar a confirmar' }
		};
		for (const level of /** @type {const} */ (['public', 'name', 'address', 'area', 'hidden'])) {
			const meta = venuePlaceMeta(MD, view(level));
			expect(meta, level).toEqual({ title: 'Fiesta de prueba', ...expected[level] });
			const text = JSON.stringify(meta);
			expect(text, level).not.toMatch(MD_TEXT);
			expect(text, level).not.toContain('Tocar timbre');
			if (level !== 'public' && level !== 'name') expect(text, level).not.toContain('Galpón');
			if (level === 'name' || level === 'area' || level === 'hidden')
				expect(text, level).not.toContain('Calle Del Lugar');
			if (level === 'hidden') expect(text, level).not.toContain('Barrio');
		}
	});

	it('venueShortLabel: el nombre si se ve; si no, lo que se ve de la dirección', () => {
		expect(venueShortLabel(view('public'))).toBe('Galpón Inventado');
		expect(venueShortLabel(view('name'))).toBe('Galpón Inventado');
		expect(venueShortLabel(view('area'))).toBe('Barrio Inventado, Ciudad Inventada');
		expect(venueShortLabel({ level: 'area' })).toBe('Lugar a confirmar');
		expect(venueShortLabel({ level: 'hidden' })).toBe('Lugar a confirmar');
	});
});

describe('eventMode: la regla de online o presencial', () => {
	it('un lugar vinculado manda: presencial', () => {
		expect(eventMode({ tags: ['Online'] }, { hasVenue: true })).toBe('presencial');
		expect(eventMode({ modalidad: 'online' }, { hasVenue: true })).toBe('presencial');
	});

	it('`modalidad` manda sobre el «Dónde» y las etiquetas', () => {
		expect(eventMode({ modalidad: 'online', location: 'Calle Falsa 123' })).toBe('online');
		expect(eventMode({ modalidad: ' Virtual ' })).toBe('online');
		expect(eventMode({ modalidad: 'presencial', tags: ['Online'] })).toBe('presencial');
		expect(eventMode({ modalidad: 'PRESENCIAL' })).toBe('presencial');
		expect(modalidadOf({ modalidad: 'otra cosa' })).toBe('');
		expect(modalidadOf(null)).toBe('');
	});

	it('un «Dónde» que dice «Online», «Virtual», «Zoom»…: online', () => {
		for (const location of ['Online', ' virtual ', 'Zoom', 'Google Meet', 'Jitsi', 'por zoom']) {
			expect(eventMode({ location }), location).toBe('online');
		}
		expect(eventMode({ location_name: 'Online' })).toBe('online');
		// Con dirección, el nombre «Online» no alcanza.
		expect(eventMode({ location_name: 'Online', location: 'Calle Falsa 123' })).toBe('presencial');
		// La página también (antes mostraba «Zoom» con el pin de un lugar).
		expect(eventPlace({ location: 'Zoom' }).text).toBe('Online');
		expect(isOnlineWord('ONLÍNE')).toBe(true);
		expect(isOnlineWord('Online - Zoom')).toBe(false);
	});

	it('cualquier otro «Dónde»: presencial, aunque tenga la etiqueta Online', () => {
		expect(eventMode({ location: 'Calle Falsa 123', tags: ['Online'] })).toBe('presencial');
		expect(eventMode({ location_name: 'Galpón Inventado', tags: ['Online'] })).toBe('presencial');
	});

	it('sin «Dónde»: la etiqueta Online (o «virtual»); sin nada, no se sabe', () => {
		expect(eventMode({ tags: ['charla', 'Online'] })).toBe('online');
		expect(eventMode({ tags: [' virtual '] })).toBe('online');
		expect(eventMode({ tags: ['AMBA'] })).toBe('');
		expect(eventMode({})).toBe('');
		expect(eventMode(null)).toBe('');
		expect(hasOnlineTag('Online')).toBe(false);
	});

	it('isOnlinePlace es eventMode sin lugar vinculado', () => {
		expect(isOnlinePlace({ location: 'Zoom' })).toBe(true);
		expect(isOnlinePlace({ location_name: 'Galpón Inventado', tags: ['Online'] })).toBe(false);
	});
});

describe('isOnlineEvent: la venta de entradas usa la misma regla (eventMode)', () => {
	it('`modalidad` manda', () => {
		expect(isOnlineEvent({ modalidad: 'online', location: 'Calle Falsa 123' })).toBe(true);
		expect(isOnlineEvent({ modalidad: 'virtual' })).toBe(true);
		expect(isOnlineEvent({ modalidad: 'presencial', tags: ['Online'] })).toBe(false);
	});

	it('sin `modalidad`: el «Dónde» y, sin «Dónde», la etiqueta Online', () => {
		expect(isOnlineEvent({ tags: ['Online'] })).toBe(true);
		expect(isOnlineEvent({ tags: [' online '] })).toBe(true);
		expect(isOnlineEvent({ tags: ['Online'], location: 'Calle Falsa 123' })).toBe(false);
		expect(isOnlineEvent({ tags: ['AMBA'] })).toBe(false);
		expect(isOnlineEvent({})).toBe(false);
		expect(isOnlineEvent(null)).toBe(false);
	});

	it('con lugar vinculado, presencial', () => {
		expect(isOnlineEvent({ tags: ['Online'] }, { hasVenue: true })).toBe(false);
		expect(isOnlineEvent({ modalidad: 'online' }, { hasVenue: true })).toBe(false);
	});

	// Cambio decidido por gorrite: antes la venta tenía su propia regla y estos dos casos no
	// coincidían con la página. Ahora coinciden.
	it('coincide con eventMode en los dos casos que antes diferían', () => {
		// Etiqueta Online y solo un nombre de lugar: presencial en los dos.
		const named = { tags: ['Online'], location_name: 'Galpón Inventado' };
		expect(isOnlineEvent(named)).toBe(false);
		expect(eventMode(named)).toBe('presencial');
		// «Dónde» «Online» sin etiqueta ni modalidad: online en los dos.
		expect(isOnlineEvent({ location: 'Online' })).toBe(true);
		expect(eventMode({ location: 'Online' })).toBe('online');
	});
});

describe('textos del lugar', () => {
	it('placeLine: «Nombre · Dirección», lo que haya, el mismo texto una sola vez', () => {
		expect(placeLine(' Galpón Inventado ', 'Calle Falsa 123 ')).toBe(
			'Galpón Inventado · Calle Falsa 123'
		);
		expect(placeLine('Galpón Inventado', '')).toBe('Galpón Inventado');
		expect(placeLine(undefined, 'Calle Falsa 123')).toBe('Calle Falsa 123');
		expect(placeLine('Plaza Falsa', 'plaza falsa')).toBe('Plaza Falsa');
		expect(placeLine(null, undefined)).toBe('');
	});

	it('salePlaceText: «Online» si la venta lo dice; si no, «Nombre · Dirección»', () => {
		const place = { location_name: 'Galpón Inventado', location: 'Calle Falsa 123' };
		expect(salePlaceText(true, place)).toBe('Online');
		expect(salePlaceText(false, place)).toBe('Galpón Inventado · Calle Falsa 123');
		expect(salePlaceText(false, { location_name: 'Casa', location: 'Casa' })).toBe('Casa');
		expect(salePlaceText(false, null)).toBe('');
	});

	it('placeShort: «Online», el nombre o la dirección; sin nada, vacío', () => {
		expect(placeShort({ tags: ['Online'] })).toBe('Online');
		expect(placeShort({ location: 'Zoom' })).toBe('Online');
		expect(placeShort({ location_name: 'Galpón Inventado', location: 'Calle Falsa 123' })).toBe(
			'Galpón Inventado'
		);
		expect(placeShort({ location: 'Calle Falsa 123' })).toBe('Calle Falsa 123');
		expect(placeShort({ location_name: '', location: 'Calle Falsa 123' })).toBe('Calle Falsa 123');
		expect(placeShort({ tags: ['AMBA'] })).toBe('');
	});
});

/**
 * Con un lugar vinculado, lo que sale en los datos estructurados del evento según su nivel: nunca
 * más que la página (docs/amigues.md). La región es la etiqueta que la página ya muestra.
 */
describe('datos estructurados del evento con lugar, nivel por nivel (privacidad)', () => {
	const OFFLINE = 'https://schema.org/OfflineEventAttendanceMode';
	const VENUE = {
		title: 'Galpón Inventado',
		data: {
			kind: 'lugar',
			address: 'Calle Falsa 742',
			area: 'Barrio Inventado',
			city: 'Ciudad de Prueba',
			lat: -34.6,
			lng: -58.4,
			accessibility: 'Rampa en la entrada',
			how_to_get_there: 'Colectivo 999'
		}
	};
	const href = '/amigues/galpon-inventado';
	// El «Dónde» del .md tampoco tiene que salir: con lugar, manda el lugar.
	const META = {
		title: 'Fiesta de prueba',
		tags: ['AMBA'],
		location: 'Calle Del Archivo 111',
		location_name: 'Nombre Del Archivo'
	};
	const out = (/** @type {import('./venues.js').VenuePrivacy} */ level, meta = META) =>
		eventPlaceSchema(meta, venueView(VENUE, level, href));
	const text = (/** @type {any} */ o) => JSON.stringify(o);
	const NEVER = /Colectivo|Rampa|-34|-58|Archivo/;

	it('público: nombre, link y dirección estructurada', () => {
		const o = out('public');
		expect(o.eventAttendanceMode).toBe(OFFLINE);
		expect(o.location.name).toBe('Galpón Inventado');
		expect(o.location.url).toBe('https://kinkyvibe.ar/amigues/galpon-inventado');
		expect(o.location.address.streetAddress).toBe('Calle Falsa 742');
		expect(text(o)).not.toMatch(NEVER);
	});

	it('solo nombre: el nombre y la ciudad de la región, nunca la calle ni el barrio', () => {
		const o = out('name');
		expect(o.location.name).toBe('Galpón Inventado');
		expect(o.location.address).toEqual({
			'@type': 'PostalAddress',
			addressLocality: 'Buenos Aires',
			addressCountry: 'AR'
		});
		expect(text(o)).not.toMatch(/Falsa|742|Barrio Inventado|Ciudad de Prueba/);
		expect(text(o)).not.toMatch(NEVER);
	});

	it('solo dirección: la calle, sin el nombre ni el link', () => {
		const o = out('address');
		expect(o.location.address.streetAddress).toBe('Calle Falsa 742');
		expect(text(o)).not.toMatch(/Galpón|amigues|galpon/);
		expect(text(o)).not.toMatch(NEVER);
	});

	it('solo barrio: barrio y ciudad, sin calle, nombre ni link', () => {
		const o = out('area');
		expect(o.location.address.addressLocality).toBe('Barrio Inventado, Ciudad de Prueba');
		expect(text(o)).not.toMatch(/Falsa|742|Galpón|amigues|galpon/);
		expect(text(o)).not.toMatch(NEVER);
	});

	it('oculto: solo la región, sin nombre; sin región, sin lugar', () => {
		const o = out('hidden');
		expect(o).toEqual({
			eventAttendanceMode: OFFLINE,
			location: {
				'@type': 'Place',
				address: { '@type': 'PostalAddress', addressLocality: 'Buenos Aires', addressCountry: 'AR' }
			}
		});
		expect(text(o)).not.toMatch(/Falsa|742|Galpón|amigues|galpon|Barrio|Ciudad de Prueba/);
		expect(text(o)).not.toMatch(NEVER);
		expect(out('hidden', { ...META, tags: ['fiesta'] })).toEqual({
			eventAttendanceMode: OFFLINE
		});
	});
});

describe('¿Queda grabado? (`grabado`)', () => {
	it('true / false / sin la clave', () => {
		expect(recordedLine({ grabado: true })).toBe('Queda grabado');
		expect(recordedLine({ grabado: false })).toBe('No queda grabado');
		expect(recordedLine({})).toBe('');
		expect(recordedLine(null)).toBe('');
		expect(recordedLine(undefined)).toBe('');
	});

	it('acepta lo que se escribe a mano en el frontmatter', () => {
		for (const v of ['true', 'sí', 'Si', ' SÍ ', 'yes', '1', 1])
			expect(recordedOf({ grabado: v }), String(v)).toBe(true);
		for (const v of ['false', 'no', 'NO', '0', 0])
			expect(recordedOf({ grabado: v }), String(v)).toBe(false);
		for (const v of ['', 'quizás', null, [], {}]) expect(recordedOf({ grabado: v })).toBeNull();
	});

	it('las opciones del select van y vuelven', () => {
		expect(recordedChoice({ grabado: true })).toBe('si');
		expect(recordedChoice({ grabado: 'no' })).toBe('no');
		expect(recordedChoice({})).toBe('');
		expect(recordedFromChoice('si')).toBe(true);
		expect(recordedFromChoice('no')).toBe(false);
		expect(recordedFromChoice('')).toBeNull();
		expect(recordedFromChoice(undefined)).toBeNull();
	});
});
