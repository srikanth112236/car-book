import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

export function Card({
  children,
  className,
  onClick,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
} & Omit<HTMLAttributes<HTMLElement>, 'onClick'>) {
  return (
    <section onClick={onClick} className={cn('card p-4 md:p-5', className)} {...rest}>
      {children}
    </section>
  );
}

export function CardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn('text-base font-bold text-ink', className)}>{children}</h2>;
}

export function CardDescription({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('mt-0.5 text-sm text-ink-soft', className)}>{children}</p>;
}

