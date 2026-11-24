import { useEffect, useRef, useState } from 'react';

export type MenuItem =
  | { type: 'action'; label: string; onClick: () => void; shortcut?: string }
  | { type: 'check'; label: string; checked: boolean; onClick: () => void; shortcut?: string }
  | { type: 'separator' };

export function MenuBar({ menus }: { menus: Array<{ label: string; items: MenuItem[] }> }) {
  const [open, setOpen] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div className="menubar" ref={ref}>
      {menus.map((m) => (
        <div key={m.label} className="menu" onMouseEnter={() => open && setOpen(m.label)}>
          <button className={open === m.label ? 'menu-title open' : 'menu-title'} onClick={() => setOpen(open === m.label ? null : m.label)}>
            {m.label}
          </button>
          {open === m.label && (
            <div className="menu-list">
              {m.items.map((item, i) =>
                item.type === 'separator' ? (
                  <hr key={i} />
                ) : (
                  <button
                    key={i}
                    className="menu-item"
                    onClick={() => {
                      setOpen(null);
                      item.onClick();
                    }}
                  >
                    <span className="check">{item.type === 'check' && item.checked ? '✓' : ''}</span>
                    <span>{item.label}</span>
                    <span className="shortcut">{item.shortcut}</span>
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
