/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        page: 'var(--bg-page)',
        surface: 'var(--bg-surface)',
        secondary: 'var(--bg-secondary)',
        tertiary: 'var(--bg-tertiary)',
        border: 'var(--border-subtle)',
        'border-strong': 'var(--border-strong)',
        ink: 'var(--ink-primary)',
        'ink-secondary': 'var(--ink-secondary)',
        'ink-muted': 'var(--ink-muted)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-soft': 'var(--accent-soft)',
        'risk-safe': 'var(--risk-safe)',
        'risk-safe-bg': 'var(--risk-safe-bg)',
        'risk-warn': 'var(--risk-warn)',
        'risk-warn-bg': 'var(--risk-warn-bg)',
        'risk-high': 'var(--risk-high)',
        'risk-high-bg': 'var(--risk-high-bg)',
      },
      borderRadius: {
        card: '18px',
        panel: '20px',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        floating: 'var(--shadow-floating)',
      },
    },
  },
  plugins: [],
};
