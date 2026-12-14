/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: 'rgb(var(--brand-50) / <alpha-value>)',
          100: 'rgb(var(--brand-100) / <alpha-value>)',
          500: 'rgb(var(--brand-500) / <alpha-value>)',
          600: 'rgb(var(--brand-600) / <alpha-value>)',
          700: 'rgb(var(--brand-700) / <alpha-value>)',
        },
        surface: 'rgb(var(--surface) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--ink) / <alpha-value>)',
          soft: 'rgb(var(--ink-soft) / <alpha-value>)',
          mute: 'rgb(var(--ink-mute) / <alpha-value>)',
        },
        line: 'rgb(var(--line) / <alpha-value>)',
        ok: 'rgb(var(--ok) / <alpha-value>)',
        warn: 'rgb(var(--warn) / <alpha-value>)',
        danger: 'rgb(var(--danger) / <alpha-value>)',
        info: 'rgb(var(--info) / <alpha-value>)',
      },
      borderRadius: {
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
      },
      maxWidth: {
        content: 'var(--content-max)',
        'content-wide': 'var(--content-wide)',
        overlay: 'var(--overlay-md)',
        'overlay-lg': 'var(--overlay-lg)',
      },
      height: {
        control: 'var(--control-h)',
        'control-lg': 'var(--control-h-lg)',
        'action-bar': 'var(--action-bar-h)',
      },
      minHeight: {
        row: 'var(--row-h)',
        control: 'var(--control-h)',
      },
      fontSize: {
        meta: ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.04em' }],
        body: ['0.875rem', { lineHeight: '1.25rem' }],
        title: ['1rem', { lineHeight: '1.5rem' }],
        display: ['1.5rem', { lineHeight: '2rem', letterSpacing: '-0.01em' }],
      },
      boxShadow: {
        card: 'var(--elevation-card)',
        pop: 'var(--elevation-pop)',
      },
      fontFamily: {
        sans: ['Figtree', 'var(--font-sans)', 'Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
