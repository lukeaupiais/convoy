/** Theme shades for the named column colours a board stores; a #rrggbb colour is used as is. */
const palette: Record<string, string> = {
  teal: '#6fb6a8',
  blue: '#7aa2c8',
  amber: '#d9b36c',
  violet: '#a593cf',
  rose: '#d98c8c',
  slate: '#8fa3ad',
};

export function columnColor(color?: string) {
  if (color && palette[color]) return palette[color];
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : palette.teal;
}
