// apps/web/postcss.config.mjs
//
// PostCSS wiring for Tailwind CSS v4: the @tailwindcss/postcss plugin
// compiles the directives in globals.css during `next dev`/`next build`.
// Keeping this as a standalone config (vs. inline in next.config) is the
// layout Next expects when a custom PostCSS plugin is used.
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
