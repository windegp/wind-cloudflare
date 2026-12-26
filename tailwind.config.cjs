/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        windGray: '#1A1A1A',
      },
      fontFamily: {
        // WIND typography: store = IBM Plex Sans Arabic, admin = Rubik
        sans: ['var(--font-store)', 'system-ui', 'sans-serif'],
        store: ['var(--font-store)', 'system-ui', 'sans-serif'],
        admin: ['var(--font-admin)', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
}