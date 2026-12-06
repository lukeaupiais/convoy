import type { ProductionSource } from '../../shared/api/runtime';

export type ProductionTab = 'errors' | 'alerts' | 'deploys';

const tabNames: Record<ProductionTab, string> = {
  errors: 'Errors',
  alerts: 'Alerts',
  deploys: 'Releases',
};

/** The tabs a project shows: only the kinds of signal it has a source for, in a fixed order. */
export function productionTabs(source?: ProductionSource) {
  return (['errors', 'alerts', 'deploys'] as const)
    .filter((tab) => source?.[tab])
    .map((tab) => ({ tab, name: tabNames[tab] }));
}

/** Reads the route's view (`alerts`, `deploys`, `deploys/<sha>`, `errors/<id>`, or empty) into a tab and what it has open. */
export function productionView(view: string, tabs: { tab: ProductionTab }[]) {
  const [head, ...rest] = view.split('/');
  const opened = rest.join('/');
  const asked = head as ProductionTab;
  const tab = tabs.some((value) => value.tab === asked) ? asked : tabs[0]?.tab;
  return {
    tab,
    errorId: tab === 'errors' && head === 'errors' ? opened : '',
    releaseSha: tab === 'deploys' && head === 'deploys' ? opened : '',
  };
}

/** A compact age, such as "4m ago", for last seen and started times. */
export function ago(at: string | undefined, now: number) {
  const time = Date.parse(at ?? '');
  if (Number.isNaN(time)) return '';
  const minutes = Math.max(0, Math.floor((now - time) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Bar heights, 2 to 20 pixels, for a 24-hour event trend. */
export function trendBars(trend: number[], count = 12) {
  const buckets = Array.from({ length: count }, (_, index) => {
    const size = trend.length / count;
    return trend
      .slice(Math.floor(index * size), Math.floor((index + 1) * size))
      .reduce((sum, value) => sum + value, 0);
  });
  const max = Math.max(...buckets, 0);
  return buckets.map((value) => (max ? 2 + Math.round((value / max) * 18) : 2));
}
