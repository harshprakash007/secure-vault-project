const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                page: token('page'),
                surface: token('surface'),
                ink: token('ink'),
                muted: token('muted'),
                line: token('line'),
                control: token('control'),
                accent: { DEFAULT: token('accent'), strong: token('accent-strong'), ink: token('accent-ink'), soft: token('accent-soft') },
                danger: { DEFAULT: token('danger'), strong: token('danger-strong'), ink: token('danger-ink'), soft: token('danger-soft') },
                warn: token('warn'),
            },
            fontFamily: {
                sans: ['"Atkinson Hyperlegible Next Variable"', 'system-ui', 'sans-serif'],
                mono: ['"Atkinson Hyperlegible Mono Variable"', 'ui-monospace', 'monospace'],
            },
        },
    },
    plugins: [],
}
