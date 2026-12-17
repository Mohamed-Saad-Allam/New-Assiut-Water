/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--canvas)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        line: 'var(--line)',
        'line-strong': 'var(--line-strong)',
        ink: 'var(--ink)',
        'ink-2': 'var(--ink-2)',
        'ink-3': 'var(--ink-3)',
        'water-050': 'var(--water-050)',
        'water-100': 'var(--water-100)',
        'water-300': 'var(--water-300)',
        'water-500': 'var(--water-500)',
        'water-700': 'var(--water-700)',
        'petrol-900': 'var(--petrol-900)',
        'zone-1': 'var(--zone-1)',
        'zone-2': 'var(--zone-2)',
        'zone-3': 'var(--zone-3)',
        alert: 'var(--alert)',
        'alert-soft': 'var(--alert-soft)',
        warn: 'var(--warn)',
        ok: 'var(--ok)',
        derived: 'var(--derived)',
      },
      fontFamily: {
        ui: ['var(--font-ui)'],
        ar: ['var(--font-ar)'],
        num: ['var(--font-num)'],
      },
      borderRadius: {
        'r-1': 'var(--r-1)',
        'r-2': 'var(--r-2)',
        'r-3': 'var(--r-3)',
      },
      boxShadow: {
        's-1': 'var(--shadow-1)',
      },
    },
  },
  plugins: [],
};
