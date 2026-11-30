import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { MoreHorizontal } from 'lucide-react';
import { nextMenuItem } from './menu-focus';
import './menu.css';

/** The one "⋯" menu: a trigger and a popover list that closes on outside click and Escape. */
export function Menu({
  label,
  trigger = <MoreHorizontal size={16} aria-hidden="true" />,
  open: controlledOpen,
  onOpenChange,
  closeOnSelect = true,
  locked = false,
  align = 'end',
  className,
  children,
}: {
  label: string;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Close after a menu button is clicked. Turn off when items close the menu themselves. */
  closeOnSelect?: boolean;
  /** Keep the menu open, for example while one of its commands runs. */
  locked?: boolean;
  align?: 'start' | 'end';
  className?: string;
  children: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const root = useRef<HTMLDivElement>(null);
  const setOpen = (value: boolean) => {
    if (!value && locked) return;
    setOwnOpen(value);
    onOpenChange?.(value);
  };
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;
  // Opened from the keyboard: focus moves to the first item, as in a native menu.
  const focusFirst = useRef(false);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    focusFirst.current = false;
    root.current?.querySelector<HTMLElement>('.ui-menu-list button:not(:disabled)')?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !root.current?.contains(target) &&
        !target.closest('.select-popover,.select-scrim')
      )
        setOpenRef.current(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  // A menu's own buttons are its items, so screen readers announce them as menu items.
  useLayoutEffect(() => {
    root.current
      ?.querySelectorAll('.ui-menu-list > button:not([role])')
      .forEach((item) => item.setAttribute('role', 'menuitem'));
  });
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && open) {
      // Keep Escape from also closing the dialog the menu sits in.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>('.ui-menu-trigger')?.focus();
      return;
    }
    // Arrow keys keep their meaning inside fields, such as a number input in the menu.
    if ((event.target as Element).closest('input, textarea, select')) return;
    if (!open) {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      focusFirst.current = true;
      setOpen(true);
      return;
    }
    const items = Array.from(
      root.current?.querySelectorAll<HTMLElement>('.ui-menu-list button:not(:disabled)') ?? [],
    );
    const next = nextMenuItem(
      event.key,
      items.indexOf(document.activeElement as HTMLElement),
      items.length,
    );
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  }
  return (
    <div
      className={['ui-menu', className].filter(Boolean).join(' ')}
      ref={root}
      onKeyDown={keyDown}
    >
      <button
        type="button"
        className="ui-menu-trigger"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          // detail is 0 when Enter or Space pressed the button.
          if (!open && event.detail === 0) focusFirst.current = true;
          setOpen(!open);
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={`ui-menu-list ui-menu-${align}`}
          role="menu"
          aria-label={label}
          onClick={(event) => {
            const item = (event.target as Element).closest('button');
            if (closeOnSelect && item && !item.closest('details')) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
