export type SelectOption = {
  value: string;
  label: string;
  description?: string;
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
