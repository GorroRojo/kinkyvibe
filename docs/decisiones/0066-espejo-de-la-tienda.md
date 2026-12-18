# 0066. Espejo de los productos de la tienda en D1, con los avisos solo como «cambió»

- Fecha: 2026-12-16
- Estado: Aceptada. Decidido por gorrite (alcance aprobado en el chat, 16/12; tarjeta de la Mesa
  `tienda-api-16dic`).

## Contexto

La tienda online es Tiendanube (unos 1.200 productos, muchos sin stock y marcas escritas de varias
formas). El sitio no tenía nada de Tiendanube, solo links. Para ver las marcas repetidas, cuáles
tienen perfil en Amigues y qué material enlaza a productos sin stock, el panel necesita los
productos a mano.

## Decisión

- El sitio guarda un **espejo de solo lectura** de los productos en D1 (`tienda_productos`): lo
  justo para el informe. **Nada de pedidos ni de clientes.**
- El espejo se llena con una **sincronización completa** en el cron de cada noche (06:00 UTC, el
  que ya existe; sin cron nuevo) y con «Sincronizar ahora» en el panel.
- Los **avisos (webhooks) de la tienda son solo un «este producto cambió»**: se controla que sean
  de nuestra tienda y se **vuelve a pedir el producto a la API**; nunca se guarda lo que trae el
  aviso (tampoco en un borrado). La firma (HMAC) se verifica si existe `TIENDANUBE_APP_SECRET`;
  sin ella, volver a pedir el producto es lo que lo mantiene seguro.
- Los avisos se registran solo desde producción (rama `main` y kinkyvibe.ar).
- **Este paso no escribe nada en la tienda.** Cambiar marcas va después, con vista previa y
  aplicar.
- Todo detrás del interruptor `tienda`, apagado por defecto; sin las variables de Tiendanube, todo
  se apaga solo.

## Descartado

- **Leer la API en cada página del panel**: lento (12 páginas de 100) y gasta el límite de
  pedidos.
- **Guardar lo que trae el aviso**: el cuerpo no trae el producto, y aunque lo trajera, sin firma
  cualquiera podría mandar uno falso.
- **Un cron nuevo** para la tienda: alcanza con el de cada noche más los avisos.

## Consecuencias

- La tabla se puede borrar entera: la próxima sincronización la vuelve a llenar.
- gorrite carga `TIENDANUBE_TOKEN`, `TIENDANUBE_STORE_ID` (y, si quiere, `TIENDANUBE_APP_SECRET`)
  en Cloudflare y aplica la migración 0092 ([tienda.md](../tienda.md)).
- Lo que venga (renombrar marcas, mostrar stock en el sitio) parte de este espejo.
