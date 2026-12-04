import { Children, isValidElement, useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';

function containsButton(node: ReactNode): boolean {
  return Children.toArray(node).some((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return false;
    return child.type === 'button' || containsButton(child.props.children);
  });
}

export function RowActionsMenu({
  title,
  label,
  children,
}: {
  title: string;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!containsButton(children)) return <>{children}</>;
  return (
    <>
      <button
        className="row-actions-menu__trigger"
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Ellipsis size={19} aria-hidden="true" />
      </button>
      <Modal open={open} title={title} onClose={() => setOpen(false)}>
        <div
          className="row-actions-menu__content"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('button')) setOpen(false);
          }}
        >
          {children}
        </div>
      </Modal>
    </>
  );
}
