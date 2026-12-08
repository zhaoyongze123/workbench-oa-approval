import type { WidgetProps } from '@rjsf/utils';
import { Input } from '@/components/ui/input';

const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const RADICES = ['', '拾', '佰', '仟'];
const BIG_RADICES = ['', '万', '亿', '兆'];

function toChineseRmb(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return '';
  if (amount === 0) return '零元整';
  const rounded = Math.round(amount * 100);
  const integerPart = Math.floor(rounded / 100);
  const fractionPart = rounded % 100;

  let output = '';
  if (integerPart > 0) {
    const intStr = String(integerPart);
    let zeroCount = 0;
    for (let i = 0; i < intStr.length; i++) {
      const p = intStr.length - i - 1;
      const d = Number(intStr[i]);
      const quotient = Math.floor(p / 4);
      const modulus = p % 4;
      if (d === 0) {
        zeroCount++;
      } else {
        if (zeroCount > 0) output += DIGITS[0];
        zeroCount = 0;
        output += DIGITS[d] + RADICES[modulus];
      }
      if (modulus === 0 && zeroCount < 4) {
        output += BIG_RADICES[quotient];
      }
    }
    output += '元';
  }

  const jiao = Math.floor(fractionPart / 10);
  const fen = fractionPart % 10;
  if (jiao === 0 && fen === 0) {
    output += '整';
  } else {
    if (jiao > 0) output += DIGITS[jiao] + '角';
    else if (integerPart > 0) output += '零';
    if (fen > 0) output += DIGITS[fen] + '分';
  }
  return output;
}

export function CurrencyWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, placeholder, options, onChange, onBlur } =
    props;
  const showUppercase = options?.showUppercaseRmb !== false;
  const stepValue = options?.decimalPlaces === 0 ? '1' : '0.01';
  const numVal = typeof value === 'number' ? value : value ? Number(value) : undefined;
  const rmbText =
    showUppercase && numVal !== undefined && !Number.isNaN(numVal)
      ? toChineseRmb(numVal)
      : '';

  return (
    <div className="space-y-1">
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-3 text-xs font-medium text-muted-foreground">
          ¥
        </span>
        <Input
          id={id}
          type="number"
          step={stepValue}
          min={0}
          className="pl-7 tabular-nums"
          disabled={Boolean(disabled || readonly)}
          placeholder={placeholder || '0.00'}
          value={numVal !== undefined && !Number.isNaN(numVal) ? String(numVal) : ''}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === '') {
              onChange(undefined);
              return;
            }
            const parsed = Number(raw);
            onChange(Number.isNaN(parsed) ? undefined : parsed);
          }}
          onBlur={() => onBlur?.(id, value)}
        />
      </div>
      {rmbText && (
        <p className="text-[11px] text-muted-foreground">大写：{rmbText}</p>
      )}
    </div>
  );
}
