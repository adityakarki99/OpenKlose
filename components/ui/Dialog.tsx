import React, { useEffect, useId, useRef } from 'react';

/** A question that has to be answered first. The browser's own dialog: it keeps the keyboard inside and gives it back after. */
export const Dialog: React.FC<{
  title: string;
  /** For a question about losing something. */
  alert?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, alert, onClose, children }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      role={alert ? 'alertdialog' : undefined}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="box slip-in m-auto w-[min(440px,calc(100vw-32px))] p-5 text-app-primary backdrop:bg-app-bg/85"
    >
      <h2 id={titleId} className="mb-3 text-xl font-bold [overflow-wrap:anywhere]">{title}</h2>
      {children}
    </dialog>
  );
};
