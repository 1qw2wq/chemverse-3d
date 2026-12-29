import { cn } from '@/lib/utils';

export interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  className?: string;
  label?: string;
  displayValue?: string;
  ariaLabel?: string;
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  className,
  label,
  displayValue,
  ariaLabel,
}: SliderProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {(label || displayValue) && (
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">{label}</span>
          {displayValue && (
            <span className="font-mono text-cyan-200 tabular-nums">{displayValue}</span>
          )}
        </div>
      )}
      <input
        type="range"
        className="lab-range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel ?? label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}
