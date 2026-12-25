/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        "bg-elev": "var(--bg-elev)",
        "bg-quiet": "var(--bg-quiet)",
        ink: "var(--ink)",
        "ink-dim": "var(--ink-dim)",
        "ink-faint": "var(--ink-faint)",
        rule: "var(--rule)",
        accent: "var(--accent)",
        critical: "var(--critical)",
        identified: "var(--identified)",
      },
      // Orange words need a deeper shade than orange bars on the light background.
      textColor: {
        accent: {
          DEFAULT: "var(--accent-text)",
          dim: "var(--accent-text-hover)",
        },
      },
      borderColor: { focus: "var(--accent-text)" },
      fontFamily: {
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
        serif: ["var(--font-serif)", "Georgia", "serif"],
        type: ["var(--font-type)", "Courier Prime", "monospace"],
      },
      screens: { wide: "1440px" },
      maxWidth: {
        // Editorial measure — wide enough to breathe, narrow enough to read.
        prose: "40rem",
        content: "1120px",
      },
      letterSpacing: {
        tracked: "0.08em",
      },
    },
  },
  plugins: [],
};
