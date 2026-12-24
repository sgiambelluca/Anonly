<!-- CONTEXT: scope=adr | dependencias=adr/ADR-158-El-Raster-De-OCR-Viaja-Codificado.md,adr/ADR-232-El-Render-Suelta-Las-Imagenes-De-La-Pagina-Al-Terminar-De-Dibujarla.md,adr/ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md | audiencia=humanos+IA | fase=1.3 -->

# ADR-261: Los lienzos se sueltan apenas se usan

- Estado: Aceptado por el mantenedor el 2026-12-24
- Fecha: 2026-12-23
- Alcance: `render-engine`, `pdf-engine`, `ocr-engine`, `convert-engine`, façade
- Relacionados: [ADR-158](ADR-158-El-Raster-De-OCR-Viaja-Codificado.md),
  [ADR-232](ADR-232-El-Render-Suelta-Las-Imagenes-De-La-Pagina-Al-Terminar-De-Dibujarla.md),
  [ADR-258](ADR-258-Convertir-Archivos-Suma-Comparar-Limpiar-Y-El-Clic-Derecho.md)

## Contexto

Al pasar a Word un escaneo largo, el pico de memoria de la aplicación llegó a entre 2 y 3,8 GB. Entre 0,6 y 1,7 GB eran
del proceso de la placa de video: ahí viven los píxeles de un `OffscreenCanvas`, y el recolector de basura de cada
worker no los ve. Un lienzo de una hoja a 200 ppp ocupa 15 MB y queda vivo hasta que al recolector se le ocurre pasar.
En una computadora sin placa dedicada esa memoria sale de la misma RAM.

El OCR Engine ya suelta los suyos con `width = 0; height = 0`. Los demás motores no.

## Decisión

1. **Quien crea un lienzo lo suelta apenas saca sus píxeles o lo codifica**, también si falla la codificación: pone su
   ancho y su alto en 0. Vale para el Render Engine, el PDF Engine y el Convert Engine.
2. **Un lienzo que solo va y vuelve de píxeles se pide con `willReadFrequently: true`**, para que nazca en memoria común y
   no se copie a la placa. Son las imágenes que saca `pdf.readLayout`, las que decodifica o pasa a otro formato el
   Convert Engine, y la hoja y las franjas que decodifica el OCR Engine. Son copias 1 a 1 o achiques de una foto.
3. **El lienzo donde se dibuja una página no cambia de lugar.** Dibujarlo en memoria común mueve algunos píxeles de los
   bordes de las letras, y eso cambia lo que lee el OCR en la anonimización.
4. **Antes de leer escaneos, el conversor termina los workers que no va a usar**: el que leyó la forma de las páginas y
   el que arma el archivo. Leer es lo que más memoria pide, y crear un worker de nuevo cuesta décimas de segundo.

## Consecuencias

- Ningún píxel cambia en el Render Engine: el lienzo se suelta después de leerlo.
- No hay cambio de contrato ni de configuración.

## Descartado

- **Reusar un lienzo por worker**: ahorra poco más y obliga a limpiarlo entre páginas de distinto tamaño.
- **Apagar la aceleración de toda la aplicación**: haría más lentas la vista previa y la interfaz.
