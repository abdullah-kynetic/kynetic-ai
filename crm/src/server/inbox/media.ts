export type MediaTile = {
  kind: 'picture' | 'video' | 'audio' | 'attachment';
  label: string;
};

/** SPEC-S3-07: describe stored message media for the stub viewer. Never returns the provider address. */
export function describeMedia(raw: unknown): MediaTile[] {
  if (!Array.isArray(raw)) return [];
  const kinds = raw.map((item): MediaTile['kind'] => {
    const t =
      item &&
      typeof item === 'object' &&
      typeof (item as { contentType?: unknown }).contentType === 'string'
        ? (item as { contentType: string }).contentType.toLowerCase()
        : '';
    if (t.startsWith('image/')) return 'picture';
    if (t.startsWith('video/')) return 'video';
    if (t.startsWith('audio/')) return 'audio';
    return 'attachment';
  });
  const pictures = kinds.filter((k) => k === 'picture').length;
  let n = 0;
  return kinds.map((kind) => {
    if (kind === 'picture') {
      n += 1;
      return {
        kind,
        label: pictures > 1 ? `Picture ${n} of ${pictures}` : 'Picture'
      };
    }
    return {
      kind,
      label: kind === 'attachment' ? 'Attachment' : kind === 'video' ? 'Video' : 'Audio'
    };
  });
}
