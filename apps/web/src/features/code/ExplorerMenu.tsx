import { Fragment, useEffect, useRef, type KeyboardEvent } from 'react';

export type ExplorerMenuItem = {
  label: string;
  keys?: string;
  run: () => void;
  separated?: boolean;
};

/** VS Code's explorer context menu, opened where the row was right-clicked. */
export function ExplorerMenu({
  x,
  y,
  items,
  close,
}: {
  x: number;
  y: number;
  items: ExplorerMenuItem[];
  close: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('button')?.focus();
    const outside = (event: Event) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target))) close();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('blur', close);
    };
  }, [close]);
  function keyDown(event: KeyboardEvent) {
    const buttons = [...(root.current?.querySelectorAll<HTMLElement>('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowDown') buttons[(at + 1) % buttons.length]?.focus();
    else if (event.key === 'ArrowUp') buttons[(at - 1 + buttons.length) % buttons.length]?.focus();
    else return;
    event.preventDefault();
  }
  return (
    <div
      ref={root}
      className="ui-menu-list code-context-menu"
      role="menu"
      aria-label="Explorer"
      // Kept inside the window, as a native menu flips at the edge.
      style={{
        left: Math.min(x, window.innerWidth - 240),
        top: Math.min(y, window.innerHeight - items.length * 32 - 24),
      }}
      onKeyDown={keyDown}
    >
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separated && <hr />}
          <button
            role="menuitem"
            onClick={() => {
              close();
              item.run();
            }}
          >
            {item.label}
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
