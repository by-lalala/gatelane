export function slugify(title: string, maxLen = 40): string {
  const s = (title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (s || 'item').slice(0, maxLen).replace(/-+$/g, '') || 'item';
}
