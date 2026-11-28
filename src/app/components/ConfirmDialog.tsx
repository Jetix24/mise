"use client";

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-grafito/40 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-sm rounded-[2rem] bg-white p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="font-display text-2xl font-bold">
          {title}
        </h2>
        <p className="mt-2">{body}</p>
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full border-2 border-azulejo px-5 py-2 font-bold">
            Cancelar
          </button>
          <button onClick={onConfirm} className="rounded-full bg-grafito px-5 py-2 font-bold text-lino">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
