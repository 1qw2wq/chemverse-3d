import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
  {
    variants: {
      variant: {
        default:
          'bg-cyan-500/90 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.28)] hover:bg-cyan-400',
        secondary:
          'bg-slate-800/80 text-slate-100 border border-slate-700/70 hover:bg-slate-700/80 hover:border-slate-600',
        ghost:
          'text-slate-300 hover:text-white hover:bg-slate-800/60',
        outline:
          'border border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 hover:border-cyan-400/60',
        uv:
          'border border-violet-500/45 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 hover:border-violet-400/70 shadow-[0_0_16px_rgba(139,92,246,0.22)]',
        destructive:
          'bg-rose-500/85 text-white hover:bg-rose-500',
      },
      size: {
        default: 'h-8 px-3 py-1.5',
        sm: 'h-7 px-2.5 text-[11px]',
        lg: 'h-9 px-4 text-sm',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  )
);
Button.displayName = 'Button';
