import { eq } from "drizzle-orm";
import { courseCovers } from "@flexcourse/db";
import { db } from "../db.js";

/** 16:9, 1280×720: до этого размера Telegram ужимает фото в чате. Меньше 640×360 обложка в чате выглядит мыльной. */
export const COVER = { width: 1280, height: 720, minWidth: 640, minHeight: 360, maxBytes: 1024 * 1024 } as const;

/** Ширина и высота JPEG из маркера SOF; сам файл не декодируется. */
export function jpegSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) return null;
    const marker = buffer[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    const length = buffer.readUInt16BE(offset + 2);
    const frame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (frame) {
      if (offset + 9 > buffer.length) return null;
      return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}

export function coverProblem(size: { width: number; height: number }): string | null {
  if (size.width > COVER.width || size.height > COVER.height) return `Обложка ${size.width}×${size.height}: больше ${COVER.width}×${COVER.height} не нужно, выберите область в рамке`;
  if (size.width < COVER.minWidth || size.height < COVER.minHeight) return `Обложка ${size.width}×${size.height}: нужно не меньше ${COVER.minWidth}×${COVER.minHeight}`;
  return null;
}

export async function coverMeta(courseId: string): Promise<{ width: number; height: number; updatedAt: Date } | null> {
  const [row] = await db
    .select({ width: courseCovers.width, height: courseCovers.height, updatedAt: courseCovers.updatedAt })
    .from(courseCovers)
    .where(eq(courseCovers.courseId, courseId));
  return row ?? null;
}

export const coverPath = (courseId: string, updatedAt: Date) => `/api/courses/${courseId}/cover?v=${updatedAt.getTime()}`;
