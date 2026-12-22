import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useGreeting } from './Providers';

// No "use client" of its own, as in most component folders: the file that imports it has one.
export function Card({ title = 'Untitled', count }: { title?: string; count?: number }) {
  const greeting = useGreeting();
  const [open, setOpen] = useState(false);
  return (
    <section className="card" data-real-card>
      <h2>{greeting} {title}</h2>
      {count !== undefined && <p data-count>{count}</p>}
      <button type="button" onClick={() => setOpen(true)}>Details</button>
      {open && createPortal(<div data-dialog>Dialog</div>, document.body)}
    </section>
  );
}
