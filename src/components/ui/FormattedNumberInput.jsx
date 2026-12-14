import React from 'react';
import NumericInput, {
  formatArgentineNumber,
  parseArgentineNumber,
} from '../NumericInput.jsx';

export { formatArgentineNumber, parseArgentineNumber };

/**
 * Input numérico con formateo en vivo según estándar argentino (es-AR):
 * separador de miles con punto (`.`) y coma decimal (`,`).
 * Devuelve siempre el valor numérico puro (`Number` o `''`) en `onChange`.
 */
export default function FormattedNumberInput({
  value,
  onChange,
  allowDecimals = true,
  maxDecimals = 2,
  className = '',
  placeholder = '',
  ...rest
}) {
  return (
    <NumericInput
      value={value}
      onChange={(numVal) => {
        if (typeof onChange === 'function') {
          onChange(numVal === '' ? '' : Number(numVal));
        }
      }}
      allowDecimals={allowDecimals}
      maxDecimals={maxDecimals}
      className={className}
      placeholder={placeholder}
      {...rest}
    />
  );
}
