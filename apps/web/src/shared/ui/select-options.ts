export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  /** A status's board column colour, for its mark. */
  color?: string;
  /** The label of the option's <optgroup>, shown as a heading above the group. */
  group?: string;
  older: boolean;
  disabled: boolean;
};

/** Options the picker lists: older versions stay hidden until asked for, searched, or selected. */
export function visibleOptions(
  options: SelectOption[],
  query: string,
  showOlder: boolean,
  selected: string,
) {
  const text = query.trim().toLowerCase();
  return options.filter(
    (o) =>
      (!o.older || showOlder || !!text || o.value === selected) &&
      `${o.label} ${o.description ?? ''}`.toLowerCase().includes(text),
  );
}

/** Each item's latest version first, in list order, then every older version, newest first. */
export function latestVersionsFirst<T extends { id: string; version: number }>(items: T[]) {
  const latest = new Map<string, number>();
  for (const item of items) latest.set(item.id, Math.max(latest.get(item.id) ?? 0, item.version));
  const ranked = items.map((item) => ({ ...item, older: item.version !== latest.get(item.id) }));
  return [
    ...ranked.filter((item) => !item.older),
    ...ranked.filter((item) => item.older).sort((a, b) => b.version - a.version),
  ];
}

/** The group heading to show above the option at `index`: its group's label, once per run of options. */
export const groupHeading = (options: SelectOption[], index: number) =>
  options[index].group && options[index].group !== options[index - 1]?.group
    ? options[index].group
    : undefined;
