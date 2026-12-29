import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase',
  {
    variants: {
      variant: {
        default: 'border-cyan-500/35 bg-cyan-500/12 text-cyan-200',
        secondary: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
        accent: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
        warning: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
        danger: 'border-rose-500/45 bg-rose-500/15 text-rose-200',
        success: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
