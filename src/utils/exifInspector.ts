import type { ExtractedMetadata } from '../types.ts';

function readUint16(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, littleEndian);
}

function readUint32(view: DataView, offset: number, littleEndian: boolean): number {
  if (offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, littleEndian);
}

function readAscii(view: DataView, offset: number, length: number): string {
  const end = Math.min(view.byteLength, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    const code = view.getUint8(i);
    if (code === 0) break;
    if (code >= 32 && code <= 126) {
      out += String.fromCharCode(code);
    }
  }
  return out.trim();
}

function readRational(view: DataView, offset: number, littleEndian: boolean): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, littleEndian);
  const den = view.getUint32(offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function readTagString(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean
): string {
  const type = readUint16(view, entryOffset + 2, littleEndian);
  const count = readUint32(view, entryOffset + 4, littleEndian);
  if (type !== 2 || count === 0) return '';
  const dataOffset = count <= 4 ? entryOffset + 8 : tiffStart + readUint32(view, entryOffset + 8, littleEndian);
  return readAscii(view, dataOffset, Math.min(count, 256));
}

function readTagRational(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean
): number | null {
  const type = readUint16(view, entryOffset + 2, littleEndian);
  if (type !== 5 && type !== 10) return null;
  const valOffset = tiffStart + readUint32(view, entryOffset + 8, littleEndian);
  return readRational(view, valOffset, littleEndian);
}

function readTagShortOrLong(
  view: DataView,
  entryOffset: number,
  littleEndian: boolean
): number | null {
  const type = readUint16(view, entryOffset + 2, littleEndian);
  if (type === 3) return readUint16(view, entryOffset + 8, littleEndian);
  if (type === 4) return readUint32(view, entryOffset + 8, littleEndian);
  return null;
}

function readGpsCoord(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  littleEndian: boolean
): number | null {
  const count = readUint32(view, entryOffset + 4, littleEndian);
  if (count < 3) return null;
  const base = tiffStart + readUint32(view, entryOffset + 8, littleEndian);
  const deg = readRational(view, base, littleEndian);
  const min = readRational(view, base + 8, littleEndian);
  const sec = readRational(view, base + 16, littleEndian);
  if (deg === null || min === null || sec === null) return null;
  return deg + min / 60 + sec / 3600;
}

function parseJpegExif(buffer: ArrayBuffer): ExtractedMetadata['tags'] {
  const view = new DataView(buffer);
  const tags: ExtractedMetadata['tags'] = [];
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
    return tags;
  }

  let offset = 2;
  while (offset + 4 < view.byteLength) {
    const marker = view.getUint16(offset, false);
    if ((marker & 0xff00) !== 0xff00) break;
    if (marker === 0xffda || marker === 0xffd9) break;

    const segLen = view.getUint16(offset + 2, false);
    if (marker === 0xffe1 && segLen >= 10) {
      const header = readAscii(view, offset + 4, 4);
      if (header === 'Exif') {
        const tiffStart = offset + 10;
        const endianMarker = readUint16(view, tiffStart, false);
        const littleEndian = endianMarker === 0x4949;
        if (endianMarker !== 0x4949 && endianMarker !== 0x4d4d) break;

        const firstIfdRel = readUint32(view, tiffStart + 4, littleEndian);
        const ifd0Offset = tiffStart + firstIfdRel;
        const ifd0Count = readUint16(view, ifd0Offset, littleEndian);

        let exifIfdOffset = 0;
        let gpsIfdOffset = 0;

        for (let i = 0; i < ifd0Count; i++) {
          const entry = ifd0Offset + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          const tagId = readUint16(view, entry, littleEndian);

          if (tagId === 0x010f) {
            const val = readTagString(view, tiffStart, entry, littleEndian);
            if (val) tags.push({ label: 'Camera Make', value: val, category: 'camera' });
          } else if (tagId === 0x0110) {
            const val = readTagString(view, tiffStart, entry, littleEndian);
            if (val) tags.push({ label: 'Camera Model', value: val, category: 'camera' });
          } else if (tagId === 0x0131) {
            const val = readTagString(view, tiffStart, entry, littleEndian);
            if (val) tags.push({ label: 'Software', value: val, category: 'file' });
          } else if (tagId === 0x0132) {
            const val = readTagString(view, tiffStart, entry, littleEndian);
            if (val) tags.push({ label: 'Modified Date', value: val, category: 'capture' });
          } else if (tagId === 0x8769) {
            exifIfdOffset = tiffStart + readUint32(view, entry + 8, littleEndian);
          } else if (tagId === 0x8825) {
            gpsIfdOffset = tiffStart + readUint32(view, entry + 8, littleEndian);
          }
        }

        if (exifIfdOffset > tiffStart && exifIfdOffset + 2 < view.byteLength) {
          const exifCount = readUint16(view, exifIfdOffset, littleEndian);
          for (let i = 0; i < exifCount; i++) {
            const entry = exifIfdOffset + 2 + i * 12;
            if (entry + 12 > view.byteLength) break;
            const tagId = readUint16(view, entry, littleEndian);

            if (tagId === 0x9003) {
              const val = readTagString(view, tiffStart, entry, littleEndian);
              if (val) tags.push({ label: 'Date Taken', value: val, category: 'capture' });
            } else if (tagId === 0xa434) {
              const val = readTagString(view, tiffStart, entry, littleEndian);
              if (val) tags.push({ label: 'Lens Model', value: val, category: 'camera' });
            } else if (tagId === 0x829a) {
              const exp = readTagRational(view, tiffStart, entry, littleEndian);
              if (exp && exp > 0) {
                const formatted = exp < 1 ? `1/${Math.round(1 / exp)}s` : `${exp.toFixed(2)}s`;
                tags.push({ label: 'Shutter Speed', value: formatted, category: 'capture' });
              }
            } else if (tagId === 0x829d) {
              const f = readTagRational(view, tiffStart, entry, littleEndian);
              if (f && f > 0) {
                tags.push({ label: 'Aperture', value: `f/${f.toFixed(1)}`, category: 'capture' });
              }
            } else if (tagId === 0x8827) {
              const iso = readTagShortOrLong(view, entry, littleEndian);
              if (iso) tags.push({ label: 'ISO', value: String(iso), category: 'capture' });
            } else if (tagId === 0x920a) {
              const focal = readTagRational(view, tiffStart, entry, littleEndian);
              if (focal && focal > 0) {
                tags.push({ label: 'Focal Length', value: `${Math.round(focal)}mm`, category: 'capture' });
              }
            }
          }
        }

        if (gpsIfdOffset > tiffStart && gpsIfdOffset + 2 < view.byteLength) {
          const gpsCount = readUint16(view, gpsIfdOffset, littleEndian);
          let latRef = 'N';
          let lonRef = 'E';
          let latVal: number | null = null;
          let lonVal: number | null = null;

          for (let i = 0; i < gpsCount; i++) {
            const entry = gpsIfdOffset + 2 + i * 12;
            if (entry + 12 > view.byteLength) break;
            const tagId = readUint16(view, entry, littleEndian);
            if (tagId === 1) latRef = readTagString(view, tiffStart, entry, littleEndian) || 'N';
            if (tagId === 2) latVal = readGpsCoord(view, tiffStart, entry, littleEndian);
            if (tagId === 3) lonRef = readTagString(view, tiffStart, entry, littleEndian) || 'E';
            if (tagId === 4) lonVal = readGpsCoord(view, tiffStart, entry, littleEndian);
          }

          if (latVal !== null && lonVal !== null) {
            const signedLat = latRef.toUpperCase() === 'S' ? -latVal : latVal;
            const signedLon = lonRef.toUpperCase() === 'W' ? -lonVal : lonVal;
            tags.push({
              label: 'GPS Coordinates',
              value: `${signedLat.toFixed(5)}°, ${signedLon.toFixed(5)}°`,
              category: 'location',
            });
          }
        }
        break;
      }
    }
    offset += 2 + segLen;
  }

  return tags;
}

function parsePngTextChunks(buffer: ArrayBuffer): ExtractedMetadata['tags'] {
  const view = new DataView(buffer);
  const tags: ExtractedMetadata['tags'] = [];
  if (view.byteLength < 16) return tags;
  // PNG signature check: 89 50 4E 47
  if (view.getUint32(0, false) !== 0x89504e47) return tags;

  let offset = 8;
  while (offset + 12 <= view.byteLength && tags.length < 16) {
    const len = view.getUint32(offset, false);
    const type = readAscii(view, offset + 4, 4);
    if (type === 'tEXt' && len > 2 && offset + 8 + len <= view.byteLength) {
      const raw = new Uint8Array(buffer, offset + 8, Math.min(len, 400));
      const nullIdx = raw.indexOf(0);
      if (nullIdx > 0) {
        const key = new TextDecoder().decode(raw.slice(0, nullIdx)).trim();
        const val = new TextDecoder().decode(raw.slice(nullIdx + 1)).trim();
        if (key && val) {
          tags.push({
            label: `PNG ${key}`,
            value: val.slice(0, 90),
            category: 'file',
          });
        }
      }
    } else if (type === 'eXIf') {
      tags.push({
        label: 'Embedded EXIF',
        value: `${len} bytes present`,
        category: 'camera',
      });
    }
    if (type === 'IEND') break;
    offset += 12 + len;
  }
  return tags;
}

export async function inspectBlobMetadata(
  blob: Blob,
  meta: { originalName: string; format: string; width: number; height: number; sizeBytes: number }
): Promise<ExtractedMetadata> {
  const sliceSize = Math.min(blob.size, 256 * 1024);
  const buffer = await blob.slice(0, sliceSize).arrayBuffer();

  const parsedTags =
    meta.format === 'jpeg'
      ? parseJpegExif(buffer)
      : meta.format === 'png'
        ? parsePngTextChunks(buffer)
        : [];

  const hasSensitiveTags = parsedTags.some(
    (t) => t.category === 'location' || t.category === 'camera' || t.category === 'capture'
  );

  const fileTags: ExtractedMetadata['tags'] = [
    { label: 'Filename', value: meta.originalName, category: 'file' },
    { label: 'Dimensions', value: `${meta.width} × ${meta.height} px`, category: 'file' },
    { label: 'Color & Format', value: meta.format.toUpperCase(), category: 'file' },
  ];

  return {
    hasSensitiveTags,
    tags: [...parsedTags, ...fileTags],
  };
}
