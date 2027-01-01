/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        carbon: {
          950: "#07090C",
          900: "#090C10",
          850: "#0E131A",
          800: "#141B24",
          700: "#1E2936",
          600: "#2C3A4B",
        },
        amber: {
          400: "#FBBF24",
          500: "#F59E0B",
          600: "#D97706",
        },
        cyan: {
          400: "#22D3EE",
          500: "#06B6D4",
          600: "#0891B2",
        },
      },
      fontFamily: {
        mono: [
          "JetBrains Mono",
          "Fira Code",
          "Cascadia Code",
          "Consolas",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "monospace",
        ],
      },
      // Global +12.5% type scale for pit-lane / desktop readability.
      fontSize: {
        xs: ["0.84375rem", { lineHeight: "1.125rem" }],
        sm: ["0.984375rem", { lineHeight: "1.40625rem" }],
        base: ["1.125rem", { lineHeight: "1.6875rem" }],
        lg: ["1.265625rem", { lineHeight: "1.96875rem" }],
        xl: ["1.40625rem", { lineHeight: "1.96875rem" }],
        "2xl": ["1.6875rem", { lineHeight: "2.25rem" }],
        "3xl": ["2.109375rem", { lineHeight: "2.53125rem" }],
      },
    },
  },
  plugins: [],
};
