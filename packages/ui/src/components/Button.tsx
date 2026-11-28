import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger';
  children: ReactNode;
};

export function Button({ variant = 'ghost', className = '', children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={`button button--${variant} ${className}`.trim()} {...rest}>
      {children}
    </button>
  );
}
