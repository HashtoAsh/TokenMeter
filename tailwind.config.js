/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Obsidian glass surface hierarchy
        surface: {
          base: '#0A0E15',
          panel: '#0F1520',
          card: '#141B29',
          well: '#0C111B',
          hover: '#1C2537',
          elevated: '#182132',
        },
        line: {
          subtle: 'rgba(148, 163, 184, 0.12)',
          DEFAULT: 'rgba(148, 163, 184, 0.18)',
          strong: 'rgba(148, 163, 184, 0.30)',
        },
        ink: {
          primary: '#F1F5F9',
          secondary: '#94A3B8',
          muted: '#64748B',
        },
        // Fixed semantic colors for metrics across all views & charts
        token: {
          input: '#38BDF8',      // sky-400: input tokens
          output: '#A78BFA',     // violet-400: output tokens
          cache: '#34D399',      // emerald-400: cached input / hit
          reasoning: '#FB923C',  // orange-400: reasoning / thinking
        },
        cost: {
          DEFAULT: '#FBBF24',    // amber-400: spend / money
          soft: 'rgba(251, 191, 36, 0.14)',
        },
        accent: {
          DEFAULT: '#38BDF8',
          hover: '#7DD3FC',
          soft: 'rgba(56, 189, 248, 0.14)',
        },
        status: {
          ok: '#34D399',
          warn: '#FBBF24',
          error: '#F87171',
          idle: '#64748B',
        },
      },
      fontFamily: {
        sans: [
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          'system-ui',
          '-apple-system',
          '"PingFang SC"',
          '"Microsoft YaHei UI"',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"Cascadia Mono"',
          '"SFMono-Regular"',
          'Consolas',
          'ui-monospace',
          'monospace',
        ],
      },
      boxShadow: {
        overlay: '0 16px 40px -8px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(148, 163, 184, 0.14)',
        pill: '0 8px 24px -4px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(148, 163, 184, 0.16)',
        tooltip: '0 10px 28px -4px rgba(0, 0, 0, 0.78), 0 0 0 1px rgba(148, 163, 184, 0.22)',
      },
      animation: {
        'fade-in': 'fadeIn 0.14s ease-out',
        'slide-in-right': 'slideInRight 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-left': 'slideInLeft 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
        'toast-in': 'toastIn 0.18s cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        slideInRight: {
          from: { opacity: '0', transform: 'translateX(10px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        slideInLeft: {
          from: { opacity: '0', transform: 'translateX(-10px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        toastIn: {
          from: { opacity: '0', transform: 'translateY(-6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
};
